// Header/footer: open a Word file that has them, check they show, edit, save as Word and PDF, and check they survive.
const fs = require('fs'); const assert = require('assert'); const { execSync } = require('child_process');
module.exports = async ({ ev, shot, sleep, waitFor }) => {
  const src = '/home/claude/hf-test/in.docx';
  await ev(`__folio.openPaths([${JSON.stringify(src)}])`);
  await waitFor(`__folio.active && __folio.active.hdr && __folio.active.hdr.textContent.includes('Tree Tots')`, 'header shown');
  const st = await ev(`(()=>{const t=__folio.active;return {h:t.hdr.textContent.trim(), f:t.ftr.textContent.trim(), flds:t.ftr.querySelectorAll('.fld').length, hEmpty:t.hdr.classList.contains('empty')}})()`);
  console.log(st); assert.ok(/Technology Policy/.test(st.h) && /Page/.test(st.f) && st.flds === 2 && !st.hEmpty);
  await sleep(900); await ev(`__folio.activate(__folio.active)`); await sleep(500); await shot('hf-open');
  // edit the header and add a page number button press
  await ev(`(()=>{const t=__folio.active; t.hdr.innerHTML=t.hdr.innerHTML.replace('Technology Policy','IT Policy v2'); t.hdr.dispatchEvent(new Event('input',{bubbles:true})); t.insertField(t.hdr,'page'); })()`);
  assert.ok(await ev(`__folio.active.dirty`));
  // serialize to docx and pdf through the real main-process exporters
  const docx = await ev(`__folio.active.serialize('docx').then(b=>Array.from(b))`); fs.writeFileSync('/tmp/hf-saved.docx', Buffer.from(docx));
  const pdf = await ev(`__folio.active.serialize('pdf').then(b=>Array.from(b))`); fs.writeFileSync('/tmp/hf-saved.pdf', Buffer.from(pdf));
  const hdrXml = execSync('unzip -p /tmp/hf-saved.docx word/header1.xml').toString(); const ftrXml = execSync('unzip -p /tmp/hf-saved.docx word/footer1.xml').toString();
  assert.ok(/IT Policy v2/.test(hdrXml) && /PAGE/.test(hdrXml), 'header saved with field'); assert.ok(/NUMPAGES/.test(ftrXml), 'footer saved with field');
  const txt = execSync('pdftotext -layout /tmp/hf-saved.pdf -').toString(); console.log(txt.slice(0, 400));
  assert.ok(/IT Policy v2/.test(txt) && /Page 1 of 1/.test(txt), 'PDF has header and footer');
  // reopen the saved docx
  fs.copyFileSync('/tmp/hf-saved.docx', '/tmp/hf-reopen.docx');
  await ev(`__folio.openPaths(['/tmp/hf-reopen.docx'])`);
  await waitFor(`__folio.active.name==='hf-reopen.docx' && __folio.active.hdr.textContent.includes('IT Policy v2')`, 'reopened header');
  assert.ok(await ev(`__folio.active.ftr.querySelectorAll('.fld').length===2`));
  // a document without any header/footer stays clean
  await ev(`__folio.newDocument()`); await sleep(300);
  assert.ok(await ev(`(()=>{const t=__folio.active;return t.bandHtml(t.hdr)===''&&t.bandHtml(t.ftr)===''})()`));
  await ev(`(()=>{const t=__folio.active; t.ftr.innerHTML='<p>Confidential</p>'; t.refreshBands(); t.ftr.dispatchEvent(new Event('input',{bubbles:true}))})()`);
  const d2 = await ev(`__folio.active.serialize('docx').then(b=>Array.from(b))`); fs.writeFileSync('/tmp/hf-new.docx', Buffer.from(d2));
  assert.ok(/Confidential/.test(execSync('unzip -p /tmp/hf-new.docx word/footer1.xml').toString()));
  await shot('hf-new');
};
