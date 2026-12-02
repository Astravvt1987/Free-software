const { app, BrowserWindow } = require('electron');
const fs = require('fs'), path = require('path');
process.env.WORX_VOICE_TEST = '1';
app.setPath('userData', fs.mkdtempSync('/tmp/wv-ud-'));
require('../main.js');
const SHOTS = '/tmp/claude-0/shots'; fs.mkdirSync(SHOTS, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let win; const ev = (js) => win.webContents.executeJavaScript(js, true);
async function shot(n) { fs.writeFileSync(path.join(SHOTS, 'voice-' + n + '.png'), (await win.webContents.capturePage()).toPNG()); console.log('shot', n); }
async function waitFor(js, label, ms = 10000) { const t = Date.now(); while (Date.now() - t < ms) { try { if (await ev(js)) return true; } catch {} await sleep(120); } throw new Error('timeout: ' + label); }
app.whenReady().then(async () => {
  await sleep(800); win = BrowserWindow.getAllWindows()[0];
  const errors = [];
  win.webContents.on('console-message', (e) => { if (e.level === 'error' || e.level === 3) errors.push(e.message); });
  try { await new Promise((r) => (win.webContents.isLoading() ? win.webContents.once('did-finish-load', r) : r())); await sleep(500);
    await require(path.resolve(process.argv[process.argv.length - 1]))({ win, ev, shot, sleep, waitFor }); console.log('SCENARIO OK');
  } catch (e) { console.log('SCENARIO FAILED:', e.stack || e); process.exitCode = 1; }
  if (errors.length) console.log('--- console errors ---\n' + [...new Set(errors)].join('\n'));
  setTimeout(() => process.exit(process.exitCode || 0), 200);
});
