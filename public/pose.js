// "Posar modelo": detecta la pose de la persona en un frame (MediaPipe, en el navegador)
// y le pide al servidor que ponga un modelo con huesos en esa pose.
const enc = encodeURIComponent;
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const VENDOR = '/vendor/mediapipe';
let detectorPromise = null;

function loadDetector() {
  detectorPromise ??= (async () => {
    const found = await fetch(`${VENDOR}/vision_bundle.mjs`, { method: 'HEAD' });
    if (!found.ok) throw new Error('Falta instalar el detector de poses: ejecuta "node instalar-detector.js" en la carpeta del proyecto.');
    const { FilesetResolver, PoseLandmarker } = await import(`${VENDOR}/vision_bundle.mjs`);
    const fileset = await FilesetResolver.forVisionTasks(`${VENDOR}/wasm`);
    return PoseLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: `${VENDOR}/pose_landmarker_heavy.task`, delegate: 'CPU' },
      runningMode: 'IMAGE',
      numPoses: 1,
    });
  })().catch((err) => {
    detectorPromise = null; // permitir reintentar
    throw err;
  });
  return detectorPromise;
}

// Detecta en `image` (o solo dentro de `crop`). Devuelve los puntos 2D en píxeles de la imagen y los 3D.
export async function detectPose(image, crop) {
  const detector = await loadDetector();
  const area = crop || { x: 0, y: 0, w: image.naturalWidth, h: image.naturalHeight };
  const canvas = document.createElement('canvas');
  const scale = Math.min(4, Math.max(1, 768 / Math.max(area.w, area.h))); // ampliar recortes pequeños
  canvas.width = Math.round(area.w * scale);
  canvas.height = Math.round(area.h * scale);
  canvas.getContext('2d').drawImage(image, area.x, area.y, area.w, area.h, 0, 0, canvas.width, canvas.height);
  const result = detector.detect(canvas);
  if (!result.landmarks.length) return null;
  return {
    points: result.landmarks[0].map((p) => ({ x: area.x + p.x * area.w, y: area.y + p.y * area.h, visibility: p.visibility })),
    world: result.worldLandmarks[0].map(({ x, y, z }) => ({ x, y, z })),
  };
}

// Líneas del esqueleto: [desde, hasta, color]. Azul = izquierda de la persona, verde = derecha.
const CENTER = '#ff8a3d';
const LEFT = '#6cb6ff';
const RIGHT = '#6fdc8c';
const BONES = [
  [11, 12, CENTER], [23, 24, CENTER], [11, 23, LEFT], [12, 24, RIGHT],
  [11, 13, LEFT], [13, 15, LEFT], [15, 19, LEFT], [23, 25, LEFT], [25, 27, LEFT], [27, 31, LEFT],
  [12, 14, RIGHT], [14, 16, RIGHT], [16, 20, RIGHT], [24, 26, RIGHT], [26, 28, RIGHT], [28, 32, RIGHT],
  [7, 0, CENTER], [8, 0, CENTER],
];
const WATCHED = { 13: 'codo izquierdo', 14: 'codo derecho', 15: 'mano izquierda', 16: 'mano derecha', 25: 'rodilla izquierda', 26: 'rodilla derecha', 27: 'pie izquierdo', 28: 'pie derecho' };

export function boundsOf(points) {
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

export function drawSkeleton(ctx, points) {
  // El grosor se ajusta al tamaño de la persona para no taparla cuando está lejos.
  const { w, h } = boundsOf(points);
  const width = Math.max(Math.max(ctx.canvas.width, ctx.canvas.height) / 600, Math.max(w, h) / 90);
  ctx.lineCap = 'round';
  ctx.lineWidth = width;
  for (const [a, b, color] of BONES) {
    ctx.strokeStyle = color;
    ctx.beginPath();
    ctx.moveTo(points[a].x, points[a].y);
    ctx.lineTo(points[b].x, points[b].y);
    ctx.stroke();
  }
  ctx.fillStyle = '#fff';
  for (const i of [0, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28, 31, 32]) {
    ctx.beginPath();
    ctx.arc(points[i].x, points[i].y, width * 0.8, 0, Math.PI * 2);
    ctx.fill();
  }
}

export async function getJson(method, url, body) {
  const res = await fetch(url, body === undefined ? { method } : { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || res.statusText);
  return data;
}

export function rememberModel(id) {
  try {
    if (id) localStorage.setItem('poseModel', id);
    return localStorage.getItem('poseModel');
  } catch {
    return null;
  }
}

export async function openPoseDialog({ imageUrl, frameNumber }) {
  const dialog = document.createElement('dialog');
  dialog.className = 'pose-dialog';
  dialog.innerHTML = `
    <div class="pose-head">
      <h2>Posar modelo con el frame ${frameNumber}</h2>
      <button class="ghost" data-close title="Cerrar">✕</button>
    </div>
    <div class="pose-cols">
      <div>
        <canvas class="pose-canvas"></canvas>
        <p class="status busy" data-detect>Buscando a la persona…</p>
        <p class="muted small">Si no la encuentra o se equivoca, <b>arrastra un recuadro</b> a su alrededor. <button class="ghost" data-full hidden>Usar la imagen completa</button></p>
      </div>
      <div>
        <div class="pose-controls">
          <select data-model aria-label="Modelo"></select>
          <button class="primary" data-apply disabled>Aplicar pose</button>
        </div>
        <p class="status" data-status hidden></p>
        <div data-result></div>
      </div>
    </div>`;
  document.body.append(dialog);
  const q = (sel) => dialog.querySelector(sel);
  const canvas = q('.pose-canvas');
  const ctx = canvas.getContext('2d');
  let pose = null;
  let crop = null;
  let selection = null;
  let models = [];
  let busy = false;
  let detection = 0; // para descartar detecciones antiguas

  const close = () => dialog.close();
  q('[data-close]').onclick = close;
  dialog.addEventListener('close', () => {
    window.removeEventListener('hashchange', close);
    dialog.remove();
  });
  window.addEventListener('hashchange', close);
  dialog.showModal();

  const status = (el, kind, text) => {
    el.hidden = !text;
    el.className = `status ${kind}`;
    el.textContent = text || '';
  };
  const updateApply = () => {
    q('[data-apply]').disabled = busy || !pose || !models.length;
  };

  const image = new Image();
  image.src = imageUrl;

  function draw() {
    ctx.drawImage(image, 0, 0);
    const unit = Math.max(canvas.width, canvas.height) / 300;
    const box = selection || crop;
    if (box) {
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = unit * 0.7;
      ctx.setLineDash([unit * 3, unit * 2]);
      ctx.strokeRect(box.x, box.y, box.w, box.h);
      ctx.setLineDash([]);
    }
    if (pose && !selection) drawSkeleton(ctx, pose.points);
  }

  async function detect() {
    const mine = ++detection;
    const info = q('[data-detect]');
    pose = null;
    updateApply();
    draw();
    status(info, 'busy', 'Buscando a la persona…');
    await new Promise((r) => setTimeout(r, 30)); // dejar que se pinte antes de ocupar el navegador
    try {
      const found = await detectPose(image, crop);
      if (mine !== detection || !dialog.open) return;
      pose = found;
      if (!pose) {
        status(info, 'error', crop ? 'No encontré a nadie dentro del recuadro. Prueba uno un poco más amplio.' : 'No encontré a ninguna persona. Arrastra un recuadro a su alrededor.');
      } else {
        const hidden = Object.entries(WATCHED).filter(([i]) => pose.points[i].visibility < 0.5).map(([, name]) => name);
        status(info, '', hidden.length ? `Pose detectada. Se ven mal (puede fallar): ${hidden.join(', ')}.` : 'Pose detectada. Comprueba que el esqueleto coincida con la persona.');
      }
    } catch (err) {
      if (mine !== detection || !dialog.open) return;
      status(info, 'error', err.message);
    }
    draw();
    updateApply();
  }

  // Recuadro para señalar a la persona.
  let start = null;
  const at = (e) => {
    const r = canvas.getBoundingClientRect();
    return {
      x: Math.min(canvas.width, Math.max(0, ((e.clientX - r.left) / r.width) * canvas.width)),
      y: Math.min(canvas.height, Math.max(0, ((e.clientY - r.top) / r.height) * canvas.height)),
    };
  };
  const rect = (a, b) => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) });
  canvas.addEventListener('pointerdown', (e) => {
    if (busy || !image.complete) return;
    e.preventDefault();
    start = at(e);
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!start) return;
    selection = rect(start, at(e));
    draw();
  });
  canvas.addEventListener('pointerup', (e) => {
    if (!start) return;
    const box = rect(start, at(e));
    start = null;
    selection = null;
    if (box.w < canvas.width * 0.03 || box.h < canvas.height * 0.05) return draw(); // fue un clic
    crop = box;
    q('[data-full]').hidden = false;
    detect();
  });
  q('[data-full]').onclick = () => {
    crop = null;
    q('[data-full]').hidden = true;
    detect();
  };

  function showResult(model) {
    const v = model.pose.createdAt;
    const url = (file) => `/models/${enc(model.id)}/${file}?v=${v}`;
    const name = `${model.title.replace(/[<>:"/\\|?*]/g, '') || 'modelo'}_frame${frameNumber}`;
    q('[data-result]').innerHTML = `
      <div class="pose-previews">
        <figure><img src="${url('pose_front.png')}" alt="Modelo visto como en la foto"><figcaption>Como en la foto</figcaption></figure>
        <figure><img src="${url('pose_side.png')}" alt="Modelo visto de lado"><figcaption>Desde un lado</figcaption></figure>
      </div>
      <div class="downloads">
        <span class="muted">Descargar:</span>
        <a class="button primary" href="${url('posed.glb')}" download="${esc(name)}.glb">⬇ GLB</a>
        <a class="button" href="${url('posed.fbx')}" download="${esc(name)}.fbx">⬇ FBX</a>
        <a class="button" href="${url('posed.blend')}" download="${esc(name)}.blend">⬇ Blender</a>
      </div>`;
  }

  q('[data-apply]').onclick = async () => {
    const id = q('[data-model]').value;
    rememberModel(id);
    busy = true;
    updateApply();
    const info = q('[data-status]');
    q('[data-result]').innerHTML = '';
    status(info, 'busy', 'Blender está posando el modelo…');
    try {
      const model = await getJson('POST', `/api/models/${enc(id)}/pose`, { landmarks: pose.world });
      status(info, '', '');
      showResult(model);
    } catch (err) {
      status(info, 'error', err.message);
    }
    busy = false;
    updateApply();
  };

  getJson('GET', '/api/models').then((list) => {
    models = list.filter((m) => m.rig);
    const select = q('[data-model]');
    if (!models.length) {
      select.hidden = true;
      q('[data-apply]').hidden = true;
      q('[data-result]').innerHTML = '<p>Todavía no tienes ningún modelo con huesos. <a href="#/models" class="button">Ir a Modelos 3D</a></p>';
      return;
    }
    const last = rememberModel();
    select.innerHTML = models.map((m) => `<option value="${esc(m.id)}" ${m.id === last ? 'selected' : ''}>${esc(m.title)}</option>`).join('');
    updateApply();
  }).catch((err) => status(q('[data-status]'), 'error', err.message));

  try {
    await image.decode();
  } catch {
    return status(q('[data-detect]'), 'error', 'No se pudo cargar el frame.');
  }
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  detect();
}
