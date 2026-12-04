const assert = require('assert');
module.exports = async ({ ev }) => {
  // 6 large noisy pages (> 2 MB total) must not throw
  const r = await ev(`(async()=>{const imgs=[];for(let i=0;i<6;i++){const c=document.createElement('canvas');c.width=1654;c.height=2339;const x=c.getContext('2d');const d=x.createImageData(c.width,c.height);for(let k=0;k<d.data.length;k++)d.data[k]=Math.random()*255;x.putImageData(d,0,0);imgs.push(c.toDataURL('image/jpeg',0.92));}
   const total=imgs.reduce((a,b)=>a+b.length,0);try{const res=await window.folio.printImages(imgs,{silent:true});return JSON.stringify({total,res})}catch(e){return 'THROW '+e.message}})()`);
  console.log(r.slice(0, 200)); assert.ok(!/THROW/.test(r), 'must not throw'); assert.ok(JSON.parse(r).total > 2e6);
};
