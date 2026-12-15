const assert = require('assert');
module.exports = async ({ ev, shot, sleep, waitFor }) => {
  const f = process.env.FMT_DOC || '/home/claude/signin/Staff-Signing-In-and-Out-Sheet.docx';
  await ev(`__folio.openPaths([${JSON.stringify(f)}])`);
  await waitFor(`__folio.active && /Staff/.test(__folio.active.name)`, 'open'); await sleep(800);
  const r = await ev(`(()=>{const t=__folio.active.editor;const tb=t.querySelector('table');const tr=tb&&tb.querySelectorAll('tr');return {tw:tb&&tb.getBoundingClientRect().width,ew:t.getBoundingClientRect().width,rows:tr&&tr.length,r1:tr&&tr[3]&&tr[3].getBoundingClientRect().height,title:(t.querySelector('p,h1')||{}).outerHTML, tbl:tb&&tb.outerHTML.slice(0,400)}})()`);
  console.log(JSON.stringify(r, null, 1)); await shot('fmt');
  if (process.env.FMT_ASSERT) { assert.ok(r.tw > r.ew * 0.85, 'table full width'); assert.ok(r.r1 > 28, 'row height ' + r.r1); }
};
