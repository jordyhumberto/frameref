// Revisión de poses con Claude, usando el programa Claude Code instalado en este equipo.
// Por defecto gasta la suscripción con la que iniciaste sesión; opcionalmente, una API key de pago.
const { spawn } = require('child_process');
const fsp = require('fs').promises;
const os = require('os');
const path = require('path');

const CLAUDE = process.env.CLAUDE_PATH || 'claude';
const MODEL = process.env.FRAMEREF_CLAUDE_MODEL || 'sonnet';
const apiKey = () => process.env.FRAMEREF_API_KEY || process.env.ANTHROPIC_API_KEY || '';

// Partes que Claude puede corregir: [punto base, punto final, puntos que se arrastran con él].
// Los números son los puntos de MediaPipe Pose; "L" y "R" son la izquierda y derecha de la persona.
const UPPER_BODY = Array.from({ length: 23 }, (_, i) => i);
const PARTS = { torso: [[23, 24], [11, 12], UPPER_BODY] };
for (const [side, o] of [['L', 0], ['R', 1]]) {
  Object.assign(PARTS, {
    [`thigh_${side}`]: [[23 + o], [25 + o], [25 + o, 27 + o, 29 + o, 31 + o]],
    [`shin_${side}`]: [[25 + o], [27 + o], [27 + o, 29 + o, 31 + o]],
    [`foot_${side}`]: [[27 + o], [31 + o], [31 + o]],
    [`upper_arm_${side}`]: [[11 + o], [13 + o], [13 + o, 15 + o, 17 + o, 19 + o, 21 + o]],
    [`forearm_${side}`]: [[13 + o], [15 + o], [15 + o, 17 + o, 19 + o, 21 + o]],
    [`hand_${side}`]: [[15 + o], [17 + o, 19 + o], [17 + o, 19 + o, 21 + o]],
  });
}
// De la raíz a las puntas, para que mover una parte no deshaga la corrección de la siguiente.
const ORDER = ['torso', ...['thigh', 'shin', 'foot', 'upper_arm', 'forearm', 'hand'].flatMap((p) => [`${p}_L`, `${p}_R`])];

const middle = (points, indices) => ['x', 'y', 'z'].reduce(
  (out, k) => ({ ...out, [k]: indices.reduce((sum, i) => sum + points[i][k], 0) / indices.length }), {},
);

// Dirección de una parte en términos de la foto: derecha, arriba y hacia la cámara.
function directionOf(points, part) {
  const [from, to] = PARTS[part];
  const a = middle(points, from);
  const b = middle(points, to);
  const v = { right: b.x - a.x, up: a.y - b.y, toward_camera: a.z - b.z };
  const length = Math.hypot(v.right, v.up, v.toward_camera) || 1;
  return { right: v.right / length, up: v.up / length, toward_camera: v.toward_camera / length };
}

// Hace que una parte apunte en `direction`, conservando su largo y arrastrando lo que cuelga de ella.
function aim(points, part, direction) {
  const [from, to, moved] = PARTS[part];
  const a = middle(points, from);
  const b = middle(points, to);
  const length = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
  const norm = Math.hypot(direction.right, direction.up, direction.toward_camera);
  if (!(norm > 0.01)) return;
  const delta = {
    x: a.x + (direction.right / norm) * length - b.x,
    y: a.y - (direction.up / norm) * length - b.y,
    z: a.z - (direction.toward_camera / norm) * length - b.z,
  };
  for (const i of moved) {
    points[i] = { x: points[i].x + delta.x, y: points[i].y + delta.y, z: points[i].z + delta.z };
  }
}

function applyReview(landmarks, review) {
  const points = landmarks.map((p) => ({ ...p }));
  const swap = (names) => {
    const left = names.map((n) => directionOf(points, `${n}_L`));
    const right = names.map((n) => directionOf(points, `${n}_R`));
    names.forEach((n, i) => {
      aim(points, `${n}_L`, right[i]);
      aim(points, `${n}_R`, left[i]);
    });
  };
  if (review.swap_arms) swap(['upper_arm', 'forearm', 'hand']);
  if (review.swap_legs) swap(['thigh', 'shin', 'foot']);
  const byPart = new Map(review.corrections.map((c) => [c.part, c]));
  for (const part of ORDER) if (byPart.has(part)) aim(points, part, byPart.get(part));
  return points;
}

const SCHEMA = {
  type: 'object',
  properties: {
    summary: { type: 'string', description: 'Una o dos frases en español, sencillas, sobre cómo estaba la pose y qué cambiaste.' },
    swap_arms: { type: 'boolean', description: 'true solo si el brazo izquierdo y el derecho están intercambiados.' },
    swap_legs: { type: 'boolean', description: 'true solo si la pierna izquierda y la derecha están intercambiadas.' },
    corrections: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          part: { type: 'string', enum: ORDER },
          right: { type: 'number' },
          up: { type: 'number' },
          toward_camera: { type: 'number' },
          reason: { type: 'string', description: 'En español y corto, p. ej. "el codo izquierdo debe ir hacia atrás".' },
        },
        required: ['part', 'right', 'up', 'toward_camera', 'reason'],
      },
    },
  },
  required: ['summary', 'swap_arms', 'swap_legs', 'corrections'],
};

function buildPrompt(landmarks) {
  const table = ORDER.map((part) => {
    const d = directionOf(landmarks, part);
    return `${part}: right=${d.right.toFixed(2)} up=${d.up.toFixed(2)} toward_camera=${d.toward_camera.toFixed(2)}`;
  }).join('\n');
  return `Eres un supervisor de animación. Un detector automático leyó la pose de la persona de una foto y se la aplicó a un maniquí 3D. Revisa si el maniquí copia bien la pose y corrige solo los errores.

Imágenes, en orden:
1. La foto original (recorte alrededor de la persona).
2. La misma foto con el esqueleto detectado: azul = lado IZQUIERDO de la persona, verde = lado DERECHO, naranja = centro.
3. El maniquí visto desde la misma cámara que la foto. Debe verse como la persona.
4. El maniquí visto desde un costado, para juzgar la profundidad: la izquierda de esta imagen es hacia la cámara de la foto y la derecha es alejándose de ella.

Dirección actual de cada parte (vector unitario desde la articulación más cercana al tronco hacia la punta). right = hacia la derecha de la foto, up = hacia arriba, toward_camera = hacia la cámara. L y R son la izquierda y la derecha de la persona, no las de la foto.

${table}

Instrucciones:
- Corrige únicamente errores claros y visibles (más de unos 20 grados, un miembro que apunta a otro lado, profundidad invertida o lados intercambiados). Si la pose está bien, devuelve la lista vacía: no hagas retoques pequeños.
- Para cada parte corregida da la dirección completa nueva, partiendo de los valores actuales.
- Fíjate sobre todo en lo que el detector suele fallar: miembros tapados por el cuerpo y qué brazo o pierna queda delante.
- Usa swap_arms o swap_legs solo cuando los lados estén cambiados; no lo combines con correcciones de esas mismas partes.
- No juzgues dedos, cara, ropa ni proporciones: el maniquí no es igual a la persona.`;
}

// Convierte el error de Claude Code en un mensaje que diga qué hacer.
function explain(detail, useApi) {
  if (useApi && /api key|authenticat|log ?in|401/i.test(detail)) {
    return 'La clave de API no es válida. Revisa la variable FRAMEREF_API_KEY y vuelve a abrir la app.';
  }
  if (/log ?in|authenticat/i.test(detail)) {
    return 'Claude Code no tiene sesión iniciada. Abre una terminal, escribe "claude" y usa /login.'
      + (apiKey() ? ' O elige "API de pago" junto al botón.' : '');
  }
  return `Claude no pudo revisar la pose: ${detail}`;
}

// Ejecuta Claude Code una sola vez, sin herramientas: solo mira las imágenes y responde con el esquema.
async function runClaude(content, useApi) {
  // Se limpian las variables de entorno para que no se use por accidente una clave de API
  // (que tendría prioridad sobre la suscripción).
  const env = Object.fromEntries(Object.entries(process.env).filter(
    ([k]) => !/^(ANTHROPIC_|CLAUDE|FRAMEREF_API_KEY)/i.test(k) || k === 'CLAUDE_CODE_OAUTH_TOKEN' || k === 'CLAUDE_CONFIG_DIR',
  ));
  if (useApi) env.ANTHROPIC_API_KEY = apiKey();
  const cwd = await fsp.mkdtemp(path.join(os.tmpdir(), 'frameref-'));
  const args = [
    '-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose',
    '--json-schema', JSON.stringify(SCHEMA), '--tools', '', '--strict-mcp-config',
    '--setting-sources', '', '--no-session-persistence', '--model', MODEL,
  ];
  try {
    return await new Promise((resolve, reject) => {
      const child = spawn(CLAUDE, args, { cwd, env, windowsHide: true, timeout: 3 * 60e3 });
      let out = '';
      let err = '';
      child.stdout.on('data', (d) => (out += d));
      child.stderr.on('data', (d) => (err += d));
      child.on('error', (e) => reject(new Error(e.code === 'ENOENT'
        ? 'No encontré Claude Code. Instálalo o define la variable CLAUDE_PATH.'
        : `No se pudo ejecutar Claude Code: ${e.message}`)));
      child.on('close', () => {
        const result = out.split('\n').filter(Boolean).map((line) => {
          try {
            return JSON.parse(line);
          } catch {
            return null;
          }
        }).find((m) => m?.type === 'result');
        if (result && !result.is_error && result.structured_output) return resolve(result.structured_output);
        const detail = String(result?.result || err || 'sin respuesta').slice(0, 300);
        console.error(`Claude Code falló: ${detail}`);
        reject(new Error(explain(detail, useApi)));
      });
      child.stdin.on('error', () => {}); // si el proceso muere antes, ya se informa en 'close'
      child.stdin.end(JSON.stringify({ type: 'user', message: { role: 'user', content } }) + '\n');
    });
  } finally {
    await fsp.rm(cwd, { recursive: true, force: true }).catch(() => {});
  }
}

// images: 4 JPG en base64 (foto, foto con esqueleto, maniquí de frente, maniquí de lado).
async function reviewPose({ images, landmarks, useApi }) {
  if (useApi && !apiKey()) throw new Error('No hay ninguna API key configurada.');
  const content = [{ type: 'text', text: buildPrompt(landmarks) }];
  for (const data of images) content.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data } });
  const review = await runClaude(content, useApi);
  const changed = review.swap_arms || review.swap_legs || review.corrections.length > 0;
  return { review, changed, landmarks: changed ? applyReview(landmarks, review) : landmarks };
}

module.exports = { reviewPose, applyReview, directionOf, hasApiKey: () => Boolean(apiKey()) };
