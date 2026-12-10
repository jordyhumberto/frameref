// Descarga el detector de poses (MediaPipe, de Google) a public/vendor/mediapipe. Solo hace falta una vez.
// Uso: node instalar-detector.js
const fs = require('fs');
const path = require('path');

const DEST = path.join(__dirname, 'public', 'vendor', 'mediapipe');
const PKG = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.3.0';
const FILES = {
  'vision_bundle.mjs': `${PKG}/vision_bundle.mjs`,
  'wasm/vision_wasm_internal.js': `${PKG}/wasm/vision_wasm_internal.js`,
  'wasm/vision_wasm_internal.wasm': `${PKG}/wasm/vision_wasm_internal.wasm`,
  'pose_landmarker_heavy.task': 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_heavy/float16/latest/pose_landmarker_heavy.task',
};

(async () => {
  for (const [name, url] of Object.entries(FILES)) {
    const target = path.join(DEST, name);
    if (fs.existsSync(target)) {
      console.log(`Ya está: ${name}`);
      continue;
    }
    process.stdout.write(`Descargando ${name}… `);
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${res.status} al descargar ${url}`);
    const data = Buffer.from(await res.arrayBuffer());
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target + '.tmp', data);
    fs.renameSync(target + '.tmp', target);
    console.log(`${(data.length / 1e6).toFixed(1)} MB`);
  }
  console.log('Detector de poses listo.');
})().catch((err) => {
  console.error(`\nNo se pudo instalar: ${err.message}`);
  process.exit(1);
});
