// Converts the live editor DOM into an RTF document (opens in Apple Pages, TextEdit, Google Docs, Word, LibreOffice).
const BLOCK = new Set(['P', 'DIV', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'BLOCKQUOTE', 'PRE', 'UL', 'OL', 'LI', 'TABLE', 'HR', 'SECTION', 'ARTICLE']);

function rtfEscape(s) {
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    const ch = s[i];
    if (ch === '\\') out += '\\\\';
    else if (ch === '{') out += '\\{';
    else if (ch === '}') out += '\\}';
    else if (c === 9) out += '\\tab ';
    else if (c === 10 || c === 13) out += '\\line ';
    else if (c < 32) continue;
    else if (c < 128) out += ch;
    else out += '\\u' + (c > 32767 ? c - 65536 : c) + '?';
  }
  return out;
}

function parseRgb(str) {
  const m = /rgba?\((\d+)[,\s]+(\d+)[,\s]+(\d+)(?:[,\s/]+([\d.]+))?\)/.exec(str || '');
  if (!m) return null;
  if (m[4] !== undefined && parseFloat(m[4]) === 0) return null;
  return [+m[1], +m[2], +m[3]];
}

function hexOf(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += (bytes[i] < 16 ? '0' : '') + bytes[i].toString(16);
  return s;
}
function dataUrlBytes(url) {
  const bin = atob(url.split(',')[1] || '');
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function htmlToRtf(root, { pageSize = 'A4', orientation = 'portrait', margins = { t: 25.4, r: 25.4, b: 25.4, l: 25.4 }, title = '' } = {}) {
  const fonts = ['Calibri'];
  const colors = [];
  const fontIdx = (name) => { const n = String(name || 'Calibri').split(',')[0].replace(/["']/g, '').trim() || 'Calibri'; let i = fonts.indexOf(n); if (i < 0) { fonts.push(n); i = fonts.length - 1; } return i; };
  const colorIdx = (rgb) => { const k = rgb.join(','); let i = colors.findIndex((c) => c.join(',') === k); if (i < 0) { colors.push(rgb); i = colors.length - 1; } return i + 1; };

  const SZ = { A4: [11906, 16838], A3: [16838, 23811], A5: [8391, 11906], Letter: [12240, 15840], Legal: [12240, 20160] }[pageSize] || [11906, 16838];
  const land = orientation === 'landscape';
  const pageW = land ? SZ[1] : SZ[0];
  const pageH = land ? SZ[0] : SZ[1];
  const tw = (mm) => Math.round((mm / 25.4) * 1440);
  const margin = tw(margins.l);
  const usable = pageW - tw(margins.l) - tw(margins.r);

  // ----- inline runs -----
  function runStyle(el, st) {
    const cs = getComputedStyle(el);
    const s = { ...st };
    s.b = parseInt(cs.fontWeight, 10) >= 600 || cs.fontWeight === 'bold';
    s.i = cs.fontStyle === 'italic' || cs.fontStyle === 'oblique';
    s.size = Math.max(2, Math.round(parseFloat(cs.fontSize) * 0.75 * 2));
    const col = parseRgb(cs.color); s.color = col ? colorIdx(col) : 0;
    s.font = fontIdx(cs.fontFamily);
    const tag = el.tagName;
    if (tag === 'U' || tag === 'A') s.u = true;
    if (tag === 'S' || tag === 'STRIKE' || tag === 'DEL') s.s = true;
    if (tag === 'SUB') s.sub = true;
    if (tag === 'SUP') s.sup = true;
    if (el.style) {
      const td = el.style.textDecorationLine || el.style.textDecoration || '';
      if (/underline/.test(td)) s.u = true;
      if (/line-through/.test(td)) s.s = true;
    }
    if (!BLOCK.has(tag)) {
      const bg = parseRgb(cs.backgroundColor);
      if (bg) s.hl = colorIdx(bg);
      if (tag === 'MARK' && !bg) s.hl = colorIdx([255, 255, 0]);
    }
    return s;
  }

  function fmt(s) {
    let o = `\\f${s.font || 0}\\fs${s.size || 22}`;
    if (s.b) o += '\\b'; if (s.i) o += '\\i'; if (s.u) o += '\\ul'; if (s.s) o += '\\strike';
    if (s.sub) o += '\\sub'; if (s.sup) o += '\\super';
    if (s.color) o += `\\cf${s.color}`;
    if (s.hl) o += `\\highlight${s.hl}\\chcbpat${s.hl}`;
    return o;
  }

  function imageRtf(img) {
    try {
      const src = img.getAttribute('src') || '';
      if (!src.startsWith('data:image/')) return '';
      let url = src, type = /^data:image\/png/.test(src) ? 'png' : /^data:image\/jpe?g/.test(src) ? 'jpeg' : null;
      const nw = img.naturalWidth || img.width || 100, nh = img.naturalHeight || img.height || 100;
      if (!type) { const c = document.createElement('canvas'); c.width = nw; c.height = nh; c.getContext('2d').drawImage(img, 0, 0); url = c.toDataURL('image/png'); type = 'png'; }
      const rw = img.getBoundingClientRect().width || nw, rh = img.getBoundingClientRect().height || nh;
      return `{\\pict\\${type}blip\\picw${nw}\\pich${nh}\\picwgoal${Math.round(rw * 15)}\\pichgoal${Math.round(rh * 15)}\n${hexOf(dataUrlBytes(url))}}`;
    } catch { return ''; }
  }

  // Collect inline content of `node` as RTF string
  function inline(node, st, pre) {
    let out = '';
    for (const c of node.childNodes) {
      if (c.nodeType === 3) {
        let t = c.nodeValue;
        if (!pre) t = t.replace(/[\t\r\n ]+/g, ' ');
        if (!t) continue;
        out += `{${fmt(st)} ${rtfEscape(t)}}`;
      } else if (c.nodeType === 1) {
        const tag = c.tagName;
        if (tag === 'BR') out += '\\line ';
        else if (tag === 'IMG') out += imageRtf(c);
        else if (c.classList && c.classList.contains('page-break')) out += '\\page ';
        else if (BLOCK.has(tag)) continue;
        else out += inline(c, runStyle(c, st), pre);
      }
    }
    return out;
  }

  const hasBlockChild = (el) => [...el.childNodes].some((c) => c.nodeType === 1 && (BLOCK.has(c.tagName) || c.classList.contains('page-break')));

  // ----- block level: returns array of paragraph descriptors {props, body} -----
  function paraProps(el, extra = '') {
    const cs = getComputedStyle(el);
    let p = '';
    const ta = cs.textAlign;
    if (ta === 'center') p += '\\qc'; else if (ta === 'right' || ta === 'end') p += '\\qr'; else if (ta === 'justify') p += '\\qj'; else p += '\\ql';
    const mb = Math.round(parseFloat(cs.marginBottom || 0) * 15), mt = Math.round(parseFloat(cs.marginTop || 0) * 15);
    p += `\\sb${Math.max(0, mt)}\\sa${Math.max(0, mb)}`;
    const ml = Math.round(parseFloat(cs.marginLeft || 0) * 15);
    if (ml > 0) p += `\\li${ml}`;
    return p + extra;
  }

  function blocks(node, ctx) {
    const paras = [];
    let buf = [];
    const flush = (el) => {
      const body = buf.join('');
      buf = [];
      if (!body.trim() && !/\\pict|\\page/.test(body)) { if (body) paras.push({ props: paraProps(el || node, ctx.extra), body: '' }); return; }
      paras.push({ props: paraProps(el || node, ctx.extra), body });
    };
    const baseStyle = runStyle(node.nodeType === 1 ? node : node.parentElement, {});
    for (const c of node.childNodes) {
      if (c.nodeType === 3) {
        if (c.nodeValue.trim()) buf.push(inline({ childNodes: [c] }, baseStyle, false));
        continue;
      }
      if (c.nodeType !== 1) continue;
      const tag = c.tagName;
      if (c.classList.contains('page-break')) { buf.push('\\page '); flush(node); continue; }
      if (!BLOCK.has(tag)) { buf.push(inline({ childNodes: [c] }, baseStyle, false)); continue; }
      if (buf.length) flush(node);
      if (tag === 'UL' || tag === 'OL') paras.push(...list(c, ctx, 0));
      else if (tag === 'TABLE') paras.push({ raw: table(c, ctx) });
      else if (tag === 'HR') paras.push({ props: '\\pard\\brdrb\\brdrs\\brdrw10\\brsp20', body: '' , hr: true });
      else if (tag === 'BLOCKQUOTE' || tag === 'DIV' || tag === 'SECTION' || tag === 'ARTICLE') {
        if (hasBlockChild(c)) paras.push(...blocks(c, ctx));
        else paras.push({ props: paraProps(c, ctx.extra), body: inline(c, runStyle(c, {}), false) });
      } else if (tag === 'LI') paras.push(...list({ childNodes: [c], tagName: 'UL', _fake: true }, ctx, 0));
      else {
        // P, H1-6, PRE
        const st = runStyle(c, {});
        paras.push({ props: paraProps(c, ctx.extra), body: inline(c, st, tag === 'PRE') });
      }
    }
    if (buf.length) flush(node);
    return paras;
  }

  function list(listEl, ctx, depth) {
    const out = [];
    const ordered = listEl.tagName === 'OL';
    let n = parseInt(listEl.getAttribute && listEl.getAttribute('start'), 10) || 1;
    for (const li of listEl.childNodes) {
      if (!li.tagName || li.tagName !== 'LI') continue;
      const st = runStyle(li, {});
      const lead = ordered ? `${n}.` : '\\bullet';
      n++;
      const left = 360 + depth * 360 + 360;
      const props = `${paraProps(li, ctx.extra).replace(/\\li-?\d+/, '')}\\li${left}\\fi-360`;
      // own inline content
      const clone = { childNodes: [...li.childNodes].filter((c) => !(c.nodeType === 1 && (c.tagName === 'UL' || c.tagName === 'OL'))) };
      out.push({ props, body: `{${fmt(st)} ${lead}\\tab }` + inline(clone, st, false) });
      for (const c of li.childNodes) if (c.nodeType === 1 && (c.tagName === 'UL' || c.tagName === 'OL')) out.push(...list(c, ctx, depth + 1));
    }
    return out;
  }

  function table(tbl, ctx) {
    const rows = [...tbl.querySelectorAll(':scope > tr, :scope > thead > tr, :scope > tbody > tr, :scope > tfoot > tr')];
    const ncols = Math.max(1, ...rows.map((r) => [...r.children].reduce((a, c) => a + (parseInt(c.getAttribute('colspan'), 10) || 1), 0)));
    const colW = Math.floor(usable / ncols);
    const border = '\\brdrs\\brdrw10\\brdrcf0';
    let out = '';
    for (const r of rows) {
      let row = '\\trowd\\trgaph108\\trleft0';
      let cum = 0;
      const cells = [...r.children].filter((c) => c.tagName === 'TD' || c.tagName === 'TH');
      for (const c of cells) {
        cum += colW * (parseInt(c.getAttribute('colspan'), 10) || 1);
        row += `\\clbrdrt${border}\\clbrdrl${border}\\clbrdrb${border}\\clbrdrr${border}\\cellx${cum}`;
      }
      for (const c of cells) {
        const ps = hasBlockChild(c) ? blocks(c, { extra: '\\intbl' }) : [{ props: paraProps(c, '\\intbl'), body: inline(c, runStyle(c, {}), false) }];
        if (!ps.length) ps.push({ props: '\\intbl', body: '' });
        row += ps.map((p, k) => `\\pard\\plain${p.props} ${p.body}${k < ps.length - 1 ? '\\par\n' : ''}`).join('') + '\\cell\n';
      }
      out += row + '\\row\n';
    }
    return out + '\\pard\\plain\\par\n';
  }

  const paras = blocks(root, { extra: '' });
  let body = '';
  for (const p of paras) {
    if (p.raw) body += p.raw;
    else if (p.hr) body += `{${p.props} \\par}\n`;
    else body += `{\\pard\\plain${p.props} ${p.body}\\par}\n`;
  }

  const fontTbl = '{\\fonttbl' + fonts.map((f, i) => `{\\f${i}\\fnil\\fcharset0 ${rtfEscape(f)};}`).join('') + '}';
  const colorTbl = '{\\colortbl;' + colors.map((c) => `\\red${c[0]}\\green${c[1]}\\blue${c[2]};`).join('') + '}';
  const info = title ? `{\\info{\\title ${rtfEscape(title)}}}` : '';
  return `{\\rtf1\\ansi\\ansicpg1252\\deff0\\uc1\n${fontTbl}\n${colorTbl}\n${info}\\paperw${pageW}\\paperh${pageH}${land ? '\\landscape' : ''}\\margl${tw(margins.l)}\\margr${tw(margins.r)}\\margt${tw(margins.t)}\\margb${tw(margins.b)}\\viewkind1\n${body}}`;
}
