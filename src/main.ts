/** Entry point: do not read private browser storage until account/sync unlock. */
import './styles.css';
import { Store, STORE_KEY } from './core/store';
import { istDate } from './core/dates';
import { rollForward } from './domain/rollover';
import { ROUTES, startRouter, goBackInSabha } from './shell/router';
import { installHomeNavMotion } from './shell/nav-motion';
import { Capacitor } from '@capacitor/core';
import { App } from '@capacitor/app';
import { esc, toast } from './ui/dom';
import { setupRitualGate } from './ritual/gate';
import { setupEncryptedSync, attachEncryptedPages, lockEncryptedSync, unlockedAccountId } from './ritual/original-sync';
import { startWidgetBridge, stopWidgetBridge } from './native/widgets';
import { startReminderBridge } from './native/reminders';
import { watchSignout } from './ritual/signout-signal';
import { configured } from './ritual/service';

function buildShell(): void {
  const nav = document.getElementById('nav');
  if (!nav) return;
  nav.innerHTML = ROUTES.filter((r) => r.inNav)
    .map((r) => `<a href="#/${r.id}" data-route="${r.id}" aria-label="${esc(r.en)} · ${esc(r.dev)}"><span class="glyph" aria-hidden="true">${r.glyph}</span><span class="dev" aria-hidden="true">${esc(r.dev)}</span><span class="nav-name" aria-hidden="true">${esc(r.en)}</span></a>`)
    .join('') + '<span class="nav-selection" aria-hidden="true"></span>';
}

function showDamagedSuite(root:HTMLElement,reason:string):void {
  root.replaceChildren();
  if(document.querySelector('.suite-damage'))return;
  const overlay=document.createElement('div');overlay.className='sync-unlock suite-damage';
  overlay.innerHTML=`<div class="sync-unlock-card" role="alertdialog" aria-modal="true">
    <h1>Saved Sabha data needs recovery.</h1>
    <p>${esc(reason)}</p>
    <p>Sabha did not replace your stored data. The four untouched original apps and encrypted recovery copies are separate. Do not clear site data or uninstall the app.</p>
    <button type="button" data-suite-download="1">Download saved suite bytes (UNENCRYPTED — keep private)</button>
    ${configured?'<button type="button" data-suite-signout="1">Try safe sign-out</button>':''}
    <p class="sync-error" role="alert"></p></div>`;
  document.body.appendChild(overlay);
  overlay.querySelector<HTMLButtonElement>('[data-suite-download]')!.addEventListener('click',()=>{
    const raw=localStorage.getItem(STORE_KEY);
    if(raw===null){overlay.querySelector<HTMLElement>('.sync-error')!.textContent='Saved suite data is no longer present. Do not clear browser data.';return;}
    const url=URL.createObjectURL(new Blob([raw],{type:'text/plain'}));
    const link=document.createElement('a');link.href=url;link.download='sabha-suite-recovery-PLAINTEXT.txt';
    document.body.appendChild(link);link.click();link.remove();
    setTimeout(()=>URL.revokeObjectURL(url),30_000);
  });
  overlay.querySelector<HTMLButtonElement>('[data-suite-signout]')?.addEventListener('click',()=>{
    window.dispatchEvent(new CustomEvent('sabha:settings-signout',{detail:{allowUnsynced:false}}));
  });
  window.addEventListener('sabha:settings-signout-result',event=>{
    if(overlay.isConnected)overlay.querySelector<HTMLElement>('.sync-error')!.textContent=
      (event as CustomEvent<{message:string}>).detail.message;
  });
}

function showUnsavedSuite(store:Store):void {
  if(document.querySelector('.suite-unsaved'))return;
  const overlay=document.createElement('div');overlay.className='sync-unlock suite-unsaved';
  overlay.innerHTML=`<div class="sync-unlock-card" role="alertdialog" aria-modal="true">
    <h1>Sabha changes are not saved.</h1>
    <p>Browser storage is full or another tab changed the saved suite. Your in-memory changes may be lost if you close this tab. Sabha will not overwrite the other copy or sign out while a suite save is failing.</p>
    <button data-unsaved-download="1" type="button">Download in-memory suite (UNENCRYPTED — keep private)</button>
    <button data-unsaved-retry="1" type="button">Retry saving</button>
    <p class="sync-error" role="alert"></p></div>`;
  document.body.appendChild(overlay);
  const msg=overlay.querySelector<HTMLElement>('.sync-error')!;
  overlay.querySelector<HTMLButtonElement>('[data-unsaved-download]')!.addEventListener('click',()=>{
    try{
      const url=URL.createObjectURL(new Blob([JSON.stringify(store.current)],{type:'application/json'}));
      const link=document.createElement('a');link.href=url;link.download='sabha-unsaved-suite-PLAINTEXT.json';
      document.body.appendChild(link);link.click();link.remove();
      setTimeout(()=>URL.revokeObjectURL(url),30_000);
      msg.textContent='Download started. Keep this plaintext file private.';
    }catch{msg.textContent='Could not prepare the suite download; keep this tab open.';}
  });
  overlay.querySelector<HTMLButtonElement>('[data-unsaved-retry]')!.addEventListener('click',()=>{
    store.flush();
    if(!store.saveFailed)overlay.remove();
    else msg.textContent='Still not saved. Download the in-memory suite before closing this tab.';
  });
}

function boot(): void {
  // Native Back returns through Sabha's visited spaces; it never exits the app.
  // The browser website retains its ordinary history and back behavior.
  if(Capacitor.getPlatform()==='android'){
    void App.addListener('backButton',()=>goBackInSabha()).catch(error=>{
      console.error('Android Back navigation could not be registered',error);
    });
  }
  buildShell();
  startReminderBridge();
  const root = document.getElementById('root');
  if (!root) return;
  const nav = document.getElementById('nav');
  if (nav) installHomeNavMotion(nav, root);
  let store: Store | null = null;
  let signedOut = false;
  let rerenderRouter: (() => void) | undefined;

  const openShell = () => {
    if(signedOut)return;
    // In particular, Store.load must NOT recreate a plaintext suite key while
    // the owner is signed out and the original data is sealed in the vault.
    if (!store) {
      let loaded:ReturnType<typeof Store.load>;
      try{loaded=Store.load(localStorage);}
      catch(error){
        showDamagedSuite(root,error instanceof Error?error.message:'Saved Sabha data could not be read. Original bytes were kept.');
        return;
      }
      store=loaded.store;
      store.subscribe(()=>{if(store?.saveFailed)showUnsavedSuite(store);});
      if(store.saveFailed)showUnsavedSuite(store);
      if (rollForward(store.current.karm, istDate())) store.flush();
      attachEncryptedPages(store);
      const nightBtn=document.getElementById('btn-night');
      const syncNight=()=>{if(nightBtn)nightBtn.textContent=store!.current.settings.night?'☀️':'🌙';};
      nightBtn?.addEventListener('click',()=>store?.update(d=>{d.settings.night=!d.settings.night;}));
      store.subscribe(syncNight);syncNight();
      if(loaded.migrated){
        const counts=[store.current.kahaani.entries.length?`${store.current.kahaani.entries.length} अध्याय`:'',
          Object.keys(store.current.karm.days).length?`${Object.keys(store.current.karm.days).length} कर्म-दिन`:'',
          store.current.yatra.sankalpa?'योजना':'',store.current.kathaa.books.length?`${store.current.kathaa.books.length} पुस्तक`:''].filter(Boolean);
        if(counts.length)toast(`पुराने ऐप्स से आया: ${counts.join(' · ')} — आधार में देखो`);
      }
    }
    if (!rerenderRouter) rerenderRouter=startRouter(root,store);
    else {location.hash='#/home';rerenderRouter();}
    const account=unlockedAccountId();
    if(account)startWidgetBridge(account);
  };
  setupRitualGate(() => setupEncryptedSync(openShell), openShell);
  // Seal the latest debounced store value before signing out.
  window.addEventListener('sabha:flush-before-signout',event=>{
    store?.flush();
    if(store?.saveFailed)(event as CustomEvent<{failed:boolean}>).detail.failed=true;
  });
  // Stop debounced writes and remove live original iframes before any reload.
  const closeUnlockedShell=()=>{
    stopWidgetBridge();
    signedOut=true;store?.freeze();root.replaceChildren();
  };
  window.addEventListener('sabha:account-signed-out',closeUnlockedShell);
  watchSignout(()=>{
    if(signedOut)return;
    closeUnlockedShell();lockEncryptedSync();
    location.reload(); // Another tab ended this account session.
  });
  window.addEventListener('pagehide',()=>{if(!signedOut)store?.flush();});
  document.addEventListener('visibilitychange',()=>{
    if(!signedOut&&document.visibilityState==='visible'&&store&&rollForward(store.current.karm,istDate()))store.update(()=>undefined);
  });
}
if (document.readyState==='loading') document.addEventListener('DOMContentLoaded',boot);
else boot();
