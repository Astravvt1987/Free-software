const t = document.getElementById('t'), d = document.getElementById('d'), p = document.getElementById('p');
const fmt = (ms) => {
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
  const two = (n) => String(n).padStart(2, '0');
  return (h ? h + ':' : '') + two(m) + ':' + two(x);
};
reel.onBarState((st) => {
  if (st.phase === 'count') { t.textContent = 'Starting in ' + st.n + '…'; return; }
  t.textContent = fmt(st.elapsed) + (st.paused ? '  paused' : '');
  d.className = 'dot' + (st.paused ? ' p' : '');
  p.textContent = st.paused ? 'Resume' : 'Pause';
});
p.onclick = () => reel.barCmd('pause');
document.getElementById('s').onclick = () => reel.barCmd('stop');
