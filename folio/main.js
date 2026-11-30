const { app, BrowserWindow, ipcMain, dialog, shell, Menu, protocol } = require('electron');
const path = require('path');
const fs = require('fs');

// The UI is served from a tiny custom protocol so pdf.js (fonts, wasm, workers) behaves like it does on a web server.
protocol.registerSchemesAsPrivileged([
  { scheme: 'folio', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } }
]);
const RENDERER_DIR = path.join(__dirname, 'renderer');
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.wasm': 'application/wasm',
  '.png': 'image/png', '.svg': 'image/svg+xml', '.pfb': 'application/octet-stream', '.ttf': 'font/ttf',
  '.bcmap': 'application/octet-stream', '.icc': 'application/octet-stream'
};
function registerProtocol() {
  protocol.handle('folio', async (req) => {
    try {
      const rel = decodeURIComponent(new URL(req.url).pathname);
      const full = path.normalize(path.join(RENDERER_DIR, rel));
      if (full !== RENDERER_DIR && !full.startsWith(RENDERER_DIR + path.sep)) return new Response('Forbidden', { status: 403 });
      const data = await fs.promises.readFile(full);
      return new Response(data, { headers: { 'content-type': MIME[path.extname(full).toLowerCase()] || 'application/octet-stream' } });
    } catch {
      return new Response('Not found', { status: 404 });
    }
  });
}

let mainWindow = null;
let forceClose = false;
const pendingOpen = [];

const PDF_FILTER = [{ name: 'PDF documents', extensions: ['pdf'] }];

function extractOpenPaths(argv) {
  return argv
    .slice(app.isPackaged ? 1 : 2)
    .filter((a) => /\.(pdf|docx|html?|txt|md)$/i.test(a) && fs.existsSync(a));
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 900,
    minHeight: 600,
    backgroundColor: '#eef1f3',
    title: 'Folio',
    icon: path.join(__dirname, 'build', 'icon.png'),
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });
  Menu.setApplicationMenu(null);
  mainWindow.setMenuBarVisibility(false);
  mainWindow.loadURL('folio://app/index.html');
  mainWindow.once('ready-to-show', () => mainWindow.show());

  // Links open in the default browser, never inside the app
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith('folio:')) { e.preventDefault(); if (/^https?:/i.test(url)) shell.openExternal(url); }
  });

  mainWindow.on('close', (e) => {
    if (forceClose) return;
    e.preventDefault();
    mainWindow.webContents.send('app:before-close');
  });
  mainWindow.on('closed', () => { mainWindow = null; });
  return mainWindow;
}

// ---------- single instance + file open ----------
const gotLock = app.requestSingleInstanceLock();
if (!gotLock && !process.env.FOLIO_TEST) {
  app.quit();
} else {
  app.on('second-instance', (_e, argv) => {
    const paths = extractOpenPaths(argv);
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
      if (paths.length) mainWindow.webContents.send('app:open-paths', paths);
    }
  });
  if (!process.env.FOLIO_TEST) {
    pendingOpen.push(...extractOpenPaths(process.argv));
    app.whenReady().then(() => { registerProtocol(); createWindow(); });
  }
}
app.on('window-all-closed', () => app.quit());

// ---------- helpers ----------
function kindOf(p) {
  const ext = path.extname(p).toLowerCase();
  if (ext === '.pdf') return 'pdf';
  if (['.docx', '.html', '.htm', '.txt', '.md'].includes(ext)) return 'doc';
  return 'unknown';
}

async function readForRenderer(p) {
  const kind = kindOf(p);
  const name = path.basename(p);
  if (kind === 'pdf') {
    const buf = await fs.promises.readFile(p);
    return { kind, path: p, name, bytes: new Uint8Array(buf) };
  }
  if (kind === 'doc') {
    const ext = path.extname(p).toLowerCase();
    if (ext === '.docx') {
      const mammoth = require('mammoth');
      const result = await mammoth.convertToHtml({ path: p }, {
        styleMap: [
          "p[style-name='Title'] => h1.title:fresh",
          "p[style-name='Subtitle'] => p.subtitle:fresh"
        ]
      });
      return { kind, path: p, name, format: 'docx', html: result.value };
    }
    const text = await fs.promises.readFile(p, 'utf8');
    if (ext === '.html' || ext === '.htm') return { kind, path: p, name, format: 'html', html: text };
    const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const html = text.split(/\r?\n/).map((l) => `<p>${esc(l) || '<br>'}</p>`).join('');
    return { kind, path: p, name, format: ext.slice(1), html };
  }
  throw new Error('Unsupported file type');
}

// ---------- IPC ----------
ipcMain.handle('file:open-dialog', async (_e, { kinds }) => {
  const filters = [];
  if (kinds === 'pdf') filters.push(...PDF_FILTER);
  else if (kinds === 'doc') filters.push({ name: 'Documents', extensions: ['docx', 'html', 'htm', 'txt', 'md'] });
  else filters.push({ name: 'PDF and documents', extensions: ['pdf', 'docx', 'html', 'htm', 'txt', 'md'] });
  const r = await dialog.showOpenDialog(mainWindow, { properties: ['openFile', 'multiSelections'], filters });
  if (r.canceled) return [];
  const out = [];
  for (const p of r.filePaths) {
    try { out.push(await readForRenderer(p)); }
    catch (err) { dialog.showErrorBox('Could not open file', `${p}\n\n${err.message}`); }
  }
  return out;
});

ipcMain.handle('file:read-path', async (_e, p) => {
  try { return await readForRenderer(p); }
  catch (err) { return { error: err.message }; }
});

ipcMain.handle('file:pick-image', async () => {
  const r = await dialog.showOpenDialog(mainWindow, {
    properties: ['openFile'],
    filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg'] }]
  });
  if (r.canceled) return null;
  const p = r.filePaths[0];
  const buf = await fs.promises.readFile(p);
  return { name: path.basename(p), ext: path.extname(p).toLowerCase(), bytes: new Uint8Array(buf) };
});

ipcMain.handle('file:save-as', async (_e, { bytes, defaultPath, filters, title }) => {
  const r = await dialog.showSaveDialog(mainWindow, { title, defaultPath, filters });
  if (r.canceled || !r.filePath) return null;
  await fs.promises.writeFile(r.filePath, Buffer.from(bytes));
  return r.filePath;
});

ipcMain.handle('file:save-to-path', async (_e, { bytes, filePath }) => {
  await fs.promises.writeFile(filePath, Buffer.from(bytes));
  return filePath;
});

ipcMain.handle('file:ask-save-path', async (_e, { defaultPath, filters, title }) => {
  const r = await dialog.showSaveDialog(mainWindow, { title, defaultPath, filters });
  return r.canceled ? null : r.filePath;
});

ipcMain.handle('shell:show', async (_e, p) => { shell.showItemInFolder(p); });

// Word-processor exports
ipcMain.handle('doc:export-docx', async (_e, { html, title, pageSize, margins, pageNumbers }) => {
  const HTMLtoDOCX = require('html-to-docx');
  const mm = (v) => Math.round((v / 25.4) * 1440); // mm -> twips
  const opts = {
    title: title || 'Document',
    orientation: 'portrait',
    pageSize: pageSize === 'Letter' ? { width: 12240, height: 15840 } : { width: 11906, height: 16838 },
    margins: { top: mm(margins), right: mm(margins), bottom: mm(margins), left: mm(margins), header: 720, footer: 720, gutter: 0 },
    font: 'Calibri',
    fontSize: 22,
    table: { row: { cantSplit: true } },
    footer: !!pageNumbers,
    pageNumber: !!pageNumbers
  };
  const footerHtml = pageNumbers ? '<p></p>' : null;
  const out = await HTMLtoDOCX(html, null, opts, footerHtml);
  const buf = Buffer.isBuffer(out) ? out : Buffer.from(await out.arrayBuffer());
  return new Uint8Array(buf);
});

ipcMain.handle('doc:export-pdf', async (_e, { html, pageSize, margins, pageNumbers, title }) => {
  const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true, javascript: false } });
  try {
    const page = `<!doctype html><html><head><meta charset="utf-8"><title>${(title || '').replace(/</g, '')}</title>
<style>
  @page { size: ${pageSize === 'Letter' ? 'Letter' : 'A4'}; margin: 0; }
  html,body { margin:0; padding:0; background:#fff; }
  body { font-family: Calibri, 'Segoe UI', Arial, sans-serif; font-size: 11pt; color:#000; line-height:1.35; }
  ${require('./renderer/doc-css.js')}
</style></head><body><div class="doc">${html}</div></body></html>`;
    await win.loadURL('data:text/html;charset=utf-8;base64,' + Buffer.from(page, 'utf8').toString('base64'));
    const inch = margins / 25.4;
    const footer = `<div style="width:100%;font-size:9px;font-family:Arial,sans-serif;color:#555;text-align:center;"><span class="pageNumber"></span> / <span class="totalPages"></span></div>`;
    const data = await win.webContents.printToPDF({
      pageSize: pageSize === 'Letter' ? 'Letter' : 'A4',
      printBackground: true,
      margins: { top: inch, bottom: inch, left: inch, right: inch },
      displayHeaderFooter: !!pageNumbers,
      headerTemplate: '<span></span>',
      footerTemplate: footer,
      preferCSSPageSize: false
    });
    return new Uint8Array(data);
  } finally {
    win.destroy();
  }
});

ipcMain.handle('doc:print', async (_e, { html, pageSize, margins, title }) => {
  const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true, javascript: false } });
  try {
    const page = `<!doctype html><html><head><meta charset="utf-8"><title>${(title || '').replace(/</g, '')}</title>
<style>@page { size: ${pageSize === 'Letter' ? 'Letter' : 'A4'}; margin: ${margins}mm; }
html,body{margin:0;padding:0;background:#fff;} body{font-family:Calibri,'Segoe UI',Arial,sans-serif;font-size:11pt;line-height:1.35;}
${require('./renderer/doc-css.js')}</style></head><body><div class="doc">${html}</div></body></html>`;
    await win.loadURL('data:text/html;charset=utf-8;base64,' + Buffer.from(page, 'utf8').toString('base64'));
    return await new Promise((resolve) => {
      win.webContents.print({ silent: false, printBackground: true }, (success, reason) => resolve({ success, reason }));
    });
  } finally {
    setTimeout(() => { try { win.destroy(); } catch {} }, 500);
  }
});

// Print a set of already-rendered page images (used for PDF printing)
ipcMain.handle('pdf:print-images', async (_e, { images }) => {
  const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true, javascript: false } });
  try {
    const body = images.map((src) => `<div class="p"><img src="${src}"></div>`).join('');
    const page = `<!doctype html><html><head><meta charset="utf-8"><style>
      @page { margin: 0; } html,body{margin:0;padding:0;background:#fff;}
      .p{page-break-after:always;width:100%;height:100vh;display:flex;align-items:center;justify-content:center;overflow:hidden;}
      .p:last-child{page-break-after:auto;} img{max-width:100%;max-height:100%;object-fit:contain;}
    </style></head><body>${body}</body></html>`;
    await win.loadURL('data:text/html;charset=utf-8;base64,' + Buffer.from(page, 'utf8').toString('base64'));
    return await new Promise((resolve) => {
      win.webContents.print({ silent: false, printBackground: true }, (success, reason) => resolve({ success, reason }));
    });
  } finally {
    setTimeout(() => { try { win.destroy(); } catch {} }, 800);
  }
});

// Closing: renderer tells us if there is unsaved work
ipcMain.on('app:close-response', async (_e, { dirtyNames }) => {
  if (!mainWindow) return;
  if (dirtyNames && dirtyNames.length) {
    const r = await dialog.showMessageBox(mainWindow, {
      type: 'warning',
      buttons: ['Close without saving', 'Cancel'],
      defaultId: 1,
      cancelId: 1,
      title: 'Unsaved changes',
      message: 'You have unsaved changes.',
      detail: dirtyNames.map((n) => '• ' + n).join('\n')
    });
    if (r.response !== 0) return;
    mainWindow.webContents.send('app:discard');
    await new Promise((res) => setTimeout(res, 80));
  }
  forceClose = true;
  mainWindow.close();
});

ipcMain.handle('app:version', () => app.getVersion());
// Renderer calls this once its UI is ready; returns files that were passed on the command line / double-clicked.
ipcMain.handle('app:ready', () => pendingOpen.splice(0));

module.exports = { createWindow, registerProtocol, app };
