'use strict';
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const App = (() => {
  let S = {}, state = 'idle', awakeUntil = 0, pendingConfirm = null, worker = null, sttReady = false, micError = '', modelPct = null, modelErr = '', sttErr = '';
  let sttId = 1, speakQueue = Promise.resolve(), speaking = false, busy = false;
  const logLines = [];
  const orb = $('#orb');

  // ---------- display ----------
  function setState(s) {
    state = s;
    orb.className = 'orb ' + s;
    refreshStatus();
  }
  function refreshStatus() {
    const name = S.assistantName || 'Jarvis';
    const awake = Date.now() < awakeUntil;
    let t = '', h = '';
    if (!S.brain) t = 'Starting…';
    else if (state === 'thinking') t = 'Thinking…';
    else if (state === 'speaking') t = 'Speaking…';
    else if (!ready()) { t = 'Almost ready'; h = 'Finish the steps above, or type below.'; }
    else if (awake || state === 'listening') { t = 'Listening…'; h = 'Go ahead, I am listening.'; }
    else if (S.wakeEnabled) { t = `Say "${S.wakeWord}" to wake me`; h = 'Or press the circle, or Ctrl+Alt+J.'; }
    else { t = 'Press the circle to talk'; h = 'Or press Ctrl+Alt+J.'; }
    if (micError && ready() === false) h = micError;
    $('#status').textContent = t; $('#hint').textContent = h;
    $('#title').textContent = 'Worx Voice';
    document.title = name + ' – Worx Voice';
    orb.setAttribute('aria-label', `Talk to ${name}. Press to start or stop listening.`);
    const u = S.usage;
    $('#usage').textContent = S.brain === 'claude' && u ? `Today: ${u.total.toLocaleString('en-GB')} of ${S.dailyTokenCap.toLocaleString('en-GB')} tokens` : '';
  }
  function ready() { return sttReady && Mic.isRunning(); }
  function addMsg(who, text) {
    logLines.push({ who, text });
    const d = document.createElement('div'); d.className = 'msg ' + who; d.textContent = text;
    $('#log').appendChild(d);
    const m = $('#log'); m.scrollTop = m.scrollHeight;
  }

  // ---------- speech out ----------
  function pickVoice() {
    const v = speechSynthesis.getVoices();
    return v.find((x) => x.name === S.voiceName) || v.find((x) => /en-GB/i.test(x.lang) && /natural|online/i.test(x.name)) || v.find((x) => /en-GB/i.test(x.lang)) || v.find((x) => /^en/i.test(x.lang)) || null;
  }
  function speakOne(text) {
    return new Promise((resolve) => {
      let done = false; const fin = () => { if (!done) { done = true; resolve(); } };
      try {
        const u = new SpeechSynthesisUtterance(text);
        const v = pickVoice(); if (v) { u.voice = v; u.lang = v.lang; } else u.lang = 'en-GB';
        u.rate = S.rate || 1;
        u.onend = fin; u.onerror = fin;
        speechSynthesis.speak(u);
      } catch { fin(); }
      setTimeout(fin, 2500 + text.length * 120 / (S.rate || 1));
    });
  }
  function speak(text) {
    const parts = String(text).replace(/\s+/g, ' ').match(/[^.!?]+[.!?]*\s*/g) || [text];
    speakQueue = speakQueue.then(async () => {
      speaking = true; Mic.gate(true); setState('speaking');
      for (const p of parts) { if (!speaking) break; if (p.trim()) await speakOne(p.trim()); }
      speaking = false;
      await new Promise((r) => setTimeout(r, 450));
      Mic.gate(false);
      setState(Date.now() < awakeUntil ? 'listening' : 'idle');
    });
    return speakQueue;
  }
  function stopTalking() { speaking = false; try { speechSynthesis.cancel(); } catch { /* ignore */ } voice.cancel(); }

  // ---------- conversation ----------
  function followUp() { awakeUntil = Date.now() + (S.followUpSeconds || 10) * 1000; }
  async function submit(text) {
    if (busy) return;
    busy = true;
    addMsg('you', text);
    setState('thinking');
    let reply;
    try { reply = await voice.ask(text); } catch (e) { reply = 'Something went wrong talking to the assistant.'; }
    busy = false;
    S.usage = (await voice.getSettings()).usage;
    addMsg('bot', reply);
    followUp();
    await speak(reply);
  }
  async function route(raw, forced) {
    let text = Wake.cleanTranscript(raw);
    if (!text) return;
    if (pendingConfirm) {
      const yn = Wake.yesNo(text);
      if (yn === null) { if (forced || Date.now() < awakeUntil) speak('Please say yes or no.'); return; }
      answer(yn); return;
    }
    if (busy) return;
    const awake = forced || Date.now() < awakeUntil || state === 'listening';
    const w = Wake.findWake(text, S.wakeWord);
    if (!awake) {
      if (!S.wakeEnabled || !w.found) return;
      if (!w.rest) { followUp(); setState('listening'); speak('Yes?'); return; }
      text = w.rest;
    } else if (w.found && w.rest) text = w.rest;
    else if (w.found && !w.rest) { followUp(); speak('Yes?'); return; }
    submit(text);
  }
  function answer(yes) {
    if (!pendingConfirm) return;
    voice.answerConfirm(pendingConfirm.id, yes);
    pendingConfirm = null; $('#confirmBox').hidden = true;
    addMsg('sys', yes ? 'You said yes.' : 'You said no.');
  }
  voice.onConfirm(({ id, question }) => {
    pendingConfirm = { id }; $('#confQ').textContent = question; $('#confirmBox').hidden = false;
    $('#confYes').focus();
    awakeUntil = Date.now() + 30000;
    speak(question);
  });
  voice.onConfirmExpire((id) => { if (pendingConfirm && pendingConfirm.id === id) { pendingConfirm = null; $('#confirmBox').hidden = true; } });
  voice.onSay((t) => { addMsg('bot', t); speak(t); });

  // ---------- speech in ----------
  function startWorker() {
    if (worker) return;
    worker = new Worker('stt-worker.js', { type: 'module' });
    worker.onmessage = (e) => {
      const m = e.data;
      if (m.type === 'ready') { sttReady = true; sttErr = ''; startMic(); renderSetup(); refreshStatus(); }
      else if (m.type === 'text') { onHeard(m.text); }
      else if (m.type === 'error') { console.error('stt', m.error); if (!sttReady) { sttErr = 'The speech engine would not start (' + m.error.slice(0, 120) + ').'; renderSetup(); } }
    };
    worker.onerror = (e) => { console.error('stt worker', e.message, e.filename, e.lineno); if (!sttReady) { sttErr = 'The speech engine would not start (' + String(e.message || 'script error').slice(0, 120) + ').'; renderSetup(); } };
    worker.onmessageerror = () => {};
    worker.postMessage({ type: 'load', model: S.sttModel });
  }
  function onHeard(text) { route(text, false); }
  Mic.onUtterance((audio) => { if (worker && sttReady) worker.postMessage({ type: 'transcribe', id: sttId++, audio }, [audio.buffer]); });
  Mic.onLevel((l) => { orb.style.setProperty('--lvl', (1 + Math.min(l * 9, 0.35)).toFixed(2)); });
  async function startMic() {
    try { await Mic.start(S.micId); micError = ''; } catch (e) { micError = 'I cannot use the microphone. In Windows, check Settings, Privacy, Microphone.'; }
    renderSetup(); refreshStatus();
  }

  // ---------- orb / hotkey ----------
  function toggleListen() {
    if (state === 'speaking' || state === 'thinking') { stopTalking(); return; }
    if (Date.now() < awakeUntil) { awakeUntil = 0; setState('idle'); return; }
    awakeUntil = Date.now() + 10000; setState('listening');
  }
  orb.onclick = toggleListen;
  voice.onHotkey(toggleListen);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { if (!$('#panel').hidden) closePanel(); else stopTalking(); } });
  $('#btnStop').onclick = stopTalking;
  $('#btnNew').onclick = () => { voice.reset(); $('#log').innerHTML = ''; logLines.length = 0; addMsg('sys', 'Started a new conversation.'); };
  $('#confYes').onclick = () => answer(true);
  $('#confNo').onclick = () => answer(false);
  $('#typed').onsubmit = (e) => {
    e.preventDefault();
    const t = $('#typeBox').value.trim(); if (!t) return;
    $('#typeBox').value = '';
    if (pendingConfirm) { const yn = Wake.yesNo(t); if (yn !== null) { answer(yn); return; } }
    submit(t);
  };

  // ---------- setup checklist ----------
  function renderSetup() {
    const ul = $('#setupList'); ul.innerHTML = '';
    const items = [];
    if (S.brain === 'claude') items.push({ ok: S.hasKey, label: 'Claude API key', fix: 'Add key', act: () => openSettings('key') });
    else items.push({ ok: true, label: 'Using a local model (Ollama)', fix: 'Settings', act: () => openSettings() });
    if (modelPct !== null && !S.modelReady) items.push({ ok: false, label: `Downloading the speech model… ${modelPct}%`, bar: modelPct });
    else items.push({ ok: S.modelReady, label: S.modelReady ? 'Speech model downloaded' : (modelErr || 'Speech model (about 40 MB, downloaded once)'), fix: modelErr ? 'Try again' : 'Download', act: () => { modelErr = ''; modelPct = 0; voice.downloadModel(); renderSetup(); } });
    if (S.modelReady) items.push({ ok: ready(), label: ready() ? 'Microphone ready' : (sttErr || micError || 'Starting the speech engine…'), fix: sttErr ? 'Download again' : micError ? 'Try again' : '', act: sttErr ? () => { sttErr = ''; modelPct = 0; S.modelReady = false; if (worker) { worker.terminate(); worker = null; } voice.resetModel(); renderSetup(); } : startMic });
    const all = items.every((i) => i.ok);
    $('#setup').hidden = all;
    items.forEach((i) => {
      const li = document.createElement('li');
      li.innerHTML = `<span class="${i.ok ? 'ok' : ''}">${i.ok ? '✔ ' : '○ '}${esc(i.label)}</span>`;
      if (i.bar !== undefined) li.innerHTML += `<div class="bar" role="progressbar" aria-valuenow="${i.bar}" aria-valuemin="0" aria-valuemax="100"><i style="width:${i.bar}%"></i></div>`;
      if (!i.ok && i.fix) { const b = document.createElement('button'); b.className = 'btn sm primary'; b.textContent = i.fix; b.onclick = i.act; li.appendChild(b); }
      ul.appendChild(li);
    });
  }
  voice.onModelProgress(async (p) => {
    if (p.phase === 'error') { modelPct = null; modelErr = 'Download problem: ' + p.error; }
    else if (p.phase === 'done') { modelPct = null; modelErr = ''; S = await voice.getSettings(); startWorker(); }
    else modelPct = p.pct || 0;
    renderSetup();
  });

  // ---------- settings / notes panels ----------
  function openPanel(title, html) { $('#panelH').textContent = title; $('#panelBody').innerHTML = html; $('#panel').hidden = false; $('#panelClose').focus(); }
  function closePanel() { $('#panel').hidden = true; refreshStatus(); }
  $('#panelClose').onclick = closePanel;
  const setting = async (patch) => { S = await voice.setSettings(patch); refreshStatus(); renderSetup(); };

  async function openSettings(focus) {
    S = await voice.getSettings();
    const mics = await Mic.devices();
    const voices = speechSynthesis.getVoices().filter((v) => /^en/i.test(v.lang));
    const opt = (v, cur, label) => `<option value="${esc(v)}" ${v === cur ? 'selected' : ''}>${esc(label || v)}</option>`;
    openPanel('Settings', `
      <div class="field"><label for="sBrain">Brain</label><select id="sBrain">${opt('claude', S.brain, 'Claude (needs an API key)')}${opt('ollama', S.brain, 'Local model with Ollama (free, runs on your PC)')}</select></div>
      <div id="claudeBox" ${S.brain === 'claude' ? '' : 'hidden'}>
        <div class="field"><label for="sKey">Claude API key ${S.hasKey ? '(saved)' : ''}</label><div class="row"><input id="sKey" type="password" placeholder="${S.hasKey ? 'Paste a new key to replace it' : 'sk-ant-…'}" autocomplete="off"><button class="btn primary" id="sKeySave">Save key</button></div>
          <span class="note">The key is stored encrypted on this PC and only ever sent to Anthropic. To avoid surprise bills, use prepaid credit in the Anthropic console and keep the daily limit below low.</span></div>
        <div class="field"><label for="sModel">Claude model</label><input id="sModel" value="${esc(S.claudeModel)}"><span class="note">Smaller models cost less. If you see an error about the model, change this name.</span></div>
        <div class="field"><label for="sCap">Daily limit (tokens)</label><input id="sCap" type="number" min="1000" step="10000" value="${S.dailyTokenCap}"><span class="note">When the limit is reached the assistant stops using Claude until tomorrow. Used today: ${S.usage.total.toLocaleString('en-GB')}.</span></div>
      </div>
      <div id="ollamaBox" ${S.brain === 'ollama' ? '' : 'hidden'}>
        <div class="field"><label for="sOUrl">Ollama address</label><input id="sOUrl" value="${esc(S.ollamaUrl)}"></div>
        <div class="field"><label for="sOModel">Ollama model</label><input id="sOModel" value="${esc(S.ollamaModel)}"><span class="note">Pick a model that supports tools, such as qwen2.5 or llama3.1.</span></div>
      </div>
      <div class="field"><label for="sName">Assistant name</label><input id="sName" value="${esc(S.assistantName)}"></div>
      <div class="field"><label for="sUser">Your name (optional)</label><input id="sUser" value="${esc(S.userName)}"></div>
      <div class="chk"><input type="checkbox" id="sWakeOn" ${S.wakeEnabled ? 'checked' : ''}><label for="sWakeOn">Wake me by saying the wake word</label></div>
      <div class="field"><label for="sWake">Wake word</label><input id="sWake" value="${esc(S.wakeWord)}"><span class="note">Try a word with two or three syllables. Spoken at the start of a sentence.</span></div>
      <div class="field"><label for="sFollow">Keep listening after a reply (seconds)</label><input id="sFollow" type="number" min="0" max="60" value="${S.followUpSeconds}"></div>
      <div class="field"><label for="sVoice">Voice</label><select id="sVoice">${opt('', S.voiceName, 'Automatic')}${voices.map((v) => opt(v.name, S.voiceName, v.name)).join('')}</select></div>
      <div class="field"><label for="sRate">Speaking speed</label><input id="sRate" type="range" min="0.7" max="1.4" step="0.05" value="${S.rate}"></div>
      <div class="field"><label for="sMic">Microphone</label><select id="sMic">${opt('', S.micId, 'Default')}${mics.map((m) => opt(m.deviceId, S.micId, m.label || 'Microphone')).join('')}</select></div>
      <div class="field"><label for="sStt">Speech recognition</label><select id="sStt">${opt('whisper-tiny.en', S.sttModel, 'Fast (tiny, English, about 40 MB)')}${opt('whisper-base.en', S.sttModel, 'More accurate (base, English, about 80 MB)')}</select></div>
      <div class="field"><label>Folders the assistant may search and read</label><div id="folderList"></div><button class="btn sm" id="addFolder">Add a folder…</button><span class="note">It can only touch files inside these folders. It asks before creating anything.</span></div>
      <div class="chk"><input type="checkbox" id="sTray" ${S.closeToTray ? 'checked' : ''}><label for="sTray">Keep running in the tray when I close the window</label></div>
      <div class="chk"><input type="checkbox" id="sStart" ${S.startWithWindows ? 'checked' : ''}><label for="sStart">Start with Windows</label></div>
      <div class="row"><button class="btn sm" id="openData">Open my data folder</button><span class="muted small" id="ver"></span></div>`);
    const bind = (id, key, conv = (v) => v, ev = 'change') => { $('#' + id).addEventListener(ev, (e) => setting({ [key]: conv(e.target.type === 'checkbox' ? e.target.checked : e.target.value) })); };
    $('#sBrain').onchange = (e) => { $('#claudeBox').hidden = e.target.value !== 'claude'; $('#ollamaBox').hidden = e.target.value !== 'ollama'; setting({ brain: e.target.value }); };
    $('#sKeySave').onclick = async () => { const v = $('#sKey').value.trim(); if (!v) return; await voice.setKey(v); $('#sKey').value = ''; await setting({}); addMsg('sys', 'API key saved.'); $('#sKey').placeholder = 'Saved. Paste a new key to replace it'; };
    bind('sModel', 'claudeModel'); bind('sCap', 'dailyTokenCap', Number); bind('sOUrl', 'ollamaUrl'); bind('sOModel', 'ollamaModel');
    bind('sName', 'assistantName'); bind('sUser', 'userName'); bind('sWakeOn', 'wakeEnabled'); bind('sWake', 'wakeWord');
    bind('sFollow', 'followUpSeconds', Number); bind('sVoice', 'voiceName'); bind('sRate', 'rate', Number); bind('sTray', 'closeToTray'); bind('sStart', 'startWithWindows');
    $('#sMic').onchange = async (e) => { await setting({ micId: e.target.value }); Mic.stop(); startMic(); };
    $('#sStt').onchange = async (e) => { await setting({ sttModel: e.target.value }); sttReady = false; if (worker) { worker.terminate(); worker = null; } if (S.modelReady) startWorker(); renderSetup(); };
    const drawFolders = (list) => { $('#folderList').innerHTML = list.length ? list.map((f, i) => `<div class="listitem"><span>${esc(f)}</span><button class="btn sm" data-i="${i}">Remove</button></div>`).join('') : '<span class="muted small">None yet. The assistant cannot see any of your files.</span>'; $('#folderList').querySelectorAll('button').forEach((b) => { b.onclick = async () => drawFolders(await voice.removeFolder(list[+b.dataset.i])); }); };
    drawFolders(S.folders);
    $('#addFolder').onclick = async () => drawFolders(await voice.addFolder());
    $('#openData').onclick = () => voice.openDataFolder();
    voice.version().then((v) => { $('#ver').textContent = 'Version ' + v; });
    if (focus === 'key') $('#sKey').focus();
  }
  async function openNotes() {
    const d = await voice.getData();
    const list = (arr, f) => arr.length ? arr.map(f).join('') : '<p class="muted">Nothing here yet.</p>';
    openPanel('Notes, to-dos and reminders', `<h3>Notes</h3>${list([...d.notes].reverse(), (n) => `<div class="listitem"><span>${esc(n.text)}</span><span class="muted small">${esc(n.at.slice(0, 10))}</span></div>`)}
      <h3>To-dos</h3>${list(d.todos.filter((t) => !t.done), (t) => `<div class="listitem"><span>${esc(t.text)}</span></div>`)}
      <h3>Reminders</h3>${list(d.reminders, (r) => `<div class="listitem"><span>${esc(r.text)}</span><span class="muted small">${esc(new Date(r.at).toLocaleString('en-GB'))}</span></div>`)}
      <p class="muted small">Just ask: "add a note…", "remind me tomorrow at nine to…".</p>`);
  }
  $('#btnSettings').onclick = () => openSettings();
  $('#btnNotes').onclick = openNotes;

  // ---------- start ----------
  async function init() {
    S = await voice.getSettings();
    renderSetup(); setState('idle');
    speechSynthesis.onvoiceschanged = () => {};
    addMsg('sys', S.brain === 'claude' && !S.hasKey ? 'Welcome. Add your Claude API key to begin, or switch to a local model in Settings.' : 'Ready when you are.');
    if (S.modelReady) startWorker();
    setInterval(() => { if (state === 'listening' && Date.now() >= awakeUntil && !pendingConfirm && !speaking && !busy) setState('idle'); S.usage && refreshStatus(); }, 1000);
  }
  init();
  return { route, submit, get state() { return state; }, get log() { return logLines; }, get ready() { return ready(); }, startWorker, Mic };
})();
window.__voice = { heard: (t) => App.route(t, false), say: (t) => App.submit(t), state: () => App.state, log: () => App.log };
