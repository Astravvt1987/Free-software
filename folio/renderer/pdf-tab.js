// PDF tab: viewer, annotation editor, page organiser.
import * as pdfjsLib from './vendor/pdf.min.mjs';
import { h, toast, modal, promptText, confirmBox, uid, clamp, baseName, stripExt, tick } from './util.js';
import { icon } from './icons.js';
import { bakeAnnotations } from './pdf-bake.js';

const VENDOR = new URL('./vendor/', import.meta.url).href;
pdfjsLib.GlobalWorkerOptions.workerSrc = VENDOR + 'pdf.worker.min.mjs';
const PL = () => globalThis.PDFLib;
const SVGNS = 'http://www.w3.org/2000/svg';

const TOOLS = [
  { id: 'select', label: 'Select', icon: 'pointer', tip: 'Select, move and resize (V)' },
  { id: 'text', label: 'Text', icon: 'type', tip: 'Add text (T)' },
  { id: 'highlight', label: 'Highlight', icon: 'highlighter', tip: 'Highlight an area (H)' },
  { id: 'rect', label: 'Box', icon: 'square', tip: 'Draw a box (R)' },
  { id: 'whiteout', label: 'Whiteout', icon: 'eraser', tip: 'Cover content with white (W)' },
  { id: 'draw', label: 'Draw', icon: 'pencil', tip: 'Freehand drawing (D)' },
  { id: 'image', label: 'Image', icon: 'image', tip: 'Insert a picture' },
  { id: 'sign', label: 'Sign', icon: 'sign', tip: 'Draw your signature' }
];
const TEXT_SIZES = [8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 32, 36, 48, 72];
const STROKE_SIZES = [1, 2, 3, 4, 6, 8, 12];
const ZOOMS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3];
const CSS_FONT = { Helvetica: 'Arial, Helvetica, sans-serif', Times: "'Times New Roman', Times, serif", Courier: "'Courier New', Courier, monospace" };

const btn = (ic, label, tip, onclick, cls = '') =>
  h('button', { class: 'tbtn ' + cls, title: tip, 'aria-label': tip || label, onclick },
    h('span', { class: 'tic', html: icon(ic) }), label ? h('span', { class: 'tlabel' }, label) : null);

function svgEl(tag, attrs) {
  const e = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs || {})) e.setAttribute(k, v);
  return e;
}

export function parseRanges(str, n) {
  const out = [];
  for (const part of String(str).split(',')) {
    const t = part.trim();
    if (!t) continue;
    const m = /^(\d+)\s*(?:-\s*(\d+))?$/.exec(t);
    if (!m) return null;
    let a = +m[1], b = m[2] ? +m[2] : a;
    if (a < 1 || b < 1 || a > n || b > n) return null;
    if (a <= b) for (let i = a; i <= b; i++) out.push(i - 1); else for (let i = a; i >= b; i--) out.push(i - 1);
  }
  return out.length ? out : null;
}

async function askPassword(name, wrong) {
  const input = h('input', { type: 'password', class: 'field', placeholder: 'Password' });
  const r = await modal({
    title: 'Password required',
    body: [h('p', { class: 'modal-text' }, wrong ? 'That password was not correct. Try again.' : `"${name}" is protected. Enter its password to open it.`), input],
    buttons: [{ label: 'Cancel', value: null }, { label: 'Open', value: 'ok', primary: true }]
  });
  return r === 'ok' ? input.value : null;
}

// ---------------------------------------------------------------------------------------------
export class PdfTab {
  constructor({ name, path, bytes, isNew = false }) {
    this.type = 'pdf';
    this.id = uid();
    this.name = name || 'Untitled.pdf';
    this.path = path || null;
    this.bytes = bytes;
    this.isNew = isNew;
    this.pdf = null;
    this.numPages = 0;
    this.dims = [];
    this.scale = 1.2;
    this.fit = true;
    this.gen = 0;
    this.tool = 'select';
    this.annots = [];
    this.images = new Map();
    this.selId = null;
    this.selPages = new Set([0]);
    this.selLocked = false;
    this.curPage = 0;
    this.pending = null;
    this.history = [];
    this.hi = 0;
    this.savedHi = 0;
    this.props = {
      text: { color: '#111111', size: 14, font: 'Helvetica', bold: false, italic: false },
      draw: { color: '#1a56db', width: 2 },
      rect: { color: '#d93025', width: 2 },
      highlight: { color: '#ffe500' }
    };
    this.pageEls = [];
    this.pageState = [];
    this.tops = [];
    this.queue = [];
    this.pumping = false;
    this.rafPending = false;
    this.editable = undefined;
    this.matches = [];
    this.matchIdx = -1;
    this.findQ = '';
    this.textCache = new Map();
    this.onChange = () => {};
    this.buildUI();
  }

  get title() { return this.name; }
  get dirty() { return this.hi !== this.savedHi; }

  // ---------- UI skeleton ----------
  buildUI() {
    this.toolButtons = {};
    const toolGroup = h('div', { class: 'tgroup tools' }, TOOLS.map((t) => {
      const b = btn(t.icon, t.label, t.tip, () => this.onToolButton(t.id), 'tool');
      this.toolButtons[t.id] = b;
      return b;
    }));

    this.colorInput = h('input', { type: 'color', class: 'colorpick', title: 'Colour', value: '#111111' });
    this.colorInput.addEventListener('input', () => this.applyProp('color', this.colorInput.value, false));
    this.colorInput.addEventListener('change', () => this.applyProp('color', this.colorInput.value, true));
    this.sizeSel = h('select', { class: 'dd', title: 'Size', onchange: () => this.applyProp(this.ctxKind() === 'text' ? 'size' : 'width', +this.sizeSel.value, true) });
    this.fontSel = h('select', { class: 'dd', title: 'Font', onchange: () => this.applyProp('font', this.fontSel.value, true) },
      h('option', { value: 'Helvetica' }, 'Sans'), h('option', { value: 'Times' }, 'Serif'), h('option', { value: 'Courier' }, 'Mono'));
    this.boldBtn = btn('bold', '', 'Bold', () => this.toggleProp('bold'), 'small');
    this.italicBtn = btn('italic', '', 'Italic', () => this.toggleProp('italic'), 'small');
    this.propsGroup = h('div', { class: 'tgroup props hidden' },
      h('span', { class: 'plabel' }, 'Style'), this.colorInput, this.fontSel, this.sizeSel, this.boldBtn, this.italicBtn);

    this.undoBtn = btn('undo', '', 'Undo (Ctrl+Z)', () => this.undo(), 'small');
    this.redoBtn = btn('redo', '', 'Redo (Ctrl+Y)', () => this.redo(), 'small');

    this.pageInput = h('input', { class: 'pageinput', type: 'text', value: '1', title: 'Go to page', 'aria-label': 'Page number',
      onkeydown: (e) => { if (e.key === 'Enter') { const n = parseInt(this.pageInput.value, 10); if (n >= 1 && n <= this.numPages) this.scrollToPage(n - 1); this.pageInput.blur(); } e.stopPropagation(); } });
    this.pageTotal = h('span', { class: 'pagetotal' }, '/ 1');
    this.zoomSel = h('select', { class: 'dd zoom', title: 'Zoom', onchange: () => {
      if (this.zoomSel.value === 'fit') this.setScale(this.fitScale(), true); else this.setScale(+this.zoomSel.value, false);
    } }, h('option', { value: 'fit' }, 'Fit width'), ZOOMS.map((z) => h('option', { value: z }, Math.round(z * 100) + '%')));

    this.toolbar = h('div', { class: 'toolbar' },
      h('div', { class: 'tgroup' },
        btn('open', 'Open', 'Open a PDF (Ctrl+O)', () => this.onOpenRequest && this.onOpenRequest()),
        btn('save', 'Save', 'Save (Ctrl+S)', () => this.save()),
        btn('download', 'Save as', 'Save a copy (Ctrl+Shift+S)', () => this.save(true)),
        btn('printer', 'Print', 'Print (Ctrl+P)', () => this.print())),
      h('div', { class: 'tgroup' }, this.undoBtn, this.redoBtn),
      toolGroup, this.propsGroup,
      h('div', { class: 'spacer' }),
      h('div', { class: 'tgroup view' },
        btn('search', '', 'Find in document (Ctrl+F)', () => this.toggleFind(true), 'small'),
        btn('minus', '', 'Zoom out', () => this.setScale(this.scale / 1.15, false), 'small'),
        this.zoomSel,
        btn('plus', '', 'Zoom in', () => this.setScale(this.scale * 1.15, false), 'small'),
        btn('fit', '', 'Fit to width', () => this.setScale(this.fitScale(), true), 'small'),
        h('span', { class: 'pagenav' }, this.pageInput, this.pageTotal)));

    // sidebar
    this.thumbsEl = h('div', { class: 'thumbs' });
    this.sideHead = h('div', { class: 'side-head' },
      btn('rotccw', '', 'Rotate selected pages left', () => this.rotatePages(-90), 'small'),
      btn('rotcw', '', 'Rotate selected pages right', () => this.rotatePages(90), 'small'),
      btn('trash', '', 'Delete selected pages', () => this.deletePages(), 'small'),
      btn('filePlus', '', 'Insert a blank page after', () => this.insertBlank(), 'small'),
      btn('copy', '', 'Duplicate selected pages', () => this.duplicatePages(), 'small'),
      btn('arrowUp', '', 'Move selected pages up', () => this.movePages(-1), 'small'),
      btn('arrowDown', '', 'Move selected pages down', () => this.movePages(1), 'small'),
      btn('fileUp', '', 'Add pages from another PDF…', () => this.addPdfs(), 'small'),
      btn('scissors', '', 'Extract pages into a new PDF…', () => this.extractPages(), 'small'));
    this.sideEl = h('aside', { class: 'side' }, this.sideHead, this.thumbsEl);
    this.thumbsEl.addEventListener('scroll', () => this.scheduleThumbs(), { passive: true });

    // viewer
    this.pagesEl = h('div', { class: 'pages' });
    this.viewerEl = h('div', { class: 'viewer', tabindex: '-1' }, this.pagesEl);
    this.viewerEl.addEventListener('scroll', () => { this.scheduleRender(); this.updateCurrentPage(); }, { passive: true });
    this.viewerEl.addEventListener('wheel', (e) => {
      if (e.ctrlKey) { e.preventDefault(); this.setScale(this.scale * (e.deltaY < 0 ? 1.1 : 1 / 1.1), false); }
    }, { passive: false });
    this.viewerEl.addEventListener('pointerdown', (e) => {
      if (this.tool === 'select' && !e.target.closest('.annot')) this.deselect();
    });

    // find bar
    this.findInput = h('input', { class: 'findinput', type: 'text', placeholder: 'Find in document…', 'aria-label': 'Find' });
    this.findCount = h('span', { class: 'findcount' }, '');
    this.findInput.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') { if (this.findInput.value !== this.findQ) this.runFind(this.findInput.value); else this.stepFind(e.shiftKey ? -1 : 1); }
      else if (e.key === 'Escape') this.toggleFind(false);
    });
    this.findBar = h('div', { class: 'findbar hidden' }, this.findInput, this.findCount,
      btn('up', '', 'Previous match', () => this.stepFind(-1), 'small'),
      btn('down', '', 'Next match', () => this.stepFind(1), 'small'),
      btn('x', '', 'Close', () => this.toggleFind(false), 'small'));

    this.busyEl = h('div', { class: 'busy hidden' }, h('div', { class: 'spinner' }), h('span', {}, 'Working…'));
    this.body = h('div', { class: 'pdf-body' }, this.sideEl, h('div', { class: 'viewer-wrap' }, this.viewerEl, this.findBar, this.busyEl));
    this.el = h('div', { class: 'tabview pdf-tab', 'data-tool': 'select' }, this.toolbar, this.body);
    this.updateToolUI();
  }

  busy(on) { this.busyEl.classList.toggle('hidden', !on); }

  // ---------- loading ----------
  async loadPdf(bytes) {
    if (this.pdf) { try { await this.pdf.destroy(); } catch { /* ignore */ } this.pdf = null; }
    const task = pdfjsLib.getDocument({
      data: bytes.slice(),
      cMapUrl: VENDOR + 'cmaps/', cMapPacked: true,
      standardFontDataUrl: VENDOR + 'standard_fonts/', wasmUrl: VENDOR + 'wasm/', iccUrl: VENDOR + 'iccs/',
      isEvalSupported: false
    });
    task.onPassword = async (update, reason) => {
      const pw = await askPassword(this.name, reason === 2);
      if (pw == null) task.destroy(); else update(pw);
    };
    try { this.pdf = await task.promise; }
    catch (e) { if (e && e.name === 'PasswordException') throw new Error('cancelled'); throw e; }
    this.numPages = this.pdf.numPages;
    this.dims = new Array(this.numPages);
    for (let s = 0; s < this.numPages; s += 40) {
      await Promise.all(Array.from({ length: Math.min(40, this.numPages - s) }, async (_, k) => {
        const pg = await this.pdf.getPage(s + k + 1);
        const vp = pg.getViewport({ scale: 1 });
        this.dims[s + k] = { w: vp.width, h: vp.height };
      }));
    }
    this.textCache = new Map();
  }

  async init() {
    await this.loadPdf(this.bytes);
    this.history = [{ bytes: this.bytes, annots: [] }];
    this.hi = 0;
    this.savedHi = this.isNew ? -1 : 0;
    this.pageTotal.textContent = '/ ' + this.numPages;
    this.layout();
    this.setScale(this.fitScale(), true);
    this.updateUndoUI();
  }

  fitScale() {
    const w = this.viewerEl.clientWidth;
    if (!w || !this.dims.length) return 1.2;
    const maxW = Math.max(...this.dims.map((d) => d.w));
    return clamp((w - 56) / maxW, 0.25, 3);
  }

  layout() {
    this.pagesEl.replaceChildren();
    this.pageEls = [];
    this.pageState = [];
    for (let i = 0; i < this.numPages; i++) {
      const canvas = h('canvas', { class: 'pcanvas' });
      const textDiv = h('div', { class: 'textLayer' });
      const overlay = h('div', { class: 'overlay' });
      overlay.addEventListener('pointerdown', (e) => this.onOverlayDown(e, i));
      const el = h('div', { class: 'page', 'data-i': i }, canvas, textDiv, overlay);
      this.pagesEl.append(el);
      this.pageEls.push({ el, canvas, textDiv, overlay });
      this.pageState.push({ gen: -1, rendered: false, task: null });
    }
    this.buildThumbs();
  }

  applySizes() {
    const s = this.scale;
    this.pageEls.forEach((p, i) => {
      const d = this.dims[i];
      p.el.style.width = d.w * s + 'px';
      p.el.style.height = d.h * s + 'px';
      p.el.style.setProperty('--total-scale-factor', s);
      p.el.style.setProperty('--scale-factor', s);
      p.el.style.setProperty('--user-unit', 1);
    });
    this.measure();
  }

  measure() { this.tops = this.pageEls.map((p) => p.el.offsetTop); }

  // ---------- rendering ----------
  scheduleRender() {
    if (this.rafPending) return;
    this.rafPending = true;
    requestAnimationFrame(() => { this.rafPending = false; this.renderVisible(); });
  }

  renderVisible() {
    if (!this.pageEls.length || !this.viewerEl.clientHeight) return;
    const vh = this.viewerEl.clientHeight;
    const top = this.viewerEl.scrollTop, bottom = top + vh;
    const mid = top + vh / 2;
    const want = [];
    this.pageEls.forEach((p, i) => {
      const pt = this.tops[i], pb = pt + this.dims[i].h * this.scale;
      const st = this.pageState[i];
      const near = pb > top - vh && pt < bottom + vh;
      const far = pb < top - vh * 3 || pt > bottom + vh * 3;
      if (near && !(st.gen === this.gen && (st.rendered || st.queued))) want.push({ i, d: Math.abs((pt + pb) / 2 - mid) });
      else if (far && st.rendered) this.releasePage(i);
    });
    want.sort((a, b) => a.d - b.d);
    for (const w of want) { this.pageState[w.i].queued = true; this.queue.push(w.i); }
    this.pump();
  }

  releasePage(i) {
    const p = this.pageEls[i], st = this.pageState[i];
    st.rendered = false; st.gen = -1; st.queued = false;
    if (st.task) { try { st.task.cancel(); } catch { /* ignore */ } st.task = null; }
    p.canvas.width = 0; p.canvas.height = 0;
    p.textDiv.replaceChildren();
    st.textLayer = null;
  }

  async pump() {
    if (this.pumping) return;
    this.pumping = true;
    try {
      while (this.queue.length) {
        const top = this.viewerEl.scrollTop + this.viewerEl.clientHeight / 2;
        let bi = 0, bd = Infinity;
        this.queue.forEach((i, k) => { const d = Math.abs(this.tops[i] + (this.dims[i].h * this.scale) / 2 - top); if (d < bd) { bd = d; bi = k; } });
        const [i] = this.queue.splice(bi, 1);
        if (this.pageState[i]) { this.pageState[i].queued = false; await this.renderPage(i); }
      }
    } finally { this.pumping = false; }
  }

  async renderPage(i) {
    const st = this.pageState[i], p = this.pageEls[i];
    if (!st || !p || !this.pdf) return;
    const gen = this.gen;
    st.gen = gen;
    try {
      const page = await this.pdf.getPage(i + 1);
      if (gen !== this.gen) return;
      const vp = page.getViewport({ scale: this.scale });
      const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
      p.canvas.width = Math.floor(vp.width * dpr);
      p.canvas.height = Math.floor(vp.height * dpr);
      p.canvas.style.width = vp.width + 'px';
      p.canvas.style.height = vp.height + 'px';
      const ctx = p.canvas.getContext('2d');
      const task = page.render({ canvasContext: ctx, viewport: vp, transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : null });
      st.task = task;
      await task.promise;
      st.task = null;
      if (gen !== this.gen) return;
      p.textDiv.replaceChildren();
      const tl = new pdfjsLib.TextLayer({ textContentSource: page.streamTextContent(), container: p.textDiv, viewport: vp });
      await tl.render();
      if (gen !== this.gen) return;
      st.textLayer = tl;
      st.rendered = true;
      this.applyHighlights();
      if (this.pendingMatchScroll === i) { this.pendingMatchScroll = null; this.scrollToCurrentMatch(); }
    } catch (e) {
      if (e && e.name === 'RenderingCancelledException') return;
      st.gen = -1;
      console.error('render failed', i, e);
    }
  }

  async ensureRendered(i) {
    const st = this.pageState[i];
    if (st.rendered && st.gen === this.gen) return;
    await this.renderPage(i);
  }

  setScale(s, fit) {
    s = clamp(s, 0.25, 5);
    const anchor = this.viewerEl.scrollHeight ? this.viewerEl.scrollTop / this.viewerEl.scrollHeight : 0;
    this.scale = s;
    this.fit = !!fit;
    this.gen++;
    this.queue = [];
    this.pageState.forEach((st, i) => {
      if (st.task) { try { st.task.cancel(); } catch { /* ignore */ } st.task = null; }
      st.gen = -1; st.rendered = false; st.queued = false;
    });
    this.applySizes();
    for (let i = 0; i < this.numPages; i++) this.renderOverlay(i);
    this.viewerEl.scrollTop = anchor * this.viewerEl.scrollHeight;
    this.zoomSel.value = fit ? 'fit' : (ZOOMS.includes(s) ? String(s) : '');
    if (!fit && !ZOOMS.includes(s)) {
      let o = this.zoomSel.querySelector('option.custom');
      if (!o) { o = h('option', { class: 'custom', value: '' }); this.zoomSel.append(o); }
      o.value = s; o.textContent = Math.round(s * 100) + '%'; this.zoomSel.value = s;
    }
    this.scheduleRender();
    this.updateCurrentPage();
  }

  updateCurrentPage() {
    if (!this.tops.length) return;
    const mid = this.viewerEl.scrollTop + this.viewerEl.clientHeight * 0.3;
    let cur = 0;
    for (let i = 0; i < this.tops.length; i++) if (this.tops[i] <= mid) cur = i; else break;
    if (cur !== this.curPage) {
      this.curPage = cur;
      if (document.activeElement !== this.pageInput) this.pageInput.value = String(cur + 1);
      if (!this.selLocked) { this.selPages = new Set([cur]); this.refreshThumbSel(); }
      this.markCurrentThumb(true);
    }
  }

  scrollToPage(i) {
    i = clamp(i, 0, this.numPages - 1);
    this.viewerEl.scrollTop = this.tops[i] - 12;
  }

  onShow() {
    // viewer size is only known once the tab is visible
    if (this.fit && this.pageEls.length) this.setScale(this.fitScale(), true);
    else { this.measure(); this.scheduleRender(); }
    this.scheduleThumbs();
    this.applyHighlights();
  }
  onHide() { try { CSS.highlights.delete('folio-search'); CSS.highlights.delete('folio-current'); } catch { /* ignore */ } }
  onResize() { if (this.fit && this.pageEls.length && this.viewerEl.clientWidth) this.setScale(this.fitScale(), true); else { this.measure(); this.scheduleRender(); } }

  // ---------- thumbnails ----------
  buildThumbs() {
    this.thumbsEl.replaceChildren();
    this.thumbEls = [];
    this.thumbDone = new Array(this.numPages).fill(false);
    for (let i = 0; i < this.numPages; i++) {
      const d = this.dims[i];
      const tw = 118, th = Math.round((d.h / d.w) * tw);
      const canvas = h('canvas', { width: tw, height: th, style: { width: tw + 'px', height: th + 'px' } });
      const t = h('div', { class: 'thumb', draggable: 'true', 'data-i': i }, canvas, h('div', { class: 'tnum' }, String(i + 1)));
      t.addEventListener('click', (e) => this.onThumbClick(e, i));
      t.addEventListener('dragstart', (e) => {
        if (!this.selPages.has(i)) { this.selPages = new Set([i]); this.selLocked = false; this.refreshThumbSel(); }
        e.dataTransfer.setData('text/plain', 'folio-pages'); e.dataTransfer.effectAllowed = 'move';
      });
      t.addEventListener('dragover', (e) => {
        e.preventDefault();
        const r = t.getBoundingClientRect();
        this.thumbEls.forEach((x) => x.classList.remove('drop-before', 'drop-after'));
        t.classList.add(e.clientY < r.top + r.height / 2 ? 'drop-before' : 'drop-after');
      });
      t.addEventListener('dragleave', () => t.classList.remove('drop-before', 'drop-after'));
      t.addEventListener('drop', (e) => {
        e.preventDefault();
        const r = t.getBoundingClientRect();
        const before = e.clientY < r.top + r.height / 2;
        this.thumbEls.forEach((x) => x.classList.remove('drop-before', 'drop-after'));
        this.dropPages(before ? i : i + 1);
      });
      this.thumbsEl.append(t);
      this.thumbEls.push(t);
    }
    this.refreshThumbSel();
    this.markCurrentThumb(false);
    this.scheduleThumbs();
  }

  onThumbClick(e, i) {
    if (e.shiftKey && this.lastThumb != null) {
      const [a, b] = [Math.min(this.lastThumb, i), Math.max(this.lastThumb, i)];
      this.selPages = new Set(); for (let k = a; k <= b; k++) this.selPages.add(k);
      this.selLocked = true;
    } else if (e.ctrlKey || e.metaKey) {
      if (this.selPages.has(i) && this.selPages.size > 1) this.selPages.delete(i); else this.selPages.add(i);
      this.selLocked = true; this.lastThumb = i;
    } else {
      this.selPages = new Set([i]); this.selLocked = false; this.lastThumb = i;
      this.scrollToPage(i);
    }
    this.refreshThumbSel();
  }

  refreshThumbSel() { (this.thumbEls || []).forEach((t, i) => t.classList.toggle('sel', this.selPages.has(i))); }
  markCurrentThumb(scrollIntoView) {
    (this.thumbEls || []).forEach((t, i) => t.classList.toggle('cur', i === this.curPage));
    if (scrollIntoView && this.thumbEls && this.thumbEls[this.curPage] && this.sideEl.offsetParent) {
      const t = this.thumbEls[this.curPage], c = this.thumbsEl;
      if (t.offsetTop < c.scrollTop || t.offsetTop + t.offsetHeight > c.scrollTop + c.clientHeight) c.scrollTop = t.offsetTop - 20;
    }
  }

  scheduleThumbs() {
    if (this.thumbRaf) return;
    this.thumbRaf = requestAnimationFrame(async () => {
      this.thumbRaf = 0;
      if (!this.thumbEls || !this.thumbsEl.clientHeight || this.thumbBusy) return;
      this.thumbBusy = true;
      try {
        const top = this.thumbsEl.scrollTop, bottom = top + this.thumbsEl.clientHeight;
        const token = this.thumbToken = (this.thumbToken || 0) + 1;
        for (let i = 0; i < this.thumbEls.length; i++) {
          if (this.thumbDone[i]) continue;
          const t = this.thumbEls[i];
          if (t.offsetTop + t.offsetHeight < top - 200 || t.offsetTop > bottom + 200) continue;
          await this.renderThumb(i);
          if (token !== this.thumbToken) break;
        }
      } finally { this.thumbBusy = false; }
    });
  }

  async renderThumb(i) {
    if (!this.pdf) return;
    const canvas = this.thumbEls[i].querySelector('canvas');
    try {
      const page = await this.pdf.getPage(i + 1);
      const base = page.getViewport({ scale: 1 });
      const vp = page.getViewport({ scale: canvas.width / base.width });
      await page.render({ canvasContext: canvas.getContext('2d'), viewport: vp }).promise;
      this.thumbDone[i] = true;
    } catch { /* ignore */ }
  }

  // ---------- annotations: model + history ----------
  commit() {
    this.history = this.history.slice(0, this.hi + 1);
    this.history.push({ bytes: this.bytes, annots: structuredClone(this.annots) });
    if (this.history.length > 60) { this.history.shift(); if (this.savedHi >= 0) this.savedHi--; } else this.hi++;
    this.hi = this.history.length - 1;
    this.updateUndoUI();
    this.onChange();
  }

  updateUndoUI() {
    this.undoBtn.disabled = this.hi <= 0;
    this.redoBtn.disabled = this.hi >= this.history.length - 1;
  }

  async undo() { if (this.hi > 0) { this.endEdit(); this.hi--; await this.restore(this.history[this.hi]); } }
  async redo() { if (this.hi < this.history.length - 1) { this.hi++; await this.restore(this.history[this.hi]); } }

  async restore(st) {
    this.selId = null;
    const changed = st.bytes !== this.bytes;
    this.bytes = st.bytes;
    this.annots = structuredClone(st.annots);
    if (changed) await this.reloadDoc(this.curPage);
    else for (let i = 0; i < this.numPages; i++) this.renderOverlay(i);
    this.updateUndoUI(); this.updatePropsBar(); this.onChange();
  }

  async reloadDoc(showPage) {
    this.busy(true);
    try {
      await this.loadPdf(this.bytes);
      this.pageTotal.textContent = '/ ' + this.numPages;
      this.selPages = new Set([clamp(showPage ?? 0, 0, this.numPages - 1)]);
      this.selLocked = false;
      this.gen++; this.queue = [];
      this.layout();
      this.applySizes();
      for (let i = 0; i < this.numPages; i++) this.renderOverlay(i);
      this.scrollToPage(clamp(showPage ?? 0, 0, this.numPages - 1));
      this.curPage = -1; this.updateCurrentPage();
      this.scheduleRender();
      this.matches = []; this.matchIdx = -1; this.findCount.textContent = '';
    } finally { this.busy(false); }
  }

  async ensureEditable() {
    if (this.editable === undefined) {
      try { await PL().PDFDocument.load(this.bytes, { updateMetadata: false }); this.editable = true; }
      catch { this.editable = false; }
    }
    if (!this.editable) toast("Folio can't edit this PDF (it is password-protected or damaged), but you can still read and print it.", 'warn', 6000);
    return this.editable;
  }

  // ---------- tools ----------
  async onToolButton(id) {
    if (id === 'image') return this.pickImage();
    if (id === 'sign') return this.signature();
    await this.setTool(id);
  }

  async setTool(id) {
    if (id !== 'select' && !(await this.ensureEditable())) return;
    this.endEdit();
    this.tool = id;
    if (id !== 'select' && id !== 'place') this.deselect();
    this.updateToolUI();
  }

  updateToolUI() {
    this.el.dataset.tool = this.tool;
    for (const [id, b] of Object.entries(this.toolButtons)) b.classList.toggle('active', id === this.tool);
    this.updatePropsBar();
  }

  ctxKind() {
    if (this.selId) { const a = this.annots.find((x) => x.id === this.selId); if (a && ['text', 'rect', 'draw', 'highlight'].includes(a.type)) return a.type; return null; }
    return ['text', 'rect', 'draw', 'highlight'].includes(this.tool) ? this.tool : null;
  }
  ctxObj() {
    const k = this.ctxKind(); if (!k) return null;
    if (this.selId) return this.annots.find((x) => x.id === this.selId);
    return this.props[k];
  }

  updatePropsBar() {
    const k = this.ctxKind(), o = this.ctxObj();
    this.propsGroup.classList.toggle('hidden', !k);
    if (!k) return;
    this.colorInput.value = o.color || '#000000';
    const isText = k === 'text';
    this.fontSel.classList.toggle('hidden', !isText);
    this.boldBtn.classList.toggle('hidden', !isText);
    this.italicBtn.classList.toggle('hidden', !isText);
    const hasSize = isText || k === 'rect' || k === 'draw';
    this.sizeSel.classList.toggle('hidden', !hasSize);
    if (hasSize) {
      const list = isText ? TEXT_SIZES : STROKE_SIZES;
      const val = isText ? o.size : o.width;
      this.sizeSel.replaceChildren(...list.map((n) => h('option', { value: n }, isText ? n + ' pt' : n + ' px')));
      if (!list.includes(val)) this.sizeSel.append(h('option', { value: val }, val + (isText ? ' pt' : ' px')));
      this.sizeSel.value = val;
    }
    if (isText) {
      this.fontSel.value = o.font || 'Helvetica';
      this.boldBtn.classList.toggle('active', !!o.bold);
      this.italicBtn.classList.toggle('active', !!o.italic);
    }
  }

  toggleProp(key) { const o = this.ctxObj(); if (o) this.applyProp(key, !o[key], true); }

  applyProp(key, val, doCommit) {
    const o = this.ctxObj(); if (!o) return;
    o[key] = val;
    if (this.selId) {
      const a = o;
      if (this.editingEl && this.editingAnnot === a) this.styleTextEl(this.editingEl, a);
      else this.renderOverlay(a.page);
      if (doCommit) this.commit();
    } else if (this.editingEl) { /* defaults changed while editing a new text */ }
    this.updatePropsBar();
  }

  deselect() {
    if (!this.selId) return;
    const a = this.annots.find((x) => x.id === this.selId);
    this.selId = null;
    if (a) this.renderOverlay(a.page);
    this.updatePropsBar();
  }

  select(id) {
    if (this.selId === id) return;
    const prev = this.annots.find((x) => x.id === this.selId);
    this.selId = id;
    if (prev) this.renderOverlay(prev.page);
    const a = this.annots.find((x) => x.id === id);
    if (a) this.renderOverlay(a.page);
    this.updatePropsBar();
  }

  // ---------- overlay rendering ----------
  bbox(a) {
    if (a.type === 'draw') {
      const xs = a.points.map((p) => p[0]), ys = a.points.map((p) => p[1]);
      const pad = (a.width || 2) / 2 + 1;
      const x = Math.min(...xs) - pad, y = Math.min(...ys) - pad;
      return { x, y, w: Math.max(...xs) + pad - x, h: Math.max(...ys) + pad - y };
    }
    return { x: a.x, y: a.y, w: a.w, h: a.h };
  }

  styleTextEl(el, a) {
    const s = this.scale;
    el.style.fontSize = a.size * s + 'px';
    el.style.color = a.color;
    el.style.fontFamily = CSS_FONT[a.font || 'Helvetica'];
    el.style.fontWeight = a.bold ? '700' : '400';
    el.style.fontStyle = a.italic ? 'italic' : 'normal';
  }

  renderOverlay(i) {
    const p = this.pageEls[i]; if (!p) return;
    const s = this.scale;
    p.overlay.replaceChildren();
    for (const a of this.annots) {
      if (a.page !== i) continue;
      const el = h('div', { class: 'annot ' + a.type, 'data-id': a.id });
      if (a.type === 'text') {
        el.style.left = a.x * s + 'px'; el.style.top = a.y * s + 'px';
        this.styleTextEl(el, a);
        el.textContent = a.text;
        el.addEventListener('dblclick', () => { if (this.tool === 'select') this.startEdit(a, el); });
      } else if (a.type === 'draw') {
        const b = this.bbox(a);
        el.style.left = b.x * s + 'px'; el.style.top = b.y * s + 'px'; el.style.width = b.w * s + 'px'; el.style.height = b.h * s + 'px';
        const svg = svgEl('svg', { width: b.w * s, height: b.h * s });
        const pl = svgEl('polyline', {
          points: a.points.map((q) => `${(q[0] - b.x) * s},${(q[1] - b.y) * s}`).join(' '),
          fill: 'none', stroke: a.color, 'stroke-width': (a.width || 2) * s, 'stroke-linecap': 'round', 'stroke-linejoin': 'round'
        });
        svg.append(pl); el.append(svg);
        pl.addEventListener('pointerdown', (e) => this.onAnnotDown(e, a, el));
      } else {
        el.style.left = a.x * s + 'px'; el.style.top = a.y * s + 'px'; el.style.width = a.w * s + 'px'; el.style.height = a.h * s + 'px';
        if (a.type === 'highlight') el.style.background = a.color;
        else if (a.type === 'rect') { el.style.border = `${Math.max(1, (a.width || 2) * s)}px solid ${a.color}`; }
        else if (a.type === 'image') { const src = this.images.get(a.imgId); if (src) el.append(h('img', { src: src.url, draggable: 'false' })); }
      }
      if (a.type !== 'draw') el.addEventListener('pointerdown', (e) => this.onAnnotDown(e, a, el));
      if (a.id === this.selId) {
        el.classList.add('sel');
        if (['image', 'rect', 'highlight', 'whiteout'].includes(a.type)) el.append(h('div', { class: 'handle', onpointerdown: (e) => this.beginResize(e, a, el) }));
      }
      p.overlay.append(el);
    }
  }

  pagePoint(e, i) {
    const r = this.pageEls[i].overlay.getBoundingClientRect();
    return { x: (e.clientX - r.left) / this.scale, y: (e.clientY - r.top) / this.scale };
  }

  clampBox(a, i) {
    const d = this.dims[i];
    const b = this.bbox(a);
    return { dx: clamp(b.x, -b.w + 10, d.w - 10) - b.x, dy: clamp(b.y, -b.h + 10, d.h - 10) - b.y };
  }

  onAnnotDown(e, a, el) {
    if (this.tool !== 'select' || e.button !== 0 || el.isContentEditable) return;
    e.stopPropagation();
    e.preventDefault();
    const wasSel = this.selId === a.id;
    if (!wasSel) { this.select(a.id); el = this.pageEls[a.page].overlay.querySelector(`[data-id="${a.id}"]`) || el; }
    const start = { x: e.clientX, y: e.clientY, ax: a.x, ay: a.y, pts: a.points ? a.points.map((q) => [...q]) : null };
    let moved = false;
    const s = this.scale;
    const move = (ev) => {
      const dx = (ev.clientX - start.x) / s, dy = (ev.clientY - start.y) / s;
      if (!moved && Math.hypot(dx, dy) * s < 3) return;
      moved = true;
      if (a.type === 'draw') a.points = start.pts.map((q) => [q[0] + dx, q[1] + dy]);
      else { a.x = start.ax + dx; a.y = start.ay + dy; }
      const cl = this.clampBox(a, a.page);
      if (a.type === 'draw') a.points = a.points.map((q) => [q[0] + cl.dx, q[1] + cl.dy]); else { a.x += cl.dx; a.y += cl.dy; }
      const b = this.bbox(a);
      el.style.left = b.x * s + 'px'; el.style.top = b.y * s + 'px';
    };
    const up = () => {
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up);
      if (moved) this.commit();
    };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
  }

  beginResize(e, a, el) {
    e.stopPropagation(); e.preventDefault();
    const s = this.scale;
    const start = { x: e.clientX, y: e.clientY, w: a.w, h: a.h };
    const ratio = a.h / a.w;
    const move = (ev) => {
      let w = Math.max(8, start.w + (ev.clientX - start.x) / s);
      let hh = Math.max(4, start.h + (ev.clientY - start.y) / s);
      if (a.type === 'image') hh = w * ratio;
      a.w = w; a.h = hh;
      el.style.width = w * s + 'px'; el.style.height = hh * s + 'px';
    };
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); this.commit(); };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
  }

  // text editing
  startEdit(a, el) {
    this.endEdit();
    this.select(a.id);
    el = this.pageEls[a.page].overlay.querySelector(`[data-id="${a.id}"]`) || el;
    this.editingEl = el; this.editingAnnot = a;
    el.contentEditable = 'plaintext-only';
    el.classList.add('editing');
    el.focus();
    const sel = getSelection(); sel.selectAllChildren(el); sel.collapseToEnd();
    el.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape') el.blur(); });
    el.addEventListener('blur', () => this.finishEdit(), { once: true });
  }

  finishEdit() {
    const el = this.editingEl, a = this.editingAnnot;
    if (!el || !a) return;
    this.editingEl = null; this.editingAnnot = null;
    const text = el.innerText.replace(/\n$/, '');
    el.contentEditable = 'false';
    const before = a.text;
    if (!text.trim()) {
      this.annots = this.annots.filter((x) => x !== a);
      if (this.selId === a.id) this.selId = null;
      if (before) this.commit();
    } else {
      a.text = text;
      if (text !== before || a.isNew) { delete a.isNew; this.commit(); }
    }
    this.renderOverlay(a.page);
    this.updatePropsBar();
  }

  endEdit() { if (this.editingEl) this.editingEl.blur(); }

  // creating things
  onOverlayDown(e, i) {
    if (e.button !== 0 || this.tool === 'select') return;
    if (e.target.closest && e.target.closest('.annot.editing')) return;
    e.preventDefault();
    const p = this.pagePoint(e, i);
    const t = this.tool;
    if (t === 'text') this.createText(i, p);
    else if (t === 'place') this.placeImage(i, p);
    else if (t === 'draw') this.beginDraw(e, i, p);
    else if (t === 'rect' || t === 'highlight' || t === 'whiteout') this.beginBox(e, i, p, t);
  }

  createText(i, p) {
    const d = this.props.text;
    const a = { id: uid(), page: i, type: 'text', x: p.x, y: p.y - d.size * 0.6, text: '', size: d.size, color: d.color, font: d.font, bold: d.bold, italic: d.italic, isNew: true };
    this.annots.push(a);
    this.tool = 'select'; this.updateToolUI();
    this.selId = a.id;
    this.renderOverlay(i);
    const el = this.pageEls[i].overlay.querySelector(`[data-id="${a.id}"]`);
    requestAnimationFrame(() => this.startEdit(a, el));
  }

  beginBox(e, i, p, type) {
    const prev = h('div', { class: 'annot ' + type + ' preview' });
    const ov = this.pageEls[i].overlay;
    const s = this.scale;
    const d = this.props[type] || {};
    if (type === 'highlight') prev.style.background = d.color;
    else if (type === 'rect') prev.style.border = `${(d.width || 2) * s}px solid ${d.color}`;
    ov.append(prev);
    const dim = this.dims[i];
    const move = (ev) => {
      const q = this.pagePoint(ev, i);
      const x = Math.min(p.x, q.x), y = Math.min(p.y, q.y);
      prev.style.left = x * s + 'px'; prev.style.top = y * s + 'px';
      prev.style.width = Math.abs(q.x - p.x) * s + 'px'; prev.style.height = Math.abs(q.y - p.y) * s + 'px';
    };
    const up = (ev) => {
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up);
      prev.remove();
      const q = this.pagePoint(ev, i);
      const x = clamp(Math.min(p.x, q.x), 0, dim.w), y = clamp(Math.min(p.y, q.y), 0, dim.h);
      const w = Math.min(Math.abs(q.x - p.x), dim.w - x), hh = Math.min(Math.abs(q.y - p.y), dim.h - y);
      if (w < 4 || hh < 4) return;
      const a = { id: uid(), page: i, type, x, y, w, h: hh };
      if (type === 'highlight') a.color = d.color;
      if (type === 'rect') { a.color = d.color; a.width = d.width; }
      this.annots.push(a);
      this.commit();
      this.renderOverlay(i);
    };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
  }

  beginDraw(e, i, p) {
    const d = this.props.draw, s = this.scale;
    const pts = [[p.x, p.y]];
    const svg = svgEl('svg', { class: 'live-ink', width: this.dims[i].w * s, height: this.dims[i].h * s });
    const pl = svgEl('polyline', { fill: 'none', stroke: d.color, 'stroke-width': d.width * s, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' });
    svg.append(pl);
    this.pageEls[i].overlay.append(svg);
    const draw = () => pl.setAttribute('points', pts.map((q) => `${q[0] * s},${q[1] * s}`).join(' '));
    draw();
    const move = (ev) => {
      const q = this.pagePoint(ev, i);
      const last = pts[pts.length - 1];
      if (Math.hypot(q.x - last[0], q.y - last[1]) * s < 1.5) return;
      pts.push([q.x, q.y]); draw();
    };
    const up = () => {
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up);
      svg.remove();
      if (pts.length < 2) pts.push([pts[0][0] + 0.1, pts[0][1] + 0.1]);
      this.annots.push({ id: uid(), page: i, type: 'draw', points: pts, color: d.color, width: d.width });
      this.commit();
      this.renderOverlay(i);
    };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
  }

  // images and signatures
  async registerImage(bytes, mime) {
    const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
    const dims = await new Promise((res, rej) => {
      const im = new Image(); im.onload = () => res({ w: im.naturalWidth, h: im.naturalHeight }); im.onerror = () => rej(new Error('Could not read that image')); im.src = url;
    });
    const imgId = uid();
    this.images.set(imgId, { bytes, mime, url, ...dims });
    return { imgId, ...dims };
  }

  async pickImage() {
    if (!(await this.ensureEditable())) return;
    const f = await window.folio.pickImage();
    if (!f) return;
    try {
      const mime = f.ext === '.png' ? 'image/png' : 'image/jpeg';
      const info = await this.registerImage(f.bytes, mime);
      this.beginPlacing(info, 220);
    } catch (e) { toast(e.message, 'error'); }
  }

  beginPlacing(info, maxDim) {
    const k = Math.min(1, maxDim / Math.max(info.w, info.h));
    this.pending = { imgId: info.imgId, w: info.w * k, h: info.h * k };
    this.endEdit(); this.deselect();
    this.tool = 'place';
    this.updateToolUI();
    toast('Click on the page where you want it', 'info', 2600);
  }

  placeImage(i, p) {
    const pd = this.pending; if (!pd) return;
    const d = this.dims[i];
    const a = { id: uid(), page: i, type: 'image', imgId: pd.imgId, x: clamp(p.x - pd.w / 2, 0, Math.max(0, d.w - pd.w)), y: clamp(p.y - pd.h / 2, 0, Math.max(0, d.h - pd.h)), w: pd.w, h: pd.h };
    this.annots.push(a);
    this.pending = null;
    this.tool = 'select'; this.selId = a.id;
    this.commit(); this.updateToolUI();
    this.renderOverlay(i);
  }

  async signature() {
    if (!(await this.ensureEditable())) return;
    const W = 560, H = 190, dpr = 2;
    const canvas = h('canvas', { class: 'sigpad', width: W * dpr, height: H * dpr, style: { width: W + 'px', height: H + 'px' } });
    const ctx = canvas.getContext('2d');
    ctx.scale(dpr, dpr);
    let color = '#111111', drawing = false, last = null, any = false;
    const setColor = (c) => { color = c; };
    const pos = (e) => { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    canvas.addEventListener('pointerdown', (e) => { drawing = true; last = pos(e); canvas.setPointerCapture(e.pointerId); ctx.fillStyle = color; ctx.beginPath(); ctx.arc(last[0], last[1], 1.6, 0, 7); ctx.fill(); any = true; });
    canvas.addEventListener('pointermove', (e) => {
      if (!drawing) return;
      const q = pos(e);
      ctx.strokeStyle = color; ctx.lineWidth = 3.2; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      ctx.beginPath(); ctx.moveTo(last[0], last[1]); ctx.lineTo(q[0], q[1]); ctx.stroke(); last = q;
    });
    canvas.addEventListener('pointerup', () => { drawing = false; });
    const swatch = (c, label) => h('button', { class: 'btn sm', onclick: () => setColor(c) }, label);
    let result = null;
    const r = await modal({
      title: 'Draw your signature',
      width: 620,
      body: [
        h('p', { class: 'modal-text' }, 'Use your mouse, trackpad, pen or finger.'),
        canvas,
        h('div', { class: 'sigtools' }, swatch('#111111', 'Black'), swatch('#1a3a8a', 'Blue'),
          h('button', { class: 'btn sm', onclick: () => { ctx.clearRect(0, 0, W, H); any = false; } }, 'Clear'))
      ],
      buttons: [{ label: 'Cancel', value: null }, {
        label: 'Use signature', value: true, primary: true,
        validate: async () => {
          if (!any) { toast('Draw your signature first', 'warn'); return false; }
          const id = ctx.getImageData(0, 0, W * dpr, H * dpr);
          let x0 = id.width, y0 = id.height, x1 = 0, y1 = 0;
          for (let y = 0; y < id.height; y++) for (let x = 0; x < id.width; x++) if (id.data[(y * id.width + x) * 4 + 3] > 8) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
          const pad = 6, cx = Math.max(0, x0 - pad), cy = Math.max(0, y0 - pad), cw = Math.min(id.width - cx, x1 - x0 + pad * 2), ch = Math.min(id.height - cy, y1 - y0 + pad * 2);
          const out = h('canvas', { width: cw, height: ch });
          out.getContext('2d').drawImage(canvas, cx, cy, cw, ch, 0, 0, cw, ch);
          const blob = await new Promise((res) => out.toBlob(res, 'image/png'));
          result = new Uint8Array(await blob.arrayBuffer());
          return true;
        }
      }]
    });
    if (r !== true || !result) return;
    const info = await this.registerImage(result, 'image/png');
    this.beginPlacing(info, 190);
  }

  // ---------- baking & page operations ----------
  async flatten() {
    if (!this.annots.length) return;
    if (!(await this.ensureEditable())) throw new Error('not editable');
    const page = this.curPage;
    const out = await bakeAnnotations(this.bytes, this.annots, this.images);
    this.bytes = out; this.annots = []; this.selId = null;
    await this.reloadDoc(page);
    this.commit();
  }

  async applyOp(fn) {
    if (!(await this.ensureEditable())) return;
    this.endEdit();
    this.busy(true);
    try {
      const bytes = this.annots.length ? await bakeAnnotations(this.bytes, this.annots, this.images) : this.bytes;
      const doc = await PL().PDFDocument.load(bytes, { updateMetadata: false });
      const res = (await fn(doc)) || {};
      const out = await doc.save();
      this.bytes = out; this.annots = []; this.selId = null;
      await this.reloadDoc(res.page ?? this.curPage);
      if (res.select) { this.selPages = new Set(res.select); this.selLocked = res.select.length > 1; this.refreshThumbSel(); }
      this.commit();
    } catch (e) {
      console.error(e);
      toast('That did not work: ' + (e.message || e), 'error', 5000);
    } finally { this.busy(false); }
  }

  targetPages() { return [...(this.selPages.size ? this.selPages : [this.curPage])].sort((a, b) => a - b); }

  rotatePages(delta) {
    const t = this.targetPages();
    return this.applyOp(async (doc) => {
      const { degrees } = PL();
      for (const i of t) { const pg = doc.getPage(i); pg.setRotation(degrees((((pg.getRotation().angle + delta) % 360) + 360) % 360)); }
      return { page: t[0], select: t };
    });
  }

  async deletePages() {
    const t = this.targetPages();
    if (t.length >= this.numPages) { toast('A PDF needs at least one page.', 'warn'); return; }
    const label = t.length === 1 ? `page ${t[0] + 1}` : `${t.length} pages`;
    if (!(await confirmBox('Delete pages', `Delete ${label}? You can undo this with Ctrl+Z.`, 'Delete', true))) return;
    return this.applyOp(async (doc) => { for (const i of [...t].reverse()) doc.removePage(i); return { page: Math.max(0, t[0] - 1) }; });
  }

  insertBlank() {
    const t = this.targetPages(); const last = t[t.length - 1];
    return this.applyOp(async (doc) => {
      const ref = doc.getPage(last).getSize();
      doc.insertPage(last + 1, [ref.width, ref.height]);
      return { page: last + 1, select: [last + 1] };
    });
  }

  duplicatePages() {
    const t = this.targetPages();
    return this.applyOp(async (doc) => {
      const copies = await doc.copyPages(doc, t);
      const at = t[t.length - 1] + 1;
      copies.forEach((c, k) => doc.insertPage(at + k, c));
      return { page: at, select: copies.map((_, k) => at + k) };
    });
  }

  movePages(dir) {
    const t = this.targetPages();
    const order = Array.from({ length: this.numPages }, (_, i) => i);
    if (dir < 0) { if (t[0] === 0) return; for (const i of t) { [order[i - 1], order[i]] = [order[i], order[i - 1]]; } }
    else { if (t[t.length - 1] === this.numPages - 1) return; for (const i of [...t].reverse()) { [order[i + 1], order[i]] = [order[i], order[i + 1]]; } }
    return this.reorder(order, t.map((i) => i + dir));
  }

  dropPages(insertBefore) {
    const moving = this.targetPages();
    const rest = Array.from({ length: this.numPages }, (_, i) => i).filter((i) => !moving.includes(i));
    const before = moving.filter((i) => i < insertBefore).length;
    const pos = insertBefore - before;
    const order = [...rest.slice(0, pos), ...moving, ...rest.slice(pos)];
    if (order.every((v, i) => v === i)) return;
    return this.reorder(order, moving.map((_, k) => pos + k));
  }

  reorder(order, newSel) {
    return this.applyOp(async (doc) => {
      // Re-insert the same page objects in the new order (keeps bookmarks, metadata etc.)
      const pages = doc.getPages();
      for (let i = pages.length - 1; i >= 0; i--) doc.removePage(i);
      order.forEach((idx, k) => doc.insertPage(k, pages[idx]));
      return { page: newSel[0], select: newSel };
    });
  }

  async addPdfs() {
    if (!(await this.ensureEditable())) return;
    const files = await window.folio.openDialog('pdf');
    if (!files.length) return;
    const first = this.numPages;
    await this.applyOp(async (doc) => {
      for (const f of files) {
        const src = await PL().PDFDocument.load(f.bytes, { updateMetadata: false });
        const pages = await doc.copyPages(src, src.getPageIndices());
        pages.forEach((p) => doc.addPage(p));
      }
      return { page: first };
    });
    toast(`Added ${files.length} PDF${files.length > 1 ? 's' : ''}`, 'success');
  }

  async extractPages() {
    if (!(await this.ensureEditable())) return;
    const t = this.targetPages();
    const def = t.length ? t.map((i) => i + 1).join(',') : '1';
    const input = h('input', { class: 'field', value: def, placeholder: 'e.g. 1-3, 5, 8-10' });
    const r = await modal({
      title: 'Extract pages',
      body: [h('p', { class: 'modal-text' }, `This PDF has ${this.numPages} pages. Which ones do you want in the new PDF?`), input],
      buttons: [{ label: 'Cancel', value: null }, { label: 'Extract', value: 'ok', primary: true, validate: async () => { if (!parseRanges(input.value, this.numPages)) { toast('Enter page numbers like 1-3, 5', 'warn'); return false; } return true; } }]
    });
    if (r !== 'ok') return;
    const idx = parseRanges(input.value, this.numPages);
    this.busy(true);
    try {
      const bytes = this.annots.length ? await bakeAnnotations(this.bytes, this.annots, this.images) : this.bytes;
      const src = await PL().PDFDocument.load(bytes, { updateMetadata: false });
      const out = await PL().PDFDocument.create();
      (await out.copyPages(src, idx)).forEach((p) => out.addPage(p));
      const nb = await out.save();
      this.onSpawn && this.onSpawn({ name: stripExt(this.name) + ' (extract).pdf', bytes: nb });
    } catch (e) { toast('Could not extract: ' + e.message, 'error'); } finally { this.busy(false); }
  }

  // ---------- save / print ----------
  async save(saveAs = false) {
    try {
      if (this.annots.length) { this.busy(true); try { await this.flatten(); } finally { this.busy(false); } }
    } catch (e) { if (this.annots.length) { toast('Could not apply your edits: ' + e.message, 'error', 6000); return false; } }
    const bytes = this.bytes;
    let p = this.path;
    if (!p && !this.isNew && !saveAs) saveAs = true;
    if (!p || saveAs) {
      p = await window.folio.saveAs({ bytes, defaultPath: this.path || this.name, title: 'Save PDF', filters: [{ name: 'PDF document', extensions: ['pdf'] }] });
      if (!p) return false;
    } else {
      await window.folio.saveToPath({ bytes, filePath: p });
    }
    this.path = p; this.name = baseName(p); this.isNew = false;
    this.savedHi = this.hi;
    this.onChange();
    toast('Saved ' + this.name, 'success');
    return true;
  }

  async print() {
    this.busy(true);
    let tmp = null;
    try {
      const bytes = this.annots.length ? await bakeAnnotations(this.bytes, this.annots, this.images) : this.bytes;
      tmp = await pdfjsLib.getDocument({ data: bytes.slice(), cMapUrl: VENDOR + 'cmaps/', cMapPacked: true, standardFontDataUrl: VENDOR + 'standard_fonts/', wasmUrl: VENDOR + 'wasm/', iccUrl: VENDOR + 'iccs/', isEvalSupported: false }).promise;
      const imgs = [];
      for (let i = 1; i <= tmp.numPages; i++) {
        const pg = await tmp.getPage(i);
        const vp = pg.getViewport({ scale: 1.6 });
        const c = h('canvas', { width: Math.floor(vp.width), height: Math.floor(vp.height) });
        const ctx = c.getContext('2d');
        ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
        await pg.render({ canvasContext: ctx, viewport: vp }).promise;
        imgs.push(c.toDataURL('image/jpeg', 0.92));
        await tick();
      }
      this.busy(false);
      await window.folio.printImages(imgs);
    } catch (e) { toast('Could not print: ' + e.message, 'error'); } finally { this.busy(false); if (tmp) tmp.destroy(); }
  }

  // ---------- find ----------
  toggleFind(on) {
    this.findBar.classList.toggle('hidden', !on);
    if (on) { this.findInput.focus(); this.findInput.select(); }
    else { this.matches = []; this.findQ = ''; this.findCount.textContent = ''; this.applyHighlights(); }
  }

  async pageStrings(i) {
    if (this.textCache.has(i)) return this.textCache.get(i);
    const pg = await this.pdf.getPage(i + 1);
    const tc = await pg.getTextContent();
    const arr = tc.items.filter((it) => it.str !== undefined).map((it) => it.str);
    this.textCache.set(i, arr);
    return arr;
  }

  async runFind(q) {
    this.findQ = q; this.matches = []; this.matchIdx = -1;
    if (!q) { this.findCount.textContent = ''; this.applyHighlights(); return; }
    this.findCount.textContent = 'Searching…';
    const lq = q.toLowerCase();
    for (let i = 0; i < this.numPages; i++) {
      const strs = await this.pageStrings(i);
      strs.forEach((s, k) => { const ls = s.toLowerCase(); let pos = 0; while ((pos = ls.indexOf(lq, pos)) > -1) { this.matches.push({ page: i, item: k, pos, len: q.length }); pos += lq.length; } });
      if (this.findQ !== q) return;
    }
    this.findCount.textContent = this.matches.length ? '' : 'No matches';
    if (this.matches.length) { this.matchIdx = 0; await this.gotoMatch(); }
    this.applyHighlights();
  }

  async stepFind(dir) {
    if (!this.matches.length) return;
    this.matchIdx = (this.matchIdx + dir + this.matches.length) % this.matches.length;
    await this.gotoMatch();
  }

  async gotoMatch() {
    const m = this.matches[this.matchIdx]; if (!m) return;
    this.findCount.textContent = `${this.matchIdx + 1} of ${this.matches.length}`;
    this.scrollToPage(m.page);
    this.pendingMatchScroll = m.page;
    await this.ensureRendered(m.page);
    this.applyHighlights();
    this.scrollToCurrentMatch();
  }

  scrollToCurrentMatch() {
    const m = this.matches[this.matchIdx]; if (!m) return;
    const tl = this.pageState[m.page]?.textLayer; if (!tl) return;
    const span = tl.textDivs[m.item];
    if (span) { const vr = this.viewerEl.getBoundingClientRect(), r = span.getBoundingClientRect(); this.viewerEl.scrollTop += r.top - vr.top - vr.height / 2; }
  }

  applyHighlights() {
    if (!('highlights' in CSS)) return;
    const all = [], cur = [];
    this.matches.forEach((m, k) => {
      const tl = this.pageState[m.page]?.textLayer; if (!tl) return;
      const span = tl.textDivs[m.item]; const node = span && span.firstChild; if (!node || node.nodeType !== 3) return;
      try {
        const r = new Range(); r.setStart(node, m.pos); r.setEnd(node, Math.min(node.length, m.pos + m.len));
        (k === this.matchIdx ? cur : all).push(r);
      } catch { /* ignore */ }
    });
    CSS.highlights.set('folio-search', new Highlight(...all));
    CSS.highlights.set('folio-current', new Highlight(...cur));
  }

  // ---------- keyboard ----------
  onKeydown(e) {
    const ctrl = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();
    if (ctrl && k === 'f') { e.preventDefault(); this.toggleFind(true); return true; }
    if (ctrl && k === 'p') { e.preventDefault(); this.print(); return true; }
    if (ctrl && k === 'z' && !e.shiftKey) { if (this.editingEl) return false; e.preventDefault(); this.undo(); return true; }
    if (ctrl && (k === 'y' || (k === 'z' && e.shiftKey))) { if (this.editingEl) return false; e.preventDefault(); this.redo(); return true; }
    if (ctrl && (k === '=' || k === '+')) { e.preventDefault(); this.setScale(this.scale * 1.15, false); return true; }
    if (ctrl && k === '-') { e.preventDefault(); this.setScale(this.scale / 1.15, false); return true; }
    if (ctrl && k === '0') { e.preventDefault(); this.setScale(this.fitScale(), true); return true; }
    const t = e.target;
    if (this.editingEl || (t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA' || t.isContentEditable))) return false;
    if (ctrl) return false;
    if (e.key === 'Escape') {
      if (!this.findBar.classList.contains('hidden')) this.toggleFind(false);
      else if (this.tool !== 'select') { this.tool = 'select'; this.pending = null; this.updateToolUI(); }
      else this.deselect();
      return true;
    }
    if ((e.key === 'Delete' || e.key === 'Backspace') && this.selId) {
      const a = this.annots.find((x) => x.id === this.selId);
      this.annots = this.annots.filter((x) => x.id !== this.selId); this.selId = null;
      if (a) this.renderOverlay(a.page);
      this.commit(); this.updatePropsBar(); e.preventDefault(); return true;
    }
    if (this.selId && e.key.startsWith('Arrow')) {
      const a = this.annots.find((x) => x.id === this.selId); if (!a) return false;
      const st = e.shiftKey ? 10 : 1;
      const dx = e.key === 'ArrowLeft' ? -st : e.key === 'ArrowRight' ? st : 0, dy = e.key === 'ArrowUp' ? -st : e.key === 'ArrowDown' ? st : 0;
      if (a.type === 'draw') a.points = a.points.map((q) => [q[0] + dx, q[1] + dy]); else { a.x += dx; a.y += dy; }
      this.renderOverlay(a.page); this.commit(); e.preventDefault(); return true;
    }
    const map = { v: 'select', t: 'text', h: 'highlight', r: 'rect', w: 'whiteout', d: 'draw' };
    if (map[k] && !e.altKey) { this.setTool(map[k]); return true; }
    return false;
  }

  destroy() {
    try { this.onHide(); } catch { /* ignore */ }
    for (const v of this.images.values()) URL.revokeObjectURL(v.url);
    if (this.pdf) this.pdf.destroy();
    this.el.remove();
  }
}

// ---------------------------------------------------------------------------------------------
// Merge dialog (used from the home screen). Resolves to merged bytes or null.
export async function mergeDialog(initial = []) {
  let files = [...initial];
  const list = h('div', { class: 'mergelist' });
  const empty = h('p', { class: 'modal-text muted' }, 'Add two or more PDFs, then put them in the order you want.');
  let out = null;
  const render = () => {
    list.replaceChildren(...files.map((f, i) => h('div', { class: 'mrow' },
      h('span', { class: 'mname', title: f.path || f.name }, `${i + 1}. ${f.name}`),
      h('button', { class: 'btn sm', title: 'Move up', disabled: i === 0, onclick: () => { [files[i - 1], files[i]] = [files[i], files[i - 1]]; render(); } }, '↑'),
      h('button', { class: 'btn sm', title: 'Move down', disabled: i === files.length - 1, onclick: () => { [files[i + 1], files[i]] = [files[i], files[i + 1]]; render(); } }, '↓'),
      h('button', { class: 'btn sm', title: 'Remove', onclick: () => { files.splice(i, 1); render(); } }, '✕'))));
    empty.style.display = files.length ? 'none' : '';
  };
  render();
  const add = h('button', { class: 'btn', onclick: async () => { const f = await window.folio.openDialog('pdf'); files.push(...f); render(); } }, 'Add PDFs…');
  const r = await modal({
    title: 'Merge PDFs', width: 520, body: [empty, list, add],
    buttons: [{ label: 'Cancel', value: null }, {
      label: 'Merge', value: true, primary: true,
      validate: async () => {
        if (files.length < 2) { toast('Add at least two PDFs to merge', 'warn'); return false; }
        try {
          const doc = await PL().PDFDocument.create();
          for (const f of files) {
            const src = await PL().PDFDocument.load(f.bytes, { updateMetadata: false });
            (await doc.copyPages(src, src.getPageIndices())).forEach((p) => doc.addPage(p));
          }
          out = await doc.save();
          return true;
        } catch (e) { toast('Could not merge: ' + e.message, 'error', 5000); return false; }
      }
    }]
  });
  return r === true ? out : null;
}
