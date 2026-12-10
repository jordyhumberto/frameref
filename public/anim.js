// "Animar modelo": detecta la pose en cada frame de un tramo del video y le pide al servidor
// que anime un modelo con huesos. Después se reproducen el video y el modelo lado a lado.
import { detectPose, drawSkeleton, boundsOf, getJson, rememberModel } from './pose.js';

const enc = encodeURIComponent;
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const pad = (n) => String(n).padStart(4, '0');
const MAX_FRAMES = 300;

function loadImage(url) {
  const image = new Image();
  image.src = url;
  return image.decode().then(() => image);
}

// Zona donde buscar en el frame siguiente: un cuadrado holgado alrededor de la última detección.
function searchArea(points, image) {
  const b = boundsOf(points);
  const side = Math.max(b.w, b.h) * 1.6;
  const x = Math.max(0, b.x + b.w / 2 - side / 2);
  const y = Math.max(0, b.y + b.h / 2 - side / 2);
  return { x, y, w: Math.min(side, image.naturalWidth - x), h: Math.min(side, image.naturalHeight - y) };
}

// Posición de la cadera en la imagen, convertida a metros, para poder reproducir el desplazamiento.
function toPayload(detections) {
  const mid = (list, a, b) => ({ x: (list[a].x + list[b].x) / 2, y: (list[a].y + list[b].y) / 2 });
  const ratios = detections.filter(Boolean).map(({ points, world }) => {
    const torso2d = Math.hypot(mid(points, 11, 12).x - mid(points, 23, 24).x, mid(points, 11, 12).y - mid(points, 23, 24).y);
    const torso3d = Math.hypot(mid(world, 11, 12).x - mid(world, 23, 24).x, mid(world, 11, 12).y - mid(world, 23, 24).y);
    return torso3d > 0.15 ? torso2d / torso3d : 0;
  }).filter(Boolean).sort((a, b) => a - b);
  const pixelsPerMeter = ratios[Math.floor(ratios.length / 2)] || 300;
  return detections.map((d) => {
    if (!d) return null;
    const hip = mid(d.points, 23, 24);
    return { world: d.world.map((p) => [p.x, p.y, p.z]), hip: [hip.x / pixelsPerMeter, hip.y / pixelsPerMeter] };
  });
}

export async function openAnimDialog({ frameUrl, total, start, fps }) {
  const defaultEnd = Math.min(total, start + 1 + Math.max(1, Math.round(fps * 2)));
  const dialog = document.createElement('dialog');
  dialog.className = 'pose-dialog';
  dialog.innerHTML = `
    <div class="pose-head">
      <h2>Animar modelo con un tramo del video</h2>
      <button class="ghost" data-close title="Cerrar">✕</button>
    </div>
    <div class="anim-form">
      <label>Desde el frame <input class="num" type="number" data-from min="1" max="${total}" value="${start + 1}"></label>
      <label>hasta <input class="num" type="number" data-to min="1" max="${total}" value="${defaultEnd}"></label>
      <label>Modelo <select data-model></select></label>
      <label>Movimiento
        <select data-travel>
          <option value="">En el sitio</option>
          <option value="1">Con desplazamiento (cámara quieta)</option>
        </select>
      </label>
      <label>Suavizado
        <select data-smooth>
          <option value="0">Ninguno</option>
          <option value="0.7" selected>Normal</option>
          <option value="1.5">Fuerte</option>
        </select>
      </label>
      <button class="primary" data-create disabled>Crear animación</button>
    </div>
    <p class="muted small" data-summary></p>
    <p class="status" data-status hidden></p>
    <div class="anim-views">
      <figure>
        <canvas class="pose-canvas"></canvas>
        <figcaption data-caption>Primer frame. Si hay varias personas o está lejos, arrastra un recuadro sobre quien quieras.</figcaption>
      </figure>
      <figure data-render hidden><img data-front alt="Modelo visto como en el video"><figcaption>Como en el video</figcaption></figure>
      <figure data-render hidden><img data-side alt="Modelo visto de lado"><figcaption>Desde un lado</figcaption></figure>
    </div>
    <div class="anim-player" hidden>
      <button class="primary" data-play title="Reproducir / pausar">❚❚</button>
      <input type="range" data-scrub min="0" value="0" step="1" aria-label="Frame de la animación">
      <span class="muted" data-time></span>
    </div>
    <div class="downloads" data-downloads></div>`;
  document.body.append(dialog);
  const q = (sel) => dialog.querySelector(sel);
  const canvas = q('canvas');
  const ctx = canvas.getContext('2d');
  let models = [];
  let busy = false;
  let crop = null;
  let first = null; // imagen del primer frame del tramo
  let playTimer = null;
  let result = null; // { from, detections, images }

  const close = () => dialog.close();
  q('[data-close]').onclick = close;
  dialog.addEventListener('close', () => {
    clearInterval(playTimer);
    window.removeEventListener('hashchange', close);
    dialog.remove();
  });
  window.addEventListener('hashchange', close);
  dialog.showModal();

  const status = (kind, text) => {
    const el = q('[data-status]');
    el.hidden = !text;
    el.className = `status ${kind}`;
    el.textContent = text || '';
  };

  const range = () => {
    const from = Math.round(Number(q('[data-from]').value));
    const to = Math.round(Number(q('[data-to]').value));
    const ok = from >= 1 && to <= total && to - from >= 1 && to - from < MAX_FRAMES;
    return { from, to, count: to - from + 1, ok };
  };

  function updateForm() {
    const r = range();
    q('[data-summary]').textContent = r.ok
      ? `${r.count} frames = ${(r.count / fps).toFixed(1)} s a ${fps} fps. Elige un tramo continuo, sin cortes de cámara, con la persona entera a la vista.`
      : `El tramo debe tener entre 2 y ${MAX_FRAMES} frames, dentro de 1–${total}.`;
    q('[data-create]').disabled = busy || !r.ok || !models.length;
    for (const el of dialog.querySelectorAll('.anim-form input, .anim-form select')) el.disabled = busy;
  }

  function paint(image, points, box) {
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    ctx.drawImage(image, 0, 0);
    if (box) {
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = canvas.width / 400;
      ctx.setLineDash([canvas.width / 100, canvas.width / 150]);
      ctx.strokeRect(box.x, box.y, box.w, box.h);
      ctx.setLineDash([]);
    }
    if (points) drawSkeleton(ctx, points);
  }

  function stopPlayback() {
    clearInterval(playTimer);
    playTimer = null;
    q('[data-play]').textContent = '▶';
  }

  function resetResult() {
    stopPlayback();
    result = null;
    dialog.querySelectorAll('[data-render]').forEach((el) => (el.hidden = true));
    q('.anim-player').hidden = true;
    q('[data-downloads]').innerHTML = '';
  }

  async function showFirst() {
    const r = range();
    if (!(r.from >= 1 && r.from <= total)) return;
    try {
      first = await loadImage(frameUrl(r.from - 1));
    } catch {
      return status('error', 'No se pudo cargar el frame.');
    }
    paint(first, null, crop);
  }

  q('[data-from]').onchange = () => {
    crop = null;
    resetResult();
    updateForm();
    showFirst();
  };
  q('[data-to]').onchange = () => {
    resetResult();
    updateForm();
    showFirst();
  };

  // Recuadro para señalar a la persona en el primer frame.
  let dragStart = null;
  const at = (e) => {
    const b = canvas.getBoundingClientRect();
    return {
      x: Math.min(canvas.width, Math.max(0, ((e.clientX - b.left) / b.width) * canvas.width)),
      y: Math.min(canvas.height, Math.max(0, ((e.clientY - b.top) / b.height) * canvas.height)),
    };
  };
  const rect = (a, b) => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) });
  canvas.addEventListener('pointerdown', (e) => {
    if (busy || result || !first) return;
    e.preventDefault();
    dragStart = at(e);
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener('pointermove', (e) => {
    if (dragStart) paint(first, null, rect(dragStart, at(e)));
  });
  canvas.addEventListener('pointerup', (e) => {
    if (!dragStart) return;
    const box = rect(dragStart, at(e));
    dragStart = null;
    crop = box.w < canvas.width * 0.03 || box.h < canvas.height * 0.05 ? null : box;
    paint(first, null, crop);
  });

  function showFrame(index) {
    const { images, detections, from, model } = result;
    paint(images[index], detections[index]?.points);
    const url = (view) => `/models/${enc(model.id)}/anim_preview/${view}_${pad(index + 1)}.png?v=${model.anim.createdAt}`;
    q('[data-front]').src = url('front');
    q('[data-side]').src = url('side');
    q('[data-scrub]').value = index;
    q('[data-time]').textContent = `frame ${from + index}`;
  }

  function play() {
    stopPlayback();
    q('[data-play]').textContent = '❚❚';
    playTimer = setInterval(() => showFrame((Number(q('[data-scrub]').value) + 1) % result.images.length), 1000 / fps);
  }
  q('[data-play]').onclick = () => (playTimer ? stopPlayback() : play());
  q('[data-scrub]').oninput = (e) => {
    stopPlayback();
    showFrame(Number(e.target.value));
  };

  q('[data-create]').onclick = async () => {
    const r = range();
    const modelId = q('[data-model]').value;
    rememberModel(modelId);
    resetResult();
    busy = true;
    updateForm();
    try {
      const images = [];
      const detections = [];
      let area = crop;
      for (let k = 0; k < r.count; k++) {
        status('busy', `Detectando la pose: frame ${k + 1} de ${r.count}…`);
        const image = await loadImage(frameUrl(r.from - 1 + k));
        await new Promise((resolve) => setTimeout(resolve, 0)); // dejar que se actualice la pantalla
        if (!dialog.open) return;
        let found = area ? await detectPose(image, area) : null;
        found ||= await detectPose(image);
        if (found) area = searchArea(found.points, image);
        images.push(image);
        detections.push(found);
        paint(image, found?.points);
      }
      const detected = detections.filter(Boolean).length;
      if (detected < Math.max(2, r.count / 2)) {
        throw new Error(`Solo encontré a la persona en ${detected} de ${r.count} frames. Prueba otro tramo o dibuja un recuadro en el primer frame.`);
      }
      status('busy', `Blender está creando la animación (${r.count} frames). Puede tardar un poco…`);
      const model = await getJson('POST', `/api/models/${enc(modelId)}/animate`, {
        fps,
        smoothing: Number(q('[data-smooth]').value),
        travel: Boolean(q('[data-travel]').value),
        frames: toPayload(detections),
      });
      if (!dialog.open) return;
      result = { from: r.from, images, detections, model };
      // Precargar la vista previa para que no parpadee al reproducir.
      status('busy', 'Cargando la vista previa…');
      await Promise.all(images.flatMap((_, k) => ['front', 'side'].map((view) => loadImage(`/models/${enc(model.id)}/anim_preview/${view}_${pad(k + 1)}.png?v=${model.anim.createdAt}`))));
      if (!dialog.open) return;
      dialog.querySelectorAll('[data-render]').forEach((el) => (el.hidden = false));
      q('.anim-player').hidden = false;
      q('[data-scrub]').max = r.count - 1;
      q('[data-caption]').textContent = 'Video de referencia';
      const name = esc(`${model.title.replace(/[<>:"/\\|?*]/g, '') || 'modelo'}_anim_${r.from}-${r.to}`);
      const file = (ext) => `/models/${enc(model.id)}/anim.${ext}?v=${model.anim.createdAt}`;
      q('[data-downloads]').innerHTML = `
        <span class="muted">Descargar animación:</span>
        <a class="button primary" href="${file('glb')}" download="${name}.glb">⬇ GLB</a>
        <a class="button" href="${file('fbx')}" download="${name}.fbx">⬇ FBX</a>
        <a class="button" href="${file('blend')}" download="${name}.blend">⬇ Blender</a>`;
      showFrame(0);
      play();
      status('', detected < r.count ? `Listo. En ${r.count - detected} frame(s) no se vio a la persona y se rellenaron con los vecinos.` : `Listo: ${r.count} frames animados.`);
    } catch (err) {
      if (dialog.open) status('error', err.message);
    } finally {
      busy = false;
      if (dialog.open) updateForm();
    }
  };

  getJson('GET', '/api/models').then((list) => {
    models = list.filter((m) => m.rig);
    const select = q('[data-model]');
    if (!models.length) status('error', 'Todavía no tienes ningún modelo con huesos. Créalo primero en "Modelos 3D".');
    const last = rememberModel();
    select.innerHTML = models.map((m) => `<option value="${esc(m.id)}" ${m.id === last ? 'selected' : ''}>${esc(m.title)}</option>`).join('');
    updateForm();
  }).catch((err) => status('error', err.message));

  updateForm();
  showFirst();
}
