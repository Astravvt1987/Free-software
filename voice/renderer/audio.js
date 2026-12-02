'use strict';
// Microphone capture at 16 kHz with a simple adaptive energy detector that cuts the audio into utterances.
const Mic = (() => {
  const FRAME = 512, RATE = 16000, MS = (FRAME / RATE) * 1000;
  let ctx, stream, node, onUtterance = () => {}, onLevel = () => {}, gated = false, running = false;
  let noise = 0.004, inSpeech = false, hot = 0, quiet = 0, frames = [], pre = [];
  const PRE = Math.round(300 / MS), END = Math.round(750 / MS), MIN = Math.round(300 / MS), MAX = Math.round(15000 / MS);

  function rms(f) { let s = 0; for (let i = 0; i < f.length; i++) s += f[i] * f[i]; return Math.sqrt(s / f.length); }
  function flush() {
    const speechFrames = frames.length - quiet;
    if (speechFrames >= MIN) {
      const out = new Float32Array(frames.length * FRAME);
      frames.forEach((f, i) => out.set(f, i * FRAME));
      onUtterance(out);
    }
    frames = []; inSpeech = false; hot = 0; quiet = 0;
  }
  function onFrame(f) {
    const level = rms(f);
    onLevel(gated ? 0 : level);
    if (gated) { frames = []; inSpeech = false; hot = 0; quiet = 0; pre = []; return; }
    const thr = Math.max(0.012, noise * 3.2);
    const loud = level > thr;
    if (!inSpeech) {
      if (!loud) noise = noise * 0.97 + level * 0.03;
      pre.push(f); if (pre.length > PRE) pre.shift();
      hot = loud ? hot + 1 : 0;
      if (hot >= 2) { inSpeech = true; frames = pre.slice(); pre = []; quiet = 0; }
    } else {
      frames.push(f);
      quiet = loud ? 0 : quiet + 1;
      if (quiet >= END || frames.length >= MAX) flush();
    }
  }
  async function start(deviceId) {
    if (running) return;
    stream = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: deviceId ? { exact: deviceId } : undefined, echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
    ctx = new AudioContext({ sampleRate: RATE });
    await ctx.audioWorklet.addModule('pcm-worklet.js');
    const src = ctx.createMediaStreamSource(stream);
    node = new AudioWorkletNode(ctx, 'pcm');
    node.port.onmessage = (e) => onFrame(e.data);
    src.connect(node);
    running = true;
  }
  function stop() { running = false; try { stream && stream.getTracks().forEach((t) => t.stop()); ctx && ctx.close(); } catch { /* ignore */ } }
  return {
    start, stop, isRunning: () => running,
    gate: (g) => { gated = g; },
    onUtterance: (f) => { onUtterance = f; }, onLevel: (f) => { onLevel = f; },
    // for tests: feed a prepared 16 kHz buffer through the same detector
    feed(samples) { for (let i = 0; i + FRAME <= samples.length; i += FRAME) onFrame(samples.subarray(i, i + FRAME)); },
    async devices() { try { return (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audioinput'); } catch { return []; } }
  };
})();
