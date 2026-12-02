const { app, BrowserWindow, ipcMain, dialog, shell, Menu, Tray, nativeImage, session, protocol, globalShortcut, net, safeStorage } = require('electron');
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');
const { Store } = require('./lib/store');
const { Tools } = require('./lib/tools');
const { Brain } = require('./lib/brain');

protocol.registerSchemesAsPrivileged([{ scheme: 'worx', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } }]);

const TEST = process.env.WORX_VOICE_TEST === '1';
let win = null, tray = null, store, tools, brain, quitting = false;
const MODEL_FILES_EXTRA = /^(config|generation_config|preprocessor_config|tokenizer|tokenizer_config|special_tokens_map|added_tokens|normalizer|vocab|merges)\.(json|txt)$/;

const modelDir = (id) => path.join(app.getPath('userData'), 'models', 'Xenova', id);
const onnxNeeded = ['onnx/encoder_model_quantized.onnx', 'onnx/decoder_model_merged_quantized.onnx'];
function modelReady(id) { return onnxNeeded.every((f) => fs.existsSync(path.join(modelDir(id), f))) && fs.existsSync(path.join(modelDir(id), 'config.json')); }

function send(ch, ...a) { if (win && !win.isDestroyed()) win.webContents.send(ch, ...a); }
function say(text) { send('say', text); if (win && !win.isVisible()) { try { win.showInactive(); } catch { /* ignore */ } } }

const pending = new Map(); let confirmSeq = 1;
function confirm(question) {
  return new Promise((resolve) => {
    const id = confirmSeq++; if (process.env.WORX_DEBUG) console.log('CONFIRM ask', id, question, Date.now());
    pending.set(id, resolve);
    if (win && !win.isVisible()) win.show();
    send('confirm:ask', { id, question });
    setTimeout(() => { if (pending.has(id)) { if (process.env.WORX_DEBUG) console.log('CONFIRM expire', Date.now()); pending.delete(id); resolve(false); send('confirm:expire', id); } }, 60000);
  });
}

async function download(url, dest, onBytes) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Download failed (${res.status}) for ${path.basename(dest)}`);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const tmp = dest + '.part';
  const out = fs.createWriteStream(tmp);
  const reader = res.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    onBytes(value.length);
    if (!out.write(value)) await new Promise((r) => out.once('drain', r));
  }
  await new Promise((r, j) => out.end((e) => (e ? j(e) : r())));
  fs.renameSync(tmp, dest);
}

let downloading = false;
async function downloadModel() {
  if (downloading) return;
  downloading = true;
  const id = store.settings.sttModel;
  const base = process.env.WORX_MODEL_HOST || 'https://huggingface.co';
  try {
    send('model:progress', { phase: 'listing', pct: 0 });
    const listRes = await fetch(`${base}/api/models/Xenova/${id}`);
    if (!listRes.ok) throw new Error('Could not reach the model host (' + listRes.status + ').');
    const info = await listRes.json();
    const names = (info.siblings || []).map((s) => s.rfilename);
    const want = names.filter((n) => MODEL_FILES_EXTRA.test(n) || onnxNeeded.includes(n));
    if (!onnxNeeded.every((n) => want.includes(n))) throw new Error('That model does not have the files I need.');
    const sizes = {};
    for (const s of info.siblings) sizes[s.rfilename] = s.size || 0;
    const total = want.reduce((t, n) => t + (sizes[n] || 1000000), 0);
    let got = 0;
    for (const n of want) {
      const dest = path.join(modelDir(id), n);
      if (fs.existsSync(dest)) { got += sizes[n] || 0; continue; }
      await download(`${base}/Xenova/${id}/resolve/main/${n}`, dest, (b) => { got += b; send('model:progress', { phase: 'downloading', pct: Math.min(99, Math.round((got / total) * 100)) }); });
    }
    send('model:progress', { phase: 'done', pct: 100 });
  } catch (e) {
    send('model:progress', { phase: 'error', error: String(e.message || e) });
  } finally { downloading = false; }
}

function registerProtocol() {
  const root = path.join(__dirname, 'renderer');
  protocol.handle('worx', (req) => {
    const u = new URL(req.url);
    let rel = decodeURIComponent(u.pathname);
    let file;
    if (rel.startsWith('/models/')) file = path.join(app.getPath('userData'), 'models', rel.slice(8));
    else file = path.join(root, rel === '/' ? 'index.html' : rel);
    const base = rel.startsWith('/models/') ? path.join(app.getPath('userData'), 'models') : root;
    const norm = path.normalize(file);
    if (!norm.startsWith(base + path.sep) && norm !== base) return new Response('Forbidden', { status: 403 });
    if (!fs.existsSync(norm) || fs.statSync(norm).isDirectory()) return new Response('Not found', { status: 404 });
    return net.fetch(pathToFileURL(norm).toString());
  });
}

function createWindow() {
  win = new BrowserWindow({
    width: 440, height: 680, minWidth: 360, minHeight: 520, show: !TEST ? false : true,
    backgroundColor: '#0b1620', title: 'Worx Voice', icon: path.join(__dirname, 'build', 'icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: false, backgroundThrottling: false }
  });
  Menu.setApplicationMenu(null);
  win.loadURL('worx://app/index.html');
  win.once('ready-to-show', () => { if (!process.argv.includes('--hidden')) win.show(); });
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('worx://')) e.preventDefault(); });
  win.on('close', (e) => { if (!quitting && store.settings.closeToTray && !TEST) { e.preventDefault(); win.hide(); } });
}

function showWindow() { if (!win) return; if (win.isMinimized()) win.restore(); win.show(); win.focus(); }

function createTray() {
  try {
    tray = new Tray(nativeImage.createFromPath(path.join(__dirname, 'build', 'icon.png')).resize({ width: 16, height: 16 }));
    tray.setToolTip('Worx Voice');
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: 'Open Worx Voice', click: showWindow },
      { label: 'Talk now (Ctrl+Alt+J)', click: () => { showWindow(); send('hotkey'); } },
      { type: 'separator' },
      { label: 'Quit', click: () => { quitting = true; app.quit(); } }
    ]));
    tray.on('click', showWindow);
  } catch { /* tray is optional */ }
}

function publicSettings() {
  const s = { ...store.settings };
  s.hasKey = store.hasKey();
  s.usage = store.usageToday();
  s.modelReady = modelReady(store.settings.sttModel);
  return s;
}

function setupIpc() {
  ipcMain.handle('settings:get', () => publicSettings());
  ipcMain.handle('settings:set', (_e, patch) => {
    const allowed = Object.keys(store.settings);
    const clean = {};
    for (const k of Object.keys(patch || {})) if (allowed.includes(k)) clean[k] = patch[k];
    if ('dailyTokenCap' in clean) clean.dailyTokenCap = Math.max(1000, Math.min(5000000, Math.round(+clean.dailyTokenCap || 300000)));
    if ('wakeWord' in clean) clean.wakeWord = String(clean.wakeWord || 'jarvis').trim().toLowerCase().slice(0, 30) || 'jarvis';
    if ('assistantName' in clean) clean.assistantName = String(clean.assistantName || 'Jarvis').trim().slice(0, 30) || 'Jarvis';
    if ('ollamaUrl' in clean && !/^https?:\/\//.test(clean.ollamaUrl)) delete clean.ollamaUrl;
    store.saveSettings(clean);
    if ('sttModel' in clean || 'brain' in clean) brain.reset();
    if ('startWithWindows' in clean && app.isPackaged) app.setLoginItemSettings({ openAtLogin: !!clean.startWithWindows, args: ['--hidden'] });
    return publicSettings();
  });
  ipcMain.handle('key:set', (_e, key) => { store.setKey(String(key || '').trim()); return store.hasKey(); });
  ipcMain.handle('brain:ask', async (_e, text) => brain.ask(String(text || '').slice(0, 4000)));
  ipcMain.on('brain:cancel', () => brain.cancel());
  ipcMain.on('brain:reset', () => brain.reset());
  ipcMain.on('confirm:answer', (_e, id, yes) => { const r = pending.get(id); if (r) { pending.delete(id); r(!!yes); } });
  ipcMain.handle('model:download', () => { downloadModel(); return true; });
  ipcMain.handle('model:reset', () => { try { fs.rmSync(modelDir(store.settings.sttModel), { recursive: true, force: true }); } catch { /* ignore */ } downloadModel(); return true; });
  ipcMain.handle('folders:add', async () => {
    const r = await dialog.showOpenDialog(win, { properties: ['openDirectory'], title: 'Choose a folder the assistant may use' });
    if (r.canceled || !r.filePaths[0]) return store.settings.folders;
    const f = r.filePaths[0];
    if (!store.settings.folders.includes(f)) store.saveSettings({ folders: [...store.settings.folders, f] });
    return store.settings.folders;
  });
  ipcMain.handle('folders:remove', (_e, f) => { store.saveSettings({ folders: store.settings.folders.filter((x) => x !== f) }); return store.settings.folders; });
  ipcMain.handle('data:get', () => ({ notes: store.data.notes, todos: store.data.todos, reminders: store.data.reminders.filter((r) => !r.fired) }));
  ipcMain.handle('data:openFolder', () => shell.openPath(app.getPath('userData')));
  ipcMain.handle('app:version', () => app.getVersion());
  ipcMain.handle('test:ask', async (_e, t) => (TEST ? brain.ask(t) : ''));
  ipcMain.on('win:hide', () => { if (win) win.hide(); });
}

const lock = app.requestSingleInstanceLock();
if (!lock) app.quit();
else {
  app.on('second-instance', showWindow);
  app.whenReady().then(() => {
    store = new Store(app.getPath('userData'), safeStorage);
    tools = new Tools({ store, shell, confirm, notify: say, appRoots: [] });
    brain = new Brain(store, tools);
    registerProtocol();
    session.defaultSession.setPermissionRequestHandler((wc, perm, cb) => cb(perm === 'media' && wc.getURL().startsWith('worx://app/')));
    session.defaultSession.setPermissionCheckHandler((wc, perm) => perm === 'media');
    setupIpc();
    createWindow();
    createTray();
    setInterval(() => tools.checkReminders(), 15000);
    try { globalShortcut.register('CommandOrControl+Alt+J', () => { showWindow(); send('hotkey'); }); } catch { /* ignore */ }
  });
  app.on('before-quit', () => { quitting = true; });
  app.on('will-quit', () => globalShortcut.unregisterAll());
  app.on('window-all-closed', () => { if (quitting || TEST) app.quit(); });
}
