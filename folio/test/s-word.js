// Word-style features: print window, ribbon, layout, paragraph tools, navigation, import fidelity.
const fs = require('fs'); const assert = require('assert'); const { execSync } = require('child_process');
const sh = (c) => execSync(c, { maxBuffer: 1 << 26 }).toString();
module.exports = async ({ ev, shot, sleep, waitFor }) => {
  await ev(`__folio.openPaths(['/home/claude/hf2/layout.docx'])`);
  await waitFor(`__folio.active && __folio.active.name==='layout.docx'`, 'open'); await sleep(600);
  const st = await ev(`(()=>{const t=__folio.active;const ps=[...t.editor.children].map(e=>e.tagName+':'+(e.style.textAlign||'-')+':'+e.textContent.slice(0,12));return {orient:t.orient,size:t.pageSize,mg:t.mg,ps}})()`);
  console.log(JSON.stringify(st));
  assert.strictEqual(st.orient, 'landscape'); assert.strictEqual(st.size, 'Letter'); assert.ok(Math.abs(st.mg.l - 15) < 0.6 && Math.abs(st.mg.t - 20) < 0.6, 'margins');
  assert.ok(st.ps.some((x) => /^(H1|P):center/.test(x)) && st.ps.some((x) => /^P:right/.test(x)) && st.ps.some((x) => /^P:justify/.test(x)), 'alignment kept');
  // ribbon
  for (const name of ['Insert', 'Layout', 'View', 'Home']) { await ev(`[...document.querySelectorAll('.ribtab')].find(b=>b.textContent==='${name}').click()`); await sleep(120); await shot('word-' + name.toLowerCase()); }
  await ev(`[...document.querySelectorAll('.ribtab')].find(b=>b.textContent==='Layout').click()`);
  const lay = await ev(`(()=>{const c=__folio.active.layoutCtl;return {p:c.lPaper.value,o:c.lOri.value,m:c.lMar.value}})()`); console.log(lay); assert.strictEqual(lay.o, 'landscape'); assert.strictEqual(lay.m, 'custom');
  await ev(`(()=>{const c=__folio.active.layoutCtl;c.lOri.value='portrait';c.lOri.dispatchEvent(new Event('change'));c.lMar.value='25.4';c.lMar.dispatchEvent(new Event('change'));c.lPaper.value='Letter';c.lPaper.dispatchEvent(new Event('change'))})()`);
  assert.ok(await ev(`(()=>{const t=__folio.active;return t.orient==='portrait'&&t.pageSize==='Letter'&&t.mg.t===25.4&&getComputedStyle(t.editor).width.startsWith('81')})()`) , 'layout applied to page');
  await ev(`(()=>{const t=__folio.active;t.orient='landscape';t.pageSize='A4';t.mg={t:20,r:15,b:20,l:15};t.applyPageSetup()})()`);
  // paragraph tools
  await ev(`(()=>{const t=__folio.active;const p=[...t.editor.children].find(e=>/Plain left/.test(e.textContent));const r=document.createRange();r.selectNodeContents(p);const s=getSelection();s.removeAllRanges();s.addRange(r);t.saveRange();t.setLineSpacing(2);t.exec('subscript');t.changeCase(x=>x.toUpperCase());})()`);
  const para = await ev(`(()=>{const p=[...__folio.active.editor.children].find(e=>/PLAIN LEFT/.test(e.textContent));return p?{lh:p.style.lineHeight,html:p.innerHTML}:null})()`); console.log(para); assert.ok(para && para.lh === '2' && /vertical-align: sub|<sub>/.test(para.html), 'spacing, subscript, case');
  // contents + navigation
  await ev(`__folio.active.insertTOC()`); assert.ok(await ev(`!!__folio.active.editor.querySelector('.toc') && __folio.active.editor.querySelector('.toc').textContent.includes('Second heading')`));
  await ev(`__folio.active.toggleNav(true)`); await sleep(300);
  assert.ok(await ev(`document.querySelectorAll('.navitem').length>=2`), 'nav pane'); await shot('word-nav');
  await ev(`__folio.active.toggleNav(false)`);
  await ev(`void __folio.active.wordCountDialog()`); await sleep(200); assert.ok(await ev(`/Words/.test(document.getElementById('modal-root').textContent)`)); await shot('word-count');
  await ev(`document.querySelector('#modal-root .btn.primary').click()`);
  // export checks
  const bytes = await ev(`__folio.active.serialize('docx').then(b=>Array.from(b))`); fs.writeFileSync('/tmp/word-out.docx', Buffer.from(bytes));
  const doc = sh('unzip -p /tmp/word-out.docx word/document.xml');
  assert.ok(/w:orient="landscape"/.test(doc), 'docx landscape'); assert.ok(/vertAlign/.test(doc), 'docx subscript'); assert.ok(/w:jc w:val="center"/.test(doc) && /w:jc w:val="right"/.test(doc), 'docx alignment'); assert.ok(/w:line="480"/.test(doc), 'docx line spacing x2: ' + (doc.match(/<w:spacing[^>]*>/g) || []).slice(0, 4));
  sh('cd /tmp && cp word-out.docx word-lo.docx && timeout 90 soffice --headless --convert-to pdf word-lo.docx >/dev/null 2>&1; true');
  const info = sh('pdfinfo /tmp/word-lo.pdf'); console.log(info.match(/Page size.*/)[0]); const m = info.match(/Page size:\s+([\d.]+) x ([\d.]+)/); assert.ok(+m[1] > +m[2], 'LO landscape');
  const pdf = Buffer.from(await ev(`__folio.active.serialize('pdf').then(b=>Array.from(b))`)); fs.writeFileSync('/tmp/word-out.pdf', pdf);
  const m2 = sh('pdfinfo /tmp/word-out.pdf').match(/Page size:\s+([\d.]+) x ([\d.]+)/); console.log('pdf size', m2[1], m2[2]); assert.ok(+m2[1] > +m2[2], 'PDF landscape');
  // print window with preview
  await ev(`void __folio.active.print()`);
  await waitFor(`document.querySelectorAll('.pd-page').length>=1 && !document.querySelector('.pd-actions .primary').disabled`, 'print preview', 20000);
  const pv = await ev(`(()=>{const c=document.querySelector('.pd-page');return {pages:document.querySelectorAll('.pd-page').length,w:c.width,h:c.height,info:document.querySelector('.pd-info').textContent}})()`); console.log(pv); assert.ok(pv.w > pv.h, 'preview is landscape'); await shot('word-print');
  await ev(`(()=>{const o=document.querySelector('.pd select.field:nth-of-type(1)');})()`);
  await ev(`(()=>{const sels=[...document.querySelectorAll('.pd select')];const o=sels.find(s=>[...s.options].some(x=>x.value==='landscape'));o.value='portrait';o.dispatchEvent(new Event('change'))})()`);
  await waitFor(`(()=>{const c=document.querySelector('.pd-page');return c&&c.height>c.width&&!document.querySelector('.pd-actions .primary').disabled})()`, 'portrait preview', 20000);
  const rg = await ev(`import('./print-dialog.js').then(m=>JSON.stringify([m.parseRange('All',5),m.parseRange('2-3, 5',5),m.parseRange('9',5),m.parseRange('x',5)]))`); console.log(rg); assert.strictEqual(rg, '[[1,2,3,4,5],[2,3,5],null,null]');
  // sending to the printer path runs without crashing (there is no printer here)
  const png = await ev(`(()=>{const c=document.createElement('canvas');c.width=50;c.height=70;c.getContext('2d').fillRect(0,0,50,70);return c.toDataURL('image/jpeg')})()`);
  const pr = await ev(`window.folio.printImages([${JSON.stringify(png)}],{silent:true,copies:2,color:false,duplex:'longEdge',landscape:false,paper:'A4'}).then(r=>JSON.stringify(r)).catch(e=>'ERR '+e.message)`); console.log('print result', pr);
  await ev(`document.querySelector('.pd-actions .btn:not(.primary)').click()`); await sleep(200);
  assert.ok(await ev(`!document.querySelector('.pd')`), 'dialog closes');
};
