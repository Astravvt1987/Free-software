const fs = require('fs');
module.exports = async ({ ev, shot, sleep }) => {
  await sleep(5000);
  const n = await ev(`document.querySelectorAll('.src').length`);
  console.log('sources', n, await ev(`[...document.querySelectorAll('.src .nm')].map(x=>x.textContent).join(' | ')`));
  await ev(`document.getElementById('optMic').checked=false; document.getElementById('optCount').checked=false;`);
  await shot('r10-record');
  ev(`document.getElementById('startRec').click()`);
  await sleep(4500);
  console.log('toast:', await ev(`document.getElementById('toast').hidden ? '' : document.getElementById('toast').textContent`));
  console.log('recording?', await ev(`__reel.Rec.isRecording()`));
  await ev(`reel.barCmd('stop')`);
  await sleep(5000);
  const lib = await ev(`reel.library()`);
  console.log('library', JSON.stringify(lib.items.map(i => [i.name, i.size, !!i.thumb])));
  if (lib.items[0]) console.log('info', JSON.stringify(await ev(`reel.info(${JSON.stringify(lib.items[0].path)})`)));
  await shot('r11-after');
  await ev(`__reel.App.show('library')`); await sleep(800); await shot('r12-library');
};
