'use strict';
const App = (() => {
  function show(v) {
    $$('.view').forEach((x) => x.classList.toggle('on', x.id === 'view-' + v));
    $$('.tab').forEach((x) => x.classList.toggle('on', x.dataset.view === v));
    if (v === 'library') refreshLibrary();
    if (v === 'record') Rec.loadSources();
  }

  async function refreshLibrary() {
    const { items } = await reel.library();
    const grid = $('#libGrid');
    $('#libEmpty').hidden = items.length > 0;
    grid.innerHTML = '';
    items.forEach((it) => {
      const d = document.createElement('div');
      d.className = 'card-v';
      d.innerHTML = `<div class="th" style="${it.thumb ? `background-image:url('${furl(it.thumb)}')` : ''}"></div>
        <div class="meta"><div class="nm" title="${esc(it.name)}">${esc(it.name)}</div><div class="sub">${fmtSize(it.size)} · ${new Date(it.mtime).toLocaleDateString()}</div>
        <div class="acts"><button class="btn sm primary" data-a="edit">Edit</button><button class="btn sm" data-a="show">Show</button><button class="btn sm warn" data-a="del">Delete</button></div></div>`;
      $('.th', d).onclick = () => edit(it.path);
      $('[data-a=edit]', d).onclick = () => edit(it.path);
      $('[data-a=show]', d).onclick = () => reel.showInFolder(it.path);
      $('[data-a=del]', d).onclick = () => {
        const close = modal(`<h3>Delete this recording?</h3><p>${esc(it.name)} will be moved to the Recycle Bin.</p><div class="btnrow"><button class="btn" id="n">Keep it</button><button class="btn primary" id="y">Delete</button></div>`, (c) => {
          $('#n', c).onclick = () => close();
          $('#y', c).onclick = async () => { close(); await reel.trash(it.path); refreshLibrary(); };
        });
      };
      grid.appendChild(d);
    });
  }

  async function edit(path) {
    show('edit');
    await Editor.addInfos([await reel.info(path)]);
  }

  function init() {
    $$('.tab').forEach((b) => b.onclick = () => show(b.dataset.view));
    reel.version().then((v) => { $('#ver').textContent = 'Version ' + v; });
    $('#libImport').onclick = async () => { show('edit'); const paths = await reel.pick('video'); if (paths.length) Editor.addInfos(await Promise.all(paths.map((p) => reel.info(p)))); };
    $('#libProject').onclick = () => Editor.openProject();
    $('#libFolder').onclick = () => reel.openFolder();
    Rec.init();
    Editor.init();

    // drag a video in from Explorer
    let depth = 0;
    addEventListener('dragenter', (e) => { e.preventDefault(); depth++; $('#dropnote').hidden = false; });
    addEventListener('dragleave', () => { if (--depth <= 0) { depth = 0; $('#dropnote').hidden = true; } });
    addEventListener('dragover', (e) => e.preventDefault());
    addEventListener('drop', async (e) => {
      e.preventDefault(); depth = 0; $('#dropnote').hidden = true;
      const paths = Array.from(e.dataTransfer.files).map((f) => reel.pathForFile(f)).filter(Boolean);
      if (!paths.length) return;
      const reelFile = paths.find((p) => /\.reel$/i.test(p));
      if (reelFile) return Editor.openProject(reelFile);
      show('edit');
      Editor.addInfos(await Promise.all(paths.map((p) => reel.info(p))));
    });
  }
  return { show, refreshLibrary, init };
})();
App.init();
window.__reel = { App, Editor, Rec };
