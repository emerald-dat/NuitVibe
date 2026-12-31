const { contextBridge, ipcRenderer } = require('electron');
const on = ch => cb => ipcRenderer.on(ch, (_, p) => cb(p));
contextBridge.exposeInMainWorld('api', {
  getConfig: () => ipcRenderer.invoke('cfg:get'),
  getStatus: () => ipcRenderer.invoke('status:get'),
  setConfig: p => ipcRenderer.invoke('cfg:set', p),
  pickMedia: () => ipcRenderer.invoke('media:pick'),
  listMedia: () => ipcRenderer.invoke('media:list'),
  selectMedia: name => ipcRenderer.invoke('media:select', name),
  renameMedia: (name, title) => ipcRenderer.invoke('media:rename', name, title),
  revealMedia: name => ipcRenderer.invoke('media:reveal', name),
  confirmDeleteMedia: name => ipcRenderer.invoke('media:confirmDelete', name),
  deleteMedia: name => ipcRenderer.invoke('media:delete', name),
  pickCursor: () => ipcRenderer.invoke('cursor:pick'),
  pickTheme: () => ipcRenderer.invoke('theme:pick'),
  report: m => ipcRenderer.send('wp:report', m),
  openLog: () => ipcRenderer.send('diag:openLog'),
  windowControl: action => ipcRenderer.send('window:control', action),
  windowState: () => ipcRenderer.invoke('window:state'),
  listBattery: () => ipcRenderer.invoke('battery:list'), scanBattery: () => ipcRenderer.invoke('battery:scan'), onBattery: on('battery'),
  onConfig: on('cfg'), onStatus: on('status'), onToast: on('toast'), onPause: on('wp:pause'), onWindowState: on('win:max'),
});
