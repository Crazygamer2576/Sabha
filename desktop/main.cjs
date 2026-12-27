const { app, BrowserWindow, net, protocol, dialog, shell, ipcMain } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');
const { selectEntry, allowedNavigation } = require('./navigation.cjs');
const settings = require('./site.json');
const { resolveSiteRoot } = require('./site-update.cjs');
const { checkWindowsUpdates } = require('./manual-update.cjs');
const { restrictionStatus } = require('./restriction-gate.cjs');

// Fail safe even if someone flips a config flag: the informational score has
// no authority to impose OS policy. Do not call registry, shell, AppLocker or
// a scheduled task on the owner's Windows login.
const restriction = restrictionStatus({requested:settings.osRestrictionEnabled===true});
if(settings.osRestrictionEnabled===true)
  console.warn('Windows restriction request ignored:',restriction.reasons.join(' '));

// file:// cannot load Vite's ES-module scripts in Chromium. Serve the bundled
// assets from a single privileged, confined app origin instead.
protocol.registerSchemesAsPrivileged([
  { scheme: 'sabha', privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);

// Preserve the original portable shell's per-user data location when a
// future tested installer replaces it. Never redirect localStorage to HTTPS.
if(process.platform==='win32'){
  const dataPath=path.join(app.getPath('appData'),'sabha');
  // Electron setPath throws if the directory does not exist on first install.
  // Creating this SAME per-user directory is safe; never delete its contents.
  fs.mkdirSync(dataPath,{recursive:true});
  app.setPath('userData',dataPath);
  app.setAppUserModelId('app.sabha.personal');
}
const packagedRoot = path.resolve(__dirname, '..', 'dist');
let root = packagedRoot;
// The current old live site lacks a signed-off release manifest, so startup
// uses the packaged build. After ONE final deployment, fetch a complete
// SHA-256-verified cache and serve it under the same sabha://bundle origin.
// This avoids losing original-app localStorage merely to update website UI.
const entry = selectEntry(settings);

function createWindow() {
  const win = new BrowserWindow({
    width: 1180, height: 850, minWidth: 380, minHeight: 580,
    backgroundColor: '#1b1112', title: 'Sabha',
    webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true,
      preload:path.join(__dirname,'update-preload.cjs') },
  });
  win.setMenuBarVisibility(false);
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  const confineNavigation = (event, info) => {
    // Electron versions may pass either a URL string or NavigationInfo.
    const next = typeof info === 'string' ? info : info?.url;
    if (!allowedNavigation(next, entry)) event.preventDefault();
  };
  win.webContents.on('will-navigate', confineNavigation);
  win.webContents.on('will-redirect', confineNavigation);
  win.loadURL(entry);
  return win;
}

app.whenReady().then(async () => {
  try {root = await resolveSiteRoot(settings, app.getPath('userData'), packagedRoot);}
  catch {root = packagedRoot;} // Never prevent opening the installed offline build.
  protocol.handle('sabha', (request) => {
    try {
      const url = new URL(request.url);
      if (url.host !== 'bundle') return new Response('Not found', { status: 404 });
      const relative = decodeURIComponent(url.pathname).replace(/^\/+/, '') || 'index.html';
      const filename = path.resolve(root, relative);
      if (!filename.startsWith(root + path.sep)) return new Response('Forbidden', { status: 403 });
      return net.fetch(pathToFileURL(filename).href);
    } catch { return new Response('Bad request', { status: 400 }); }
  });
  const mainWindow=createWindow();
  // Only the visible, top-level Sabha window may request this fixed check.
  // No arguments or arbitrary URLs/paths are accepted from website code.
  const trustedUpdateRequest=(event)=>!mainWindow.isDestroyed()&&
    event.sender===mainWindow.webContents&&
    event.senderFrame===mainWindow.webContents.mainFrame&&
    allowedNavigation(event.senderFrame.url,entry);
  ipcMain.handle('sabha:installed-version',async(event)=>{
    if(!trustedUpdateRequest(event))throw new Error('Untrusted version request');
    // This is the installed executable's own version, not a claim from the
    // download website. Native installer checking remains disabled by default.
    return {platform:'windows',versionCode:settings.nativeVersionCode,
      versionName:app.getVersion(),nativeUpdatesEnabled:settings.nativeUpdatesEnabled===true};
  });
  ipcMain.handle('sabha:check-updates',async(event)=>{
    if(!trustedUpdateRequest(event))throw new Error('Untrusted update request');
    return checkWindowsUpdates({settings,userData:app.getPath('userData'),activeRoot:root,
      win:mainWindow,app,dialog,shell});
  });
  // No unsolicited native installer prompt. Even after a separately verified
  // in-place release enables this channel, its two confirmations start only
  // when the owner presses the visible in-app Check for updates button.
  app.on('activate', () => { if (!BrowserWindow.getAllWindows().length) createWindow(); });
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
