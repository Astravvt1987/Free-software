const { app, BrowserWindow, ipcMain, dialog, shell, Menu, desktopCapturer, session, globalShortcut, screen } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { spawn } = require('child_process');

// ffmpeg ships inside the app (unpacked from the asar archive so it can be executed).
function ffmpegPath() {
  let p = require('@ffmpeg-installer/ffmpeg').path;
  return p.replace('app.asar' + path.sep, 'app.asar.unpacked' + path.sep);
}

const VIDEO_EXT = ['mp4', 'm4v', 'mov', 'webm', 'mkv', 'avi', 'wmv'];
const AUDIO_EXT = ['mp3', 'wav', 'm4a', 'aac', 'ogg', 'flac'];
const IMAGE_EXT = ['png', 'jpg', 'jpeg', 'webp', 'gif'];

let win = null;
let bar = null;
let recording = null; // { id, file, stream, tmp }
let selectedSource = { id: null, systemAudio: false };
let exportProc = null;

const recDir = () => {
  const d = path.join(app.getPath('videos'), 'Reel');
  fs.mkdirSync(d, { recursive: true });
  return d;
};
const thumbDir = () => {
  const d = path.join(app.getPath('userData'), 'thumbs');
  fs.mkdirSync(d, { recursive: true });
  return d;
};

function run(args, { onStderr } = {}) {
  return new Promise((resolve) => {
    const p = spawn(ffmpegPath(), args, { windowsHide: true });
    let err = '';
    p.stderr.on('data', (d) => { err += d.toString(); if (onStderr) onStderr(d.toString()); });
    p.on('error', (e) => resolve({ code: -1, err: String(e) }));
    p.on('close', (code) => resolve({ code, err }));
  });
}

function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}.${p(d.getMinutes())}.${p(d.getSeconds())}`;
}

function parseDuration(s) {
  const m = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(s);
  return m ? (+m[1]) * 3600 + (+m[2]) * 60 + parseFloat(m[3]) : 0;
}

async function mediaInfo(file) {
  const { err } = await run(['-hide_banner', '-i', file]);
  const vid = /Stream #[^\n]*Video:[^\n]*?(\d{2,5})x(\d{2,5})/.exec(err);
  return {
    path: file,
    name: path.basename(file),
    duration: parseDuration(err),
    hasVideo: /Stream #[^\n]*Video:/.test(err),
    hasAudio: /Stream #[^\n]*Audio:/.test(err),
    width: vid ? +vid[1] : 0,
    height: vid ? +vid[2] : 0
  };
}

function createWindow() {
  win = new BrowserWindow({
    width: 1360, height: 860, minWidth: 1000, minHeight: 640,
    backgroundColor: '#0f1a22', title: 'Reel', show: false,
    icon: path.join(__dirname, 'build', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: false,
      backgroundThrottling: false
    }
  });
  Menu.setApplicationMenu(null);
  win.setMenuBarVisibility(false);
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.once('ready-to-show', () => win.show());
  win.on('closed', () => { win = null; closeBar(); });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
}

// ---- the small recording bar that floats on screen while recording ----
function openBar() {
  closeBar();
  const wa = screen.getPrimaryDisplay().workArea;
  bar = new BrowserWindow({
    width: 300, height: 52, x: Math.round(wa.x + wa.width / 2 - 150), y: wa.y + 12,
    frame: false, resizable: false, alwaysOnTop: true, skipTaskbar: true, focusable: true,
    transparent: false, backgroundColor: '#14212b', show: false,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: false, backgroundThrottling: false }
  });
  bar.setAlwaysOnTop(true, 'screen-saver');
  try { bar.setContentProtection(true); } catch { /* not supported everywhere */ }
  bar.loadFile(path.join(__dirname, 'renderer', 'bar.html'));
  bar.once('ready-to-show', () => bar && bar.showInactive());
  bar.on('closed', () => { bar = null; });
}
function closeBar() { if (bar && !bar.isDestroyed()) bar.close(); bar = null; }

// ---- screen capture ----
app.whenReady().then(() => {
  session.defaultSession.setDisplayMediaRequestHandler(async (_req, callback) => {
    let src = null;
    try {
      const sources = await desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: { width: 0, height: 0 } });
      src = sources.find((s) => s.id === selectedSource.id) || sources[0] || null;
    } catch (e) { console.error('getSources failed', e); }
    if (!src) return callback({});
    const out = { video: src };
    if (selectedSource.systemAudio && process.platform === 'win32') out.audio = 'loopback';
    callback(out);
  }, { useSystemPicker: false });
});

ipcMain.handle('sources:list', async () => {
  let list = [];
  for (let i = 0; i < 3 && !list.length; i++) {
    try { list = await desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: { width: 360, height: 220 }, fetchWindowIcons: false }); } catch { list = []; }
    if (!list.length) await new Promise((r) => setTimeout(r, 400));
  }
  return list.map((s) => ({ id: s.id, name: s.name, isScreen: s.id.startsWith('screen:'), thumb: s.thumbnail.isEmpty() ? '' : s.thumbnail.toDataURL() }));
});
ipcMain.handle('sources:select', (_e, sel) => { selectedSource = { id: sel.id, systemAudio: !!sel.systemAudio }; return true; });

// ---- recording to disk (chunks are written as they arrive so long recordings don't fill memory) ----
ipcMain.handle('rec:start', () => {
  const tmp = path.join(os.tmpdir(), `reel-${Date.now()}.webm`);
  recording = { tmp, stream: fs.createWriteStream(tmp), started: Date.now() };
  return true;
});
ipcMain.handle('rec:chunk', (_e, buf) => {
  if (!recording) return false;
  return new Promise((res) => recording.stream.write(Buffer.from(buf), () => res(true)));
});
ipcMain.handle('rec:stop', async () => {
  if (!recording) return null;
  const { tmp, stream } = recording;
  recording = null;
  await new Promise((r) => stream.end(r));
  const out = path.join(recDir(), `Recording ${stamp()}.webm`);
  // Remux without re-encoding: MediaRecorder files have no duration or seek index until this runs.
  const r = await run(['-y', '-hide_banner', '-i', tmp, '-c', 'copy', out]);
  if (r.code !== 0 || !fs.existsSync(out)) {
    try { fs.copyFileSync(tmp, out); } catch { return null; }
  }
  try { fs.unlinkSync(tmp); } catch { /* ignore */ }
  return mediaInfo(out);
});
ipcMain.handle('rec:discard', () => {
  if (recording) { try { recording.stream.destroy(); fs.unlinkSync(recording.tmp); } catch { /* ignore */ } recording = null; }
  return true;
});

// recording bar <-> main window
ipcMain.handle('bar:open', () => { openBar(); return true; });
ipcMain.handle('bar:close', () => { closeBar(); return true; });
ipcMain.on('bar:update', (_e, st) => { if (bar && !bar.isDestroyed()) bar.webContents.send('bar:state', st); });
ipcMain.on('bar:cmd', (_e, cmd) => { if (win && !win.isDestroyed()) win.webContents.send('bar:cmd', cmd); });
ipcMain.handle('win:minimize', () => { if (win) win.minimize(); return true; });
ipcMain.handle('win:restore', () => { if (win) { win.restore(); win.show(); win.focus(); } return true; });

// ---- library ----
ipcMain.handle('lib:list', async () => {
  const dir = recDir();
  const items = [];
  for (const f of fs.readdirSync(dir)) {
    const ext = path.extname(f).slice(1).toLowerCase();
    if (!VIDEO_EXT.includes(ext)) continue;
    const full = path.join(dir, f);
    const st = fs.statSync(full);
    const thumb = path.join(thumbDir(), `${Buffer.from(full).toString('hex').slice(-40)}-${Math.floor(st.mtimeMs)}.jpg`);
    if (!fs.existsSync(thumb)) await run(['-y', '-hide_banner', '-ss', '0.5', '-i', full, '-frames:v', '1', '-vf', 'scale=320:-2', thumb]);
    items.push({ path: full, name: f, size: st.size, mtime: st.mtimeMs, thumb: fs.existsSync(thumb) ? thumb : '' });
  }
  items.sort((a, b) => b.mtime - a.mtime);
  return { dir, items };
});
ipcMain.handle('lib:trash', async (_e, p) => { try { await shell.trashItem(p); return true; } catch { return false; } });
ipcMain.handle('shell:show', (_e, p) => { if (fs.existsSync(p)) shell.showItemInFolder(p); else shell.openPath(path.dirname(p)); return true; });
ipcMain.handle('shell:open-dir', () => shell.openPath(recDir()));

// ---- importing ----
ipcMain.handle('media:pick', async (_e, kind) => {
  const filters = kind === 'audio' ? [{ name: 'Audio', extensions: AUDIO_EXT }]
    : kind === 'image' ? [{ name: 'Pictures', extensions: IMAGE_EXT }]
    : [{ name: 'Video and audio', extensions: VIDEO_EXT.concat(AUDIO_EXT) }];
  const r = await dialog.showOpenDialog(win, { properties: kind === 'video' ? ['openFile', 'multiSelections'] : ['openFile'], filters });
  return r.canceled ? [] : r.filePaths;
});
ipcMain.handle('media:info', (_e, p) => mediaInfo(p));

// ---- projects ----
ipcMain.handle('project:save', async (_e, { data, file }) => {
  let target = file;
  if (!target) {
    const r = await dialog.showSaveDialog(win, { defaultPath: path.join(recDir(), 'My video.reel'), filters: [{ name: 'Reel project', extensions: ['reel'] }] });
    if (r.canceled) return null;
    target = r.filePath;
  }
  fs.writeFileSync(target, JSON.stringify(data));
  return target;
});
ipcMain.handle('project:open', async (_e, file) => {
  let target = file;
  if (!target) {
    const r = await dialog.showOpenDialog(win, { properties: ['openFile'], filters: [{ name: 'Reel project', extensions: ['reel'] }] });
    if (r.canceled) return null;
    target = r.filePaths[0];
  }
  return { file: target, data: JSON.parse(fs.readFileSync(target, 'utf8')) };
});

// ---- export ----
const atempo = (s) => {
  const parts = [];
  while (s > 2) { parts.push('atempo=2'); s /= 2; }
  while (s < 0.5) { parts.push('atempo=0.5'); s *= 2; }
  parts.push(`atempo=${s.toFixed(4)}`);
  return parts.join(',');
};
const f3 = (n) => (Math.round(n * 1000) / 1000).toString();

function buildExport(p, overlayFiles, outFile) {
  const W = p.width, H = p.height, FPS = p.fps || 30;
  const args = ['-y', '-hide_banner'];
  const filters = [];
  let total = 0;
  const durs = [];
  p.clips.forEach((c) => { const d = (c.out - c.in) / c.speed; durs.push(d); total += d; });
  p.clips.forEach((c) => args.push('-i', c.path));
  let next = p.clips.length;
  let musicIdx = -1;
  if (p.music && p.music.path) { args.push('-stream_loop', '-1', '-i', p.music.path); musicIdx = next++; }
  const ovIdx = overlayFiles.map(() => next++);
  overlayFiles.forEach((o) => args.push('-framerate', String(FPS), '-loop', '1', '-i', o.file));

  const bg = (p.background || '#000000').replace('#', '0x');
  p.clips.forEach((c, i) => {
    const d = durs[i];
    let v = `[${i}:v]trim=start=${f3(c.in)}:end=${f3(c.out)},setpts=(PTS-STARTPTS)/${c.speed},` +
      `scale=${W}:${H}:force_original_aspect_ratio=decrease,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2:color=${bg},setsar=1,fps=${FPS},format=yuv420p`;
    if (c.fadeIn > 0) v += `,fade=t=in:st=0:d=${f3(c.fadeIn)}`;
    if (c.fadeOut > 0) v += `,fade=t=out:st=${f3(Math.max(0, d - c.fadeOut))}:d=${f3(c.fadeOut)}`;
    filters.push(`${v}[v${i}]`);
    let a;
    if (c.hasAudio) {
      a = `[${i}:a]atrim=start=${f3(c.in)}:end=${f3(c.out)},asetpts=PTS-STARTPTS,${atempo(c.speed)},volume=${c.mute ? 0 : c.vol}`;
    } else {
      a = `anullsrc=r=48000:cl=stereo,atrim=duration=${f3(d)},asetpts=PTS-STARTPTS`;
    }
    a += ',aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo';
    if (c.fadeIn > 0) a += `,afade=t=in:st=0:d=${f3(c.fadeIn)}`;
    if (c.fadeOut > 0) a += `,afade=t=out:st=${f3(Math.max(0, d - c.fadeOut))}:d=${f3(c.fadeOut)}`;
    filters.push(`${a}[a${i}]`);
  });
  filters.push(p.clips.map((_, i) => `[v${i}][a${i}]`).join('') + `concat=n=${p.clips.length}:v=1:a=1[vc][ac]`);

  let vcur = 'vc';
  overlayFiles.forEach((o, k) => {
    const out = `vo${k}`;
    filters.push(`[${vcur}][${ovIdx[k]}:v]overlay=0:0:shortest=1:enable='between(t,${f3(o.start)},${f3(o.end)})'[${out}]`);
    vcur = out;
  });
  filters.push(`[${vcur}]format=yuv420p[vfin]`);

  let acur = 'ac';
  if (musicIdx >= 0) {
    filters.push(`[${musicIdx}:a]atrim=start=0:end=${f3(total)},asetpts=PTS-STARTPTS,volume=${p.music.vol},aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,afade=t=out:st=${f3(Math.max(0, total - 2))}:d=2[mus]`);
    filters.push(`[ac][mus]amix=inputs=2:duration=first:dropout_transition=0,volume=2[afin]`);
    acur = 'afin';
  }

  const q = { high: 18, medium: 23, small: 28 }[p.quality] || 23;
  if (p.format === 'mp3') {
    filters.push(`[vfin]nullsink`);
    args.push('-filter_complex', filters.join(';'), '-map', `[${acur}]`, '-c:a', 'libmp3lame', '-q:a', '2');
  } else if (p.format === 'gif') {
    filters.push(`[vfin]fps=12,scale='min(iw,720)':-2:flags=lanczos,split[g1][g2];[g1]palettegen[pal];[g2][pal]paletteuse[gout]`);
    filters.push(`[${acur}]anullsink`);
    args.push('-filter_complex', filters.join(';'), '-map', '[gout]', '-an');
  } else if (p.format === 'webm') {
    args.push('-filter_complex', filters.join(';'), '-map', '[vfin]', '-map', `[${acur}]`,
      '-c:v', 'libvpx-vp9', '-crf', String(q + 7), '-b:v', '0', '-deadline', 'good', '-cpu-used', '4', '-row-mt', '1', '-c:a', 'libopus', '-b:a', '128k');
  } else {
    args.push('-filter_complex', filters.join(';'), '-map', '[vfin]', '-map', `[${acur}]`,
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', String(q), '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart');
  }
  args.push('-t', f3(total), outFile);
  return { args, total };
}

ipcMain.handle('export:run', async (e, p) => {
  if (exportProc) return { ok: false, error: 'An export is already running.' };
  const ext = p.format;
  const r = await dialog.showSaveDialog(win, {
    defaultPath: path.join(recDir(), `${(p.title || 'My video').replace(/[\\/:*?"<>|]/g, '')}.${ext}`),
    filters: [{ name: ext.toUpperCase(), extensions: [ext] }]
  });
  if (r.canceled) return { ok: false, canceled: true };
  const out = r.filePath;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'reel-ov-'));
  const overlayFiles = (p.overlays || []).map((o, i) => {
    const f = path.join(tmpDir, `ov${i}.png`);
    fs.writeFileSync(f, Buffer.from(o.png));
    return { file: f, start: o.start, end: o.end };
  });
  const { args, total } = buildExport(p, overlayFiles, out);
  const wc = e.sender;
  let tail = '';
  const result = await new Promise((resolve) => {
    exportProc = spawn(ffmpegPath(), args, { windowsHide: true });
    exportProc.stderr.on('data', (d) => {
      const s = d.toString();
      tail = (tail + s).slice(-3000);
      const m = /time=(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(s);
      if (m) wc.send('export:progress', Math.min(1, ((+m[1]) * 3600 + (+m[2]) * 60 + parseFloat(m[3])) / total));
    });
    exportProc.on('error', (err) => resolve({ ok: false, error: String(err) }));
    exportProc.on('close', (code) => resolve(code === 0 ? { ok: true, path: out } : { ok: false, error: tail.split('\n').slice(-6).join('\n') }));
  });
  const wasCanceled = exportProc && exportProc.canceled;
  exportProc = null;
  try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch { /* ignore */ }
  if (wasCanceled) { try { fs.unlinkSync(out); } catch { /* ignore */ } return { ok: false, canceled: true }; }
  return result;
});
ipcMain.handle('export:cancel', () => { if (exportProc) { exportProc.canceled = true; exportProc.kill(); } return true; });
ipcMain.handle('app:version', () => app.getVersion());

// test hook: lets the automated tests run an export without a save dialog
ipcMain.handle('export:test', async (_e, p) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'reel-ov-'));
  const overlayFiles = (p.overlays || []).map((o, i) => { const f = path.join(tmpDir, `ov${i}.png`); fs.writeFileSync(f, Buffer.from(o.png)); return { file: f, start: o.start, end: o.end }; });
  const { args } = buildExport(p, overlayFiles, p.out);
  const r = await run(args);
  return { ok: r.code === 0, err: r.err.slice(-1500) };
});

const lock = app.requestSingleInstanceLock();
if (!lock) app.quit();
else {
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
  app.whenReady().then(() => {
    createWindow();
    globalShortcut.register('CommandOrControl+Shift+R', () => { if (win && !win.isDestroyed()) win.webContents.send('bar:cmd', 'stop'); });
  });
  app.on('will-quit', () => globalShortcut.unregisterAll());
  app.on('window-all-closed', () => app.quit());
}
