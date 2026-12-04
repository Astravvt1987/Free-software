// Presentation tab: build slides with text, shapes and pictures. Saves .pptx and PDF, opens .pptx, full-screen present mode.
import { printDialog } from './print-dialog.js';
import { h, toast, modal, uid, baseName, stripExt, escapeHtml, bytesToDataUrl, confirmBox } from './util.js';
import { icon } from './icons.js';
import { popupMenu } from './doc-tab.js';

export const SLIDE_FORMATS = {
  pptx: { label: 'Presentation', ext: 'pptx', note: 'Opens in PowerPoint, Keynote and Google Slides' },
  pdf: { label: 'PDF document', ext: 'pdf', note: 'One slide per page, best for sharing' }
};

const W = 960, H = 540;
const FONTS = ['Calibri', 'Arial', 'Segoe UI', 'Georgia', 'Times New Roman', 'Verdana', 'Trebuchet MS', 'Courier New', 'Impact'];
const THEMES = {
  clean: { name: 'Clean', bg: '#ffffff', text: '#1d2b30', accent: '#0f626e', font: 'Calibri' },
  dark: { name: 'Midnight', bg: '#14212b', text: '#ffffff', accent: '#e8a317', font: 'Calibri' },
  teal: { name: 'Teal', bg: '#0f626e', text: '#ffffff', accent: '#ffd166', font: 'Calibri' },
  warm: { name: 'Warm', bg: '#fff7e6', text: '#3b2a1a', accent: '#d9480f', font: 'Georgia' },
  bold: { name: 'Bold', bg: '#111111', text: '#ffffff', accent: '#ff4d6d', font: 'Arial' }
};
const LAYOUTS = [['title', 'Title slide'], ['content', 'Title and text'], ['two', 'Two columns'], ['titleOnly', 'Title only'], ['blank', 'Blank']];

const tbtn = (ic, tip, onclick, cls = '') => {
  const b = h('button', { class: 'tbtn small ' + cls, title: tip, 'aria-label': tip, onclick }, h('span', { class: 'tic', html: icon(ic) }));
  b.addEventListener('mousedown', (e) => e.preventDefault());
  return b;
};
const lblBtn = (ic, label, tip, onclick) => {
  const b = h('button', { class: 'tbtn', title: tip, onclick }, h('span', { class: 'tic', html: icon(ic) }), h('span', { class: 'tlabel' }, label));
  b.addEventListener('mousedown', (e) => e.preventDefault());
  return b;
};
const sep = () => h('span', { class: 'vsep' });

// ---------- slide rendering (same code draws the editor, thumbnails, present mode and PDF) ----------
const baseObj = (o) => `left:${Math.min(o.x, o.type === 'line' ? o.x + o.w : o.x)}px;top:${Math.min(o.y, o.type === 'line' ? o.y + o.h : o.y)}px;width:${Math.abs(o.w)}px;height:${Math.abs(o.h)}px;`;
const textStyle = (o) => `font-family:'${o.font || 'Calibri'}',Calibri,'Segoe UI',Arial,sans-serif;font-size:${o.size || 24}px;color:${o.color || '#000'};font-weight:${o.bold ? 700 : 400};font-style:${o.italic ? 'italic' : 'normal'};text-align:${o.align || 'left'};`;

export function buildObj(o, images, { editor = false } = {}) {
  const el = document.createElement('div');
  el.className = 'sobj s-' + o.type; el.dataset.id = o.id;
  el.style.cssText = baseObj(o);
  if (o.type === 'text' || o.type === 'rect' || o.type === 'ellipse') {
    if (o.type !== 'text') {
      el.style.background = o.fill || 'transparent';
      if (o.lineW > 0) el.style.border = `${o.lineW}px solid ${o.line || '#000'}`;
      if (o.type === 'ellipse') el.style.borderRadius = '50%';
      el.style.boxSizing = 'border-box';
    } else if (o.fill) el.style.background = o.fill;
    const t = document.createElement('div');
    t.className = 'stext';
    t.style.cssText = textStyle(o) + `justify-content:${o.type === 'text' ? ({ top: 'flex-start', middle: 'center', bottom: 'flex-end' }[o.valign || 'top']) : 'center'};`;
    t.textContent = o.text || '';
    if (editor && !o.text) { t.dataset.hint = o.ph === 'title' ? 'Click to add title' : o.ph ? 'Click to add text' : ''; t.classList.add('empty'); }
    el.append(t);
  } else if (o.type === 'line') {
    const w = Math.abs(o.w) || 1, hh = Math.abs(o.h) || 1;
    const x1 = o.w < 0 ? w : 0, x2 = o.w < 0 ? 0 : w, y1 = o.h < 0 ? hh : 0, y2 = o.h < 0 ? 0 : hh;
    const lw = o.lineW || 3, mid = 'ar' + o.id;
    const pad = lw * 4;
    el.style.overflow = 'visible';
    el.innerHTML = `<svg width="${w}" height="${hh}" viewBox="0 0 ${w} ${hh}" style="overflow:visible;position:absolute;left:0;top:0">${o.arrow ? `<defs><marker id="${mid}" markerWidth="${pad}" markerHeight="${pad}" refX="${pad * 0.6}" refY="${pad / 2}" orient="auto" markerUnits="userSpaceOnUse"><path d="M0,0 L${pad},${pad / 2} L0,${pad} z" fill="${o.line || '#000'}"/></marker></defs>` : ''}<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${o.line || '#000'}" stroke-width="${lw}" stroke-linecap="round"${o.arrow ? ` marker-end="url(#${mid})"` : ''}/></svg>`;
  } else if (o.type === 'image') {
    const img = document.createElement('img');
    img.src = images.get(o.img) || ''; img.draggable = false; img.alt = '';
    img.style.cssText = 'width:100%;height:100%;object-fit:fill;display:block;pointer-events:none';
    el.append(img);
  }
  return el;
}

export function buildSlide(slide, images, opts = {}) {
  const el = document.createElement('div');
  el.className = 'slide-el';
  el.style.cssText = `width:${W}px;height:${H}px;background:${slide.bg || '#fff'};position:relative;overflow:hidden;`;
  for (const o of slide.objs) {
    if (!opts.editor && (o.type === 'text') && !String(o.text || '').trim() && !o.fill) continue; // empty placeholders never show
    el.append(buildObj(o, images, opts));
  }
  return el;
}

const SLIDE_CSS = `.sobj{position:absolute}.stext{width:100%;height:100%;box-sizing:border-box;padding:4px 6px;white-space:pre-wrap;word-break:break-word;display:flex;flex-direction:column;line-height:1.2;outline:none}.s-rect .stext,.s-ellipse .stext{text-align:center}`;

export class SlideTab {
  constructor({ name, path = null, format = null, deck = null, images = null }) {
    this.type = 'slides';
    this.id = uid();
    this.name = name || 'Presentation.pptx';
    this.path = path; this.format = format;
    this.images = images || new Map();
    this.theme = 'clean';
    this.deck = deck || { slides: [] };
    this.cur = 0; this.selId = null; this.editingId = null;
    this.version = 0; this.savedVersion = 0;
    this.undoStack = []; this.redoStack = [];
    this.onChange = () => {};
    this.scale = 1;
    this.buildUI();
    if (!this.deck.slides.length) this.deck.slides.push(this.makeSlide('title'));
    this.renderAll();
  }
  get title() { return this.name; }
  get dirty() { return this.version !== this.savedVersion; }
  get slide() { return this.deck.slides[this.cur]; }
  get th() { return THEMES[this.theme]; }
  get selObj() { return this.slide.objs.find((o) => o.id === this.selId) || null; }

  // ---------- slide content ----------
  tbox(x, y, w, hh, text, extra = {}) { const t = this.th; return { id: uid(), type: 'text', x, y, w, h: hh, text, font: t.font, size: 28, bold: false, italic: false, color: t.text, align: 'left', valign: 'top', ...extra }; }
  makeSlide(layout) {
    const t = this.th; const objs = [];
    if (layout === 'title') objs.push(this.tbox(80, 170, 800, 120, '', { size: 54, bold: true, align: 'center', valign: 'middle', ph: 'title' }), this.tbox(120, 300, 720, 80, '', { size: 28, align: 'center', color: t.accent, ph: 'body' }));
    else if (layout === 'content') objs.push(this.tbox(60, 36, 840, 90, '', { size: 40, bold: true, valign: 'middle', ph: 'title' }), this.tbox(60, 140, 840, 350, '', { size: 26, ph: 'body' }));
    else if (layout === 'two') objs.push(this.tbox(60, 36, 840, 90, '', { size: 40, bold: true, valign: 'middle', ph: 'title' }), this.tbox(60, 140, 405, 350, '', { size: 24, ph: 'body' }), this.tbox(495, 140, 405, 350, '', { size: 24, ph: 'body' }));
    else if (layout === 'titleOnly') objs.push(this.tbox(60, 36, 840, 90, '', { size: 40, bold: true, valign: 'middle', ph: 'title' }));
    return { id: uid(), bg: t.bg, notes: '', objs };
  }

  // ---------- UI ----------
  buildUI() {
    this.exportBtn = h('button', { class: 'tbtn', title: 'Save a copy as PowerPoint-format or PDF', onclick: () => this.showExportMenu() }, h('span', { class: 'tic', html: icon('download') }), h('span', { class: 'tlabel' }, 'Save as / Export'), h('span', { class: 'tic caret', html: icon('chevDown', 14) }));
    const fileRow = h('div', { class: 'toolbar' },
      h('div', { class: 'tgroup' },
        h('button', { class: 'tbtn', title: 'Open a presentation (Ctrl+O)', onclick: () => this.onOpenRequest && this.onOpenRequest() }, h('span', { class: 'tic', html: icon('open') }), h('span', { class: 'tlabel' }, 'Open')),
        h('button', { class: 'tbtn', title: 'Save (Ctrl+S)', onclick: () => this.save() }, h('span', { class: 'tic', html: icon('save') }), h('span', { class: 'tlabel' }, 'Save')),
        this.exportBtn,
        h('button', { class: 'tbtn', title: 'Print (Ctrl+P)', onclick: () => this.print() }, h('span', { class: 'tic', html: icon('printer') }), h('span', { class: 'tlabel' }, 'Print'))),
      h('div', { class: 'tgroup' }, tbtn('undo', 'Undo (Ctrl+Z)', () => this.undo()), tbtn('redo', 'Redo (Ctrl+Y)', () => this.redo())),
      h('div', { class: 'tgroup' },
        (this.newBtn = lblBtn('filePlus', 'New slide', 'Add a slide', () => this.showLayoutMenu(this.newBtn))),
        lblBtn('type', 'Text box', 'Add a text box', () => this.addText()),
        (this.shapeBtn = lblBtn('square', 'Shape', 'Add a shape or line', () => this.showShapeMenu(this.shapeBtn))),
        lblBtn('image', 'Picture', 'Add a picture', () => this.addImage()),
        (this.themeBtn = lblBtn('settings', 'Theme', 'Change colours and fonts for the whole presentation', () => this.showThemeMenu(this.themeBtn)))),
      h('div', { class: 'tgroup' }, h('button', { class: 'btn primary', title: 'Start the slide show (F5)', onclick: () => this.present(0) }, '▶ Present'), h('button', { class: 'btn', title: 'Start from this slide (Shift+F5)', onclick: () => this.present(this.cur) }, 'From this slide')));

    const colorBtn = (ic, tip, def, apply) => {
      const input = h('input', { type: 'color', value: def, class: 'hidden-input', tabindex: '-1' });
      const bar = h('span', { class: 'cbar', style: { background: def } });
      input.addEventListener('input', () => { bar.style.background = input.value; });
      input.addEventListener('change', () => { bar.style.background = input.value; apply(input.value); });
      const b = h('button', { class: 'tbtn small colorbtn', title: tip, 'aria-label': tip, onclick: () => input.click() }, h('span', { class: 'tic', html: icon(ic) }), bar, input);
      b.addEventListener('mousedown', (e) => e.preventDefault());
      b.sync = (v) => { if (v && /^#[0-9a-f]{6}$/i.test(v)) { bar.style.background = v; input.value = v; } };
      return b;
    };
    this.fontSel = h('select', { class: 'dd wide', title: 'Font', onchange: () => this.setProp({ font: this.fontSel.value }) }, FONTS.map((f) => h('option', { value: f, style: { fontFamily: f } }, f)));
    this.sizeIn = h('input', { class: 'sizein', type: 'number', min: '6', max: '200', value: '28', title: 'Font size', onchange: () => this.setProp({ size: Math.max(6, Math.min(200, +this.sizeIn.value || 24)) }) });
    this.sizeIn.addEventListener('keydown', (e) => e.stopPropagation());
    this.bBtn = tbtn('bold', 'Bold', () => this.setProp({ bold: !(this.selObj && this.selObj.bold) }));
    this.iBtn = tbtn('italic', 'Italic', () => this.setProp({ italic: !(this.selObj && this.selObj.italic) }));
    this.alBtns = { left: tbtn('alignLeft', 'Align left', () => this.setProp({ align: 'left' })), center: tbtn('alignCenter', 'Align centre', () => this.setProp({ align: 'center' })), right: tbtn('alignRight', 'Align right', () => this.setProp({ align: 'right' })) };
    this.cText = colorBtn('fontColor', 'Text colour', '#000000', (v) => this.setProp({ color: v }));
    this.cFill = colorBtn('highlighter', 'Fill colour', '#0f626e', (v) => this.setProp({ fill: v }));
    this.cLine = colorBtn('pencil', 'Outline / line colour', '#000000', (v) => this.setProp({ line: v, lineW: (this.selObj && this.selObj.lineW) || 3 }));
    this.lwSel = h('select', { class: 'dd', title: 'Line thickness', onchange: () => this.setProp({ lineW: +this.lwSel.value, line: (this.selObj && this.selObj.line) || '#000000' }) }, [[0, 'No line'], [1, '1 px'], [2, '2 px'], [3, '3 px'], [5, '5 px'], [8, '8 px']].map(([v, l]) => h('option', { value: v }, l)));
    this.fmtRow = h('div', { class: 'toolbar fmt' }, this.fontSel, this.sizeIn, this.bBtn, this.iBtn, this.cText, sep(), this.alBtns.left, this.alBtns.center, this.alBtns.right, sep(), this.cFill,
      txtBtn('No fill', () => this.setProp({ fill: null })), this.cLine, this.lwSel, sep(),
      h('button', { class: 'btn sm', onclick: () => this.arrange('front') }, 'Bring to front'), h('button', { class: 'btn sm', onclick: () => this.arrange('back') }, 'Send to back'),
      h('button', { class: 'btn sm', onclick: () => this.duplicateObj() }, 'Duplicate'), h('button', { class: 'btn sm danger', onclick: () => this.deleteObj() }, 'Delete'),
      h('span', { class: 'spacer' }), colorBtn('highlighter', 'Slide background colour', '#ffffff', (v) => this.setSlideBg(v)), h('span', { class: 'plabel' }, 'Background'));

    // slide list
    this.list = h('div', { class: 'slide-list' });
    this.listWrap = h('div', { class: 'slide-side' }, this.list,
      h('div', { class: 'slide-side-btns' }, tbtn('plus', 'Add a slide', () => this.addSlide('content')), tbtn('copy', 'Duplicate slide', () => this.duplicateSlide(this.cur)), tbtn('arrowUp', 'Move slide up', () => this.moveSlide(this.cur, -1)), tbtn('arrowDown', 'Move slide down', () => this.moveSlide(this.cur, 1)), tbtn('trash', 'Delete slide', () => this.deleteSlide(this.cur))));
    // stage
    this.stageHolder = h('div', { class: 'stage-holder' });
    this.stageBox = h('div', { class: 'stage-box' }, this.stageHolder);
    this.stageArea = h('div', { class: 'stage-area', tabindex: '0' }, this.stageBox);
    this.notes = h('textarea', { class: 'notes', placeholder: 'Speaker notes (only you see these)', rows: '2', 'aria-label': 'Speaker notes' });
    this.notes.addEventListener('input', () => { this.slide.notes = this.notes.value; this.touch(); });
    this.notes.addEventListener('focus', () => { this._notesBefore = this.dump(); });
    this.notes.addEventListener('blur', () => { if (this._notesBefore && this._notesBefore !== this.dump()) { this.undoStack.push(this._notesBefore); this.redoStack = []; } this._notesBefore = null; });
    this.notes.addEventListener('keydown', (e) => e.stopPropagation());
    this.status = h('div', { class: 'statusbar' }, (this.countEl = h('span', {}, '')), h('div', { class: 'spacer' }), h('span', { class: 'pgnote' }, 'Double-click text to edit · Arrow keys nudge · Delete removes'));
    const main = h('div', { class: 'slide-main' }, this.stageArea, this.notes);
    this.el = h('div', { class: 'tabview slide-tab' }, fileRow, this.fmtRow, h('div', { class: 'slide-body' }, this.listWrap, main), this.status);

    this.stageArea.addEventListener('mousedown', (e) => this.onStageDown(e));
    this.stageArea.addEventListener('dblclick', (e) => this.onStageDbl(e));
    this.stageArea.addEventListener('keydown', (e) => this.onStageKey(e));
    this.ro = new ResizeObserver(() => this.fit());
    this.ro.observe(this.stageArea);
    this.el.addEventListener('paste', (e) => this.onPaste(e));
  }

  // ---------- rendering ----------
  renderAll() { this.renderList(); this.renderStage(); this.renderFmt(); }
  fit() {
    const aw = this.stageArea.clientWidth - 48, ah = this.stageArea.clientHeight - 40;
    if (aw <= 0 || ah <= 0) return;
    this.scale = Math.max(0.2, Math.min(aw / W, ah / H));
    this.stageBox.style.width = W * this.scale + 'px'; this.stageBox.style.height = H * this.scale + 'px';
    this.stageHolder.style.transform = `scale(${this.scale})`;
  }
  renderStage() {
    this.stageHolder.replaceChildren();
    const s = buildSlide(this.slide, this.images, { editor: true });
    s.classList.add('editing-slide');
    this.stageHolder.append(s);
    this.slideEl = s;
    this.notes.value = this.slide.notes || '';
    this.fit();
    this.drawSelection();
    this.countEl.textContent = `Slide ${this.cur + 1} of ${this.deck.slides.length}`;
  }
  objEl(id) { return this.slideEl && this.slideEl.querySelector(`[data-id="${id}"]`); }
  refreshObj(o) {
    const old = this.objEl(o.id); if (!old) return;
    const el = buildObj(o, this.images, { editor: true });
    old.replaceWith(el);
    this.drawSelection();
  }
  renderList() {
    this.list.replaceChildren(...this.deck.slides.map((s, i) => {
      const holder = h('div', { class: 'thumb-inner' }); holder.append(buildSlide(s, this.images));
      const t = h('div', { class: 'thumb' + (i === this.cur ? ' active' : ''), draggable: 'true', 'data-i': i },
        h('span', { class: 'thumb-n' }, String(i + 1)), h('div', { class: 'thumb-view' }, holder));
      t.addEventListener('click', () => this.goTo(i));
      t.addEventListener('contextmenu', (e) => { e.preventDefault(); this.goTo(i); popupMenu({ getBoundingClientRect: () => ({ left: e.clientX, right: e.clientX, top: e.clientY, bottom: e.clientY }) }, [{ label: 'New slide after this', onclick: () => this.showLayoutMenu(t) }, { label: 'Duplicate slide', onclick: () => this.duplicateSlide(i) }, { label: 'Delete slide', onclick: () => this.deleteSlide(i) }]); });
      t.addEventListener('dragstart', (e) => { e.dataTransfer.setData('text/x-folio-slide', String(i)); e.dataTransfer.effectAllowed = 'move'; });
      t.addEventListener('dragover', (e) => { if ([...e.dataTransfer.types].includes('text/x-folio-slide')) { e.preventDefault(); t.classList.add('drop'); } });
      t.addEventListener('dragleave', () => t.classList.remove('drop'));
      t.addEventListener('drop', (e) => { t.classList.remove('drop'); const from = +e.dataTransfer.getData('text/x-folio-slide'); if (!Number.isNaN(from) && from !== i) { e.preventDefault(); this.reorderSlide(from, i); } });
      return t;
    }));
    this.list.querySelectorAll('.thumb-inner').forEach((x) => { x.style.transform = 'scale(' + (this.list.clientWidth ? Math.min(0.2, (this.list.clientWidth - 40) / W) : 0.2) + ')'; });
  }
  refreshThumb(i) {
    const t = this.list.children[i]; if (!t) return;
    const holder = t.querySelector('.thumb-inner'); const k = holder.style.transform;
    holder.replaceChildren(buildSlide(this.deck.slides[i], this.images)); holder.style.transform = k;
  }
  renderFmt() {
    const o = this.selObj;
    const isText = o && (o.type === 'text' || o.type === 'rect' || o.type === 'ellipse');
    const isShape = o && o.type !== 'text' && o.type !== 'image';
    [this.fontSel, this.sizeIn, this.bBtn, this.iBtn, this.cText, ...Object.values(this.alBtns)].forEach((b) => { b.disabled = !isText; b.classList.toggle('dim', !isText); });
    [this.cFill, this.cLine, this.lwSel].forEach((b) => { b.disabled = !(isShape || (o && o.type === 'text' && b === this.cFill)); });
    this.cLine.disabled = !isShape; this.lwSel.disabled = !isShape;
    if (o) {
      this.fontSel.value = FONTS.includes(o.font) ? o.font : this.fontSel.value;
      this.sizeIn.value = o.size || 24;
      this.bBtn.classList.toggle('active', !!o.bold); this.iBtn.classList.toggle('active', !!o.italic);
      for (const k of Object.keys(this.alBtns)) this.alBtns[k].classList.toggle('active', (o.align || (o.type === 'text' ? 'left' : 'center')) === k);
      this.cText.sync(o.color); this.cFill.sync(o.fill); this.cLine.sync(o.line);
      this.lwSel.value = String(o.lineW ?? 0);
    }
  }

  // ---------- selection overlay ----------
  select(id) { this.selId = id; this.drawSelection(); this.renderFmt(); }
  drawSelection() {
    this.stageHolder.querySelectorAll('.sel-box').forEach((n) => n.remove());
    const o = this.selObj; if (!o || this.editingId) return;
    const box = h('div', { class: 'sel-box' });
    if (o.type === 'line') {
      const bx = Math.min(o.x, o.x + o.w), by = Math.min(o.y, o.y + o.h);
      Object.assign(box.style, { left: bx + 'px', top: by + 'px', width: Math.abs(o.w) + 'px', height: Math.abs(o.h) + 'px', border: 'none' });
      box.append(h('div', { class: 'handle', 'data-h': 'p1', style: { left: (o.x - bx) + 'px', top: (o.y - by) + 'px' } }), h('div', { class: 'handle', 'data-h': 'p2', style: { left: (o.x + o.w - bx) + 'px', top: (o.y + o.h - by) + 'px' } }));
    } else {
      Object.assign(box.style, { left: o.x + 'px', top: o.y + 'px', width: o.w + 'px', height: o.h + 'px' });
      for (const [k, [fx, fy]] of Object.entries({ nw: [0, 0], n: [.5, 0], ne: [1, 0], e: [1, .5], se: [1, 1], s: [.5, 1], sw: [0, 1], w: [0, .5] })) box.append(h('div', { class: 'handle h-' + k, 'data-h': k, style: { left: fx * 100 + '%', top: fy * 100 + '%' } }));
    }
    this.slideEl.append(box);
  }

  // ---------- history ----------
  dump() { return JSON.stringify({ slides: this.deck.slides, theme: this.theme }); }
  load(json) { const d = JSON.parse(json); this.deck.slides = d.slides; this.theme = d.theme; this.cur = Math.min(this.cur, this.deck.slides.length - 1); this.selId = null; this.editingId = null; this.renderAll(); }
  touch() { this.version++; this.onChange(); this.touchThumb(); }
  touchThumb() { clearTimeout(this._tt); this._tt = setTimeout(() => this.refreshThumb(this.cur), 150); }
  mutate(fn, { full = false } = {}) {
    const before = this.dump();
    fn();
    this.undoStack.push(before); if (this.undoStack.length > 100) this.undoStack.shift();
    this.redoStack = []; this.version++; this.onChange();
    if (full) this.renderAll(); else { this.renderStage(); this.refreshThumb(this.cur); this.renderFmt(); }
  }
  undo() { if (!this.undoStack.length || this.editingId) return; this.redoStack.push(this.dump()); this.load(this.undoStack.pop()); this.version--; this.onChange(); }
  redo() { if (!this.redoStack.length || this.editingId) return; this.undoStack.push(this.dump()); this.load(this.redoStack.pop()); this.version++; this.onChange(); }

  // ---------- slides ----------
  goTo(i) { if (this.editingId) this.finishEdit(); this.cur = Math.max(0, Math.min(this.deck.slides.length - 1, i)); this.selId = null; this.list.querySelectorAll('.thumb').forEach((t, k) => t.classList.toggle('active', k === this.cur)); this.renderStage(); this.renderFmt(); const t = this.list.children[this.cur]; if (t) t.scrollIntoView({ block: 'nearest' }); }
  showLayoutMenu(anchor) { popupMenu(anchor, LAYOUTS.map(([k, l]) => ({ label: l, icon: 'filePlus', onclick: () => this.addSlide(k) }))); }
  addSlide(layout) { this.mutate(() => { this.deck.slides.splice(this.cur + 1, 0, this.makeSlide(layout)); this.cur++; this.selId = null; }, { full: true }); }
  duplicateSlide(i) { this.mutate(() => { const c = JSON.parse(JSON.stringify(this.deck.slides[i])); c.id = uid(); c.objs.forEach((o) => { o.id = uid(); }); this.deck.slides.splice(i + 1, 0, c); this.cur = i + 1; this.selId = null; }, { full: true }); }
  async deleteSlide(i) {
    if (this.deck.slides.length === 1) { this.mutate(() => { this.deck.slides[0] = this.makeSlide('title'); this.selId = null; }, { full: true }); return; }
    this.mutate(() => { this.deck.slides.splice(i, 1); this.cur = Math.min(this.cur, this.deck.slides.length - 1); this.selId = null; }, { full: true });
  }
  moveSlide(i, d) { const j = i + d; if (j < 0 || j >= this.deck.slides.length) return; this.reorderSlide(i, j); }
  reorderSlide(from, to) { this.mutate(() => { const [s] = this.deck.slides.splice(from, 1); this.deck.slides.splice(to, 0, s); this.cur = to; }, { full: true }); }
  setSlideBg(v) { this.mutate(() => { this.slide.bg = v; }); }

  // ---------- objects ----------
  addObj(o) { this.mutate(() => { this.slide.objs.push(o); this.selId = o.id; }); }
  addText() { const o = this.tbox(300, 220, 360, 80, 'Text', { size: 28 }); this.addObj(o); this.startEdit(o.id, true); }
  showShapeMenu(anchor) {
    popupMenu(anchor, [
      { label: 'Rectangle', onclick: () => this.addShape('rect') }, { label: 'Ellipse', onclick: () => this.addShape('ellipse') },
      { label: 'Line', onclick: () => this.addShape('line') }, { label: 'Arrow', onclick: () => this.addShape('arrow') }]);
  }
  addShape(k) {
    const t = this.th;
    if (k === 'line' || k === 'arrow') this.addObj({ id: uid(), type: 'line', x: 300, y: 270, w: 300, h: 0, line: t.accent, lineW: 4, arrow: k === 'arrow' });
    else this.addObj({ id: uid(), type: k, x: 330, y: 190, w: 300, h: 160, fill: t.accent, line: t.accent, lineW: 0, text: '', font: t.font, size: 28, bold: false, italic: false, color: '#ffffff', align: 'center' });
  }
  async addImage() {
    const f = await window.folio.pickImage(); if (!f) return;
    await this.insertImage(bytesToDataUrl(f.bytes, f.ext === '.png' ? 'image/png' : 'image/jpeg'));
  }
  insertImage(src) {
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        const id = uid(); this.images.set(id, src);
        let w = img.naturalWidth, hh = img.naturalHeight; const k = Math.min(1, 640 / w, 400 / hh); w *= k; hh *= k;
        this.addObj({ id: uid(), type: 'image', x: Math.round((W - w) / 2), y: Math.round((H - hh) / 2), w: Math.round(w), h: Math.round(hh), img: id });
        resolve();
      };
      img.onerror = () => { toast('Could not read that picture', 'error'); resolve(); };
      img.src = src;
    });
  }
  onPaste(e) {
    if (this.editingId || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLInputElement) return;
    const item = [...(e.clipboardData?.items || [])].find((i) => i.type.startsWith('image/'));
    if (item) { e.preventDefault(); const r = new FileReader(); r.onload = () => this.insertImage(r.result); r.readAsDataURL(item.getAsFile()); return; }
    if (this.objClip) { e.preventDefault(); this.pasteObj(); }
  }
  setProp(patch) {
    const o = this.selObj; if (!o) return;
    this.mutate(() => { for (const [k, v] of Object.entries(patch)) { if (v === null) delete o[k]; else o[k] = v; } if (o.ph && (patch.text !== undefined)) delete o.ph; });
  }
  arrange(where) {
    const o = this.selObj; if (!o) return;
    this.mutate(() => { const a = this.slide.objs; const i = a.indexOf(o); a.splice(i, 1); where === 'front' ? a.push(o) : a.unshift(o); });
  }
  deleteObj() { const o = this.selObj; if (!o) return; this.mutate(() => { this.slide.objs = this.slide.objs.filter((x) => x !== o); this.selId = null; }); }
  duplicateObj() { const o = this.selObj; if (!o) return; this.mutate(() => { const c = { ...o, id: uid(), x: o.x + 20, y: o.y + 20 }; this.slide.objs.push(c); this.selId = c.id; }); }
  pasteObj() { if (!this.objClip) return; this.mutate(() => { const c = { ...this.objClip, id: uid(), x: this.objClip.x + 20, y: this.objClip.y + 20 }; this.objClip = { ...c }; this.slide.objs.push(c); this.selId = c.id; }); }

  // ---------- mouse on the stage ----------
  stagePoint(e) { const r = this.stageHolder.getBoundingClientRect(); return { x: (e.clientX - r.left) / this.scale, y: (e.clientY - r.top) / this.scale }; }
  onStageDown(e) {
    if (e.button !== 0) return;
    if (e.target.closest('.stext[contenteditable]')) return; // text being edited
    if (this.editingId) this.finishEdit();
    const handle = e.target.closest('.handle');
    const objEl = e.target.closest('.sobj');
    if (!handle && !objEl && !e.target.closest('.slide-el')) { this.stageArea.focus(); this.select(null); return; }
    e.preventDefault(); this.stageArea.focus({ preventScroll: true });
    const p = this.stagePoint(e);
    if (handle) { this.beginDrag('resize', p, handle.dataset.h); return; }
    if (objEl) { this.select(objEl.dataset.id); this.beginDrag('move', p); } else this.select(null);
  }
  beginDrag(kind, p, handle) {
    const o = this.selObj; if (!o) return;
    const d = { kind, p0: p, handle, start: { x: o.x, y: o.y, w: o.w, h: o.h }, before: this.dump(), moved: false };
    const move = (ev) => this.onDragMove(ev, d);
    const up = () => {
      window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up);
      if (d.moved) { this.undoStack.push(d.before); if (this.undoStack.length > 100) this.undoStack.shift(); this.redoStack = []; this.version++; this.onChange(); this.refreshThumb(this.cur); }
    };
    window.addEventListener('mousemove', move); window.addEventListener('mouseup', up);
  }
  onDragMove(e, d) {
    const o = this.selObj; if (!o) return;
    const p = this.stagePoint(e); let dx = p.x - d.p0.x, dy = p.y - d.p0.y;
    if (!d.moved && Math.hypot(dx, dy) * this.scale < 3) return;
    d.moved = true;
    const s = d.start;
    if (d.kind === 'move') {
      o.x = Math.round(s.x + dx); o.y = Math.round(s.y + dy);
      // snap to the slide centre lines
      const cx = o.x + o.w / 2, cy = o.y + o.h / 2;
      if (Math.abs(cx - W / 2) < 6) o.x = Math.round(W / 2 - o.w / 2);
      if (Math.abs(cy - H / 2) < 6) o.y = Math.round(H / 2 - o.h / 2);
    } else if (o.type === 'line') {
      if (d.handle === 'p1') { o.x = Math.round(s.x + dx); o.y = Math.round(s.y + dy); o.w = Math.round(s.w - dx); o.h = Math.round(s.h - dy); }
      else { o.w = Math.round(s.w + dx); o.h = Math.round(s.h + dy); }
      if (e.shiftKey) { if (Math.abs(o.w) > Math.abs(o.h) * 2) o.h = 0; else if (Math.abs(o.h) > Math.abs(o.w) * 2) o.w = 0; }
    } else {
      let { x, y, w, h: hh } = s; const k = d.handle;
      if (k.includes('e')) w = s.w + dx; if (k.includes('s')) hh = s.h + dy;
      if (k.includes('w')) { w = s.w - dx; x = s.x + dx; } if (k.includes('n')) { hh = s.h - dy; y = s.y + dy; }
      if ((o.type === 'image' || e.shiftKey) && k.length === 2) { const r = s.w / s.h; if (Math.abs(w - s.w) > Math.abs((hh - s.h) * r)) hh = w / r; else w = hh * r; if (k.includes('w')) x = s.x + s.w - w; if (k.includes('n')) y = s.y + s.h - hh; }
      if (w < 12) { if (k.includes('w')) x -= 12 - w; w = 12; } if (hh < 12) { if (k.includes('n')) y -= 12 - hh; hh = 12; }
      Object.assign(o, { x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(hh) });
    }
    this.refreshObj(o);
  }
  onStageDbl(e) {
    const objEl = e.target.closest('.sobj'); if (!objEl) return;
    const o = this.slide.objs.find((x) => x.id === objEl.dataset.id);
    if (o && (o.type === 'text' || o.type === 'rect' || o.type === 'ellipse')) this.startEdit(o.id);
  }

  // ---------- text editing ----------
  startEdit(id, selectAll = false) {
    this.select(id); this.editingId = id; this.drawSelection();
    const el = this.objEl(id); if (!el) return;
    const t = el.querySelector('.stext'); const o = this.selObj;
    this._editBefore = this.dump(); this._editText = o.text || '';
    t.classList.remove('empty'); t.setAttribute('contenteditable', 'plaintext-only'); t.spellcheck = true;
    t.focus();
    const r = document.createRange(); r.selectNodeContents(t); if (!selectAll) r.collapse(false);
    const s = getSelection(); s.removeAllRanges(); s.addRange(r);
    t.addEventListener('keydown', (ev) => { ev.stopPropagation(); if (ev.key === 'Escape') { ev.preventDefault(); this.finishEdit(); this.stageArea.focus(); } });
    t.addEventListener('blur', () => { if (this.editingId === id) this.finishEdit(); }, { once: true });
  }
  finishEdit() {
    const id = this.editingId; if (!id) return;
    this.editingId = null;
    const o = this.slide.objs.find((x) => x.id === id); const el = this.objEl(id);
    if (o && el) {
      const t = el.querySelector('.stext');
      const text = t.innerText.replace(/\n$/, '').replace(/\r/g, '');
      if (text !== this._editText) {
        o.text = text; delete o.ph;
        if (o.type === 'text' && t.scrollHeight > o.h) o.h = Math.ceil(t.scrollHeight); // grow to fit, never shrink
        this.undoStack.push(this._editBefore); this.redoStack = []; this.version++; this.onChange();
      }
      this.refreshObj(o); this.refreshThumb(this.cur);
    }
    this.drawSelection(); this.renderFmt();
  }

  // ---------- keyboard ----------
  onStageKey(e) {
    if (this.editingId) return;
    const ctrl = e.ctrlKey || e.metaKey, k = e.key, o = this.selObj;
    const nudge = e.shiftKey ? 10 : 1;
    if (o && (k === 'ArrowLeft' || k === 'ArrowRight' || k === 'ArrowUp' || k === 'ArrowDown')) {
      e.preventDefault();
      const before = this.dump();
      o.x += k === 'ArrowLeft' ? -nudge : k === 'ArrowRight' ? nudge : 0; o.y += k === 'ArrowUp' ? -nudge : k === 'ArrowDown' ? nudge : 0;
      clearTimeout(this._nt); if (!this._nb) this._nb = before; this._nt = setTimeout(() => { this.undoStack.push(this._nb); this._nb = null; this.redoStack = []; this.version++; this.onChange(); }, 400);
      this.refreshObj(o); this.touchThumb();
    } else if (!o && (k === 'ArrowLeft' || k === 'ArrowUp')) { e.preventDefault(); this.goTo(this.cur - 1); }
    else if (!o && (k === 'ArrowRight' || k === 'ArrowDown')) { e.preventDefault(); this.goTo(this.cur + 1); }
    else if (k === 'PageUp') { e.preventDefault(); this.goTo(this.cur - 1); }
    else if (k === 'PageDown') { e.preventDefault(); this.goTo(this.cur + 1); }
    else if ((k === 'Delete' || k === 'Backspace') && o) { e.preventDefault(); this.deleteObj(); }
    else if (k === 'Enter' && o && o.type !== 'line' && o.type !== 'image') { e.preventDefault(); this.startEdit(o.id); }
    else if (k === 'Escape') { this.select(null); }
    else if (ctrl && k.toLowerCase() === 'd' && o) { e.preventDefault(); this.duplicateObj(); }
    else if (ctrl && k.toLowerCase() === 'c' && o) { e.preventDefault(); this.objClip = { ...o }; }
    else if (ctrl && k.toLowerCase() === 'x' && o) { e.preventDefault(); this.objClip = { ...o }; this.deleteObj(); }
    else if (ctrl && k.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? this.redo() : this.undo(); }
    else if (ctrl && k.toLowerCase() === 'y') { e.preventDefault(); this.redo(); }
    else if (k === 'F5') { e.preventDefault(); this.present(e.shiftKey ? this.cur : 0); }
  }
  onKeydown(e) {
    const ctrl = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
    if (ctrl && k === 'p') { e.preventDefault(); this.print(); return true; }
    if (e.key === 'F5' && !(e.target instanceof HTMLInputElement)) { e.preventDefault(); this.present(e.shiftKey ? this.cur : 0); return true; }
    return false;
  }

  // ---------- themes ----------
  showThemeMenu(anchor) { popupMenu(anchor, Object.entries(THEMES).map(([k, t]) => ({ label: t.name + (k === this.theme ? '  ✓' : ''), note: `${t.font} on ${t.bg}`, onclick: () => this.applyTheme(k) }))); }
  applyTheme(key) {
    const a = THEMES[this.theme], b = THEMES[key]; if (a === b) return;
    this.mutate(() => {
      for (const s of this.deck.slides) {
        if (s.bg === a.bg) s.bg = b.bg;
        for (const o of s.objs) {
          if (o.color === a.text) o.color = b.text; else if (o.color === a.accent) o.color = b.accent;
          if (o.fill === a.accent) o.fill = b.accent; if (o.line === a.accent) o.line = b.accent;
          if (o.font === a.font) o.font = b.font;
        }
      }
      this.theme = key;
    }, { full: true });
  }

  // ---------- present ----------
  present(start = 0) {
    if (this.editingId) this.finishEdit();
    let i = Math.max(0, Math.min(start, this.deck.slides.length - 1));
    const wrap = h('div', { class: 'present' });
    const stage = h('div', { class: 'present-stage' });
    const info = h('div', { class: 'present-info' });
    wrap.append(stage, info);
    const show = () => {
      const s = buildSlide(this.deck.slides[i], this.images);
      const k = Math.min(window.innerWidth / W, window.innerHeight / H);
      stage.style.cssText = `width:${W * k}px;height:${H * k}px`;
      s.style.transformOrigin = 'top left'; s.style.transform = `scale(${k})`;
      stage.replaceChildren(s);
      info.textContent = `${i + 1} / ${this.deck.slides.length}`;
    };
    const next = () => { if (i < this.deck.slides.length - 1) { i++; show(); } else close(); };
    const prev = () => { if (i > 0) { i--; show(); } };
    const onKey = (e) => {
      e.stopPropagation();
      if (['ArrowRight', 'ArrowDown', 'PageDown', ' ', 'Enter'].includes(e.key)) { e.preventDefault(); next(); }
      else if (['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace'].includes(e.key)) { e.preventDefault(); prev(); }
      else if (e.key === 'Escape') { e.preventDefault(); close(); }
      else if (e.key === 'Home') { i = 0; show(); } else if (e.key === 'End') { i = this.deck.slides.length - 1; show(); }
    };
    const onResize = () => show();
    const close = () => {
      document.removeEventListener('keydown', onKey, true); window.removeEventListener('resize', onResize);
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
      wrap.remove(); this.goTo(i); this.stageArea.focus();
    };
    wrap.addEventListener('click', next);
    wrap.addEventListener('contextmenu', (e) => { e.preventDefault(); prev(); });
    document.addEventListener('keydown', onKey, true); window.addEventListener('resize', onResize);
    document.body.append(wrap);
    show();
    if (wrap.requestFullscreen) wrap.requestFullscreen().catch(() => {});
    document.addEventListener('fullscreenchange', function f() { if (!document.fullscreenElement) { document.removeEventListener('fullscreenchange', f); if (wrap.isConnected) close(); } });
  }

  // ---------- export / save ----------
  deckForExport() {
    return { slides: this.deck.slides.map((s) => ({ ...s, objs: s.objs.map((o) => (o.type === 'image' ? { ...o, src: this.images.get(o.img) } : o)) })) };
  }
  pagesHtml() {
    const slides = this.deck.slides.map((s) => buildSlide(s, this.images).outerHTML).join('');
    return `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(stripExt(this.name))}</title><style>@page{size:${W}px ${H}px;margin:0}html,body{margin:0;padding:0}.slide-el{page-break-after:always;break-after:page}.slide-el:last-child{page-break-after:auto;break-after:auto}${SLIDE_CSS}</style></head><body>${slides}</body></html>`;
  }
  async serialize(fmt) {
    if (fmt === 'pptx') return await window.folio.exportPptx({ deck: this.deckForExport(), title: stripExt(this.name) });
    if (fmt === 'pdf') return await window.folio.htmlToPdf({ html: this.pagesHtml(), width: W, height: H });
    throw new Error('Unknown format');
  }
  busy(on) {
    if (!this._busyEl) { this._busyEl = h('div', { class: 'busy hidden' }, h('div', { class: 'spinner' }), h('span', {}, 'Working…')); this.el.append(this._busyEl); }
    this._busyEl.classList.toggle('hidden', !on);
  }
  showExportMenu() { popupMenu(this.exportBtn, Object.entries(SLIDE_FORMATS).map(([k, f]) => ({ label: `Save as ${f.label} (.${f.ext})…`, note: f.note, icon: 'fileText', onclick: () => this.exportAs(k) }))); }
  async writeTo(p, fmt) { if (this.editingId) this.finishEdit(); this.busy(true); try { const bytes = await this.serialize(fmt); await window.folio.saveToPath({ bytes, filePath: p }); } finally { this.busy(false); } }
  async exportAs(fmt) {
    const f = SLIDE_FORMATS[fmt];
    let p = await window.folio.askSavePath({ title: 'Save as ' + f.label, defaultPath: stripExt(this.name) + '.' + f.ext, filters: [{ name: f.label, extensions: [f.ext] }] });
    if (!p) return false;
    if (!p.toLowerCase().endsWith('.' + f.ext)) p += '.' + f.ext;
    try {
      await this.writeTo(p, fmt);
      if (fmt === 'pptx') { this.path = p; this.format = 'pptx'; this.name = baseName(p); this.savedVersion = this.version; this.onChange(); }
      toast(`Saved ${baseName(p)}`, 'success'); return true;
    } catch (e) { console.error(e); toast('Could not save: ' + (e.message || e), 'error', 6000); return false; }
  }
  async save(saveAs = false) {
    if (!saveAs && this.path && this.format === 'pptx') {
      try { await this.writeTo(this.path, 'pptx'); this.savedVersion = this.version; this.onChange(); toast('Saved ' + this.name, 'success'); return true; }
      catch (e) { toast('Could not save: ' + (e.message || e), 'error', 6000); return false; }
    }
    return this.saveAsDialog();
  }
  async saveAsDialog() {
    let p = await window.folio.askSavePath({ title: 'Save presentation', defaultPath: stripExt(this.name) + '.pptx', filters: Object.entries(SLIDE_FORMATS).map(([k, f]) => ({ name: `${f.label} (.${k})`, extensions: [k] })) });
    if (!p) return false;
    let ext = (p.match(/\.([a-z0-9]+)$/i) || [])[1]?.toLowerCase();
    if (!ext || !SLIDE_FORMATS[ext]) { ext = 'pptx'; p += '.pptx'; }
    try {
      await this.writeTo(p, ext);
      if (ext === 'pptx') { this.path = p; this.format = 'pptx'; this.name = baseName(p); this.savedVersion = this.version; this.onChange(); }
      toast(`Saved ${baseName(p)}`, 'success'); return true;
    } catch (e) { console.error(e); toast('Could not save: ' + (e.message || e), 'error', 6000); return false; }
  }
  async print() { try { await printDialog({ title: 'Print: ' + (this.name || 'Slides'), canLayout: false, orientation: 'landscape', getPdf: async () => window.folio.htmlToPdf({ html: this.pagesHtml(), width: W, height: H }) }); } catch (e) { toast('Could not print: ' + e.message, 'error'); } }

  // ---------- lifecycle ----------
  snapshot() { return null; }
  onShow() { this.fit(); this.renderList(); setTimeout(() => this.stageArea.focus({ preventScroll: true }), 0); }
  onHide() { if (this.editingId) this.finishEdit(); }
  onResize() { this.fit(); }
  destroy() { this.ro.disconnect(); this.el.remove(); }
}

function txtBtn(label, onclick) { const b = h('button', { class: 'btn sm', onclick }, label); b.addEventListener('mousedown', (e) => e.preventDefault()); return b; }

// ---------- opening .pptx (ours and, as far as possible, other people's) ----------
const EMU_PT = 12700;
const NS_A = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const qa = (n, name) => [...n.getElementsByTagNameNS('*', name)];
const q1 = (n, name) => n.getElementsByTagNameNS('*', name)[0] || null;
const child = (n, name) => [...n.children].find((c) => c.localName === name) || null;
const SCHEME = { tx1: '#000000', dk1: '#000000', bg1: '#ffffff', lt1: '#ffffff', tx2: '#44546a', dk2: '#44546a', bg2: '#e7e6e6', lt2: '#e7e6e6', accent1: '#4472c4', accent2: '#ed7d31', accent3: '#a5a5a5', accent4: '#ffc000', accent5: '#5b9bd5', accent6: '#70ad47' };
function colorOf(fillParent) {
  if (!fillParent) return null;
  const sf = child(fillParent, 'solidFill'); if (!sf) return null;
  const c = sf.firstElementChild; if (!c) return null;
  if (c.localName === 'srgbClr') return '#' + c.getAttribute('val').toLowerCase();
  if (c.localName === 'schemeClr') return SCHEME[c.getAttribute('val')] || null;
  return null;
}

export async function importPptx(bytes) {
  if (!window.JSZip) throw new Error('The presentation reader is not available.');
  const zip = await window.JSZip.loadAsync(bytes);
  const read = async (p) => { const f = zip.file(p.replace(/^\//, '')); return f ? await f.async('string') : null; };
  const parse = (xml) => new DOMParser().parseFromString(xml, 'application/xml');
  const pres = await read('ppt/presentation.xml'); if (!pres) throw new Error('This does not look like a presentation file.');
  const pdoc = parse(pres);
  const sz = q1(pdoc, 'sldSz'); const sw = sz ? +sz.getAttribute('cx') : 12192000, sh = sz ? +sz.getAttribute('cy') : 6858000;
  const k = Math.min(W / sw, H / sh); // EMU -> our pixels (uniform, centred on our 16:9 canvas)
  const offX = (W - sw * k) / 2, offY = (H - sh * k) / 2;
  const rels = parse(await read('ppt/_rels/presentation.xml.rels'));
  const relTarget = new Map(qa(rels, 'Relationship').map((r) => [r.getAttribute('Id'), r.getAttribute('Target')]));
  const order = qa(pdoc, 'sldId').map((s) => relTarget.get(s.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id'))).filter(Boolean);
  const images = new Map(); const slides = []; const skipped = new Set();
  for (const target of order) {
    const spath = 'ppt/' + target.replace(/^\/?(ppt\/)?/, '');
    const xml = await read(spath); if (!xml) continue;
    const doc = parse(xml);
    const srels = await read(spath.replace('slides/', 'slides/_rels/') + '.rels');
    const sr = new Map(srels ? qa(parse(srels), 'Relationship').map((r) => [r.getAttribute('Id'), { t: r.getAttribute('Target'), type: r.getAttribute('Type') }]) : []);
    const slide = { id: uid(), bg: '#ffffff', notes: '', objs: [] };
    const bg = q1(doc, 'bg'); if (bg) { const c = colorOf(q1(bg, 'bgPr')); if (c) slide.bg = c; }
    const tree = q1(doc, 'spTree');
    const pos = (n, ph) => {
      const xf = q1(n, 'xfrm');
      if (xf) { const off = child(xf, 'off'), ext = child(xf, 'ext'); if (off && ext) return { x: Math.round(offX + +off.getAttribute('x') * k), y: Math.round(offY + +off.getAttribute('y') * k), w: Math.round(+ext.getAttribute('cx') * k), h: Math.round(+ext.getAttribute('cy') * k), flipH: xf.getAttribute('flipH') === '1', flipV: xf.getAttribute('flipV') === '1' }; }
      if (ph === 'title' || ph === 'ctrTitle') return { x: 60, y: 36, w: 840, h: 100 };
      if (ph === 'body' || ph === 'subTitle') return { x: 60, y: 160, w: 840, h: 330 };
      return null;
    };
    const walk = async (parent) => {
      for (const n of [...parent.children]) {
        const ln = n.localName;
        if (ln === 'grpSp') { skipped.add('grouped items'); await walk(n); continue; }
        if (ln === 'sp') {
          const ph = q1(n, 'ph'); const phType = ph ? ph.getAttribute('type') || 'body' : null;
          const p = pos(n, phType); if (!p) continue;
          const spPr = child(n, 'spPr'); const geom = spPr && q1(spPr, 'prstGeom'); const prst = geom ? geom.getAttribute('prst') : 'rect';
          const fill = colorOf(spPr); const lnEl = spPr && child(spPr, 'ln'); const lineC = lnEl ? colorOf(lnEl) : null; const lineW = lnEl && lnEl.getAttribute('w') ? Math.max(1, Math.round(+lnEl.getAttribute('w') * k)) : 0;
          const tb = child(n, 'txBody');
          const paras = tb ? qa(tb, 'p') : [];
          const text = paras.map((pp) => qa(pp, 'r').map((r) => (q1(r, 't') || {}).textContent || '').join('') + qa(pp, 'br').map(() => '\n').join('')).join('\n').replace(/\n+$/, '');
          const run = tb && qa(tb, 'rPr')[0]; const ppr = tb && qa(tb, 'pPr')[0]; const bodyPr = tb && child(tb, 'bodyPr');
          const sizeAttr = run && run.getAttribute('sz'); const latin = run && q1(run, 'latin');
          const textProps = { text, font: latin ? latin.getAttribute('typeface') : 'Calibri', size: sizeAttr ? Math.max(6, Math.round((+sizeAttr / 100) * EMU_PT * k)) : (phType === 'title' || phType === 'ctrTitle' ? 40 : 24), bold: !!run && run.getAttribute('b') === '1', italic: !!run && run.getAttribute('i') === '1', color: (run && colorOf(run)) || '#000000', align: { ctr: 'center', r: 'right', l: 'left', just: 'left' }[(ppr && ppr.getAttribute('algn')) || 'l'], valign: bodyPr ? { ctr: 'middle', b: 'bottom', t: 'top' }[bodyPr.getAttribute('anchor') || 't'] : 'top' };
          const isLine = prst === 'line' || prst === 'straightConnector1';
          if (isLine) { slide.objs.push({ id: uid(), type: 'line', x: p.flipH ? p.x + p.w : p.x, y: p.flipV ? p.y + p.h : p.y, w: p.flipH ? -p.w : p.w, h: p.flipV ? -p.h : p.h, line: lineC || fill || '#000000', lineW: Math.max(1, lineW || 2), arrow: !!(lnEl && q1(lnEl, 'tailEnd') && q1(lnEl, 'tailEnd').getAttribute('type') && q1(lnEl, 'tailEnd').getAttribute('type') !== 'none') }); continue; }
          if (!ph && (prst === 'rect' || prst === 'roundRect' || prst === 'ellipse' || prst === 'triangle' || prst === 'diamond' || fill || lineW)) {
            if (!['rect', 'roundRect', 'ellipse', 'txBox'].includes(prst) && prst !== undefined) skipped.add('some shapes (shown as rectangles)');
            const isBox = !fill && !lineW; // plain text box
            if (isBox) slide.objs.push({ id: uid(), type: 'text', ...p, ...textProps });
            else slide.objs.push({ id: uid(), type: prst === 'ellipse' ? 'ellipse' : 'rect', ...p, fill: fill || null, line: lineC || '#000000', lineW, ...textProps, align: textProps.align === 'left' && !text ? 'center' : textProps.align });
          } else if (text || ph) slide.objs.push({ id: uid(), type: 'text', ...p, ...textProps, ph: ph && !text ? (phType === 'title' || phType === 'ctrTitle' ? 'title' : 'body') : undefined });
        } else if (ln === 'cxnSp') {
          const p = pos(n); if (!p) continue; const spPr = child(n, 'spPr'); const lnEl = spPr && child(spPr, 'ln');
          slide.objs.push({ id: uid(), type: 'line', x: p.flipH ? p.x + p.w : p.x, y: p.flipV ? p.y + p.h : p.y, w: p.flipH ? -p.w : p.w, h: p.flipV ? -p.h : p.h, line: (lnEl && colorOf(lnEl)) || '#000000', lineW: Math.max(1, lnEl && lnEl.getAttribute('w') ? Math.round(+lnEl.getAttribute('w') * k) : 2), arrow: !!(lnEl && q1(lnEl, 'tailEnd') && (q1(lnEl, 'tailEnd').getAttribute('type') || 'none') !== 'none') });
        } else if (ln === 'pic') {
          const p = pos(n); const blip = q1(n, 'blip'); if (!p || !blip) continue;
          const rid = blip.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'embed'); const rel = sr.get(rid); if (!rel) continue;
          const mpath = 'ppt/' + rel.t.replace(/^\.\.\//, '').replace(/^\/?(ppt\/)?/, '');
          const f = zip.file(mpath); if (!f) continue;
          const ext = mpath.split('.').pop().toLowerCase(); const mime = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' }[ext];
          if (!mime) { skipped.add('pictures in unsupported formats'); continue; }
          const id = uid(); images.set(id, bytesToDataUrl(await f.async('uint8array'), mime));
          slide.objs.push({ id: uid(), type: 'image', x: p.x, y: p.y, w: p.w, h: p.h, img: id });
        } else if (ln === 'graphicFrame') skipped.add('tables and charts');
      }
    };
    if (tree) await walk(tree);
    // speaker notes
    for (const r of sr.values()) if (/notesSlide$/.test(r.type)) {
      const nx = await read('ppt/' + r.t.replace(/^\.\.\//, '').replace(/^\/?(ppt\/)?/, ''));
      if (nx) { const nd = parse(nx); const body = qa(nd, 'sp').find((s) => { const ph = q1(s, 'ph'); return ph && ph.getAttribute('type') === 'body'; }); if (body) slide.notes = qa(body, 'p').map((pp) => qa(pp, 't').map((t) => t.textContent).join('')).join('\n').trim(); }
    }
    slides.push(slide);
  }
  if (!slides.length) throw new Error('That presentation has no slides.');
  return { deck: { slides }, images, skipped: [...skipped] };
}
