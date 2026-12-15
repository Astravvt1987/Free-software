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
    .filter((a) => /\.(pdf|docx|html?|txt|md|xlsx|xlsm|csv|pptx)$/i.test(a) && fs.existsSync(a));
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
  if (['.xlsx', '.xlsm', '.csv'].includes(ext)) return 'sheet';
  if (ext === '.pptx') return 'slides';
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
      const baseMap = ["p[style-name='Title'] => h1.title:fresh", "p[style-name='Subtitle'] => p.subtitle:fresh"];
      // Pass 1: find which alignments are used, so each can be mapped to a class (mammoth drops alignment otherwise)
      const AL = { center: 'center', right: 'right', end: 'right', both: 'justify', distribute: 'justify' };
      const base = (n) => { const m = /^heading (\d)$/i.exec(n || ''); return m ? 'h' + m[1] : /^title$/i.test(n || '') ? 'h1.title' : /^subtitle$/i.test(n || '') ? 'p.subtitle' : 'p'; };
      const combos = new Set();
      const tag = (para) => { if (para.numbering || !AL[para.alignment]) return para; const name = (para.styleName || 'Normal') + '||' + AL[para.alignment]; combos.add(name); return { ...para, styleName: name }; };
      const lay = await require('./lib/docx-layout').readLayout(p);
      const runSeen = new Set();
      const tagRun = (run) => { if (run.styleName || (!run.fontSize && !run.font)) return run; const sz = run.fontSize && Math.abs(run.fontSize - (lay.size || 0)) > 0.1 ? run.fontSize : 0; const fn = run.font && run.font !== lay.font && !/[|'"<>]/.test(run.font) ? run.font : ''; if (!sz && !fn) return run; const name = 'fx|' + (sz || '') + '|' + fn; runSeen.add(name); return { ...run, styleName: name }; };
      const xfP = mammoth.transforms.paragraph(tag), xfR = mammoth.transforms.run(tagRun);
      const xf = (d) => xfR(xfP(d));
      await mammoth.convertToHtml({ path: p }, { styleMap: baseMap, transformDocument: xf });
      const maps = [...combos].map((name) => { const [st, al] = name.split('||'); const b = base(st === 'Normal' ? '' : st); const [tg, cls] = b.split('.'); return `p[style-name='${name.replace(/'/g, "\\'")}'] => ${tg}.${cls ? cls + '.' : ''}al-${al}:fresh`; });
      const runMaps = [...runSeen].map((n) => `r[style-name='${n.replace(/'/g, "\\'")}'] => span.fx-${[...runSeen].indexOf(n)}:fresh`);
      const result = await mammoth.convertToHtml({ path: p }, { styleMap: [...maps, ...runMaps, ...baseMap], transformDocument: xf });
      const fxCss = [...runSeen].map((n, i) => { const [, sz, fn] = n.split('|'); return [`fx-${i}`, (fn ? `font-family:'${fn}',Arial,sans-serif;` : '') + (sz ? `font-size:${sz}pt;` : '')]; });
      let html = result.value;
      for (const [c, css] of fxCss) html = html.split(`<span class="${c}">`).join(`<span style="${css}">`);
      html = require('./lib/docx-layout').applyTables(html, lay.tables);
      const hf = await require('./lib/docx-hf').readHeaderFooter(p);
      return { kind, path: p, name, format: 'docx', html, baseFont: lay.font || '', baseSize: lay.size || 0, page: hf.page || null, headerHtml: hf.headerHtml || '', footerHtml: hf.footerHtml || '', firstHeaderHtml: hf.firstHeaderHtml || '', firstFooterHtml: hf.firstFooterHtml || '', differentFirstPage: !!hf.differentFirstPage };
    }
    const text = await fs.promises.readFile(p, 'utf8');
    if (ext === '.html' || ext === '.htm') return { kind, path: p, name, format: 'html', html: text };
    const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const html = text.split(/\r?\n/).map((l) => `<p>${esc(l) || '<br>'}</p>`).join('');
    return { kind, path: p, name, format: ext.slice(1), html };
  }
  if (kind === 'sheet') {
    const ext = path.extname(p).toLowerCase();
    if (ext === '.csv') return { kind, path: p, name, format: 'csv', text: await fs.promises.readFile(p, 'utf8') };
    return { kind, path: p, name, format: 'xlsx', book: await readXlsx(p) };
  }
  if (kind === 'slides') {
    const buf = await fs.promises.readFile(p);
    return { kind, path: p, name, format: 'pptx', bytes: new Uint8Array(buf) };
  }
  throw new Error('Unsupported file type');
}

// ---------- spreadsheets (.xlsx) ----------
const MAX_ROWS = 5000, MAX_COLS = 200;
const colLetters = (i) => { let s = ''; i += 1; while (i > 0) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; };
const argbToHex = (c) => (c && c.argb && /^[0-9a-f]{6,8}$/i.test(c.argb) ? '#' + c.argb.slice(-6).toLowerCase() : null);
const hexToArgb = (h) => 'FF' + String(h).replace('#', '').toUpperCase();

function fmtFromExcel(f) {
  if (!f || f === 'General') return {};
  const dp = ((f.split(';')[0].split('.')[1] || '').match(/0/g) || []).length;
  if (f.includes('%')) return { fmt: 'percent', dp };
  if (/[£$€]/.test(f)) return { fmt: 'currency', dp };
  if (/(^|[^a-z])(d{1,4}|m{1,4}|y{2,4})([^a-z]|$)/i.test(f.replace(/"[^"]*"/g, ''))) return { fmt: 'date' };
  if (/0/.test(f)) return { fmt: 'number', dp };
  return {};
}
function fmtToExcel(c) {
  const z = (n) => (n > 0 ? '.' + '0'.repeat(n) : '');
  if (c.fmt === 'number') return '#,##0' + z(c.dp ?? 2);
  if (c.fmt === 'currency') return '"£"#,##0' + z(c.dp ?? 2);
  if (c.fmt === 'percent') return '0' + z(Math.min(c.dp ?? 2, 2)) + '%';
  if (c.fmt === 'date') return 'dd/mm/yyyy';
  return 'General';
}

async function readXlsx(file) {
  const ExcelJS = require('exceljs');
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(file);
  let truncated = false;
  const sheets = wb.worksheets.map((ws) => {
    const cells = {}; const colW = {}; let maxR = 0, maxC = 0;
    ws.eachRow({ includeEmpty: false }, (row, rn) => {
      if (rn > MAX_ROWS) { truncated = true; return; }
      row.eachCell({ includeEmpty: false }, (cell, cn) => {
        if (cn > MAX_COLS) { truncated = true; return; }
        let v = cell.value; const out = {};
        if (cell.formula) v = '=' + cell.formula;
        else if (v && typeof v === 'object') {
          if (v instanceof Date) v = Math.floor(v.getTime() / 86400000) + 25569 + ((v.getTime() % 86400000) / 86400000);
          else if (Array.isArray(v.richText)) v = v.richText.map((t) => t.text).join('');
          else if (v.hyperlink !== undefined && v.text !== undefined) v = typeof v.text === 'object' ? (v.text.richText || []).map((t) => t.text).join('') : v.text;
          else if (v.error) v = v.error;
          else if (v.result !== undefined) v = v.result;
          else v = String(v);
        }
        if (v === null || v === undefined || v === '') { if (!cell.style || !cell.style.fill) return; v = ''; }
        out.v = v;
        const st = cell.style || {};
        if (st.font) { if (st.font.bold) out.b = 1; if (st.font.italic) out.i = 1; const col = argbToHex(st.font.color); if (col && col !== '#000000') out.color = col; }
        if (st.fill && st.fill.type === 'pattern' && st.fill.pattern === 'solid') { const bg = argbToHex(st.fill.fgColor); if (bg && bg !== '#ffffff') out.bg = bg; }
        if (st.alignment && ['left', 'center', 'right'].includes(st.alignment.horizontal)) out.al = st.alignment.horizontal;
        Object.assign(out, fmtFromExcel(st.numFmt));
        if (cell.type === ExcelJS.ValueType.Date && !out.fmt) out.fmt = 'date';
        cells[colLetters(cn - 1) + rn] = out;
        maxR = Math.max(maxR, rn); maxC = Math.max(maxC, cn);
      });
    });
    ws.columns.forEach((c, i) => { if (c && c.width && i < MAX_COLS) colW[i] = Math.round(c.width * 7 + 5); });
    return { name: ws.name.slice(0, 31), cells, colW, rowH: {}, rows: Math.min(MAX_ROWS, Math.max(200, maxR + 40)), cols: Math.min(MAX_COLS, Math.max(26, maxC + 4)) };
  });
  if (!sheets.length) sheets.push({ name: 'Sheet1', cells: {}, colW: {}, rowH: {}, rows: 200, cols: 26 });
  return { sheets, active: 0, truncated };
}

ipcMain.handle('sheet:export-xlsx', async (_e, { book }) => {
  const ExcelJS = require('exceljs');
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Folio';
  for (const sh of book.sheets) {
    const ws = wb.addWorksheet(sh.name || 'Sheet');
    for (const [k, c] of Object.entries(sh.cells)) {
      const m = /^([A-Z]+)(\d+)$/.exec(k); if (!m) continue;
      let ci = 0; for (const ch of m[1]) ci = ci * 26 + (ch.charCodeAt(0) - 64);
      const cell = ws.getCell(+m[2], ci);
      if (typeof c.v === 'string' && c.v.length > 1 && c.v[0] === '=') {
        const r = c.r;
        cell.value = { formula: c.v.slice(1), result: r && typeof r === 'object' && r.error ? { error: r.error } : r };
      } else if (c.v !== '' && c.v != null) cell.value = c.v;
      const font = {};
      if (c.b) font.bold = true; if (c.i) font.italic = true; if (c.color) font.color = { argb: hexToArgb(c.color) };
      if (Object.keys(font).length) cell.font = { name: 'Calibri', size: 11, ...font };
      if (c.bg) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: hexToArgb(c.bg) } };
      if (c.al) cell.alignment = { horizontal: c.al };
      const nf = fmtToExcel(c); if (nf !== 'General') cell.numFmt = nf;
    }
    for (const [i, w] of Object.entries(sh.colW || {})) ws.getColumn(+i + 1).width = Math.max(2, (w - 5) / 7);
  }
  const buf = await wb.xlsx.writeBuffer();
  return new Uint8Array(buf);
});

// ---------- presentations (.pptx) ----------
ipcMain.handle('slides:export-pptx', async (_e, { deck, title }) => {
  const PptxGenJS = require('pptxgenjs');
  const pptx = new PptxGenJS();
  pptx.layout = 'LAYOUT_WIDE'; // 13.333 x 7.5 in; our 960 x 540 canvas maps at 72 px per inch
  pptx.title = title || 'Presentation';
  pptx.author = 'Folio';
  const I = (px) => px / 72;
  const hex = (c) => String(c || '#000000').replace('#', '').toUpperCase();
  for (const sl of deck.slides) {
    const slide = pptx.addSlide();
    slide.background = { color: hex(sl.bg || '#ffffff') };
    for (const o of sl.objs) {
      const pos = { x: I(o.x), y: I(o.y), w: Math.max(0.05, I(o.w)), h: Math.max(0.05, I(o.h)) };
      if (o.type === 'text') {
        if (!String(o.text || '').trim()) continue;
        slide.addText(o.text, { ...pos, fontFace: o.font || 'Calibri', fontSize: o.size || 24, bold: !!o.bold, italic: !!o.italic, color: hex(o.color), align: o.align || 'left', valign: o.valign || 'top', margin: 4, fit: 'none', fill: o.fill ? { color: hex(o.fill) } : undefined });
      } else if (o.type === 'rect' || o.type === 'ellipse') {
        const line = o.lineW > 0 ? { color: hex(o.line), width: o.lineW * 0.75 } : { type: 'none' };
        const opts = { ...pos, fill: o.fill ? { color: hex(o.fill) } : { type: 'none' }, line };
        if (String(o.text || '').trim()) slide.addText(o.text, { ...opts, shape: o.type === 'ellipse' ? pptx.ShapeType.ellipse : pptx.ShapeType.rect, fontFace: o.font || 'Calibri', fontSize: o.size || 24, bold: !!o.bold, italic: !!o.italic, color: hex(o.color), align: o.align || 'center', valign: 'middle', margin: 4 });
        else slide.addShape(o.type === 'ellipse' ? pptx.ShapeType.ellipse : pptx.ShapeType.rect, opts);
      } else if (o.type === 'line') {
        const flipH = o.w < 0, flipV = o.h < 0;
        const x = Math.min(o.x, o.x + o.w), y = Math.min(o.y, o.y + o.h);
        slide.addShape(pptx.ShapeType.line, { x: I(x), y: I(y), w: I(Math.abs(o.w)), h: I(Math.abs(o.h)), flipH, flipV, line: { color: hex(o.line), width: Math.max(0.5, (o.lineW || 3) * 0.75), endArrowType: o.arrow ? 'triangle' : undefined } });
      } else if (o.type === 'image' && o.src) {
        slide.addImage({ data: o.src, ...pos });
      }
    }
    if (sl.notes && sl.notes.trim()) slide.addNotes(sl.notes);
  }
  const out = await pptx.write({ outputType: 'nodebuffer' });
  return new Uint8Array(out);
});

// ---------- HTML pages to PDF / printer (spreadsheets and slides) ----------
async function withHiddenPage(html, fn) {
  const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true, javascript: false } });
  try {
    await win.loadURL('data:text/html;charset=utf-8;base64,' + Buffer.from(html, 'utf8').toString('base64'));
    return await fn(win);
  } finally { setTimeout(() => { try { win.destroy(); } catch {} }, 600); }
}
ipcMain.handle('office:html-pdf', async (_e, { html, width, height, landscape }) => {
  return withHiddenPage(html, async (win) => {
    const o = { printBackground: true, preferCSSPageSize: !!width, margins: { top: 0, bottom: 0, left: 0, right: 0 } };
    if (!width) { o.pageSize = 'A4'; o.landscape = !!landscape; o.margins = { top: 0.4, bottom: 0.4, left: 0.4, right: 0.4 }; }
    return new Uint8Array(await win.webContents.printToPDF(o));
  });
});
ipcMain.handle('office:html-print', async (_e, { html }) => {
  return withHiddenPage(html, (win) => new Promise((resolve) => {
    win.webContents.print({ silent: false, printBackground: true }, (success, reason) => resolve({ success, reason }));
  }));
});

// Closing: renderer tells us if there is unsaved work

// ---------- IPC ----------
ipcMain.handle('file:open-dialog', async (_e, { kinds }) => {
  const filters = [];
  if (kinds === 'pdf') filters.push(...PDF_FILTER);
  else if (kinds === 'doc') filters.push({ name: 'Documents', extensions: ['docx', 'html', 'htm', 'txt', 'md'] });
  else if (kinds === 'sheet') filters.push({ name: 'Spreadsheets', extensions: ['xlsx', 'xlsm', 'csv'] });
  else if (kinds === 'slides') filters.push({ name: 'Presentations', extensions: ['pptx'] });
  else filters.push({ name: 'All Folio files', extensions: ['pdf', 'docx', 'html', 'htm', 'txt', 'md', 'xlsx', 'xlsm', 'csv', 'pptx'] });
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
// `hf` is what the editor sends for headers and footers: { header, footer, firstHeader, firstFooter, diffFirst } (see lib/hf-write.js)
const PAPER = { A4: [11906, 16838, 210, 297], A3: [16838, 23811, 297, 420], A5: [8391, 11906, 148, 210], Letter: [12240, 15840, 215.9, 279.4], Legal: [12240, 20160, 215.9, 355.6] };
const mgOf = (m) => (typeof m === 'number' ? { t: m, r: m, b: m, l: m } : { t: +m.t, r: +m.r, b: +m.b, l: +m.l });
const hfWithAuto = (hf, pageNumbers, hw) => {
  const set = { header: hf && hf.header, footer: hf && hf.footer, firstHeader: hf && hf.firstHeader, firstFooter: hf && hf.firstFooter, diffFirst: !!(hf && hf.diffFirst) };
  if (pageNumbers && hw.isEmptyModel(set.footer)) set.footer = { paras: [{ align: 'center', cells: [[{ f: 'page' }, { t: ' / ' }, { f: 'pages' }]] }] };
  return set;
};

ipcMain.handle('doc:export-docx', async (_e, { html, title, pageSize, orientation, margins, pageNumbers, hf }) => {
  const hw = require('./lib/hf-write');
  const HTMLtoDOCX = require('html-to-docx');
  const mm = (v) => Math.round((v / 25.4) * 1440); // mm -> twips
  const [pw, ph] = PAPER[pageSize] || PAPER.A4;
  const land = orientation === 'landscape';
  const mg = mgOf(margins);
  const opts = {
    title: title || 'Document',
    orientation: land ? 'landscape' : 'portrait',
    pageSize: { width: pw, height: ph }, // library swaps for landscape itself
    margins: { top: mm(mg.t), right: mm(mg.r), bottom: mm(mg.b), left: mm(mg.l), header: 720, footer: 720, gutter: 0 },
    font: 'Calibri',
    fontSize: 22,
    table: { row: { cantSplit: true } }
  };
  // sub/superscript spans -> real <sub>/<sup> so Word gets proper vertical alignment
  html = String(html).replace(/<span([^>]*?)style="([^"]*?)vertical-align:\s*(sub|super)\s*;?([^"]*)"([^>]*)>([\s\S]*?)<\/span>/gi, (_m, a, s1, k, s2, b, inner) => { const t = k.toLowerCase() === 'sub' ? 'sub' : 'sup'; return `<${t}>${inner}</${t}>`; });
  const out = await HTMLtoDOCX(html, null, opts, null);
  let buf = Buffer.isBuffer(out) ? out : Buffer.from(await out.arrayBuffer());
  buf = await hw.inject(buf, hfWithAuto(hf, pageNumbers, hw), (land ? ph : pw) - mm(mg.l) - mm(mg.r));
  return new Uint8Array(buf);
});

ipcMain.handle('doc:export-pdf', async (_e, { html, pageSize, orientation, margins, pageNumbers, title, hf }) => {
  const hw = require('./lib/hf-write');
  const set = hfWithAuto(hf, false, hw);
  const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true, javascript: false } });
  try {
    const pageRule = hw.pageCss({ pageSize, orientation, margins: mgOf(margins), set, pageNumbers });
    const page = `<!doctype html><html><head><meta charset="utf-8"><title>${(title || '').replace(/</g, '')}</title>
<style>
  ${pageRule}
  html,body { margin:0; padding:0; background:#fff; }
  body { font-family: Calibri, 'Segoe UI', Arial, sans-serif; font-size: 11pt; color:#000; line-height:1.35; }
  ${require('./renderer/doc-css.js')}
</style></head><body><div class="doc">${html}</div></body></html>`;
    await win.loadURL('data:text/html;charset=utf-8;base64,' + Buffer.from(page, 'utf8').toString('base64'));
    const data = await win.webContents.printToPDF({ printBackground: true, preferCSSPageSize: true });
    return new Uint8Array(data);
  } finally {
    win.destroy();
  }
});

// Printers the PC knows about (for the Folio print window)
ipcMain.handle('print:printers', async () => {
  try { return (await mainWindow.webContents.getPrintersAsync()).map((p) => ({ name: p.name, label: p.displayName || p.name, isDefault: !!p.isDefault })); } catch { return []; }
});

// Print page images that the Folio print window already showed in its preview, with the chosen options.
ipcMain.handle('pdf:print-images', async (_e, { images, options }) => {
  const o = options || {};
  let tmpFile = null;
  const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true, javascript: false } });
  try {
    const body = images.map((src) => `<div class="p"><img src="${src}"></div>`).join('');
    const page = `<!doctype html><html><head><meta charset="utf-8"><style>
      @page { margin: 0; } html,body{margin:0;padding:0;background:#fff;}
      .p{page-break-after:always;width:100%;height:100vh;display:flex;align-items:center;justify-content:center;overflow:hidden;}
      .p:last-child{page-break-after:auto;} img{max-width:100%;max-height:100%;object-fit:contain;}
    </style></head><body>${body}</body></html>`;
    // a temp file, not a data: URL (Chromium refuses data URLs over ~2 MB, which multi-page jobs exceed)
    tmpFile = path.join(app.getPath('temp'), 'folio-print-' + Date.now() + '.html');
    fs.writeFileSync(tmpFile, page, 'utf8');
    await win.loadFile(tmpFile);
    const opts = { silent: !!o.silent, printBackground: true, color: o.color !== false, copies: Math.max(1, Math.min(99, o.copies | 0 || 1)), landscape: !!o.landscape };
    if (o.deviceName) opts.deviceName = o.deviceName;
    if (['simplex', 'shortEdge', 'longEdge'].includes(o.duplex)) opts.duplexMode = o.duplex;
    if (o.paper && ['A3', 'A4', 'A5', 'Legal', 'Letter', 'Tabloid'].includes(o.paper)) opts.pageSize = o.paper;
    return await new Promise((resolve) => {
      try { win.webContents.print(opts, (success, reason) => resolve({ success, reason })); } catch (e) { resolve({ success: false, reason: e.message }); }
    });
  } catch (e) {
    return { success: false, reason: e.message };
  } finally {
    setTimeout(() => { try { win.destroy(); } catch {} if (tmpFile) try { fs.unlinkSync(tmpFile); } catch {} }, 5000);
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
