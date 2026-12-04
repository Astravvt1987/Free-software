// Folio's own print window: a live preview of every page, and the options people expect (printer, copies, orientation, colour, pages).
import * as pdfjsLib from './vendor/pdf.min.mjs';
import { h, toast, debounce } from './util.js';

const VENDOR = new URL('./vendor/', import.meta.url).href;
pdfjsLib.GlobalWorkerOptions.workerSrc = VENDOR + 'pdf.worker.min.mjs';
const PDF_OPTS = { cMapUrl: VENDOR + 'cmaps/', cMapPacked: true, standardFontDataUrl: VENDOR + 'standard_fonts/', wasmUrl: VENDOR + 'wasm/', iccUrl: VENDOR + 'iccs/', isEvalSupported: false };

export function parseRange(text, total) {
  const t = String(text || '').trim();
  if (!t || /^all$/i.test(t)) return Array.from({ length: total }, (_, i) => i + 1);
  const out = new Set();
  for (const part of t.split(/[,;\s]+/).filter(Boolean)) {
    const m = part.match(/^(\d+)(?:-(\d+))?$/);
    if (!m) return null;
    let a = +m[1], b = m[2] ? +m[2] : a;
    if (a > b) [a, b] = [b, a];
    if (a < 1 || a > total) return null;
    for (let i = a; i <= Math.min(b, total); i++) out.add(i);
  }
  return out.size ? [...out].sort((x, y) => x - y) : null;
}

// getPdf({ orientation, paper }) must return the PDF bytes. canLayout: show orientation and paper choices.
export async function printDialog({ title = 'Print', getPdf, canLayout = false, orientation = 'portrait', paper = 'A4' }) {
  const root = document.getElementById('modal-root');
  const printers = (await window.folio.printers().catch(() => [])) || [];
  const field = (label, el) => h('div', { class: 'pd-field' }, h('label', {}, label), el);
  const sel = (opts, val) => { const s = h('select', { class: 'field' }, opts.map(([v, l]) => h('option', { value: v }, l))); s.value = val; return s; };
  const printerSel = sel(printers.length ? printers.map((p) => [p.name, p.label + (p.isDefault ? ' (default)' : '')]) : [['', 'Default printer']], (printers.find((p) => p.isDefault) || printers[0] || { name: '' }).name);
  const copies = h('input', { type: 'number', min: '1', max: '99', value: '1', class: 'field' });
  const orient = sel([['portrait', 'Portrait'], ['landscape', 'Landscape']], orientation);
  const paperSel = sel([['A4', 'A4'], ['A3', 'A3'], ['A5', 'A5'], ['Letter', 'US Letter'], ['Legal', 'US Legal']], paper);
  const colour = sel([['colour', 'Colour'], ['bw', 'Black and white']], 'colour');
  const sides = sel([['simplex', 'One-sided'], ['longEdge', 'Two-sided (flip on long edge)'], ['shortEdge', 'Two-sided (flip on short edge)']], 'simplex');
  const range = h('input', { type: 'text', class: 'field', value: 'All', placeholder: 'All, or for example 1-3, 5' });
  const info = h('div', { class: 'pd-info' }, 'Preparing preview…');
  const pages = h('div', { class: 'pd-pages' });
  const printBtn = h('button', { class: 'btn primary', disabled: true }, 'Print');
  const cancelBtn = h('button', { class: 'btn' }, 'Cancel');
  const winBtn = h('button', { class: 'btn sm', title: 'Use the standard Windows print window instead' }, 'Windows print window…');
  const controls = h('div', { class: 'pd-controls' }, h('h2', {}, title),
    field('Printer', printerSel), field('Copies', copies), canLayout ? field('Orientation', orient) : null, canLayout ? field('Paper size', paperSel) : null,
    field('Colour', colour), field('Sides', sides), field('Pages', range), info, h('div', { class: 'pd-actions' }, cancelBtn, printBtn), winBtn);
  const card = h('div', { class: 'pd', role: 'dialog', 'aria-modal': 'true', 'aria-label': title }, controls, h('div', { class: 'pd-preview' }, pages));
  const overlay = h('div', { class: 'overlay-bg' }, card);
  root.append(overlay);

  let pdf = null, token = 0, closed = false;
  const close = () => { closed = true; overlay.remove(); document.removeEventListener('keydown', onKey, true); if (pdf) { try { pdf.destroy(); } catch {} } };
  const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
  document.addEventListener('keydown', onKey, true);
  cancelBtn.onclick = close;

  const refresh = async () => {
    const my = ++token;
    printBtn.disabled = true; info.textContent = 'Preparing preview…';
    try {
      const bytes = await getPdf({ orientation: orient.value, paper: paperSel.value });
      if (closed || my !== token) return;
      const doc = await pdfjsLib.getDocument({ data: bytes.slice(), ...PDF_OPTS }).promise;
      if (closed || my !== token) { doc.destroy(); return; }
      if (pdf) { try { pdf.destroy(); } catch {} }
      pdf = doc;
      pages.innerHTML = '';
      for (let i = 1; i <= doc.numPages; i++) {
        const pg = await doc.getPage(i);
        const vp0 = pg.getViewport({ scale: 1 });
        const scale = Math.min(1.2, 330 / vp0.width) * (window.devicePixelRatio || 1);
        const vp = pg.getViewport({ scale });
        const c = h('canvas', { class: 'pd-page', width: Math.floor(vp.width), height: Math.floor(vp.height), 'aria-label': `Page ${i} of ${doc.numPages}`, style: { width: Math.floor(vp.width / (window.devicePixelRatio || 1)) + 'px' } });
        const ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
        pages.append(h('div', { class: 'pd-pagewrap' }, c, h('div', { class: 'pd-num' }, `Page ${i}`)));
        await pg.render({ canvasContext: ctx, viewport: vp }).promise;
        if (closed || my !== token) return;
      }
      info.textContent = `${doc.numPages} page${doc.numPages === 1 ? '' : 's'}`;
      printBtn.disabled = false;
    } catch (e) { if (my === token) { info.textContent = 'Could not prepare the preview: ' + (e.message || e); } }
  };
  const later = debounce(refresh, 350);
  if (canLayout) { orient.onchange = later; paperSel.onchange = later; }
  refresh();

  const doPrint = async (silent) => {
    if (!pdf) return;
    const list = parseRange(range.value, pdf.numPages);
    if (!list) { toast(`Pages must be like "1-3, 5" and between 1 and ${pdf.numPages}.`, 'error'); return; }
    printBtn.disabled = true; info.textContent = 'Sending to the printer…';
    try {
      const imgs = []; let landscape = false;
      for (const n of list) {
        const pg = await pdf.getPage(n);
        const vp0 = pg.getViewport({ scale: 1 });
        if (!imgs.length) landscape = vp0.width > vp0.height;
        const vp = pg.getViewport({ scale: 200 / 72 });
        const c = h('canvas', { width: Math.floor(vp.width), height: Math.floor(vp.height) });
        const ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
        await pg.render({ canvasContext: ctx, viewport: vp }).promise;
        imgs.push(c.toDataURL('image/jpeg', 0.92));
      }
      const r = await window.folio.printImages(imgs, { silent, deviceName: printerSel.value || undefined, copies: +copies.value || 1, color: colour.value !== 'bw', duplex: sides.value, landscape, paper: canLayout ? paperSel.value : paper });
      if (r && r.success === false && r.reason && r.reason !== 'cancelled' && r.reason !== 'Print job canceled') { toast('Printing did not start: ' + r.reason, 'error', 6000); printBtn.disabled = false; info.textContent = ''; return; }
      if (r && r.success) toast('Sent to the printer', 'success');
      close();
    } catch (e) { toast('Could not print: ' + (e.message || e), 'error'); printBtn.disabled = false; }
  };
  printBtn.onclick = () => doPrint(true);
  winBtn.onclick = () => doPrint(false);
}
