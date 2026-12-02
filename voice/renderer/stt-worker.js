import { pipeline, env } from './vendor/transformers.min.js';
env.allowLocalModels = true;
env.allowRemoteModels = false;
env.localModelPath = 'worx://app/models/';
env.useBrowserCache = false;
env.backends.onnx.wasm.wasmPaths = 'worx://app/vendor/';
env.backends.onnx.wasm.numThreads = 1;
env.backends.onnx.wasm.proxy = false;

let asr = null, english = true;
self.onmessage = async (e) => {
  const m = e.data;
  try {
    if (m.type === 'load') {
      english = /\.en$/.test(m.model);
      asr = await pipeline('automatic-speech-recognition', 'Xenova/' + m.model, { dtype: 'q8', device: 'wasm' });
      self.postMessage({ type: 'ready' });
    } else if (m.type === 'transcribe') {
      if (!asr) throw new Error('Speech model not loaded');
      const opts = { chunk_length_s: 30, return_timestamps: false };
      if (!english) { opts.language = m.language || 'english'; opts.task = 'transcribe'; }
      const out = await asr(m.audio, opts);
      self.postMessage({ type: 'text', id: m.id, text: (out && out.text) || '' });
    }
  } catch (err) {
    self.postMessage({ type: 'error', id: m.id, error: String((err && err.message) || err) });
  }
};
