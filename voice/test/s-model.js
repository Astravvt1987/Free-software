// Model download against a fake Hugging Face host, then the worker's behaviour with a bogus model (must fail politely).
const http = require('http'); const assert = require('assert'); const fs = require('fs'); const path = require('path');
module.exports = async ({ ev, shot, sleep, waitFor }) => {
  const files = { 'config.json': '{}', 'generation_config.json': '{}', 'preprocessor_config.json': '{}', 'tokenizer.json': '{}', 'tokenizer_config.json': '{}', 'onnx/encoder_model_quantized.onnx': Buffer.alloc(200000, 1), 'onnx/decoder_model_merged_quantized.onnx': Buffer.alloc(300000, 2), 'onnx/encoder_model.onnx': Buffer.alloc(10, 3), 'README.md': 'x' };
  const srv = http.createServer((req, res) => {
    if (req.url.startsWith('/api/models/Xenova/whisper-tiny.en')) return res.end(JSON.stringify({ siblings: Object.entries(files).map(([k, v]) => ({ rfilename: k, size: v.length })) }));
    const m = req.url.match(/^\/Xenova\/whisper-tiny\.en\/resolve\/main\/(.+)$/);
    if (m && files[m[1]]) { res.setHeader('content-length', files[m[1]].length); return res.end(files[m[1]]); }
    res.statusCode = 404; res.end('no');
  }).listen(0); await new Promise((r) => srv.once('listening', r));
  process.env.WORX_MODEL_HOST = 'http://127.0.0.1:' + srv.address().port;
  await waitFor(`!document.querySelector('#setup').hidden`, 'setup');
  await ev(`[...document.querySelectorAll('#setupList button')].find(b=>b.textContent==='Download').click()`);
  await waitFor(`window.voice.getSettings().then(s=>s.modelReady)`, 'model ready');
  const ud = require('electron').app.getPath('userData');
  const dir = path.join(ud, 'models/Xenova/whisper-tiny.en');
  assert.ok(fs.existsSync(path.join(dir, 'onnx/encoder_model_quantized.onnx')) && fs.existsSync(path.join(dir, 'config.json')));
  assert.ok(!fs.existsSync(path.join(dir, 'onnx/encoder_model.onnx')), 'unneeded onnx skipped'); assert.ok(!fs.existsSync(path.join(dir, 'README.md')));
  // protocol serves it, and refuses traversal
  const r = await ev(`fetch('worx://app/models/Xenova/whisper-tiny.en/config.json').then(r=>r.status)`); assert.strictEqual(r, 200);
  const bad = await ev(`fetch('worx://app/models/../settings.json').then(r=>r.status)`); assert.ok(bad === 403 || bad === 404, 'traversal ' + bad);
  const vm = await ev(`Promise.all(['vendor/transformers.min.js','vendor/ort-wasm-simd-threaded.jsep.mjs','vendor/ort-wasm-simd-threaded.jsep.wasm','stt-worker.js'].map(f=>fetch('worx://app/'+f).then(r=>f+' '+r.status+' '+r.headers.get('content-type'))))`); console.log(vm); await sleep(9000);
  const items = await ev(`[...document.querySelectorAll('#setupList li')].map(l=>l.textContent.trim())`); console.log(items);
  await shot('model-bogus');
  srv.close();
};
