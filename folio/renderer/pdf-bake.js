// Writes pending annotations (text, shapes, highlights, ink, images) permanently into a PDF using pdf-lib.
// Annotation coordinates are in PDF points, measured on the page as DISPLAYED (top-left origin, after /Rotate).

const BASELINE = { Helvetica: 0.9465, Times: 0.9375, Courier: 0.8665 };

function hexToRgb(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || '#000000') || [null, '000000'];
  const n = parseInt(m[1], 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

function fontKey(a, SF) {
  const fam = a.font || 'Helvetica';
  const b = !!a.bold, i = !!a.italic;
  if (fam === 'Times') return b && i ? SF.TimesRomanBoldItalic : b ? SF.TimesRomanBold : i ? SF.TimesRomanItalic : SF.TimesRoman;
  if (fam === 'Courier') return b && i ? SF.CourierBoldOblique : b ? SF.CourierBold : i ? SF.CourierOblique : SF.Courier;
  return b && i ? SF.HelveticaBoldOblique : b ? SF.HelveticaBold : i ? SF.HelveticaOblique : SF.Helvetica;
}

// display coords (points, top-left origin) -> user-space coords of the page
function toUser(dx, dy, r, W, H, ox, oy) {
  let x, y;
  if (r === 90) { x = dy; y = dx; }
  else if (r === 180) { x = W - dx; y = dy; }
  else if (r === 270) { x = W - dy; y = H - dx; }
  else { x = dx; y = H - dy; }
  return [x + ox, y + oy];
}

export async function bakeAnnotations(bytes, annots, images) {
  const { PDFDocument, rgb, StandardFonts, degrees, BlendMode, LineCapStyle } = globalThis.PDFLib;
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  const pages = doc.getPages();
  const fontCache = new Map();
  const imgCache = new Map();
  const getFont = async (a) => {
    const k = fontKey(a, StandardFonts);
    if (!fontCache.has(k)) fontCache.set(k, await doc.embedFont(k));
    return fontCache.get(k);
  };
  const clean = (font, str) => {
    const cs = new Set(font.getCharacterSet());
    let out = '';
    for (const ch of str) {
      const cp = ch.codePointAt(0);
      if (cp === 0x2018 || cp === 0x2019) out += "'";
      else if (cp === 0x201c || cp === 0x201d) out += '"';
      else if (cp === 0x2013 || cp === 0x2014) out += '-';
      else if (cp === 0xa0) out += ' ';
      else out += cs.has(cp) ? ch : '?';
    }
    return out;
  };

  for (const a of annots) {
    const page = pages[a.page];
    if (!page) continue;
    const cb = page.getCropBox();
    const W = cb.width, H = cb.height;
    const r = (((page.getRotation().angle % 360) + 360) % 360);
    const U = (dx, dy) => toUser(dx, dy, r, W, H, cb.x, cb.y);

    if (a.type === 'text') {
      if (!a.text || !a.text.trim()) continue;
      const font = await getFont(a);
      const [cr, cg, cbl] = hexToRgb(a.color);
      const lines = a.text.split('\n');
      const bl = BASELINE[a.font || 'Helvetica'] || 0.94;
      lines.forEach((line, i) => {
        if (!line) return;
        const [x, y] = U(a.x, a.y + bl * a.size + i * 1.2 * a.size);
        page.drawText(clean(font, line), { x, y, size: a.size, font, color: rgb(cr, cg, cbl), rotate: degrees(r) });
      });
    } else if (a.type === 'rect' || a.type === 'highlight' || a.type === 'whiteout') {
      const [x1, y1] = U(a.x, a.y);
      const [x2, y2] = U(a.x + a.w, a.y + a.h);
      const opts = { x: Math.min(x1, x2), y: Math.min(y1, y2), width: Math.abs(x2 - x1), height: Math.abs(y2 - y1) };
      if (a.type === 'rect') {
        const [cr, cg, cbl] = hexToRgb(a.color);
        page.drawRectangle({ ...opts, borderColor: rgb(cr, cg, cbl), borderWidth: a.width || 2 });
      } else if (a.type === 'highlight') {
        const [cr, cg, cbl] = hexToRgb(a.color);
        page.drawRectangle({ ...opts, color: rgb(cr, cg, cbl), opacity: 1, blendMode: BlendMode.Multiply, borderWidth: 0 });
      } else {
        page.drawRectangle({ ...opts, color: rgb(1, 1, 1), borderWidth: 0 });
      }
    } else if (a.type === 'draw') {
      const [cr, cg, cbl] = hexToRgb(a.color);
      const pts = a.points.map(([px, py]) => U(px, py));
      for (let i = 1; i < pts.length; i++) {
        page.drawLine({
          start: { x: pts[i - 1][0], y: pts[i - 1][1] }, end: { x: pts[i][0], y: pts[i][1] },
          thickness: a.width || 2, color: rgb(cr, cg, cbl), lineCap: LineCapStyle.Round
        });
      }
    } else if (a.type === 'image') {
      const src = images.get(a.imgId);
      if (!src) continue;
      if (!imgCache.has(a.imgId)) {
        imgCache.set(a.imgId, src.mime === 'image/png' ? await doc.embedPng(src.bytes) : await doc.embedJpg(src.bytes));
      }
      const [x, y] = U(a.x, a.y + a.h); // display bottom-left corner
      page.drawImage(imgCache.get(a.imgId), { x, y, width: a.w, height: a.h, rotate: degrees(r) });
    }
  }
  return await doc.save();
}
