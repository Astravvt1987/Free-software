// Headless integration driver: launches the real app under Electron and exercises it.
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');
require('../main.js');
const SHOTS = '/tmp/claude-0/shots';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let win;
const ev = (js) => win.webContents.executeJavaScript(js, true);
async function shot(name) { const img = await win.webContents.capturePage(); fs.writeFileSync(path.join(SHOTS, name + '.png'), img.toPNG()); console.log('shot', name); }
async function waitFor(js, label, ms = 15000) { const t = Date.now(); while (Date.now() - t < ms) { try { if (await ev(js)) return true; } catch {} await sleep(150); } throw new Error('timeout waiting for ' + label); }
app.whenReady().then(async () => {
  await sleep(600);
  win = BrowserWindow.getAllWindows()[0];
  const errors = [];
  win.webContents.on('console-message', (e) => { if (e.level === 'error' || e.level === 'warning' || e.level === 3) errors.push(e.message); });
  win.webContents.on('render-process-gone', (_e, d) => { console.log('RENDERER GONE', d); process.exit(2); });
  try {
    await new Promise((r) => (win.webContents.isLoading() ? win.webContents.once('did-finish-load', r) : r()));
    await sleep(800);
    const scenario = require(path.resolve(process.argv[process.argv.length - 1]));
    await scenario({ win, ev, shot, sleep, waitFor });
    console.log('SCENARIO OK');
  } catch (e) { console.log('SCENARIO FAILED:', e.stack || e); process.exitCode = 1; }
  if (errors.length) console.log('--- renderer console problems ---\n' + [...new Set(errors)].slice(0, 20).join('\n'));
  setTimeout(() => process.exit(process.exitCode || 0), 200);
});
