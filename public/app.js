import { showModels, showModel } from './models.js';
import { openPoseDialog } from './pose.js';
import { openAnimDialog } from './anim.js';

const $ = (sel, el = document) => el.querySelector(sel);
const enc = encodeURIComponent;
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const pad = (n) => String(n).padStart(5, '0');
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const fmtTime = (s) => `${Math.floor(s / 60)}:${(s % 60).toFixed(2).padStart(5, '0')}`;

const main = $('#main');
let folders = [];
let cleanup = null;

const ICON = {
  first: '<path d="M11 5v14L3 12zM21 5v14l-8-7z"/>',
  prev: '<path d="M6 5h2v14H6zM18 5v14L9 12z"/>',
  play: '<path d="M7 4v16l13-8z"/>',
  pause: '<path d="M6 4h4v16H6zM14 4h4v16h-4z"/>',
  next: '<path d="M16 5h2v14h-2zM6 5v14l9-7z"/>',
  last: '<path d="M3 5v14l8-7zM13 5v14l8-7z"/>',
};
const icon = (name) => `<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true">${ICON[name]}</svg>`;

async function api(method, url, body) {
  const opts = { method, headers: {} };
  if (body !== undefined) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  const res = await fetch(url, opts);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || res.statusText);
  return data;
}

const clipApi = (folder, id) => `/api/folders/${enc(folder)}/clips/${enc(id)}`;
const frameUrl = (folder, clip, i) => `/library/${enc(folder)}/${enc(clip.id)}/frames/${pad(i + 1)}.jpg?v=${clip.extractedAt || 0}`;
const videoUrl = (folder, clip) => `/library/${enc(folder)}/${enc(clip.id)}/${enc(clip.videoFile)}?v=${clip.createdAt}`;

function route() {
  try {
    const parts = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean).map(decodeURIComponent);
    if (parts[0] === 'f' && parts[1]) {
      const r = { folder: parts[1], clip: parts[2] || null };
      if (parts[3] === 'sheet') r.sheet = true;
      if (parts[3] === 'frame') r.frame = Math.max(0, (parseInt(parts[4], 10) || 1) - 1); // en la URL va 1-based
      return r;
    }
    if (parts[0] === 'compare' && parts.length >= 3) return { compare: parts.slice(1) };
    if (parts[0] === 'models') return { models: true, model: parts[1] || null };
  } catch {}
  return {};
}

/* ---------- Barra lateral ---------- */

async function loadFolders() {
  folders = await api('GET', '/api/folders');
  renderSidebar();
}

function renderSidebar() {
  const { folder: current, models } = route();
  $('#modelsLink').classList.toggle('active', Boolean(models));
  $('#folderList').innerHTML = folders.length
    ? folders.map((f) => `
        <a href="#/f/${enc(f.name)}" data-folder="${esc(f.name)}" class="${f.name === current ? 'active' : ''}">
          <span>${esc(f.name)}</span><small>${f.clips}</small>
        </a>`).join('')
    : '<p class="muted small">Aún no hay carpetas.</p>';
}

// Arrastrar un video (tarjeta) sobre una carpeta de la barra lateral lo mueve allí.
const CLIP_MIME = 'application/x-frameref-clip';
const folderList = $('#folderList');
folderList.addEventListener('dragover', (e) => {
  const link = e.target.closest('a[data-folder]');
  if (!link || !e.dataTransfer.types.includes(CLIP_MIME)) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = 'move';
  link.classList.add('drop-target');
});
folderList.addEventListener('dragleave', (e) => {
  const link = e.target.closest('a[data-folder]');
  if (link && !link.contains(e.relatedTarget)) link.classList.remove('drop-target');
});
folderList.addEventListener('drop', async (e) => {
  const link = e.target.closest('a[data-folder]');
  if (!link || !e.dataTransfer.types.includes(CLIP_MIME)) return;
  e.preventDefault();
  link.classList.remove('drop-target');
  const { folder, id } = JSON.parse(e.dataTransfer.getData(CLIP_MIME));
  if (folder !== link.dataset.folder) await moveClip(folder, id, link.dataset.folder);
});

async function moveClip(folder, id, to) {
  try {
    await api('POST', `${clipApi(folder, id)}/move`, { to });
  } catch (err) {
    return alert(err.message);
  }
  await loadFolders();
  router();
}

$('#newFolderForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const input = $('#newFolderName');
  if (!input.value.trim()) return input.focus();
  try {
    const { name } = await api('POST', '/api/folders', { name: input.value });
    input.value = '';
    await loadFolders();
    location.hash = `#/f/${enc(name)}`;
  } catch (err) {
    alert(err.message);
  }
});

/* ---------- Router ---------- */

async function router() {
  if (cleanup) {
    cleanup();
    cleanup = null;
  }
  const r = route();
  renderSidebar();
  try {
    if (r.models) {
      const leave = r.model ? await showModel(main, r.model) : await showModels(main);
      cleanup = leave;
    } else if (r.compare) await showCompare(r.compare);
    else if (r.folder && r.clip && r.sheet) await showSheet(r.folder, r.clip);
    else if (r.folder && r.clip) await showPlayer(r.folder, r.clip, r.frame);
    else if (r.folder) await showFolder(r.folder);
    else if (folders.length) location.replace(`#/f/${enc(folders[0].name)}`);
    else showWelcome();
  } catch (err) {
    main.innerHTML = `<div class="empty"><h2>No se pudo abrir</h2><p>${esc(err.message)}</p><a class="button" href="#/">Volver</a></div>`;
  }
}

function showWelcome() {
  main.innerHTML = `
    <div class="empty">
      <h2>Tu biblioteca de referencias</h2>
      <p>Crea una carpeta en la barra lateral (por ejemplo <b>Caminatas</b>, <b>Saltos</b>, <b>Acting</b>) y sube videos para estudiarlos frame a frame.</p>
    </div>`;
  $('#newFolderName').focus();
}

/* ---------- Vista de carpeta ---------- */

const SORTS = {
  custom: 'Mi orden',
  recent: 'Más recientes',
  oldest: 'Más antiguos',
  name: 'Nombre (A-Z)',
};

function getSort(folder) {
  try {
    return localStorage.getItem(`sort:${folder}`) || 'recent';
  } catch {
    return 'recent';
  }
}
function setSort(folder, mode) {
  try {
    localStorage.setItem(`sort:${folder}`, mode);
  } catch {}
}

function sortClips(clips, mode) {
  const list = [...clips];
  if (mode === 'name') list.sort((a, b) => a.title.localeCompare(b.title, 'es', { numeric: true, sensitivity: 'base' }));
  else if (mode === 'oldest') list.sort((a, b) => a.createdAt - b.createdAt);
  else if (mode === 'custom') list.sort((a, b) => (a.order ?? Infinity) - (b.order ?? Infinity) || b.createdAt - a.createdAt);
  else list.sort((a, b) => b.createdAt - a.createdAt);
  return list;
}

async function showFolder(folder) {
  const clips = await api('GET', `/api/folders/${enc(folder)}/clips`);
  let sort = getSort(folder);
  main.innerHTML = `
    <header class="topbar">
      <div><h1>${esc(folder)}</h1><small class="muted">${clips.length} video${clips.length === 1 ? '' : 's'}</small></div>
      <div class="actions">
        <label class="sort muted">Ordenar
          <select id="sortSel">${Object.entries(SORTS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select>
        </label>
        <button id="renameFolder" class="ghost">Renombrar</button>
        <button id="deleteFolder" class="ghost danger">Eliminar carpeta</button>
        <label class="button primary">Subir video<input type="file" id="fileInput" accept="video/*" hidden></label>
      </div>
    </header>
    <section class="grid" id="grid"></section>
    ${clips.length ? '<p class="hint">Arrastra los videos para ordenarlos a tu gusto, o suéltalos sobre otra carpeta de la izquierda para moverlos.</p>' : ''}`;

  const grid = $('#grid');
  const sortSel = $('#sortSel');
  sortSel.value = sort;
  const renderGrid = () => {
    grid.innerHTML = clips.length
      ? sortClips(clips, sort).map((c) => clipCard(folder, c)).join('')
      : '<div class="empty drop">Arrastra un video aquí o usa <b>Subir video</b>.</div>';
  };
  renderGrid();
  sortSel.addEventListener('change', () => {
    sort = sortSel.value;
    setSort(folder, sort);
    renderGrid();
  });

  // Reordenar arrastrando tarjetas.
  let dragId = null;
  let dragCard = null;
  let moved = false;
  grid.addEventListener('dragstart', (e) => {
    const card = e.target.closest('.card');
    if (!card) return;
    dragId = card.dataset.id;
    dragCard = card;
    moved = false;
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData(CLIP_MIME, JSON.stringify({ folder, id: dragId }));
    requestAnimationFrame(() => dragCard === card && card.classList.add('dragged'));
  });
  grid.addEventListener('dragover', (e) => {
    if (!dragId) return;
    e.preventDefault();
    const card = e.target.closest('.card');
    if (!card || card === dragCard) return;
    const r = card.getBoundingClientRect();
    const after = e.clientX > r.left + r.width / 2;
    if (after ? card.nextElementSibling !== dragCard : card.previousElementSibling !== dragCard) {
      card[after ? 'after' : 'before'](dragCard);
      moved = true;
    }
  });
  grid.addEventListener('drop', (e) => {
    if (dragId) e.preventDefault();
  });
  grid.addEventListener('dragend', async () => {
    const card = dragCard;
    const wasMoved = moved;
    card?.classList.remove('dragged');
    dragId = null;
    dragCard = null;
    moved = false;
    if (!wasMoved || !card?.isConnected) return;
    const ids = [...grid.querySelectorAll('.card')].map((c) => c.dataset.id);
    ids.forEach((id, index) => (clips.find((c) => c.id === id).order = index));
    sort = 'custom';
    sortSel.value = sort;
    setSort(folder, sort);
    await api('PUT', `/api/folders/${enc(folder)}/order`, { ids }).catch((err) => alert(err.message));
  });

  $('#fileInput').addEventListener('change', (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (file) startNewClip(folder, file);
  });
  $('#renameFolder').addEventListener('click', async () => {
    const name = prompt('Nuevo nombre de la carpeta:', folder);
    if (!name || name === folder) return;
    try {
      const res = await api('PATCH', `/api/folders/${enc(folder)}`, { name });
      setSort(res.name, sort);
      await loadFolders();
      location.hash = `#/f/${enc(res.name)}`;
    } catch (err) {
      alert(err.message);
    }
  });
  $('#deleteFolder').addEventListener('click', async () => {
    if (!confirm(`¿Eliminar la carpeta "${folder}" con todos sus videos y frames? No se puede deshacer.`)) return;
    await api('DELETE', `/api/folders/${enc(folder)}`);
    await loadFolders();
    location.hash = '#/';
  });

  // Soltar archivos de video desde el explorador para subirlos.
  const hasFiles = (e) => e.dataTransfer.types.includes('Files');
  const onDragOver = (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    main.classList.add('dragging');
  };
  const onDragLeave = (e) => {
    if (e.target === main || !main.contains(e.relatedTarget)) main.classList.remove('dragging');
  };
  const onDrop = (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    main.classList.remove('dragging');
    const file = [...e.dataTransfer.files].find((f) => f.type.startsWith('video/')) || e.dataTransfer.files[0];
    if (file) startNewClip(folder, file);
  };
  main.addEventListener('dragover', onDragOver);
  main.addEventListener('dragleave', onDragLeave);
  main.addEventListener('drop', onDrop);
  cleanup = () => {
    main.removeEventListener('dragover', onDragOver);
    main.removeEventListener('dragleave', onDragLeave);
    main.removeEventListener('drop', onDrop);
    main.classList.remove('dragging');
  };
}

function clipCard(folder, c) {
  const ready = c.status === 'ready' && c.frameCount > 0;
  return `
    <a class="card" href="#/f/${enc(folder)}/${enc(c.id)}" data-id="${esc(c.id)}" draggable="true">
      <div class="thumb">${ready ? `<img loading="lazy" draggable="false" src="${frameUrl(folder, c, 0)}" alt="">` : '<span>Sin frames</span>'}</div>
      <div class="card-body">
        <strong>${esc(c.title)}</strong>
        <small>${ready ? `${c.frameCount} frames · ${c.extraction.fps} fps · ${c.width}×${c.height}` : 'Pendiente de extraer'}</small>
      </div>
    </a>`;
}

/* ---------- Subida y extracción ---------- */

function uploadVideo(folder, file, onProgress, signal) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `/api/folders/${enc(folder)}/clips?name=${enc(file.name)}`);
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    xhr.onload = () => {
      let data = {};
      try {
        data = JSON.parse(xhr.responseText);
      } catch {}
      if (xhr.status < 300) resolve(data);
      else reject(new Error(data.error || 'Error al subir el video'));
    };
    xhr.onerror = () => reject(new Error('Error de red al subir el video'));
    xhr.onabort = () => reject(new DOMException('Cancelado', 'AbortError'));
    signal.addEventListener('abort', () => xhr.abort());
    xhr.send(file);
  });
}

function waitEvent(el, name) {
  return new Promise((resolve, reject) => {
    const ok = () => {
      el.removeEventListener('error', fail);
      resolve();
    };
    const fail = () => {
      el.removeEventListener(name, ok);
      reject(new Error('El navegador no puede leer este video. Prueba con MP4 (H.264) o WebM.'));
    };
    el.addEventListener(name, ok, { once: true });
    el.addEventListener('error', fail, { once: true });
  });
}

// Algunos WebM (p. ej. grabaciones del navegador) no declaran duración: se fuerza a calcularla.
async function ensureDuration(video) {
  if (Number.isFinite(video.duration)) return video.duration;
  video.currentTime = 1e7;
  await waitEvent(video, 'seeked');
  const d = video.duration;
  video.currentTime = 0;
  await waitEvent(video, 'seeked');
  return d;
}

function seek(video, t) {
  const p = waitEvent(video, 'seeked');
  video.currentTime = t;
  return p;
}

async function extractFrames(src, s, onFrame, onProgress, signal) {
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.src = src;
  try {
    await waitEvent(video, 'loadeddata');
    const duration = await ensureDuration(video);
    const start = clamp(s.start, 0, duration);
    const end = s.end > start ? Math.min(s.end, duration) : duration;
    const total = Math.max(1, Math.floor((end - start) * s.fps + 1e-6));
    const width = Math.max(2, Math.round(video.videoWidth * s.scale));
    const height = Math.max(2, Math.round(video.videoHeight * s.scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingQuality = 'high';

    const pending = new Set();
    for (let i = 0; i < total; i++) {
      if (signal.aborted) throw new DOMException('Cancelado', 'AbortError');
      await seek(video, Math.min(start + i / s.fps + 0.0005, duration - 0.001));
      ctx.drawImage(video, 0, 0, width, height);
      const blob = await new Promise((r) => canvas.toBlob(r, 'image/jpeg', s.quality));
      const p = onFrame(i, blob).finally(() => pending.delete(p));
      pending.add(p);
      if (pending.size >= 6) await Promise.race(pending);
      onProgress((i + 1) / total, i + 1, total);
    }
    await Promise.all(pending);
    return { total, width, height, duration, videoWidth: video.videoWidth, videoHeight: video.videoHeight };
  } finally {
    video.removeAttribute('src');
    video.load();
  }
}

async function extractInto(folder, clip, src, s, ui) {
  const base = clipApi(folder, clip.id);
  await api('DELETE', `${base}/frames`);
  await api('PATCH', base, { title: s.title, status: 'pending', frameCount: 0 });
  const putFrame = async (i, blob) => {
    const res = await fetch(`${base}/frames/${i + 1}`, { method: 'PUT', body: blob, signal: ui.signal });
    if (!res.ok) throw new Error(`No se pudo guardar el frame ${i + 1}`);
  };
  const info = await extractFrames(src, s, putFrame, (p, n, t) => ui.status(`Extrayendo frame ${n} de ${t}…`, p), ui.signal);
  return api('PATCH', base, {
    status: 'ready',
    frameCount: info.total,
    width: info.width,
    height: info.height,
    duration: info.duration,
    videoWidth: info.videoWidth,
    videoHeight: info.videoHeight,
    extraction: { fps: s.fps, quality: s.quality, scale: s.scale, start: s.start, end: s.end },
    playFps: s.fps,
    extractedAt: Date.now(),
    marks: [],
    frameNotes: {},
  });
}

function startNewClip(folder, file) {
  const src = URL.createObjectURL(file);
  openExtractDialog({
    heading: 'Nuevo video',
    src,
    title: file.name.replace(/\.[^.]+$/, ''),
    async run(s, ui) {
      ui.status('Subiendo video…', 0);
      const clip = await uploadVideo(folder, file, (p) => ui.status(`Subiendo video… ${Math.round(p * 100)}%`, p), ui.signal);
      return extractInto(folder, clip, src, s, ui);
    },
    onDone: async (clip) => {
      await loadFolders();
      location.hash = `#/f/${enc(folder)}/${enc(clip.id)}`;
    },
    onClose: () => URL.revokeObjectURL(src),
  });
}

function openExtractDialog({ heading, src, title, settings = {}, run, onDone, onClose }) {
  const dlg = $('#extractDialog');
  const form = $('#extractForm');
  const F = form.elements;
  const preview = $('#exPreview');
  const progress = $('#exProgress');
  let controller = null;
  let duration = 0;

  $('#exHeading').textContent = heading;
  F.clipTitle.value = title;
  F.fps.value = settings.fps ?? 24;
  F.scale.value = String(settings.scale ?? 1);
  F.quality.value = Math.round((settings.quality ?? 0.85) * 100);
  F.start.value = settings.start ?? 0;
  F.end.value = settings.end || '';
  progress.hidden = true;
  $('#exInfo').textContent = 'Cargando video…';

  const read = () => ({
    title: F.clipTitle.value.trim(),
    fps: clamp(Math.round(+F.fps.value) || 24, 1, 120),
    scale: +F.scale.value,
    quality: +F.quality.value / 100,
    start: Math.max(0, +F.start.value || 0),
    end: +F.end.value || 0,
  });
  const update = () => {
    $('#qVal').textContent = F.quality.value;
    if (!duration) return;
    const s = read();
    const end = s.end > s.start ? Math.min(s.end, duration) : duration;
    const frames = Math.max(1, Math.floor((end - s.start) * s.fps + 1e-6));
    const w = Math.round(preview.videoWidth * s.scale);
    const h = Math.round(preview.videoHeight * s.scale);
    $('#exEstimate').innerHTML = `≈ <b>${frames}</b> frames de <b>${w}×${h}</b> (${fmtTime(end - s.start)} de video)` +
      (frames > 3000 ? '<br><span class="warn">Son muchos frames: considera recortar o bajar los fps.</span>' : '');
  };

  preview.onloadedmetadata = async () => {
    try {
      duration = await ensureDuration(preview);
    } catch {
      return;
    }
    $('#exInfo').textContent = `Original: ${preview.videoWidth}×${preview.videoHeight} · ${fmtTime(duration)}`;
    if (!F.end.value || +F.end.value > duration) F.end.value = duration.toFixed(2);
    update();
  };
  preview.onerror = () => {
    $('#exInfo').innerHTML = '<span class="warn">El navegador no puede reproducir este formato. Conviértelo a MP4 (H.264) o WebM.</span>';
  };
  preview.src = src;

  form.oninput = update;
  form.querySelectorAll('[data-set]').forEach((btn) => {
    btn.onclick = () => {
      F[btn.dataset.set].value = preview.currentTime.toFixed(2);
      update();
    };
  });

  const status = (text, fraction) => {
    progress.hidden = false;
    progress.querySelector('span').textContent = text;
    if (fraction !== undefined) progress.querySelector('i').style.width = `${Math.round(fraction * 100)}%`;
  };
  const setBusy = (busy) => {
    for (const el of form.querySelectorAll('input, select, [data-set]')) el.disabled = busy;
    $('#exGo').disabled = busy;
    $('#exCancel').textContent = busy ? 'Detener' : 'Cancelar';
  };
  const close = () => {
    preview.pause();
    preview.removeAttribute('src');
    preview.load();
    dlg.close();
    onClose?.();
  };

  form.onsubmit = async (e) => {
    e.preventDefault();
    if (controller) return;
    const s = read();
    if (s.end && s.end <= s.start) return alert('El fin debe ser mayor que el inicio.');
    preview.pause();
    controller = new AbortController();
    setBusy(true);
    try {
      const result = await run(s, { signal: controller.signal, status });
      controller = null;
      close();
      onDone?.(result);
    } catch (err) {
      if (err.name === 'AbortError') {
        controller = null;
        close();
        await loadFolders();
        router();
        return;
      }
      status(`Error: ${err.message}`);
    } finally {
      controller = null;
      setBusy(false);
    }
  };
  $('#exCancel').onclick = () => (controller ? controller.abort() : close());
  dlg.oncancel = (e) => {
    e.preventDefault();
    if (!controller) close();
  };

  setBusy(false);
  dlg.showModal();
}

/* ---------- Descargas ---------- */

const safeFileName = (s) => String(s).replace(/[<>:"/\\|?*\x00-\x1f]/g, '').trim() || 'frames';

function downloadBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

// ZIP sin compresión (los JPG ya vienen comprimidos).
function makeZip(files) {
  const encoder = new TextEncoder();
  const parts = [];
  const central = [];
  let offset = 0;
  for (const { name, data } of files) {
    const nameBytes = encoder.encode(name);
    const crc = crc32(data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, 0x0800, true); // nombres en UTF-8
    local.setUint32(14, crc, true);
    local.setUint32(18, data.length, true);
    local.setUint32(22, data.length, true);
    local.setUint16(26, nameBytes.length, true);
    parts.push(local, nameBytes, data);

    const entry = new DataView(new ArrayBuffer(46));
    entry.setUint32(0, 0x02014b50, true);
    entry.setUint16(4, 20, true);
    entry.setUint16(6, 20, true);
    entry.setUint16(8, 0x0800, true);
    entry.setUint32(16, crc, true);
    entry.setUint32(20, data.length, true);
    entry.setUint32(24, data.length, true);
    entry.setUint16(28, nameBytes.length, true);
    entry.setUint32(42, offset, true);
    central.push(entry, nameBytes);
    offset += 30 + nameBytes.length + data.length;
  }
  const centralSize = central.reduce((n, p) => n + p.byteLength, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, centralSize, true);
  end.setUint32(16, offset, true);
  return new Blob([...parts, ...central, end], { type: 'application/zip' });
}

/* ---------- Dibujo sobre frames ---------- */

// Un trazo es { t: 'pen'|'line'|'ellipse', c: color, w: grosor, p: [[x, y], ...] }.
// Las coordenadas y el grosor son fracciones del ancho/alto del frame, así no dependen de la resolución.
function drawStrokes(ctx, strokes, W, H, alpha = 1) {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const s of strokes) {
    const pts = s.p.map(([x, y]) => [x * W, y * H]);
    ctx.strokeStyle = s.c;
    ctx.fillStyle = s.c;
    ctx.lineWidth = Math.max(1, s.w * W);
    ctx.beginPath();
    if (s.t === 'pen') {
      if (pts.length === 1) {
        ctx.arc(pts[0][0], pts[0][1], ctx.lineWidth / 2, 0, Math.PI * 2);
        ctx.fill();
        continue;
      }
      ctx.moveTo(...pts[0]);
      for (let k = 1; k < pts.length - 1; k++) {
        ctx.quadraticCurveTo(pts[k][0], pts[k][1], (pts[k][0] + pts[k + 1][0]) / 2, (pts[k][1] + pts[k + 1][1]) / 2);
      }
      ctx.lineTo(...pts[pts.length - 1]);
    } else if (s.t === 'line') {
      ctx.moveTo(...pts[0]);
      ctx.lineTo(...pts[1]);
    } else if (s.t === 'ellipse') {
      const [a, b] = pts;
      ctx.ellipse((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, Math.abs(b[0] - a[0]) / 2, Math.abs(b[1] - a[1]) / 2, 0, 0, Math.PI * 2);
    }
    ctx.stroke();
  }
  ctx.restore();
}

function distToSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 ? clamp(((px - ax) * dx + (py - ay) * dy) / len2, 0, 1) : 0;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

// ¿El punto (x, y) normalizado toca el trazo? `tol` está en píxeles del frame.
function strokeHit(s, x, y, W, H, tol) {
  const px = x * W;
  const py = y * H;
  const pts = s.p.map(([a, b]) => [a * W, b * H]);
  const reach = tol + (s.w * W) / 2;
  if (s.t === 'ellipse') {
    const cx = (pts[0][0] + pts[1][0]) / 2;
    const cy = (pts[0][1] + pts[1][1]) / 2;
    const rx = Math.abs(pts[1][0] - pts[0][0]) / 2;
    const ry = Math.abs(pts[1][1] - pts[0][1]) / 2;
    if (rx < 1 || ry < 1) return Math.hypot(px - cx, py - cy) < reach + Math.max(rx, ry);
    return Math.abs(Math.hypot((px - cx) / rx, (py - cy) / ry) - 1) * Math.min(rx, ry) < reach;
  }
  if (pts.length === 1) return Math.hypot(px - pts[0][0], py - pts[0][1]) < reach;
  for (let k = 1; k < pts.length; k++) {
    if (distToSegment(px, py, pts[k - 1][0], pts[k - 1][1], pts[k][0], pts[k][1]) < reach) return true;
  }
  return false;
}

/* ---------- Reproductor frame a frame ---------- */

async function showPlayer(folder, clipId, startFrame = 0) {
  const base = clipApi(folder, clipId);
  const [clip, drawings] = await Promise.all([api('GET', base), api('GET', `${base}/drawings`).catch(() => ({}))]);
  const ready = clip.status === 'ready' && clip.frameCount > 0;
  const N = clip.frameCount;
  const ex = clip.extraction || {};

  main.innerHTML = `
    <div class="player">
      <header class="topbar">
        <div>
          <a class="back" href="#/f/${enc(folder)}">← ${esc(folder)}</a>
          <h1>${esc(clip.title)}</h1>
          <small class="muted">${ready
            ? `${N} frames · extraído a ${ex.fps} fps · ${clip.width}×${clip.height} · JPG ${Math.round(ex.quality * 100)}%`
            : 'Este video aún no tiene frames extraídos.'}</small>
        </div>
        <div class="actions">
          <button id="renameClip" class="ghost">Renombrar</button>
          <select id="moveClip" title="Mover este video a otra carpeta">
            <option value="">Mover a…</option>
            ${folders.filter((f) => f.name !== folder).map((f) => `<option value="${esc(f.name)}">${esc(f.name)}</option>`).join('')}
          </select>
          ${ready ? `<a class="button ghost" href="#/f/${enc(folder)}/${enc(clip.id)}/sheet" title="Ver todos los frames en una cuadrícula">Hoja de contactos</a>` : ''}
          ${ready ? `<a class="button ghost" href="#/compare/${enc(folder)}/${enc(clip.id)}" title="Compararlo con otro video, o con otro frame del mismo">Comparar</a>` : ''}
          <a class="button ghost" href="${videoUrl(folder, clip)}" target="_blank">Video original</a>
          <button id="reextract" class="${ready ? 'ghost' : 'primary'}">${ready ? 'Re-extraer frames' : 'Extraer frames'}</button>
          <button id="deleteClip" class="ghost danger">Eliminar</button>
        </div>
      </header>
      ${ready ? `
      <div class="stage" id="stage">
        <div class="layer" id="layer">
          <img id="frame" alt="" draggable="false">
          <img id="onion" alt="" draggable="false" hidden>
          <canvas id="draw" width="${clip.width}" height="${clip.height}"></canvas>
        </div>
        <span class="zoom-badge" id="zoomBadge" title="Zoom actual (doble clic: ajustar / 100 %)"></span>
        <span class="loading" id="loading"></span>
      </div>
      <div class="timeline">
        <div class="marks" id="marks"></div>
        <div class="notedots" id="noteDots"></div>
        <input type="range" id="scrub" min="0" max="${N - 1}" value="0" step="1">
      </div>
      <div class="controls">
        <div class="group">
          <button data-act="first" title="Primer frame (Inicio)">${icon('first')}</button>
          <button data-act="prev" title="Frame anterior (←)">${icon('prev')}</button>
          <button data-act="play" id="playBtn" class="primary play" title="Reproducir / pausar (Espacio)">${icon('play')}</button>
          <button data-act="next" title="Frame siguiente (→)">${icon('next')}</button>
          <button data-act="last" title="Último frame (Fin)">${icon('last')}</button>
        </div>
        <div class="group">
          <span class="muted">Frame</span>
          <input id="counter" type="number" min="1" max="${N}" value="1" class="num">
          <span class="muted">/ ${N}</span>
        </div>
        <div class="group">
          <label class="muted">Velocidad <input id="playFps" type="number" min="1" max="120" class="num" value="${clip.playFps || ex.fps}"> fps</label>
          <label class="check"><input type="checkbox" id="loop" checked> Bucle</label>
        </div>
        <div class="group">
          <button data-act="onion" id="onionBtn" title="Papel cebolla: muestra el frame anterior (O)">Papel cebolla</button>
          <input type="range" id="onionOp" min="10" max="80" value="35" title="Opacidad del papel cebolla">
        </div>
        <div class="group">
          <button data-act="prevMark" title="Ir a la marca anterior ([)">‹</button>
          <button data-act="mark" id="markBtn" title="Marcar / desmarcar este frame como clave (K)">◆ Marca</button>
          <button data-act="nextMark" title="Ir a la marca siguiente (])">›</button>
          <button data-act="mirror" id="mirrorBtn" title="Voltear horizontalmente (M)">Espejo</button>
        </div>
        <div class="group">
          <button data-act="draw" id="drawBtn" title="Dibujar sobre el frame (P)">✏ Dibujar</button>
          <button data-act="notes" id="notesBtn" title="Notas del frame y del video (N)">📝 Notas</button>
        </div>
        <div class="group">
          <button data-act="pose" title="Poner un modelo 3D en la pose de la persona de este frame">🧍 Posar modelo</button>
          <button data-act="animate" title="Animar un modelo 3D con un tramo de este video, desde este frame">🎬 Animar</button>
        </div>
        <div class="group">
          <button data-act="zoomOut" title="Alejar (-)">−</button>
          <button data-act="zoomFit" title="Ajustar a la pantalla (0)">Ajustar</button>
          <button data-act="zoom100" title="Tamaño real, 1 píxel = 1 píxel (1)">100 %</button>
          <button data-act="zoomIn" title="Acercar (+)">+</button>
        </div>
        <div class="group">
          <button data-act="download" class="primary" title="Descargar el frame actual como JPG (D)">⬇ Descargar frame</button>
          <button data-act="downloadMarked" id="dlMarked" title="Descargar los frames marcados en un .zip">⬇ Marcados (.zip)</button>
          <button data-act="downloadAll" id="dlAll" title="Descargar todos los frames en un .zip">⬇ Todos (.zip)</button>
        </div>
      </div>
      <div class="drawbar" id="drawBar" hidden>
        <div class="group" id="tools">
          <button data-tool="pen" class="on" title="Lápiz libre">Lápiz</button>
          <button data-tool="line" title="Línea recta">Línea</button>
          <button data-tool="ellipse" title="Elipse / círculo (arrastra una esquina a la otra)">Elipse</button>
          <button data-tool="eraser" title="Borrador: toca un trazo para quitarlo">Borrador</button>
        </div>
        <div class="group" id="swatches">
          ${['#ff3b30', '#ffcc00', '#34c759', '#0a84ff', '#ffffff', '#000000'].map((c) => `<button class="swatch" data-color="${c}" style="background:${c}" title="${c}"></button>`).join('')}
          <input type="color" id="penColor" value="#ff3b30" title="Otro color">
        </div>
        <div class="group">
          <label class="muted">Grosor <input type="range" id="penWidth" min="1" max="30" value="6"></label>
        </div>
        <div class="group">
          <button data-draw="undo" title="Deshacer (Ctrl+Z)">↶ Deshacer</button>
          <button data-draw="clear" class="danger" title="Borrar todos los dibujos de este frame">Borrar frame</button>
          <button data-draw="toggle" id="showDrawings" class="on" title="Mostrar / ocultar los dibujos (H)">Ver dibujos</button>
          <button data-draw="export" title="Descargar este frame con los dibujos encima">⬇ Frame con dibujo</button>
        </div>
      </div>
      <div class="notesbar" id="notesBar" hidden>
        <label><span>Nota del frame <b id="noteFrameNo">1</b></span>
          <textarea id="frameNote" rows="3" placeholder="Ej.: aquí el peso cae sobre el talón…"></textarea>
        </label>
        <label><span>Nota general del video</span>
          <textarea id="clipNote" rows="3" placeholder="Qué quieres estudiar de este video…"></textarea>
        </label>
      </div>
      <p class="hint">
        <kbd>←</kbd><kbd>→</kbd> frame a frame · <kbd>Shift</kbd>+<kbd>←</kbd><kbd>→</kbd> 10 frames ·
        <kbd>Espacio</kbd> reproducir · <kbd>O</kbd> papel cebolla · <kbd>K</kbd> marcar · <kbd>[</kbd><kbd>]</kbd> saltar marcas · <kbd>M</kbd> espejo · <kbd>D</kbd> descargar frame<br>
        Rueda del mouse: zoom · arrastrar: mover · doble clic: ajustar / 100 % · <kbd>+</kbd><kbd>-</kbd> zoom · <kbd>0</kbd> ajustar · <kbd>1</kbd> 100 %<br>
        Dibujo: <kbd>P</kbd> activar · <kbd>H</kbd> ocultar · <kbd>Ctrl</kbd>+<kbd>Z</kbd> deshacer · clic central o rueda para mover/zoom mientras dibujas<br>
        Notas: <kbd>N</kbd> abrir · se guardan solas · los frames con nota llevan un punto azul bajo la barra
      </p>` : `
      <div class="empty"><p>Pulsa <b>Extraer frames</b> para elegir fps, resolución y calidad.</p></div>`}
    </div>`;

  $('#renameClip').addEventListener('click', async () => {
    const title = prompt('Nuevo nombre del video:', clip.title);
    if (!title || title === clip.title) return;
    await api('PATCH', base, { title });
    router();
  });
  $('#moveClip').addEventListener('change', async (e) => {
    const to = e.target.value;
    if (!to) return;
    try {
      await api('POST', `${base}/move`, { to });
      await loadFolders();
      location.hash = `#/f/${enc(to)}/${enc(clip.id)}`;
    } catch (err) {
      e.target.value = '';
      alert(err.message);
    }
  });
  $('#deleteClip').addEventListener('click', async () => {
    if (!confirm(`¿Eliminar "${clip.title}" y todos sus frames?`)) return;
    await api('DELETE', base);
    await loadFolders();
    location.hash = `#/f/${enc(folder)}`;
  });
  $('#reextract').addEventListener('click', () => {
    openExtractDialog({
      heading: ready ? 'Re-extraer frames' : 'Extraer frames',
      src: videoUrl(folder, clip),
      title: clip.title,
      settings: ex,
      run: (s, ui) => extractInto(folder, clip, videoUrl(folder, clip), s, ui),
      onDone: () => router(),
    });
  });

  if (!ready) return;

  const frameImg = $('#frame');
  const onionImg = $('#onion');
  const scrub = $('#scrub');
  const counter = $('#counter');
  const playBtn = $('#playBtn');
  const stage = $('#stage');
  const layer = $('#layer');
  const canvas = $('#draw');
  const ctx = canvas.getContext('2d');
  let drawMode = false;

  // Zoom y desplazamiento: la capa que contiene los frames se escala y se mueve.
  // `zoom` es relativo al ajuste a pantalla (1 = ajustado); el % mostrado es el real sobre los píxeles del frame.
  const MAX_ZOOM = 16;
  let zoom = 1;
  let panX = 0;
  let panY = 0;
  const fitScale = () => Math.min(stage.clientWidth / clip.width, stage.clientHeight / clip.height);
  const actualSizeZoom = () => Math.max(1, 1 / fitScale());
  const stageCenter = () => [stage.clientWidth / 2, stage.clientHeight / 2];

  function applyView() {
    const w = stage.clientWidth;
    const h = stage.clientHeight;
    zoom = clamp(zoom, 1, MAX_ZOOM);
    panX = clamp(panX, w - w * zoom, 0);
    panY = clamp(panY, h - h * zoom, 0);
    layer.style.transform = `translate(${panX}px, ${panY}px) scale(${zoom})`;
    stage.classList.toggle('zoomed', zoom > 1);
    $('#zoomBadge').textContent = `${Math.round(fitScale() * zoom * 100)} %`;
    layoutCanvas();
  }

  // Acerca/aleja manteniendo fijo el punto (cx, cy) del stage.
  function zoomTo(next, cx, cy) {
    next = clamp(next, 1, MAX_ZOOM);
    const k = next / zoom;
    panX = cx - (cx - panX) * k;
    panY = cy - (cy - panY) * k;
    zoom = next;
    applyView();
  }
  const pointInStage = (e) => {
    const r = stage.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  };

  stage.addEventListener('wheel', (e) => {
    e.preventDefault();
    zoomTo(zoom * Math.exp(-e.deltaY * 0.0015), ...pointInStage(e));
  }, { passive: false });
  stage.addEventListener('dblclick', (e) => {
    if (drawMode) return;
    zoomTo(zoom > 1.001 ? 1 : actualSizeZoom(), ...pointInStage(e));
  });

  let drag = null;
  stage.addEventListener('pointerdown', (e) => {
    // Mientras se dibuja, el botón izquierdo es del lápiz: se mueve la imagen con el clic central.
    const panButton = drawMode ? 1 : 0;
    if (zoom <= 1 || e.button !== panButton) return;
    if (panButton === 1) e.preventDefault();
    drag = { x: e.clientX, y: e.clientY, px: panX, py: panY };
    stage.setPointerCapture(e.pointerId);
    stage.classList.add('panning');
  });
  stage.addEventListener('pointermove', (e) => {
    if (!drag) return;
    panX = drag.px + e.clientX - drag.x;
    panY = drag.py + e.clientY - drag.y;
    applyView();
  });
  const endDrag = () => {
    drag = null;
    stage.classList.remove('panning');
  };
  stage.addEventListener('pointerup', endDrag);
  stage.addEventListener('pointercancel', endDrag);
  window.addEventListener('resize', applyView);

  // Dibujo: un canvas del tamaño del frame, colocado exactamente sobre la imagen (dentro de la capa de zoom).
  let tool = 'pen';
  let color = '#ff3b30';
  let showDrawings = true;
  let current = null; // trazo en curso
  let erasing = false;
  let erasedSnapshot = false;
  let saveTimer = 0;
  const history = []; // instantáneas para deshacer: { frame, before }

  function layoutCanvas() {
    const w = stage.clientWidth;
    const h = stage.clientHeight;
    const f = fitScale();
    const cw = clip.width * f;
    const ch = clip.height * f;
    Object.assign(canvas.style, { left: `${(w - cw) / 2}px`, top: `${(h - ch) / 2}px`, width: `${cw}px`, height: `${ch}px` });
  }
  function redrawCanvas() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (!showDrawings) return;
    if (onion && i > 0 && drawings[i - 1]) drawStrokes(ctx, drawings[i - 1], canvas.width, canvas.height, 0.3);
    drawStrokes(ctx, [...(drawings[i] || []), ...(current ? [current] : [])], canvas.width, canvas.height);
  }

  function saveNow() {
    clearTimeout(saveTimer);
    saveTimer = 0;
    for (const k of Object.keys(drawings)) if (!drawings[k].length) delete drawings[k];
    return fetch(`${base}/drawings`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(drawings) })
      .catch(() => {});
  }
  function saveSoon() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveNow, 500);
  }
  function snapshot(frame) {
    history.push({ frame, before: JSON.parse(JSON.stringify(drawings[frame] || [])) });
    if (history.length > 100) history.shift();
  }
  function undo() {
    const h = history.pop();
    if (!h) return;
    drawings[h.frame] = h.before;
    pause();
    show(h.frame);
    saveSoon();
  }

  const toNorm = (e) => {
    const r = canvas.getBoundingClientRect();
    let x = clamp((e.clientX - r.left) / r.width, 0, 1);
    if (stage.classList.contains('mirror')) x = 1 - x; // el canvas se voltea junto con la imagen
    return [x, clamp((e.clientY - r.top) / r.height, 0, 1)];
  };

  function eraseAt(pt) {
    const list = drawings[i];
    if (!list?.length) return;
    const tol = 10 / (fitScale() * zoom); // ~10 px de pantalla, expresados en píxeles del frame
    const k = list.findLastIndex((s) => strokeHit(s, pt[0], pt[1], canvas.width, canvas.height, tol));
    if (k < 0) return;
    if (!erasedSnapshot) {
      snapshot(i);
      erasedSnapshot = true;
    }
    list.splice(k, 1);
    redrawCanvas();
    saveSoon();
  }

  canvas.addEventListener('pointerdown', (e) => {
    if (!drawMode || e.button !== 0) return;
    e.preventDefault();
    pause();
    canvas.setPointerCapture(e.pointerId);
    const pt = toNorm(e);
    if (tool === 'eraser') {
      erasing = true;
      erasedSnapshot = false;
      return eraseAt(pt);
    }
    current = { t: tool, c: color, w: +$('#penWidth').value / 1000, p: tool === 'pen' ? [pt] : [pt, pt] };
    redrawCanvas();
  });
  canvas.addEventListener('pointermove', (e) => {
    if (erasing) return eraseAt(toNorm(e));
    if (!current) return;
    const pt = toNorm(e);
    if (current.t === 'pen') {
      const last = current.p[current.p.length - 1];
      if (Math.hypot((pt[0] - last[0]) * canvas.width, (pt[1] - last[1]) * canvas.height) >= 1.5) current.p.push(pt);
    } else {
      current.p[1] = pt;
    }
    redrawCanvas();
  });
  const finishStroke = () => {
    erasing = false;
    if (!current) return;
    const stroke = current;
    current = null;
    const empty = stroke.t !== 'pen' && stroke.p[0][0] === stroke.p[1][0] && stroke.p[0][1] === stroke.p[1][1];
    if (!empty) {
      snapshot(i);
      (drawings[i] ||= []).push(stroke);
      saveSoon();
    }
    redrawCanvas();
  };
  canvas.addEventListener('pointerup', finishStroke);
  canvas.addEventListener('pointercancel', finishStroke);

  function setDrawMode(on) {
    drawMode = on;
    $('#drawBar').hidden = !on;
    $('#drawBtn').classList.toggle('on', on);
    stage.classList.toggle('drawing', on);
    if (on) {
      pause();
      if (!showDrawings) toggleDrawings();
    }
    applyView(); // la barra cambia la altura del stage
  }
  function toggleDrawings() {
    showDrawings = !showDrawings;
    $('#showDrawings').classList.toggle('on', showDrawings);
    redrawCanvas();
  }
  function setColor(c) {
    color = c;
    $('#penColor').value = c;
    $('#swatches').querySelectorAll('[data-color]').forEach((b) => b.classList.toggle('on', b.dataset.color === c));
  }
  async function exportWithDrawing() {
    const bitmap = await createImageBitmap(await fetch(frameUrl(folder, clip, i)).then((r) => r.blob()));
    const out = document.createElement('canvas');
    out.width = bitmap.width;
    out.height = bitmap.height;
    const octx = out.getContext('2d');
    octx.drawImage(bitmap, 0, 0);
    drawStrokes(octx, drawings[i] || [], out.width, out.height);
    const blob = await new Promise((r) => out.toBlob(r, 'image/jpeg', 0.92));
    downloadBlob(blob, `${fileBase}_frame_${pad(i + 1)}_dibujo.jpg`);
  }

  $('#tools').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-tool]');
    if (!btn) return;
    tool = btn.dataset.tool;
    $('#tools').querySelectorAll('button').forEach((b) => b.classList.toggle('on', b === btn));
  });
  $('#swatches').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-color]');
    if (btn) setColor(btn.dataset.color);
  });
  $('#penColor').addEventListener('input', (e) => setColor(e.target.value));
  $('#drawBar').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-draw]');
    if (!btn) return;
    const cmd = btn.dataset.draw;
    if (cmd === 'undo') undo();
    else if (cmd === 'toggle') toggleDrawings();
    else if (cmd === 'export') exportWithDrawing();
    else if (cmd === 'clear' && drawings[i]?.length) {
      snapshot(i);
      drawings[i] = [];
      redrawCanvas();
      saveSoon();
    }
  });
  setColor(color);
  // Notas: una por frame (`frameNotes`, indexadas por frame) y una general del video (`note`), ambas en meta.json.
  const frameNotes = { ...(clip.frameNotes || {}) };
  let clipNote = clip.note || '';
  let notesOpen = false;
  let notesTimer = 0;
  const frameNoteEl = $('#frameNote');
  const clipNoteEl = $('#clipNote');
  clipNoteEl.value = clipNote;

  function saveNotesNow() {
    clearTimeout(notesTimer);
    notesTimer = 0;
    return api('PATCH', base, { frameNotes, note: clipNote }).catch(() => {});
  }
  function saveNotesSoon() {
    clearTimeout(notesTimer);
    notesTimer = setTimeout(saveNotesNow, 600);
  }
  function renderNoteDots() {
    $('#noteDots').innerHTML = Object.keys(frameNotes)
      .map((f) => `<i style="left: calc(8px + (100% - 16px) * ${N > 1 ? f / (N - 1) : 0})" title="Frame ${+f + 1}: ${esc(frameNotes[f].slice(0, 60))}"></i>`)
      .join('');
  }
  function syncNotes() {
    $('#noteFrameNo').textContent = i + 1;
    frameNoteEl.value = frameNotes[i] || '';
    $('#notesBtn').classList.toggle('has', !!frameNotes[i]);
  }
  function setNotesOpen(on) {
    notesOpen = on;
    $('#notesBar').hidden = !on;
    $('#notesBtn').classList.toggle('on', on);
    applyView(); // el panel cambia la altura del stage
    if (on) frameNoteEl.focus();
  }
  frameNoteEl.addEventListener('input', () => {
    if (frameNoteEl.value.trim()) frameNotes[i] = frameNoteEl.value;
    else delete frameNotes[i];
    $('#notesBtn').classList.toggle('has', !!frameNotes[i]);
    renderNoteDots();
    saveNotesSoon();
  });
  clipNoteEl.addEventListener('input', () => {
    clipNote = clipNoteEl.value;
    saveNotesSoon();
  });

  const marks = new Set(clip.marks || []);
  let i = 0;
  let playing = false;
  let onion = false;
  let fps = clip.playFps || ex.fps;
  let raf = 0;
  let last = 0;
  let acc = 0;
  let alive = true;

  // Precarga todos los frames para que el arrastre sea fluido.
  (async () => {
    const loading = $('#loading');
    const BATCH = 12;
    for (let k = 0; k < N && alive; k += BATCH) {
      const batch = [];
      for (let j = k; j < Math.min(k + BATCH, N); j++) {
        const img = new Image();
        img.src = frameUrl(folder, clip, j);
        batch.push(img.decode().catch(() => {}));
      }
      await Promise.all(batch);
      const done = Math.min(k + BATCH, N);
      if (alive) loading.textContent = done < N ? `Cargando frames ${done}/${N}` : '';
    }
  })();

  function show(n) {
    i = clamp(n, 0, N - 1);
    frameImg.src = frameUrl(folder, clip, i);
    if (onion && i > 0) {
      onionImg.src = frameUrl(folder, clip, i - 1);
      onionImg.hidden = false;
    } else {
      onionImg.hidden = true;
    }
    scrub.value = i;
    if (document.activeElement !== counter) counter.value = i + 1;
    $('#markBtn').classList.toggle('on', marks.has(i));
    redrawCanvas();
    syncNotes();
  }

  function renderMarks() {
    $('#marks').innerHTML = [...marks]
      .map((m) => `<i style="left: calc(8px + (100% - 16px) * ${N > 1 ? m / (N - 1) : 0})" title="Frame ${m + 1}"></i>`)
      .join('');
  }
  const saveMarks = () => api('PATCH', base, { marks: [...marks].sort((a, b) => a - b) }).catch(() => {});

  function tick(t) {
    if (!playing) return;
    if (last) acc += t - last;
    last = t;
    const step = 1000 / fps;
    let advance = Math.floor(acc / step);
    if (advance > 0) {
      acc -= advance * step;
      let target = i + advance;
      if (target > N - 1) {
        if ($('#loop').checked) target %= N;
        else {
          show(N - 1);
          return pause();
        }
      }
      show(target);
    }
    raf = requestAnimationFrame(tick);
  }
  function play() {
    if (playing) return;
    if (i >= N - 1 && !$('#loop').checked) show(0);
    playing = true;
    last = 0;
    acc = 0;
    playBtn.innerHTML = icon('pause');
    raf = requestAnimationFrame(tick);
  }
  function pause() {
    playing = false;
    cancelAnimationFrame(raf);
    playBtn.innerHTML = icon('play');
  }
  const step = (d) => {
    pause();
    show(i + d);
  };
  const sortedMarks = () => [...marks].sort((a, b) => a - b);

  const actions = {
    first: () => step(-N),
    prev: () => step(-1),
    next: () => step(1),
    last: () => step(N),
    play: () => (playing ? pause() : play()),
    onion: () => {
      onion = !onion;
      $('#onionBtn').classList.toggle('on', onion);
      show(i);
    },
    mark: () => {
      marks.has(i) ? marks.delete(i) : marks.add(i);
      renderMarks();
      show(i);
      saveMarks();
    },
    prevMark: () => {
      const m = sortedMarks().reverse().find((x) => x < i);
      if (m !== undefined) step(m - i);
    },
    nextMark: () => {
      const m = sortedMarks().find((x) => x > i);
      if (m !== undefined) step(m - i);
    },
    draw: () => setDrawMode(!drawMode),
    notes: () => setNotesOpen(!notesOpen),
    animate: () => {
      pause();
      openAnimDialog({ frameUrl: (n) => frameUrl(folder, clip, n), total: N, start: i, fps: ex.fps || 24 });
    },
    pose: () => {
      pause();
      openPoseDialog({ imageUrl: frameUrl(folder, clip, i), frameNumber: i + 1 });
    },
    toggleDrawings,
    zoomIn: () => zoomTo(zoom * 1.5, ...stageCenter()),
    zoomOut: () => zoomTo(zoom / 1.5, ...stageCenter()),
    zoomFit: () => zoomTo(1, ...stageCenter()),
    zoom100: () => zoomTo(actualSizeZoom(), ...stageCenter()),
    mirror: () => {
      stage.classList.toggle('mirror');
      $('#mirrorBtn').classList.toggle('on', stage.classList.contains('mirror'));
    },
    download: async () => {
      pause();
      const blob = await fetch(frameUrl(folder, clip, i)).then((r) => r.blob());
      downloadBlob(blob, `${fileBase}_frame_${pad(i + 1)}.jpg`);
    },
    downloadMarked: () => {
      if (!marks.size) return alert('No hay frames marcados. Marca frames con el botón ◆ Marca o la tecla K.');
      downloadZip(sortedMarks(), $('#dlMarked'), `${fileBase}_marcados.zip`);
    },
    downloadAll: () => downloadZip([...Array(N).keys()], $('#dlAll'), `${fileBase}_frames.zip`),
  };

  const fileBase = safeFileName(clip.title);
  async function downloadZip(indices, btn, zipName) {
    if (btn.disabled) return;
    const label = btn.textContent;
    btn.disabled = true;
    try {
      const files = [];
      for (const [k, idx] of indices.entries()) {
        btn.textContent = `Preparando ${k + 1}/${indices.length}…`;
        const buf = await fetch(frameUrl(folder, clip, idx)).then((r) => {
          if (!r.ok) throw new Error(`No se pudo leer el frame ${idx + 1}`);
          return r.arrayBuffer();
        });
        files.push({ name: `${fileBase}_frame_${pad(idx + 1)}.jpg`, data: new Uint8Array(buf) });
      }
      downloadBlob(makeZip(files), zipName);
    } catch (err) {
      alert(err.message);
    } finally {
      btn.textContent = label;
      btn.disabled = false;
    }
  }

  main.querySelector('.controls').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-act]');
    if (btn) actions[btn.dataset.act]();
  });
  scrub.addEventListener('input', () => {
    pause();
    show(+scrub.value);
  });
  counter.addEventListener('change', () => step((+counter.value || 1) - 1 - i));
  $('#playFps').addEventListener('change', (e) => {
    fps = clamp(Math.round(+e.target.value) || ex.fps, 1, 120);
    e.target.value = fps;
    api('PATCH', base, { playFps: fps }).catch(() => {});
  });
  $('#onionOp').addEventListener('input', (e) => (onionImg.style.opacity = e.target.value / 100));
  onionImg.style.opacity = 0.35;

  const onKey = (e) => {
    const typing = e.target.matches('input:not([type=range]), select, textarea');
    if ($('dialog[open]')) return; // con un diálogo abierto, las teclas son suyas
    if ((e.ctrlKey || e.metaKey) && !e.altKey && !typing && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      return undo();
    }
    if (typing || e.ctrlKey || e.metaKey || e.altKey) return;
    const map = {
      ArrowLeft: () => step(e.shiftKey ? -10 : -1),
      ArrowRight: () => step(e.shiftKey ? 10 : 1),
      ' ': actions.play,
      Home: actions.first,
      End: actions.last,
      o: actions.onion,
      k: actions.mark,
      '[': actions.prevMark,
      ']': actions.nextMark,
      m: actions.mirror,
      d: actions.download,
      p: actions.draw,
      n: actions.notes,
      h: actions.toggleDrawings,
      '+': actions.zoomIn,
      '=': actions.zoomIn,
      '-': actions.zoomOut,
      0: actions.zoomFit,
      1: actions.zoom100,
    };
    const fn = map[e.key.length === 1 ? e.key.toLowerCase() : e.key];
    if (fn) {
      e.preventDefault();
      fn();
    }
  };
  window.addEventListener('keydown', onKey);
  cleanup = () => {
    alive = false;
    pause();
    window.removeEventListener('keydown', onKey);
    window.removeEventListener('resize', applyView);
    if (saveTimer) saveNow();
    if (notesTimer) saveNotesNow();
  };

  renderMarks();
  renderNoteDots();
  show(startFrame);
  applyView();
}

/* ---------- Hoja de contactos ---------- */

async function showSheet(folder, clipId) {
  const base = clipApi(folder, clipId);
  const [clip, drawings] = await Promise.all([api('GET', base), api('GET', `${base}/drawings`).catch(() => ({}))]);
  if (!isReady(clip)) throw new Error('Este video aún no tiene frames extraídos.');
  const N = clip.frameCount;
  const marks = new Set(clip.marks || []);
  const notes = clip.frameNotes || {};
  const aspect = clip.height / clip.width;
  const fileBase = safeFileName(clip.title);

  main.innerHTML = `
    <div class="sheet">
      <header class="topbar">
        <div>
          <a class="back" href="#/f/${enc(folder)}/${enc(clip.id)}">← ${esc(clip.title)}</a>
          <h1>Hoja de contactos</h1>
          <small class="muted">${N} frames · extraído a ${clip.extraction.fps} fps · clic en un frame para abrirlo en el reproductor</small>
        </div>
        <div class="actions"><button id="shExport" class="primary">⬇ Descargar hoja (.jpg)</button></div>
      </header>
      <div class="sheetbar">
        <label>Mostrar
          <select id="shFilter">
            <option value="all">Todos los frames</option>
            <option value="marked">Solo marcados (${marks.size})</option>
            <option value="notes">Solo con nota (${Object.keys(notes).length})</option>
          </select>
        </label>
        <label>1 de cada <input id="shStep" type="number" min="1" max="999" value="1" class="num"> frames</label>
        <label>Columnas <input id="shCols" type="range" min="2" max="12" value="6"> <b id="shColsVal">6</b></label>
        <label class="check"><input type="checkbox" id="shNums" checked> Números</label>
        <label class="check"><input type="checkbox" id="shDraw" checked> Dibujos</label>
        <span class="muted" id="shCount"></span>
      </div>
      <section class="sheet-grid" id="shGrid"></section>
    </div>`;

  const grid = $('#shGrid');
  let indices = [];

  const frameHref = (i) => `#/f/${enc(folder)}/${enc(clip.id)}/frame/${i + 1}`;
  function computeIndices() {
    const filter = $('#shFilter').value;
    const step = Math.max(1, Math.round(+$('#shStep').value) || 1);
    let list = [...Array(N).keys()];
    if (filter === 'marked') list = list.filter((i) => marks.has(i));
    else if (filter === 'notes') list = list.filter((i) => notes[i]);
    return list.filter((_, k) => k % step === 0);
  }

  function render() {
    indices = computeIndices();
    const cols = +$('#shCols').value;
    $('#shColsVal').textContent = cols;
    grid.style.setProperty('--cols', cols);
    grid.classList.toggle('hide-nums', !$('#shNums').checked);
    $('#shCount').textContent = `${indices.length} de ${N} frames` + (indices.length > 150 ? ' · son muchos, usa «1 de cada»' : '');
    if (!indices.length) {
      grid.innerHTML = '<div class="empty">No hay frames con ese filtro.</div>';
      return;
    }
    grid.innerHTML = indices.map((i) => `
      <a class="cell" href="${frameHref(i)}" style="aspect-ratio: ${clip.width} / ${clip.height}" title="${notes[i] ? esc(notes[i]) : `Frame ${i + 1}`}">
        <img loading="lazy" decoding="async" draggable="false" src="${frameUrl(folder, clip, i)}" alt="">
        ${drawings[i]?.length ? `<canvas class="cell-draw" data-i="${i}" width="320" height="${Math.round(320 * aspect)}"></canvas>` : ''}
        <span class="cell-num">${i + 1}</span>
        ${marks.has(i) ? '<span class="cell-mark" title="Frame marcado">◆</span>' : ''}
        ${notes[i] ? '<span class="cell-note" title="Tiene nota"></span>' : ''}
      </a>`).join('');
    paintDrawings();
  }
  function paintDrawings() {
    const on = $('#shDraw').checked;
    grid.querySelectorAll('.cell-draw').forEach((cv) => {
      const c = cv.getContext('2d');
      c.clearRect(0, 0, cv.width, cv.height);
      if (on) drawStrokes(c, drawings[cv.dataset.i], cv.width, cv.height);
    });
  }

  ['#shFilter', '#shStep', '#shCols', '#shNums'].forEach((sel) => $(sel).addEventListener('input', render));
  $('#shDraw').addEventListener('change', paintDrawings);

  // Descarga: dibuja la cuadrícula completa en un solo canvas. Se reduce el tamaño de cada casilla si no cabe.
  $('#shExport').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    if (!indices.length || btn.disabled) return;
    const cols = +$('#shCols').value;
    const showNums = $('#shNums').checked;
    const showDraw = $('#shDraw').checked;
    const gap = 8;
    const pad = 20;
    const headerH = 54;
    const rows = Math.ceil(indices.length / cols);
    const dims = (cw) => {
      const ch = Math.round(cw * aspect);
      return { cw, ch, W: pad * 2 + cols * cw + (cols - 1) * gap, H: headerH + pad + rows * ch + (rows - 1) * gap + pad };
    };
    let d = dims(480);
    while ((d.H > 15000 || d.W * d.H > 120e6) && d.cw > 40) d = dims(Math.floor(d.cw * 0.9));

    const label = btn.textContent;
    btn.disabled = true;
    try {
      const out = document.createElement('canvas');
      out.width = d.W;
      out.height = d.H;
      const x = out.getContext('2d');
      x.fillStyle = '#121316';
      x.fillRect(0, 0, d.W, d.H);
      x.fillStyle = '#e8e9ec';
      x.font = '600 22px "Segoe UI", sans-serif';
      x.textBaseline = 'middle';
      x.fillText(clip.title, pad, pad + 10);
      x.fillStyle = '#9095a1';
      x.font = '14px "Segoe UI", sans-serif';
      x.fillText(`${indices.length} de ${N} frames · ${clip.extraction.fps} fps`, pad, pad + 36);

      const fontSize = Math.max(10, Math.round(d.cw * 0.07));
      for (let start = 0; start < indices.length; start += 8) {
        const chunk = indices.slice(start, start + 8);
        btn.textContent = `Generando ${Math.min(start + 8, indices.length)}/${indices.length}…`;
        const bitmaps = await Promise.all(chunk.map((i) => fetch(frameUrl(folder, clip, i)).then((r) => r.blob()).then(createImageBitmap)));
        chunk.forEach((i, k) => {
          const pos = start + k;
          const cx = pad + (pos % cols) * (d.cw + gap);
          const cy = headerH + Math.floor(pos / cols) * (d.ch + gap);
          x.drawImage(bitmaps[k], cx, cy, d.cw, d.ch);
          bitmaps[k].close();
          if (showDraw && drawings[i]?.length) {
            x.save();
            x.translate(cx, cy);
            drawStrokes(x, drawings[i], d.cw, d.ch);
            x.restore();
          }
          if (marks.has(i)) {
            x.strokeStyle = '#ff8a3d';
            x.lineWidth = Math.max(2, d.cw * 0.012);
            x.strokeRect(cx + x.lineWidth / 2, cy + x.lineWidth / 2, d.cw - x.lineWidth, d.ch - x.lineWidth);
          }
          if (showNums) {
            const text = String(i + 1);
            x.font = `600 ${fontSize}px "Segoe UI", sans-serif`;
            const tw = x.measureText(text).width;
            x.fillStyle = '#000000b3';
            x.fillRect(cx, cy + d.ch - fontSize * 1.6, tw + fontSize, fontSize * 1.6);
            x.fillStyle = '#ffffff';
            x.textBaseline = 'middle';
            x.fillText(text, cx + fontSize / 2, cy + d.ch - fontSize * 0.8);
          }
        });
      }
      const blob = await new Promise((r) => out.toBlob(r, 'image/jpeg', 0.9));
      if (!blob) throw new Error('El navegador no pudo generar una imagen tan grande. Prueba con menos frames o columnas.');
      downloadBlob(blob, `${fileBase}_hoja.jpg`);
    } catch (err) {
      alert(err.message);
    } finally {
      btn.textContent = label;
      btn.disabled = false;
    }
  });

  render();
}

/* ---------- Comparar dos videos (o dos frames) ---------- */

// Zoom y desplazamiento de un visor. `fit()` devuelve la escala del frame ajustado a la pantalla.
function createZoomView({ stage, layer, badge, fit, onChange }) {
  const MAX_ZOOM = 16;
  const v = { zoom: 1, panX: 0, panY: 0 };
  const actualSize = () => Math.max(1, 1 / fit());

  function apply(notify = true) {
    const w = stage.clientWidth;
    const h = stage.clientHeight;
    v.zoom = clamp(v.zoom, 1, MAX_ZOOM);
    v.panX = clamp(v.panX, w - w * v.zoom, 0);
    v.panY = clamp(v.panY, h - h * v.zoom, 0);
    layer.style.transform = `translate(${v.panX}px, ${v.panY}px) scale(${v.zoom})`;
    stage.classList.toggle('zoomed', v.zoom > 1);
    badge.textContent = `${Math.round(fit() * v.zoom * 100)} %`;
    if (notify) onChange?.({ ...v });
  }
  function zoomTo(next, cx, cy) {
    next = clamp(next, 1, MAX_ZOOM);
    const k = next / v.zoom;
    v.panX = cx - (cx - v.panX) * k;
    v.panY = cy - (cy - v.panY) * k;
    v.zoom = next;
    apply();
  }
  const point = (e) => {
    const r = stage.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  };

  stage.addEventListener('wheel', (e) => {
    e.preventDefault();
    zoomTo(v.zoom * Math.exp(-e.deltaY * 0.0015), ...point(e));
  }, { passive: false });
  stage.addEventListener('dblclick', (e) => zoomTo(v.zoom > 1.001 ? 1 : actualSize(), ...point(e)));

  let drag = null;
  stage.addEventListener('pointerdown', (e) => {
    if (v.zoom <= 1 || e.button !== 0) return;
    drag = { x: e.clientX, y: e.clientY, px: v.panX, py: v.panY };
    stage.setPointerCapture(e.pointerId);
    stage.classList.add('panning');
  });
  stage.addEventListener('pointermove', (e) => {
    if (!drag) return;
    v.panX = drag.px + e.clientX - drag.x;
    v.panY = drag.py + e.clientY - drag.y;
    apply();
  });
  const end = () => {
    drag = null;
    stage.classList.remove('panning');
  };
  stage.addEventListener('pointerup', end);
  stage.addEventListener('pointercancel', end);

  return {
    apply,
    zoomTo,
    fitView: () => zoomTo(1, stage.clientWidth / 2, stage.clientHeight / 2),
    actualView: () => zoomTo(actualSize(), stage.clientWidth / 2, stage.clientHeight / 2),
    get: () => ({ ...v }),
    set: (next) => {
      Object.assign(v, next);
      apply(false);
    },
  };
}

async function preloadFrames(folder, clip, isAlive) {
  for (let k = 0; k < clip.frameCount && isAlive(); k += 12) {
    const batch = [];
    for (let j = k; j < Math.min(k + 12, clip.frameCount); j++) {
      const img = new Image();
      img.src = frameUrl(folder, clip, j);
      batch.push(img.decode().catch(() => {}));
    }
    await Promise.all(batch);
  }
}

const isReady = (c) => c.status === 'ready' && c.frameCount > 0;

async function showCompare(parts) {
  const [fL, cL, fR = fL, cR = cL] = parts;
  const [metaL, metaR, clipsL, clipsR] = await Promise.all([
    api('GET', clipApi(fL, cL)),
    api('GET', clipApi(fR, cR)),
    api('GET', `/api/folders/${enc(fL)}/clips`),
    fR === fL ? null : api('GET', `/api/folders/${enc(fR)}/clips`),
  ]);
  for (const [f, m] of [[fL, metaL], [fR, metaR]]) {
    if (!isReady(m)) {
      alert(`"${m.title}" aún no tiene frames extraídos. Extráelos primero.`);
      location.replace(`#/f/${enc(f)}/${enc(m.id)}`);
      return;
    }
  }

  const pickerHtml = (side, folder, clip, clips) => `
    <div class="cmp-picker" data-side="${side}">
      <span class="side-tag">${side === 'L' ? 'Izquierda' : 'Derecha'}</span>
      <select data-role="folder" title="Carpeta">${folders.map((f) => `<option value="${esc(f.name)}"${f.name === folder ? ' selected' : ''}>${esc(f.name)}</option>`).join('')}</select>
      <select data-role="clip" title="Video">${clips.filter(isReady).map((c) => `<option value="${esc(c.id)}"${c.id === clip.id ? ' selected' : ''}>${esc(c.title)}</option>`).join('')}</select>
    </div>`;
  const stageHtml = (side) => `
    <div class="stage cmp-stage" id="stage${side}" data-side="${side}">
      <div class="layer"><img id="img${side}" alt="" draggable="false"></div>
      <span class="zoom-badge" id="badge${side}"></span>
    </div>`;
  const scrubHtml = (side, clip) => `
    <div class="cmp-scrub" data-side="${side}">
      <input type="range" id="scrub${side}" min="0" max="${clip.frameCount - 1}" value="0" step="1">
      <div class="cmp-step">
        <button data-step="${side}" data-d="-1" title="Frame anterior">◀</button>
        <input type="number" id="counter${side}" class="num" min="1" max="${clip.frameCount}" value="1">
        <span class="muted">/ ${clip.frameCount}</span>
        <button data-step="${side}" data-d="1" title="Frame siguiente">▶</button>
      </div>
    </div>`;

  main.innerHTML = `
    <div class="compare">
      <header class="topbar">
        <div>
          <a class="back" href="#/f/${enc(fL)}/${enc(cL)}">← ${esc(metaL.title)}</a>
          <h1>Comparar</h1>
        </div>
      </header>
      <div class="cmp-grid cmp-pickers">${pickerHtml('L', fL, metaL, clipsL)}${pickerHtml('R', fR, metaR, clipsR || clipsL)}</div>
      <div class="cmp-stages" id="stages">${stageHtml('L')}${stageHtml('R')}</div>
      <div class="cmp-grid cmp-scrubs">${scrubHtml('L', metaL)}${scrubHtml('R', metaR)}</div>
      <div class="controls">
        <div class="group">
          <button data-act="first" title="Ir al inicio (Inicio)">⏮</button>
          <button data-act="prev" title="Frame anterior (←)">◀</button>
          <button data-act="play" id="playBtn" class="primary play" title="Reproducir / pausar (Espacio)">▶</button>
          <button data-act="next" title="Frame siguiente (→)">▶▶</button>
          <button data-act="last" title="Ir al final (Fin)">⏭</button>
        </div>
        <div class="group">
          <button data-act="sync" id="syncBtn" title="Mover los dos videos a la vez, manteniendo la diferencia de frames actual (S)">🔗 Sincronizar</button>
          <label class="check"><input type="checkbox" id="linkZoom" checked> Vincular zoom</label>
        </div>
        <div class="group">
          <button data-act="sideBySide" id="modeSide" class="on">Lado a lado</button>
          <button data-act="overlay" id="modeOver" title="Pone el video de la derecha, semitransparente, sobre el de la izquierda (V)">Superpuesto</button>
          <input type="range" id="ovOpacity" min="10" max="90" value="50" title="Opacidad del video de la derecha" hidden>
        </div>
        <div class="group">
          <label class="muted">Velocidad <input id="fps" type="number" min="1" max="120" class="num" value="${metaL.playFps || metaL.extraction.fps}"> fps</label>
          <label class="check"><input type="checkbox" id="loop" checked> Bucle</label>
        </div>
        <div class="group">
          <button data-act="zoomFit" title="Ajustar el visor activo (0)">Ajustar</button>
          <button data-act="zoom100" title="Tamaño real del visor activo (1)">100 %</button>
        </div>
      </div>
      <p class="hint">
        <kbd>←</kbd><kbd>→</kbd> frame (del visor activo, o de los dos si está sincronizado) · <kbd>Shift</kbd>+<kbd>←</kbd><kbd>→</kbd> 10 frames ·
        <kbd>Espacio</kbd> reproducir · <kbd>S</kbd> sincronizar · <kbd>V</kbd> superpuesto · rueda: zoom · arrastrar: mover · <kbd>0</kbd> ajustar · <kbd>1</kbd> 100 %<br>
        Truco: pon cada video en la misma pose, activa <b>Sincronizar</b> y avanza: se mantiene la diferencia de frames entre los dos.
      </p>
    </div>`;

  const stagesEl = $('#stages');
  const makePane = (side, folder, clip) => {
    const p = {
      side, folder, clip, N: clip.frameCount, i: 0,
      stage: $(`#stage${side}`),
      img: $(`#img${side}`),
      scrub: $(`#scrub${side}`),
      counter: $(`#counter${side}`),
      show(n) {
        p.i = clamp(n, 0, p.N - 1);
        p.img.src = frameUrl(p.folder, p.clip, p.i);
        p.scrub.value = p.i;
        if (document.activeElement !== p.counter) p.counter.value = p.i + 1;
      },
    };
    p.zv = createZoomView({
      stage: p.stage,
      layer: p.stage.querySelector('.layer'),
      badge: $(`#badge${side}`),
      fit: () => Math.min(p.stage.clientWidth / clip.width, p.stage.clientHeight / clip.height),
      onChange: (v) => linkZoom && other(p).zv.set(v),
    });
    return p;
  };
  let linkZoom = true;
  let sync = false;
  let overlay = false;
  let playing = false;
  let raf = 0;
  let last = 0;
  let acc = 0;
  let alive = true;
  const panes = [makePane('L', fL, metaL), makePane('R', fR, metaR)];
  const other = (p) => (p === panes[0] ? panes[1] : panes[0]);
  let active = panes[0];

  const setActive = (p) => {
    active = p;
    panes.forEach((q) => q.stage.classList.toggle('active', q === p));
  };
  panes.forEach((p) => {
    p.stage.addEventListener('pointerdown', () => setActive(p));
    $(`.cmp-scrub[data-side="${p.side}"]`).addEventListener('pointerdown', () => setActive(p));
    $(`.cmp-scrub[data-side="${p.side}"]`).addEventListener('focusin', () => setActive(p));
  });

  // Mueve los dos visores la misma cantidad de frames, sin que ninguno se salga de su rango.
  function moveBoth(d) {
    const [a, b] = panes;
    d = clamp(d, -Math.min(a.i, b.i), Math.min(a.N - 1 - a.i, b.N - 1 - b.i));
    a.show(a.i + d);
    b.show(b.i + d);
  }
  const moveActive = (d) => (sync ? moveBoth(d) : active.show(active.i + d));
  const goto = (p, n) => (sync ? moveBoth(n - p.i) : p.show(n));

  function advance(n) {
    if (sync) {
      const room = Math.min(panes[0].N - 1 - panes[0].i, panes[1].N - 1 - panes[1].i);
      if (n <= room) return moveBoth(n);
      if (!$('#loop').checked) {
        moveBoth(room);
        return pause();
      }
      // Vuelve al inicio conservando la diferencia de frames: el que va más atrasado queda en 0.
      return moveBoth(-Math.min(panes[0].i, panes[1].i));
    }
    let atEnd = 0;
    for (const p of panes) {
      let t = p.i + n;
      if (t > p.N - 1) {
        if ($('#loop').checked) t %= p.N;
        else {
          t = p.N - 1;
          atEnd++;
        }
      }
      p.show(t);
    }
    if (atEnd === panes.length) pause();
  }
  function tick(t) {
    if (!playing) return;
    if (last) acc += t - last;
    last = t;
    const step = 1000 / clamp(+$('#fps').value || 24, 1, 120);
    const n = Math.floor(acc / step);
    if (n > 0) {
      acc -= n * step;
      advance(n);
    }
    if (playing) raf = requestAnimationFrame(tick);
  }
  function play() {
    if (playing) return;
    playing = true;
    last = 0;
    acc = 0;
    $('#playBtn').textContent = '⏸';
    raf = requestAnimationFrame(tick);
  }
  function pause() {
    playing = false;
    cancelAnimationFrame(raf);
    $('#playBtn').textContent = '▶';
  }

  function setSync(on) {
    sync = on;
    $('#syncBtn').classList.toggle('on', on);
  }
  function setOverlay(on) {
    overlay = on;
    stagesEl.classList.toggle('overlay', on);
    $('#modeSide').classList.toggle('on', !on);
    $('#modeOver').classList.toggle('on', on);
    $('#ovOpacity').hidden = !on;
    if (on) {
      // Con las imágenes encimadas el zoom tiene que ser el mismo en las dos.
      linkZoom = true;
      $('#linkZoom').checked = true;
      other(active).zv.set(active.zv.get());
    }
    $('#linkZoom').disabled = on;
    panes.forEach((p) => p.zv.apply(false));
  }
  const actions = {
    first: () => (sync ? moveBoth(-Infinity) : panes.forEach((p) => p.show(0))),
    last: () => (sync ? moveBoth(Infinity) : panes.forEach((p) => p.show(p.N - 1))),
    prev: () => {
      pause();
      moveActive(-1);
    },
    next: () => {
      pause();
      moveActive(1);
    },
    play: () => (playing ? pause() : play()),
    sync: () => setSync(!sync),
    sideBySide: () => setOverlay(false),
    overlay: () => setOverlay(!overlay),
    zoomFit: () => active.zv.fitView(),
    zoom100: () => active.zv.actualView(),
  };
  main.querySelector('.controls').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-act]');
    if (btn) actions[btn.dataset.act]();
  });
  main.querySelectorAll('[data-step]').forEach((btn) => {
    btn.addEventListener('click', () => {
      pause();
      const p = panes.find((q) => q.side === btn.dataset.step);
      setActive(p);
      goto(p, p.i + +btn.dataset.d);
    });
  });
  panes.forEach((p) => {
    p.scrub.addEventListener('input', () => {
      pause();
      goto(p, +p.scrub.value);
    });
    p.counter.addEventListener('change', () => {
      pause();
      goto(p, (+p.counter.value || 1) - 1);
    });
  });
  $('#linkZoom').addEventListener('change', (e) => {
    linkZoom = e.target.checked;
    if (linkZoom) other(active).zv.set(active.zv.get());
  });
  $('#ovOpacity').addEventListener('input', (e) => stagesEl.style.setProperty('--ov', e.target.value / 100));
  stagesEl.style.setProperty('--ov', 0.5);

  // Selectores de carpeta y video de cada lado: cambiar uno vuelve a cargar la comparación.
  const go = (side, f, c) => {
    const L = side === 'L' ? [f, c] : [fL, cL];
    const R = side === 'R' ? [f, c] : [fR, cR];
    location.hash = `#/compare/${enc(L[0])}/${enc(L[1])}/${enc(R[0])}/${enc(R[1])}`;
  };
  main.querySelectorAll('.cmp-picker').forEach((picker) => {
    const side = picker.dataset.side;
    const currentFolder = side === 'L' ? fL : fR;
    picker.querySelector('[data-role=clip]').addEventListener('change', (e) => go(side, currentFolder, e.target.value));
    picker.querySelector('[data-role=folder]').addEventListener('change', async (e) => {
      const ready = (await api('GET', `/api/folders/${enc(e.target.value)}/clips`)).filter(isReady);
      if (!ready.length) {
        alert('Esa carpeta no tiene videos con frames extraídos.');
        e.target.value = currentFolder;
        return;
      }
      go(side, e.target.value, ready[0].id);
    });
  });

  const onKey = (e) => {
    if (e.target.matches('input:not([type=range]), select, textarea') || e.ctrlKey || e.metaKey || e.altKey) return;
    const map = {
      ArrowLeft: () => {
        pause();
        moveActive(e.shiftKey ? -10 : -1);
      },
      ArrowRight: () => {
        pause();
        moveActive(e.shiftKey ? 10 : 1);
      },
      ' ': actions.play,
      Home: actions.first,
      End: actions.last,
      s: actions.sync,
      v: actions.overlay,
      0: actions.zoomFit,
      1: actions.zoom100,
    };
    const fn = map[e.key.length === 1 ? e.key.toLowerCase() : e.key];
    if (fn) {
      e.preventDefault();
      fn();
    }
  };
  const onResize = () => panes.forEach((p) => p.zv.apply(false));
  window.addEventListener('keydown', onKey);
  window.addEventListener('resize', onResize);
  cleanup = () => {
    alive = false;
    pause();
    window.removeEventListener('keydown', onKey);
    window.removeEventListener('resize', onResize);
  };

  setActive(panes[0]);
  panes.forEach((p) => {
    p.show(0);
    p.zv.apply(false);
    preloadFrames(p.folder, p.clip, () => alive);
  });
}

window.addEventListener('hashchange', router);
loadFolders().then(router).catch((err) => {
  main.innerHTML = `<div class="empty"><h2>No se pudo conectar con el servidor</h2><p>${esc(err.message)}</p></div>`;
});
