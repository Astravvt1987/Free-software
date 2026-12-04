// Writes headers and footers into a .docx, and builds the same thing as CSS page-margin boxes for PDF and printing.
// A "model" is what the editor sends: { paras: [{ align, border, cells: [[run, ...], ...] }] }
// run: { t, b, i, u, color, size } | { f: 'page' | 'pages' } | { img, w, h }
const JSZip = require('jszip');

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const NS = `xmlns:w="${W}" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"`;
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const isEmptyModel = (m) => !m || !m.paras || !m.paras.some((p) => p.cells.some((c) => c.length));

function rPr(r) {
  let x = '';
  if (r.b) x += '<w:b/>';
  if (r.i) x += '<w:i/>';
  if (r.u) x += '<w:u w:val="single"/>';
  if (/^[0-9a-f]{6}$/i.test(r.color || '')) x += `<w:color w:val="${r.color}"/>`;
  if (r.size > 0) x += `<w:sz w:val="${Math.round(r.size * 2)}"/><w:szCs w:val="${Math.round(r.size * 2)}"/>`;
  return x ? `<w:rPr>${x}</w:rPr>` : '';
}

function buildPart(kind, model, ctx) {
  // ctx: { width (twips), media: [] (collected pictures), nextImg }
  const rels = [];
  const runXml = (r) => {
    const pr = rPr(r);
    if (r.f) {
      const instr = r.f === 'pages' ? 'NUMPAGES' : 'PAGE';
      const R = (inner) => `<w:r>${pr}${inner}</w:r>`;
      return R('<w:fldChar w:fldCharType="begin"/>') + R(`<w:instrText xml:space="preserve"> ${instr} </w:instrText>`) + R('<w:fldChar w:fldCharType="separate"/>') + R('<w:t>1</w:t>') + R('<w:fldChar w:fldCharType="end"/>');
    }
    if (r.img) {
      const m = /^data:image\/(png|jpe?g|gif|bmp);base64,(.+)$/i.exec(r.img);
      if (!m) return '';
      const ext = m[1].toLowerCase().replace('jpeg', 'jpg');
      const id = ctx.nextImg++;
      const name = `hfimg${id}.${ext}`;
      ctx.media.push({ name, ext, data: Buffer.from(m[2], 'base64') });
      const rid = 'rIdImg' + id;
      rels.push({ id: rid, target: 'media/' + name });
      const cx = Math.max(1, Math.round((r.w || 60) * 9525)), cy = Math.max(1, Math.round((r.h || 60) * 9525));
      return `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${id}" name="Picture ${id}"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${id}" name="${name}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${rid}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"/></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
    }
    const parts = String(r.t || '').split('\n');
    return `<w:r>${pr}${parts.map((t, k) => (k ? '<w:br/>' : '') + (t ? `<w:t xml:space="preserve">${esc(t)}</w:t>` : '')).join('')}</w:r>`;
  };
  const paras = (model && model.paras ? model.paras : []).filter((p) => p.cells.some((c) => c.length));
  const body = paras.map((p) => {
    const n = p.cells.length;
    let props = '';
    if (p.border) props += `<w:pBdr><w:${p.border} w:val="single" w:sz="6" w:space="1" w:color="888888"/></w:pBdr>`;
    if (n === 2) props += `<w:tabs><w:tab w:val="right" w:pos="${ctx.width}"/></w:tabs>`;
    else if (n === 3) props += `<w:tabs><w:tab w:val="center" w:pos="${Math.round(ctx.width / 2)}"/><w:tab w:val="right" w:pos="${ctx.width}"/></w:tabs>`;
    props += '<w:spacing w:before="0" w:after="0"/>';
    if (n === 1 && p.align && p.align !== 'left') props += `<w:jc w:val="${p.align === 'right' ? 'right' : 'center'}"/>`;
    return `<w:p><w:pPr>${props}</w:pPr>${p.cells.map((c, i) => (i ? '<w:r><w:tab/></w:r>' : '') + c.map(runXml).join('')).join('')}</w:p>`;
  }).join('') || '<w:p/>';
  const tag = kind === 'header' ? 'hdr' : 'ftr';
  return { xml: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:${tag} ${NS}>${body}</w:${tag}>`, rels };
}

// Adds header/footer parts to the finished docx. `set` = { header, footer, firstHeader, firstFooter, diffFirst }
async function inject(buf, set, textWidthTwips) {
  const any = !isEmptyModel(set.header) || !isEmptyModel(set.footer) || (set.diffFirst && (!isEmptyModel(set.firstHeader) || !isEmptyModel(set.firstFooter)));
  if (!any) return buf;
  const zip = await JSZip.loadAsync(buf);
  let doc = await zip.file('word/document.xml').async('string');
  let rels = await zip.file('word/_rels/document.xml.rels').async('string');
  let types = await zip.file('[Content_Types].xml').async('string');
  const ctx = { width: textWidthTwips, media: [], nextImg: 1 };
  const defs = [['default', 'header', set.header], ['default', 'footer', set.footer]];
  if (set.diffFirst) defs.push(['first', 'header', set.firstHeader], ['first', 'footer', set.firstFooter]);
  const refs = [];
  let n = 0;
  for (const [type, kind, model] of defs) {
    if (type === 'default' && isEmptyModel(model)) continue;
    n++;
    const file = `${kind}${n}.xml`, rid = `rIdHF${n}`;
    const part = buildPart(kind, model, ctx);
    zip.file('word/' + file, part.xml);
    if (part.rels.length) zip.file(`word/_rels/${file}.rels`, `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${part.rels.map((r) => `<Relationship Id="${r.id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="${r.target}"/>`).join('')}</Relationships>`);
    rels = rels.replace('</Relationships>', `<Relationship Id="${rid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${kind}" Target="${file}"/></Relationships>`);
    types = types.replace('</Types>', `<Override PartName="/word/${file}" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.${kind}+xml"/></Types>`);
    refs.push(`<w:${kind}Reference w:type="${type}" r:id="${rid}"/>`);
  }
  for (const m of ctx.media) {
    zip.file('word/media/' + m.name, m.data);
    const ct = m.ext === 'jpg' ? 'image/jpeg' : 'image/' + m.ext;
    if (!new RegExp(`Extension="${m.ext}"`, 'i').test(types)) types = types.replace(/(<Types[^>]*>)/, `$1<Default Extension="${m.ext}" ContentType="${ct}"/>`);
  }
  // the page settings: references first, optional different-first-page flag, and the block must close the body
  const sm = doc.match(/<w:sectPr\b[^>]*>[\s\S]*?<\/w:sectPr>/);
  let sect = sm ? sm[0] : `<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr>`;
  if (sm) doc = doc.replace(sm[0], '');
  sect = sect.replace(/<w:(?:header|footer)Reference\b[^>]*\/>/g, '').replace(/<w:titlePg\b[^>]*\/>/g, '');
  sect = sect.replace(/(<w:sectPr\b[^>]*>)/, `$1${refs.join('')}`);
  if (set.diffFirst) sect = /<w:docGrid/.test(sect) ? sect.replace('<w:docGrid', '<w:titlePg/><w:docGrid') : sect.replace('</w:sectPr>', '<w:titlePg/></w:sectPr>');
  doc = doc.replace('</w:body>', sect + '</w:body>');
  zip.file('word/document.xml', doc); zip.file('word/_rels/document.xml.rels', rels); zip.file('[Content_Types].xml', types);
  return await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

// ---- CSS page-margin boxes (PDF and print) ----
const cssStr = (s) => '"' + String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\A ') + '"';
function slotsOf(model) {
  const slots = { left: [], center: [], right: [] };
  for (const p of (model && model.paras) || []) {
    const n = p.cells.length;
    const names = n === 1 ? [p.align === 'right' ? 'right' : p.align === 'center' ? 'center' : 'left'] : n === 2 ? ['left', 'right'] : ['left', 'center', 'right'];
    p.cells.slice(0, 3).forEach((c, i) => { if (c.length) slots[names[i]].push(c); });
  }
  return slots;
}
function boxContent(rows) {
  const items = [];
  rows.forEach((runs, ri) => {
    if (ri) items.push(cssStr('\n'));
    for (const r of runs) {
      if (r.f) items.push(r.f === 'pages' ? 'counter(pages)' : 'counter(page)');
      else if (r.img) { if (/^data:image\/(png|jpe?g|gif|bmp);base64,[A-Za-z0-9+/=]+$/i.test(r.img)) items.push(`url(${r.img})`); }
      else if (r.t) items.push(cssStr(r.t));
    }
  });
  return items.join(' ') || 'normal';
}
function boxStyle(rows) {
  const first = rows.flat().find((r) => r.t || r.f) || {};
  return `font-family:Arial,Helvetica,sans-serif;font-size:${first.size || 9}pt;color:${/^[0-9a-f]{6}$/i.test(first.color || '') ? '#' + first.color : '#555'};${first.b ? 'font-weight:bold;' : ''}${first.i ? 'font-style:italic;' : ''}white-space:pre-wrap;`;
}
function boxRules(headerModel, footerModel, autoNumbers) {
  const out = [];
  const add = (where, model) => {
    const s = slotsOf(model);
    for (const pos of ['left', 'center', 'right']) {
      if (!s[pos].length) { out.push(`@${where}-${pos}{content:none}`); continue; }
      out.push(`@${where}-${pos}{content:${boxContent(s[pos])};${boxStyle(s[pos])}${where === 'top' ? 'vertical-align:bottom;padding-bottom:6mm;' : 'vertical-align:top;padding-top:6mm;'}}`);
    }
  };
  add('top', headerModel);
  if (isEmptyModel(footerModel) && autoNumbers) add('bottom', { paras: [{ align: 'center', cells: [[{ f: 'page' }, { t: ' / ' }, { f: 'pages' }]] }] });
  else add('bottom', footerModel);
  return out.join('');
}
function pageCss({ pageSize, orientation, margins, set, pageNumbers }) {
  const size = ['A3', 'A4', 'A5', 'Letter', 'Legal'].includes(pageSize) ? pageSize : 'A4';
  const m = margins || { t: 25.4, r: 25.4, b: 25.4, l: 25.4 };
  let css = `@page{size:${size} ${orientation === 'landscape' ? 'landscape' : 'portrait'};margin:${m.t}mm ${m.r}mm ${m.b}mm ${m.l}mm;${boxRules(set.header, set.footer, pageNumbers)}}`;
  if (set.diffFirst) css += `@page :first{${boxRules(set.firstHeader, set.firstFooter, false)}}`;
  return css;
}
const hasAny = (set, pageNumbers) => !!pageNumbers || !isEmptyModel(set.header) || !isEmptyModel(set.footer) || (set.diffFirst && (!isEmptyModel(set.firstHeader) || !isEmptyModel(set.firstFooter)));

module.exports = { inject, pageCss, hasAny, isEmptyModel };
