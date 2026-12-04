// Reads headers and footers out of a .docx (mammoth ignores them) and writes page-number fields into saved ones.
const { DOMParser } = require('@xmldom/xmldom');
const JSZip = require('jszip');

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
          else if (rn === 't') out.push({ text: wrap(esc(rc.textContent || '')), raw: rc.textContent || '' });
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

async function partToHtml(zip, rels, id) {
  const target = rels[id]; if (!target) return '';
  const file = zip.file('word/' + target.replace(/^\/?(word\/)?/, ''));
  if (!file) return '';
  const doc = new DOMParser().parseFromString(await file.async('string'), 'text/xml');
  const root = doc.documentElement;
  let html = blockHtml(root);
  const blank = '<p style="text-align:left;margin:0"><br></p>';
  while (html.startsWith(blank)) html = html.slice(blank.length);
  while (html.endsWith(blank)) html = html.slice(0, -blank.length);
  return (plain(html) || /data-f=/.test(html)) ? html : '';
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
    const pick = (tag) => {
      const refs = Array.from(sect.getElementsByTagName('w:' + tag));
      const def = refs.find((r) => attr(r, 'type') === 'default') || refs[0];
      return def ? (def.getAttribute('r:id') || '') : '';
    };
    const header = await partToHtml(zip, rels, pick('headerReference'));
    const footer = await partToHtml(zip, rels, pick('footerReference'));
    const titlePg = sect.getElementsByTagName('w:titlePg').length > 0;
    return { headerHtml: header, footerHtml: footer, differentFirstPage: titlePg };
  } catch (e) { console.error('header/footer read failed', e); return {}; }
}

// Cleans up header/footer parts written by html-to-docx and turns {{PAGE}} / {{NUMPAGES}} text into real Word fields.
const W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
async function applyFields(buf) {
  const zip = await JSZip.loadAsync(buf);
  let changed = false;
  for (const name of Object.keys(zip.files)) {
    if (!/^word\/(header|footer)\d*\.xml$/.test(name)) continue;
    let xml = await zip.file(name).async('string');
    // 1. no visible borders on layout tables
    xml = xml.replace(/<tblBorders>[\s\S]*?<\/tblBorders>/g, (t) => t.replace(/(:val=")single(")/g, '$1nil$2'));
    xml = xml.replace(/<w:tblBorders>[\s\S]*?<\/w:tblBorders>/g, (t) => t.replace(/(:val=")single(")/g, '$1nil$2'));
    // 2. drop the blank paragraph html-to-docx puts first
    xml = xml.replace(/(<(?:w:)?(?:hdr|ftr)\b[^>]*>\s*)<(w:)?p>\s*<(?:w:)?pPr>[\s\S]*?<\/(?:w:)?pPr>\s*<(?:w:)?r>\s*<(?:w:)?rPr\/>\s*<(?:w:)?t xml:space="preserve"\/>\s*<\/(?:w:)?r>\s*<\/(?:w:)?p>(?=\s*<(?:w:)?(?:p|tbl)\b)/, '$1');
    // 3. real fields
    xml = xml.replace(/<(w:)?r\b[^>]*>(?:(?!<\/(?:w:)?r>)[\s\S])*?<\/(?:w:)?r>/g, (run, pre) => {
      if (!/\{\{(PAGE|NUMPAGES)\}\}/.test(run)) return run;
      const x = pre || '';
      const rPr = (run.match(new RegExp(`<${x}rPr>[\\s\\S]*?<\\/${x}rPr>|<${x}rPr\\/>`)) || [''])[0];
      const tm = run.match(new RegExp(`<${x}t\\b[^>]*>([\\s\\S]*?)<\\/${x}t>`)); if (!tm) return run;
      const R = (inner) => `<${x}r>${rPr}${inner}</${x}r>`;
      const fc = (t) => `<${x}fldChar xmlns:w="${W_NS}" w:fldCharType="${t}"/>`;
      return tm[1].split(/(\{\{(?:PAGE|NUMPAGES)\}\})/).filter((q) => q !== '').map((part) => {
        const m = part.match(/^\{\{(PAGE|NUMPAGES)\}\}$/);
        if (!m) return R(`<${x}t xml:space="preserve">${part}</${x}t>`);
        return R(fc('begin')) + R(`<${x}instrText xml:space="preserve"> ${m[1]} </${x}instrText>`) + R(fc('separate')) + R(`<${x}t>1</${x}t>`) + R(fc('end'));
      }).join('');
    });
    zip.file(name, xml); changed = true;
  }
  return changed ? await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }) : buf;
}

// Header/footer HTML from the editor -> html-to-docx / PDF-template friendly HTML.
function tokenise(html, forPdf) {
  let h = String(html || '').replace(/<span[^>]*data-f="(page|pages)"[^>]*>[^<]*<\/span>/g, (_m, f) => (forPdf ? (f === 'page' ? '<span class="pageNumber"></span>' : '<span class="totalPages"></span>') : (f === 'page' ? '{{PAGE}}' : '{{NUMPAGES}}')));
  h = h.replace(/ contenteditable="[^"]*"/g, '');
  return h;
}

module.exports = { readHeaderFooter, applyFields, tokenise, plain };
