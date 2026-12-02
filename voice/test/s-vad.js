const assert = require('assert');
module.exports = async ({ ev, sleep }) => {
  // 1. synthetic audio through the detector: 1s quiet, 1.2s tone, 1.2s quiet => one utterance of roughly 1.2-2s
  const r = await ev(`(()=>{const out=[];Mic.onUtterance(a=>out.push(a.length/16000));
    const n=16000, s=new Float32Array(n*4);
    for(let i=0;i<n*4;i++){const t=i/16000; const quiet=(t<1||t>2.2); s[i]=quiet?(Math.random()-.5)*0.004:Math.sin(2*Math.PI*220*t)*0.2*(0.6+0.4*Math.sin(2*Math.PI*3*t));}
    Mic.feed(s); return out})()`);
  console.log('utterances (s):', r); assert.strictEqual(r.length, 1); assert.ok(r[0] > 1.1 && r[0] < 2.4, 'length ' + r[0]);
  // 2. pure quiet noise => nothing
  const q = await ev(`(()=>{const out=[];Mic.onUtterance(a=>out.push(a.length));const s=new Float32Array(16000*3);for(let i=0;i<s.length;i++)s[i]=(Math.random()-.5)*0.006;Mic.feed(s);return out})()`); assert.strictEqual(q.length, 0);
  // 3. gate drops audio
  const g = await ev(`(()=>{const out=[];Mic.onUtterance(a=>out.push(a.length));Mic.gate(true);const s=new Float32Array(16000*2);for(let i=0;i<s.length;i++)s[i]=Math.sin(i/20)*0.3;Mic.feed(s);Mic.gate(false);return out})()`); assert.strictEqual(g.length, 0);
  // 4. real capture path with the fake device: worklet loads under worx:// and frames flow
  const live = await ev(`(async()=>{try{await Mic.start('');let lv=0;Mic.onLevel(l=>{lv=Math.max(lv,l)});await new Promise(r=>setTimeout(r,1500));return 'running='+Mic.isRunning()+' maxLevel='+lv.toFixed(3)}catch(e){return 'FAIL '+e.message}})()`);
  console.log(live); assert.ok(/running=true/.test(live));
};
