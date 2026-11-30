// Node test: build a PDF with rotated pages, bake annotations, check it re-parses.
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
globalThis.PDFLib = require('pdf-lib');
const { PDFDocument, StandardFonts, degrees } = PDFLib;
const { bakeAnnotations } = await import('../renderer/pdf-bake.js');
import fs from 'fs';

const doc = await PDFDocument.create();
const font = await doc.embedFont(StandardFonts.Helvetica);
for (const rot of [0, 90, 180, 270]) {
  const p = doc.addPage([400, 300]);
  p.drawText('Page rotated ' + rot, { x: 40, y: 250, size: 20, font });
  p.drawRectangle({ x: 40, y: 40, width: 80, height: 40, borderWidth: 1 });
  p.setRotation(degrees(rot));
}
const bytes = await doc.save();
fs.writeFileSync('/tmp/claude-0/base.pdf', bytes);
// tiny 1x1 png
const png = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'));
const images = new Map([['i1', { bytes: png, mime: 'image/png' }]]);
const annots = [];
for (let p = 0; p < 4; p++) {
  const [dw, dh] = (p % 2 === 1) ? [300, 400] : [400, 300];
  annots.push({ id: 't' + p, page: p, type: 'text', x: 30, y: 30, text: 'Hello “quoted” € £ 日本\nSecond line', size: 18, color: '#d32f2f', font: 'Helvetica', bold: true });
  annots.push({ id: 'h' + p, page: p, type: 'highlight', x: 30, y: 28, w: 160, h: 24, color: '#ffe500' });
  annots.push({ id: 'r' + p, page: p, type: 'rect', x: dw - 110, y: dh - 70, w: 90, h: 50, color: '#1a56db', width: 3 });
  annots.push({ id: 'd' + p, page: p, type: 'draw', points: [[30, dh - 40], [80, dh - 80], [140, dh - 30]], color: '#0a8a3a', width: 3 });
  annots.push({ id: 'w' + p, page: p, type: 'whiteout', x: 36, y: dh - 90, w: 50, h: 20 });
  annots.push({ id: 'i' + p, page: p, type: 'image', imgId: 'i1', x: 150, y: 120, w: 60, h: 40 });
}
const out = await bakeAnnotations(bytes, annots, images);
fs.writeFileSync('/tmp/claude-0/baked.pdf', out);
const re = await PDFDocument.load(out);
console.log('baked ok, pages =', re.getPageCount(), 'bytes =', out.length);
