const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('folio', {
  openDialog: (kinds) => ipcRenderer.invoke('file:open-dialog', { kinds }),
  readPath: (p) => ipcRenderer.invoke('file:read-path', p),
  pickImage: () => ipcRenderer.invoke('file:pick-image'),
  saveAs: (opts) => ipcRenderer.invoke('file:save-as', opts),
  saveToPath: (opts) => ipcRenderer.invoke('file:save-to-path', opts),
  askSavePath: (opts) => ipcRenderer.invoke('file:ask-save-path', opts),
  showInFolder: (p) => ipcRenderer.invoke('shell:show', p),
  exportDocx: (opts) => ipcRenderer.invoke('doc:export-docx', opts),
  exportPdf: (opts) => ipcRenderer.invoke('doc:export-pdf', opts),
  printDoc: (opts) => ipcRenderer.invoke('doc:print', opts),
  printImages: (images, options) => ipcRenderer.invoke('pdf:print-images', { images, options }),
  printers: () => ipcRenderer.invoke('print:printers'),
  exportXlsx: (opts) => ipcRenderer.invoke('sheet:export-xlsx', opts),
  exportPptx: (opts) => ipcRenderer.invoke('slides:export-pptx', opts),
  htmlToPdf: (opts) => ipcRenderer.invoke('office:html-pdf', opts),
  printHtml: (opts) => ipcRenderer.invoke('office:html-print', opts),
  version: () => ipcRenderer.invoke('app:version'),
  ready: () => ipcRenderer.invoke('app:ready'),
  onDiscard: (cb) => ipcRenderer.on('app:discard', () => cb()),
  pathForFile: (file) => { try { return webUtils.getPathForFile(file); } catch { return ''; } },
  onOpenPaths: (cb) => ipcRenderer.on('app:open-paths', (_e, paths) => cb(paths)),
  onBeforeClose: (cb) => ipcRenderer.on('app:before-close', () => cb()),
  closeResponse: (dirtyNames) => ipcRenderer.send('app:close-response', { dirtyNames })
});
