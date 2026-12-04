// Reads headers and footers out of a .docx (mammoth ignores them) and writes page-number fields into saved ones.
const { DOMParser } = require('@xmldom/xmldom');
const JSZip = require('jszip');

let curMedia = {};
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const kids = (n, name) => Array.from(n.childNodes || []).filter((c) => c.nodeType === 1 && c.localName === name);
const kid = (n, name) => kids(n, name)[0] || null;
const attr = (n, name) => {
  if (!n || !n.attributes) return '';
  for (let i = 0; i < n.attributes.length; i++) { const a = n.attributes[i]; if (a.localName === name || a.name === name || a.name.endsWith(':' + name)) return a.value; }
  return '';
};
const FIELD = (f) => `<span class="fld" data-f="${f}" contenteditable="false">${f === 'page' ? '1' : '1'}</span>`;

function fieldKind(instr) {
  const t = String(instr).toUpperCase();
  if (/\bNUMPAGES\b|\bSECTIONPAGES\b/.test(t)) return 'pages';
  if (/\bPAGE\b/.test(t)) return 'page';
  return null;
}

// returns an array of pieces: { text } | { field } | { tab: true }
function runPieces(p, state) {
  const out = [];
  const visit = (node) => {
    for (const c of Array.from(node.childNodes || [])) {
      if (c.nodeType !== 1) continue;
      const n = c.localName;
      if (n === 'r') {
        const rPr = kid(c, 'rPr');
        const style = [];
        let wrapB = false, wrapI = false, wrapU = false;
        if (rPr) {
          const b = kid(rPr, 'b'); if (b && attr(b, 'val') !== '0' && attr(b, 'val') !== 'false') wrapB = true;
          const i = kid(rPr, 'i'); if (i && attr(i, 'val') !== '0' && attr(i, 'val') !== 'false') wrapI = true;
          const u = kid(rPr, 'u'); if (u && attr(u, 'val') !== 'none') wrapU = true;
          const col = attr(kid(rPr, 'color'), 'val'); if (/^[0-9a-f]{6}$/i.test(col)) style.push('color:#' + col);
          const sz = parseInt(attr(kid(rPr, 'sz'), 'val'), 10); if (sz) style.push(`font-size:${sz / 2}pt`);
        }
        const wrap = (html) => {
          if (wrapB) html = `<b>${html}</b>`; if (wrapI) html = `<i>${html}</i>`; if (wrapU) html = `<u>${html}</u>`;
          return style.length ? `<span style="${style.join(';')}">${html}</span>` : html;
        };
        for (const rc of Array.from(c.childNodes)) {
          if (rc.nodeType !== 1) continue;
          const rn = rc.localName;
          if (rn === 'fldChar') {
            const t = attr(rc, 'fldCharType');
            if (t === 'begin') { state.fld = { instr: '', phase: 'instr' }; }
            else if (t === 'separate' && state.fld) { state.fld.phase = 'result'; const k = fieldKind(state.fld.instr); if (k) out.push({ field: k, wrap }); }
            else if (t === 'end') state.fld = null;
          } else if (rn === 'instrText') { if (state.fld) state.fld.instr += rc.textContent || ''; }
          else if (state.fld && state.fld.phase === 'result' && fieldKind(state.fld.instr)) { /* skip cached result */ }
          else if (state.fld && state.fld.phase === 'instr') { /* inside field code */ }
          else if (rn === 't') {
            const parts = String(rc.textContent || '').split('\t');
            parts.forEach((part, k) => { if (k > 0) out.push({ tab: true }); if (part) out.push({ text: wrap(esc(part)), raw: part }); });
          }
          else if (rn === 'drawing') {
            const blip = rc.getElementsByTagName('a:blip')[0];
            const ext = rc.getElementsByTagName('wp:extent')[0];
            const rid = blip && (blip.getAttribute('r:embed') || '');
            if (rid && curMedia[rid]) {
              const w = ext ? Math.round(parseInt(ext.getAttribute('cx'), 10) / 9525) : 0, hh = ext ? Math.round(parseInt(ext.getAttribute('cy'), 10) / 9525) : 0;
              out.push({ text: `<img src="${curMedia[rid]}"${w ? ` width="${w}" height="${hh}" style="width:${w}px;height:${hh}px"` : ''} alt="">`, raw: '' });
            }
          }
          else if (rn === 'tab') out.push({ tab: true });
          else if (rn === 'br' || rn === 'cr') out.push({ text: '<br>', raw: '' });
        }
      } else if (n === 'fldSimple') {
        const k = fieldKind(attr(c, 'instr'));
        if (k) out.push({ field: k, wrap: (x) => x }); else visit(c);
      } else if (n === 'hyperlink' || n === 'smartTag' || n === 'sdt' || n === 'sdtContent' || n === 'ins') visit(c);
    }
  };
  visit(p);
  return out;
}

function pHtml(p) {
  const pPr = kid(p, 'pPr');
  const jc = attr(pPr && kid(pPr, 'jc'), 'val');
  const align = jc === 'center' ? 'center' : jc === 'right' || jc === 'end' ? 'right' : jc === 'both' ? 'justify' : 'left';
  const bdr = pPr && kid(pPr, 'pBdr');
  let border = '';
  if (bdr) { if (kid(bdr, 'bottom')) border += 'border-bottom:1px solid #888;padding-bottom:3px;'; if (kid(bdr, 'top')) border += 'border-top:1px solid #888;padding-top:3px;'; }
  const pieces = runPieces(p, { fld: null });
  const render = (list) => list.map((x) => (x.field ? x.wrap(FIELD(x.field)) : x.text || '')).join('');
  const hasTab = pieces.some((x) => x.tab);
  if (hasTab) {
    const segs = [[]];
    for (const x of pieces) { if (x.tab) segs.push([]); else segs[segs.length - 1].push(x); }
    while (segs.length > 1 && !segs[0].length && segs.length > 3) segs.shift();
    if (segs.length === 2 || segs.length === 3) {
      const aligns = segs.length === 2 ? ['left', 'right'] : ['left', 'center', 'right'];
      const w = Math.floor(100 / segs.length);
      return `<table style="width:100%;border-collapse:collapse;${border}"><tr>${segs.map((s, i) => `<td style="width:${w}%;text-align:${aligns[i]};border:none;padding:0">${render(s) || ''}</td>`).join('')}</tr></table>`;
    }
  }
  const inner = pieces.map((x) => (x.tab ? '&emsp;' : x.field ? x.wrap(FIELD(x.field)) : x.text || '')).join('');
  return `<p style="text-align:${align};${border}margin:0">${inner || '<br>'}</p>`;
}

function blockHtml(parent) {
  let html = '';
  for (const c of Array.from(parent.childNodes)) {
    if (c.nodeType !== 1) continue;
    if (c.localName === 'p') html += pHtml(c);
    else if (c.localName === 'sdt') { const sc = kid(c, 'sdtContent'); if (sc) html += blockHtml(sc); }
    else if (c.localName === 'tbl') {
      const rows = kids(c, 'tr').map((tr) => `<tr>${kids(tr, 'tc').map((tc) => `<td style="border:none;padding:0 4px">${blockHtml(tc)}</td>`).join('')}</tr>`).join('');
      html += `<table style="width:100%;border-collapse:collapse">${rows}</table>`;
    }
  }
  return html;
}

const plain = (html) => html.replace(/<[^>]+>/g, '').replace(/&nbsp;|&emsp;/g, ' ').trim();

const MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp', webp: 'image/webp' };
async function partToHtml(zip, rels, id) {
  const target = rels[id]; if (!target) return '';
  const partPath = 'word/' + target.replace(/^\/?(word\/)?/, '');
  const file = zip.file(partPath);
  if (!file) return '';
  // pictures used by this part
  curMedia = {};
  const relFile = zip.file(partPath.replace(/([^/]+)$/, '_rels/$1.rels'));
  if (relFile) {
    const rd = new DOMParser().parseFromString(await relFile.async('string'), 'text/xml');
    for (const r of Array.from(rd.getElementsByTagName('Relationship'))) {
      if (!/\/image$/.test(r.getAttribute('Type') || '')) continue;
      const mp = 'word/' + String(r.getAttribute('Target')).replace(/^\/?(word\/)?/, '');
      const mf = zip.file(mp); const ext = mp.split('.').pop().toLowerCase();
      if (mf && MIME[ext]) curMedia[r.getAttribute('Id')] = `data:${MIME[ext]};base64,` + (await mf.async('base64'));
    }
  }
  const doc = new DOMParser().parseFromString(await file.async('string'), 'text/xml');
  const root = doc.documentElement;
  let html = blockHtml(root);
  const blank = '<p style="text-align:left;margin:0"><br></p>';
  while (html.startsWith(blank)) html = html.slice(blank.length);
  while (html.endsWith(blank)) html = html.slice(0, -blank.length);
  return (plain(html) || /data-f=|<img /.test(html)) ? html : '';
}

async function readHeaderFooter(filePath) {
  try {
    const zip = await JSZip.loadAsync(await require('fs').promises.readFile(filePath));
    const docFile = zip.file('word/document.xml'); if (!docFile) return {};
    const xml = await docFile.async('string');
    const doc = new DOMParser().parseFromString(xml, 'text/xml');
    const sects = Array.from(doc.getElementsByTagName('w:sectPr'));
    const sect = sects[sects.length - 1]; if (!sect) return {};
    const relsFile = zip.file('word/_rels/document.xml.rels');
    const rels = {};
    if (relsFile) {
      const rd = new DOMParser().parseFromString(await relsFile.async('string'), 'text/xml');
      Array.from(rd.getElementsByTagName('Relationship')).forEach((r) => { rels[r.getAttribute('Id')] = r.getAttribute('Target'); });
    }
    const pick = (tag, type) => {
      const refs = Array.from(sect.getElementsByTagName('w:' + tag));
      const hit = refs.find((r) => attr(r, 'type') === type) || (type === 'default' ? refs[0] : null);
      return hit ? (hit.getAttribute('r:id') || '') : '';
    };
    const titlePg = sect.getElementsByTagName('w:titlePg').length > 0;
    // page size, orientation and margins
    let page = null;
    const pgSz = sect.getElementsByTagName('w:pgSz')[0], pgMar = sect.getElementsByTagName('w:pgMar')[0];
    if (pgSz) {
      const w = parseInt(attr(pgSz, 'w'), 10), hh = parseInt(attr(pgSz, 'h'), 10);
      const SIZES = { A4: [11906, 16838], A3: [16838, 23811], A5: [8391, 11906], Letter: [12240, 15840], Legal: [12240, 20160] };
      const lo = Math.min(w, hh), hi = Math.max(w, hh);
      const size = Object.keys(SIZES).find((k) => Math.abs(SIZES[k][0] - lo) < 80 && Math.abs(SIZES[k][1] - hi) < 80) || null;
      const mm = (n, d) => { const v = parseInt(n, 10); return Number.isFinite(v) ? Math.round((v / 1440) * 25.4 * 10) / 10 : d; };
      page = { size, landscape: w > hh, mg: pgMar ? { t: Math.abs(mm(attr(pgMar, 'top'), 25.4)), r: mm(attr(pgMar, 'right'), 25.4), b: Math.abs(mm(attr(pgMar, 'bottom'), 25.4)), l: mm(attr(pgMar, 'left'), 25.4) } : null };
    }
    const res = { page,  headerHtml: await partToHtml(zip, rels, pick('headerReference', 'default')), footerHtml: await partToHtml(zip, rels, pick('footerReference', 'default')), differentFirstPage: titlePg, firstHeaderHtml: '', firstFooterHtml: '' };
    if (titlePg) { res.firstHeaderHtml = await partToHtml(zip, rels, pick('headerReference', 'first')); res.firstFooterHtml = await partToHtml(zip, rels, pick('footerReference', 'first')); }
    return res;
  } catch (e) { console.error('header/footer read failed', e); return {}; }
}

module.exports = { readHeaderFooter, plain };
