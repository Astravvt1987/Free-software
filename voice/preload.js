const { contextBridge, ipcRenderer } = require('electron');
const on = (ch, fn) => { const h = (_e, ...a) => fn(...a); ipcRenderer.on(ch, h); return () => ipcRenderer.removeListener(ch, h); };
contextBridge.exposeInMainWorld('voice', {
  getSettings: () => ipcRenderer.invoke('settings:get'),
  setSettings: (p) => ipcRenderer.invoke('settings:set', p),
  setKey: (k) => ipcRenderer.invoke('key:set', k),
  ask: (t) => ipcRenderer.invoke('brain:ask', t),
  cancel: () => ipcRenderer.send('brain:cancel'),
  reset: () => ipcRenderer.send('brain:reset'),
  answerConfirm: (id, yes) => ipcRenderer.send('confirm:answer', id, yes),
  resetModel: () => ipcRenderer.invoke('model:reset'),
  downloadModel: () => ipcRenderer.invoke('model:download'),
  addFolder: () => ipcRenderer.invoke('folders:add'),
  removeFolder: (f) => ipcRenderer.invoke('folders:remove', f),
  getData: () => ipcRenderer.invoke('data:get'),
  openDataFolder: () => ipcRenderer.invoke('data:openFolder'),
  version: () => ipcRenderer.invoke('app:version'),
  hide: () => ipcRenderer.send('win:hide'),
  onSay: (f) => on('say', f),
  onConfirm: (f) => on('confirm:ask', f),
  onConfirmExpire: (f) => on('confirm:expire', f),
  onModelProgress: (f) => on('model:progress', f),
  onHotkey: (f) => on('hotkey', f)
});
