const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('bar', {
  onItems: cb => ipcRenderer.on('bar:items', (_, l) => cb(l)),
  ready: () => ipcRenderer.send('bar:ready'),
  size: w => ipcRenderer.send('bar:size', w),
  drag: p => ipcRenderer.send('bar:drag', p),
  menu: () => ipcRenderer.send('bar:menu'),
});
