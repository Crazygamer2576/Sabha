import { Capacitor, registerPlugin } from '@capacitor/core';

type Website = 'ready'|'current'|'unavailable';
type Native = 'offered'|'current'|'unavailable'|'disabled'|'checking';
interface Result { website:Website; nativeApp:Native; }
interface Installed {platform:'android'|'windows';versionCode:number;versionName:string;nativeUpdatesEnabled?:boolean;}
interface UpdateApi { check():Promise<Result>; installed?():Promise<Installed>; }
declare global { interface Window { sabhaUpdates?:UpdateApi; } }
const AndroidUpdates=registerPlugin<UpdateApi>('SabhaUpdates');

function summary(result:Result,platform:'android'|'windows'):string {
  const website:Record<Website,string>={
    ready:'Website/UI update verified and staged. Save any work, then close and reopen Sabha to use it.',
    current:'Verified website/UI bundle is already cached. If it arrived while Sabha was open, save your work and reopen to use it.',
    unavailable:'Website/UI release could not be checked (offline, unpublished or invalid). Your current app stays unchanged.',
  };
  const native:Record<Native,string>={
    offered:platform==='android'
      ? 'A newer signed Android APK was found. Review the native prompt; nothing downloads or installs until you approve.'
      : 'A newer signed Windows installer was offered. It downloads and opens only after your separate approvals; check the installer’s Windows publisher warning before proceeding.',
    current:platform==='android'?'No newer signed Android APK was offered.':'No newer signed Windows installer was offered.',
    unavailable:platform==='android'
      ? 'Android APK feed unavailable or invalid. Your installed app is unchanged.'
      : 'Windows installer feed unavailable or invalid. Your installed app is unchanged.',
    disabled:'Windows native installers are not ready; this button checks website/UI updates only.',
    checking:'An Android release check is already running; any newer version will be offered shortly.',
  };
  return `${website[result.website] ?? website.unavailable} ${native[result.nativeApp] ??
    (platform==='android'?native.unavailable:native.disabled)}`;
}

/** Settings-only action. It never reloads a live draft or touches the originals. */
export function mountUpdateCheck(host:HTMLElement,compact=false):void {
  const platform=Capacitor.getPlatform()==='android'?'android':window.sabhaUpdates?'windows':'web';
  // The locked account/QR screen also needs an update escape hatch when sign-in
  // is broken; a regular browser does not have an app installer to check.
  if(platform==='web'&&compact)return;
  const section=document.createElement('section');
  section.className=compact?'ritual-update-check':'card sabha-update-check';
  section.innerHTML=`${compact?'':`<div class="eyebrow">SABHA · UPDATES</div>
    <h2 class="sheet-title" style="margin:12px 0">Check for updates</h2>
    <p>Tap to look for a newer Sabha website/UI and native app version. Website updates are verified and staged for the next launch; this never reloads a draft. Native Android installation needs your approval. Downloads still use data.</p>`}
    <p class="update-installed" role="status" aria-live="polite"></p>
    <button type="button" data-update-check="1">↻ Check for updates</button>
    <p class="update-feedback" role="status" aria-live="polite"></p>`;
  host.appendChild(section);
  const button=section.querySelector<HTMLButtonElement>('[data-update-check]')!;
  const feedback=section.querySelector<HTMLElement>('.update-feedback')!;
  const installed=section.querySelector<HTMLElement>('.update-installed')!;
  if(platform==='web'){
    button.disabled=true;
    installed.textContent='A webpage cannot detect whether Sabha is installed or read its installed version. Open the Sabha app to check.';
    feedback.textContent='This manual check works in installed Android and Windows apps. In a browser, save your work before using the browser’s normal refresh.';
    return;
  }
  // This read comes from the installed package/desktop executable, not from
  // the public portal. Older installed shells may lack the new native method.
  const api=platform==='android'?AndroidUpdates:window.sabhaUpdates!;
  installed.textContent='Reading installed app version…';
  if(typeof api.installed==='function'){
    void api.installed().then(info=>{
      if(!section.isConnected)return;
      if(info.platform!==platform||!Number.isSafeInteger(info.versionCode)||info.versionCode<1||
        typeof info.versionName!=='string')throw new Error('Invalid installed version');
      installed.textContent=`Installed Sabha ${platform==='android'?'Android':'Windows'}: ${info.versionName} (build ${info.versionCode}).`+
        (platform==='windows'&&info.nativeUpdatesEnabled!==true?' Native installer updates are not enabled in this build.':'');
    }).catch(()=>{
      if(section.isConnected)installed.textContent='Installed version unavailable in this app build; do not assume it is current.';
    });
  }else installed.textContent='Installed version unavailable in this older app build; update check remains available.';
  button.addEventListener('click',async()=>{
    if(button.disabled)return;
    button.disabled=true;feedback.textContent='Checking the Sabha release site… No app data is being cleared.';
    try{
      const result=platform==='android'?await AndroidUpdates.check():await window.sabhaUpdates!.check();
      if(section.isConnected)feedback.textContent=summary(result,platform);
    }catch{
      if(section.isConnected)feedback.textContent='Update check could not finish. The installed app and its saved data were not changed.';
    }finally{if(section.isConnected)button.disabled=false;}
  });
}
