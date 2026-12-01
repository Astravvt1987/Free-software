'use strict';
// Video editor: clips on a timeline, text and picture overlays, music, export through ffmpeg.
const Editor = (() => {
  const S = {
    clips: [], overlays: [], music: null,
    w: 1920, h: 1080, fps: 30, t: 0, playing: false,
    sel: null, zoom: 80, file: null, title: 'My video'
  };
  const undoStack = [], redoStack = [];
  const images = new Map(); // path -> HTMLImageElement
  let pv, pa, stage, ovc, ctx;
  let starts = [], total = 0, curIdx = 0, seekTok = 0, switching = false, raf = 0;

  // ---------- model helpers ----------
  const dur = (c) => (c.out - c.in) / c.speed;
  function recalc() {
    starts = []; total = 0;
    S.clips.forEach((c) => { starts.push(total); total += dur(c); });
  }
  const snap = () => JSON.stringify({ clips: S.clips, overlays: S.overlays, music: S.music, w: S.w, h: S.h });
  function push() { undoStack.push(snap()); if (undoStack.length > 100) undoStack.shift(); redoStack.length = 0; }
  function restore(s) {
    const o = JSON.parse(s);
    S.clips = o.clips; S.overlays = o.overlays; S.music = o.music; S.w = o.w; S.h = o.h;
    if (S.sel && !find(S.sel)) S.sel = null;
    refresh(true);
  }
  function undo() { if (!undoStack.length) return; redoStack.push(snap()); restore(undoStack.pop()); }
  function redo() { if (!redoStack.length) return; undoStack.push(snap()); restore(redoStack.pop()); }
  function find(sel) {
    if (!sel) return null;
    if (sel.type === 'clip') return S.clips.find((c) => c.id === sel.id) || null;
    if (sel.type === 'ov') return S.overlays.find((c) => c.id === sel.id) || null;
    if (sel.type === 'music') return S.music;
    return null;
  }
  function locate(t) {
    for (let i = S.clips.length - 1; i >= 0; i--) if (t >= starts[i] - 1e-6) return { i, off: Math.min(t - starts[i], dur(S.clips[i])) };
    return { i: 0, off: 0 };
  }

  // ---------- adding media ----------
  function fitSize(w, h) {
    const k = Math.min(1, 1920 / w, 1080 / h);
    return { w: Math.max(2, Math.round(w * k / 2) * 2), h: Math.max(2, Math.round(h * k / 2) * 2) };
  }
  async function addInfos(infos) {
    let added = 0;
    for (const info of infos) {
      if (!info || !info.duration) { toast('Could not read ' + (info ? info.name : 'that file') + '.'); continue; }
      if (!info.hasVideo) { setMusic(info); continue; }
      if (!added) push();
      if (!S.clips.length) { const f = fitSize(info.width || 1920, info.height || 1080); S.w = f.w; S.h = f.h; }
      S.clips.push({ id: uid(), path: info.path, name: info.name, srcDur: info.duration, in: 0, out: info.duration, speed: 1, vol: 1, mute: false, fadeIn: 0, fadeOut: 0, hasAudio: info.hasAudio });
      added++;
    }
    if (added) { S.sel = { type: 'clip', id: S.clips[S.clips.length - 1].id }; refresh(true); seek(Math.min(total, S.t || 0)); }
    return added;
  }
  async function addVideos() {
    const paths = await reel.pick('video');
    if (!paths.length) return;
    await addInfos(await Promise.all(paths.map((p) => reel.info(p))));
  }
  function setMusic(info) {
    push();
    S.music = { path: info.path, name: info.name, dur: info.duration, vol: 0.6 };
    S.sel = { type: 'music' };
    pa.src = furl(info.path);
    refresh(false);
  }
  async function addMusic() {
    const p = (await reel.pick('audio'))[0];
    if (!p) return;
    const info = await reel.info(p);
    if (!info.duration) { toast('Could not read that audio file.'); return; }
    setMusic(info);
  }
  function addText() {
    if (!S.clips.length) { toast('Add a video first.'); return; }
    push();
    const o = { id: uid(), type: 'text', text: 'Your text here', x: 0.5, y: 0.85, size: 0.07, color: '#ffffff', bold: true, bg: false, start: S.t, end: Math.min(total, S.t + 4) };
    if (o.end - o.start < 0.5) o.start = Math.max(0, total - 4), o.end = total;
    S.overlays.push(o); S.sel = { type: 'ov', id: o.id }; refresh(false);
  }
  async function addImage() {
    if (!S.clips.length) { toast('Add a video first.'); return; }
    const p = (await reel.pick('image'))[0];
    if (!p) return;
    await ensureImage(p);
    push();
    const o = { id: uid(), type: 'image', path: p, x: 0.88, y: 0.12, scale: 0.15, start: 0, end: total };
    S.overlays.push(o); S.sel = { type: 'ov', id: o.id }; refresh(false);
  }
  function ensureImage(p) {
    if (images.has(p) && images.get(p).complete) return Promise.resolve(images.get(p));
    return new Promise((res) => {
      const im = new Image();
      im.onload = () => res(im); im.onerror = () => res(null);
      im.src = furl(p); images.set(p, im);
    });
  }

  // ---------- editing actions ----------
  function split() {
    if (!S.clips.length) return;
    const { i, off } = locate(S.t);
    const c = S.clips[i];
    if (off < 0.1 || dur(c) - off < 0.1) { toast('Move the playhead into a clip to split it.'); return; }
    push();
    const at = c.in + off * c.speed;
    const b = { ...c, id: uid(), in: at, fadeIn: 0 };
    c.out = at; c.fadeOut = 0;
    S.clips.splice(i + 1, 0, b);
    S.sel = { type: 'clip', id: b.id };
    refresh(true);
  }
  function del() {
    if (!S.sel) return;
    push();
    if (S.sel.type === 'clip') S.clips = S.clips.filter((c) => c.id !== S.sel.id);
    else if (S.sel.type === 'ov') S.overlays = S.overlays.filter((c) => c.id !== S.sel.id);
    else if (S.sel.type === 'music') { S.music = null; pa.removeAttribute('src'); }
    S.sel = null;
    refresh(true);
  }
  function dup() {
    if (!S.sel) return;
    push();
    if (S.sel.type === 'clip') {
      const i = S.clips.findIndex((c) => c.id === S.sel.id);
      const n = { ...S.clips[i], id: uid() };
      S.clips.splice(i + 1, 0, n); S.sel = { type: 'clip', id: n.id };
    } else if (S.sel.type === 'ov') {
      const o = find(S.sel); const n = { ...o, id: uid(), x: clamp(o.x + 0.03, 0, 1), y: clamp(o.y + 0.03, 0, 1) };
      S.overlays.push(n); S.sel = { type: 'ov', id: n.id };
    }
    refresh(true);
  }
  function move(d) {
    if (!S.sel || S.sel.type !== 'clip') return;
    const i = S.clips.findIndex((c) => c.id === S.sel.id), j = i + d;
    if (j < 0 || j >= S.clips.length) return;
    push();
    [S.clips[i], S.clips[j]] = [S.clips[j], S.clips[i]];
    refresh(true);
  }

  // ---------- overlay drawing (shared by the preview and the export) ----------
  function drawOverlay(g, o, W, H) {
    if (o.type === 'image') {
      const im = images.get(o.path);
      if (!im || !im.complete || !im.naturalWidth) return null;
      const w = o.scale * W, h = w * im.naturalHeight / im.naturalWidth;
      const x = o.x * W - w / 2, y = o.y * H - h / 2;
      g.drawImage(im, x, y, w, h);
      return { x, y, w, h };
    }
    const fs = Math.max(6, o.size * H);
    g.font = `${o.bold ? '700' : '400'} ${fs}px "Segoe UI", Arial, sans-serif`;
    g.textBaseline = 'middle'; g.textAlign = 'center';
    const lines = String(o.text || '').split('\n');
    const lh = fs * 1.25;
    const tw = Math.max(...lines.map((l) => g.measureText(l).width), 1);
    const th = lh * lines.length;
    const cx = o.x * W, cy = o.y * H;
    const pad = fs * 0.35;
    if (o.bg) { g.fillStyle = 'rgba(0,0,0,0.6)'; const r = fs * 0.25; roundRect(g, cx - tw / 2 - pad, cy - th / 2 - pad * 0.6, tw + pad * 2, th + pad * 1.2, r); g.fill(); }
    g.fillStyle = o.color || '#fff';
    if (!o.bg) { g.shadowColor = 'rgba(0,0,0,0.75)'; g.shadowBlur = fs * 0.12; g.shadowOffsetY = fs * 0.03; }
    lines.forEach((l, i) => g.fillText(l, cx, cy - th / 2 + lh * (i + 0.5)));
    g.shadowColor = 'transparent'; g.shadowBlur = 0; g.shadowOffsetY = 0;
    return { x: cx - tw / 2 - pad, y: cy - th / 2 - pad * 0.6, w: tw + pad * 2, h: th + pad * 1.2 };
  }
  function roundRect(g, x, y, w, h, r) {
    g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
  }
  const active = (o, t) => t >= o.start - 1e-6 && t < o.end;

  // ---------- preview ----------
  function layoutStage() {
    const wrap = $('#stageWrap');
    const aw = wrap.clientWidth - 16, ah = wrap.clientHeight - 16;
    const k = Math.min(aw / S.w, ah / S.h);
    if (k <= 0) return;
    stage.style.width = Math.floor(S.w * k) + 'px';
    stage.style.height = Math.floor(S.h * k) + 'px';
    ovc.width = Math.floor(S.w * k); ovc.height = Math.floor(S.h * k);
    renderPreview();
  }
  function renderPreview() {
    if (!ctx) return;
    const W = ovc.width, H = ovc.height;
    ctx.clearRect(0, 0, W, H);
    S.overlays.forEach((o) => {
      const isSel = S.sel && S.sel.type === 'ov' && S.sel.id === o.id;
      if (!active(o, S.t) && !isSel) { o._bb = null; return; }
      ctx.save();
      if (!active(o, S.t)) ctx.globalAlpha = 0.35;
      o._bb = drawOverlay(ctx, o, W, H);
      ctx.restore();
      if (isSel && o._bb) { ctx.save(); ctx.setLineDash([6, 4]); ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5; ctx.strokeRect(o._bb.x, o._bb.y, o._bb.w, o._bb.h); ctx.restore(); }
    });
    // fades
    if (S.clips.length) {
      const { i, off } = locate(S.t); const c = S.clips[i]; const d = dur(c);
      let a = 1;
      if (c.fadeIn > 0) a = Math.min(a, off / c.fadeIn);
      if (c.fadeOut > 0) a = Math.min(a, (d - off) / c.fadeOut);
      pv.style.opacity = String(clamp(a, 0, 1));
    }
  }
  const waitEv = (el, ev) => new Promise((res) => { const f = () => { el.removeEventListener(ev, f); res(); }; el.addEventListener(ev, f); });
  function applyClipAudio(c) { pv.volume = c.mute ? 0 : clamp(c.vol, 0, 1); pv.muted = !!c.mute || !c.hasAudio; pv.playbackRate = c.speed; }
  function syncMusic() {
    if (!S.music || !pa.src) return;
    pa.volume = clamp(S.music.vol, 0, 1);
    if (S.playing) {
      const d = pa.duration || S.music.dur || 1;
      const want = S.t % d;
      if (Math.abs(pa.currentTime - want) > 0.3) pa.currentTime = want;
      if (pa.paused) pa.play().catch(() => {});
    } else pa.pause();
  }
  async function seek(t) {
    recalc();
    t = clamp(t, 0, total);
    S.t = t;
    if (!S.clips.length) { updateTime(); renderPreview(); return; }
    const tok = ++seekTok;
    const { i, off } = locate(t);
    curIdx = i;
    const c = S.clips[i];
    if (pv.dataset.path !== c.path) {
      switching = true;
      pv.dataset.path = c.path; pv.src = furl(c.path);
      await waitEv(pv, 'loadedmetadata');
      if (tok !== seekTok) return;
    }
    applyClipAudio(c);
    pv.currentTime = c.in + off * c.speed;
    if (S.playing) { try { await pv.play(); } catch { /* ignore */ } }
    switching = false;
    syncMusic(); updateTime(); updatePlayhead(); renderPreview();
  }
  function tick() {
    if (!S.playing) return;
    if (!switching && S.clips.length) {
      const c = S.clips[curIdx];
      const ct = pv.currentTime;
      if (ct >= c.out - 0.03 || pv.ended) {
        if (curIdx < S.clips.length - 1) { switching = true; seek(starts[curIdx + 1] + 0.0001); }
        else { pause(); S.t = total; updateTime(); updatePlayhead(); renderPreview(); return; }
      } else {
        S.t = starts[curIdx] + (ct - c.in) / c.speed;
        updateTime(); updatePlayhead(); renderPreview();
      }
    }
    raf = requestAnimationFrame(tick);
  }
  function play() {
    if (!S.clips.length) return;
    recalc();
    if (S.t >= total - 0.05) S.t = 0;
    S.playing = true; $('#tPlay').textContent = '❚❚ Pause';
    seek(S.t).then(() => { cancelAnimationFrame(raf); raf = requestAnimationFrame(tick); });
  }
  function pause() {
    S.playing = false; $('#tPlay').textContent = '▶ Play';
    cancelAnimationFrame(raf); pv.pause(); pa.pause();
  }
  const toggle = () => (S.playing ? pause() : play());

  function updateTime() { $('#tTime').textContent = `${fmtTime(S.t)} / ${fmtTime(total)}`; }
  function updatePlayhead() {
    const ph = $('#ph'); if (!ph) return;
    ph.style.left = Math.round(S.t * S.zoom) + 'px';
    const tl = $('#tl'), x = S.t * S.zoom;
    if (S.playing && (x < tl.scrollLeft || x > tl.scrollLeft + tl.clientWidth - 40)) tl.scrollLeft = Math.max(0, x - 60);
  }

  // ---------- timeline ----------
  function buildTimeline() {
    recalc();
    const inn = $('#tlIn');
    const Z = S.zoom;
    const width = Math.max(total * Z + 240, $('#tl').clientWidth);
    inn.style.width = width + 'px';
    let html = `<div class="ruler" id="ruler">`;
    const step = Z >= 120 ? 1 : Z >= 50 ? 2 : Z >= 25 ? 5 : 10;
    for (let s = 0; s * Z < width; s += step) html += `<div class="tick" style="left:${s * Z}px">${fmtTime(s, false)}</div>`;
    html += `</div>`;
    html += `<div class="track"><div class="track-label">VIDEO</div>`;
    S.clips.forEach((c, i) => {
      const sel = S.sel && S.sel.type === 'clip' && S.sel.id === c.id;
      html += `<div class="blk clip${sel ? ' sel' : ''}" data-id="${c.id}" data-k="clip" style="left:${starts[i] * Z}px;width:${Math.max(8, dur(c) * Z)}px" title="${esc(c.name)}"><span class="h l" data-h="l"></span>${esc(c.name)}${c.speed !== 1 ? ' · ' + c.speed + '×' : ''}<span class="h r" data-h="r"></span></div>`;
    });
    html += `</div><div class="track"><div class="track-label">TEXT AND PICTURES</div>`;
    S.overlays.forEach((o) => {
      const sel = S.sel && S.sel.type === 'ov' && S.sel.id === o.id;
      html += `<div class="blk ov${sel ? ' sel' : ''}" data-id="${o.id}" data-k="ov" style="left:${o.start * Z}px;width:${Math.max(10, (o.end - o.start) * Z)}px"><span class="h l" data-h="l"></span>${o.type === 'image' ? '🖼 Picture' : esc((o.text || '').split('\n')[0])}<span class="h r" data-h="r"></span></div>`;
    });
    html += `</div><div class="track"><div class="track-label">MUSIC</div>`;
    if (S.music) {
      const sel = S.sel && S.sel.type === 'music';
      html += `<div class="blk mus${sel ? ' sel' : ''}" data-k="music" style="left:0;width:${Math.max(40, total * Z)}px">♪ ${esc(S.music.name)}</div>`;
    }
    html += `</div><div class="ph" id="ph"></div>`;
    inn.innerHTML = html;
    updatePlayhead();
    wireTimeline();
  }

  function wireTimeline() {
    const inn = $('#tlIn');
    const seekAt = (e) => { const r = inn.getBoundingClientRect(); return clamp((e.clientX - r.left) / S.zoom, 0, total); };
    $('#ruler').onmousedown = (e) => {
      pause();
      seek(seekAt(e));
      const mv = (ev) => seek(seekAt(ev));
      const up = () => { removeEventListener('mousemove', mv); removeEventListener('mouseup', up); };
      addEventListener('mousemove', mv); addEventListener('mouseup', up);
    };
    inn.onmousedown = (e) => {
      if (e.target === inn || e.target.classList.contains('track')) { S.sel = null; buildTimeline(); renderInspector(); renderPreview(); }
    };
    $$('.blk', inn).forEach((el) => {
      el.onmousedown = (e) => {
        e.stopPropagation();
        const k = el.dataset.k, id = el.dataset.id;
        S.sel = k === 'music' ? { type: 'music' } : { type: k, id };
        const item = find(S.sel);
        const h = e.target.dataset && e.target.dataset.h;
        const x0 = e.clientX;
        let pushed = false, moved = false;
        const orig = item ? JSON.parse(JSON.stringify(item)) : null;
        const mv = (ev) => {
          if (!item || k === 'music') return;
          const dx = (ev.clientX - x0) / S.zoom;
          if (Math.abs(ev.clientX - x0) < 3 && !moved) return;
          if (!pushed) { undoStack.push(snap().replace(/"(in|out|start|end)":[-\d.e]+/g, (m) => m)); redoStack.length = 0; pushed = true; }
          moved = true;
          if (k === 'clip') {
            if (h === 'l') item.in = clamp(orig.in + dx * orig.speed, 0, orig.out - 0.1);
            else if (h === 'r') item.out = clamp(orig.out + dx * orig.speed, orig.in + 0.1, orig.srcDur);
          } else {
            const len = orig.end - orig.start;
            if (h === 'l') item.start = clamp(orig.start + dx, 0, orig.end - 0.2);
            else if (h === 'r') item.end = clamp(orig.end + dx, orig.start + 0.2, Math.max(total, orig.end + dx));
            else { item.start = Math.max(0, orig.start + dx); item.end = item.start + len; }
          }
          recalc(); buildTimeline(); renderInspector(); updateTime();
        };
        const up = () => {
          removeEventListener('mousemove', mv); removeEventListener('mouseup', up);
          if (moved) { recalc(); seek(S.t); }
        };
        addEventListener('mousemove', mv); addEventListener('mouseup', up);
        buildTimelineSel(); renderInspector(); renderPreview();
        if (k === 'clip' && !h) { const r = inn.getBoundingClientRect(); const t = (e.clientX - r.left) / S.zoom; pause(); seek(t); }
      };
    });
  }
  function buildTimelineSel() {
    $$('#tlIn .blk').forEach((el) => {
      const s = S.sel && ((S.sel.type === 'music' && el.dataset.k === 'music') || (S.sel.id && el.dataset.id === S.sel.id));
      el.classList.toggle('sel', !!s);
    });
  }

  // ---------- inspector ----------
  function f(label, inner, cls = '') { return `<label class="f ${cls}">${label}${inner}</label>`; }
  function renderInspector() {
    const box = $('#insp');
    const it = find(S.sel);
    if (!it) {
      box.innerHTML = `<h3>Your video</h3><p class="note">Click a clip, text or the music on the timeline to change it.</p>
        <p class="note">Space plays and pauses. S splits at the playhead. Delete removes. Drag the edges of a clip to trim it. Drag text in the preview to move it.</p>
        <p class="note">Video size: ${S.w} × ${S.h}<br>Length: ${fmtTime(total)}</p>
        ${f('Colour behind video (if shapes differ)', `<input type="color" id="iBg" value="${S.bg || '#000000'}">`)}`;
      $('#iBg').oninput = (e) => { S.bg = e.target.value; };
      return;
    }
    if (S.sel.type === 'clip') {
      box.innerHTML = `<h3>Clip</h3><p class="note" style="word-break:break-all">${esc(it.name)}</p>
        <div class="two">${f('Start (seconds)', `<input type="number" id="iIn" step="0.1" min="0" value="${it.in.toFixed(2)}">`)}${f('End (seconds)', `<input type="number" id="iOut" step="0.1" value="${it.out.toFixed(2)}">`)}</div>
        ${f('Speed', `<select id="iSpeed">${[0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4].map((s) => `<option value="${s}"${s === it.speed ? ' selected' : ''}>${s}×</option>`).join('')}</select>`)}
        ${it.hasAudio ? f('Volume', `<input type="range" id="iVol" min="0" max="100" value="${Math.round(it.vol * 100)}">`) + `<label class="f inl"><input type="checkbox" id="iMute"${it.mute ? ' checked' : ''}> Mute this clip</label>` : '<p class="note">This clip has no sound.</p>'}
        <div class="two">${f('Fade in (s)', `<input type="number" id="iFi" step="0.1" min="0" max="5" value="${it.fadeIn}">`)}${f('Fade out (s)', `<input type="number" id="iFo" step="0.1" min="0" max="5" value="${it.fadeOut}">`)}</div>`;
      const set = (fn) => (e) => { push(); fn(e); recalc(); buildTimeline(); updateTime(); seek(S.t); };
      $('#iIn').onchange = set((e) => { it.in = clamp(+e.target.value || 0, 0, it.out - 0.1); });
      $('#iOut').onchange = set((e) => { it.out = clamp(+e.target.value || it.out, it.in + 0.1, it.srcDur); });
      $('#iSpeed').onchange = set((e) => { it.speed = +e.target.value; });
      if (it.hasAudio) {
        $('#iVol').onchange = set((e) => { it.vol = e.target.value / 100; });
        $('#iMute').onchange = set((e) => { it.mute = e.target.checked; });
      }
      $('#iFi').onchange = set((e) => { it.fadeIn = clamp(+e.target.value || 0, 0, 5); });
      $('#iFo').onchange = set((e) => { it.fadeOut = clamp(+e.target.value || 0, 0, 5); });
    } else if (S.sel.type === 'ov') {
      const t = it.type === 'text';
      box.innerHTML = `<h3>${t ? 'Text' : 'Picture'}</h3>
        ${t ? f('Words', `<textarea id="oText">${esc(it.text)}</textarea>`) +
          `<div class="two">${f('Size', `<input type="range" id="oSize" min="2" max="20" value="${Math.round(it.size * 100)}">`)}${f('Colour', `<input type="color" id="oColor" value="${it.color}">`)}</div>
           <label class="f inl"><input type="checkbox" id="oBold"${it.bold ? ' checked' : ''}> Bold</label>
           <label class="f inl"><input type="checkbox" id="oBg"${it.bg ? ' checked' : ''}> Dark box behind text</label>`
          : f('Size', `<input type="range" id="oScale" min="3" max="100" value="${Math.round(it.scale * 100)}">`)}
        <div class="two">${f('Shows from (s)', `<input type="number" id="oStart" step="0.1" min="0" value="${it.start.toFixed(1)}">`)}${f('Until (s)', `<input type="number" id="oEnd" step="0.1" value="${it.end.toFixed(1)}">`)}</div>
        <div class="btnrow"><button class="btn sm" data-pos="top">Top</button><button class="btn sm" data-pos="mid">Middle</button><button class="btn sm" data-pos="bot">Bottom</button></div>
        <p class="note" style="margin-top:8px">Drag it in the preview to place it anywhere.</p>`;
      const live = (fn) => (e) => { fn(e); renderPreview(); buildTimeline(); };
      const commit = (fn) => (e) => { push(); fn(e); renderPreview(); buildTimeline(); };
      if (t) {
        $('#oText').oninput = live((e) => { it.text = e.target.value; });
        $('#oText').onchange = () => push();
        $('#oSize').oninput = live((e) => { it.size = e.target.value / 100; });
        $('#oColor').oninput = live((e) => { it.color = e.target.value; });
        $('#oBold').onchange = commit((e) => { it.bold = e.target.checked; });
        $('#oBg').onchange = commit((e) => { it.bg = e.target.checked; });
      } else $('#oScale').oninput = live((e) => { it.scale = e.target.value / 100; });
      $('#oStart').onchange = commit((e) => { it.start = clamp(+e.target.value || 0, 0, it.end - 0.2); });
      $('#oEnd').onchange = commit((e) => { it.end = Math.max(it.start + 0.2, +e.target.value || it.end); });
      $$('[data-pos]', box).forEach((b) => b.onclick = () => { push(); it.y = { top: 0.12, mid: 0.5, bot: 0.88 }[b.dataset.pos]; it.x = 0.5; renderPreview(); });
    } else {
      box.innerHTML = `<h3>Music</h3><p class="note" style="word-break:break-all">${esc(it.name)}</p>
        ${f('Volume', `<input type="range" id="mVol" min="0" max="100" value="${Math.round(it.vol * 100)}">`)}
        <p class="note">Music repeats if it is shorter than your video, and fades out over the last 2 seconds.</p>`;
      $('#mVol').onchange = (e) => { push(); it.vol = e.target.value / 100; syncMusic(); };
    }
  }

  // ---------- preview dragging ----------
  function wirePreviewDrag() {
    ovc.onmousedown = (e) => {
      const r = ovc.getBoundingClientRect();
      const px = (e.clientX - r.left) * (ovc.width / r.width), py = (e.clientY - r.top) * (ovc.height / r.height);
      const hit = [...S.overlays].reverse().find((o) => o._bb && active(o, S.t) && px >= o._bb.x && px <= o._bb.x + o._bb.w && py >= o._bb.y && py <= o._bb.y + o._bb.h);
      if (!hit) { toggleOnClick(); return; }
      S.sel = { type: 'ov', id: hit.id }; buildTimeline(); renderInspector(); renderPreview();
      let pushed = false;
      const ox = hit.x, oy = hit.y, sx = e.clientX, sy = e.clientY;
      const mv = (ev) => {
        if (!pushed) { push(); pushed = true; }
        hit.x = clamp(ox + (ev.clientX - sx) / r.width, 0, 1);
        hit.y = clamp(oy + (ev.clientY - sy) / r.height, 0, 1);
        renderPreview();
      };
      const up = () => { removeEventListener('mousemove', mv); removeEventListener('mouseup', up); };
      addEventListener('mousemove', mv); addEventListener('mouseup', up);
    };
  }
  const toggleOnClick = () => toggle();

  // ---------- project files ----------
  function projectData() { return { v: 1, title: S.title, w: S.w, h: S.h, bg: S.bg, clips: S.clips, overlays: S.overlays.map((o) => { const { _bb, ...rest } = o; return rest; }), music: S.music }; }
  async function saveProject() {
    if (!S.clips.length) { toast('Nothing to save yet.'); return; }
    const f = await reel.saveProject({ data: projectData(), file: S.file });
    if (f) { S.file = f; toast('Project saved.'); }
  }
  async function openProject(file) {
    const r = await reel.openProject(file);
    if (!r) return;
    const d = r.data;
    undoStack.length = 0; redoStack.length = 0;
    S.clips = d.clips || []; S.overlays = d.overlays || []; S.music = d.music || null;
    S.w = d.w || 1920; S.h = d.h || 1080; S.bg = d.bg; S.title = d.title || 'My video'; S.file = r.file; S.sel = null;
    if (S.music) pa.src = furl(S.music.path);
    await Promise.all(S.overlays.filter((o) => o.type === 'image').map((o) => ensureImage(o.path)));
    pv.removeAttribute('data-path');
    App.show('edit'); refresh(true); seek(0);
  }

  // ---------- export ----------
  function exportDialog() {
    if (!S.clips.length) { toast('Add a video first.'); return; }
    pause();
    const close = modal(`<h3>Export video</h3>
      <div class="f">Save as<select id="xFmt"><option value="mp4">MP4 video (plays everywhere)</option><option value="webm">WebM video</option><option value="gif">Animated GIF (no sound)</option><option value="mp3">Sound only (MP3)</option></select></div>
      <div class="f">Size<select id="xRes"><option value="src">Same as your video (${S.h}p)</option><option value="1080">1080p</option><option value="720">720p</option><option value="480">480p</option></select></div>
      <div class="f">Quality<select id="xQ"><option value="high">High</option><option value="medium" selected>Medium</option><option value="small">Smaller file</option></select></div>
      <div class="f">Frame rate<select id="xFps"><option value="30">30 fps</option><option value="60">60 fps</option><option value="24">24 fps</option></select></div>
      <div class="f">File name<input type="text" id="xName" value="${esc(S.title)}"></div>
      <div class="btnrow"><button class="btn" id="xCancel">Cancel</button><button class="btn primary" id="xGo">Export</button></div>`, (c) => {
      $('#xCancel', c).onclick = () => close();
      $('#xGo', c).onclick = async () => {
        const opts = { format: $('#xFmt', c).value, res: $('#xRes', c).value, quality: $('#xQ', c).value, fps: +$('#xFps', c).value, title: $('#xName', c).value || 'My video' };
        close();
        S.title = opts.title;
        await runExport(opts);
      };
    });
  }
  async function renderOverlays(W, H) {
    const out = [];
    for (const o of S.overlays) {
      if (o.type === 'image') await ensureImage(o.path);
      const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
      const g = cv.getContext('2d');
      drawOverlay(g, o, W, H);
      const blob = await new Promise((res) => cv.toBlob(res, 'image/png'));
      out.push({ png: await blob.arrayBuffer(), start: o.start, end: Math.min(o.end, total) });
    }
    return out;
  }
  function payload(opts, overlays) {
    const targetH = opts.res === 'src' ? S.h : +opts.res;
    const H = Math.max(2, Math.round(targetH / 2) * 2);
    const W = Math.max(2, Math.round((H * S.w / S.h) / 2) * 2);
    return { width: W, height: H, fps: opts.fps, format: opts.format, quality: opts.quality, title: opts.title, background: S.bg || '#000000', music: S.music ? { path: S.music.path, vol: S.music.vol } : null, overlays,
      clips: S.clips.map((c) => ({ path: c.path, in: c.in, out: c.out, speed: c.speed, vol: c.vol, mute: c.mute, fadeIn: c.fadeIn, fadeOut: c.fadeOut, hasAudio: c.hasAudio })) };
  }
  async function runExport(opts) {
    const targetH = opts.res === 'src' ? S.h : +opts.res;
    const H = Math.max(2, Math.round(targetH / 2) * 2), W = Math.max(2, Math.round((H * S.w / S.h) / 2) * 2);
    const overlays = await renderOverlays(W, H);
    const close = modal(`<h3>Exporting…</h3><div class="prog"><i id="xBar"></i></div><p class="note" id="xTxt">Starting</p><div class="btnrow"><button class="btn" id="xStop">Cancel</button></div>`, (c) => {
      $('#xStop', c).onclick = () => reel.exportCancel();
    });
    reel.onProgress((v) => { const b = $('#xBar'); if (b) b.style.width = Math.round(v * 100) + '%'; const t = $('#xTxt'); if (t) t.textContent = Math.round(v * 100) + '% done'; });
    const r = await reel.exportRun(payload(opts, overlays));
    close();
    if (r.ok) {
      modal(`<h3>Export finished</h3><p style="word-break:break-all">${esc(r.path)}</p><div class="btnrow"><button class="btn" id="xShow">Show in folder</button><button class="btn primary" id="xOk">Done</button></div>`, (c) => {
        $('#xShow', c).onclick = () => reel.showInFolder(r.path);
        $('#xOk', c).onclick = () => { $('#modal').hidden = true; App.refreshLibrary(); };
      });
    } else if (!r.canceled) {
      modal(`<h3>Export failed</h3><p class="note" style="white-space:pre-wrap;max-height:200px;overflow:auto">${esc(r.error || 'Unknown error')}</p><div class="btnrow"><button class="btn primary" id="xOk">Close</button></div>`, (c) => { $('#xOk', c).onclick = () => { $('#modal').hidden = true; }; });
    }
  }

  // ---------- plumbing ----------
  function refresh(full) {
    recalc();
    const has = S.clips.length > 0;
    $('#stageEmpty').style.display = has ? 'none' : '';
    stage.style.display = has ? 'block' : 'none';
    if (!has) { pv.removeAttribute('src'); pv.removeAttribute('data-path'); S.t = 0; }
    if (S.t > total) S.t = total;
    buildTimeline(); renderInspector(); updateTime();
    if (has) { layoutStage(); if (full) { pv.removeAttribute('data-path'); seek(S.t); } }
    renderPreview();
  }

  function init() {
    pv = $('#pv'); pa = $('#pa'); stage = $('#stage'); ovc = $('#ovc'); ctx = ovc.getContext('2d');
    new ResizeObserver(layoutStage).observe($('#stageWrap'));
    $('#eAddVideo').onclick = addVideos; $('#eAddVideo2').onclick = addVideos;
    $('#eAddMusic').onclick = addMusic; $('#eAddText').onclick = addText; $('#eAddImage').onclick = addImage;
    $('#eSplit').onclick = split; $('#eDup').onclick = dup; $('#eDel').onclick = del;
    $('#eLeft').onclick = () => move(-1); $('#eRight').onclick = () => move(1);
    $('#eUndo').onclick = undo; $('#eRedo').onclick = redo;
    $('#eSave').onclick = saveProject; $('#eExport').onclick = exportDialog;
    $('#tPlay').onclick = toggle;
    $('#tZoom').oninput = (e) => { S.zoom = +e.target.value; buildTimeline(); };
    wirePreviewDrag();
    pa.loop = true;
    addEventListener('keydown', (e) => {
      if (!$('#view-edit').classList.contains('on') || !$('#modal').hidden) return;
      const tag = (e.target.tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
      const k = e.key;
      if (k === ' ') { e.preventDefault(); toggle(); }
      else if (k === 's' || k === 'S') { if (!e.ctrlKey) split(); }
      else if (k === 'Delete' || k === 'Backspace') del();
      else if (e.ctrlKey && (k === 'z' || k === 'Z')) { e.preventDefault(); undo(); }
      else if (e.ctrlKey && (k === 'y' || k === 'Y')) { e.preventDefault(); redo(); }
      else if (e.ctrlKey && (k === 'S')) { e.preventDefault(); saveProject(); }
      else if (k === 'ArrowLeft') { pause(); seek(S.t - (e.shiftKey ? 1 : 0.1)); }
      else if (k === 'ArrowRight') { pause(); seek(S.t + (e.shiftKey ? 1 : 0.1)); }
      else if (k === 'Home') { pause(); seek(0); } else if (k === 'End') { pause(); seek(total); }
    });
    refresh(false);
  }

  return { init, addInfos, openProject, S, seek, play, pause, split, undo, drawOverlay, payload, renderOverlays, total: () => total };
})();
