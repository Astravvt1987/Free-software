// Headless integration driver: launches the real app under Electron and exercises it.
process.env.FOLIO_TEST = '1';
const { app } = require('electron');
const fs = require('fs');
const path = require('path');
const main = require('../main.js');
const SHOTS = '/tmp/claude-0/shots';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let win;
const ev = (js) => win.webContents.executeJavaScript(js, true);
async function shot(name) { const img = await win.webContents.capturePage(); fs.writeFileSync(path.join(SHOTS, name + '.png'), img.toPNG()); console.log('shot', name); }
const click = async (x, y) => { win.webContents.sendInputEvent({ type: 'mouseMove', x, y }); win.webContents.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 }); win.webContents.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 }); await sleep(120); };
const drag = async (x1, y1, x2, y2) => {
  win.webContents.sendInputEvent({ type: 'mouseMove', x: x1, y: y1 });
  win.webContents.sendInputEvent({ type: 'mouseDown', x: x1, y: y1, button: 'left', clickCount: 1 });
  for (let i = 1; i <= 12; i++) { win.webContents.sendInputEvent({ type: 'mouseMove', x: x1 + ((x2 - x1) * i) / 12, y: y1 + ((y2 - y1) * i) / 12, button: 'left' }); await sleep(15); }
  win.webContents.sendInputEvent({ type: 'mouseUp', x: x2, y: y2, button: 'left', clickCount: 1 });
  await sleep(150);
};
async function waitFor(js, label, ms = 15000) { const t = Date.now(); while (Date.now() - t < ms) { try { if (await ev(js)) return true; } catch {} await sleep(150); } throw new Error('timeout waiting for ' + label); }
const toolBtn = (title) => `[...document.querySelectorAll('.tbtn')].find(b => b.offsetParent && (b.title||'').startsWith(${JSON.stringify(title)}))`;

app.whenReady().then(async () => {
  main.registerProtocol();
  win = main.createWindow();
  const errors = [];
  win.webContents.on('console-message', (e) => { const d = e.level !== undefined ? e : {}; const lvl = e.level, msg = e.message; if (lvl === 'error' || lvl === 3 || lvl === 'warning') errors.push(`[${lvl}] ${msg}`); });
  win.webContents.on('render-process-gone', (_e, d) => { console.log('RENDERER GONE', d); process.exit(2); });
  try {
    await new Promise((r) => win.webContents.once('did-finish-load', r));
    await sleep(800);
    await shot('01-home');
    const scenario = require(path.resolve(process.argv[process.argv.length - 1]));
    await scenario({ win, ev, shot, click, drag, sleep, waitFor, toolBtn });
    console.log('SCENARIO OK');
  } catch (e) { console.log('SCENARIO FAILED:', e.stack || e); process.exitCode = 1; }
  if (errors.length) console.log('--- renderer console problems ---\n' + [...new Set(errors)].slice(0, 25).join('\n'));
  setTimeout(() => process.exit(process.exitCode || 0), 200);
});
