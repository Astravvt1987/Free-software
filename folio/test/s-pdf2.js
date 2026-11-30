const { execSync } = require('child_process');
const fs = require('fs');
module.exports = async ({ win, ev, shot, click, drag, sleep, waitFor, toolBtn }) => {
  const clickBtn = async (title) => { await ev(`${toolBtn(title)}.click()`); await sleep(150); };
  const headings = () => ev(`(async()=>{const t=__folio.active; const out=[]; for(let i=0;i<t.numPages;i++){const s=await t.pageStrings(i); out.push((s[0]||'').replace('Quarterly Report - Section ','S'))} return out.join(' ')})()`);
  const confirm = async () => { await sleep(400); await ev(`document.querySelector('.modal .btn.primary').click()`); };
  await ev(`__folio.openPaths(['/tmp/claude-0/test.pdf'])`);
  await waitFor(`document.querySelector('.pcanvas') && document.querySelector('.pcanvas').width > 0`, 'render');
  await ev(`(()=>{ const t=__folio.active; t.setScale(1.0,false); t.viewerEl.scrollTop=0; })()`);
  await sleep(1000);
  const r = await ev(`(()=>{const b=document.querySelector('.page .overlay').getBoundingClientRect(); return {x:b.x,y:b.y}})()`);

  // highlight check: does the text stay visible on screen?
  await clickBtn('Highlight an area');
  await drag(r.x + 40, r.y + 88, r.x + 520, r.y + 106);
  await clickBtn('Select, move');
  await shot('10-highlight-screen');
  await ev(`__folio.active.undo()`); await sleep(200);

  console.log('start     :', await headings());
  // rotate page 2
  await ev(`(()=>{const t=__folio.active; t.selPages=new Set([1]); t.selLocked=true;})()`);
  await ev(`__folio.active.rotatePages(90)`); await sleep(800);
  console.log('rot p2    : rotation now', await ev(`(async()=>{const p=await __folio.active.pdf.getPage(2); return p.rotate})()`), '| dims', await ev(`JSON.stringify(__folio.active.dims[1])`));
  // delete page 3
  await ev(`(()=>{const t=__folio.active; t.selPages=new Set([2]);})()`);
  let p = ev(`__folio.active.deletePages()`); await confirm(); await p; await sleep(500);
  console.log('del p3    :', await headings());
  // insert blank after page 1
  await ev(`(()=>{const t=__folio.active; t.selPages=new Set([0]);})()`);
  await ev(`__folio.active.insertBlank()`); await sleep(700);
  console.log('blank     :', await headings(), '| pages', await ev(`__folio.active.numPages`));
  // duplicate page 4 (S5? whichever)
  await ev(`(()=>{const t=__folio.active; t.selPages=new Set([3]);})()`);
  await ev(`__folio.active.duplicatePages()`); await sleep(700);
  console.log('duplicate :', await headings());
  // move page 1 (S1) down
  await ev(`(()=>{const t=__folio.active; t.selPages=new Set([0]);})()`);
  await ev(`__folio.active.movePages(1)`); await sleep(700);
  console.log('move S1 dn:', await headings());
  // undo x2 and redo
  await ev(`__folio.active.undo()`); await sleep(600);
  console.log('undo move :', await headings());
  await ev(`__folio.active.undo()`); await sleep(600);
  console.log('undo dup  :', await headings());
  await ev(`__folio.active.redo()`); await sleep(600);
  console.log('redo dup  :', await headings());
  await shot('11-page-ops');

  // find
  await ev(`__folio.active.toggleFind(true)`);
  await ev(`document.querySelector('.findinput').value='Section 5'`);
  await ev(`__folio.active.runFind('Section 5')`); await sleep(1200);
  console.log('find      :', await ev(`__folio.active.matches.length + ' matches; counter="' + __folio.active.findCount.textContent + '"; current page index=' + __folio.active.curPage`));
  await shot('12-find');
  await ev(`__folio.active.toggleFind(false)`);

  // add another PDF (programmatically via bytes) + extract
  const idx = await ev(`(async()=>{ const t=__folio.active; await new Promise(res=>{ t.onSpawn=({name,bytes})=>{ window.__spawn={name,len:bytes.length}; res(); }; t.selPages=new Set([0,1]); const pr=t.extractPages(); setTimeout(()=>{ document.querySelector('.modal .btn.primary').click(); },400); }); return JSON.stringify(window.__spawn); })()`);
  console.log('extract   :', idx);

  // signature + image placement
  await ev(`(()=>{ const t=__folio.active; t.tool='select'; t.updateToolUI(); t.setScale(1.0,false); t.viewerEl.scrollTop=0; })()`);
  await sleep(600);
  const sigP = ev(`__folio.active.signature()`);
  await sleep(500);
  const pad = await ev(`(()=>{const b=document.querySelector('.sigpad').getBoundingClientRect(); return {x:b.x,y:b.y,w:b.width,h:b.height}})()`);
  await drag(pad.x + 60, pad.y + 110, pad.x + 160, pad.y + 60);
  await drag(pad.x + 160, pad.y + 60, pad.x + 260, pad.y + 120);
  await drag(pad.x + 260, pad.y + 120, pad.x + 400, pad.y + 70);
  await shot('13-signature-pad');
  await ev(`[...document.querySelectorAll('.modal .btn')].find(b=>b.textContent==='Use signature').click()`);
  await sigP; await sleep(400);
  const r2 = await ev(`(()=>{const b=document.querySelector('.page .overlay').getBoundingClientRect(); return {x:b.x,y:b.y}})()`);
  await click(r2.x + 300, r2.y + 500);
  await sleep(500);
  console.log('annots after sign:', await ev(`__folio.active.annots.map(a=>a.type).join(',')`));
  await shot('14-signature-placed');
  console.log('sign saved->', await ev(`(async()=>{ const t=__folio.active; t.path='/tmp/claude-0/out2.pdf'; return await t.save(); })()`));
  execSync('cd /tmp/claude-0 && rm -f out2pg*.png && pdftoppm -r 60 -f 2 -l 2 -png out2.pdf out2pg');
  console.log('out2 pages:', execSync('pdfinfo /tmp/claude-0/out2.pdf | grep Pages').toString().trim());
};
