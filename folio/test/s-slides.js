module.exports = async ({ win, ev, shot, click, drag, sleep }) => {
  const key = (k, ch) => { win.webContents.sendInputEvent({ type: 'keyDown', keyCode: k }); if (ch) win.webContents.sendInputEvent({ type: 'char', keyCode: ch }); win.webContents.sendInputEvent({ type: 'keyUp', keyCode: k }); };
  await ev(`__folio.newDeck()`); await sleep(600);
  const geo = await ev(`(() => { const t = __folio.active; const r = t.stageHolder.getBoundingClientRect(); return { x: r.left, y: r.top, s: t.scale }; })()`);
  const pt = (x, y) => [geo.x + x * geo.s, geo.y + y * geo.s];
  // double-click the title placeholder and type with real input
  const dbl = async (x, y) => { const [px, py] = pt(x, y); win.webContents.sendInputEvent({ type: 'mouseMove', x: px, y: py }); for (const n of [1, 2]) { win.webContents.sendInputEvent({ type: 'mouseDown', x: px, y: py, button: 'left', clickCount: n }); win.webContents.sendInputEvent({ type: 'mouseUp', x: px, y: py, button: 'left', clickCount: n }); } await sleep(150); };
  await dbl(480, 230);
  win.webContents.insertText('Quarterly Review'); await sleep(100);
  await click(...pt(30, 500)); await sleep(100); // click outside to commit
  await dbl(480, 340); win.webContents.insertText('Prepared with Folio'); await sleep(100);
  await click(...pt(30, 500)); await sleep(150);
  console.log('title:', await ev(`JSON.stringify(__folio.active.slide.objs.map(o => o.text))`));
  // slide 2: content layout
  await ev(`__folio.active.addSlide('content')`); await sleep(200);
  await dbl(480, 80); win.webContents.insertText('Highlights'); await click(...pt(30, 520)); await sleep(100);
  await dbl(480, 300); win.webContents.insertText('Revenue up 12%\nNew clinic opened\nTeam grew to 40'); await click(...pt(30, 520)); await sleep(100);
  // shapes: add a rectangle, drag it, resize with a handle
  await ev(`__folio.active.addShape('ellipse')`); await sleep(150);
  const before = await ev(`(() => { const o = __folio.active.selObj; return { x: o.x, y: o.y, w: o.w, h: o.h }; })()`);
  const g2 = await ev(`(() => { const t = __folio.active; const r = t.stageHolder.getBoundingClientRect(); return { x: r.left, y: r.top, s: t.scale }; })()`);
  const p2 = (x, y) => [g2.x + x * g2.s, g2.y + y * g2.s];
  await drag(...p2(before.x + before.w / 2, before.y + before.h / 2), ...p2(before.x + before.w / 2 + 250, before.y + before.h / 2 + 120));
  const moved = await ev(`(() => { const o = __folio.active.selObj; return { x: o.x, y: o.y }; })()`);
  console.log('moved by', moved.x - before.x, moved.y - before.y);
  const hs = await ev(`(() => { const h = document.querySelector('.handle.h-se').getBoundingClientRect(); return [h.left + 6, h.top + 6]; })()`);
  await drag(hs[0], hs[1], hs[0] + 60, hs[1] + 30);
  console.log('resized:', await ev(`(() => { const o = __folio.active.selObj; return o.w + 'x' + o.h; })()`));
  await ev(`__folio.active.addShape('arrow')`); await sleep(100);
  // picture
  await ev(`(async () => { const c = document.createElement('canvas'); c.width = 200; c.height = 120; const x = c.getContext('2d'); const g = x.createLinearGradient(0,0,200,120); g.addColorStop(0,'#e8a317'); g.addColorStop(1,'#0f626e'); x.fillStyle = g; x.fillRect(0,0,200,120); x.fillStyle = '#fff'; x.font = '28px sans-serif'; x.fillText('Photo', 60, 70); await __folio.active.insertImage(c.toDataURL('image/png')); })()`); await sleep(200);
  await ev(`(() => { const t = __folio.active; const o = t.selObj; o.x = 60; o.y = 330; o.w = 240; o.h = 144; t.renderStage(); })()`);
  await ev(`(() => { const t = __folio.active; t.slide.notes = 'Mention the Q3 numbers first.'; })()`);
  await ev(`__folio.active.select(null)`); await sleep(150);
  await shot('40-slide2');
  // theme + slide 3
  await ev(`__folio.active.applyTheme('dark')`); await sleep(200);
  await ev(`__folio.active.goTo(0)`); await sleep(150);
  await shot('41-slide1-dark');
  await ev(`__folio.active.addSlide('two'); __folio.active.addSlide('blank'); __folio.active.goTo(1)`); await sleep(200);
  await shot('42-list');
  // undo/redo round trip
  const n0 = await ev(`__folio.active.deck.slides.length`);
  await ev(`__folio.active.undo()`); await sleep(100);
  console.log('slides', n0, '-> after undo', await ev(`__folio.active.deck.slides.length`));
  await ev(`__folio.active.redo()`); await sleep(100);
  // exports
  for (const fmt of ['pptx', 'pdf']) {
    const r = await ev(`(async()=>{ try { const t=__folio.active; const b=await t.serialize('${fmt}'); await window.folio.saveToPath({bytes:b, filePath:'/tmp/claude-0/deck.${fmt}'}); return b.length; } catch(e){ return 'ERR '+e.message; } })()`);
    console.log('export', fmt, r);
  }
  // re-open the file we wrote
  await ev(`__folio.openPaths(['/tmp/claude-0/deck.pptx'])`); await sleep(1200);
  console.log('reimport:', await ev(`(() => { const t = __folio.active; return t.title + ' slides=' + t.deck.slides.length + ' s1=' + JSON.stringify(t.deck.slides[0].objs.map(o => [o.type, o.text, o.size, o.color])) + ' s2objs=' + t.deck.slides[1].objs.map(o => o.type).join(',') + ' notes=' + t.deck.slides[1].notes + ' bg=' + t.deck.slides[0].bg; })()`));
  await ev(`__folio.active.goTo(1)`); await sleep(200);
  await shot('43-reimported-slide2');
  // present mode
  await ev(`__folio.active.present(0)`); await sleep(500);
  await shot('44-present');
  win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Right' }); win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Right' }); await sleep(200);
  console.log('present info:', await ev(`document.querySelector('.present-info').textContent`));
  win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' }); win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' }); await sleep(200);
  console.log('present closed:', await ev(`!document.querySelector('.present')`));
};
