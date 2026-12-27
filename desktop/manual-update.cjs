const path=require('node:path');
const {downloadSite}=require('./site-update.cjs');
const {offerNativeWindowsUpdate}=require('./native-update-ui.cjs');

/** Stage only. The active sabha://bundle root is not changed until restart.
 * A missing release manifest is UNAVAILABLE, never falsely "up to date". */
async function checkWebsiteUpdate({settings,userData,activeRoot,fetcher=fetch}){
  if(settings.mode!=='verified-update')return {website:'unavailable',nativeApp:'disabled'};
  try{
    const next=await downloadSite(path.join(userData,'sabha-verified-site'),fetcher);
    return {website:next===activeRoot?'current':'ready',nativeApp:'disabled'};
  }catch{return {website:'unavailable',nativeApp:'disabled'};}
}
/** Explicit Settings/locked-screen action only. Keep the native feed OFF
 * until an in-place Windows installer and data-retention test pass. Failure
 * of either independent channel must not undo a verified website download. */
async function checkWindowsUpdates({settings,userData,activeRoot,win,app,dialog,shell,
  fetcher=fetch,runtimePlatform=process.platform,offerNative=offerNativeWindowsUpdate}){
 const website=await checkWebsiteUpdate({settings,userData,activeRoot,fetcher});
 if(runtimePlatform!=='win32'||settings.nativeUpdatesEnabled!==true)return website;
 try{
  const nativeApp=await offerNative({win,app,dialog,shell,
    currentVersionCode:settings.nativeVersionCode,fetcher,runtimePlatform});
  return {...website,nativeApp};
 }catch{return {...website,nativeApp:'unavailable'};}
}
module.exports={checkWebsiteUpdate,checkWindowsUpdates};
