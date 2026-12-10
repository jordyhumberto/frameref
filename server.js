// Servidor local de FrameRef: guarda videos y frames en ./library, sin dependencias externas.
const http = require('http');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const { pipeline } = require('stream/promises');
const createModelsApi = require('./models-api');
const { hasApiKey } = require('./claude-review');

const PORT = Number(process.env.PORT) || 5173;
const HOST = '127.0.0.1';
const PUBLIC_DIR = path.join(__dirname, 'public');
const LIBRARY_DIR = path.join(__dirname, 'library');
fs.mkdirSync(LIBRARY_DIR, { recursive: true });

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.mkv': 'video/x-matroska',
  '.ogv': 'video/ogg',
  '.glb': 'model/gltf-binary',
  '.mjs': 'text/javascript; charset=utf-8',
  '.wasm': 'application/wasm',
};
const VIDEO_EXT = new Set(['.mp4', '.m4v', '.webm', '.mov', '.mkv', '.ogv']);

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// Nombre seguro para usar como carpeta: sin separadores ni caracteres reservados de Windows.
function cleanName(raw) {
  const name = String(raw ?? '')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/, '');
  if (!name || name === '.' || name === '..' || name.length > 80) return null;
  return name;
}
const isSegment = (s) => typeof s === 'string' && s !== '' && cleanName(s) === s;
const exists = (p) => fsp.access(p).then(() => true, () => false);

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, { 'Content-Type': MIME['.json'], 'Content-Length': Buffer.byteLength(body) });
  res.end(body);
}

async function readJson(req, maxBytes = 1e6) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBytes) throw new HttpError(413, 'Cuerpo demasiado grande');
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new HttpError(400, 'JSON inválido');
  }
}

const metaPath = (folder, clip) => path.join(LIBRARY_DIR, folder, clip, 'meta.json');
const readMeta = async (folder, clip) => JSON.parse(await fsp.readFile(metaPath(folder, clip), 'utf8'));
const writeMeta = (folder, clip, meta) => fsp.writeFile(metaPath(folder, clip), JSON.stringify(meta, null, 2));

async function listFolders() {
  const entries = await fsp.readdir(LIBRARY_DIR, { withFileTypes: true });
  const folders = [];
  for (const e of entries) {
    if (!e.isDirectory()) continue;
    const inner = await fsp.readdir(path.join(LIBRARY_DIR, e.name), { withFileTypes: true });
    folders.push({ name: e.name, clips: inner.filter((d) => d.isDirectory()).length });
  }
  return folders.sort((a, b) => a.name.localeCompare(b.name, 'es'));
}

async function listClips(folder) {
  const entries = await fsp.readdir(path.join(LIBRARY_DIR, folder), { withFileTypes: true });
  const clips = [];
  for (const e of entries) {
    if (!e.isDirectory()) continue;
    const meta = await readMeta(folder, e.name).catch(() => null);
    if (meta) clips.push(meta);
  }
  return clips.sort((a, b) => b.createdAt - a.createdAt);
}

const models = createModelsApi({ HttpError, sendJson, readJson, isSegment, exists });

async function handleApi(req, res, seg, url) {
  const method = req.method;
  if (seg[0] === 'models') return models.handle(req, res, seg.slice(1), url);
  if (seg[0] === 'claude' && method === 'GET') return sendJson(res, 200, { apiKey: hasApiKey() });
  if (seg[0] !== 'folders') throw new HttpError(404, 'Ruta no encontrada');
  const [, folder, sub, clip, sub2, frame] = seg;

  // /api/folders
  if (folder === undefined) {
    if (method === 'GET') return sendJson(res, 200, await listFolders());
    if (method === 'POST') {
      const name = cleanName((await readJson(req)).name);
      if (!name) throw new HttpError(400, 'Nombre de carpeta no válido');
      const dir = path.join(LIBRARY_DIR, name);
      if (await exists(dir)) throw new HttpError(409, 'Ya existe una carpeta con ese nombre');
      await fsp.mkdir(dir);
      return sendJson(res, 201, { name });
    }
    throw new HttpError(405, 'Método no permitido');
  }

  if (!isSegment(folder)) throw new HttpError(400, 'Carpeta no válida');
  const folderDir = path.join(LIBRARY_DIR, folder);
  if (!(await exists(folderDir))) throw new HttpError(404, 'Carpeta no encontrada');

  // /api/folders/:folder
  if (sub === undefined) {
    if (method === 'PATCH') {
      const name = cleanName((await readJson(req)).name);
      if (!name) throw new HttpError(400, 'Nombre de carpeta no válido');
      if (name !== folder) {
        if (await exists(path.join(LIBRARY_DIR, name))) throw new HttpError(409, 'Ya existe una carpeta con ese nombre');
        await fsp.rename(folderDir, path.join(LIBRARY_DIR, name));
      }
      return sendJson(res, 200, { name });
    }
    if (method === 'DELETE') {
      await fsp.rm(folderDir, { recursive: true, force: true });
      return sendJson(res, 200, { ok: true });
    }
    throw new HttpError(405, 'Método no permitido');
  }

  // /api/folders/:folder/order  → guarda el orden manual de los clips
  if (sub === 'order' && method === 'PUT') {
    const { ids } = await readJson(req);
    if (!Array.isArray(ids)) throw new HttpError(400, 'Lista de clips no válida');
    for (const [index, id] of ids.entries()) {
      if (!isSegment(id) || !(await exists(metaPath(folder, id)))) continue;
      const meta = await readMeta(folder, id);
      meta.order = index;
      await writeMeta(folder, id, meta);
    }
    return sendJson(res, 200, { ok: true });
  }
  if (sub !== 'clips') throw new HttpError(404, 'Ruta no encontrada');

  // /api/folders/:folder/clips
  if (clip === undefined) {
    if (method === 'GET') return sendJson(res, 200, await listClips(folder));
    if (method === 'POST') {
      const original = String(url.searchParams.get('name') || 'video.mp4');
      let ext = path.extname(original).toLowerCase();
      if (!VIDEO_EXT.has(ext)) ext = '.mp4';
      const id = 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
      const clipDir = path.join(folderDir, id);
      const videoFile = 'video' + ext;
      await fsp.mkdir(path.join(clipDir, 'frames'), { recursive: true });
      try {
        await pipeline(req, fs.createWriteStream(path.join(clipDir, videoFile)));
      } catch (err) {
        await fsp.rm(clipDir, { recursive: true, force: true });
        throw err;
      }
      const meta = {
        id,
        title: path.basename(original, path.extname(original)).slice(0, 120) || 'Video',
        originalName: original,
        videoFile,
        createdAt: Date.now(),
        status: 'pending',
        frameCount: 0,
        marks: [],
      };
      await writeMeta(folder, id, meta);
      return sendJson(res, 201, meta);
    }
    throw new HttpError(405, 'Método no permitido');
  }

  if (!isSegment(clip)) throw new HttpError(400, 'Clip no válido');
  const clipDir = path.join(folderDir, clip);
  if (!(await exists(metaPath(folder, clip)))) throw new HttpError(404, 'Clip no encontrado');

  // /api/folders/:folder/clips/:clip
  if (sub2 === undefined) {
    if (method === 'GET') return sendJson(res, 200, await readMeta(folder, clip));
    if (method === 'PATCH') {
      const patch = await readJson(req);
      for (const key of ['id', 'videoFile', 'createdAt', 'originalName']) delete patch[key];
      const meta = await readMeta(folder, clip);
      if ('title' in patch) patch.title = String(patch.title).trim().slice(0, 120) || meta.title;
      Object.assign(meta, patch);
      await writeMeta(folder, clip, meta);
      return sendJson(res, 200, meta);
    }
    if (method === 'DELETE') {
      await fsp.rm(clipDir, { recursive: true, force: true });
      return sendJson(res, 200, { ok: true });
    }
    throw new HttpError(405, 'Método no permitido');
  }

  // /api/folders/:folder/clips/:clip/move  → mueve el clip a otra carpeta
  if (sub2 === 'move' && method === 'POST') {
    const to = cleanName((await readJson(req)).to);
    if (!to) throw new HttpError(400, 'Carpeta de destino no válida');
    const targetDir = path.join(LIBRARY_DIR, to);
    if (!(await exists(targetDir))) throw new HttpError(404, 'La carpeta de destino no existe');
    if (to !== folder) {
      await fsp.rename(clipDir, path.join(targetDir, clip));
      const meta = await readMeta(to, clip);
      delete meta.order;
      await writeMeta(to, clip, meta);
    }
    return sendJson(res, 200, { folder: to, id: clip });
  }

  // /api/folders/:folder/clips/:clip/drawings  → trazos dibujados sobre los frames ({ "<frame>": [trazos] })
  const drawingsFile = path.join(clipDir, 'drawings.json');
  if (sub2 === 'drawings') {
    if (method === 'GET') {
      const raw = await fsp.readFile(drawingsFile, 'utf8').catch(() => '{}');
      res.writeHead(200, { 'Content-Type': MIME['.json'], 'Cache-Control': 'no-cache' });
      return res.end(raw);
    }
    if (method === 'PUT') {
      const data = await readJson(req, 20e6);
      if (!data || typeof data !== 'object' || Array.isArray(data)) throw new HttpError(400, 'Dibujos no válidos');
      await fsp.writeFile(drawingsFile, JSON.stringify(data));
      return sendJson(res, 200, { ok: true });
    }
    throw new HttpError(405, 'Método no permitido');
  }
  if (sub2 !== 'frames') throw new HttpError(404, 'Ruta no encontrada');

  // /api/folders/:folder/clips/:clip/frames[/:n]
  const framesDir = path.join(clipDir, 'frames');
  if (frame === undefined && method === 'DELETE') {
    await fsp.rm(framesDir, { recursive: true, force: true });
    await fsp.rm(drawingsFile, { force: true });
    await fsp.mkdir(framesDir, { recursive: true });
    return sendJson(res, 200, { ok: true });
  }
  if (frame !== undefined && method === 'PUT') {
    if (!/^\d{1,6}$/.test(frame)) throw new HttpError(400, 'Número de frame no válido');
    await fsp.mkdir(framesDir, { recursive: true });
    await pipeline(req, fs.createWriteStream(path.join(framesDir, frame.padStart(5, '0') + '.jpg')));
    return sendJson(res, 200, { ok: true });
  }
  throw new HttpError(405, 'Método no permitido');
}

// Sirve archivos con soporte de Range (necesario para poder adelantar en el video).
async function serveFile(req, res, file, immutable) {
  let stat;
  try {
    stat = await fsp.stat(file);
  } catch {
    throw new HttpError(404, 'No encontrado');
  }
  if (!stat.isFile()) throw new HttpError(404, 'No encontrado');
  const headers = {
    'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
    'Accept-Ranges': 'bytes',
    'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
  };
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
  if (range && (range[1] || range[2])) {
    let start, end;
    if (range[1]) {
      start = Number(range[1]);
      end = range[2] ? Math.min(Number(range[2]), stat.size - 1) : stat.size - 1;
    } else {
      start = Math.max(0, stat.size - Number(range[2]));
      end = stat.size - 1;
    }
    if (start > end || start >= stat.size) {
      res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` });
      return res.end();
    }
    res.writeHead(206, { ...headers, 'Content-Range': `bytes ${start}-${end}/${stat.size}`, 'Content-Length': end - start + 1 });
    return pipeline(fs.createReadStream(file, { start, end }), res).catch(() => {});
  }
  res.writeHead(200, { ...headers, 'Content-Length': stat.size });
  if (req.method === 'HEAD') return res.end();
  return pipeline(fs.createReadStream(file), res).catch(() => {});
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    let seg;
    try {
      seg = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
    } catch {
      throw new HttpError(400, 'URL no válida');
    }
    if (seg[0] === 'api') return await handleApi(req, res, seg.slice(1), url);
    if (seg[0] === 'library') {
      const rest = seg.slice(1);
      if (!rest.length || !rest.every(isSegment)) throw new HttpError(400, 'Ruta no válida');
      return await serveFile(req, res, path.join(LIBRARY_DIR, ...rest), url.searchParams.has('v'));
    }
    if (seg[0] === 'models') {
      const rest = seg.slice(1);
      if (!rest.length || !rest.every(isSegment)) throw new HttpError(400, 'Ruta no válida');
      return await serveFile(req, res, path.join(models.MODELS_DIR, ...rest), url.searchParams.has('v'));
    }
    if (!seg.every(isSegment)) throw new HttpError(404, 'No encontrado');
    return await serveFile(req, res, path.join(PUBLIC_DIR, ...(seg.length ? seg : ['index.html'])), false);
  } catch (err) {
    const status = err.status || 500;
    if (status === 500) console.error(err);
    if (!res.headersSent) sendJson(res, status, { error: err.message });
    else res.destroy();
  }
});

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`\nEl puerto ${PORT} ya está en uso: probablemente FrameRef ya está abierto en otra ventana.`);
    console.error(`Abre http://localhost:${PORT} en el navegador, o cierra la otra ventana y vuelve a iniciar.\n`);
  } else {
    console.error(err);
  }
  process.exit(1);
});

server.listen(PORT, HOST, () => {
  console.log(`FrameRef listo en http://localhost:${PORT}`);
  console.log(`Biblioteca: ${LIBRARY_DIR}`);
});
