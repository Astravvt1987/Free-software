module.exports = async ({ ev, shot, sleep, waitFor }) => {
  await ev(`__folio.openPaths(['/tmp/claude-0/test.pdf'])`);
  await waitFor(`document.querySelector('.pcanvas') && document.querySelector('.pcanvas').width > 0`, 'first page render');
  await sleep(1200);
  await shot('02-pdf-open');
  const info = await ev(`(() => { const t = __folio.active; return { pages: t.numPages, scale: t.scale.toFixed(2), thumbs: t.thumbEls.length, textSpans: document.querySelectorAll('.textLayer span').length }; })()`);
  console.log('PDF info', JSON.stringify(info));
};
