// Spreadsheet tab: a grid with formulas that opens and saves .xlsx and .csv, and exports PDF.
import { printDialog } from './print-dialog.js';
import { h, toast, modal, promptText, uid, baseName, stripExt, escapeHtml, confirmBox } from './util.js';
import { icon } from './icons.js';
import { popupMenu } from './doc-tab.js';
import { Calculator, addr, parseAddr, colName, colIndex, isErr, displayValue, parseInput, shiftFormula, adjustRefs, formatNumber, serialToDate, dateToSerial } from './formula.js';

export const SHEET_FORMATS = {
  xlsx: { label: 'Excel workbook', ext: 'xlsx', note: 'Opens in Excel, Numbers and Google Sheets' },
  csv: { label: 'CSV (comma separated)', ext: 'csv', note: 'Plain table, opens anywhere. Saves the current sheet only' },
  pdf: { label: 'PDF document', ext: 'pdf', note: 'Best for sharing and printing' },
  html: { label: 'Web page', ext: 'html', note: 'Opens in any web browser' }
};

const HEAD_W = 52, HEAD_H = 26, ROW_H = 24, DEF_COL_W = 100, MIN_COL_W = 30;
const MAX_ROWS = 10000, MAX_COLS = 300;
const FONT = '13px "Segoe UI", system-ui, -apple-system, Roboto, Arial, sans-serif';
const ACCENT = '#0f626e';

const tbtn = (ic, tip, onclick, cls = '') => {
  const b = h('button', { class: 'tbtn small ' + cls, title: tip, 'aria-label': tip, onclick }, h('span', { class: 'tic', html: icon(ic) }));
  b.addEventListener('mousedown', (e) => e.preventDefault());
  return b;
};
const txtBtn = (label, tip, onclick) => {
  const b = h('button', { class: 'tbtn small txt', title: tip, 'aria-label': tip, onclick }, label);
  b.addEventListener('mousedown', (e) => e.preventDefault());
  return b;
};
const sep = () => h('span', { class: 'vsep' });
const newSheet = (name) => ({ name, cells: {}, colW: {}, rowH: {}, rows: 200, cols: 26 });
const pointAnchor = (x, y) => ({ getBoundingClientRect: () => ({ left: x, right: x, top: y, bottom: y }) });

// ---------- CSV ----------
export function parseCsv(text) {
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const first = text.split(/\r?\n/, 1)[0] || '';
  const counts = { ',': 0, ';': 0, '\t': 0 };
  let q = false;
  for (const ch of first) { if (ch === '"') q = !q; else if (!q && ch in counts) counts[ch]++; }
  const delim = Object.entries(counts).sort((a, b) => b[1] - a[1])[0][1] > 0 ? Object.entries(counts).sort((a, b) => b[1] - a[1])[0][0] : ',';
  const rows = []; let row = [], cell = '', inQ = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQ) {
      if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else inQ = false; } else cell += ch;
    } else if (ch === '"' && cell === '') inQ = true;
    else if (ch === delim) { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows;
}
const csvQuote = (s) => (/[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s);

export function bookFromCsv(text) {
  const rows = parseCsv(text);
  const sh = newSheet('Sheet1');
  let maxC = 0;
  rows.slice(0, 10000).forEach((r, ri) => r.slice(0, MAX_COLS).forEach((v, ci) => {
    if (v === '') return;
    const val = v[0] === '=' ? "'" + v : parseInput(v);
    sh.cells[addr(ci, ri)] = { v: typeof val === 'string' && val[0] === "'" ? val.slice(1) : val };
    maxC = Math.max(maxC, ci + 1);
  }));
  sh.rows = Math.min(MAX_ROWS, Math.max(200, rows.length + 40)); sh.cols = Math.min(MAX_COLS, Math.max(26, maxC + 4));
  return { sheets: [sh], active: 0 };
}

export class SheetTab {
  constructor({ name, path = null, format = null, book = null }) {
    this.type = 'sheet';
    this.id = uid();
    this.name = name || 'Spreadsheet.xlsx';
    this.path = path;
    this.format = format;
    this.book = book || { sheets: [newSheet('Sheet1')], active: 0 };
    this.calc = new Calculator(this.book);
    this.version = 0; this.savedVersion = 0;
    this.undoStack = []; this.redoStack = [];
    this.sel = { c: 0, r: 0, c2: 0, r2: 0 }; // anchor (c,r) and far corner (c2,r2)
    this.editing = null;
    this.clip = null;
    this.onChange = () => {};
    this.dpr = window.devicePixelRatio || 1;
    this.buildUI();
    this.layoutCols();
    if (this.book.truncated) setTimeout(() => toast('This workbook is very large, so only the first part is shown.', 'warn', 6000), 300);
  }

  get title() { return this.name; }
  get dirty() { return this.version !== this.savedVersion; }
  get sheet() { return this.book.sheets[this.book.active]; }

  // ---------- UI ----------
  buildUI() {
    const colorBtn = (ic, tip, def, apply) => {
      const input = h('input', { type: 'color', value: def, class: 'hidden-input', tabindex: '-1' });
      const bar = h('span', { class: 'cbar', style: { background: def } });
      input.addEventListener('input', () => { bar.style.background = input.value; });
      input.addEventListener('change', () => { bar.style.background = input.value; apply(input.value); });
      const b = h('button', { class: 'tbtn small colorbtn', title: tip, 'aria-label': tip, onclick: () => input.click() }, h('span', { class: 'tic', html: icon(ic) }), bar, input);
      b.addEventListener('mousedown', (e) => e.preventDefault());
      return b;
    };

    this.exportBtn = h('button', { class: 'tbtn', title: 'Save a copy as Excel, CSV, PDF…', onclick: () => this.showExportMenu() }, h('span', { class: 'tic', html: icon('download') }), h('span', { class: 'tlabel' }, 'Save as / Export'), h('span', { class: 'tic caret', html: icon('chevDown', 14) }));
    const fileRow = h('div', { class: 'toolbar' },
      h('div', { class: 'tgroup' },
        h('button', { class: 'tbtn', title: 'Open a spreadsheet (Ctrl+O)', onclick: () => this.onOpenRequest && this.onOpenRequest() }, h('span', { class: 'tic', html: icon('open') }), h('span', { class: 'tlabel' }, 'Open')),
        h('button', { class: 'tbtn', title: 'Save (Ctrl+S)', onclick: () => this.save() }, h('span', { class: 'tic', html: icon('save') }), h('span', { class: 'tlabel' }, 'Save')),
        this.exportBtn,
        h('button', { class: 'tbtn', title: 'Print (Ctrl+P)', onclick: () => this.print() }, h('span', { class: 'tic', html: icon('printer') }), h('span', { class: 'tlabel' }, 'Print'))),
      h('div', { class: 'tgroup' }, tbtn('undo', 'Undo (Ctrl+Z)', () => this.undo()), tbtn('redo', 'Redo (Ctrl+Y)', () => this.redo())));

    this.fmtSel = h('select', { class: 'dd', title: 'Number format', onchange: () => { this.styleSel({ fmt: this.fmtSel.value === 'general' ? null : this.fmtSel.value, dp: this.fmtSel.value === 'number' || this.fmtSel.value === 'currency' ? 2 : null }); this.grid.focus(); } },
      [['general', 'General'], ['number', 'Number'], ['currency', 'Currency (£)'], ['percent', 'Percent'], ['date', 'Date']].map(([v, l]) => h('option', { value: v }, l)));
    this.bBtn = tbtn('bold', 'Bold (Ctrl+B)', () => this.toggleStyle('b'));
    this.iBtn = tbtn('italic', 'Italic (Ctrl+I)', () => this.toggleStyle('i'));
    this.alBtns = { left: tbtn('alignLeft', 'Align left', () => this.styleSel({ al: 'left' })), center: tbtn('alignCenter', 'Align centre', () => this.styleSel({ al: 'center' })), right: tbtn('alignRight', 'Align right', () => this.styleSel({ al: 'right' })) };
    const fmtRow = h('div', { class: 'toolbar fmt' },
      this.fmtSel,
      txtBtn('.0←', 'Fewer decimal places', () => this.changeDp(-1)), txtBtn('.00→', 'More decimal places', () => this.changeDp(1)), sep(),
      this.bBtn, this.iBtn, colorBtn('fontColor', 'Text colour', '#c62828', (v) => this.styleSel({ color: v })), colorBtn('highlighter', 'Fill colour', '#fff2a8', (v) => this.styleSel({ bg: v })),
      txtBtn('No fill', 'Remove fill colour', () => this.styleSel({ bg: null })), sep(),
      this.alBtns.left, this.alBtns.center, this.alBtns.right, sep(),
      h('button', { class: 'btn sm', onclick: (e) => this.showRowsMenu(e.currentTarget) }, 'Rows and columns ▾'),
      h('button', { class: 'btn sm', onclick: (e) => this.showSortMenu(e.currentTarget) }, 'Sort ▾'),
      h('button', { class: 'btn sm', onclick: () => this.autofitSelection() }, 'Fit column width'),
      h('button', { class: 'btn sm', onclick: () => this.showFunctions() }, 'Functions'));

    this.nameBox = h('input', { class: 'namebox', value: 'A1', 'aria-label': 'Cell address', spellcheck: 'false' });
    this.nameBox.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') { this.goTo(this.nameBox.value); this.grid.focus(); } else if (e.key === 'Escape') { this.updateBars(); this.grid.focus(); }
    });
    this.fx = h('input', { class: 'fxinput', placeholder: 'Type a value or a formula such as =SUM(A1:A10)', spellcheck: 'false', 'aria-label': 'Cell contents' });
    this.fx.addEventListener('focus', () => { if (!this.editing) this.startEdit(null, 'bar'); });
    this.fx.addEventListener('input', () => { if (this.editing) this.input.value = this.fx.value; });
    this.fx.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') { e.preventDefault(); this.commitEdit(1, 0); this.grid.focus(); }
      else if (e.key === 'Escape') { this.cancelEdit(); this.grid.focus(); }
    });
    const fxRow = h('div', { class: 'fxrow' }, this.nameBox, h('span', { class: 'fxlabel' }, 'fx'), this.fx);

    // grid
    this.canvas = h('canvas', { class: 'sheet-canvas' });
    this.spacer = h('div', { class: 'sheet-spacer' });
    this.grid = h('div', { class: 'sheet-scroll', tabindex: '0', role: 'grid', 'aria-label': 'Spreadsheet' }, this.spacer);
    this.input = h('textarea', { class: 'cell-input hidden', rows: '1', spellcheck: 'false', 'aria-label': 'Edit cell' });
    this.gridWrap = h('div', { class: 'sheet-wrap' }, this.grid, this.canvas, this.input);

    this.tabsEl = h('div', { class: 'sheet-tabs' });
    this.statEl = h('span', { class: 'sheetstat' });
    this.status = h('div', { class: 'statusbar' }, this.tabsEl, h('div', { class: 'spacer' }), this.statEl);
    this.el = h('div', { class: 'tabview sheet-tab' }, fileRow, fmtRow, fxRow, this.gridWrap, this.status);

    this.ctx = this.canvas.getContext('2d');
    this.grid.addEventListener('scroll', () => { this.hideInputPos(); this.draw(); });
    this.grid.addEventListener('mousedown', (e) => this.onMouseDown(e));
    this.grid.addEventListener('dblclick', (e) => this.onDblClick(e));
    this.grid.addEventListener('contextmenu', (e) => this.onContext(e));
    this.grid.addEventListener('mousemove', (e) => this.onHover(e));
    this.grid.addEventListener('keydown', (e) => this.onGridKey(e));
    this.el.addEventListener('copy', (e) => this.onCopy(e, false));
    this.el.addEventListener('cut', (e) => this.onCopy(e, true));
    this.el.addEventListener('paste', (e) => this.onPaste(e));
    this.input.addEventListener('keydown', (e) => this.onInputKey(e));
    this.input.addEventListener('input', () => { this.fx.value = this.input.value; this.sizeInput(); });
    this.input.addEventListener('blur', () => { if (this.editing && this.editing.src === 'cell' && document.activeElement !== this.fx) this.commitEdit(0, 0); });
    this.ro = new ResizeObserver(() => { this.resizeCanvas(); this.draw(); });
    this.ro.observe(this.grid);
    this.renderTabs();
  }

  // ---------- geometry ----------
  layoutCols() {
    const sh = this.sheet;
    this.colXs = new Array(sh.cols + 1); this.colXs[0] = 0;
    for (let c = 0; c < sh.cols; c++) this.colXs[c + 1] = this.colXs[c] + (sh.colW[c] || DEF_COL_W);
    this.spacer.style.width = HEAD_W + this.colXs[sh.cols] + 'px';
    this.spacer.style.height = HEAD_H + sh.rows * ROW_H + 'px';
  }
  colW(c) { return this.colXs[c + 1] - this.colXs[c]; }
  findCol(x) { let lo = 0, hi = this.sheet.cols - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (this.colXs[m] <= x) lo = m; else hi = m - 1; } return lo; }
  resizeCanvas() {
    this.dpr = window.devicePixelRatio || 1;
    const w = this.grid.clientWidth, hgt = this.grid.clientHeight;
    this.canvas.width = Math.max(1, Math.round(w * this.dpr)); this.canvas.height = Math.max(1, Math.round(hgt * this.dpr));
    this.canvas.style.width = w + 'px'; this.canvas.style.height = hgt + 'px';
  }
  cellRect(c, r) { return { x: HEAD_W + this.colXs[c] - this.grid.scrollLeft, y: HEAD_H + r * ROW_H - this.grid.scrollTop, w: this.colW(c), h: ROW_H }; }
  selRect() { const s = this.sel; return { c1: Math.min(s.c, s.c2), c2: Math.max(s.c, s.c2), r1: Math.min(s.r, s.r2), r2: Math.max(s.r, s.r2) }; }
  usedRange() {
    let maxC = -1, maxR = -1;
    for (const k of Object.keys(this.sheet.cells)) { const c = this.sheet.cells[k]; if (c.v === '' || c.v == null) continue; const a = parseAddr(k); if (a) { maxC = Math.max(maxC, a.c); maxR = Math.max(maxR, a.r); } }
    return { maxC, maxR };
  }

  // ---------- drawing ----------
  cellAt(c, r) { return this.sheet.cells[addr(c, r)]; }
  value(c, r) { return this.calc.get(this.sheet, c, r); }

  draw() {
    const ctx = this.ctx, W = this.grid.clientWidth, H = this.grid.clientHeight, sh = this.sheet;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, H);
    const sl = this.grid.scrollLeft, st = this.grid.scrollTop;
    const c0 = this.findCol(Math.max(0, sl)), r0 = Math.max(0, Math.floor(st / ROW_H));
    let c1 = c0; while (c1 < sh.cols - 1 && HEAD_W + this.colXs[c1 + 1] - sl < W) c1++;
    const r1 = Math.min(sh.rows - 1, Math.floor((st + H - HEAD_H) / ROW_H));
    ctx.font = FONT; ctx.textBaseline = 'middle';
    const sr = this.selRect();

    // fills
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
      const cell = this.cellAt(c, r);
      if (cell && cell.bg) { const q = this.cellRect(c, r); ctx.fillStyle = cell.bg; ctx.fillRect(q.x, q.y, q.w, q.h); }
    }
    // grid lines
    ctx.strokeStyle = '#e3e8ea'; ctx.lineWidth = 1; ctx.beginPath();
    for (let c = c0; c <= c1 + 1; c++) { const x = Math.round(HEAD_W + this.colXs[c] - sl) + 0.5; ctx.moveTo(x, HEAD_H); ctx.lineTo(x, H); }
    for (let r = r0; r <= r1 + 1; r++) { const y = Math.round(HEAD_H + r * ROW_H - st) + 0.5; ctx.moveTo(HEAD_W, y); ctx.lineTo(W, y); }
    ctx.stroke();
    // text
    ctx.save(); ctx.beginPath(); ctx.rect(HEAD_W, HEAD_H, W - HEAD_W, H - HEAD_H); ctx.clip();
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
      const cell = this.cellAt(c, r);
      if (!cell || cell.v === '' || cell.v == null) continue;
      if (this.editing && this.editing.c === c && this.editing.r === r && this.editing.src === 'cell') continue;
      const v = this.value(c, r); const text = displayValue(v, cell);
      if (text === '') continue;
      const q = this.cellRect(c, r);
      ctx.font = (cell.i ? 'italic ' : '') + (cell.b ? '600 ' : '') + FONT.replace(/^13px/, '13px');
      ctx.fillStyle = isErr(v) ? '#c62828' : (cell.color || '#1d2b30');
      const isNum = typeof v === 'number';
      const al = cell.al || (isNum ? 'right' : isErr(v) || typeof v === 'boolean' ? 'center' : 'left');
      const tw = ctx.measureText(text).width;
      let clipW = q.w;
      if (al === 'left' && tw > q.w - 8) { let cc = c + 1; while (clipW < tw + 8 && cc < sh.cols && !(this.cellAt(cc, r) && this.cellAt(cc, r).v !== '' && this.cellAt(cc, r).v != null)) { clipW += this.colW(cc); cc++; } }
      ctx.save(); ctx.beginPath(); ctx.rect(q.x + 1, q.y, clipW - 1, q.h); ctx.clip();
      const tx = al === 'right' ? q.x + q.w - 5 - tw : al === 'center' ? q.x + (q.w - tw) / 2 : q.x + 5;
      ctx.fillText(text, tx, q.y + q.h / 2 + 0.5);
      ctx.restore();
    }
    ctx.restore();
    // selection
    const a = this.cellRect(sr.c1, sr.r1), b = this.cellRect(sr.c2, sr.r2);
    ctx.save(); ctx.beginPath(); ctx.rect(HEAD_W, HEAD_H, W - HEAD_W, H - HEAD_H); ctx.clip();
    if (sr.c1 !== sr.c2 || sr.r1 !== sr.r2) {
      ctx.fillStyle = 'rgba(15,98,110,0.10)'; ctx.fillRect(a.x, a.y, b.x + b.w - a.x, b.y + b.h - a.y);
      ctx.strokeStyle = ACCENT; ctx.lineWidth = 1.5; ctx.strokeRect(a.x + 0.5, a.y + 0.5, b.x + b.w - a.x - 1, b.y + b.h - a.y - 1);
    }
    const ac = this.cellRect(this.sel.c, this.sel.r);
    ctx.strokeStyle = ACCENT; ctx.lineWidth = 2; ctx.strokeRect(ac.x + 1, ac.y + 1, ac.w - 2, ac.h - 2);
    ctx.restore();
    // headers
    ctx.fillStyle = '#f1f4f5'; ctx.fillRect(0, 0, W, HEAD_H); ctx.fillRect(0, 0, HEAD_W, H);
    ctx.font = '600 12px "Segoe UI", system-ui, sans-serif'; ctx.textAlign = 'center';
    for (let c = c0; c <= c1; c++) {
      const x = HEAD_W + this.colXs[c] - sl, w = this.colW(c), on = c >= sr.c1 && c <= sr.c2;
      if (on) { ctx.fillStyle = '#d3e8eb'; ctx.fillRect(x, 0, w, HEAD_H); }
      ctx.fillStyle = on ? ACCENT : '#556870'; ctx.fillText(colName(c), x + w / 2, HEAD_H / 2 + 0.5);
    }
    for (let r = r0; r <= r1; r++) {
      const y = HEAD_H + r * ROW_H - st, on = r >= sr.r1 && r <= sr.r2;
      if (on) { ctx.fillStyle = '#d3e8eb'; ctx.fillRect(0, y, HEAD_W, ROW_H); }
      ctx.fillStyle = on ? ACCENT : '#556870'; ctx.fillText(String(r + 1), HEAD_W / 2, y + ROW_H / 2 + 0.5);
    }
    ctx.textAlign = 'left';
    ctx.strokeStyle = '#c5cfd3'; ctx.lineWidth = 1; ctx.beginPath();
    for (let c = c0; c <= c1 + 1; c++) { const x = Math.round(HEAD_W + this.colXs[c] - sl) + 0.5; ctx.moveTo(x, 0); ctx.lineTo(x, HEAD_H); }
    for (let r = r0; r <= r1 + 1; r++) { const y = Math.round(HEAD_H + r * ROW_H - st) + 0.5; ctx.moveTo(0, y); ctx.lineTo(HEAD_W, y); }
    ctx.moveTo(0, HEAD_H + 0.5); ctx.lineTo(W, HEAD_H + 0.5); ctx.moveTo(HEAD_W + 0.5, 0); ctx.lineTo(HEAD_W + 0.5, H);
    ctx.stroke();
  }

  // ---------- selection & navigation ----------
  setSel(c, r, extend = false) {
    const sh = this.sheet;
    c = Math.max(0, Math.min(MAX_COLS - 1, c)); r = Math.max(0, Math.min(MAX_ROWS - 1, r));
    let grew = false;
    if (r >= sh.rows - 3 && sh.rows < MAX_ROWS) { sh.rows = Math.min(MAX_ROWS, sh.rows + 100); grew = true; }
    if (c >= sh.cols - 2 && sh.cols < MAX_COLS) { sh.cols = Math.min(MAX_COLS, sh.cols + 10); grew = true; }
    if (grew) this.layoutCols();
    c = Math.min(c, sh.cols - 1); r = Math.min(r, sh.rows - 1);
    if (extend) { this.sel.c2 = c; this.sel.r2 = r; } else this.sel = { c, r, c2: c, r2: r };
    this.ensureVisible(extend ? this.sel.c2 : c, extend ? this.sel.r2 : r);
    this.updateBars(); this.draw();
  }
  ensureVisible(c, r) {
    const g = this.grid, q = { x: this.colXs[c], y: r * ROW_H, w: this.colW(c) };
    const vw = g.clientWidth - HEAD_W, vh = g.clientHeight - HEAD_H;
    if (q.x < g.scrollLeft) g.scrollLeft = q.x; else if (q.x + q.w > g.scrollLeft + vw) g.scrollLeft = q.x + q.w - vw + 4;
    if (q.y < g.scrollTop) g.scrollTop = q.y; else if (q.y + ROW_H > g.scrollTop + vh) g.scrollTop = q.y + ROW_H - vh + 4;
  }
  goTo(text) {
    const m = /^\s*\$?([A-Za-z]{1,3})\$?(\d+)(?::\$?([A-Za-z]{1,3})\$?(\d+))?\s*$/.exec(text);
    if (!m) { toast('Type a cell such as B7, or a range such as A1:C9', 'warn'); this.updateBars(); return; }
    this.setSel(colIndex(m[1]), +m[2] - 1);
    if (m[3]) this.setSel(colIndex(m[3]), +m[4] - 1, true);
  }
  updateBars() {
    const s = this.sel, sr = this.selRect();
    this.nameBox.value = sr.c1 === sr.c2 && sr.r1 === sr.r2 ? addr(s.c, s.r) : `${addr(sr.c1, sr.r1)}:${addr(sr.c2, sr.r2)}`;
    if (!this.editing) { this.fx.value = this.rawText(s.c, s.r); }
    const cell = this.cellAt(s.c, s.r) || {};
    this.fmtSel.value = cell.fmt || 'general';
    this.bBtn.classList.toggle('active', !!cell.b); this.iBtn.classList.toggle('active', !!cell.i);
    for (const k of Object.keys(this.alBtns)) this.alBtns[k].classList.toggle('active', cell.al === k);
    // quick stats
    if (sr.c1 !== sr.c2 || sr.r1 !== sr.r2) {
      let n = 0, sum = 0, count = 0;
      for (let r = sr.r1; r <= Math.min(sr.r2, sr.r1 + 20000); r++) for (let c = sr.c1; c <= sr.c2; c++) { const v = this.value(c, r); if (v !== '' && v != null) count++; if (typeof v === 'number') { n++; sum += v; } }
      this.statEl.textContent = n ? `Count: ${count}   Sum: ${formatNumber(sum, 'number', 2).replace(/\.00$/, '')}   Average: ${formatNumber(sum / n, 'number', 2)}` : `Count: ${count}`;
    } else this.statEl.textContent = '';
  }
  rawText(c, r) {
    const cell = this.cellAt(c, r);
    if (!cell || cell.v === '' || cell.v == null) return '';
    if (cell.fmt === 'date' && typeof cell.v === 'number') return serialToDate(cell.v).toLocaleDateString('en-GB', { timeZone: 'UTC' });
    if (cell.fmt === 'percent' && typeof cell.v === 'number') return +(cell.v * 100).toPrecision(12) + '%';
    return String(cell.v);
  }

  // ---------- mouse ----------
  pos(e) { const r = this.grid.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top, inside: e.clientX - r.left < this.grid.clientWidth && e.clientY - r.top < this.grid.clientHeight }; }
  hit(x, y) {
    const sl = this.grid.scrollLeft, st = this.grid.scrollTop;
    if (x < HEAD_W && y < HEAD_H) return { t: 'corner' };
    if (y < HEAD_H) {
      const c = this.findCol(x - HEAD_W + sl);
      const edgeR = HEAD_W + this.colXs[c + 1] - sl, edgeL = HEAD_W + this.colXs[c] - sl;
      if (Math.abs(x - edgeR) <= 4) return { t: 'colEdge', c };
      if (c > 0 && Math.abs(x - edgeL) <= 4) return { t: 'colEdge', c: c - 1 };
      return { t: 'col', c };
    }
    const r = Math.min(this.sheet.rows - 1, Math.floor((y - HEAD_H + st) / ROW_H));
    if (x < HEAD_W) return { t: 'row', r };
    return { t: 'cell', c: this.findCol(x - HEAD_W + sl), r };
  }
  onHover(e) {
    if (this.drag) return;
    const p = this.pos(e); if (!p.inside) { this.grid.style.cursor = 'default'; return; }
    const t = this.hit(p.x, p.y);
    this.grid.style.cursor = t.t === 'colEdge' ? 'col-resize' : t.t === 'cell' ? 'cell' : 'default';
  }
  onMouseDown(e) {
    if (e.button === 2) return;
    const p = this.pos(e); if (!p.inside) return;
    const t = this.hit(p.x, p.y);
    // clicking a cell while typing a formula inserts a reference
    if (this.editing && t.t === 'cell' && this.isRefSlot()) {
      e.preventDefault();
      this.insertRef(addr(t.c, t.r));
      return;
    }
    if (this.editing) this.commitEdit(0, 0);
    this.grid.focus({ preventScroll: true }); e.preventDefault();
    if (t.t === 'colEdge') { this.drag = { kind: 'resize', c: t.c, startX: e.clientX, startW: this.colW(t.c), before: this.dump() }; }
    else if (t.t === 'corner') { const u = this.usedRange(); this.setSel(0, 0); this.setSel(Math.max(0, u.maxC), Math.max(0, u.maxR), true); }
    else if (t.t === 'col') { const base = e.shiftKey ? this.sel.c : t.c; this.sel = { c: base, r: 0, c2: t.c, r2: this.sheet.rows - 1 }; this.drag = { kind: 'cols', base }; this.updateBars(); this.draw(); }
    else if (t.t === 'row') { const base = e.shiftKey ? this.sel.r : t.r; this.sel = { c: 0, r: base, c2: this.sheet.cols - 1, r2: t.r }; this.drag = { kind: 'rows', base }; this.updateBars(); this.draw(); }
    else { this.setSel(t.c, t.r, e.shiftKey); this.drag = { kind: 'cells' }; }
    if (this.drag) {
      const move = (ev) => this.onDrag(ev);
      const up = () => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); this.endDrag(); };
      window.addEventListener('mousemove', move); window.addEventListener('mouseup', up);
    }
  }
  onDrag(e) {
    const d = this.drag; if (!d) return;
    const p = this.pos(e);
    if (d.kind === 'resize') {
      const w = Math.max(MIN_COL_W, Math.round(d.startW + e.clientX - d.startX));
      this.sheet.colW[d.c] = w; this.layoutCols(); this.draw(); return;
    }
    // auto-scroll when dragging past the edge
    const g = this.grid;
    if (p.x > g.clientWidth - 10) g.scrollLeft += 20; else if (p.x < HEAD_W + 10) g.scrollLeft -= 20;
    if (p.y > g.clientHeight - 10) g.scrollTop += 20; else if (p.y < HEAD_H + 10) g.scrollTop -= 20;
    const t = this.hit(Math.max(HEAD_W + 1, Math.min(p.x, g.clientWidth - 1)), Math.max(HEAD_H + 1, Math.min(p.y, g.clientHeight - 1)));
    if (d.kind === 'cells' && t.t === 'cell') { this.sel.c2 = t.c; this.sel.r2 = t.r; this.updateBars(); this.draw(); }
    else if (d.kind === 'cols' && t.t === 'cell') { this.sel.c = d.base; this.sel.c2 = t.c; this.draw(); this.updateBars(); }
    else if (d.kind === 'rows' && t.t === 'cell') { this.sel.r = d.base; this.sel.r2 = t.r; this.draw(); this.updateBars(); }
  }
  endDrag() {
    const d = this.drag; this.drag = null;
    if (d && d.kind === 'resize') { this.undoStack.push(d.before); this.redoStack = []; this.version++; this.onChange(); }
  }
  onDblClick(e) {
    const p = this.pos(e); if (!p.inside) return;
    const t = this.hit(p.x, p.y);
    if (t.t === 'colEdge') { this.autofit(t.c, t.c); return; }
    if (t.t === 'cell') this.startEdit(null, 'cell');
  }
  onContext(e) {
    e.preventDefault();
    const p = this.pos(e); if (!p.inside) return;
    const t = this.hit(p.x, p.y);
    const sr = this.selRect();
    if (t.t === 'cell' && !(t.c >= sr.c1 && t.c <= sr.c2 && t.r >= sr.r1 && t.r <= sr.r2)) this.setSel(t.c, t.r);
    if (t.t === 'col') { this.sel = { c: t.c, r: 0, c2: t.c, r2: this.sheet.rows - 1 }; this.updateBars(); this.draw(); }
    if (t.t === 'row') { this.sel = { c: 0, r: t.r, c2: this.sheet.cols - 1, r2: t.r }; this.updateBars(); this.draw(); }
    popupMenu(pointAnchor(e.clientX, e.clientY), [
      { label: 'Cut', onclick: () => document.execCommand('cut') }, { label: 'Copy', onclick: () => document.execCommand('copy') },
      { label: 'Paste', onclick: () => this.pasteFromClipboard() }, { label: 'Clear contents', onclick: () => this.clearSel() }, '-',
      ...this.rowColItems()]);
  }

  // ---------- keyboard ----------
  onGridKey(e) {
    if (this.editing) return;
    const ctrl = e.ctrlKey || e.metaKey, k = e.key;
    const sr = this.selRect();
    const move = (dc, dr) => {
      let c = e.shiftKey ? this.sel.c2 : this.sel.c, r = e.shiftKey ? this.sel.r2 : this.sel.r;
      if (ctrl) { // jump to the edge of the data block
        const filled = (cc, rr) => { const v = this.cellAt(cc, rr); return v && v.v !== '' && v.v != null; };
        const cur = filled(c, r), nextF = filled(c + dc, r + dr);
        let nc = c + dc, nr = r + dr;
        if (cur && nextF) { while (filled(nc + dc, nr + dr) && nc + dc >= 0 && nr + dr >= 0 && nc < MAX_COLS && nr < MAX_ROWS) { nc += dc; nr += dr; } }
        else { while (!filled(nc, nr) && nc + dc >= 0 && nr + dr >= 0 && nc < this.sheet.cols - 1 && nr < this.sheet.rows - 1) { nc += dc; nr += dr; } }
        c = nc; r = nr;
      } else { c += dc; r += dr; }
      this.setSel(Math.max(0, c), Math.max(0, r), e.shiftKey);
    };
    if (k === 'ArrowDown') { e.preventDefault(); move(0, 1); }
    else if (k === 'ArrowUp') { e.preventDefault(); move(0, -1); }
    else if (k === 'ArrowLeft') { e.preventDefault(); move(-1, 0); }
    else if (k === 'ArrowRight') { e.preventDefault(); move(1, 0); }
    else if (k === 'Tab') { e.preventDefault(); this.setSel(this.sel.c + (e.shiftKey ? -1 : 1), this.sel.r); }
    else if (k === 'Enter') { e.preventDefault(); if (sr.c1 !== sr.c2 || sr.r1 !== sr.r2) { /* move within selection */ let { c, r } = this.sel; r += e.shiftKey ? -1 : 1; if (r > sr.r2) { r = sr.r1; c = c + 1 > sr.c2 ? sr.c1 : c + 1; } if (r < sr.r1) { r = sr.r2; } const keep = { ...this.sel }; this.sel = { ...keep, c, r }; this.updateBars(); this.draw(); } else this.setSel(this.sel.c, this.sel.r + (e.shiftKey ? -1 : 1)); }
    else if (k === 'F2') { e.preventDefault(); this.startEdit(null, 'cell'); }
    else if (k === 'Delete' || k === 'Backspace') { e.preventDefault(); this.clearSel(); }
    else if (k === 'Home') { e.preventDefault(); this.setSel(ctrl ? 0 : 0, ctrl ? 0 : this.sel.r, e.shiftKey); }
    else if (k === 'End' && ctrl) { e.preventDefault(); const u = this.usedRange(); this.setSel(Math.max(0, u.maxC), Math.max(0, u.maxR)); }
    else if (k === 'PageDown') { e.preventDefault(); const n = Math.floor((this.grid.clientHeight - HEAD_H) / ROW_H) - 1; this.setSel(this.sel.c, this.sel.r + n, e.shiftKey); }
    else if (k === 'PageUp') { e.preventDefault(); const n = Math.floor((this.grid.clientHeight - HEAD_H) / ROW_H) - 1; this.setSel(this.sel.c, Math.max(0, this.sel.r - n), e.shiftKey); }
    else if (ctrl && k.toLowerCase() === 'a') { e.preventDefault(); const u = this.usedRange(); this.setSel(0, 0); this.setSel(Math.max(0, u.maxC), Math.max(0, u.maxR), true); }
    else if (ctrl && k.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? this.redo() : this.undo(); }
    else if (ctrl && k.toLowerCase() === 'y') { e.preventDefault(); this.redo(); }
    else if (ctrl && k.toLowerCase() === 'b') { e.preventDefault(); this.toggleStyle('b'); }
    else if (ctrl && k.toLowerCase() === 'i') { e.preventDefault(); this.toggleStyle('i'); }
    else if (ctrl && k.toLowerCase() === 'd') { e.preventDefault(); this.fill('down'); }
    else if (ctrl && k.toLowerCase() === 'r') { e.preventDefault(); this.fill('right'); }
    else if (!ctrl && !e.altKey && k.length === 1) { e.preventDefault(); this.startEdit(k, 'cell'); }
  }
  onKeydown(e) {
    const ctrl = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
    if (ctrl && k === 'p') { e.preventDefault(); this.print(); return true; }
    return false;
  }

  // ---------- editing ----------
  isRefSlot() {
    if (!this.editing || this.editing.src !== 'cell') return false;
    const v = this.input.value; const pos = this.input.selectionStart;
    if (v[0] !== '=') return false;
    const before = v.slice(0, pos).replace(/\s+$/, '');
    return before === '=' || /[-+*/^&=<>(,:]$/.test(before);
  }
  insertRef(a) {
    const i = this.input, s = i.selectionStart, e = i.selectionEnd;
    i.value = i.value.slice(0, s) + a + i.value.slice(e);
    i.selectionStart = i.selectionEnd = s + a.length;
    this.fx.value = i.value; i.focus(); this.sizeInput();
  }
  startEdit(initial, src) {
    if (this.editing) return;
    const { c, r } = this.sel;
    const text = initial !== null ? initial : this.rawText(c, r);
    this.editing = { c, r, src: src === 'bar' ? 'bar' : 'cell', orig: this.rawText(c, r) };
    this.input.value = text;
    if (src === 'bar') { this.fx.value = text; this.input.classList.add('hidden'); return; }
    this.positionInput();
    this.input.classList.remove('hidden'); this.input.focus();
    this.input.selectionStart = this.input.selectionEnd = text.length;
    this.fx.value = text; this.draw();
  }
  positionInput() {
    const q = this.cellRect(this.editing.c, this.editing.r);
    const s = this.input.style;
    s.left = q.x + 'px'; s.top = q.y + 'px'; s.minWidth = q.w + 'px'; s.height = q.h + 'px';
    this.sizeInput();
  }
  sizeInput() {
    if (!this.editing) return;
    const i = this.input; i.style.width = '0px';
    const maxW = this.grid.clientWidth - parseFloat(i.style.left || 0) - 4;
    i.style.width = Math.min(maxW, Math.max(parseFloat(i.style.minWidth) || 60, i.scrollWidth + 12)) + 'px';
  }
  hideInputPos() { if (this.editing && this.editing.src === 'cell') this.positionInput(); }
  onInputKey(e) {
    e.stopPropagation();
    if (e.key === 'Enter' && !e.altKey) { e.preventDefault(); this.commitEdit(e.shiftKey ? -1 : 1, 0, 'row'); this.grid.focus(); }
    else if (e.key === 'Tab') { e.preventDefault(); this.commitEdit(e.shiftKey ? -1 : 1, 0, 'col'); this.grid.focus(); }
    else if (e.key === 'Escape') { e.preventDefault(); this.cancelEdit(); this.grid.focus(); }
    else if (e.key === 'Enter' && e.altKey) { const i = this.input, s = i.selectionStart; i.value = i.value.slice(0, s) + '\n' + i.value.slice(i.selectionEnd); i.selectionStart = i.selectionEnd = s + 1; }
  }
  cancelEdit() {
    if (!this.editing) return;
    this.editing = null; this.input.classList.add('hidden'); this.updateBars(); this.draw();
  }
  commitEdit(step = 0, stepC = 0, axis = 'row') {
    const ed = this.editing; if (!ed) return;
    const text = ed.src === 'bar' ? this.fx.value : this.input.value;
    this.editing = null; this.input.classList.add('hidden');
    if (text !== ed.orig) this.setCellText(ed.c, ed.r, text);
    if (step) { if (axis === 'col') this.setSel(ed.c + step, ed.r); else this.setSel(ed.c, ed.r + step); }
    else { this.updateBars(); this.draw(); }
  }
  setCellText(c, r, text) {
    this.mutate(() => {
      const k = addr(c, r), cells = this.sheet.cells;
      const old = cells[k] || {};
      let v = parseInput(text), fmt = old.fmt, dp = old.dp;
      const d = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text.trim());
      if (d && +d[2] >= 1 && +d[2] <= 12 && +d[1] >= 1 && +d[1] <= 31) { v = dateToSerial(new Date(+d[3], +d[2] - 1, +d[1])); fmt = 'date'; }
      else if (typeof v === 'number' && /%$/.test(text.trim()) && !fmt) { fmt = 'percent'; dp = 0; }
      else if (typeof v === 'number' && /^£/.test(text.trim()) && !fmt) { fmt = 'currency'; dp = 2; }
      const next = { ...old, v }; if (fmt) next.fmt = fmt; if (dp != null) next.dp = dp;
      if (v === '' && !Object.keys(next).some((x) => x !== 'v')) delete cells[k]; else cells[k] = next;
    });
  }

  // ---------- history ----------
  dump() { return JSON.stringify({ sheets: this.book.sheets, active: this.book.active }); }
  load(json) {
    const d = JSON.parse(json);
    this.book.sheets = d.sheets; this.book.active = Math.min(d.active, d.sheets.length - 1);
    this.calc.invalidate(); this.layoutCols(); this.renderTabs();
    this.sel = { c: Math.min(this.sel.c, this.sheet.cols - 1), r: Math.min(this.sel.r, this.sheet.rows - 1), c2: Math.min(this.sel.c2, this.sheet.cols - 1), r2: Math.min(this.sel.r2, this.sheet.rows - 1) };
    this.updateBars(); this.draw();
  }
  mutate(fn) {
    const before = this.dump();
    fn();
    this.undoStack.push(before);
    let total = this.undoStack.reduce((s, x) => s + x.length, 0);
    while (this.undoStack.length > 100 || (total > 60e6 && this.undoStack.length > 5)) { total -= this.undoStack.shift().length; }
    this.redoStack = [];
    this.version++; this.calc.invalidate(); this.updateBars(); this.draw(); this.onChange();
  }
  undo() { if (this.editing) return; if (!this.undoStack.length) return; this.redoStack.push(this.dump()); this.load(this.undoStack.pop()); this.version--; this.onChange(); }
  redo() { if (this.editing) return; if (!this.redoStack.length) return; this.undoStack.push(this.dump()); this.load(this.redoStack.pop()); this.version++; this.onChange(); }

  // ---------- editing operations ----------
  eachSel(fn) { const s = this.selRect(); const u = this.usedRange(); const r2 = s.r2 >= this.sheet.rows - 1 ? Math.max(u.maxR, 0) : s.r2; const c2 = s.c2 >= this.sheet.cols - 1 ? Math.max(u.maxC, 0) : s.c2; for (let r = s.r1; r <= r2; r++) for (let c = s.c1; c <= c2; c++) fn(c, r); }
  clearSel() {
    this.mutate(() => this.eachSel((c, r) => { const k = addr(c, r), cell = this.sheet.cells[k]; if (!cell) return; const { v, ...rest } = cell; if (Object.keys(rest).length) this.sheet.cells[k] = { v: '', ...rest }; else delete this.sheet.cells[k]; }));
  }
  styleSel(patch) {
    const s = this.selRect(); const rows = s.r2 - s.r1 + 1, cols = s.c2 - s.c1 + 1;
    if (rows * cols > 200000) { toast('That is a lot of cells. Select fewer and try again.', 'warn'); return; }
    this.mutate(() => {
      for (let r = s.r1; r <= s.r2; r++) for (let c = s.c1; c <= s.c2; c++) {
        const k = addr(c, r); const cell = { ...(this.sheet.cells[k] || { v: '' }) };
        for (const [p, v] of Object.entries(patch)) { if (v === null || v === undefined || v === false) delete cell[p]; else cell[p] = v; }
        if (cell.v === '' && Object.keys(cell).length === 1) delete this.sheet.cells[k]; else this.sheet.cells[k] = cell;
      }
    });
  }
  toggleStyle(p) { const cell = this.cellAt(this.sel.c, this.sel.r) || {}; this.styleSel({ [p]: cell[p] ? null : 1 }); }
  changeDp(d) {
    const cell = this.cellAt(this.sel.c, this.sel.r) || {};
    const fmt = cell.fmt && cell.fmt !== 'general' ? cell.fmt : 'number';
    const cur = cell.dp != null ? cell.dp : (fmt === 'percent' ? 0 : 2);
    this.styleSel({ fmt, dp: Math.max(0, Math.min(10, cur + d)) });
    this.fmtSel.value = fmt;
  }
  fill(dir) {
    const s = this.selRect();
    this.mutate(() => {
      if (dir === 'down') {
        const r1 = s.r1, r2 = s.r1 === s.r2 ? s.r1 : s.r2;
        if (s.r1 === s.r2) { if (s.r1 === 0) return; for (let c = s.c1; c <= s.c2; c++) this.copyCell(c, s.r1 - 1, c, s.r1, 0, 1); }
        else for (let c = s.c1; c <= s.c2; c++) for (let r = r1 + 1; r <= r2; r++) this.copyCell(c, r1, c, r, 0, r - r1);
      } else {
        if (s.c1 === s.c2) { if (s.c1 === 0) return; for (let r = s.r1; r <= s.r2; r++) this.copyCell(s.c1 - 1, r, s.c1, r, 1, 0); }
        else for (let r = s.r1; r <= s.r2; r++) for (let c = s.c1 + 1; c <= s.c2; c++) this.copyCell(s.c1, r, c, r, c - s.c1, 0);
      }
    });
  }
  copyCell(sc, sr, dc, dr, shiftC, shiftR) {
    const src = this.sheet.cells[addr(sc, sr)]; const k = addr(dc, dr);
    if (!src) { delete this.sheet.cells[k]; return; }
    const cp = { ...src }; if (typeof cp.v === 'string' && cp.v[0] === '=') cp.v = shiftFormula(cp.v, shiftC, shiftR);
    this.sheet.cells[k] = cp;
  }

  // ---------- clipboard ----------
  onCopy(e, cut) {
    if (this.editing || e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    e.preventDefault();
    const s = this.selRect(); const u = this.usedRange();
    const r2 = s.r2 >= this.sheet.rows - 1 ? Math.max(u.maxR, s.r1) : s.r2, c2 = s.c2 >= this.sheet.cols - 1 ? Math.max(u.maxC, s.c1) : s.c2;
    const rows = [], cells = [];
    for (let r = s.r1; r <= r2; r++) {
      const line = [], cl = [];
      for (let c = s.c1; c <= c2; c++) { line.push(displayValue(this.value(c, r), this.cellAt(c, r)).replace(/[\t\r\n]+/g, ' ')); const cell = this.cellAt(c, r); cl.push(cell ? { ...cell } : null); }
      rows.push(line.join('\t')); cells.push(cl);
    }
    const text = rows.join('\r\n');
    e.clipboardData.setData('text/plain', text);
    this.clip = { text, cells, c: s.c1, r: s.r1 };
    if (cut) this.clearSel();
  }
  onPaste(e) {
    if (this.editing || e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    e.preventDefault();
    this.pasteText(e.clipboardData.getData('text/plain'));
  }
  async pasteFromClipboard() { try { this.pasteText(await navigator.clipboard.readText()); } catch { toast('Use Ctrl+V to paste', 'info'); } }
  pasteText(text) {
    if (!text) return;
    const s = this.selRect();
    if (this.clip && this.clip.text === text) { // our own copy: keep formulas and formatting
      const { cells, c, r } = this.clip;
      this.mutate(() => cells.forEach((row, ri) => row.forEach((cell, ci) => {
        const k = addr(s.c1 + ci, s.r1 + ri);
        if (!cell) { delete this.sheet.cells[k]; return; }
        const cp = { ...cell }; if (typeof cp.v === 'string' && cp.v[0] === '=') cp.v = shiftFormula(cp.v, s.c1 - c, s.r1 - r);
        this.sheet.cells[k] = cp;
      })));
      this.sel = { c: s.c1, r: s.r1, c2: s.c1 + cells[0].length - 1, r2: s.r1 + cells.length - 1 };
    } else {
      const rows = text.replace(/\r\n$/, '').split(/\r?\n/).map((l) => l.split('\t'));
      this.mutate(() => rows.forEach((row, ri) => row.forEach((t, ci) => {
        const k = addr(s.c1 + ci, s.r1 + ri); const old = this.sheet.cells[k] || {};
        const v = parseInput(t); const next = { ...old, v };
        if (v === '' && Object.keys(next).length === 1) delete this.sheet.cells[k]; else this.sheet.cells[k] = next;
      })));
      this.sel = { c: s.c1, r: s.r1, c2: s.c1 + Math.max(...rows.map((r) => r.length)) - 1, r2: s.r1 + rows.length - 1 };
    }
    this.ensureSize(this.sel.c2, this.sel.r2);
    this.updateBars(); this.draw();
  }
  ensureSize(c, r) { const sh = this.sheet; if (r >= sh.rows) sh.rows = Math.min(MAX_ROWS, r + 50); if (c >= sh.cols) sh.cols = Math.min(MAX_COLS, c + 5); this.layoutCols(); }

  // ---------- rows, columns, sorting ----------
  rowColItems() {
    const s = this.selRect(); const nr = s.r2 - s.r1 + 1, nc = s.c2 - s.c1 + 1;
    return [
      { label: `Insert ${nr} row${nr > 1 ? 's' : ''} above`, onclick: () => this.insertDelete('row', s.r1, nr) },
      { label: `Insert ${nc} column${nc > 1 ? 's' : ''} to the left`, onclick: () => this.insertDelete('col', s.c1, nc) },
      { label: `Delete ${nr} row${nr > 1 ? 's' : ''}`, onclick: () => this.insertDelete('row', s.r1, -nr) },
      { label: `Delete ${nc} column${nc > 1 ? 's' : ''}`, onclick: () => this.insertDelete('col', s.c1, -nc) }];
  }
  showRowsMenu(anchor) { popupMenu(anchor, this.rowColItems()); }
  // Insert (delta > 0) or delete (delta < 0) rows/columns, fixing every formula that points at the moved cells.
  insertDelete(axis, index, delta) {
    this.mutate(() => {
      const sh = this.sheet, cells = {};
      for (const [k, cell] of Object.entries(sh.cells)) {
        const a = parseAddr(k); let { c, r } = a;
        const idx = axis === 'row' ? r : c;
        if (delta < 0 && idx >= index && idx < index - delta) continue; // deleted
        if (idx >= index) { if (axis === 'row') r += delta; else c += delta; }
        cells[addr(c, r)] = cell;
      }
      sh.cells = cells;
      if (axis === 'col') {
        const w = {}; for (const [i, v] of Object.entries(sh.colW)) { let n = +i; if (delta < 0 && n >= index && n < index - delta) continue; if (n >= index) n += delta; w[n] = v; } sh.colW = w;
        sh.cols = Math.min(MAX_COLS, Math.max(26, sh.cols + (delta > 0 ? delta : 0)));
      } else sh.rows = Math.min(MAX_ROWS, Math.max(200, sh.rows + (delta > 0 ? delta : 0)));
      for (const s of this.book.sheets) for (const cell of Object.values(s.cells)) if (typeof cell.v === 'string' && cell.v[0] === '=') cell.v = adjustRefs(cell.v, sh.name, s.name, axis, index, delta);
      this.layoutCols();
    });
  }
  showSortMenu(anchor) {
    popupMenu(anchor, [{ label: 'Sort A to Z by this column', note: 'Sorts the table that contains the selected cell', onclick: () => this.sortBy(true) }, { label: 'Sort Z to A by this column', onclick: () => this.sortBy(false) }]);
  }
  sortBy(asc) {
    const sr = this.selRect(); const col = this.sel.c; const u = this.usedRange();
    if (u.maxR < 0) return;
    let r1 = sr.r1, r2 = sr.r2, c1 = sr.c1, c2 = sr.c2;
    if (r1 === r2 && c1 === c2) { r1 = 0; r2 = u.maxR; c1 = 0; c2 = u.maxC; }
    else if (sr.r2 >= this.sheet.rows - 1) { r1 = 0; r2 = u.maxR; }
    const text = (r, c) => { const v = this.cellAt(c, r); return v && typeof v.v === 'string' && v.v[0] !== '=' && v.v !== '' ; };
    const hasNum = (c) => { for (let r = r1 + 1; r <= r2; r++) if (typeof this.value(c, r) === 'number') return true; return false; };
    let start = r1;
    if (r1 === 0 || (sr.r1 === sr.r2 && sr.c1 === sr.c2)) { let allText = true; for (let c = c1; c <= c2; c++) if (!text(r1, c) && this.cellAt(c, r1)) allText = false; if (allText && this.cellAt(c1, r1) && hasNum(col)) start = r1 + 1; }
    const rows = []; for (let r = start; r <= r2; r++) rows.push(r);
    const key = (r) => this.value(col, r);
    const cmpv = (a, b) => { const ea = a === '' || a == null, eb = b === '' || b == null; if (ea || eb) return ea === eb ? 0 : ea ? 1 : -1; if (typeof a === 'number' && typeof b === 'number') return a - b; if (typeof a === 'number') return -1; if (typeof b === 'number') return 1; return String(a).localeCompare(String(b), undefined, { sensitivity: 'base', numeric: true }); };
    const order = rows.slice().sort((x, y) => { const d = cmpv(key(x), key(y)); const blankX = key(x) === '' || key(x) == null, blankY = key(y) === '' || key(y) == null; if (blankX || blankY) return d; return asc ? d : -d; });
    this.mutate(() => {
      const snap = {}; for (const r of rows) for (let c = c1; c <= c2; c++) snap[addr(c, r)] = this.sheet.cells[addr(c, r)];
      order.forEach((from, i) => { const to = rows[i]; for (let c = c1; c <= c2; c++) { const src = snap[addr(c, from)]; const k = addr(c, to); if (!src) { delete this.sheet.cells[k]; continue; } const cp = { ...src }; if (typeof cp.v === 'string' && cp.v[0] === '=') cp.v = shiftFormula(cp.v, 0, to - from); this.sheet.cells[k] = cp; } });
    });
  }
  autofitSelection() { const s = this.selRect(); this.autofit(s.c1, Math.min(s.c2, s.c1 + 100)); }
  autofit(c1, c2) {
    const ctx = this.ctx; ctx.font = FONT;
    this.mutate(() => {
      for (let c = c1; c <= c2; c++) {
        let w = 0;
        for (const k of Object.keys(this.sheet.cells)) { const a = parseAddr(k); if (!a || a.c !== c) continue; const cell = this.sheet.cells[k]; const t = displayValue(this.calc.get(this.sheet, a.c, a.r), cell); if (t) w = Math.max(w, ctx.measureText(t).width); }
        this.sheet.colW[c] = Math.max(MIN_COL_W, Math.min(500, Math.ceil(w) + 16));
      }
      this.layoutCols();
    });
  }
  showFunctions() {
    const list = 'SUM, AVERAGE, MEDIAN, MIN, MAX, COUNT, COUNTA, PRODUCT, ABS, SQRT, POWER, MOD, INT, ROUND, ROUNDUP, ROUNDDOWN, PI, RAND, IF, IFERROR, AND, OR, NOT, SUMIF, COUNTIF, AVERAGEIF, VLOOKUP, INDEX, MATCH, CONCAT, LEN, UPPER, LOWER, TRIM, LEFT, RIGHT, MID, TEXT, VALUE, TODAY, NOW, ISNUMBER, ISBLANK, ISERROR, ROW, COLUMN';
    modal({ title: 'Functions you can use', width: 560, body: [h('p', { class: 'modal-text' }, 'Start a cell with = to write a formula. For example:'), h('ul', { class: 'modal-list' }, ['=A1+B1', '=SUM(B2:B20)', '=IF(C2>100,"High","Low")', '=VLOOKUP("pear",A1:C9,2,FALSE)', "='Sheet2'!A1*2"].map((x) => h('li', {}, h('code', {}, x)))), h('p', { class: 'modal-text' }, list)], buttons: [{ label: 'Close', value: true, primary: true }] });
  }

  // ---------- sheets (tabs along the bottom) ----------
  renderTabs() {
    this.tabsEl.replaceChildren(...this.book.sheets.map((s, i) => h('button', {
      class: 'stab' + (i === this.book.active ? ' active' : ''), title: 'Right-click for more', onclick: () => this.switchSheet(i), ondblclick: () => this.renameSheet(i),
      oncontextmenu: (e) => { e.preventDefault(); this.switchSheet(i); popupMenu(pointAnchor(e.clientX, e.clientY), [{ label: 'Rename…', onclick: () => this.renameSheet(i) }, { label: 'Duplicate', onclick: () => this.duplicateSheet(i) }, { label: 'Delete', onclick: () => this.deleteSheet(i) }]); }
    }, s.name)), h('button', { class: 'stab add', title: 'Add a sheet', 'aria-label': 'Add a sheet', onclick: () => this.addSheet() }, '+'));
  }
  switchSheet(i) {
    if (this.editing) this.commitEdit(0, 0);
    this.book.active = i; this.sel = { c: 0, r: 0, c2: 0, r2: 0 };
    this.layoutCols(); this.grid.scrollLeft = 0; this.grid.scrollTop = 0; this.renderTabs(); this.updateBars(); this.draw();
  }
  uniqueName(base) { let n = base, i = 2; while (this.book.sheets.some((s) => s.name.toLowerCase() === n.toLowerCase())) n = `${base} ${i++}`; return n; }
  addSheet() { this.mutate(() => { this.book.sheets.push(newSheet(this.uniqueName('Sheet' + (this.book.sheets.length + 1)))); this.book.active = this.book.sheets.length - 1; }); this.switchSheet(this.book.active); }
  duplicateSheet(i) { this.mutate(() => { const c = JSON.parse(JSON.stringify(this.book.sheets[i])); c.name = this.uniqueName(c.name + ' copy'); this.book.sheets.splice(i + 1, 0, c); this.book.active = i + 1; }); this.switchSheet(this.book.active); }
  async deleteSheet(i) {
    if (this.book.sheets.length < 2) { toast('A workbook needs at least one sheet.', 'warn'); return; }
    if (!(await confirmBox('Delete sheet?', `Delete "${this.book.sheets[i].name}" and everything on it?`, 'Delete', true))) return;
    this.mutate(() => { this.book.sheets.splice(i, 1); this.book.active = Math.min(this.book.active, this.book.sheets.length - 1); });
    this.switchSheet(this.book.active);
  }
  async renameSheet(i) {
    const old = this.book.sheets[i].name;
    const n = await promptText('Rename sheet', 'Sheet name', old);
    if (n === null) return;
    const name = n.trim().replace(/[\\/?*[\]:']/g, '').slice(0, 31);
    if (!name || name === old) return;
    if (this.book.sheets.some((s, j) => j !== i && s.name.toLowerCase() === name.toLowerCase())) { toast('There is already a sheet with that name.', 'warn'); return; }
    this.mutate(() => {
      this.book.sheets[i].name = name;
      const esc = old.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const re = new RegExp(`(^|[^A-Za-z0-9_.'])(?:'${esc}'|${esc})!`, 'gi');
      for (const s of this.book.sheets) for (const cell of Object.values(s.cells)) if (typeof cell.v === 'string' && cell.v[0] === '=') cell.v = cell.v.replace(re, `$1'${name}'!`);
    });
    this.renderTabs();
  }

  // ---------- export / save ----------
  exportBook() {
    const sheets = JSON.parse(JSON.stringify(this.book.sheets));
    sheets.forEach((s, i) => {
      for (const [k, cell] of Object.entries(s.cells)) {
        if (typeof cell.v === 'string' && cell.v[0] === '=') {
          const a = parseAddr(k); const v = this.calc.get(this.book.sheets[i], a.c, a.r);
          cell.r = isErr(v) ? { error: v.code } : v === '' ? 0 : v;
        }
      }
    });
    return { sheets };
  }
  toCsv() {
    const u = this.usedRange(); const lines = [];
    for (let r = 0; r <= u.maxR; r++) {
      const row = [];
      for (let c = 0; c <= u.maxC; c++) { const v = this.value(c, r); row.push(csvQuote(isErr(v) ? v.code : typeof v === 'boolean' ? (v ? 'TRUE' : 'FALSE') : v === '' || v == null ? '' : String(v))); }
      lines.push(row.join(','));
    }
    return '﻿' + lines.join('\r\n');
  }
  toHtml(forPage = false) {
    const parts = this.book.sheets.map((sh) => {
      let maxC = -1, maxR = -1;
      for (const k of Object.keys(sh.cells)) { const c = sh.cells[k]; if (c.v === '' && !c.bg) continue; const a = parseAddr(k); maxC = Math.max(maxC, a.c); maxR = Math.max(maxR, a.r); }
      let rows = '';
      for (let r = 0; r <= maxR; r++) {
        let tds = '';
        for (let c = 0; c <= maxC; c++) {
          const cell = sh.cells[addr(c, r)] || {}; const v = this.calc.get(sh, c, r);
          const al = cell.al || (typeof v === 'number' ? 'right' : 'left');
          const st = `text-align:${al};${cell.b ? 'font-weight:600;' : ''}${cell.i ? 'font-style:italic;' : ''}${cell.color ? `color:${cell.color};` : ''}${cell.bg ? `background:${cell.bg};` : ''}width:${sh.colW[c] || DEF_COL_W}px`;
          tds += `<td style="${st}">${escapeHtml(displayValue(v, cell))}</td>`;
        }
        rows += `<tr>${tds}</tr>`;
      }
      return { html: `<section class="sh"><h2>${escapeHtml(sh.name)}</h2><table>${rows}</table></section>`, wide: maxC > 6 };
    });
    const css = `body{font:12px "Segoe UI",Arial,sans-serif;color:#1d2b30;margin:${forPage ? '0' : '24px'}} h2{font-size:14px;margin:0 0 8px} table{border-collapse:collapse;table-layout:fixed} td{border:1px solid #cfd8dc;padding:3px 6px;height:18px;overflow:hidden;white-space:pre-wrap;word-break:break-word} .sh{page-break-after:always;margin-bottom:24px} .sh:last-child{page-break-after:auto}`;
    return { html: `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(stripExt(this.name))}</title><style>${css}</style></head><body>${parts.map((p) => p.html).join('')}</body></html>`, wide: parts.some((p) => p.wide) };
  }
  async serialize(fmt) {
    if (fmt === 'xlsx') return await window.folio.exportXlsx({ book: this.exportBook() });
    if (fmt === 'csv') return new TextEncoder().encode(this.toCsv());
    if (fmt === 'html') return new TextEncoder().encode(this.toHtml().html);
    if (fmt === 'pdf') { const { html, wide } = this.toHtml(true); return await window.folio.htmlToPdf({ html, landscape: wide }); }
    throw new Error('Unknown format');
  }
  busy(on) {
    if (!this._busyEl) { this._busyEl = h('div', { class: 'busy hidden' }, h('div', { class: 'spinner' }), h('span', { class: 'busytext' }, 'Working…')); this.el.append(this._busyEl); }
    this._busyEl.classList.toggle('hidden', !on);
  }
  showExportMenu() {
    popupMenu(this.exportBtn, Object.entries(SHEET_FORMATS).map(([k, f]) => ({ label: `Save as ${f.label} (.${f.ext})…`, note: f.note, icon: 'fileText', onclick: () => this.exportAs(k) })));
  }
  async writeTo(p, fmt) {
    if (this.editing) this.commitEdit(0, 0);
    this.busy(true);
    try {
      const bytes = await this.serialize(fmt);
      await window.folio.saveToPath({ bytes, filePath: p });
      return true;
    } finally { this.busy(false); }
  }
  async exportAs(fmt) {
    const f = SHEET_FORMATS[fmt];
    let p = await window.folio.askSavePath({ title: 'Save as ' + f.label, defaultPath: stripExt(this.name) + '.' + f.ext, filters: [{ name: f.label, extensions: [f.ext] }] });
    if (!p) return false;
    if (!p.toLowerCase().endsWith('.' + f.ext)) p += '.' + f.ext;
    try {
      await this.writeTo(p, fmt);
      if (fmt === 'xlsx' || fmt === 'csv') { this.path = p; this.format = fmt; this.name = baseName(p); this.savedVersion = this.version; this.onChange(); }
      toast(`Saved ${baseName(p)}`, 'success'); return true;
    } catch (e) { console.error(e); toast('Could not save: ' + (e.message || e), 'error', 6000); return false; }
  }
  async save(saveAs = false) {
    if (!saveAs && this.path && (this.format === 'xlsx' || this.format === 'csv')) {
      try {
        await this.writeTo(this.path, this.format);
        this.savedVersion = this.version; this.onChange();
        toast('Saved ' + this.name + (this.format === 'csv' && this.book.sheets.length > 1 ? ' (current sheet only; use Excel format to keep every sheet)' : ''), 'success'); return true;
      } catch (e) { toast('Could not save: ' + (e.message || e), 'error', 6000); return false; }
    }
    return this.saveAsDialog();
  }
  async saveAsDialog() {
    let p = await window.folio.askSavePath({ title: 'Save spreadsheet', defaultPath: stripExt(this.name) + '.xlsx', filters: Object.entries(SHEET_FORMATS).map(([k, f]) => ({ name: `${f.label} (.${k})`, extensions: [k] })) });
    if (!p) return false;
    let ext = (p.match(/\.([a-z0-9]+)$/i) || [])[1]?.toLowerCase();
    if (!ext || !SHEET_FORMATS[ext]) { ext = 'xlsx'; p += '.xlsx'; }
    try {
      await this.writeTo(p, ext);
      if (ext === 'xlsx' || ext === 'csv') { this.path = p; this.format = ext; this.name = baseName(p); this.savedVersion = this.version; this.onChange(); }
      toast(`Saved ${baseName(p)}`, 'success'); return true;
    } catch (e) { console.error(e); toast('Could not save: ' + (e.message || e), 'error', 6000); return false; }
  }
  async print() {
    try { const { html, wide } = this.toHtml(true); await printDialog({ title: 'Print: ' + (this.name || 'Sheet'), canLayout: true, orientation: wide ? 'landscape' : 'portrait', getPdf: async ({ orientation }) => window.folio.htmlToPdf({ html, landscape: orientation === 'landscape' }) }); } catch (e) { toast('Could not print: ' + e.message, 'error'); }
  }

  // ---------- lifecycle ----------
  snapshot() { return null; }
  onShow() { this.resizeCanvas(); this.layoutCols(); this.draw(); this.updateBars(); setTimeout(() => this.grid.focus({ preventScroll: true }), 0); }
  onHide() { if (this.editing) this.commitEdit(0, 0); }
  onResize() { this.resizeCanvas(); this.draw(); }
  destroy() { this.ro.disconnect(); this.el.remove(); }
}
