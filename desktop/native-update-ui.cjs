const fs=require('node:fs/promises');
const path=require('node:path');
const { fetchManifest,verifyNativeRelease,stageNativeRelease }=require('./native-release.cjs');

/** Windows only: ask before downloading and again before launching a VERIFIED
 * installer. Do not run this for a portable app until an installer/update
 * channel is independently tested. A missing feed is a normal no-op. */
async function offerNativeWindowsUpdate({win,app,dialog,shell,currentVersionCode,fetcher=fetch,
  runtimePlatform=process.platform,publicKey:providedKey}){
  if(runtimePlatform!=='win32'||!Number.isSafeInteger(currentVersionCode)||currentVersionCode<1)return 'disabled';
  const publicKey=providedKey??await fs.readFile(path.join(__dirname,'native-update-public.pem'));
  const feed=await fetchManifest('windows',fetcher);
  const release=verifyNativeRelease(feed,{platform:'windows',currentVersionCode,publicKey});
  if(!release)return 'current';
  if(win.isDestroyed())return 'offered';
  const choice=await dialog.showMessageBox(win,{type:'info',title:'Sabha app update',
    message:`Sabha ${release.versionName} is available for Windows.`,
    detail:'This is a NATIVE app update, separate from automatic website updates. Download a signed and SHA-256-verified installer to this device? No app data will be cleared by this download.',
    buttons:['Later','Download verified installer'],defaultId:0,cancelId:0,noLink:true});
  if(choice.response!==1||win.isDestroyed())return 'offered';
  const staged=await stageNativeRelease(feed,{platform:'windows',currentVersionCode,
    publicKey,dir:path.join(app.getPath('userData'),'native-installers'),fetcher});
  if(!staged||win.isDestroyed())return 'offered';
  const install=await dialog.showMessageBox(win,{type:'info',title:'Verified Sabha installer ready',
    message:`Sabha ${release.versionName} was downloaded and verified.`,
    detail:'Opening the installer requires another Windows confirmation. Your installed application data will not be cleared by this updater, but keep an independent backup before replacing old installations.',
    buttons:['Later','Open Windows installer'],defaultId:0,cancelId:0,noLink:true});
  if(install.response!==1||win.isDestroyed())return 'offered';
  const error=await shell.openPath(staged.file);
  if(error)throw new Error(`Windows refused to open the verified installer: ${error}`);
  return 'offered';
}
module.exports={offerNativeWindowsUpdate};
