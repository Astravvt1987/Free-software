// Writer tab: a Word-like document editor that saves to DOCX, PDF, RTF, HTML and plain text.
import { h, toast, modal, promptText, uid, debounce, baseName, stripExt, sanitizeHtml, bytesToDataUrl, escapeHtml } from './util.js';
import { icon } from './icons.js';
import { htmlToRtf } from './rtf.js';

const DOC_CSS = await (await fetch(new URL('./doc.css', import.meta.url))).text();

export const FORMATS = {
  docx: { label: 'Word document', ext: 'docx', note: 'Opens in Word, Apple Pages and Google Docs' },
  pdf: { label: 'PDF document', ext: 'pdf', note: 'Best for sharing and printing' },
  rtf: { label: 'Rich Text Format', ext: 'rtf', note: 'Opens in Apple Pages, TextEdit and Word' },
  html: { label: 'Web page', ext: 'html', note: 'Opens in any web browser' },
  txt: { label: 'Plain text', ext: 'txt', note: 'Text only, no formatting' }
};
const FONTS = ['Calibri', 'Arial', 'Times New Roman', 'Georgia', 'Cambria', 'Verdana', 'Tahoma', 'Trebuchet MS', 'Segoe UI', 'Garamond', 'Courier New', 'Consolas'];
const SIZES = [8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 32, 36, 48, 72];
const PAGES = { A4: { w: 210, h: 297 }, Letter: { w: 215.9, h: 279.4 } };
const MARGINS = [{ label: 'Normal (2.54 cm)', mm: 25.4 }, { label: 'Moderate (1.9 cm)', mm: 19.05 }, { label: 'Narrow (1.27 cm)', mm: 12.7 }, { label: 'Wide (3.81 cm)', mm: 38.1 }];
const BLOCKS = [['p', 'Normal text'], ['h1', 'Heading 1'], ['h2', 'Heading 2'], ['h3', 'Heading 3'], ['h4', 'Heading 4'], ['blockquote', 'Quote'], ['pre', 'Code']];

const tbtn = (ic, tip, onclick, cls = '') => {
  const b = h('button', { class: 'tbtn small ' + cls, title: tip, 'aria-label': tip, onclick }, h('span', { class: 'tic', html: icon(ic) }));
  b.addEventListener('mousedown', (e) => e.preventDefault()); // keep the text selection
  return b;
};
const sep = () => h('span', { class: 'vsep' });

// Small popup menu anchored under an element.
export function popupMenu(anchor, items) {
  document.querySelectorAll('.popmenu').forEach((m) => m.remove());
  const r = anchor.getBoundingClientRect();
  const menu = h('div', { class: 'popmenu', style: { left: Math.min(r.left, window.innerWidth - 300) + 'px', top: r.bottom + 4 + 'px' } },
    items.map((it) => it === '-' ? h('div', { class: 'pm-sep' }) : h('button', { class: 'pm-item', onclick: () => { close(); it.onclick(); } },
      it.icon ? h('span', { class: 'pm-ic', html: icon(it.icon) }) : null,
      h('span', { class: 'pm-text' }, h('span', { class: 'pm-label' }, it.label), it.note ? h('span', { class: 'pm-note' }, it.note) : null))));
  const close = () => { menu.remove(); document.removeEventListener('pointerdown', onDoc, true); document.removeEventListener('keydown', onKey, true); };
  const onDoc = (e) => { if (!menu.contains(e.target)) close(); };
  const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
  document.addEventListener('pointerdown', onDoc, true);
  document.addEventListener('keydown', onKey, true);
  document.body.append(menu);
  const mr = menu.getBoundingClientRect();
  if (mr.bottom > window.innerHeight - 8) menu.style.top = Math.max(8, r.top - mr.height - 4) + 'px';
}

document.execCommand('defaultParagraphSeparator', false, 'p');

export class DocTab {
  constructor({ name, path = null, format = null, html = '', headerHtml = '', footerHtml = '', firstHeaderHtml = '', firstFooterHtml = '', diffFirst = false }) {
    this.type = 'doc';
    this.id = uid();
    this.name = name || 'Untitled document.docx';
    this.path = path;
    this.format = format;
    this.version = 0;
    this.savedVersion = 0;
    this.pageSize = 'A4';
    this.marginMm = 25.4;
    this.pageNumbers = false;
    this.diffFirst = !!diffFirst;
    this.zoom = 1;
    this.range = null;
    this.onChange = () => {};
    this.buildUI();
    let clean = html ? sanitizeHtml(html) : '';
    if (clean) {
      const t = document.createElement('div'); t.innerHTML = clean;
      if (t.children.length === 1 && t.firstElementChild.classList.contains('doc')) clean = t.firstElementChild.innerHTML;
    }
    this.editor.innerHTML = clean || '<p><br></p>';
    this.hdr.innerHTML = headerHtml ? sanitizeHtml(headerHtml) : '';
    this.ftr.innerHTML = footerHtml ? sanitizeHtml(footerHtml) : '';
    this.fhdr.innerHTML = firstHeaderHtml ? sanitizeHtml(firstHeaderHtml) : '';
    this.fftr.innerHTML = firstFooterHtml ? sanitizeHtml(firstFooterHtml) : '';
    this.refreshBands();
    this.applyPageSetup();
    this.updateStatus();
  }

  get title() { return this.name; }
  get dirty() { return this.version !== this.savedVersion; }

  // ---------- UI ----------
  buildUI() {
    this.styleSel = h('select', { class: 'dd wide', title: 'Paragraph style', onchange: () => { this.exec('formatBlock', this.styleSel.value); } },
      BLOCKS.map(([v, l]) => h('option', { value: v }, l)));
    this.fontSel = h('select', { class: 'dd wide', title: 'Font', onchange: () => { this.exec('fontName', this.fontSel.value); } },
      FONTS.map((f) => h('option', { value: f, style: { fontFamily: f } }, f)));
    this.sizeSel = h('select', { class: 'dd', title: 'Font size', onchange: () => this.setFontSize(+this.sizeSel.value) },
      SIZES.map((s) => h('option', { value: s }, s)));
    this.sizeSel.value = '11';

    const colorBtn = (ic, tip, def, cmd) => {
      const input = h('input', { type: 'color', value: def, class: 'hidden-input', tabindex: '-1' });
      const bar = h('span', { class: 'cbar', style: { background: def } });
      input.addEventListener('change', () => { bar.style.background = input.value; this.exec(cmd, input.value); });
      const b = h('button', { class: 'tbtn small colorbtn', title: tip, 'aria-label': tip, onclick: () => { this.saveRange(); input.click(); } },
        h('span', { class: 'tic', html: icon(ic) }), bar, input);
      b.addEventListener('mousedown', (e) => e.preventDefault());
      return b;
    };

    this.stateBtns = {};
    const toggle = (name, ic, tip, cmd) => { const b = tbtn(ic, tip, () => this.exec(cmd)); this.stateBtns[cmd] = b; return b; };

    const fileRow = h('div', { class: 'toolbar' },
      h('div', { class: 'tgroup' },
        h('button', { class: 'tbtn', title: 'Open a document (Ctrl+O)', onclick: () => this.onOpenRequest && this.onOpenRequest() }, h('span', { class: 'tic', html: icon('open') }), h('span', { class: 'tlabel' }, 'Open')),
        h('button', { class: 'tbtn', title: 'Save (Ctrl+S)', onclick: () => this.save() }, h('span', { class: 'tic', html: icon('save') }), h('span', { class: 'tlabel' }, 'Save')),
        (this.exportBtn = h('button', { class: 'tbtn', title: 'Save a copy as Word, PDF, RTF…', onclick: () => this.showExportMenu() }, h('span', { class: 'tic', html: icon('download') }), h('span', { class: 'tlabel' }, 'Save as / Export'), h('span', { class: 'tic caret', html: icon('chevDown', 14) }))),
        h('button', { class: 'tbtn', title: 'Print (Ctrl+P)', onclick: () => this.print() }, h('span', { class: 'tic', html: icon('printer') }), h('span', { class: 'tlabel' }, 'Print'))),
      h('div', { class: 'tgroup' },
        tbtn('undo', 'Undo (Ctrl+Z)', () => this.exec('undo')), tbtn('redo', 'Redo (Ctrl+Y)', () => this.exec('redo'))),
      h('div', { class: 'tgroup' }, tbtn('search', 'Find and replace (Ctrl+F)', () => this.toggleFind(true))),
      h('div', { class: 'spacer' }),
      h('div', { class: 'tgroup' },
        h('button', { class: 'tbtn', title: 'Page size, margins and page numbers', onclick: () => this.pageSetup() }, h('span', { class: 'tic', html: icon('settings') }), h('span', { class: 'tlabel' }, 'Page setup'))));

    const fmtRow = h('div', { class: 'toolbar fmt' },
      this.styleSel, this.fontSel, this.sizeSel, sep(),
      toggle('b', 'bold', 'Bold (Ctrl+B)', 'bold'), toggle('i', 'italic', 'Italic (Ctrl+I)', 'italic'),
      toggle('u', 'underline', 'Underline (Ctrl+U)', 'underline'), toggle('s', 'strike', 'Strikethrough', 'strikeThrough'),
      colorBtn('fontColor', 'Text colour', '#000000', 'foreColor'), colorBtn('highlighter', 'Highlight colour', '#ffeb3b', 'hiliteColor'), sep(),
      toggle('l', 'alignLeft', 'Align left', 'justifyLeft'), toggle('c', 'alignCenter', 'Centre', 'justifyCenter'),
      toggle('r', 'alignRight', 'Align right', 'justifyRight'), toggle('j', 'alignJustify', 'Justify', 'justifyFull'), sep(),
      toggle('ul', 'list', 'Bulleted list', 'insertUnorderedList'), toggle('ol', 'listOrdered', 'Numbered list', 'insertOrderedList'),
      tbtn('outdent', 'Decrease indent', () => this.exec('outdent')), tbtn('indent', 'Increase indent', () => this.exec('indent')), sep(),
      tbtn('table', 'Insert table', () => this.insertTable()), tbtn('image', 'Insert picture', () => this.insertImage()),
      tbtn('link', 'Insert link (Ctrl+K)', () => this.insertLink()),
      tbtn('minus', 'Horizontal line', () => this.exec('insertHorizontalRule')),
      tbtn('pageBreak', 'Page break', () => this.insertPageBreak()),
      tbtn('clearFmt', 'Clear formatting', () => { this.exec('removeFormat'); this.exec('formatBlock', 'p'); }));

    const tableRow = this.tableRow = h('div', { class: 'toolbar tabletools hidden' },
      h('span', { class: 'plabel' }, 'Table'),
      ...[['Row above', () => this.tableOp('rowAbove')], ['Row below', () => this.tableOp('rowBelow')], ['Column left', () => this.tableOp('colLeft')], ['Column right', () => this.tableOp('colRight')],
        ['Delete row', () => this.tableOp('delRow')], ['Delete column', () => this.tableOp('delCol')], ['Delete table', () => this.tableOp('delTable')]]
        .map(([l, f]) => { const b = h('button', { class: 'btn sm', onclick: f }, l); b.addEventListener('mousedown', (e) => e.preventDefault()); return b; }));

    // find bar
    this.findInput = h('input', { class: 'findinput', type: 'text', placeholder: 'Find…' });
    this.replInput = h('input', { class: 'findinput', type: 'text', placeholder: 'Replace with…' });
    this.caseChk = h('input', { type: 'checkbox' });
    this.findCount = h('span', { class: 'findcount' });
    for (const inp of [this.findInput, this.replInput]) inp.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') { e.shiftKey ? this.stepFind(-1) : this.stepFind(1); }
      else if (e.key === 'Escape') this.toggleFind(false);
    });
    this.findInput.addEventListener('input', () => { this.findIdx = -1; this.runFind(); });
    this.caseChk.addEventListener('change', () => this.runFind());
    this.findBar = h('div', { class: 'toolbar findrow hidden' },
      this.findInput, this.replInput,
      h('label', { class: 'chk' }, this.caseChk, 'Match case'),
      h('button', { class: 'btn sm', onclick: () => this.stepFind(-1) }, 'Previous'),
      h('button', { class: 'btn sm', onclick: () => this.stepFind(1) }, 'Next'),
      h('button', { class: 'btn sm', onclick: () => this.replaceOne() }, 'Replace'),
      h('button', { class: 'btn sm', onclick: () => this.replaceAll() }, 'Replace all'),
      this.findCount, h('div', { class: 'spacer' }), tbtn('x', 'Close', () => this.toggleFind(false)));

    // editor
    this.editor = h('div', { class: 'paper doc', contenteditable: 'true', spellcheck: 'true', role: 'textbox', 'aria-multiline': 'true', 'aria-label': 'Document' });
    const mkBand = (kind, label, first) => {
      const body = h('div', { class: 'hf-body doc', contenteditable: 'true', spellcheck: 'true', role: 'textbox', 'aria-multiline': 'true', 'aria-label': label, 'data-ph': `Click to add a ${kind}` });
      const cap = h('div', { class: 'hf-cap', contenteditable: 'false' }, h('span', {}, first ? `${label} (page 1 only)` : `${label} (repeats on every page when saved as Word or PDF)`), h('span', { class: 'spacer' }),
        h('button', { class: 'btn sm', title: 'Insert the page number', onmousedown: (e) => e.preventDefault(), onclick: () => this.insertField(body, 'page') }, '+ Page number'),
        h('button', { class: 'btn sm', title: 'Insert the total number of pages', onmousedown: (e) => e.preventDefault(), onclick: () => this.insertField(body, 'pages') }, '+ Page count'));
      return { wrap: h('div', { class: 'hf hf-' + kind + (first ? ' hf-first' : '') }, cap, body), body };
    };
    const hb = mkBand('header', 'Header'), fb = mkBand('footer', 'Footer'), fhb = mkBand('header', 'First-page header', true), ffb = mkBand('footer', 'First-page footer', true);
    this.hdr = hb.body; this.ftr = fb.body; this.fhdr = fhb.body; this.fftr = ffb.body;
    this.bands = [this.hdr, this.ftr, this.fhdr, this.fftr];
    this.firstWraps = [fhb.wrap, ffb.wrap];
    this.paperWrap = h('div', { class: 'paper-wrap' }, fhb.wrap, hb.wrap, this.editor, fb.wrap, ffb.wrap);
    this.scrollEl = h('div', { class: 'doc-scroll' }, this.paperWrap);
    this.imgBar = h('div', { class: 'imgbar hidden' },
      [['25%', 0.25], ['50%', 0.5], ['75%', 0.75], ['100%', 1]].map(([l, f]) => h('button', { class: 'btn sm', onclick: () => this.sizeImage(f) }, l)),
      h('button', { class: 'btn sm danger', onclick: () => this.deleteImage() }, 'Delete'));
    this.paperWrap.append(this.imgBar);

    this.wordsEl = h('span', {}, '0 words');
    this.zoomLabel = h('span', { class: 'zl' }, '100%');
    this.zoomRange = h('input', { type: 'range', min: '50', max: '200', step: '10', value: '100', class: 'zoomrange', 'aria-label': 'Zoom', oninput: () => { this.zoom = this.zoomRange.value / 100; this.applyZoom(); } });
    this.status = h('div', { class: 'statusbar' }, this.wordsEl, h('div', { class: 'spacer' }),
      h('span', { class: 'pgnote' }, 'Dashed lines show where pages will break'), this.zoomRange, this.zoomLabel);

    this.el = h('div', { class: 'tabview doc-tab' }, fileRow, fmtRow, tableRow, this.findBar, this.scrollEl, this.status);

    // events
    this.editor.addEventListener('input', () => { this.version++; this.updateStatusSoon(); this.onChange(); this.hideImgBar(); });
    this.editor.addEventListener('keydown', (e) => this.onEditorKey(e));
    this.editor.addEventListener('paste', (e) => this.onPaste(e));
    this.editor.addEventListener('click', (e) => { if (e.target.tagName === 'IMG') this.showImgBar(e.target); else this.hideImgBar(); });
    this.editor.addEventListener('blur', () => this.saveRange());
    for (const band of this.bands) {
      band.addEventListener('input', () => { this.refreshBands(); this.version++; this.onChange(); });
      band.addEventListener('blur', () => this.saveRange());
      band.addEventListener('paste', (e) => { e.preventDefault(); const t = (e.clipboardData || window.clipboardData).getData('text/plain'); document.execCommand('insertText', false, t); });
    }
    this.scrollEl.addEventListener('pointerdown', (e) => {
      // clicking the grey area focuses the editor
      if (e.target === this.scrollEl || e.target === this.paperWrap) { e.preventDefault(); this.editor.focus(); }
    });
    this.updateStatusSoon = debounce(() => this.updateStatus(), 250);
    this._sc = () => this.onSelection();
    document.addEventListener('selectionchange', this._sc);
    document.execCommand('styleWithCSS', false, true);
  }

  // ---------- selection helpers ----------
  // the part of the page the cursor is in: the body, the header or the footer
  regionOf(node) { return this.bands.find((b) => b.contains(node)) || (this.editor.contains(node) ? this.editor : null); }
  saveRange() {
    const s = getSelection();
    const r = s.rangeCount ? this.regionOf(s.anchorNode) : null;
    if (r) { this.range = s.getRangeAt(0).cloneRange(); this.region = r; }
  }
  restoreRange() {
    const s = getSelection();
    if (this.range && !(s.rangeCount && this.regionOf(s.anchorNode))) { s.removeAllRanges(); s.addRange(this.range); }
  }
  refreshBands() {
    for (const b of this.bands) b.classList.toggle('empty', !(b.textContent || '').trim() && !b.querySelector('.fld, img'));
    this.firstWraps.forEach((w) => w.classList.toggle('hidden', !this.diffFirst));
  }
  insertField(band, kind) {
    band.focus();
    if (!(this.region === band && this.range)) { const r = document.createRange(); r.selectNodeContents(band); r.collapse(false); const s = getSelection(); s.removeAllRanges(); s.addRange(r); this.range = r; this.region = band; }
    this.restoreRange();
    document.execCommand('insertHTML', false, `<span class="fld" data-f="${kind}" contenteditable="false">1</span>&nbsp;`);
    this.refreshBands(); this.version++; this.onChange(); this.saveRange();
  }
  // What the band holds, as simple paragraphs and runs the main process can write to Word or PDF
  bandModel(band) {
    const base = getComputedStyle(band);
    const hex = (c) => { const m = c.match(/\d+/g); return m && m.length >= 3 ? m.slice(0, 3).map((n) => (+n).toString(16).padStart(2, '0')).join('') : ''; };
    const style = (el) => {
      const cs = getComputedStyle(el), o = {};
      if (parseInt(cs.fontWeight, 10) >= 600 && parseInt(base.fontWeight, 10) < 600) o.b = true;
      if (cs.fontStyle === 'italic') o.i = true;
      if ((cs.textDecorationLine || '').includes('underline')) o.u = true;
      if (cs.color !== base.color) o.color = hex(cs.color);
      const pt = Math.round(parseFloat(cs.fontSize) * 0.75 * 2) / 2;
      if (cs.fontSize !== base.fontSize) o.size = pt;
      return o;
    };
    const paras = []; let cur = null, ci = 0, inCell = false;
    const start = (el) => { const cs = getComputedStyle(el || band); const a = cs.textAlign; cur = { align: a === 'center' ? 'center' : a === 'right' || a === 'end' ? 'right' : 'left', border: parseFloat(cs.borderBottomWidth) > 0 && cs.borderBottomStyle !== 'none' ? 'bottom' : parseFloat(cs.borderTopWidth) > 0 && cs.borderTopStyle !== 'none' ? 'top' : '', cells: [[]] }; ci = 0; paras.push(cur); };
    const push = (run) => { if (!cur) start(band); cur.cells[ci].push(run); };
    const walk = (node) => {
      for (const c of node.childNodes) {
        if (c.nodeType === 3) {
          const parts = c.nodeValue.replace(/[\r\n]+/g, ' ').replace(/ /g, ' ').split('\t');
          const st = style(c.parentElement);
          parts.forEach((t, k) => { if (k) { if (!cur) start(band); cur.cells.push([]); ci++; } if (t.replace(/\s+/g, '')) push({ t: t.replace(/\s+/g, ' '), ...st }); });
        } else if (c.nodeType === 1) {
          const tag = c.tagName;
          if (tag === 'BR') push({ t: '\n' });
          else if (c.classList.contains('fld')) push({ f: c.dataset.f === 'pages' ? 'pages' : 'page', ...style(c) });
          else if (tag === 'IMG') { if (/^data:image\//.test(c.src)) push({ img: c.src, w: c.width || c.naturalWidth || 60, h: c.height || c.naturalHeight || 60 }); }
          else if (tag === 'TABLE') {
            for (const tr of c.querySelectorAll('tr')) {
              start(tr.cells[0] || tr);
              inCell = true;
              [...tr.cells].forEach((td, k) => { if (k) { cur.cells.push([]); ci++; } walk(td); });
              inCell = false; cur = null;
            }
          } else if (/^(P|DIV|H[1-6]|LI|BLOCKQUOTE)$/.test(tag) && !inCell) { cur = null; start(c); walk(c); cur = null; }
          else walk(c);
        }
      }
    };
    walk(band);
    // tidy: trailing spaces, empty paragraphs
    for (const p of paras) for (const cell of p.cells) { const f = cell[0], l = cell[cell.length - 1]; if (f && f.t) f.t = f.t.replace(/^\s+/, ''); if (l && l.t) l.t = l.t.replace(/\s+$/, ''); }
    return { paras: paras.filter((p) => p.cells.some((cell) => cell.length)) };
  }
  hfPayload() {
    return { header: this.bandModel(this.hdr), footer: this.bandModel(this.ftr), firstHeader: this.bandModel(this.fhdr), firstFooter: this.bandModel(this.fftr), diffFirst: this.diffFirst };
  }

  onSelection() {
    if (!this.el.offsetParent) return;
    const s = getSelection();
    if (!s.rangeCount || !this.regionOf(s.anchorNode)) return;
    this.saveRange();
    for (const [cmd, b] of Object.entries(this.stateBtns)) { let on = false; try { on = document.queryCommandState(cmd); } catch { /* ignore */ } b.classList.toggle('active', !!on); }
    try {
      let blk = (document.queryCommandValue('formatBlock') || 'p').toLowerCase().replace(/[<>]/g, '');
      if (!BLOCKS.some(([v]) => v === blk)) blk = 'p';
      this.styleSel.value = blk;
    } catch { /* ignore */ }
    const node = s.anchorNode.nodeType === 3 ? s.anchorNode.parentElement : s.anchorNode;
    if (node && node.nodeType === 1) {
      const cs = getComputedStyle(node);
      const pt = Math.round(parseFloat(cs.fontSize) * 0.75);
      if (!SIZES.includes(pt) && ![...this.sizeSel.options].some((o) => +o.value === pt)) this.sizeSel.append(h('option', { value: pt }, pt));
      this.sizeSel.value = String(pt);
      const fam = cs.fontFamily.split(',')[0].replace(/["']/g, '').trim();
      if (![...this.fontSel.options].some((o) => o.value === fam)) this.fontSel.append(h('option', { value: fam }, fam));
      this.fontSel.value = fam;
      this.tableRow.classList.toggle('hidden', !node.closest('td,th') || !this.editor.contains(node));
    }
  }

  exec(cmd, val = null) {
    (this.region || this.editor).focus();
    this.restoreRange();
    document.execCommand(cmd, false, val);
    this.afterEdit();
  }

  afterEdit() { this.version++; this.updateStatusSoon(); this.onChange(); this.saveRange(); this.onSelection(); }

  setFontSize(pt) {
    this.editor.focus(); this.restoreRange();
    document.execCommand('styleWithCSS', false, false);
    document.execCommand('fontSize', false, '7');
    document.execCommand('styleWithCSS', false, true);
    const made = [];
    this.editor.querySelectorAll('font[size="7"]').forEach((f) => {
      const span = document.createElement('span');
      made.push(span);
      span.style.fontSize = pt + 'pt';
      while (f.firstChild) span.append(f.firstChild);
      f.replaceWith(span);
    });
    // nested size spans: the innermost wins, drop redundant inner sizes inside the new span
    this.editor.querySelectorAll('span[style*="font-size"] span[style*="font-size"]').forEach((inner) => {
      if (inner.parentElement && inner.parentElement.style.fontSize === inner.style.fontSize) inner.style.removeProperty('font-size');
    });
    if (made.length) { // keep the selection on the resized text so further changes still apply
      const sel = getSelection(); const r = document.createRange();
      r.setStartBefore(made[0]); r.setEndAfter(made[made.length - 1]);
      sel.removeAllRanges(); sel.addRange(r);
    }
    this.afterEdit();
  }

  onEditorKey(e) {
    const ctrl = e.ctrlKey || e.metaKey;
    if (ctrl && e.key.toLowerCase() === 'k') { e.preventDefault(); this.insertLink(); return; }
    if (e.key === 'Tab') {
      e.preventDefault();
      const s = getSelection();
      const inList = s.anchorNode && (s.anchorNode.nodeType === 3 ? s.anchorNode.parentElement : s.anchorNode).closest('li');
      const inCell = s.anchorNode && (s.anchorNode.nodeType === 3 ? s.anchorNode.parentElement : s.anchorNode).closest('td,th');
      if (inList) document.execCommand(e.shiftKey ? 'outdent' : 'indent');
      else if (inCell) this.moveCell(inCell, e.shiftKey ? -1 : 1);
      else if (!e.shiftKey) document.execCommand('insertText', false, '    ');
    }
  }

  moveCell(cell, dir) {
    const cells = [...cell.closest('table').querySelectorAll('td,th')];
    let i = cells.indexOf(cell) + dir;
    if (i >= cells.length) { this.tableOp('rowBelow'); return this.moveCell(cell, dir); }
    if (i < 0) return;
    const r = document.createRange(); r.selectNodeContents(cells[i]); r.collapse(true);
    const s = getSelection(); s.removeAllRanges(); s.addRange(r);
  }

  async onPaste(e) {
    const cd = e.clipboardData; if (!cd) return;
    const file = [...(cd.files || [])].find((f) => /^image\/(png|jpeg|gif|webp)/.test(f.type));
    if (file) {
      e.preventDefault();
      const buf = new Uint8Array(await file.arrayBuffer());
      document.execCommand('insertImage', false, bytesToDataUrl(buf, file.type));
      this.afterEdit();
      return;
    }
    const html = cd.getData('text/html');
    if (html) {
      e.preventDefault();
      const clean = sanitizeHtml(html).replace(/<!--[\s\S]*?-->/g, '');
      document.execCommand('insertHTML', false, clean);
      this.afterEdit();
    }
    // plain text falls through to the browser default
  }

  // ---------- inserting things ----------
  async insertTable() {
    this.saveRange();
    const rows = h('input', { type: 'number', min: '1', max: '50', value: '3', class: 'field num' });
    const cols = h('input', { type: 'number', min: '1', max: '12', value: '3', class: 'field num' });
    const r = await modal({ title: 'Insert table', body: [h('div', { class: 'row2' }, h('label', {}, 'Rows', rows), h('label', {}, 'Columns', cols))], buttons: [{ label: 'Cancel', value: null }, { label: 'Insert', value: true, primary: true }] });
    if (r !== true) return;
    const nr = Math.min(50, Math.max(1, +rows.value || 1)), nc = Math.min(12, Math.max(1, +cols.value || 1));
    const cell = '<td style="border:1px solid #8f9a9e;padding:4px 6px;"><br></td>';
    const html = `<table border="1" style="border-collapse:collapse;width:100%;"><tbody>${('<tr>' + cell.repeat(nc) + '</tr>').repeat(nr)}</tbody></table><p><br></p>`;
    this.exec('insertHTML', html);
  }

  tableOp(op) {
    this.restoreRange();
    const s = getSelection();
    const node = s.anchorNode && (s.anchorNode.nodeType === 3 ? s.anchorNode.parentElement : s.anchorNode);
    const cell = node && node.closest('td,th'); if (!cell) return;
    const table = cell.closest('table'), tr = cell.parentElement;
    const mk = (src) => { const c = document.createElement(src.tagName.toLowerCase() === 'th' ? 'th' : 'td'); c.setAttribute('style', src.getAttribute('style') || ''); c.innerHTML = '<br>'; return c; };
    if (op === 'rowAbove' || op === 'rowBelow') {
      const nr = document.createElement('tr'); [...tr.children].forEach((c) => nr.append(mk(c)));
      op === 'rowAbove' ? tr.before(nr) : tr.after(nr);
    } else if (op === 'colLeft' || op === 'colRight') {
      const idx = cell.cellIndex;
      table.querySelectorAll('tr').forEach((r) => { const c = r.children[idx]; if (c) { const n = mk(c); op === 'colLeft' ? c.before(n) : c.after(n); } });
    } else if (op === 'delRow') { if (table.querySelectorAll('tr').length <= 1) table.remove(); else tr.remove(); }
    else if (op === 'delCol') { const idx = cell.cellIndex; if (tr.children.length <= 1) table.remove(); else table.querySelectorAll('tr').forEach((r) => r.children[idx] && r.children[idx].remove()); }
    else if (op === 'delTable') table.remove();
    this.afterEdit();
  }

  async insertImage() {
    this.saveRange();
    const f = await window.folio.pickImage();
    if (!f) return;
    const mime = f.ext === '.png' ? 'image/png' : 'image/jpeg';
    const url = bytesToDataUrl(f.bytes, mime);
    const im = await new Promise((res) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => res(null); i.src = url; });
    if (!im) { toast('Could not read that picture', 'error'); return; }
    const max = this.contentWidthPx();
    const w = Math.min(im.naturalWidth, max), hh = Math.round(im.naturalHeight * (w / im.naturalWidth));
    this.exec('insertHTML', `<img src="${url}" width="${w}" height="${hh}" style="width:${w}px;height:${hh}px;" alt="">`);
  }

  contentWidthPx() { return Math.round((PAGES[this.pageSize].w - this.marginMm * 2) * 3.7795); }

  showImgBar(img) {
    this.hideImgBar();
    this.selImg = img; img.classList.add('img-sel');
    const wr = this.paperWrap.getBoundingClientRect(), r = img.getBoundingClientRect();
    const z = this.zoom || 1;
    this.imgBar.style.left = Math.max(4, (r.left - wr.left) / z) + 'px';
    this.imgBar.style.top = Math.max(4, (r.bottom - wr.top) / z + 6) + 'px';
    this.imgBar.classList.remove('hidden');
  }
  hideImgBar() { if (this.selImg) this.selImg.classList.remove('img-sel'); this.selImg = null; this.imgBar.classList.add('hidden'); }
  sizeImage(f) {
    const img = this.selImg; if (!img) return;
    const ratio = (img.naturalHeight || 1) / (img.naturalWidth || 1);
    const w = Math.round(this.contentWidthPx() * f), hh = Math.round(w * ratio);
    img.setAttribute('width', w); img.setAttribute('height', hh); img.style.width = w + 'px'; img.style.height = hh + 'px';
    this.afterEdit(); this.showImgBar(img);
  }
  deleteImage() { const img = this.selImg; if (!img) return; this.hideImgBar(); img.remove(); this.afterEdit(); }

  async insertLink() {
    this.saveRange();
    const sel = getSelection().toString();
    const url = await promptText('Insert link', 'Web address', 'https://', { placeholder: 'https://example.com' });
    if (!url || url === 'https://') return;
    const safe = /^(https?:|mailto:)/i.test(url) ? url : 'https://' + url;
    this.editor.focus(); this.restoreRange();
    if (sel) document.execCommand('createLink', false, safe);
    else document.execCommand('insertHTML', false, `<a href="${escapeHtml(safe)}">${escapeHtml(safe)}</a>`);
    this.afterEdit();
  }

  insertPageBreak() {
    this.exec('insertHTML', '<div class="page-break" style="page-break-after: always;" contenteditable="false"></div><p><br></p>');
  }

  // ---------- page setup & zoom ----------
  applyPageSetup() {
    const p = PAGES[this.pageSize];
    this.el.style.setProperty('--pw', p.w + 'mm');
    this.el.style.setProperty('--ph', p.h + 'mm');
    this.el.style.setProperty('--m', this.marginMm + 'mm');
    this.updateStatus();
  }

  applyZoom() {
    this.paperWrap.style.zoom = this.zoom;
    this.zoomLabel.textContent = Math.round(this.zoom * 100) + '%';
  }

  async pageSetup() {
    const size = h('select', { class: 'field' }, Object.keys(PAGES).map((k) => h('option', { value: k }, k === 'A4' ? 'A4 (210 × 297 mm)' : 'US Letter (8.5 × 11 in)')));
    size.value = this.pageSize;
    const marg = h('select', { class: 'field' }, MARGINS.map((m) => h('option', { value: m.mm }, m.label)));
    marg.value = String(MARGINS.find((m) => Math.abs(m.mm - this.marginMm) < 0.05)?.mm ?? 25.4);
    const nums = h('input', { type: 'checkbox' }); nums.checked = this.pageNumbers;
    const first = h('input', { type: 'checkbox' }); first.checked = this.diffFirst;
    const r = await modal({
      title: 'Page setup',
      body: [h('label', { class: 'lbl' }, 'Paper size'), size, h('label', { class: 'lbl' }, 'Margins'), marg,
        h('label', { class: 'chk', style: { marginTop: '12px' } }, nums, 'Show page numbers in PDF and Word files (when there is no footer)'),
        h('label', { class: 'chk', style: { marginTop: '8px' } }, first, 'Different header and footer on the first page')],
      buttons: [{ label: 'Cancel', value: null }, { label: 'Apply', value: true, primary: true }]
    });
    if (r !== true) return;
    this.pageSize = size.value; this.marginMm = parseFloat(marg.value); this.pageNumbers = nums.checked; this.diffFirst = first.checked;
    this.refreshBands(); this.applyPageSetup(); this.version++; this.onChange();
  }

  updateStatus() {
    const text = this.editor.innerText || '';
    const words = (text.trim().match(/\S+/g) || []).length;
    const chars = text.replace(/\n/g, '').length;
    const p = PAGES[this.pageSize];
    const contentPx = (p.h - this.marginMm * 2) * 3.7795;
    const pages = Math.max(1, Math.ceil((this.editor.scrollHeight - this.marginMm * 3.7795 * 2) / contentPx - 0.02));
    this.wordsEl.textContent = `${words.toLocaleString()} word${words === 1 ? '' : 's'} · ${chars.toLocaleString()} characters · about ${pages} page${pages === 1 ? '' : 's'}`;
  }

  // ---------- find & replace ----------
  toggleFind(on) {
    this.findBar.classList.toggle('hidden', !on);
    if (on) {
      const sel = getSelection().toString();
      if (sel && !sel.includes('\n') && sel.length < 80) this.findInput.value = sel;
      this.findInput.focus(); this.findInput.select(); this.runFind();
    } else { this.matches = []; this.clearFindHighlights(); this.findCount.textContent = ''; this.editor.focus(); }
  }

  collectRanges() {
    const q = this.findInput.value; const out = [];
    if (!q) return out;
    const cs = this.caseChk.checked, qq = cs ? q : q.toLowerCase();
    const w = document.createTreeWalker(this.editor, NodeFilter.SHOW_TEXT);
    let n;
    while ((n = w.nextNode())) {
      const t = cs ? n.nodeValue : n.nodeValue.toLowerCase();
      let pos = 0;
      while ((pos = t.indexOf(qq, pos)) > -1) { const r = new Range(); r.setStart(n, pos); r.setEnd(n, pos + q.length); out.push(r); pos += q.length; }
    }
    return out;
  }

  clearFindHighlights() { try { CSS.highlights.delete('doc-find'); CSS.highlights.delete('doc-find-current'); } catch { /* ignore */ } }

  runFind() {
    this.matches = this.collectRanges();
    this.paintFind();
    this.findCount.textContent = this.findInput.value ? (this.matches.length ? `${this.matches.length} found` : 'No matches') : '';
    if (this.matches.length && this.findIdx < 0) this.findIdx = 0;
  }

  paintFind() {
    if (!('highlights' in CSS)) return;
    const cur = this.matches[this.findIdx];
    CSS.highlights.set('doc-find', new Highlight(...this.matches.filter((m) => m !== cur)));
    CSS.highlights.set('doc-find-current', cur ? new Highlight(cur) : new Highlight());
  }

  stepFind(dir) {
    this.matches = this.collectRanges();
    if (!this.matches.length) { this.findCount.textContent = this.findInput.value ? 'No matches' : ''; this.paintFind(); return; }
    this.findIdx = ((this.findIdx ?? -1) + dir + this.matches.length) % this.matches.length;
    this.paintFind();
    const m = this.matches[this.findIdx];
    const el = m.startContainer.parentElement; if (el) el.scrollIntoView({ block: 'center' });
    this.findCount.textContent = `${this.findIdx + 1} of ${this.matches.length}`;
  }

  replaceOne() {
    if (!this.matches || !this.matches.length) { this.stepFind(1); return; }
    const m = this.matches[Math.max(0, this.findIdx)];
    this.editor.focus();
    const s = getSelection(); s.removeAllRanges(); s.addRange(m);
    document.execCommand('insertText', false, this.replInput.value);
    this.afterEdit();
    this.findIdx = Math.max(-1, (this.findIdx ?? 0) - 1);
    this.stepFind(1);
    this.replInput.focus();
  }

  replaceAll() {
    const ms = this.collectRanges();
    if (!ms.length) return;
    this.editor.focus();
    for (let i = ms.length - 1; i >= 0; i--) {
      const s = getSelection(); s.removeAllRanges(); s.addRange(ms[i]);
      document.execCommand('insertText', false, this.replInput.value);
    }
    this.afterEdit();
    this.findIdx = -1; this.runFind();
    toast(`Replaced ${ms.length} occurrence${ms.length === 1 ? '' : 's'}`, 'success');
    this.replInput.focus();
  }

  // ---------- export / save ----------
  cleanHtml() {
    const c = this.editor.cloneNode(true);
    c.querySelectorAll('[contenteditable]').forEach((n) => n.removeAttribute('contenteditable'));
    c.querySelectorAll('.img-sel').forEach((n) => n.classList.remove('img-sel'));
    c.querySelectorAll('img').forEach((n) => { if (!n.getAttribute('alt')) n.setAttribute('alt', ''); });
    return c.innerHTML;
  }

  fullHtml() {
    return `<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><title>${escapeHtml(stripExt(this.name))}</title>\n<style>\nbody{margin:0;background:#fff;}\n.doc{max-width:${this.contentWidthPx()}px;margin:0 auto;padding:32px;}\n${DOC_CSS}\n</style></head>\n<body><div class="doc">\n${this.cleanHtml()}\n</div></body></html>`;
  }

  async serialize(fmt) {
    const html = this.cleanHtml();
    const common = { title: stripExt(this.name), pageSize: this.pageSize, margins: this.marginMm, pageNumbers: this.pageNumbers, hf: this.hfPayload() };
    if (fmt === 'docx') return await window.folio.exportDocx({ ...common, html: `<!DOCTYPE html><html><head><meta charset="UTF-8"></head><body>${html}</body></html>` });
    if (fmt === 'pdf') return await window.folio.exportPdf({ ...common, html });
    if (fmt === 'rtf') return new TextEncoder().encode(htmlToRtf(this.editor, { pageSize: this.pageSize, marginMm: this.marginMm, title: common.title }));
    if (fmt === 'html') return new TextEncoder().encode(this.fullHtml());
    if (fmt === 'txt') return new TextEncoder().encode('﻿' + (this.editor.innerText || '').replace(/\r?\n/g, '\r\n'));
    throw new Error('Unknown format');
  }

  showExportMenu() {
    popupMenu(this.exportBtn, [
      { label: 'Save as Word (.docx)…', note: FORMATS.docx.note, icon: 'fileText', onclick: () => this.exportAs('docx') },
      { label: 'Save as PDF (.pdf)…', note: FORMATS.pdf.note, icon: 'fileText', onclick: () => this.exportAs('pdf') },
      { label: 'Save as Rich Text (.rtf)…', note: FORMATS.rtf.note, icon: 'fileText', onclick: () => this.exportAs('rtf') },
      '-',
      { label: 'Save as web page (.html)…', note: FORMATS.html.note, icon: 'fileText', onclick: () => this.exportAs('html') },
      { label: 'Save as plain text (.txt)…', note: FORMATS.txt.note, icon: 'fileText', onclick: () => this.exportAs('txt') }
    ]);
  }

  async exportAs(fmt) {
    const f = FORMATS[fmt];
    let p = await window.folio.askSavePath({ title: 'Save as ' + f.label, defaultPath: stripExt(this.name) + '.' + f.ext, filters: [{ name: f.label, extensions: [f.ext] }] });
    if (!p) return false;
    if (!p.toLowerCase().endsWith('.' + f.ext)) p += '.' + f.ext;
    try {
      this.busy(true);
      const bytes = await this.serialize(fmt);
      await window.folio.saveToPath({ bytes, filePath: p });
      this.busy(false);
      if (fmt === 'docx' || fmt === 'html') { this.path = p; this.format = fmt; this.name = baseName(p); this.savedVersion = this.version; this.onChange(); }
      toast(`Saved ${baseName(p)}`, 'success');
      return true;
    } catch (e) { this.busy(false); console.error(e); toast('Could not save: ' + (e.message || e), 'error', 6000); return false; }
  }

  busy(on) {
    if (!this._busyEl) { this._busyEl = h('div', { class: 'busy hidden' }, h('div', { class: 'spinner' }), h('span', {}, 'Working…')); this.el.append(this._busyEl); }
    this._busyEl.classList.toggle('hidden', !on);
  }

  async save(saveAs = false) {
    if (!saveAs && this.path && (this.format === 'docx' || this.format === 'html')) {
      try {
        this.busy(true);
        const bytes = await this.serialize(this.format);
        await window.folio.saveToPath({ bytes, filePath: this.path });
        this.busy(false);
        this.savedVersion = this.version; this.onChange();
        toast('Saved ' + this.name, 'success');
        return true;
      } catch (e) { this.busy(false); toast('Could not save: ' + (e.message || e), 'error', 6000); return false; }
    }
    return this.saveAsDialog();
  }

  // "Save as…" lets the file extension choose the format
  async saveAsDialog() {
    const order = ['docx', 'pdf', 'rtf', 'html', 'txt'];
    let p = await window.folio.askSavePath({
      title: 'Save document', defaultPath: stripExt(this.name) + '.docx',
      filters: order.map((k) => ({ name: `${FORMATS[k].label} (.${k})`, extensions: [k] }))
    });
    if (!p) return false;
    let ext = (p.match(/\.([a-z0-9]+)$/i) || [])[1]?.toLowerCase();
    if (!ext || !FORMATS[ext]) { ext = 'docx'; p += '.docx'; }
    try {
      this.busy(true);
      const bytes = await this.serialize(ext);
      await window.folio.saveToPath({ bytes, filePath: p });
      this.busy(false);
      if (ext === 'docx' || ext === 'html') { this.path = p; this.format = ext; this.name = baseName(p); this.savedVersion = this.version; this.onChange(); }
      toast(`Saved ${baseName(p)}`, 'success');
      return true;
    } catch (e) { this.busy(false); console.error(e); toast('Could not save: ' + (e.message || e), 'error', 6000); return false; }
  }

  async print() {
    try { await window.folio.printDoc({ html: this.cleanHtml(), pageSize: this.pageSize, margins: this.marginMm, title: stripExt(this.name), hf: this.hfPayload() }); }
    catch (e) { toast('Could not print: ' + e.message, 'error'); }
  }

  snapshot() { return this.dirty ? { name: this.name, html: this.cleanHtml() } : null; }

  // ---------- lifecycle ----------
  onShow() { this.applyZoom(); this.updateStatus(); setTimeout(() => this.editor.focus(), 0); }
  onHide() { this.clearFindHighlights(); }
  onResize() {}
  onKeydown(e) {
    const ctrl = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
    if (ctrl && k === 'f') { e.preventDefault(); this.toggleFind(true); return true; }
    if (ctrl && k === 'p') { e.preventDefault(); this.print(); return true; }
    if (ctrl && (k === '=' || k === '+')) { e.preventDefault(); this.zoomBy(0.1); return true; }
    if (ctrl && k === '-') { e.preventDefault(); this.zoomBy(-0.1); return true; }
    if (ctrl && k === '0') { e.preventDefault(); this.zoom = 1; this.zoomRange.value = '100'; this.applyZoom(); return true; }
    if (e.key === 'Escape' && !this.findBar.classList.contains('hidden')) { this.toggleFind(false); return true; }
    return false;
  }
  zoomBy(d) { this.zoom = Math.min(2, Math.max(0.5, Math.round((this.zoom + d) * 10) / 10)); this.zoomRange.value = String(Math.round(this.zoom * 100)); this.applyZoom(); }

  destroy() {
    document.removeEventListener('selectionchange', this._sc);
    this.clearFindHighlights();
    this.el.remove();
  }
}
