// Copies the speech-recognition runtime next to the app so it works offline.
const fs = require('fs'), path = require('path');
const out = path.join(__dirname, '..', 'renderer', 'vendor');
fs.mkdirSync(out, { recursive: true });
const dist = path.join(__dirname, '..', 'node_modules', '@huggingface', 'transformers', 'dist');
for (const f of ['transformers.min.js', 'ort-wasm-simd-threaded.jsep.mjs', 'ort-wasm-simd-threaded.jsep.wasm']) {
  const src = path.join(dist, f);
  if (fs.existsSync(src)) fs.copyFileSync(src, path.join(out, f)); else console.warn('missing', src);
}
console.log('vendor files ready');
