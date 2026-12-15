// Reads the layout details mammoth throws away (table widths, row heights, default font) and puts them back on the HTML.
const JSZip = require('jszip');
const { DOMParser } = require('@xmldom/xmldom');

const A = (el, name) => { if (!el || !el.attributes) return null; for (let i = 0; i < el.attributes.length; i++) { const a = el.attributes[i]; if (a.name === name || a.name === 'w:' + name || a.name.endsWith(':' + name)) return a.value; } return null; };
const kids = (el, tag) => Array.from(el.childNodes || []).filter((n) => n.nodeType === 1 && (n.localName === tag || n.nodeName === 'w:' + tag));
const first = (el, tag) => kids(el, tag)[0] || null;

async function readLayout(filePath) {
  const out = { tables: [], font: null, size: null };
  try {
    const zip = await JSZip.loadAsync(await require('fs').promises.readFile(filePath));
    const df = zip.file('word/document.xml'); if (!df) return out;
    const doc = new DOMParser().parseFromString(await df.async('string'), 'text/xml');
    const body = doc.getElementsByTagName('w:body')[0]; if (!body) return out;
    // top-level tables only (the HTML conversion keeps them in order)
    const topTables = []; const walk = (n) => { for (const c of kids(n, 'tbl')) topTables.push(c); };
    walk(body);
    for (const tbl of topTables) {
      const pr = first(tbl, 'tblPr'), tw = pr && first(pr, 'tblW'), grid = first(tbl, 'tblGrid');
      const cols = grid ? kids(grid, 'gridCol').map((g) => parseInt(A(g, 'w'), 10) || 0) : [];
      let width = null;
      if (tw) { const t = A(tw, 'type'), v = parseInt(A(tw, 'w'), 10) || 0; if (t === 'dxa' && v) width = { px: Math.round(v / 15) }; else if (t === 'pct' && v) width = { pct: v > 100 ? Math.round(v / 50) : v }; }
      if (!width) { const sum = cols.reduce((a, b) => a + b, 0); if (sum) width = { px: Math.round(sum / 15) }; }
      const rows = kids(tbl, 'tr').map((tr) => { const trPr = first(tr, 'trPr'), h = trPr && first(trPr, 'trHeight'); const v = h ? parseInt(A(h, 'val'), 10) : 0; return v ? Math.round(v / 15) : 0; });
      out.tables.push({ width, cols: cols.map((c) => Math.round(c / 15)), rows });
    }
    const sf = zip.file('word/styles.xml');
    if (sf) {
      const sd = new DOMParser().parseFromString(await sf.async('string'), 'text/xml');
      const grab = (rPr) => { if (!rPr) return; const rf = first(rPr, 'rFonts'), sz = first(rPr, 'sz'); const f = rf && (A(rf, 'ascii') || A(rf, 'hAnsi')); if (f && !out.font) out.font = f; const s = sz && parseInt(A(sz, 'val'), 10); if (s && !out.size) out.size = s / 2; };
      const normal = Array.from(sd.getElementsByTagName('w:style')).find((s) => A(s, 'styleId') === 'Normal' || (A(s, 'default') === '1' && A(s, 'type') === 'paragraph'));
      if (normal) grab(first(normal, 'rPr'));
      const dd = sd.getElementsByTagName('w:docDefaults')[0];
      if (dd) { const rd = first(dd, 'rPrDefault'); if (rd) grab(first(rd, 'rPr')); }
      if (out.font && /^\+|theme/i.test(out.font)) out.font = null;
    }
  } catch { /* layout details are optional */ }
  return out;
}

// Put widths and heights back on the HTML tables, in document order (nested tables are left alone).
function applyTables(html, tables) {
  if (!tables || !tables.length) return html;
  let ti = -1, depth = 0, ri = -1, cur = null; const stack = [];
  return html.replace(/<(\/?)(table|tr)\b([^>]*)>/g, (m, close, tag, rest) => {
    if (tag === 'table') {
      if (close) { depth--; cur = stack.pop() || null; ri = cur ? cur.ri : -1; return m; }
      depth++; stack.push(cur ? { ...cur, ri } : null);
      if (depth > 1) { cur = null; return m; }
      ti++; const t = tables[ti]; cur = t || null; ri = -1;
      if (!t || !t.width) return m;
      const w = t.width.pct ? t.width.pct + '%' : t.width.px + 'px';
      const colgroup = t.cols && t.cols.length && !t.width.pct ? '<colgroup>' + t.cols.map((c) => `<col style="width:${c}px">`).join('') + '</colgroup>' : '';
      return `<table style="width:${w};table-layout:fixed">${colgroup}`;
    }
    if (close || depth !== 1 || !cur) return m;
    ri++; const h = cur.rows && cur.rows[ri];
    return h ? `<tr style="height:${h}px">` : m;
  });
}

module.exports = { readLayout, applyTables };
