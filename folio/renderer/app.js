import { h, toast, modal, confirmBox, baseName, stripExt } from './util.js';
import { icon } from './icons.js';
import { PdfTab, mergeDialog } from './pdf-tab.js';
import { DocTab, popupMenu } from './doc-tab.js';
import { SheetTab, bookFromCsv } from './sheet-tab.js';
import { SlideTab, importPptx } from './slide-tab.js';

const tabs = [];
let active = null; // tab object, or null for Home
let closing = false;
let docCounter = 0, sheetCounter = 0, deckCounter = 0;

const tabbarEl = document.getElementById('tabbar');
const viewsEl = document.getElementById('views');
const homeEl = document.getElementById('home');

// ---------- recent files ----------
const RECENT_KEY = 'folio.recent';
const getRecent = () => { try { return JSON.parse(localStorage.getItem(RECENT_KEY) || '[]'); } catch { return []; } };
function addRecent(path, name, kind) {
  if (!path) return;
  const list = getRecent().filter((r) => r.path !== path);
  list.unshift({ path, name, kind, time: Date.now() });
  try { localStorage.setItem(RECENT_KEY, JSON.stringify(list.slice(0, 12))); } catch { /* ignore */ }
  renderHome();
}
const ago = (t) => {
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 1) return 'just now'; if (m < 60) return m + ' min ago';
  const hrs = Math.round(m / 60); if (hrs < 24) return hrs + ' h ago';
  return new Date(t).toLocaleDateString();
};

// ---------- tab bar ----------
function renderTabbar() {
  const home = h('button', { class: 'tab home' + (active === null ? ' active' : ''), title: 'Home', onclick: () => activate(null) },
    h('span', { html: icon('home', 16) }), h('span', { class: 'ttitle' }, 'Home'));
  const items = tabs.map((t) => {
    const el = h('div', { class: 'tab' + (t === active ? ' active' : ''), title: t.path || t.name, onclick: () => activate(t),
      onauxclick: (e) => { if (e.button === 1) { e.preventDefault(); closeTab(t); } } },
      h('span', { class: 'ticon ' + t.type, html: icon(t.type === 'sheet' ? 'table' : t.type === 'slides' ? 'image' : 'fileText', 15) }),
      h('span', { class: 'ttitle' }, t.title),
      t.dirty ? h('span', { class: 'dot', title: 'Unsaved changes' }) : null,
      h('button', { class: 'tclose', title: 'Close (Ctrl+W)', 'aria-label': 'Close tab', onclick: (e) => { e.stopPropagation(); closeTab(t); } }, h('span', { html: icon('x', 14) })));
    return el;
  });
  const plus = h('button', { class: 'tab plus', title: 'New or open…', 'aria-label': 'New or open', onclick: (e) => showNewMenu(e.currentTarget) }, h('span', { html: icon('plus', 16) }));
  tabbarEl.replaceChildren(h('div', { class: 'brand' }, h('img', { src: 'icon.png', alt: '', width: 22, height: 22 }), h('span', {}, 'Folio')), home, ...items, plus);
  const d = active && active.dirty ? ' • ' : ' ';
  document.title = (active ? active.title + d + '- ' : '') + 'Folio';
}

function showNewMenu(anchor) {
  popupMenu(anchor, [
    { label: 'New document', note: 'Write a letter, report or anything else (Ctrl+N)', icon: 'filePlus', onclick: () => newDocument() },
    { label: 'New spreadsheet', note: 'Tables, formulas and totals', icon: 'table', onclick: () => newSheet() },
    { label: 'New presentation', note: 'Slides with text, shapes and pictures', icon: 'image', onclick: () => newDeck() },
    '-',
    { label: 'Open a PDF…', note: 'Read, annotate and edit', icon: 'open', onclick: () => openFiles('pdf') },
    { label: 'Open a document…', note: 'Word (.docx), web page or text file', icon: 'open', onclick: () => openFiles('doc') },
    { label: 'Open a spreadsheet…', note: 'Excel (.xlsx) or CSV', icon: 'open', onclick: () => openFiles('sheet') },
    { label: 'Open a presentation…', note: 'PowerPoint-format (.pptx)', icon: 'open', onclick: () => openFiles('slides') },
    '-',
    { label: 'Merge PDFs…', note: 'Combine several PDFs into one', icon: 'copy', onclick: () => doMerge() }
  ]);
}

function activate(tab) {
  if (active && active.onHide) active.onHide();
  active = tab;
  homeEl.classList.toggle('hidden', tab !== null);
  tabs.forEach((t) => t.el.classList.toggle('hidden', t !== tab));
  renderTabbar();
  if (tab) requestAnimationFrame(() => tab.onShow && tab.onShow());
  else renderHome();
}

function addTab(tab) {
  tab.onChange = () => renderTabbar();
  tab.onOpenRequest = () => openFiles(tab.type === 'pdf' ? 'pdf' : tab.type === 'sheet' ? 'sheet' : tab.type === 'slides' ? 'slides' : 'doc');
  tab.onSpawn = ({ name, bytes }) => openPdfBytes(name, bytes);
  tabs.push(tab);
  viewsEl.append(tab.el);
  activate(tab);
}

async function closeTab(tab) {
  if (tab.dirty) {
    const r = await modal({
      title: 'Save changes?', body: h('p', { class: 'modal-text' }, `"${tab.title}" has changes that haven't been saved.`),
      buttons: [{ label: 'Cancel', value: 'cancel' }, { label: "Don't save", value: 'discard', danger: true }, { label: 'Save', value: 'save', primary: true }]
    });
    if (r === 'cancel' || r === null) return false;
    if (r === 'save') { const ok = await tab.save(); if (!ok) return false; }
  }
  const i = tabs.indexOf(tab);
  tabs.splice(i, 1);
  const wasActive = active === tab;
  tab.destroy();
  if (wasActive) activate(tabs[Math.min(i, tabs.length - 1)] || null); else renderTabbar();
  return true;
}

// ---------- opening files ----------
async function openFileObj(f) {
  if (!f || f.error) { toast(f && f.error ? f.error : 'Could not open that file', 'error'); return; }
  const existing = f.path && tabs.find((t) => t.path === f.path);
  if (existing) { activate(existing); return; }
  if (f.kind === 'pdf') {
    const tab = new PdfTab({ name: f.name, path: f.path, bytes: f.bytes });
    addTab(tab);
    try { await tab.init(); addRecent(f.path, f.name, 'pdf'); }
    catch (e) {
      const i = tabs.indexOf(tab); if (i >= 0) tabs.splice(i, 1); tab.destroy(); activate(tabs[tabs.length - 1] || null);
      if (e.message !== 'cancelled') { console.error(e); toast(`Could not open "${f.name}". It may be damaged or not a real PDF.`, 'error', 6000); }
    }
  } else if (f.kind === 'doc') {
    const fmt = f.format === 'docx' || f.format === 'html' ? f.format : null;
    const name = fmt ? f.name : stripExt(f.name) + '.docx'; // text files re-save as Word
    const tab = new DocTab({ name, path: fmt ? f.path : null, format: fmt, html: f.html, headerHtml: f.headerHtml || '', footerHtml: f.footerHtml || '' });
    if (f.differentFirstPage && (f.headerHtml || f.footerHtml)) setTimeout(() => toast('This document uses a different first-page header. Folio keeps one header and footer for every page.', 'warn', 7000), 400);
    addTab(tab);
    if (!fmt) tab.savedVersion = -1;
    addRecent(f.path, f.name, 'doc');
  } else if (f.kind === 'sheet') {
    const book = f.format === 'csv' ? bookFromCsv(f.text) : f.book;
    const tab = new SheetTab({ name: f.name, path: f.path, format: f.format, book });
    addTab(tab);
    addRecent(f.path, f.name, 'sheet');
  } else if (f.kind === 'slides') {
    try {
      const { deck, images, skipped } = await importPptx(f.bytes);
      const tab = new SlideTab({ name: f.name, path: f.path, format: 'pptx', deck, images });
      addTab(tab);
      addRecent(f.path, f.name, 'slides');
      if (skipped.length) toast('Opened. Folio could not show: ' + skipped.join(', ') + '.', 'warn', 7000);
    } catch (e) { console.error(e); toast(`Could not open "${f.name}": ${e.message}`, 'error', 6000); }
  }
}

async function openFiles(kinds = 'any') {
  const files = await window.folio.openDialog(kinds);
  for (const f of files) await openFileObj(f);
}

async function openPaths(paths) {
  for (const p of paths) { const f = await window.folio.readPath(p); await openFileObj(f); }
}

async function openPdfBytes(name, bytes) {
  const tab = new PdfTab({ name, path: null, bytes, isNew: true });
  addTab(tab);
  try { await tab.init(); } catch (e) { console.error(e); toast('Could not open the new PDF', 'error'); }
}

function newDocument() {
  docCounter++;
  const tab = new DocTab({ name: `Document ${docCounter}.docx` });
  addTab(tab);
}

function newSheet() {
  sheetCounter++;
  addTab(new SheetTab({ name: `Spreadsheet ${sheetCounter}.xlsx` }));
}

function newDeck() {
  deckCounter++;
  addTab(new SlideTab({ name: `Presentation ${deckCounter}.pptx` }));
}

async function doMerge() {
  const bytes = await mergeDialog();
  if (bytes) { await openPdfBytes('Merged.pdf', bytes); toast('Merged. Use Save to keep it.', 'success'); }
}

// ---------- home ----------
function card(ic, title, text, onclick, cls = '') {
  return h('button', { class: 'card ' + cls, onclick },
    h('span', { class: 'card-ic', html: icon(ic, 26) }), h('span', { class: 'card-title' }, title), h('span', { class: 'card-text' }, text));
}

async function renderHome() {
  const recent = getRecent();
  const ver = await window.folio.version();
  homeEl.replaceChildren(
    h('div', { class: 'home-inner' },
      h('div', { class: 'hero' },
        h('img', { src: 'icon.png', alt: '', width: 64, height: 64 }),
        h('div', {}, h('h1', {}, 'Folio'), h('p', {}, 'Read and edit PDFs. Write documents, spreadsheets and presentations. Free, private, and it works offline.'))),
      h('div', { class: 'cards' },
        card('open', 'Open a PDF', 'Read, highlight, add text, sign, and rearrange pages.', () => openFiles('pdf'), 'primary'),
        card('filePlus', 'New document', 'A Word-style editor. Save as Word, PDF, RTF and more.', () => newDocument(), 'primary'),
        card('table', 'New spreadsheet', 'Tables and formulas. Save as Excel, CSV or PDF.', () => newSheet(), 'primary'),
        card('image', 'New presentation', 'Slides with text, shapes and pictures. Save as .pptx or PDF.', () => newDeck(), 'primary'),
        card('fileText', 'Open a document', 'Word (.docx), web page or text file.', () => openFiles('doc')),
        card('table', 'Open a spreadsheet', 'Excel (.xlsx) or CSV file.', () => openFiles('sheet')),
        card('image', 'Open a presentation', 'PowerPoint-format (.pptx) file.', () => openFiles('slides')),
        card('copy', 'Merge PDFs', 'Combine several PDFs into one file.', () => doMerge())),
      h('h2', {}, 'Recent'),
      recent.length
        ? h('div', { class: 'recent' }, recent.map((r) => h('button', { class: 'rrow', title: r.path, onclick: () => openPaths([r.path]) },
          h('span', { class: 'ticon ' + (r.kind === 'pdf' ? 'pdf' : r.kind === 'sheet' ? 'sheet' : r.kind === 'slides' ? 'slides' : 'doc'), html: icon(r.kind === 'sheet' ? 'table' : r.kind === 'slides' ? 'image' : 'fileText', 18) }),
          h('span', { class: 'rname' }, r.name), h('span', { class: 'rpath' }, r.path), h('span', { class: 'rtime' }, ago(r.time)))))
        : h('p', { class: 'muted' }, 'Files you open will show up here. You can also drag a PDF or document onto this window.'),
      h('p', { class: 'foot' }, `Folio ${ver} · Free software. Your files never leave your computer.`)));
}

// ---------- drag and drop ----------
window.addEventListener('dragover', (e) => { if (e.dataTransfer && [...e.dataTransfer.types].includes('Files')) { e.preventDefault(); document.body.classList.add('dragging'); } });
window.addEventListener('dragleave', (e) => { if (!e.relatedTarget) document.body.classList.remove('dragging'); });
window.addEventListener('drop', async (e) => {
  document.body.classList.remove('dragging');
  if (!e.dataTransfer || !e.dataTransfer.files.length) return;
  e.preventDefault();
  const paths = [];
  for (const f of e.dataTransfer.files) {
    const p = window.folio.pathForFile(f);
    if (p && /\.(pdf|docx|html?|txt|md|xlsx|xlsm|csv|pptx)$/i.test(p)) paths.push(p);
    else toast(`"${f.name}" isn't a file Folio can open`, 'warn');
  }
  if (paths.length) await openPaths(paths);
});

// ---------- keyboard ----------
window.addEventListener('keydown', (e) => {
  if (document.getElementById('modal-root').children.length) return;
  const ctrl = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
  if (ctrl && k === 'o') { e.preventDefault(); openFiles(active && ['doc', 'sheet', 'slides'].includes(active.type) ? active.type : 'any'); return; }
  if (ctrl && k === 'n') { e.preventDefault(); newDocument(); return; }
  if (ctrl && k === 'w') { e.preventDefault(); if (active) closeTab(active); return; }
  if (ctrl && k === 's') { e.preventDefault(); if (active) active.save(e.shiftKey); return; }
  if (ctrl && e.key === 'Tab') {
    e.preventDefault();
    if (!tabs.length) return;
    const order = [null, ...tabs]; const i = order.indexOf(active);
    activate(order[(i + (e.shiftKey ? -1 : 1) + order.length) % order.length]);
    return;
  }
  if (active && active.onKeydown) active.onKeydown(e);
});
window.addEventListener('resize', () => { if (active && active.onResize) active.onResize(); });

// ---------- closing and recovery ----------
window.folio.onBeforeClose(() => {
  const dirty = tabs.filter((t) => t.dirty).map((t) => t.title);
  closing = true;
  if (!dirty.length) { try { localStorage.removeItem('folio.recovery'); } catch { /* ignore */ } }
  window.folio.closeResponse(dirty);
  setTimeout(() => { closing = false; }, 1500);
});
window.folio.onDiscard(() => { closing = true; try { localStorage.removeItem('folio.recovery'); } catch { /* ignore */ } });
window.folio.onOpenPaths((paths) => openPaths(paths));

setInterval(() => {
  if (closing) return;
  const snaps = tabs.filter((t) => t.type === 'doc').map((t) => t.snapshot()).filter(Boolean);
  try {
    if (snaps.length) localStorage.setItem('folio.recovery', JSON.stringify(snaps));
    else localStorage.removeItem('folio.recovery');
  } catch { /* storage full: skip */ }
}, 15000);

async function offerRecovery() {
  let snaps = [];
  try { snaps = JSON.parse(localStorage.getItem('folio.recovery') || '[]'); } catch { /* ignore */ }
  if (!snaps.length) return;
  const r = await modal({
    title: 'Restore unsaved documents?',
    body: [h('p', { class: 'modal-text' }, 'Folio closed unexpectedly last time. These documents had changes that were not saved:'), h('ul', { class: 'modal-list' }, snaps.map((s) => h('li', {}, s.name)))],
    buttons: [{ label: 'Discard', value: false }, { label: 'Restore', value: true, primary: true }]
  });
  try { localStorage.removeItem('folio.recovery'); } catch { /* ignore */ }
  if (r === true) for (const s of snaps) { const t = new DocTab({ name: s.name, html: s.html }); addTab(t); t.version = 1; t.savedVersion = 0; t.onChange(); }
}

// ---------- start ----------
renderTabbar();
renderHome();
window.folio.ready().then((paths) => { if (paths && paths.length) openPaths(paths); else offerRecovery(); });
window.__folio = { tabs: () => tabs, openPaths, newDocument, newSheet, newDeck, activate, get active() { return active; } }; // used by automated tests
