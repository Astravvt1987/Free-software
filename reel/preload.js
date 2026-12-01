const { contextBridge, ipcRenderer, webUtils } = require('electron');

const inv = (c) => (...a) => ipcRenderer.invoke(c, ...a);
contextBridge.exposeInMainWorld('reel', {
  sources: inv('sources:list'),
  selectSource: inv('sources:select'),
  recStart: inv('rec:start'),
  recChunk: inv('rec:chunk'),
  recStop: inv('rec:stop'),
  recDiscard: inv('rec:discard'),
  barOpen: inv('bar:open'),
  barClose: inv('bar:close'),
  barUpdate: (s) => ipcRenderer.send('bar:update', s),
  barCmd: (c) => ipcRenderer.send('bar:cmd', c),
  onBarState: (cb) => ipcRenderer.on('bar:state', (_e, s) => cb(s)),
  onBarCmd: (cb) => ipcRenderer.on('bar:cmd', (_e, c) => cb(c)),
  minimize: inv('win:minimize'),
  restore: inv('win:restore'),
  library: inv('lib:list'),
  trash: inv('lib:trash'),
  showInFolder: inv('shell:show'),
  openFolder: inv('shell:open-dir'),
  pick: inv('media:pick'),
  info: inv('media:info'),
  saveProject: inv('project:save'),
  openProject: inv('project:open'),
  exportRun: inv('export:run'),
  exportCancel: inv('export:cancel'),
  exportTest: inv('export:test'),
  onProgress: (cb) => ipcRenderer.on('export:progress', (_e, v) => cb(v)),
  pathForFile: (f) => { try { return webUtils.getPathForFile(f); } catch { return ''; } },
  version: inv('app:version')
});
