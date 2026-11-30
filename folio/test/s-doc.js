const fs = require('fs');
const { execSync } = require('child_process');
module.exports = async ({ win, ev, shot, click, sleep, waitFor }) => {
  const png = fs.readFileSync('/tmp/claude-0/shots/01-home.png'); // any real PNG; shrink it in the page
  await ev(`__folio.newDocument()`); await sleep(600);
  const ed = `__folio.active.editor`;
  // --- interactive typing + toolbar formatting ---
  const box = await ev(`(()=>{const b=${ed}.getBoundingClientRect(); return {x:b.x,y:b.y}})()`);
  await click(box.x + 120, box.y + 120);
  win.webContents.insertText('Project Proposal');
  await sleep(150);
  await ev(`__folio.active.exec('formatBlock','h1')`);
  win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'End' }); win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'End' });
  win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Return' }); win.webContents.sendInputEvent({ type: 'char', keyCode: '\r' }); win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Return' });
  await sleep(100);
  win.webContents.insertText('This paragraph has bold, italic and coloured words, written by typing into the editor.');
  await sleep(150);
  console.log('editor html ->', await ev(`${ed}.innerHTML.slice(0,400)`));
  // select the whole paragraph and style it using the real toolbar controls
  await ev(`(()=>{ const p=${ed}.lastElementChild; const r=document.createRange(); r.selectNodeContents(p); const s=getSelection(); s.removeAllRanges(); s.addRange(r); __folio.active.saveRange(); })()`);
  await ev(`[...document.querySelectorAll('.doc-tab .tbtn')].find(b=>b.offsetParent&&b.title.startsWith('Bold')).click()`); await sleep(100);
  await ev(`(()=>{ const t=__folio.active; t.sizeSel.value='14'; t.sizeSel.dispatchEvent(new Event('change')); })()`); await sleep(100);
  await ev(`(()=>{ const t=__folio.active; t.fontSel.value='Georgia'; t.fontSel.dispatchEvent(new Event('change')); })()`); await sleep(100);
  await ev(`__folio.active.exec('foreColor','#0f626e')`);
  await ev(`__folio.active.exec('justifyCenter')`);
  console.log('after toolbar ->', await ev(`${ed}.innerHTML.slice(0,700)`));

  // --- structured content appended deterministically ---
  const tinyPng = await ev(`(()=>{ const c=document.createElement('canvas'); c.width=120;c.height=60; const x=c.getContext('2d'); x.fillStyle='#e8a317'; x.fillRect(0,0,120,60); x.fillStyle='#0f626e'; x.fillRect(10,10,60,40); return c.toDataURL('image/png'); })()`);
  await ev(`(()=>{ const e=${ed}; e.insertAdjacentHTML('beforeend', ${JSON.stringify(`
    <p>Key points:</p>
    <ul><li>Fast and <u>private</u></li><li>Works <s>online</s> offline</li><li>Nested list<ul><li>child item</li></ul></li></ul>
    <ol><li>First</li><li>Second</li></ol>
    <table border="1" style="border-collapse:collapse;width:100%;"><tbody><tr><td style="border:1px solid #8f9a9e;padding:4px 6px;"><b>Item</b></td><td style="border:1px solid #8f9a9e;padding:4px 6px;"><b>Cost</b></td></tr><tr><td style="border:1px solid #8f9a9e;padding:4px 6px;">Licence</td><td style="border:1px solid #8f9a9e;padding:4px 6px;">£0</td></tr></tbody></table>
    <p><img src="${tinyPng}" width="120" height="60" style="width:120px;height:60px;" alt=""></p>
    <p>A <a href="https://example.com">link</a>, <mark>marked</mark> text with Unicode: café – “quotes” – 日本語.</p>
    <div class="page-break" style="page-break-after: always;" contenteditable="false"></div>
    <h2>Second page</h2><p>This text must land on page two of the PDF.</p>`)}); __folio.active.version++; __folio.active.updateStatus(); })()`);
  await sleep(500);
  await ev(`(()=>{ __folio.active.scrollEl.scrollTop = 0; })()`);
  await shot('20-doc-editor');
  console.log('status:', await ev(`__folio.active.wordsEl.textContent`));

  // --- exports ---
  for (const fmt of ['docx', 'pdf', 'rtf', 'html', 'txt']) {
    const res = await ev(`(async()=>{ try { const t=__folio.active; const b=await t.serialize('${fmt}'); await window.folio.saveToPath({bytes:b, filePath:'/tmp/claude-0/doc.${fmt}'}); return b.length; } catch(e){ return 'ERR '+e.message; } })()`);
    console.log('export', fmt, '->', res);
  }
};
