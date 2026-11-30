// Small shared helpers: DOM builder, toasts, modals, sanitiser.
export function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === false || v == null) continue;
    if (k === 'class') el.className = v;
    else if (k === 'html') el.innerHTML = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, v);
  }
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c.nodeType ? c : document.createTextNode(String(c)));
  }
  return el;
}

let _uid = 0;
export const uid = () => 'id' + Date.now().toString(36) + (_uid++).toString(36);
export const tick = () => new Promise((r) => setTimeout(r, 0));
export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
export function debounce(fn, ms) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }
export const baseName = (p) => String(p || '').split(/[\\/]/).pop();
export const stripExt = (n) => String(n || '').replace(/\.[^.\\/]+$/, '');

export function toast(msg, kind = 'info', ms = 3200) {
  const root = document.getElementById('toasts');
  const t = h('div', { class: 'toast ' + kind }, msg);
  root.append(t);
  requestAnimationFrame(() => t.classList.add('show'));
  setTimeout(() => { t.classList.remove('show'); setTimeout(() => t.remove(), 300); }, ms);
}

// Generic modal. Returns a promise resolving to the clicked button's value (or null on dismiss).
export function modal({ title, body, buttons = [{ label: 'OK', value: true, primary: true }], width = 460, onOpen }) {
  return new Promise((resolve) => {
    const root = document.getElementById('modal-root');
    const close = (v) => { overlay.remove(); document.removeEventListener('keydown', onKey, true); resolve(v); };
    const btnEls = buttons.map((b) => h('button', {
      class: 'btn ' + (b.primary ? 'primary' : '') + (b.danger ? ' danger' : ''),
      onclick: async () => {
        if (b.validate && !(await b.validate())) return;
        close(b.value === undefined ? b.label : b.value);
      }
    }, b.label));
    const card = h('div', { class: 'modal', style: { width: width + 'px' }, role: 'dialog', 'aria-modal': 'true' },
      h('div', { class: 'modal-title' }, title),
      h('div', { class: 'modal-body' }, body),
      h('div', { class: 'modal-actions' }, btnEls));
    const overlay = h('div', { class: 'overlay-bg', onmousedown: (e) => { if (e.target === overlay) close(null); } }, card);
    const onKey = (e) => {
      if (e.key === 'Escape') { e.stopPropagation(); close(null); }
      else if (e.key === 'Enter' && !(e.target instanceof HTMLTextAreaElement)) {
        const p = btnEls[buttons.findIndex((b) => b.primary)];
        if (p) { e.preventDefault(); p.click(); }
      }
    };
    document.addEventListener('keydown', onKey, true);
    root.append(overlay);
    const first = card.querySelector('input,select,textarea');
    if (first) { first.focus(); if (first.select) first.select(); }
    if (onOpen) onOpen(card);
  });
}

export async function promptText(title, label, value = '', { type = 'text', placeholder = '' } = {}) {
  const input = h('input', { type, value, placeholder, class: 'field' });
  const r = await modal({ title, body: [h('label', { class: 'lbl' }, label), input], buttons: [{ label: 'Cancel', value: null }, { label: 'OK', value: 'ok', primary: true }] });
  return r === 'ok' ? input.value : null;
}

export async function confirmBox(title, message, okLabel = 'OK', danger = false) {
  const r = await modal({ title, body: h('p', { class: 'modal-text' }, message), buttons: [{ label: 'Cancel', value: false }, { label: okLabel, value: true, primary: true, danger }] });
  return r === true;
}

// Strip anything active from imported HTML (opened .docx/.html files are untrusted).
export function sanitizeHtml(html) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const BAD = 'script,iframe,frame,frameset,object,embed,link,meta,base,form,input,button,textarea,select,option,style,noscript,template,svg,math,audio,video,source,track,applet,title';
  doc.querySelectorAll(BAD).forEach((n) => n.remove());
  doc.body.querySelectorAll('*').forEach((el) => {
    for (const a of [...el.attributes]) {
      const n = a.name.toLowerCase();
      const v = a.value.replace(/[\s\u0000-\u001f]/g, '').toLowerCase();
      if (n.startsWith('on')) el.removeAttribute(a.name);
      else if (['href', 'src', 'xlink:href', 'action', 'formaction', 'background', 'poster'].includes(n) && /^(javascript|vbscript|data:text|data:application)/.test(v)) el.removeAttribute(a.name);
      else if (n === 'style' && /(expression\(|javascript:|url\(|@import)/i.test(a.value)) el.removeAttribute(a.name);
    }
    if (el.tagName === 'A') el.setAttribute('rel', 'noopener noreferrer');
    if (el.tagName === 'IMG') {
      const s = el.getAttribute('src') || '';
      if (!/^data:image\/(png|jpe?g|gif|webp|bmp)/i.test(s)) { el.removeAttribute('src'); el.setAttribute('alt', el.getAttribute('alt') || '[image]'); }
    }
  });
  return doc.body.innerHTML;
}

export function bytesToDataUrl(bytes, mime) {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  return `data:${mime};base64,${btoa(bin)}`;
}
export function dataUrlToBytes(url) {
  const b64 = url.split(',')[1];
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
export const escapeHtml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
