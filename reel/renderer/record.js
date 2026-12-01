'use strict';
// Screen / window / webcam recorder
const Rec = (() => {
  let selId = null;
  let sources = [];
  let st = null; // active session

  async function loadSources() {
    const box = $('#sources');
    box.innerHTML = '<div class="empty">Looking for screens and windows…</div>';
    try { sources = await reel.sources(); } catch { sources = []; }
    const all = sources.concat([{ id: 'camera', name: 'Webcam only', isScreen: false, thumb: '' }]);
    all.sort((a, b) => (b.isScreen - a.isScreen));
    box.innerHTML = '';
    all.forEach((s) => {
      const d = document.createElement('button');
      d.className = 'src' + (s.id === selId ? ' on' : '');
      d.innerHTML = `<div class="th">${s.thumb ? `<img src="${s.thumb}" alt="">` : (s.id === 'camera' ? '📷' : '')}</div><div class="nm">${esc(s.isScreen ? 'Screen: ' + s.name : s.name)}</div>`;
      d.onclick = () => { selId = s.id; $$('.src', box).forEach((x) => x.classList.remove('on')); d.classList.add('on'); };
      box.appendChild(d);
    });
    if (!selId && sources.length) {
      const first = sources.find((s) => s.isScreen) || sources[0];
      selId = first.id;
      const idx = all.indexOf(first);
      if (box.children[idx]) box.children[idx].classList.add('on');
    }
  }

  async function loadDevices() {
    let devs = [];
    try { devs = await navigator.mediaDevices.enumerateDevices(); } catch { /* ignore */ }
    const fill = (sel, kind) => {
      const list = devs.filter((d) => d.kind === kind);
      sel.innerHTML = list.length ? list.map((d, i) => `<option value="${esc(d.deviceId)}">${esc(d.label || (kind === 'audioinput' ? 'Microphone ' : 'Camera ') + (i + 1))}</option>`).join('') : '<option value="">None found</option>';
    };
    fill($('#micSel'), 'audioinput');
    fill($('#camSel'), 'videoinput');
  }

  function video(stream) {
    const v = document.createElement('video');
    v.muted = true; v.playsInline = true; v.srcObject = stream;
    return v.play().then(() => v, () => v);
  }

  async function start() {
    if (st) return;
    if (!selId) { toast('Pick a screen, window or webcam first.'); return; }
    const fps = +$('#fps').value, bps = +$('#qual').value;
    const wantMic = $('#optMic').checked && $('#micSel').value !== '';
    const wantSys = $('#optSys').checked;
    const wantCam = $('#optCam').checked && selId !== 'camera' && $('#camSel').value !== '';
    const pos = $('#camPos').value;
    const countdown = $('#optCount').checked;
    const s = { streams: [], timers: [], chunks: Promise.resolve(), elapsed: 0, lastStart: 0, paused: false };
    try {
      await reel.selectSource({ id: selId, systemAudio: wantSys });
      let main;
      if (selId === 'camera') {
        main = await navigator.mediaDevices.getUserMedia({ video: { deviceId: $('#camSel').value ? { exact: $('#camSel').value } : undefined, width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: fps }, audio: false });
      } else {
        main = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: fps }, audio: wantSys });
      }
      s.streams.push(main);
      let mic = null, cam = null;
      if (wantMic) {
        try { mic = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: { exact: $('#micSel').value }, echoCancellation: true, noiseSuppression: true } }); s.streams.push(mic); }
        catch { toast('Could not use the microphone. Recording without it.'); }
      }
      if (wantCam) {
        try { cam = await navigator.mediaDevices.getUserMedia({ video: { deviceId: { exact: $('#camSel').value }, width: 640, height: 480 } }); s.streams.push(cam); }
        catch { toast('Could not use the webcam. Recording without it.'); }
      }

      // video track (composited with the webcam bubble if asked for)
      let vTrack = main.getVideoTracks()[0];
      if (cam) {
        const sv = await video(new MediaStream([vTrack]));
        const cv = await video(cam);
        const set = vTrack.getSettings();
        const W = set.width || sv.videoWidth || 1920, H = set.height || sv.videoHeight || 1080;
        const cvs = document.createElement('canvas'); cvs.width = W; cvs.height = H;
        const g = cvs.getContext('2d');
        const D = Math.round(H * 0.24), M = Math.round(H * 0.03);
        const cx = pos.endsWith('r') ? W - M - D / 2 : M + D / 2;
        const cy = pos.startsWith('b') ? H - M - D / 2 : M + D / 2;
        const draw = () => {
          g.drawImage(sv, 0, 0, W, H);
          g.save(); g.beginPath(); g.arc(cx, cy, D / 2, 0, Math.PI * 2); g.clip();
          const vw = cv.videoWidth || 640, vh = cv.videoHeight || 480, k = Math.max(D / vw, D / vh);
          g.drawImage(cv, cx - vw * k / 2, cy - vh * k / 2, vw * k, vh * k);
          g.restore();
          g.lineWidth = Math.max(3, D * 0.025); g.strokeStyle = '#fff';
          g.beginPath(); g.arc(cx, cy, D / 2, 0, Math.PI * 2); g.stroke();
        };
        draw();
        s.timers.push(setInterval(draw, 1000 / fps));
        vTrack = cvs.captureStream(fps).getVideoTracks()[0];
      }
      const out = new MediaStream([vTrack]);

      // audio (microphone and computer sound mixed into one track)
      const sysTracks = main.getAudioTracks();
      if (mic || sysTracks.length) {
        s.ac = new AudioContext();
        const dest = s.ac.createMediaStreamDestination();
        if (mic) s.ac.createMediaStreamSource(mic).connect(dest);
        if (sysTracks.length) s.ac.createMediaStreamSource(new MediaStream(sysTracks)).connect(dest);
        dest.stream.getAudioTracks().forEach((t) => out.addTrack(t));
      }

      const mime = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'].find((m) => MediaRecorder.isTypeSupported(m));
      s.mr = new MediaRecorder(out, { mimeType: mime, videoBitsPerSecond: bps, audioBitsPerSecond: 160000 });
      s.mr.ondataavailable = (e) => {
        if (e.data && e.data.size) s.chunks = s.chunks.then(async () => reel.recChunk(await e.data.arrayBuffer()));
      };
      main.getVideoTracks()[0].addEventListener('ended', () => stop());
      st = s;

      await reel.recStart();
      await reel.barOpen();
      await reel.minimize();
      if (countdown) {
        for (let n = 3; n >= 1; n--) { reel.barUpdate({ phase: 'count', n }); await new Promise((r) => setTimeout(r, 1000)); if (!st) return; }
      }
      s.mr.start(1000);
      s.lastStart = Date.now();
      s.timers.push(setInterval(() => {
        const el = s.elapsed + (s.paused ? 0 : Date.now() - s.lastStart);
        reel.barUpdate({ phase: 'rec', elapsed: el, paused: s.paused });
      }, 250));
      reel.barUpdate({ phase: 'rec', elapsed: 0, paused: false });
    } catch (err) {
      const msg = err && err.name === 'NotAllowedError' ? 'Recording was blocked or cancelled.' : 'Could not start recording: ' + (err && err.message || err);
      cleanup(s);
      st = null;
      await reel.recDiscard();
      await reel.barClose();
      await reel.restore();
      toast(msg, 6000);
    }
  }

  function cleanup(s) {
    s.timers.forEach(clearInterval);
    s.streams.forEach((x) => x.getTracks().forEach((t) => t.stop()));
    if (s.ac) { try { s.ac.close(); } catch { /* ignore */ } }
  }

  function pause() {
    if (!st || !st.mr || st.mr.state === 'inactive') return;
    if (st.paused) { st.mr.resume(); st.paused = false; st.lastStart = Date.now(); }
    else { st.mr.pause(); st.elapsed += Date.now() - st.lastStart; st.paused = true; }
    reel.barUpdate({ phase: 'rec', elapsed: st.elapsed, paused: st.paused });
  }

  async function stop() {
    if (!st) return;
    const s = st; st = null;
    if (s.mr && s.mr.state !== 'inactive') {
      await new Promise((res) => { s.mr.onstop = res; s.mr.stop(); });
    }
    cleanup(s);
    await s.chunks;
    await reel.barClose();
    await reel.restore();
    if (!s.mr || s.mr.state === 'inactive' && !s.lastStart) { await reel.recDiscard(); return; }
    toast('Saving your recording…', 10000);
    const info = await reel.recStop();
    if (!info) { toast('Something went wrong saving the recording.', 6000); return; }
    App.refreshLibrary();
    const close = modal(`<h3>Recording saved</h3><p>${esc(info.name)}<br><span style="color:var(--mute)">${fmtTime(info.duration)} long</span></p>
      <div class="btnrow"><button class="btn" id="mShow">Show in folder</button><button class="btn" id="mLib">Close</button><button class="btn primary" id="mEdit">Edit this video</button></div>`, (c) => {
      $('#mShow', c).onclick = () => reel.showInFolder(info.path);
      $('#mLib', c).onclick = () => { close(); App.show('library'); };
      $('#mEdit', c).onclick = () => { close(); App.show('edit'); Editor.addInfos([info]); };
    });
    $('#toast').hidden = true;
  }

  function init() {
    $('#refreshSrc').onclick = loadSources;
    $('#startRec').onclick = start;
    const askDevs = async (box, constraints) => {
      if (!box.checked) return;
      try { (await navigator.mediaDevices.getUserMedia(constraints)).getTracks().forEach((t) => t.stop()); } catch { /* ignore */ }
      loadDevices();
    };
    $('#optMic').onchange = () => askDevs($('#optMic'), { audio: true });
    $('#optCam').onchange = () => askDevs($('#optCam'), { video: true });
    reel.onBarCmd((c) => { if (c === 'stop') stop(); else if (c === 'pause') pause(); });
    loadSources();
    loadDevices();
    askDevs($('#optMic'), { audio: true });
  }
  return { init, loadSources, isRecording: () => !!st };
})();
