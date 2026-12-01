const fs = require('fs');
const D = '/tmp/claude-0/reel';
module.exports = async ({ ev, shot, sleep, waitFor }) => {
  await shot('r01-record');
  await ev(`__reel.App.show('edit')`);
  const infos = [];
  for (const f of ['a.mp4', 'b.mp4']) infos.push(await ev(`reel.info('${D}/${f}')`));
  console.log('info', JSON.stringify(infos.map((i) => [i.name, i.duration, i.width, i.height, i.hasAudio])));
  await ev(`__reel.Editor.addInfos(${JSON.stringify(infos)})`);
  await sleep(1200);
  const m = await ev(`reel.info('${D}/m.mp3')`);
  await ev(`__reel.Editor.addInfos(${JSON.stringify([m])})`);
  await sleep(300);
  // split clip 1 at 2s, then add text
  await ev(`__reel.Editor.seek(2)`); await sleep(600);
  await ev(`__reel.Editor.split()`); await sleep(300);
  await ev(`document.getElementById('eAddText').click()`); await sleep(300);
  await ev(`(()=>{const t=document.getElementById('oText'); t.value='Hello Reel'; t.dispatchEvent(new Event('input'));})()`);
  await ev(`__reel.Editor.seek(1)`); await sleep(600);
  await shot('r02-editor');
  const st = await ev(`JSON.stringify({clips:__reel.Editor.S.clips.map(c=>[c.name,+c.in.toFixed(2),+c.out.toFixed(2)]), ov:__reel.Editor.S.overlays.length, music:!!__reel.Editor.S.music, total:__reel.Editor.total()})`);
  console.log('state', st);
  // playback test
  await ev(`__reel.Editor.seek(0); __reel.Editor.play()`); await sleep(1800);
  const t1 = await ev(`__reel.Editor.S.t`); console.log('t after play', t1);
  await ev(`__reel.Editor.pause()`);
  if (!(t1 > 0.8)) throw new Error('playback did not advance');
  // export test (bypass dialog)
  for (const fmt of ['mp4', 'webm', 'gif', 'mp3']) {
    const r = await ev(`(async()=>{const E=__reel.Editor; const W=640,H=360; const ov=await E.renderOverlays(W,H); const o={width:W,height:H,fps:30,format:'${fmt}',quality:'medium',background:'#000000',music:{path:E.S.music.path,vol:.6},overlays:ov,out:'${D}/out.${fmt}',clips:E.S.clips.map(c=>({path:c.path,in:c.in,out:c.out,speed:c.speed,vol:c.vol,mute:c.mute,fadeIn:c.fadeIn,fadeOut:c.fadeOut,hasAudio:c.hasAudio}))}; o.clips[1].speed=2; o.clips[1].fadeIn=0.5; return await reel.exportTest(o);})()`);
    console.log('export', fmt, r.ok, r.ok ? fs.statSync(`${D}/out.${fmt}`).size : r.err);
  }
};
