// Vistas de "Modelos 3D": lista de modelos y editor de articulaciones para ponerles huesos.
const enc = encodeURIComponent;
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

async function api(method, url, body) {
  const opts = { method };
  if (body instanceof Blob) opts.body = body;
  else if (body !== undefined) {
    opts.headers = { 'Content-Type': 'application/json' };
    opts.body = JSON.stringify(body);
  }
  const res = await fetch(url, opts);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || res.statusText);
  return data;
}

const modelApi = (id) => `/api/models/${enc(id)}`;
const fileUrl = (id, file, v) => `/models/${enc(id)}/${file}?v=${v}`;

/* ---------- Lista ---------- */

export async function showModels(main) {
  const models = await api('GET', '/api/models');
  let alive = true;
  main.innerHTML = `
    <div class="topbar">
      <div>
        <h1>Modelos 3D</h1>
        <span class="muted small">Sube un personaje sin huesos y ponle un esqueleto.</span>
      </div>
      <div class="actions">
        <button id="mdSample">Crear maniquí de prueba</button>
        <button id="mdUpload" class="primary">Subir modelo</button>
        <input id="mdFile" type="file" accept=".glb,.fbx,.obj" hidden>
      </div>
    </div>
    <p id="mdStatus" class="status" hidden></p>
    <div class="grid">
      ${models.length ? models.map((m) => `
        <a class="card" href="#/models/${enc(m.id)}">
          <div class="thumb"><img src="${fileUrl(m.id, m.rig ? 'test.png' : 'front.png', m.rig ? m.rig.createdAt : m.version)}" alt=""></div>
          <div class="card-body"><strong>${esc(m.title)}</strong><small>${m.rig ? 'Con huesos' : 'Sin huesos todavía'}</small></div>
        </a>`).join('') : `
        <div class="empty drop">
          <h2>Aún no hay modelos</h2>
          <p>Sube un archivo <b>.glb</b>, <b>.fbx</b> u <b>.obj</b> de un personaje de pie con los brazos separados del cuerpo (pose T o A), o crea el maniquí de prueba.</p>
        </div>`}
    </div>`;

  const status = main.querySelector('#mdStatus');
  const buttons = main.querySelectorAll('.actions button');
  async function create(message, request) {
    buttons.forEach((b) => (b.disabled = true));
    status.hidden = false;
    status.className = 'status busy';
    status.textContent = message;
    try {
      const model = await request();
      if (alive) location.hash = `#/models/${enc(model.id)}`;
    } catch (err) {
      status.className = 'status error';
      status.textContent = err.message;
      buttons.forEach((b) => (b.disabled = false));
    }
  }

  const input = main.querySelector('#mdFile');
  main.querySelector('#mdUpload').onclick = () => input.click();
  input.onchange = () => {
    const file = input.files[0];
    input.value = '';
    if (file) create(`Subiendo y preparando "${file.name}"…`, () => api('POST', `/api/models?name=${enc(file.name)}`, file));
  };
  main.querySelector('#mdSample').onclick = () => create('Creando el maniquí…', () => api('POST', '/api/models/mannequin'));

  return () => { alive = false; };
}

/* ---------- Editor de huesos ---------- */

const PART_NAMES = { shoulder: 'Hombro', elbow: 'Codo', wrist: 'Muñeca', hand: 'Punta de la mano', hip: 'Cadera', knee: 'Rodilla', ankle: 'Tobillo', toe: 'Punta del pie' };
const CENTER_NAMES = { pelvis: 'Pelvis', chest: 'Pecho', neck: 'Base del cuello', head: 'Base de la cabeza', headTop: 'Coronilla' };

function jointName(key) {
  const [part, side] = key.split('.');
  if (!side) return CENTER_NAMES[part];
  const feminine = ['wrist', 'hand', 'hip', 'knee', 'toe'].includes(part);
  const sideName = side === 'L' ? (feminine ? 'izquierda' : 'izquierdo') : (feminine ? 'derecha' : 'derecho');
  return `${PART_NAMES[part]} ${sideName}`;
}

const LINKS = [['pelvis', 'chest'], ['chest', 'neck'], ['neck', 'head'], ['head', 'headTop']].concat(
  ...['L', 'R'].map((s) => [
    ['neck', `shoulder.${s}`], [`shoulder.${s}`, `elbow.${s}`], [`elbow.${s}`, `wrist.${s}`], [`wrist.${s}`, `hand.${s}`],
    ['pelvis', `hip.${s}`], [`hip.${s}`, `knee.${s}`], [`knee.${s}`, `ankle.${s}`], [`ankle.${s}`, `toe.${s}`],
  ]),
);

const sideClass = (key) => (key.endsWith('.L') ? 'left' : key.endsWith('.R') ? 'right' : 'center');

export async function showModel(main, id) {
  let model = await api('GET', modelApi(id));
  let joints = structuredClone(model.joints);
  let symmetric = true;
  let busy = false;
  let alive = true;
  let saveTimer = null;
  let stale = false; // los puntos cambiaron después de crear los huesos

  main.innerHTML = `
    <div class="topbar">
      <div>
        <a class="back" href="#/models">← Modelos 3D</a>
        <h1 id="mdTitle"></h1>
      </div>
      <div class="actions">
        <button id="mdRename">Renombrar</button>
        <button id="mdRotate" title="Si el modelo no mira de frente en la vista de la izquierda">⟳ Girar 90°</button>
        <button id="mdDelete" class="danger">Eliminar</button>
      </div>
    </div>
    <p class="muted">Arrastra cada punto hasta su articulación. En <b>Frente</b> el personaje debe mirarte; en <b>Perfil</b> ajustas la profundidad.</p>
    <p id="mdHadRig" class="warn small" hidden>Este archivo ya traía huesos: se reemplazarán por los nuevos.</p>
    <div class="joint-views">
      <figure><figcaption>Frente</figcaption><div class="joint-view" data-view="front"><img alt="Vista de frente"><svg viewBox="0 0 1000 1000"></svg></div></figure>
      <figure><figcaption>Perfil</figcaption><div class="joint-view" data-view="side"><img alt="Vista de perfil"><svg viewBox="0 0 1000 1000"></svg></div></figure>
    </div>
    <div class="jointbar">
      <span id="mdJoint" class="joint-label muted">Pasa el cursor sobre un punto para ver su nombre.</span>
      <label><input type="checkbox" id="mdSym" checked> Simétrico</label>
      <button id="mdReset">Restablecer puntos</button>
      <button id="mdRig" class="primary">Crear huesos</button>
    </div>
    <p id="mdStatus" class="status" hidden></p>
    <section id="mdResult"></section>`;

  const $ = (sel) => main.querySelector(sel);
  const views = [...main.querySelectorAll('.joint-view')].map((el) => ({
    el,
    img: el.querySelector('img'),
    svg: el.querySelector('svg'),
    axis: el.dataset.view === 'front' ? 0 : 1, // eje del mundo que va en horizontal
  }));

  // Mundo (Blender, Z arriba) ↔ coordenadas 0..1000 de la imagen.
  const toView = (v, p) => {
    const { center, scale } = model.view;
    return [(0.5 + (p[v.axis] - center[v.axis]) / scale) * 1000, (0.5 - (p[2] - center[2]) / scale) * 1000];
  };
  const toWorld = (v, x, y) => {
    const { center, scale } = model.view;
    return [center[v.axis] + (x / 1000 - 0.5) * scale, center[2] + (0.5 - y / 1000) * scale];
  };

  function drawJoints() {
    for (const v of views) {
      // De perfil, con simetría, los dos lados coinciden: basta mostrar uno.
      const visible = (key) => !(v.axis === 1 && symmetric && key.endsWith('.R'));
      const lines = LINKS.filter(([a, b]) => visible(a) && visible(b)).map(([a, b]) => {
        const [x1, y1] = toView(v, joints[a]);
        const [x2, y2] = toView(v, joints[b]);
        return `<line class="${sideClass(b)}" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"/>`;
      });
      const dots = Object.keys(joints).filter(visible).map((key) => {
        const [x, y] = toView(v, joints[key]);
        return `<circle class="${sideClass(key)}" data-joint="${key}" cx="${x}" cy="${y}" r="9"><title>${jointName(key)}</title></circle>`;
      });
      v.svg.innerHTML = lines.join('') + dots.join('');
    }
  }

  function moveJoint(v, key, x, y) {
    const [h, z] = toWorld(v, x, y);
    const p = [...joints[key]];
    p[v.axis] = h;
    p[2] = z;
    const [part, side] = key.split('.');
    if (symmetric && !side) p[0] = model.view.center[0];
    joints[key] = p;
    if (symmetric && side) joints[`${part}.${side === 'L' ? 'R' : 'L'}`] = [2 * model.view.center[0] - p[0], p[1], p[2]];
    drawJoints();
  }

  function save() {
    clearTimeout(saveTimer);
    saveTimer = null;
    return api('PATCH', modelApi(id), { joints }).catch((err) => setStatus('error', err.message));
  }
  function changed() {
    if (model.rig) {
      stale = true;
      renderResult();
    }
    clearTimeout(saveTimer);
    saveTimer = setTimeout(save, 500);
  }

  for (const v of views) {
    let drag = null;
    const point = (e) => {
      const r = v.svg.getBoundingClientRect();
      return [((e.clientX - r.left) / r.width) * 1000, ((e.clientY - r.top) / r.height) * 1000];
    };
    v.svg.addEventListener('pointerdown', (e) => {
      const key = e.target.dataset?.joint;
      if (!key || busy) return;
      e.preventDefault();
      // Se guarda la distancia al centro del punto para que no salte al agarrarlo.
      const [px, py] = point(e);
      const [jx, jy] = toView(v, joints[key]);
      drag = { key, dx: jx - px, dy: jy - py, moved: false };
      v.svg.setPointerCapture(e.pointerId);
      $('#mdJoint').textContent = jointName(key);
    });
    v.svg.addEventListener('pointermove', (e) => {
      if (!drag) {
        const key = e.target.dataset?.joint;
        if (key) $('#mdJoint').textContent = jointName(key);
        return;
      }
      const [x, y] = point(e);
      moveJoint(v, drag.key, Math.min(1000, Math.max(0, x + drag.dx)), Math.min(1000, Math.max(0, y + drag.dy)));
      drag.moved = true;
    });
    const end = () => {
      if (drag?.moved) changed();
      drag = null;
    };
    v.svg.addEventListener('pointerup', end);
    v.svg.addEventListener('pointercancel', end);
  }

  function setStatus(kind, text) {
    const el = $('#mdStatus');
    if (!el) return;
    el.hidden = !text;
    el.className = `status ${kind}`;
    el.textContent = text || '';
  }

  function setBusy(value) {
    busy = value;
    for (const sel of ['#mdRotate', '#mdDelete', '#mdReset', '#mdRig', '#mdSym']) $(sel).disabled = value;
  }

  function render() {
    $('#mdTitle').textContent = model.title;
    $('#mdHadRig').hidden = !model.hadRig;
    for (const v of views) v.img.src = fileUrl(id, `${v.el.dataset.view}.png`, model.version);
    drawJoints();
    renderResult();
  }

  function renderResult() {
    const el = $('#mdResult');
    if (!model.rig) {
      el.innerHTML = '';
      return;
    }
    const v = model.rig.createdAt;
    const name = model.title.replace(/[<>:"/\\|?*]/g, '') || 'modelo';
    const warning = model.rig.method === 'cercania'
      ? 'Los pesos se repartieron solo por cercanía, así que la deformación puede ser mala. Suele pasar con mallas hechas de muchas piezas.'
      : model.rig.method === 'proxy'
        ? 'La malla tiene piezas sueltas o huecos: los pesos se calcularon sobre una copia simplificada. Revisa bien la pose de prueba.'
        : '';
    el.innerHTML = `
      <h2>Resultado</h2>
      ${stale ? '<p class="warn">Moviste puntos: pulsa <b>Crear huesos</b> para actualizar.</p>' : ''}
      ${warning ? `<p class="warn">${warning}</p>` : ''}
      <div class="rig-previews">
        <figure><img src="${fileUrl(id, 'rest.png', v)}" alt="Modelo en reposo"><figcaption>En reposo</figcaption></figure>
        <figure><img src="${fileUrl(id, 'test.png', v)}" alt="Pose de prueba"><figcaption>Pose de prueba: revisa hombros, codos y rodillas</figcaption></figure>
      </div>
      <div class="downloads">
        <span class="muted">${model.rig.bones} huesos · Descargar:</span>
        <a class="button primary" href="${fileUrl(id, 'rigged.glb', v)}" download="${esc(name)}_huesos.glb">⬇ GLB</a>
        <a class="button" href="${fileUrl(id, 'rigged.fbx', v)}" download="${esc(name)}_huesos.fbx">⬇ FBX</a>
        <a class="button" href="${fileUrl(id, 'rigged.blend', v)}" download="${esc(name)}_huesos.blend">⬇ Blender</a>
      </div>
      ${lastDownloads(model.pose, 'posed', 'Última pose', name)}
      ${lastDownloads(model.anim, 'anim', model.anim ? `Última animación (${model.anim.frames} frames)` : '', name)}`;
  }

  function lastDownloads(entry, base, label, name) {
    if (!entry) return '';
    const link = (ext, text) => `<a class="button" href="${fileUrl(id, `${base}.${ext}`, entry.createdAt)}" download="${esc(name)}_${base === 'anim' ? 'animacion' : 'pose'}.${ext}">⬇ ${text}</a>`;
    return `<div class="downloads"><span class="muted">${label}:</span>${link('glb', 'GLB')}${link('fbx', 'FBX')}${link('blend', 'Blender')}</div>`;
  }

  $('#mdSym').onchange = (e) => {
    symmetric = e.target.checked;
    drawJoints();
  };
  $('#mdReset').onclick = () => {
    joints = structuredClone(model.suggested);
    drawJoints();
    changed();
  };
  $('#mdRig').onclick = async () => {
    clearTimeout(saveTimer);
    saveTimer = null;
    setBusy(true);
    setStatus('busy', 'Blender está creando los huesos…');
    try {
      const updated = await api('POST', `${modelApi(id)}/rig`, { joints });
      if (!alive) return;
      model = updated;
      stale = false;
      setStatus('', '');
      renderResult();
      $('#mdResult').scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (err) {
      if (!alive) return;
      model.rig = null;
      renderResult();
      setStatus('error', err.message);
    }
    setBusy(false);
  };
  $('#mdRotate').onclick = async () => {
    if (!confirm('Al girar el modelo se vuelven a proponer los puntos y se borran los huesos creados. ¿Continuar?')) return;
    clearTimeout(saveTimer);
    saveTimer = null;
    setBusy(true);
    setStatus('busy', 'Girando el modelo…');
    try {
      const updated = await api('POST', `${modelApi(id)}/rotate`);
      if (!alive) return;
      model = updated;
      joints = structuredClone(model.joints);
      stale = false;
      setStatus('', '');
      render();
    } catch (err) {
      if (!alive) return;
      setStatus('error', err.message);
    }
    setBusy(false);
  };
  $('#mdRename').onclick = async () => {
    const title = prompt('Nuevo nombre del modelo', model.title);
    if (!title?.trim()) return;
    model.title = (await api('PATCH', modelApi(id), { title })).title;
    $('#mdTitle').textContent = model.title;
    renderResult();
  };
  $('#mdDelete').onclick = async () => {
    if (!confirm(`¿Eliminar el modelo "${model.title}"? No se puede deshacer.`)) return;
    clearTimeout(saveTimer);
    saveTimer = null;
    await api('DELETE', modelApi(id));
    location.hash = '#/models';
  };

  render();

  return () => {
    alive = false;
    if (saveTimer) save(); // no perder el último ajuste al salir
  };
}
