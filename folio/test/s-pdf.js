const { execSync } = require('child_process');
const fs = require('fs');
module.exports = async ({ win, ev, shot, click, drag, sleep, waitFor, toolBtn }) => {
  const clickBtn = async (title) => { await ev(`${toolBtn(title)}.click()`); await sleep(150); };
  await ev(`__folio.openPaths(['/tmp/claude-0/test.pdf'])`);
  await waitFor(`document.querySelector('.pcanvas') && document.querySelector('.pcanvas').width > 0`, 'render');
  await ev(`(()=>{ const t=__folio.active; t.path='/tmp/claude-0/out.pdf'; t.setScale(1.0,false); t.viewerEl.scrollTop=0; })()`);
  await sleep(1200);
  const r = await ev(`(()=>{const b=document.querySelector('.page .overlay').getBoundingClientRect(); return {x:b.x,y:b.y,w:b.width,h:b.height}})()`);
  console.log('page1 rect', JSON.stringify(r));

  // TEXT
  await clickBtn('Add text');
  await click(r.x + 100, r.y + 330);
  await sleep(400);
  win.webContents.insertText('Approved by Paul');
  await sleep(200);
  await ev(`document.activeElement.blur()`);
  await sleep(200);
  // HIGHLIGHT first body line
  await clickBtn('Highlight an area');
  await drag(r.x + 40, r.y + 88, r.x + 520, r.y + 106);
  // BOX
  await clickBtn('Draw a box');
  await drag(r.x + 60, r.y + 400, r.x + 260, r.y + 470);
  // DRAW
  await clickBtn('Freehand drawing');
  await drag(r.x + 300, r.y + 400, r.x + 450, r.y + 480);
  // WHITEOUT a line
  await clickBtn('Cover content with white');
  await drag(r.x + 40, r.y + 195, r.x + 330, r.y + 215);
  await clickBtn('Select, move');
  let n = await ev(`__folio.active.annots.map(a=>a.type).join(',')`);
  console.log('annots:', n);
  await shot('03-annotated');

  // select the box and move it
  await click(r.x + 62, r.y + 435);
  await sleep(200);
  console.log('selected:', await ev(`(__folio.active.annots.find(a=>a.id===__folio.active.selId)||{}).type`));
  await drag(r.x + 62, r.y + 435, r.x + 62, r.y + 505);
  await shot('04-moved-box');

  // undo / redo
  const before = await ev(`__folio.active.annots.length`);
  await ev(`__folio.active.undo()`); await sleep(200);
  const afterUndo = await ev(`__folio.active.annots.length`);
  await ev(`__folio.active.redo()`); await sleep(200);
  const afterRedo = await ev(`__folio.active.annots.length`);
  console.log('undo/redo counts', before, afterUndo, afterRedo, 'dirty=', await ev(`__folio.active.dirty`));

  // SAVE
  const ok = await ev(`__folio.active.save()`);
  console.log('save ok', ok, 'dirty after =', await ev(`__folio.active.dirty`), 'annots left =', await ev(`__folio.active.annots.length`));
  await sleep(800);
  await shot('05-after-save');
  console.log('out.pdf bytes', fs.statSync('/tmp/claude-0/out.pdf').size);
  execSync('cd /tmp/claude-0 && rm -f outpg*.png && pdftoppm -r 70 -f 1 -l 1 -png out.pdf outpg');
  console.log('pdftotext has typed text:', /Approved by Paul/.test(execSync('pdftotext -f 1 -l 1 /tmp/claude-0/out.pdf -').toString()));
};
