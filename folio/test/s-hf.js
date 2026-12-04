// Header/footer end to end: real Word file with logo, tabs, page fields and a different first page.
const fs = require('fs'); const assert = require('assert'); const { execSync } = require('child_process');
const sh = (c) => execSync(c, { maxBuffer: 1 << 26 }).toString();
module.exports = async ({ ev, shot, sleep, waitFor }) => {
  for (const src of ['/home/claude/hf2/docxjs.docx', '/home/claude/hf-test/in.docx']) {
    console.log('=== ', src);
    await ev(`__folio.openPaths([${JSON.stringify(src)}])`);
    await waitFor(`__folio.active && __folio.active.name===${JSON.stringify(src.split('/').pop())}`, 'opened');
    await sleep(500);
    const st = await ev(`(()=>{const t=__folio.active;return {h:t.hdr.textContent.trim(), f:t.ftr.textContent.trim(), img:t.hdr.querySelectorAll('img').length, diff:t.diffFirst, fh:t.fhdr.textContent.trim(), ff:t.fftr.textContent.trim(), firstVisible:!t.firstWraps[0].classList.contains('hidden')}})()`);
    console.log(st);
    const docxjs = /docxjs/.test(src);
    if (docxjs) { assert.ok(st.img === 1 && st.diff && /FIRST PAGE/.test(st.fh) && /First page footer/.test(st.ff) && st.firstVisible && /Confidential/.test(st.h)); }
    else assert.ok(/Technology Policy/.test(st.h) && /Page/.test(st.f));
    // make it two pages
    await ev(`(()=>{const t=__folio.active; t.editor.insertAdjacentHTML('beforeend','<div class="page-break" style="page-break-after: always;" contenteditable="false"></div><p>Second page text</p>'); t.version++; })()`);
    if (docxjs) await shot('hf-docxjs');
    const tag = docxjs ? 'a' : 'b';
    fs.writeFileSync(`/tmp/hf-${tag}.docx`, Buffer.from(await ev(`__folio.active.serialize('docx').then(b=>Array.from(b))`)));
    fs.writeFileSync(`/tmp/hf-${tag}.pdf`, Buffer.from(await ev(`__folio.active.serialize('pdf').then(b=>Array.from(b))`)));
    const files = sh(`unzip -l /tmp/hf-${tag}.docx`);
    const doc = sh(`unzip -p /tmp/hf-${tag}.docx word/document.xml`);
    assert.ok(/<\/w:sectPr><\/w:body>/.test(doc.replace(/\s+/g, '')) || /<\/w:sectPr>\s*<\/w:body>/.test(doc), 'sectPr last in body');
    assert.ok(/headerReference/.test(doc) && /footerReference/.test(doc));
    if (docxjs) { assert.ok(/titlePg/.test(doc) && /type="first"/.test(doc), 'first page flag'); assert.ok(/hfimg1\.png/.test(files), 'logo kept'); }
    // LibreOffice renders the saved Word file
    sh(`cd /tmp && rm -f hf-${tag}-lo.pdf && cp hf-${tag}.docx hf-${tag}-lo.docx && timeout 90 soffice --headless --convert-to pdf hf-${tag}-lo.docx >/dev/null 2>&1; true`);
    const lo1 = sh(`pdftotext -f 1 -l 1 -layout /tmp/hf-${tag}-lo.pdf -`), lo2 = sh(`pdftotext -f 2 -l 2 -layout /tmp/hf-${tag}-lo.pdf -`);
    console.log('LO page1:', lo1.replace(/\s+/g, ' ').slice(0, 160)); console.log('LO page2:', lo2.replace(/\s+/g, ' ').slice(0, 160));
    const p1 = sh(`pdftotext -f 1 -l 1 -layout /tmp/hf-${tag}.pdf -`), p2 = sh(`pdftotext -f 2 -l 2 -layout /tmp/hf-${tag}.pdf -`);
    console.log('PDF page1:', p1.replace(/\s+/g, ' ').slice(0, 160)); console.log('PDF page2:', p2.replace(/\s+/g, ' ').slice(0, 160));
    if (docxjs) {
      assert.ok(/FIRST PAGE/.test(lo1) && /First page footer/.test(lo1) && !/FIRST PAGE/.test(lo2), 'LO first page');
      assert.ok(/Technology and AI Policy/.test(lo2) && /Page 2 of 2/.test(lo2), 'LO page 2 fields');
      assert.ok(/FIRST PAGE/.test(p1) && /First page footer/.test(p1) && /Technology and AI Policy/.test(p2) && /Page 2 of 2/.test(p2), 'PDF first/other pages');
    } else {
      assert.ok(/Technology Policy/.test(lo1) && /Page 1 of 2/.test(lo1) && /Page 2 of 2/.test(lo2), 'LO fields');
      assert.ok(/Technology Policy/.test(p2) && /Page 2 of 2/.test(p2), 'PDF fields');
    }
    // reopen what we saved
    fs.copyFileSync(`/tmp/hf-${tag}.docx`, `/tmp/hf-${tag}-reopen.docx`);
    await ev(`__folio.openPaths(['/tmp/hf-${tag}-reopen.docx'])`);
    await waitFor(`__folio.active.name==='hf-${tag}-reopen.docx'`, 'reopen'); await sleep(400);
    const r2 = await ev(`(()=>{const t=__folio.active;return {h:t.hdr.textContent.trim(), f:t.ftr.querySelectorAll('.fld').length, img:t.hdr.querySelectorAll('img').length, diff:t.diffFirst, fh:t.fhdr.textContent.trim()}})()`);
    console.log('reopened:', r2);
    assert.ok(r2.f === 2 && (!docxjs || (r2.img === 1 && r2.diff && /FIRST PAGE/.test(r2.fh))));
  }
  // no header/footer: nothing added
  await ev(`__folio.newDocument()`); await sleep(300);
  const d = await ev(`(()=>{const t=__folio.active; return JSON.stringify(t.hfPayload())})()`); console.log(d); assert.ok(JSON.parse(d).header.paras.length === 0);
  fs.writeFileSync('/tmp/hf-none.docx', Buffer.from(await ev(`__folio.active.serialize('docx').then(b=>Array.from(b))`)));
  assert.ok(!/header1/.test(sh('unzip -l /tmp/hf-none.docx')));
  // page numbers option with no footer still works
  await ev(`(()=>{const t=__folio.active; t.pageNumbers=true;})()`);
  fs.writeFileSync('/tmp/hf-num.pdf', Buffer.from(await ev(`__folio.active.serialize('pdf').then(b=>Array.from(b))`)));
  assert.ok(/1 ?\/ ?1/.test(sh('pdftotext -layout /tmp/hf-num.pdf -')), 'auto page numbers in pdf');
  fs.writeFileSync('/tmp/hf-num.docx', Buffer.from(await ev(`__folio.active.serialize('docx').then(b=>Array.from(b))`)));
  assert.ok(/NUMPAGES/.test(sh('unzip -p /tmp/hf-num.docx word/footer1.xml')), 'auto page numbers in docx');
};
