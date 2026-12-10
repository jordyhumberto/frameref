// API de modelos 3D: guarda cada modelo en ./models/<id> y usa Blender en segundo plano para
// generar las vistas y ponerle huesos.
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const { execFile } = require('child_process');
const { pipeline } = require('stream/promises');
const claude = require('./claude-review');

const MODELS_DIR = path.join(__dirname, 'models');
const SCRIPTS_DIR = path.join(__dirname, 'blender');
const MODEL_EXT = new Set(['.glb', '.fbx', '.obj']);
const JOINTS = ['pelvis', 'chest', 'neck', 'head', 'headTop'].concat(
  ...['L', 'R'].map((s) => ['shoulder', 'elbow', 'wrist', 'hand', 'hip', 'knee', 'ankle', 'toe'].map((j) => `${j}.${s}`)),
);
const POSE_FILES = ['posed.glb', 'posed.fbx', 'posed.blend', 'pose_front.png', 'pose_side.png'];
const ANIM_FILES = ['anim.glb', 'anim.fbx', 'anim.blend', 'anim_result.json', 'anim_preview'];
const MAX_ANIM_FRAMES = 300;
// Al rehacer los huesos, la pose y la animación anteriores también dejan de valer.
const RIG_FILES = ['rigged.glb', 'rigged.fbx', 'rigged.blend', 'rest.png', 'test.png', 'rig.json', ...POSE_FILES, ...ANIM_FILES];

// Busca Blender: variable BLENDER_PATH, instalación de Steam o instalador oficial (la versión más nueva).
function findBlender() {
  if (process.env.BLENDER_PATH) return process.env.BLENDER_PATH;
  const candidates = [];
  for (const base of [process.env.ProgramFiles, process.env['ProgramFiles(x86)']].filter(Boolean)) {
    candidates.push(path.join(base, 'Steam', 'steamapps', 'common', 'Blender', 'blender.exe'));
    const foundation = path.join(base, 'Blender Foundation');
    if (fs.existsSync(foundation)) {
      const versions = fs.readdirSync(foundation).sort((a, b) => b.localeCompare(a, 'en', { numeric: true }));
      candidates.push(...versions.map((v) => path.join(foundation, v, 'blender.exe')));
    }
  }
  candidates.push('/Applications/Blender.app/Contents/MacOS/Blender', '/usr/bin/blender');
  return candidates.find((p) => fs.existsSync(p)) || null;
}

module.exports = function createModelsApi({ HttpError, sendJson, readJson, isSegment, exists }) {
  fs.mkdirSync(MODELS_DIR, { recursive: true });

  // Un solo proceso de Blender a la vez: los demás esperan su turno.
  let queue = Promise.resolve();
  function blender(script, args, minutes = 5) {
    const job = queue.then(() => new Promise((resolve, reject) => {
      const exe = findBlender();
      if (!exe) {
        return reject(new HttpError(500, 'No encontré Blender. Instálalo o define la variable BLENDER_PATH con la ruta de blender.exe.'));
      }
      const argv = ['--background', '--factory-startup', '--python-exit-code', '1', '--python', path.join(SCRIPTS_DIR, script), '--', ...args];
      execFile(exe, argv, { timeout: minutes * 60e3, maxBuffer: 20e6, windowsHide: true }, (err, stdout, stderr) => {
        if (!err && stdout.includes('FRAMEREF_OK')) return resolve();
        const known = /FRAMEREF_ERROR: (.*)/.exec(stdout);
        if (!known) console.error(`Blender falló en ${script}:\n${stdout.slice(-3000)}\n${stderr.slice(-3000)}`);
        reject(new HttpError(known ? 422 : 500, known ? known[1].trim() : 'Blender no pudo procesar el modelo (detalles en la ventana del servidor).'));
      });
    }));
    queue = job.catch(() => {});
    return job;
  }

  const dirOf = (id) => path.join(MODELS_DIR, id);
  const readJsonFile = async (file) => JSON.parse(await fsp.readFile(file, 'utf8'));
  const readMeta = (id) => readJsonFile(path.join(dirOf(id), 'meta.json'));
  const writeMeta = (meta) => fsp.writeFile(path.join(dirOf(meta.id), 'meta.json'), JSON.stringify(meta, null, 2));
  const removeFiles = (id, files) => Promise.all(files.map((f) => fsp.rm(path.join(dirOf(id), f), { recursive: true, force: true })));
  const removeRig = (id) => removeFiles(id, RIG_FILES);

  // Genera las vistas y la propuesta de articulaciones. Los huesos anteriores dejan de valer.
  async function prepare(meta) {
    const dir = dirOf(meta.id);
    await blender('prepare.py', [dir, meta.source, String(meta.rotation)]);
    const info = await readJsonFile(path.join(dir, 'prepare.json'));
    await removeRig(meta.id);
    Object.assign(meta, { view: info.view, vertices: info.vertices, hadRig: info.hadRig, joints: info.joints, suggested: info.joints, rig: null, pose: null, anim: null, version: Date.now() });
    await writeMeta(meta);
    return meta;
  }

  // Crea la carpeta de un modelo nuevo; si algo falla, no deja restos.
  async function create(title, source, writeSource) {
    const id = 'm' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    await fsp.mkdir(dirOf(id), { recursive: true });
    try {
      await writeSource(path.join(dirOf(id), source));
      return await prepare({ id, title, source, rotation: 0, createdAt: Date.now() });
    } catch (err) {
      await fsp.rm(dirOf(id), { recursive: true, force: true });
      throw err;
    }
  }

  function validJoints(joints) {
    const out = {};
    for (const name of JOINTS) {
      const p = joints?.[name];
      if (!Array.isArray(p) || p.length !== 3 || !p.every(Number.isFinite)) throw new HttpError(400, 'Faltan articulaciones o no son válidas');
      out[name] = p;
    }
    return out;
  }

  // Los 33 puntos 3D que entrega MediaPipe Pose.
  function validLandmarks(list) {
    const ok = Array.isArray(list) && list.length === 33 && list.every((p) => p && [p.x, p.y, p.z].every(Number.isFinite));
    if (!ok) throw new HttpError(400, 'La pose detectada no es válida');
    return list.map(({ x, y, z }) => ({ x, y, z }));
  }

  function validAnimation({ fps, smoothing, travel, frames } = {}) {
    const numbers = (list, n) => Array.isArray(list) && list.length === n && list.every(Number.isFinite);
    const validFrame = (f) => f === null
      || (f && Array.isArray(f.world) && f.world.length === 33 && f.world.every((p) => numbers(p, 3)) && numbers(f.hip, 2));
    if (!Array.isArray(frames) || frames.length < 2 || frames.length > MAX_ANIM_FRAMES || !frames.every(validFrame)) {
      throw new HttpError(400, `El tramo debe tener entre 2 y ${MAX_ANIM_FRAMES} frames`);
    }
    if (!(fps > 0 && fps <= 120)) throw new HttpError(400, 'Velocidad no válida');
    return { fps, smoothing: Math.min(3, Math.max(0, Number(smoothing) || 0)), travel: Boolean(travel), frames };
  }

  async function applyPose(id, landmarks) {
    const dir = dirOf(id);
    const meta = await readMeta(id);
    await fsp.writeFile(path.join(dir, 'pose.json'), JSON.stringify({ landmarks }));
    await removeFiles(id, POSE_FILES);
    meta.pose = null;
    await writeMeta(meta);
    await blender('pose.py', [dir]);
    meta.pose = { createdAt: Date.now() };
    await writeMeta(meta);
    return meta;
  }

  // seg = partes de la URL después de /api/models
  async function handle(req, res, seg, url) {
    const [id, action] = seg;
    const method = req.method;

    if (id === undefined) {
      if (method === 'GET') {
        const entries = await fsp.readdir(MODELS_DIR, { withFileTypes: true });
        const list = await Promise.all(entries.filter((e) => e.isDirectory()).map((e) => readMeta(e.name).catch(() => null)));
        return sendJson(res, 200, list.filter(Boolean).sort((a, b) => b.createdAt - a.createdAt));
      }
      if (method === 'POST') {
        const original = String(url.searchParams.get('name') || '');
        const ext = path.extname(original).toLowerCase();
        if (!MODEL_EXT.has(ext)) throw new HttpError(400, 'Formato no soportado. Usa un archivo .glb, .fbx u .obj');
        const title = path.basename(original, path.extname(original)).slice(0, 120) || 'Modelo';
        return sendJson(res, 201, await create(title, 'source' + ext, (file) => pipeline(req, fs.createWriteStream(file))));
      }
      throw new HttpError(405, 'Método no permitido');
    }

    // POST /api/models/mannequin → crea el maniquí de prueba
    if (id === 'mannequin' && method === 'POST') {
      return sendJson(res, 201, await create('Maniquí', 'source.glb', (file) => blender('mannequin.py', [file])));
    }

    if (!isSegment(id) || !(await exists(path.join(dirOf(id), 'meta.json')))) throw new HttpError(404, 'Modelo no encontrado');

    if (action === undefined) {
      if (method === 'GET') return sendJson(res, 200, await readMeta(id));
      if (method === 'PATCH') {
        const body = await readJson(req);
        const meta = await readMeta(id);
        if ('title' in body) meta.title = String(body.title).trim().slice(0, 120) || meta.title;
        if ('joints' in body) meta.joints = validJoints(body.joints);
        await writeMeta(meta);
        return sendJson(res, 200, meta);
      }
      if (method === 'DELETE') {
        await fsp.rm(dirOf(id), { recursive: true, force: true });
        return sendJson(res, 200, { ok: true });
      }
      throw new HttpError(405, 'Método no permitido');
    }

    // POST /api/models/:id/rotate → gira 90° (para que el modelo quede mirando al frente)
    if (action === 'rotate' && method === 'POST') {
      const meta = await readMeta(id);
      meta.rotation = (meta.rotation + 90) % 360;
      return sendJson(res, 200, await prepare(meta));
    }

    // POST /api/models/:id/rig  { joints } → crea los huesos
    if (action === 'rig' && method === 'POST') {
      const joints = validJoints((await readJson(req)).joints);
      const meta = await readMeta(id);
      const dir = dirOf(id);
      await fsp.writeFile(path.join(dir, 'joints.json'), JSON.stringify(joints));
      await removeRig(id);
      meta.joints = joints;
      meta.rig = null;
      meta.pose = null;
      meta.anim = null;
      await writeMeta(meta);
      await blender('rig.py', [dir]);
      meta.rig = { ...(await readJsonFile(path.join(dir, 'rig.json'))), createdAt: Date.now() };
      await writeMeta(meta);
      return sendJson(res, 200, meta);
    }

    // POST /api/models/:id/pose  { landmarks } → pone el modelo en la pose detectada en una imagen
    if (action === 'pose' && method === 'POST') {
      const landmarks = validLandmarks((await readJson(req)).landmarks);
      if (!(await readMeta(id)).rig) throw new HttpError(409, 'Primero hay que crearle los huesos a este modelo');
      return sendJson(res, 200, await applyPose(id, landmarks));
    }

    // POST /api/models/:id/review  { images, useApi } → Claude revisa la pose actual y la corrige
    if (action === 'review' && method === 'POST') {
      // Exigir JSON impide que otra página web abierta en el navegador gaste tu cuota.
      if (!String(req.headers['content-type']).startsWith('application/json')) throw new HttpError(415, 'Se esperaba JSON');
      const { images, useApi } = await readJson(req, 10e6);
      if (!Array.isArray(images) || images.length !== 4 || !images.every((i) => typeof i === 'string' && /^[A-Za-z0-9+/=]+$/.test(i))) {
        throw new HttpError(400, 'Faltan las imágenes de la pose');
      }
      if (!(await readMeta(id)).pose) throw new HttpError(409, 'Primero aplica una pose al modelo');
      const previous = (await readJsonFile(path.join(dirOf(id), 'pose.json'))).landmarks;
      let result;
      try {
        result = await claude.reviewPose({ images, landmarks: previous, useApi: Boolean(useApi) });
      } catch (err) {
        throw new HttpError(502, err.message);
      }
      const model = result.changed ? await applyPose(id, result.landmarks) : await readMeta(id);
      return sendJson(res, 200, { model, review: result.review, changed: result.changed, previous });
    }

    // POST /api/models/:id/animate  { fps, smoothing, travel, frames } → anima el modelo con un tramo de video
    if (action === 'animate' && method === 'POST') {
      const input = validAnimation(await readJson(req, 20e6));
      const meta = await readMeta(id);
      if (!meta.rig) throw new HttpError(409, 'Primero hay que crearle los huesos a este modelo');
      const dir = dirOf(id);
      await removeFiles(id, ANIM_FILES);
      meta.anim = null;
      await writeMeta(meta);
      await fsp.writeFile(path.join(dir, 'anim.json'), JSON.stringify(input));
      await blender('animate.py', [dir], 20);
      meta.anim = { ...(await readJsonFile(path.join(dir, 'anim_result.json'))), createdAt: Date.now() };
      await writeMeta(meta);
      return sendJson(res, 200, meta);
    }
    throw new HttpError(404, 'Ruta no encontrada');
  }

  return { handle, MODELS_DIR };
};
