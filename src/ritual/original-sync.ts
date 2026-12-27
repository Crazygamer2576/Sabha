import { client, configured } from './service';
import {prepareBiometricSyncUnlock,saveBiometricSyncUnlock,forgetBiometricSyncUnlock} from '../native/biometrics';
import {Capacitor} from '@capacitor/core';
import { istDate, weekRangeOf, weekStart } from '../core/dates';
import { plannedTodoTasks, copyPlannerTasksToTodo } from '../domain/planner-todo';
import { toggleHomeTodoInStorage, homeTodoKey, readHomeTodo } from '../domain/home-todo';
import { PrivateCipher, SLOTS, type Slot, type Cipher, localSlot, snapshot, applySnapshot, digest } from './sync-crypto';
import { currentRouteId } from '../shell/router';
import { archiveVerifiedOriginals, listRecovery } from './sync-rescue';
import { exportOriginalRecovery, importOriginalRecovery } from './recovery-transfer';
import { applyOnlineOriginal } from './safe-original';
import { prepareLocalVault, clearPreparedVault, restoreLocalVault, savedVault, protectedValues, type PreparedVault } from './local-vault';
import { syncEncryptedPages, reportedPages, inspectPageConflict, resolvePageConflict, restorePageRescue, PageConflictError, type PageConflictReview, type PagesTransport, type EncryptedPagesRow } from './page-sync';
import { listPageRescue, savePageRescue } from './page-rescue';
import { exportPageRecovery, importPageRecovery } from './page-transfer';
import type { Store } from '../core/store';

interface RemoteRow extends Cipher { slot: Slot; version: number; }
interface Meta { version:number; digest:string; }
const META='sabha::original-sync::';
const OWNER='sabha::original-sync::owner';
const enabled = configured && import.meta.env.VITE_ORIGINAL_SYNC === 'true';
export const pageSyncConfigured = enabled && import.meta.env.VITE_PAGE_SYNC === 'true';
let pageStore:Store|null=null;
let pageUnsubscribe:(()=>void)|null=null;
let pageInFlight:Promise<void>|null=null;
let pageTimer:ReturnType<typeof setTimeout>|null=null;
let pageStatus=pageSyncConfigured?'Waiting for private sync unlock':'Device only';
let pageConflictDates:string[]=[];
export const pageSyncStatus=():string=>pageStatus;
export const pageSyncConflicts=():readonly string[]=>pageConflictDates;
const setPageStatus=(value:string)=>{pageStatus=value;window.dispatchEvent(new Event('sabha:sync-status'));};
let cipher: PrivateCipher | null=null;
let userId='';
let inFlight:Promise<void>|null=null;
let timer:ReturnType<typeof setTimeout>|null=null;
let poll:ReturnType<typeof setInterval>|null=null;
let initialized=false;
let signingOut=false;
let importingPlan=false;
let homeTodoInFlight:Promise<void>|null=null;
let widgetPlannerInFlight:Promise<void>|null=null;
let status='Not set up';
let conflict:Slot[]=[];
const routeForSlot:Record<Slot,string>={diary:'kahaani',todo:'karm',planner:'yatra',kathaa:'kathaa'};
// The To-Do document listens for storage updates and redraws itself. It can
// safely accept an online snapshot while open ONLY when no edit form is active.
// Other originals keep their existing close-before-pull safety boundary.
function activeTodoReady():boolean {
  const frame=document.querySelector<HTMLIFrameElement>('.module-karm .original-frame');
  const doc=frame?.contentDocument;
  const active=doc?.activeElement;
  const editing=active?.matches('input, textarea, [contenteditable="true"]') &&
    !active.closest('.add-panel:not(.show), [hidden]');
  return !!doc && doc.readyState==='complete' && !editing &&
    !doc.querySelector('.add-panel.show, .tname-input');
}
const labels:Record<Slot,string>={diary:'आज की कहानी',todo:'आज के कर्म',planner:'साप्ताहिक योजना',kathaa:'कथा'};
const syncError = (e:unknown):string => {
  if (e && typeof e==='object' && 'code' in e && (e.code==='PGRST205'||e.code==='PGRST202'))
    return 'Original-app sync database is missing. Run supabase/original-sync.sql in your Sabha Supabase project.';
  return e && typeof e==='object' && 'message' in e && typeof e.message==='string' ? e.message : 'Unknown sync error';
};
export const syncStatus = ():string => status;
export const syncIsUnlocked = ():boolean => enabled && !!cipher;
export const unlockedAccountId = ():string|null => syncIsUnlocked()&&!signingOut?userId:null;
export const syncConflicts = ():string[] => conflict.map(s=>labels[s]);
/** Explicit, one-way current-week Planner -> original To-Do; back up first. */
export async function copyPlanToTodo():Promise<{imported:number;skipped:number}> {
  if(!enabled||!cipher||!userId||signingOut)throw new Error('Unlock private sync before copying Planner tasks.');
  if(importingPlan||homeTodoInFlight||widgetPlannerInFlight)throw new Error('Another original-app change is already in progress.');
  if(currentRouteId()!=='home')throw new Error('Return Home and close original apps before copying Planner tasks.');
  importingPlan=true;
  let copied=false, committing=false, beforeHash='';
  try {
    if(inFlight)await inFlight; // Never race a same-tab encrypted pull with this local edit.
    if(!cipher||!userId||signingOut)throw new Error('Private sync locked before Planner copy. Nothing was copied.');
    const plannerRaw=localStorage.getItem('mahabharata-yatra');
    const planned=plannedTodoTasks(localStorage,istDate());
    if(!planned.length)return {imported:0,skipped:0};
    const before=snapshot('todo',localStorage),hash=await digest(before);
    beforeHash=hash;
    await archiveVerifiedOriginals(userId,'todo',cipher,before);
    if(signingOut||currentRouteId()!=='home'||localStorage.getItem('mahabharata-yatra')!==plannerRaw||
      await digest(snapshot('todo',localStorage))!==hash)
      throw new Error('Planner, To-Do, or account changed while backing up. Nothing was copied; close other Sabha tabs and retry.');
    committing=true;
    const result=copyPlannerTasksToTodo(localStorage,planned);
    copied=result.imported>0;
    if(copied)setStatus('Planner tasks copied locally · encrypted sync pending');
    return result;
  } catch(e) {
    if(committing && beforeHash && await digest(snapshot('todo',localStorage))!==beforeHash){
      copied=true;
      setStatus('Some Planner tasks copied locally · check encrypted sync and retry');
    }
    throw e;
  } finally {
    importingPlan=false;
    if(copied)void syncOriginals(); // Local copy is NOT a claim that the cloud accepted it.
  }
}
/** Home tick shares the original To-Do key and its encrypted backup/sync path. */
export async function toggleHomeTodoTask(date:string,id:string,expectedRaw:string|null,expectedDone:boolean):Promise<void> {
  if(!enabled||!cipher||!userId||signingOut)
    throw new Error('Unlock private sync before changing To-Do tasks on Home.');
  if(importingPlan||homeTodoInFlight||widgetPlannerInFlight)throw new Error('Another original-app change is already in progress.');
  if(currentRouteId()!=='home')throw new Error('Return Home before changing this task.');
  if(conflict.includes('todo'))throw new Error('Review the To-Do sync conflict before changing tasks.');
  const account=userId,privateCipher=cipher;
  let committed=false,writeStarted=false,beforeHash='';
  const action=(async()=>{
    if(inFlight)await inFlight; // Do not race a same-tab remote pull.
    if(signingOut||cipher!==privateCipher||userId!==account||currentRouteId()!=='home'||conflict.includes('todo'))
      throw new Error('Account, route or To-Do sync changed. Nothing was ticked.');
    if(localStorage.getItem(homeTodoKey(date))!==expectedRaw)
      throw new Error('To-Do changed since Home loaded. Check the current tasks and try again.');
    const before=snapshot('todo',localStorage),hash=await digest(before);
    beforeHash=hash;
    await archiveVerifiedOriginals(account,'todo',privateCipher,before);
    if(signingOut||cipher!==privateCipher||userId!==account||currentRouteId()!=='home'||
      localStorage.getItem(homeTodoKey(date))!==expectedRaw||
      await digest(snapshot('todo',localStorage))!==hash)
      throw new Error('To-Do or account changed during backup. No task was ticked.');
    writeStarted=true;
    toggleHomeTodoInStorage(localStorage,date,id,expectedRaw,expectedDone);
    committed=true;
    setStatus('To-Do updated here · encrypted sync pending');
  })().catch(async error=>{
    if(writeStarted && beforeHash && await digest(snapshot('todo',localStorage))!==beforeHash){
      committed=true;
      setStatus('To-Do changed locally · verify its tick and encrypted sync before leaving');
    }
    throw error;
  });
  homeTodoInFlight=action;
  try{await action;}
  finally{
    homeTodoInFlight=null;
    if(committed)void syncOriginals(); // Local tick is not a claim that the server accepted it.
  }
}
export interface WidgetPending {
  token:number; type:'todo'|'planner'; day:string; id:string; name:string;
  expectedDone:boolean; targetDone:boolean;
}
/** Apply only after the SAME account unlocks, with a verified encrypted pre-edit archive. */
export async function applyWidgetPending(account:string,item:WidgetPending):Promise<void> {
  if(!syncIsUnlocked()||signingOut||account!==userId||currentRouteId()!=='home')
    throw new Error('Unlock the same account and return Home before applying widget changes.');
  if(!/^\d{4}-\d{2}-\d{2}$/.test(item.day)||!item.id||!item.name||
    item.targetDone===item.expectedDone||typeof item.targetDone!=='boolean'||typeof item.expectedDone!=='boolean')
    throw new Error('Widget action is invalid; nothing was changed.');
  const slot=item.type;
  if(slot!=='todo'&&slot!=='planner')throw new Error('Unknown widget source; no data changed.');
  if(conflict.includes(slot))throw new Error('Review the original-app sync conflict before applying widget changes.');
  if(slot==='todo'){
    const current=readHomeTodo(localStorage,item.day);
    const task=current.tasks.find(t=>t.id===item.id);
    if(!task||task.name!==item.name)
      throw new Error('The original To-Do task changed. Widget tick is still pending for review.');
    if(task.done===item.targetDone)return;
    if(task.done!==item.expectedDone)
      throw new Error('The original To-Do completion changed. Widget tick needs review.');
    await toggleHomeTodoTask(item.day,item.id,current.raw,item.expectedDone);
    return;
  }
  if(!/^(mon|tue|wed|thu|fri|sat|sun)-d[1-3]$/.test(item.id))
    throw new Error('Invalid Planner battle; nothing was changed.');
  if(importingPlan||homeTodoInFlight||widgetPlannerInFlight)
    throw new Error('Another original-app change is in progress; widget tick remains pending.');
  const privateCipher=cipher!,key='mahabharata-yatra',textKey=item.id.replace('-d','-t');
  let committed=false,writeStarted=false,beforeHash='';
  const action=(async()=>{
    if(inFlight)await inFlight;
    if(signingOut||cipher!==privateCipher||userId!==account||currentRouteId()!=='home'||conflict.includes('planner'))
      throw new Error('Account, route or Planner sync changed. Widget tick remains pending.');
    const raw=localStorage.getItem(key);
    if(!raw)throw new Error('Open and save the original Planner before applying this widget tick.');
    let plan:Record<string,unknown>;
    try{plan=JSON.parse(raw) as Record<string,unknown>;}catch{throw new Error('Planner is unreadable; widget tick remains pending.');}
    if(!plan||typeof plan!=='object'||Array.isArray(plan)||plan['week-date']!==weekRangeOf(weekStart(item.day))||
      typeof plan[textKey]!=='string'||(plan[textKey] as string).trim()!==item.name)
      throw new Error('Planner week or battle changed. Widget tick remains pending for review.');
    const done=plan[item.id];
    if(done!==undefined&&typeof done!=='boolean')throw new Error('Planner completion is invalid; nothing was changed.');
    if(done===item.targetDone)return;
    if((done===true)!==item.expectedDone)throw new Error('Planner battle changed. Widget tick needs review.');
    const before=snapshot('planner',localStorage),hash=await digest(before);beforeHash=hash;
    await archiveVerifiedOriginals(account,'planner',privateCipher,before);
    if(signingOut||cipher!==privateCipher||userId!==account||currentRouteId()!=='home'||
      conflict.includes('planner')||localStorage.getItem(key)!==raw||
      await digest(snapshot('planner',localStorage))!==hash)
      throw new Error('Planner changed during backup. Widget tick remains pending.');
    writeStarted=true;
    const next=JSON.stringify({...plan,[item.id]:item.targetDone});
    localStorage.setItem(key,next);
    if(localStorage.getItem(key)!==next)throw new Error('Planner write was not verified; check the original Planner.');
    committed=true;setStatus('Planner battle updated locally · encrypted sync pending');
  })().catch(async error=>{
    if(writeStarted&&beforeHash&&await digest(snapshot('planner',localStorage))!==beforeHash){
      committed=true;setStatus('Planner changed locally · check original and encrypted sync');
    }
    throw error;
  });
  widgetPlannerInFlight=action;
  try{await action;}
  finally{widgetPlannerInFlight=null;if(committed)void syncOriginals();}
}
const metakey=(slot:Slot)=>`${META}${userId}::${slot}`;
function meta(slot:Slot):Meta|null {
  const raw=localStorage.getItem(metakey(slot));
  if(raw===null)return null;
  try {
    const value:unknown=JSON.parse(raw);
    if(value&&typeof value==='object'&&'version' in value&&'digest' in value&&
      Number.isSafeInteger(value.version)&&Number(value.version)>0&&
      typeof value.digest==='string'&&/^[A-Za-z0-9+/]{43}=$/.test(value.digest))
      return value as Meta;
  }catch { /* invalid local baseline must never be mistaken for a first sync */ }
  throw new Error('Original-app sync baseline is damaged. Nothing was replaced; keep your encrypted recovery copies.');
}
function saveMeta(slot:Slot, version:number, hash:string):void {localStorage.setItem(metakey(slot),JSON.stringify({version,digest:hash}));}
function setStatus(text:string):void { status=text; window.dispatchEvent(new Event('sabha:sync-status')); }

async function put(slot:Slot, data:Record<string,string>, expected:number):Promise<number> {
  if (!client||!cipher) throw new Error('Sync is locked');
  const encrypted=await cipher.encrypt(slot,data);
  const {data:version,error}=await client.rpc('sabha_put_original',{
    p_slot:slot,p_expected_version:expected,p_salt:encrypted.salt,p_nonce:encrypted.nonce,p_ciphertext:encrypted.ciphertext,
  });
  if (error) throw error;
  const next=Number(version);
  if (!Number.isInteger(next)||next<=expected) throw new Error('Server did not confirm the new version');
  return next;
}
async function getRows():Promise<Map<Slot,RemoteRow>> {
  if (!client) throw new Error('No online account');
  const {data,error}=await client.from('sabha_original_sync').select('slot,version,salt,nonce,ciphertext');
  if (error) throw error;
  const map=new Map<Slot,RemoteRow>();
  for (const row of data??[]) if(SLOTS.includes(row.slot as Slot)) map.set(row.slot as Slot,row as RemoteRow);
  return map;
}
async function one(slot:Slot, remote:RemoteRow|undefined):Promise<boolean|void> {
  if (!cipher) throw new Error('Sync is locked');
  const here=snapshot(slot,localStorage), hereHash=await digest(here), old=meta(slot);
  if(remote&&(!Number.isSafeInteger(remote.version)||remote.version<1||old&&remote.version<old.version))
    throw new Error('Online original version is invalid or rolled back. Local data was kept; do not overwrite its encrypted recovery copies.');
  if (!remote) {
    if (old) { conflict.push(slot); return; } // Server row disappeared: never recreate silently.
    if (Object.keys(here).length||slot==='diary') saveMeta(slot,await put(slot,here,0),hereHash);
    return;
  }
  const there=await cipher.decrypt(slot,remote);
  const thereHash=await digest(there);
  if (!old) {
    if (Object.keys(here).length && hereHash!==thereHash) {conflict.push(slot);return;}
    if (hereHash!==thereHash) await applyOnlineOriginal(userId,slot,cipher,localStorage,there,remote);
    saveMeta(slot,remote.version,thereHash);
    return;
  }
  if (old.version===remote.version) {
    // A previously acknowledged version must have the SAME plaintext digest.
    // A row replaced without increasing its version is not a valid cloud pull,
    // and must never be reported as successfully synced or CAS-overwritten.
    if(thereHash!==old.digest)
      throw new Error('Online original changed without a version increase. The local and encrypted recovery copies were retained; do not overwrite it.');
    if (hereHash!==old.digest) saveMeta(slot,await put(slot,here,old.version),hereHash);
    return;
  }
  if (hereHash===old.digest) {
    // The original To-Do redraws on storage events. If its edit forms are not
    // active, a verified/archived pull may refresh it without forcing navigation.
    // Never replace a live diary, Planner or Notes document in the background.
    const live=initialized && currentRouteId()===routeForSlot[slot];
    if (live && (slot!=='todo'||!activeTodoReady())) return true; // pending, NOT synced
    await applyOnlineOriginal(userId,slot,cipher,localStorage,there,remote,
      () => currentRouteId()!==routeForSlot[slot] || slot==='todo'&&activeTodoReady());
    saveMeta(slot,remote.version,thereHash);return;
  }
  if (hereHash===thereHash) { saveMeta(slot,remote.version,thereHash);return; }
  conflict.push(slot); // Both changed since the common version; stop instead of choosing a winner.
}
const pageTransport=():PagesTransport=>({
  async get(){
    if(!client||!userId)throw new Error('Online account unavailable');
    const {data,error}=await client.from('sabha_private_pages').select('version,salt,nonce,ciphertext').eq('user_id',userId).maybeSingle();
    if(error)throw error;
    return data as EncryptedPagesRow|null;
  },
  async put(expected,payload){
    if(!client)throw new Error('Online account unavailable');
    const {data,error}=await client.rpc('sabha_put_pages',{
      p_expected_version:expected,p_salt:payload.salt,p_nonce:payload.nonce,p_ciphertext:payload.ciphertext,
    });
    if(error)throw error;
    return Number(data);
  },
});
export function syncPageReports():Promise<void> {
  if(signingOut)return pageInFlight??Promise.resolve();
  if(!pageSyncConfigured||!cipher||!userId||!pageStore)return Promise.resolve();
  if(pageInFlight)return pageInFlight;
  const currentStore=pageStore,currentCipher=cipher,currentUser=userId;
  pageInFlight=(async()=>{
    try {
      await syncEncryptedPages(currentUser,currentCipher,currentStore,pageTransport());
      pageConflictDates=[];
      setPageStatus('Encrypted page reports synced');
    }catch(err){
      pageConflictDates=err instanceof PageConflictError?err.dates:[];
      const reason=err&&typeof err==='object'&&'code' in err&&(err.code==='PGRST205'||err.code==='PGRST202')
        ?'Page sync table or function is missing. Apply supabase/page-sync.sql before enabling it.' : syncError(err);
      setPageStatus(`Page reports not synced: ${reason} · local values were kept`);
    }
  })().finally(()=>{pageInFlight=null;});
  return pageInFlight;
}
/** Only called after the private passphrase is unlocked and Store.load finishes. */
export function attachEncryptedPages(store:Store):void {
  if(!cipher||!userId)return;
  // Portable page recovery is available even while experimental cloud page
  // sync remains OFF. Merely attaching a store never uploads page values.
  pageStore=store;
  if(!pageSyncConfigured)return;
  pageUnsubscribe?.();
  let previous='';
  try{previous=JSON.stringify(reportedPages(store.current.sabha));}
  catch(err){setPageStatus(`Page reports not synced: ${syncError(err)}`);return;}
  pageUnsubscribe=store.subscribe(data=>{
    try{
      const next=JSON.stringify(reportedPages(data.sabha));
      if(next!==previous){previous=next;setPageStatus('Local page report changed · encrypted sync pending');
        if(pageTimer)clearTimeout(pageTimer);
        pageTimer=setTimeout(()=>{void syncPageReports();},1200);}
    }catch(err){setPageStatus(`Page reports not synced: ${syncError(err)}`);}
  });
  setPageStatus('Syncing encrypted page reports…');
  void syncPageReports();
}
export function reviewPageConflicts():void {
  if(!pageSyncConfigured||!cipher||!userId||!pageStore||document.querySelector('.page-sync-modal'))return;
  const account=userId,privateCipher=cipher,store=pageStore,transport=pageTransport();
  const overlay=document.createElement('div');overlay.className='sync-unlock sync-review page-sync-modal';
  overlay.innerHTML=`<div class="sync-unlock-card sync-review-card"><span class="sync-eyebrow">ENCRYPTED PAGE REPORTS · REVIEW</span>
    <h1>Two different page counts.</h1><p>Choose which self-reported count to keep for EACH conflicting day. Before changing either version, Sabha will save and verify encrypted recovery copies of both full page histories on this device. No Sunday restriction is based on these reports.</p>
    <div class="sync-review-list"></div><p class="sync-error" role="alert"></p>
    <button type="button" data-page-review="resolve">Save choices after encrypted backup</button>
    <button type="button" data-page-review="refresh">Recheck both copies</button>
    <button type="button" data-page-review="close">Close · leave both untouched</button></div>`;
  document.body.appendChild(overlay);
  const list=overlay.querySelector<HTMLElement>('.sync-review-list')!;
  const message=overlay.querySelector<HTMLElement>('.sync-error')!;
  let review:PageConflictReview|undefined;
  let busy=false;
  const buttons=()=>overlay.querySelectorAll<HTMLButtonElement>('[data-page-review]');
  const reload=async()=>{
    list.textContent='Checking both encrypted copies…';review=undefined;
    try{
      const next=await inspectPageConflict(account,privateCipher,store,transport);
      if(!overlay.isConnected)return;
      review=next;list.replaceChildren();message.textContent='';
      next.dates.forEach((day,index)=>{
        const item=document.createElement('div');item.className='sync-review-item';
        const title=document.createElement('strong');title.textContent=day;
        const description=document.createElement('small');description.textContent='These are self-reports, not independently verified pages.';
        const choices=document.createElement('div');choices.className='page-choice-options';
        for(const [value,label] of [['local',`This device: ${next.local[day]} pages`],['remote',`Online copy: ${next.online[day]} pages`]] as const){
          const option=document.createElement('label');
          const radio=document.createElement('input');radio.type='radio';radio.name=`page-choice-${index}`;radio.value=value;
          option.append(radio,document.createTextNode(label));choices.appendChild(option);
        }
        item.append(title,description,choices);list.appendChild(item);
      });
    }catch(err){if(overlay.isConnected){list.textContent='No current page conflict could be reviewed.';
      message.textContent=err instanceof Error?err.message:'Could not read the encrypted copies.';}}
  };
  void reload();
  overlay.addEventListener('click',async event=>{
    const button=(event.target as HTMLElement).closest<HTMLButtonElement>('[data-page-review]');
    if(!button||busy)return;
    if(button.dataset.pageReview==='close'){overlay.remove();return;}
    busy=true;buttons().forEach(b=>b.disabled=true);
    try{
      if(button.dataset.pageReview==='refresh'){await reload();return;}
      if(!review)throw new Error('Recheck both copies before choosing.');
      const choices:Record<string,'local'|'remote'>={};
      for(const [index,day] of review.dates.entries()){
        const choice=overlay.querySelector<HTMLInputElement>(`input[name="page-choice-${index}"]:checked`)?.value;
        if(choice!=='local'&&choice!=='remote')throw new Error('Choose a count for every date first.');
        choices[day]=choice;
      }
      message.textContent='Saving and VERIFYING both encrypted recovery copies before applying your choices…';
      await resolvePageConflict(account,privateCipher,store,transport,review,choices);
      pageConflictDates=[];setPageStatus('Verifying chosen page reports online…');
      await syncPageReports();
      if(pageSyncStatus()!=='Encrypted page reports synced')throw new Error(pageSyncStatus());
      overlay.remove();
    }catch(err){message.textContent=err instanceof Error?err.message:'Conflict remains. Neither copy was deliberately discarded.';}
    finally{busy=false;buttons().forEach(b=>b.disabled=false);}
  });
}
export async function showPageRecovery():Promise<void> {
  if(!cipher||!userId||!pageStore||document.querySelector('.page-sync-modal'))return;
  const account=userId,privateCipher=cipher,store=pageStore;
  const copies=await listPageRescue(account);
  const overlay=document.createElement('div');overlay.className='sync-unlock sync-review page-sync-modal';
  overlay.innerHTML=`<div class="sync-unlock-card sync-review-card"><span class="sync-eyebrow">ENCRYPTED PAGE RECOVERY</span>
    <h1>Saved page-report copies.</h1><p>These are encrypted on this device only. Restoring a copy FIRST saves your current page reports as another encrypted backup. It never deletes unmentioned dates; syncing a changed day may require conflict review.</p>
    <p>Download an encrypted copy of your self-reported physical pages, or import one from the same account. Import only adds recovery choices; it does not change today's report or your original apps.</p>
    <button data-export-pages="1" type="button">Download encrypted page reports</button>
    <label>Import encrypted page reports <input data-import-pages="1" type="file" accept=".json,application/json"></label>
    <div class="sync-review-list"></div><p class="sync-error" role="alert"></p><button data-page-close="1">Close</button></div>`;
  document.body.appendChild(overlay);
  const list=overlay.querySelector<HTMLElement>('.sync-review-list')!,message=overlay.querySelector<HTMLElement>('.sync-error')!;
  const exportButton=overlay.querySelector<HTMLButtonElement>('[data-export-pages]')!;
  exportButton.addEventListener('click',async()=>{
    exportButton.disabled=true;message.textContent='Encrypting and verifying saved page reports before downloading…';
    try{
      const days=reportedPages(store.current.sabha);
      if(Object.keys(days).length)await savePageRescue(account,privateCipher,[{source:'this device',days}]);
      if(JSON.stringify(reportedPages(store.current.sabha))!==JSON.stringify(days))
        throw new Error('Page reports changed during backup. Retry; saved encrypted copies remain.');
      const text=await exportPageRecovery(account,privateCipher);
      const url=URL.createObjectURL(new Blob([text],{type:'application/json'}));
      const link=document.createElement('a');link.href=url;
      link.download=`sabha-page-recovery-${new Date().toISOString().slice(0,10)}.json`;
      document.body.appendChild(link);link.click();link.remove();
      setTimeout(()=>URL.revokeObjectURL(url),30_000);
      message.textContent='Encrypted page-report download started. Store the file and private passphrase separately.';
    }catch(err){message.textContent=syncError(err);}
    finally{exportButton.disabled=false;}
  });
  const importInput=overlay.querySelector<HTMLInputElement>('[data-import-pages]')!;
  importInput.addEventListener('change',async()=>{
    const file=importInput.files?.[0];if(!file)return;
    importInput.disabled=true;message.textContent='Verifying the entire encrypted page file before importing…';
    try{
      if(file.size>50_000_000)throw new Error('Encrypted page file exceeds the 50 MB safety limit.');
      const count=await importPageRecovery(account,privateCipher,await file.text());
      message.textContent=`Imported and verified ${count} encrypted page-report choices. Current values were NOT changed. Close and reopen to inspect them.`;
    }catch(err){message.textContent=syncError(err);}
    finally{importInput.value='';importInput.disabled=false;}
  });
  if(!copies.length)list.textContent='No encrypted page recovery copies on this device yet.';
  for(const copy of copies.slice(0,60)){
    const item=document.createElement('div');item.className='sync-review-item';
    const title=document.createElement('strong');title.textContent=`${copy.source} · ${new Date(copy.savedAt).toLocaleString()}`;
    const button=document.createElement('button');button.type='button';button.textContent='Restore this page copy';
    button.addEventListener('click',async()=>{
      if(!window.confirm(`Restore the saved ${copy.source} page counts? Sabha will first archive your current counts in encrypted form.`))return;
      button.disabled=true;message.textContent='Saving and verifying the current page reports before restoring…';
      try{
        await restorePageRescue(account,privateCipher,store,copy.cipher);
        overlay.remove();await syncPageReports();
      }catch(err){message.textContent=err instanceof Error?err.message:'Restore failed. Encrypted copies were retained.';button.disabled=false;}
    });item.append(title,button);list.appendChild(item);
  }
  overlay.querySelector<HTMLButtonElement>('[data-page-close]')!.addEventListener('click',()=>overlay.remove());
}
export function syncOriginals():Promise<void> {
  if(signingOut||importingPlan||homeTodoInFlight||widgetPlannerInFlight)return inFlight??Promise.resolve();
  if (!cipher||!enabled) return Promise.resolve();
  if (inFlight) return inFlight;
  inFlight = (async()=>{
    try {
      const rows=await getRows();
      conflict=[];
      const pending:Slot[]=[];
      for (const slot of SLOTS) if(await one(slot,rows.get(slot))) pending.push(slot);
      setStatus(conflict.length?`Conflict: ${syncConflicts().join(', ')} · neither copy was overwritten`
        :pending.length?`Online changes waiting in ${pending.map(s=>labels[s]).join(', ')} · finish editing or return Home to apply safely`
        :'Encrypted originals synced');
      await syncPageReports();
    } catch(e) {
      const reason = syncError(e);
      setStatus(`Sync paused: ${reason} · local data was not deleted`);
    }
  })().finally(()=>{inFlight=null;});
  return inFlight;
}
// A forced sign-out must not let a delayed cloud pull re-create plaintext
// AFTER the local vault has been sealed. Drain work already started, and
// suppress poll/timer/store-triggered work until sign-out either completes or
// fails. This does not claim to stop a second, independent browser tab.
export async function pauseSyncForSignout():Promise<void> {
  signingOut=true;
  if(timer)clearTimeout(timer);timer=null;
  if(pageTimer)clearTimeout(pageTimer);pageTimer=null;
  if(poll)clearInterval(poll);poll=null;
  await Promise.all([inFlight,pageInFlight,homeTodoInFlight?.catch(()=>undefined),widgetPlannerInFlight?.catch(()=>undefined)].filter((task):task is Promise<void>=>!!task));
}
export function resumeSyncAfterFailedSignout():void {
  signingOut=false;
  if(cipher&&userId){attach();schedule();if(pageStore)void syncPageReports();}
}
const schedule=()=>{if(signingOut)return;if(timer)clearTimeout(timer);timer=setTimeout(()=>{void syncOriginals();},1200)};
function attach():void {
  if (!initialized) {
    initialized=true;
    window.addEventListener('storage',e=>{if(e.key && localSlot(e.key)) schedule();});
    window.addEventListener('hashchange',schedule);
    document.addEventListener('visibilitychange',()=>{if(!document.hidden)schedule();});
  }
  if(!poll)poll=setInterval(()=>{if(!document.hidden)void syncOriginals();},15000);
}
// Conflicts are opt-in decisions. Before either version is selected, BOTH
// encrypted versions are preserved in local IndexedDB as recovery copies.
export function reviewSyncConflicts(onResolved?:()=>void):void {
  if (!cipher || !conflict.length) return;
  if(document.querySelector('.sync-review'))return;
  const overlay=document.createElement('div');overlay.className='sync-unlock sync-review';
  overlay.innerHTML=`<div class="sync-unlock-card"><span class="sync-eyebrow">ENCRYPTED SYNC · REVIEW</span>
    <h1>Two different copies.</h1><p>Both devices changed the same original app. Sabha has NOT overwritten either version. Choose which version becomes active; encrypted recovery copies of BOTH will be kept on this device.</p>
    <div class="sync-review-list"></div><p class="sync-error" role="alert"></p>
    <button data-close="1" type="button">${onResolved?'Resolve before opening Sabha':'Close · leave both untouched'}</button></div>`;
  document.body.appendChild(overlay);
  const render=()=>{const list=overlay.querySelector<HTMLElement>('.sync-review-list')!;
    list.replaceChildren();for(const slot of conflict){const item=document.createElement('div');item.className='sync-review-item';
      item.innerHTML=`<strong>${labels[slot]}</strong><small>Keep the edits on this device, or use the encrypted online copy.</small>
      <div class="sync-review-actions"><button data-choice="local">Use this device</button><button data-choice="remote">Use online copy</button></div>`;
      item.querySelectorAll('button').forEach(button=>{(button as HTMLElement).dataset.slot=slot;});list.appendChild(item);
    }
  };render();
  overlay.addEventListener('click',async e=>{
    const button=(e.target as HTMLElement).closest<HTMLButtonElement>('button');if(!button)return;
    if(button.dataset.close){if(!onResolved)overlay.remove();return;}
    const slot=button.dataset.slot as Slot, choice=button.dataset.choice;
    if(!SLOTS.includes(slot)||!cipher||!choice)return;
    const msg=overlay.querySelector<HTMLElement>('.sync-error')!;
    overlay.querySelectorAll<HTMLButtonElement>('button').forEach(b=>b.disabled=true);
    msg.textContent='Saving both encrypted recovery copies first…';
    try {
      if(currentRouteId()===routeForSlot[slot]&&!onResolved)throw new Error('Leave this original app before reviewing its conflict.');
      const remote=(await getRows()).get(slot);if(!remote)throw new Error('Online copy is missing. Try again when online.');
      const local=snapshot(slot,localStorage), localHash=await digest(local);
      const online=await cipher.decrypt(slot,remote), onlineHash=await digest(online);
      await archiveVerifiedOriginals(userId,slot,cipher,local,{days:online,cipher:remote});
      if(await digest(snapshot(slot,localStorage))!==localHash)throw new Error('The app changed during review. Retry; both encrypted copies were saved.');
      if(choice==='local')saveMeta(slot,await put(slot,local,remote.version),localHash);
      else {
        const latest=(await getRows()).get(slot);
        if(!latest||latest.version!==remote.version||latest.ciphertext!==remote.ciphertext||
           latest.salt!==remote.salt||latest.nonce!==remote.nonce)
          throw new Error('Online copy changed during review. Both encrypted recovery copies remain; recheck before choosing.');
        if(await digest(snapshot(slot,localStorage))!==localHash)
          throw new Error('Local copy changed during review. Both encrypted recovery copies remain.');
        applySnapshot(slot,online,localStorage);
        if(await digest(snapshot(slot,localStorage))!==onlineHash)
          throw new Error('Restoring the online original could not be verified. Both encrypted recovery copies remain.');
        saveMeta(slot,remote.version,onlineHash);
      }
      await syncOriginals();
      if(!conflict.length&&!status.startsWith('Sync paused:')){overlay.remove();onResolved?.();return;}
      render();msg.textContent=`Still needs review: ${syncConflicts().join(', ')}.`;
    }catch(err){msg.textContent=err instanceof Error?err.message:'Could not resolve conflict. Neither copy was intentionally discarded.';}
    finally{overlay.querySelectorAll<HTMLButtonElement>('button').forEach(b=>b.disabled=false);}
  });
}
export async function showSyncRecovery():Promise<void> {
  if(!cipher||!userId)return;
  const copies=await listRecovery(userId);
  const overlay=document.createElement('div');overlay.className='sync-unlock sync-review';
  overlay.innerHTML=`<div class="sync-unlock-card"><span class="sync-eyebrow">PRIVATE RECOVERY COPIES</span>
    <h1>Saved before a cloud replacement or conflict decision.</h1><p>These are encrypted, stored on this device, and are not sent to your online account. Restoring one makes it the current local version; Sabha then syncs that change.</p>
    <p>Download an encrypted backup of your four originals, or import one from this same account. Keep the private sync passphrase separately. This file does NOT contain your Sabha suite store, page reports or QR receipts. Import only adds recovery choices; it never replaces active entries.</p>
    <button data-export-original="1" type="button">Download encrypted originals backup</button>
    <label>Import encrypted originals backup <input data-import-original="1" type="file" accept=".json,application/json"></label>
    <div class="sync-review-list"></div><p class="sync-error" role="alert"></p><button data-close="1">Close</button></div>`;
  document.body.appendChild(overlay);
  const list=overlay.querySelector<HTMLElement>('.sync-review-list')!;
  const transferMessage=overlay.querySelector<HTMLElement>('.sync-error')!;
  const exportButton=overlay.querySelector<HTMLButtonElement>('[data-export-original]')!;
  exportButton.addEventListener('click',async()=>{
    exportButton.disabled=true;transferMessage.textContent='Encrypting and verifying current originals before preparing your download…';
    try{
      if(!cipher||!userId||SLOTS.some(slot=>currentRouteId()===routeForSlot[slot]))
        throw new Error('Unlock private sync and leave all original apps before downloading their saved data.');
      const account=userId,privateCipher=cipher;
      for(const slot of SLOTS){
        const current=snapshot(slot,localStorage);
        if(!Object.keys(current).length)continue;
        const before=await digest(current);
        await archiveVerifiedOriginals(account,slot,privateCipher,current);
        if(await digest(snapshot(slot,localStorage))!==before)
          throw new Error('An original changed while archiving. Retry after saving and closing it; existing encrypted recovery copies remain.');
      }
      const text=await exportOriginalRecovery(account,privateCipher);
      const url=URL.createObjectURL(new Blob([text],{type:'application/json'}));
      const link=document.createElement('a');link.href=url;
      link.download=`sabha-original-recovery-${new Date().toISOString().slice(0,10)}.json`;
      document.body.appendChild(link);link.click();link.remove();
      setTimeout(()=>URL.revokeObjectURL(url),30_000);
      transferMessage.textContent='Encrypted original recovery download started. Keep it private and store your passphrase separately.';
    }catch(err){transferMessage.textContent=syncError(err);}
    finally{exportButton.disabled=false;}
  });
  const importInput=overlay.querySelector<HTMLInputElement>('[data-import-original]')!;
  importInput.addEventListener('change',async()=>{
    const file=importInput.files?.[0];if(!file)return;
    importInput.disabled=true;transferMessage.textContent='Verifying the entire encrypted file before importing any recovery copy…';
    try{
      if(!cipher||!userId)throw new Error('Unlock private sync before importing a recovery file.');
      if(file.size>200_000_000)throw new Error('Encrypted recovery file exceeds the 200 MB safety limit.');
      const count=await importOriginalRecovery(userId,cipher,await file.text());
      transferMessage.textContent=`Imported and verified ${count} encrypted recovery copies. Active originals were NOT changed. Close and reopen Recovery copies to inspect them.`;
    }catch(err){transferMessage.textContent=syncError(err);}
    finally{importInput.value='';importInput.disabled=false;}
  });
  if(!copies.length)list.textContent='No recovery copies on this device yet.';
  for(const copy of copies.slice(0,60)){
    const item=document.createElement('div');item.className='sync-review-item';
    const name=document.createElement('strong');name.textContent=`${labels[copy.slot]} · ${copy.source}`;
    const date=document.createElement('small');date.textContent=new Date(copy.savedAt).toLocaleString();
    const button=document.createElement('button');button.textContent='Restore this copy';
    button.addEventListener('click',async()=>{
      if(!cipher)return;
      if(currentRouteId()===routeForSlot[copy.slot]){overlay.querySelector<HTMLElement>('.sync-error')!.textContent='Leave this original app before restoring it.';return;}
      if(!confirm(`Restore the saved ${copy.source} version of ${labels[copy.slot]}? Current local data will first be archived in encrypted form.`))return;
      button.disabled=true;
      try{
        const restored=await cipher.decrypt(copy.slot,copy.cipher);
        const current=snapshot(copy.slot,localStorage), before=await digest(current);
        await archiveVerifiedOriginals(userId,copy.slot,cipher,current);
        if(await digest(snapshot(copy.slot,localStorage))!==before)
          throw new Error('Original app changed while archiving. Nothing was intentionally overwritten.');
        applySnapshot(copy.slot,restored,localStorage);
        if(await digest(snapshot(copy.slot,localStorage))!==await digest(restored))
          throw new Error('Restored original-app copy could not be verified. Encrypted backups were retained.');
        overlay.remove();await syncOriginals();
      }catch(err){overlay.querySelector<HTMLElement>('.sync-error')!.textContent=err instanceof Error?err.message:'Restore failed.';button.disabled=false;}
    });item.append(name,date,button);list.appendChild(item);
  }
  overlay.querySelector<HTMLButtonElement>('[data-close]')!.addEventListener('click',()=>overlay.remove());
}
export class UnsavedSuiteError extends Error {
  constructor(){super('Sabha suite changes could not be saved. Sign-out was refused even with a force option; keep this tab open, free browser storage, and retry.');}
}
export function flushSuiteOrThrow():void {
  const detail={failed:false};
  window.dispatchEvent(new CustomEvent('sabha:flush-before-signout',{detail}));
  if(detail.failed)throw new UnsavedSuiteError();
}
export async function prepareLogoutVault():Promise<PreparedVault|undefined> {
  if (!cipher || !userId) return undefined; // Never clear without the unlock passphrase.
  flushSuiteOrThrow();
  return prepareLocalVault(userId,cipher,localStorage);
}
export async function finishLogoutVault(prepared:PreparedVault|undefined):Promise<boolean> {
  if(!prepared)return true;
  // A second tab or browser eviction may have changed the IndexedDB record
  // between preparation and sign-out. Never clear plaintext in that case.
  const stored=await savedVault(prepared.account);
  if(!stored||stored.encrypted.salt!==prepared.encrypted.salt||
     stored.encrypted.nonce!==prepared.encrypted.nonce||
     stored.encrypted.ciphertext!==prepared.encrypted.ciphertext)return false;
  return clearPreparedVault(prepared,localStorage);
}
export function lockEncryptedSync():void {
  signingOut=false;
  pageUnsubscribe?.();pageUnsubscribe=null;pageStore=null;pageConflictDates=[];
  if(pageTimer)clearTimeout(pageTimer);pageTimer=null;
  setPageStatus(pageSyncConfigured?'Page sync locked':'Device only');
  cipher?.clear();cipher=null;userId='';if(timer)clearTimeout(timer);timer=null;
  if(poll)clearInterval(poll);poll=null;setStatus('Sync locked');
}
export function setupEncryptedSync(continueIntoSabha:()=>void):void {
  if (!enabled) {continueIntoSabha();return;}
  // If returning to the same live session, keep the in-memory passphrase only.
  if (cipher && userId) {continueIntoSabha();return;}
  const overlay=document.createElement('div');overlay.className='sync-unlock sync-unlock-entry';
  overlay.innerHTML=`<div class="sync-unlock-card" data-sync-biometric-policy="device-local-v1" role="dialog" aria-modal="true" aria-labelledby="sync-unlock-heading"><span class="sync-eyebrow">SABHA · PRIVATE SYNC</span>
    <h1 id="sync-unlock-heading">Unlock your space.</h1><p class="sync-intro">Your originals stay encrypted. Unlock with this phone or use your private-sync passphrase.</p>
    ${Capacitor.getPlatform()==='android'?'<button id="sync-biometric-unlock" type="button" hidden>Unlock with fingerprint</button>':''}
    <div class="sync-manual"><span class="sync-manual-heading">Private-sync passphrase</span>
    <form id="sync-unlock-form" novalidate>
      <label for="sync-pass">Passphrase <input id="sync-pass" type="password" autocomplete="off" enterkeyhint="go" minlength="12" placeholder="Enter your passphrase"></label>
      <div id="sync-repeat-wrap" hidden><label for="sync-repeat">Repeat new passphrase <input id="sync-repeat" type="password" autocomplete="off" enterkeyhint="go"></label></div>
      ${Capacitor.getPlatform()==='android'?'<label class="sync-remember"><input id="sync-biometric-remember" type="checkbox"> Save on this phone for future fingerprint unlock</label>':''}
      <button id="sync-unlock-button" type="submit" disabled>Continue with passphrase</button>
    </form></div>
    <p class="sync-error" role="status" aria-live="polite"></p>
    <div class="sync-quiet-actions">${Capacitor.getPlatform()==='android'?'<button id="sync-biometric-forget" type="button" hidden>Remove saved fingerprint unlock</button>':''}<button id="sync-unlock-signout" type="button">Sign out</button></div>
    <small>This is separate from your account password. Keep the same passphrase on your other devices; losing it means your encrypted cloud copy cannot be recovered. A fingerprint unlock on this phone never records a ritual punch.</small></div>`;
  document.body.appendChild(overlay);
  const message=(text:string)=>{const el=overlay.querySelector<HTMLElement>('.sync-error');if(el)el.textContent=text;};
  message('Checking your account…');
  const button=overlay.querySelector<HTMLButtonElement>('#sync-unlock-button')!;
  const form=overlay.querySelector<HTMLFormElement>('#sync-unlock-form')!;
  const passInput=overlay.querySelector<HTMLInputElement>('#sync-pass')!;
  const repeatInput=overlay.querySelector<HTMLInputElement>('#sync-repeat')!;
  const repeat=overlay.querySelector<HTMLElement>('#sync-repeat-wrap')!;
  let ready=false,unlockBusy=false;
  // Some phone IMEs emit a key without the browser's implicit form submit.
  // Both keyboard and button must enter through exactly one guarded form action.
  form.addEventListener('keydown',event=>{
    const input=event.target;
    if(event.key!=='Enter'||event.isComposing||!(input instanceof HTMLInputElement)||
      (input!==passInput && input!==repeatInput))return;
    event.preventDefault();
    if(!ready||unlockBusy)return;
    if(input===passInput && fresh && !repeatInput.value){repeatInput.focus();return;}
    form.requestSubmit(button);
  });
  overlay.querySelector<HTMLButtonElement>('#sync-unlock-signout')!.addEventListener('click',async()=>{
    if(!client||unlockBusy)return;
    if(Object.keys(protectedValues(localStorage)).length && !window.confirm('Private sync is locked. Signing out now will leave original-app entries readable in this browser. Sign out anyway?'))return;
    const logout=overlay.querySelector<HTMLButtonElement>('#sync-unlock-signout')!;
    logout.disabled=true;message('Signing out…');
    const {error}=await client.auth.signOut({scope:'local'});
    if(error){logout.disabled=false;message(`Could not sign out: ${error.message}`);return;}
    stopAuto();lockEncryptedSync();overlay.remove();window.dispatchEvent(new Event('sabha:sync-unlock-signed-out'));
  });
  let fresh=false;
  let preparedBiometric:Awaited<ReturnType<typeof prepareBiometricSyncUnlock>>|null=null;
  let autoAttempted=false;
  const bioButton=overlay.querySelector<HTMLButtonElement>('#sync-biometric-unlock');
  const forgetButton=overlay.querySelector<HTMLButtonElement>('#sync-biometric-forget');
  const stopAuto=()=>{
    document.removeEventListener('visibilitychange',tryAuto);
    window.removeEventListener('focus',tryAuto);
  };
  const tryAuto=()=>{
    if(!overlay.isConnected){stopAuto();return;}
    if(autoAttempted||!ready||fresh||!preparedBiometric?.saved||unlockBusy||document.hidden)return;
    // A person already typing chose the manual route; do not interrupt them.
    if(passInput.value||document.activeElement===passInput){autoAttempted=true;stopAuto();return;}
    autoAttempted=true;stopAuto();void runBiometric();
  };
  const runBiometric=async()=>{
    if(!ready||fresh||unlockBusy||!preparedBiometric?.saved||!overlay.isConnected)return;
    unlockBusy=true;button.disabled=true;if(bioButton)bioButton.disabled=true;
    message('Confirm your fingerprint on this phone. Cancel to use your passphrase.');
    let pass:string|null=null;
    try{pass=await preparedBiometric.unlock();}
    catch(err){if(overlay.isConnected)message(`Fingerprint unlock failed: ${syncError(err)} Use your passphrase or try again.`);}
    finally{unlockBusy=false;if(overlay.isConnected){button.disabled=false;if(bioButton)bioButton.disabled=false;}}
    if(pass!==null&&overlay.isConnected){
      if(document.hidden||passInput.value){
        message('Your passphrase entry was kept. Continue manually, or tap fingerprint to try again.');return;
      }
      passInput.value=pass;
      // Reuse the exact manual decrypt/restore/conflict pipeline. A fingerprint
      // alone never opens originals or writes a ritual receipt.
      form.requestSubmit(button);
    }
  };
  document.addEventListener('visibilitychange',tryAuto);
  window.addEventListener('focus',tryAuto);
  bioButton?.addEventListener('click',()=>{autoAttempted=true;stopAuto();void runBiometric();});
  forgetButton?.addEventListener('click',async()=>{
    if(unlockBusy||!window.confirm('Remove the saved fingerprint unlock from this phone? Your manual passphrase will still work.'))return;
    try{await forgetBiometricSyncUnlock();
      autoAttempted=true;stopAuto();preparedBiometric=null;
      if(bioButton)bioButton.hidden=true;
      if(forgetButton)forgetButton.hidden=true;
      delete overlay.dataset.hasBiometric;
      message('Saved fingerprint unlock removed. Use your private-sync passphrase.');
    }catch(err){message(syncError(err));}
  });
  void (async()=>{
    if (!client) throw new Error('No online account');
    if(Capacitor.getPlatform()==='android'){
      preparedBiometric=await prepareBiometricSyncUnlock();
      userId=preparedBiometric.accountId;
    }else{
      const {data,error}=await client.auth.getUser();
      if(error||!data.user)throw new Error('Account could not be verified online');
      userId=data.user.id;
    }
    const owner=localStorage.getItem(OWNER);
    if(owner && owner!==userId) throw new Error('This device has original-app data from another account. Do not mix accounts on the same local storage.');
    const rows=await getRows();fresh=rows.size===0;repeat.hidden=!fresh;
    passInput.enterKeyHint=fresh?'next':'go';
    if(!overlay.isConnected){stopAuto();return;}
    ready=true;button.disabled=false;
    message('');
    if(preparedBiometric?.saved&&!fresh){
      overlay.dataset.hasBiometric='true';
      if(bioButton)bioButton.hidden=false;
      if(forgetButton)forgetButton.hidden=false;
      tryAuto();
    }else stopAuto();
    if(fresh) message('First device: choose a new private-sync passphrase and keep it safe.');
  })().catch(e=>{stopAuto();button.disabled=true;message(`Cannot unlock sync: ${syncError(e)}`);});
  form.addEventListener('submit',async event=>{
    event.preventDefault(); // Never navigate/reload, including a second Enter while busy.
    if(!ready||unlockBusy||!userId)return;
    const pass=passInput.value;
    if(pass.length<12) {message('Use a passphrase of at least 12 characters.');return;}
    if(fresh && pass!==repeatInput.value){message('Passphrases do not match.');return;}
    autoAttempted=true;stopAuto();
    unlockBusy=true;button.disabled=true;message('Checking your encrypted data…');
    const proposed=new PrivateCipher(pass);
    try {
      const rows=await getRows();
      const first=rows.values().next().value as RemoteRow|undefined;
      if(first) await proposed.decrypt(first.slot,first);
      // Restore any verified, encrypted device copy BEFORE cloud comparison or
      // loading the dashboard store. Never overwrite independently edited data.
      await restoreLocalVault(userId,proposed,localStorage);
      cipher=proposed;
      await syncOriginals();
      if(conflict.length) {stopAuto();overlay.remove();reviewSyncConflicts(()=>{localStorage.setItem(OWNER,userId);attach();continueIntoSabha();});return;}
      if(status.startsWith('Sync paused:')) throw new Error(status);
      localStorage.setItem(OWNER,userId);
      let saveWarning='';
      if(overlay.querySelector<HTMLInputElement>('#sync-biometric-remember')?.checked){
        try{await saveBiometricSyncUnlock(pass);}
        catch(err){saveWarning=`Private sync opened, but biometric saving failed: ${syncError(err)} Use your passphrase next time.`;}
      }
      passInput.value='';repeatInput.value='';
      stopAuto();overlay.remove();attach();continueIntoSabha();
      if(saveWarning)window.alert(saveWarning);
    } catch(e) { proposed.clear();cipher=null;passInput.value='';repeatInput.value='';message(syncError(e)); }
    finally {unlockBusy=false;if(overlay.isConnected)button.disabled=false;}
  });
}
