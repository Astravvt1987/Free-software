const { PDFDocument, StandardFonts, rgb } = require('pdf-lib');
const fs = require('fs');
(async () => {
  const doc = await PDFDocument.create();
  const f = await doc.embedFont(StandardFonts.Helvetica), fb = await doc.embedFont(StandardFonts.HelveticaBold);
  const words = 'Lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor incididunt ut labore et dolore magna aliqua Ut enim ad minim veniam quis nostrud exercitation ullamco laboris'.split(' ');
  for (let p = 1; p <= 6; p++) {
    const page = doc.addPage([595, 842]);
    page.drawRectangle({ x: 0, y: 782, width: 595, height: 60, color: rgb(0.06, 0.38, 0.43) });
    page.drawText('Quarterly Report - Section ' + p, { x: 40, y: 805, size: 22, font: fb, color: rgb(1, 1, 1) });
    let y = 740;
    for (let l = 0; l < 28; l++) {
      let line = ''; for (let w = 0; w < 11; w++) line += words[(l * 7 + w * 3 + p) % words.length] + ' ';
      page.drawText(line.trim() + '.', { x: 40, y, size: 12, font: f, color: rgb(0.1, 0.1, 0.1) }); y -= 22;
    }
    page.drawText('Page ' + p + ' of 6', { x: 260, y: 30, size: 10, font: f });
  }
  fs.writeFileSync('/tmp/claude-0/test.pdf', await doc.save());
  console.log('test.pdf written');
})();
