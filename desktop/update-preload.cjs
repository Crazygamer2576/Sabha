const {contextBridge,ipcRenderer}=require('electron');
// No filesystem, URL, installer path or generic IPC surface is exposed to
// website code: one fixed, owner-triggered check only.
contextBridge.exposeInMainWorld('sabhaUpdates',Object.freeze({
  check:()=>ipcRenderer.invoke('sabha:check-updates'),
  installed:()=>ipcRenderer.invoke('sabha:installed-version'),
}));
