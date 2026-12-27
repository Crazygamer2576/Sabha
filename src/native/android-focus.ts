import { Capacitor, registerPlugin } from '@capacitor/core';

interface FocusStatus { enabled:boolean; serviceEnabled:boolean; safetyReady:boolean; startMinute:number; endMinute:number; packages:string[]; }
interface FocusApp { packageName:string; label:string; }
interface FocusApi {
  getStatus():Promise<FocusStatus>;
  listApps():Promise<{apps:FocusApp[]}>;
  configure(value:{enabled:boolean;startMinute:number;endMinute:number;packages:string[]}):Promise<FocusStatus>;
  disableNow():Promise<{enabled:false}>;
  openAccessibilitySettings():Promise<void>;
}
const Focus=registerPlugin<FocusApi>('SabhaFocus');
const clock=(minutes:number)=>`${String(Math.floor(minutes/60)).padStart(2,'0')}:${String(minutes%60).padStart(2,'0')}`;
const minutes=(time:string):number=>{const match=/^(\d{2}):(\d{2})$/.exec(time);
  if(!match)return -1;const hour=Number(match[1]),minute=Number(match[2]);return hour<24&&minute<60?hour*60+minute:-1;};

/** A separate shell setting; nothing is inserted into any original HTML app. */
export function mountAndroidFocus(host:HTMLElement):void {
  if(Capacitor.getPlatform()!=='android')return;
  const section=document.createElement('section');section.className='card android-focus';
  section.innerHTML=`<div class="eyebrow">SABHA · ANDROID ONLY · OPTIONAL</div>
    <h2 class="sheet-title" style="margin:12px 0">Choose apps to pause</h2>
    <p>During your chosen IST hours, Android can send ONLY selected nonessential apps back to Home. This needs a separate, manually enabled Android Accessibility service. It does not read screen text, capture frames or upload app usage. System dialer, alarm, emergency and Settings apps, and Sabha, are excluded. <strong>Do not select an app you need for calls or alarms:</strong> features inside a selected third-party app may still be interrupted.</p>
    <p><strong>Not a tamper-proof lock.</strong> You can turn the service off in Android Settings, and phone makers may handle it differently. This has not been hardware-tested yet.</p>
    <p class="focus-state" role="status">Checking native focus availability…</p>
    <label><input type="checkbox" data-focus="enabled"> Enable my selected apps during this time</label>
    <div class="focus-hours"><label>Start (IST) <input type="time" data-focus="start" value="21:30"></label>
      <label>End (IST) <input type="time" data-focus="end" value="05:30"></label></div>
    <label>Find a launchable app <input type="search" data-focus="search" placeholder="Search installed apps"></label>
    <div class="focus-apps" role="group" aria-label="Apps you may choose to pause"></div>
    <div class="settings-actions"><button type="button" data-focus="save">Save my focus choices</button>
      <button type="button" data-focus="disable">Turn focus OFF now</button>
      <button type="button" data-focus="accessibility">Open Android Accessibility settings</button></div>
    <p class="focus-feedback" role="status" aria-live="polite"></p>`;
  host.appendChild(section);
  const appsHost=section.querySelector<HTMLElement>('.focus-apps')!;
  const state=section.querySelector<HTMLElement>('.focus-state')!;
  const feedback=section.querySelector<HTMLElement>('.focus-feedback')!;
  const enabled=section.querySelector<HTMLInputElement>('[data-focus="enabled"]')!;
  const start=section.querySelector<HTMLInputElement>('[data-focus="start"]')!;
  const end=section.querySelector<HTMLInputElement>('[data-focus="end"]')!;
  const search=section.querySelector<HTMLInputElement>('[data-focus="search"]')!;
  const save=section.querySelector<HTMLButtonElement>('[data-focus="save"]')!;
  const disable=section.querySelector<HTMLButtonElement>('[data-focus="disable"]')!;
  let available:FocusApp[]=[],appListReady=false;
  const selected=new Set<string>();
  const renderApps=()=>{
    appsHost.replaceChildren();
    const term=search.value.trim().toLocaleLowerCase();
    for(const app of available.filter(a=>(a.label+' '+a.packageName).toLocaleLowerCase().includes(term))){
      const row=document.createElement('label');
      const check=document.createElement('input');check.type='checkbox';check.checked=selected.has(app.packageName);
      check.addEventListener('change',()=>{if(check.checked)selected.add(app.packageName);else selected.delete(app.packageName);});
      const text=document.createElement('span');text.textContent=`${app.label} · ${app.packageName}`;
      row.append(check,text);appsHost.appendChild(row);
    }
    if(!available.length)appsHost.textContent='No launchable, nonessential apps were found on this device.';
  };
  const show=(status:FocusStatus)=>{
    enabled.checked=status.enabled;start.value=clock(status.startMinute);end.value=clock(status.endMinute);
    selected.clear();status.packages.forEach(p=>selected.add(p));
    state.textContent=status.enabled
      ? !status.safetyReady?'Focus cannot verify emergency app exemptions on this phone. Nothing is being interrupted.'
        : status.serviceEnabled?'Selected-app focus is configured and Android reports its service is ON. Verify it on your device.'
        :'Focus choices are saved, but the Android Accessibility service is OFF. No apps are being interrupted.'
      :'Focus is OFF; no apps are being interrupted.';
    renderApps();
  };
  void Promise.all([Focus.getStatus(),Focus.listApps()]).then(([status,result])=>{
    if(!section.isConnected)return;
    available=result.apps;appListReady=true;show(status);
  }).catch(err=>{state.textContent='Could not verify native focus status or list. Saving choices is unavailable; use Turn focus OFF now or Android Accessibility settings.';
    feedback.textContent=err instanceof Error?err.message:'Cannot read Android focus status.';save.disabled=true;});
  search.addEventListener('input',renderApps);
  const turnOff=async()=>{
    save.disabled=true;disable.disabled=true;feedback.textContent='Turning focus OFF…';
    try{
      await Focus.disableNow();
      enabled.checked=false;
      state.textContent='Focus is OFF; no apps are being interrupted.';
      feedback.textContent='Focus is OFF on this Android device. Android Accessibility settings can also disable its service.';
    }catch(err){feedback.textContent=err instanceof Error?err.message:'Could not confirm focus is OFF; disable its service in Android Accessibility settings.';}
    finally{save.disabled=!appListReady;disable.disabled=false;}
  };
  disable.addEventListener('click',()=>{void turnOff();});
  save.addEventListener('click',async()=>{
    if(!enabled.checked){await turnOff();return;} // OFF never depends on valid hours or app discovery.
    const from=minutes(start.value),to=minutes(end.value);
    if(from<0||to<0||from===to){feedback.textContent='Choose two different, valid IST times.';return;}
    save.disabled=true;disable.disabled=true;feedback.textContent='Saving on this Android device…';
    try{const status=await Focus.configure({enabled:enabled.checked,startMinute:from,endMinute:to,packages:[...selected]});
      show(status);feedback.textContent=status.enabled&&!status.safetyReady
        ?'Saved, but not active: essential-app exemptions could not be verified on this phone.'
        : status.enabled&&!status.serviceEnabled
          ?'Saved, but not active yet. Android must explicitly enable the service in Accessibility settings.'
          :'Saved locally on this Android device.';
    }catch(err){feedback.textContent=err instanceof Error?err.message:'Nothing was activated.';}
    finally{save.disabled=false;disable.disabled=false;}
  });
  section.querySelector<HTMLButtonElement>('[data-focus="accessibility"]')!.addEventListener('click',()=>{
    void Focus.openAccessibilitySettings().catch(err=>{
      feedback.textContent=err instanceof Error?err.message:'Could not open Android settings.';
    });
  });
  document.addEventListener('visibilitychange',()=>{
    if(!document.hidden&&section.isConnected)void Focus.getStatus().then(show).catch(()=>undefined);
  });
}
