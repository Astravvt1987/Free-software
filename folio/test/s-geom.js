module.exports = async ({ ev, sleep, waitFor }) => {
  await ev(`__folio.openPaths(['/tmp/claude-0/test.pdf'])`);
  await waitFor(`document.querySelector('.pcanvas') && document.querySelector('.pcanvas').width > 0`, 'render');
  await sleep(1500);
  const r = await ev(`(() => { const t = document.querySelector('.thumb'); const cs = getComputedStyle(t); const p = t.parentElement; return { cls: t.className, style: t.getAttribute('style'), display: cs.display, height: cs.height, flex: cs.flex, minH: cs.minHeight, parentH: getComputedStyle(p).height, parentDisplay: getComputedStyle(p).display, parentScrollH: p.scrollHeight, children: [...t.children].map(c => c.tagName + ':' + Math.round(c.getBoundingClientRect().height)), thumbsCount: p.children.length } })()`);
  console.log(JSON.stringify(r, null, 1));
};
