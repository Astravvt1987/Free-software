const fs = require('fs');
module.exports = async ({ win, ev, shot, click, drag, sleep }) => {
  const key = (k, ch) => { win.webContents.sendInputEvent({ type: 'keyDown', keyCode: k }); if (ch) win.webContents.sendInputEvent({ type: 'char', keyCode: ch }); win.webContents.sendInputEvent({ type: 'keyUp', keyCode: k }); };
  const typeText = async (s) => { for (const ch of s) { key(ch === ' ' ? 'Space' : ch, ch); await sleep(12); } };
  const enter = async () => { key('Return', '\r'); await sleep(60); };
  const tab = async () => { key('Tab', '\t'); await sleep(60); };
  await ev(`__folio.newSheet()`); await sleep(500);
  const rect = await ev(`(() => { const r = __folio.active.grid.getBoundingClientRect(); return { x: r.left, y: r.top }; })()`);
  const cell = (c, r) => [rect.x + 52 + 100 * c + 40, rect.y + 26 + 24 * r + 12];
  // type real data with the keyboard
  await click(...cell(0, 0));
  await typeText('Item'); await tab(); await typeText('Qty'); await tab(); await typeText('Price'); await tab(); await typeText('Total'); await enter();
  await click(...cell(0, 1));
  const rows = [['Pens', '12', '1.5'], ['Paper', '5', '4.25'], ['Ink', '3', '19.99']];
  for (let i = 0; i < rows.length; i++) {
    await click(...cell(0, 1 + i));
    for (const v of rows[i]) { await typeText(v); await tab(); }
    await typeText(`=B${2 + i}*C${2 + i}`); await enter();
  }
  await click(...cell(0, 4)); await typeText('Total'); await click(...cell(3, 4)); await typeText('=SUM(D2:D4)'); await enter();
  await click(...cell(3, 5)); await typeText('=IF(D5>100,"big","ok")&" order"'); await enter();
  const v = await ev(`(() => { const t = __folio.active; const g = (c, r) => String(t.calc.get(t.sheet, c, r)); return [g(3,1), g(3,2), g(3,3), g(3,4), g(3,5)]; })()`);
  console.log('computed', JSON.stringify(v));
  if (v[0] !== '18' || Math.abs(parseFloat(v[3]) - 99.22) > 1e-6) throw new Error('wrong totals ' + v);
  // formatting via UI-driving API
  await ev(`(() => { const t = __folio.active; t.sel = { c: 0, r: 0, c2: 3, r2: 0 }; t.styleSel({ b: 1, bg: '#dff0f2' }); t.sel = { c: 2, r: 1, c2: 3, r2: 4 }; t.styleSel({ fmt: 'currency', dp: 2 }); t.sel = { c: 0, r: 4, c2: 3, r2: 4 }; t.styleSel({ b: 1 }); t.setSel(0, 0); })()`);
  await sleep(200);
  // drag select to see selection stats, then screenshot
  await drag(...cell(1, 1), ...cell(3, 3)); await sleep(150);
  await shot('30-sheet-typed');
  console.log('stats:', await ev(`__folio.active.statEl.textContent`));
  // second sheet with cross-sheet formula
  await ev(`(() => { const t = __folio.active; t.addSheet(); t.setCellText(0, 0, '=Sheet1!D5*2'); })()`); await sleep(150);
  console.log('cross-sheet:', await ev(`String(__folio.active.calc.get(__folio.active.sheet, 0, 0))`));
  await ev(`__folio.active.switchSheet(0)`);
  // insert a row above row 3 and check the formulas moved correctly
  await ev(`(() => { const t = __folio.active; t.insertDelete('row', 2, 1); })()`); await sleep(100);
  console.log('after insert, D6 =', await ev(`__folio.active.sheet.cells['D6'] && __folio.active.sheet.cells['D6'].v`), ' total =', await ev(`String(__folio.active.calc.get(__folio.active.sheet, 3, 5))`), ' cross =', await ev(`(()=>{const t=__folio.active; return t.book.sheets[1].cells['A1'].v})()`));
  await ev(`__folio.active.undo()`); await sleep(100);
  // sort by qty descending
  await ev(`(() => { const t = __folio.active; t.setSel(1, 1); t.sortBy(false); })()`); await sleep(100);
  console.log('sorted first col:', await ev(`[1,2,3].map(r => __folio.active.calc.get(__folio.active.sheet, 0, r)).join(',')`));
  await shot('31-sheet-sorted');
  // exports
  for (const fmt of ['xlsx', 'csv', 'pdf', 'html']) {
    const r = await ev(`(async()=>{ try { const t=__folio.active; const b=await t.serialize('${fmt}'); await window.folio.saveToPath({bytes:b, filePath:'/tmp/claude-0/sheet.${fmt}'}); return b.length; } catch(e){ return 'ERR '+e.message; } })()`);
    console.log('export', fmt, r);
  }
  // re-open the xlsx we wrote
  const f = await ev(`window.folio.readPath('/tmp/claude-0/sheet.xlsx').then(f => ({ kind: f.kind, sheets: f.book.sheets.map(s => s.name), a: f.book.sheets[0].cells['D6'], hdr: f.book.sheets[0].cells['A1'], err: f.error }))`);
  console.log('reimport', JSON.stringify(f));
  await ev(`__folio.openPaths(['/tmp/claude-0/sheet.csv'])`); await sleep(500);
  console.log('csv tab:', await ev(`__folio.active.title + ' ' + __folio.active.rawText(0, 0) + ' ' + __folio.active.rawText(1, 2)`));
};
