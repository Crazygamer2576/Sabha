import type { Store } from '../core/store';
import type { SabhaData } from '../core/types';
import { type Cipher, PrivateCipher, validPageDay } from './sync-crypto';
import { savePageRescue } from './page-rescue';

export interface EncryptedPagesRow extends Cipher { version:number; }
export interface PagesTransport {
  get():Promise<EncryptedPagesRow|null>;
  put(expected:number, payload:Cipher):Promise<number>;
}
const own=(o:Record<string,number>,key:string)=>Object.prototype.hasOwnProperty.call(o,key);
const same=(a:Record<string,number>,b:Record<string,number>)=>JSON.stringify(a)===JSON.stringify(b);
const ordered=(o:Record<string,number>)=>Object.fromEntries(Object.entries(o).sort(([a],[b])=>a.localeCompare(b)));
export function reportedPages(sabha:SabhaData):Record<string,number> {
  const result:Record<string,number>={};
  for(const [date,record] of Object.entries(sabha.days)){
    if(!Object.prototype.hasOwnProperty.call(record,'pages'))continue;
    if(!validPageDay(date,record.pages))throw new Error(`Invalid saved page report for ${date}; no values were synced or removed.`);
    result[date]=record.pages!;
  }
  return ordered(result);
}
export class PageConflictError extends Error {
  constructor(readonly dates:string[]){super(`Page report conflict on ${dates.join(', ')}; neither copy was overwritten.`);this.name='PageConflictError';}
}
export interface PageMerge {days:Record<string,number>;conflicts:string[];}
/** Three-way merge; a missing key does NOT mean delete (lost device storage is common). */
export function mergePages(base:Record<string,number>, local:Record<string,number>, remote:Record<string,number>):PageMerge {
  const days:Record<string,number>={},conflicts:string[]=[];
  for(const date of [...new Set([...Object.keys(base),...Object.keys(local),...Object.keys(remote)])].sort()){
    const before=base[date];
    const here=own(local,date)?local[date]:before;
    const there=own(remote,date)?remote[date]:before;
    if(here===there){if(here!==undefined)days[date]=here;}
    else if(here===before){if(there!==undefined)days[date]=there;}
    else if(there===before){if(here!==undefined)days[date]=here;}
    else conflicts.push(date); // Keep both copies untouched until explicitly reviewed.
  }
  return {days,conflicts};
}
function validMap(value:unknown):value is Record<string,number> {
  return !!value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).length<=10000&&
    Object.entries(value).every(([day,pages])=>validPageDay(day,pages));
}
/**
 * Passphrase-encrypted, per-account page reports. Returns a pause reason rather
 * than choosing between concurrent edits to the same date. The remote row and
 * this device's suite store remain untouched on conflicts/failed verification.
 */
export async function syncEncryptedPages(account:string, cipher:PrivateCipher, store:Store, remote:PagesTransport):Promise<{count:number}> {
  const local=reportedPages(store.current.sabha);
  // A background timer can run even after a Home page-save attempt failed.
  // Do not fetch or upload cloud data from an unsaved in-memory suite.
  if(!store.flush())throw new Error('Page reports could not be saved on this device. No cloud page write was attempted; retry the local save or download the in-memory data.');
  const meta=store.current.sabha.pagesSync;
  if(meta&&(!Number.isInteger(meta.version)||meta.version<1||!validMap(meta.days)))
    throw new Error('Local page sync baseline is damaged; no values were overwritten.');
  const row=await remote.get();
  if(!row){
    if(meta)throw new Error('Encrypted page row vanished from the server; both local and saved baselines were preserved.');
    if(!Object.keys(local).length)return {count:0};
    const encrypted=await cipher.encryptPages(account,local);
    if(!same(reportedPages(store.current.sabha),local))throw new Error('Pages changed during upload; retry.');
    if(!store.flush())throw new Error('Page reports were not saved locally; no cloud page write was attempted.');
    const version=await remote.put(0,encrypted);
    if(version!==1)throw new Error('Page server did not confirm the expected first version.');
    const applied=store.update(d=>{d.sabha.pagesSync={version,days:local};});
    if(!applied||!store.flush())throw new Error('Page upload succeeded, but saving the local acknowledgement failed. The online encrypted copy remains; retry before signing out.');
    return {count:Object.keys(local).length};
  }
  if(!Number.isInteger(row.version)||row.version<1||meta&&row.version<meta.version)
    throw new Error('Encrypted page version is invalid or rolled back; no local pages were changed.');
  const online=ordered(await cipher.decryptPages(account,row));
  const base=meta?.days??{};
  if(meta&&meta.version===row.version&&!same(ordered(base),online))
    throw new Error('Encrypted page row changed without a version update; neither copy was overwritten.');
  const result=mergePages(base,local,online);
  if(result.conflicts.length)throw new PageConflictError(result.conflicts);
  if(!same(reportedPages(store.current.sabha),local))throw new Error('Pages changed during download; retry.');
  const needsUpload=!same(result.days,online);
  const willReplaceLocal=!same(result.days,local);
  // Ordinary (non-conflicting) pulls and independent-edit merges can replace a
  // prior page count, or advance the online row past its old value. Preserve
  // BOTH verified encrypted copies before either side changes. If device
  // rescue storage fails, leave local and cloud untouched rather than silently
  // treating a normal merge as less important than a conflict review.
  if(needsUpload||willReplaceLocal){
    if(!store.flush())throw new Error('Page reports could not be saved before archiving both sync copies. No online page write was attempted.');
    await savePageRescue(account,cipher,[
      {source:'this device',days:local},
      {source:'online copy',days:online,cipher:{salt:row.salt,nonce:row.nonce,ciphertext:row.ciphertext}},
    ]);
    if(!same(reportedPages(store.current.sabha),local))
      throw new Error('Pages changed while archiving both sync copies; retry without replacing either copy.');
  }
  let version=row.version;
  if(needsUpload){
    const encrypted=await cipher.encryptPages(account,result.days);
    if(!same(reportedPages(store.current.sabha),local))throw new Error('Pages changed before cloud upload; retry without replacing either copy.');
    if(!store.flush())throw new Error('Page reports were not saved locally; no cloud page write was attempted.');
    version=await remote.put(row.version,encrypted);
  }
  if(!Number.isInteger(version)||version!==(needsUpload?row.version+1:row.version))
    throw new Error('Page server did not confirm the expected version.');
  // A network response can arrive after another local edit. Never replace it.
  if(!same(reportedPages(store.current.sabha),local))throw new Error('Pages changed during sync; remote copy was retained, retry to reconcile.');
  const applied=store.update(d=>{
    for(const [date,pages] of Object.entries(result.days)){
      (d.sabha.days[date]??={}).pages=pages;
      if(!d.sabha.startedOn||date<d.sabha.startedOn)d.sabha.startedOn=date;
    }
    d.sabha.pagesSync={version,days:result.days};
  });
  if(!applied||!store.flush())throw new Error('Page sync succeeded, but saving the local result failed. The online encrypted copy remains; retry before signing out.');
  return {count:Object.keys(result.days).length};
}

export interface PageConflictReview {
  dates:string[];
  local:Record<string,number>;
  online:Record<string,number>;
  base:Record<string,number>;
  baseVersion:number|undefined;
  row:EncryptedPagesRow;
}
const rowEqual=(a:EncryptedPagesRow,b:EncryptedPagesRow)=>
  a.version===b.version&&a.salt===b.salt&&a.nonce===b.nonce&&a.ciphertext===b.ciphertext;
/** Freshly inspect both copies. Showing a review does not mutate either one. */
export async function inspectPageConflict(
  account:string,cipher:PrivateCipher,store:Store,remote:PagesTransport,
):Promise<PageConflictReview> {
  const local=reportedPages(store.current.sabha),meta=store.current.sabha.pagesSync;
  if(meta&&(!Number.isInteger(meta.version)||meta.version<1||!validMap(meta.days)))
    throw new Error('Local page sync baseline is damaged. Neither copy was changed.');
  const row=await remote.get();
  if(!row||!Number.isInteger(row.version)||row.version<1||meta&&row.version<meta.version)
    throw new Error('Online page copy is missing or has rolled back. Neither copy was changed.');
  const online=ordered(await cipher.decryptPages(account,row));
  const base=ordered(meta?.days??{});
  if(meta&&meta.version===row.version&&!same(base,online))
    throw new Error('Online page copy changed without a version update. Neither copy was changed.');
  const {conflicts}=mergePages(base,local,online);
  if(!conflicts.length)throw new Error('The page conflict has changed or cleared. Retry page sync instead.');
  return {dates:conflicts,local,online,base,baseVersion:meta?.version,row};
}
/** Preserve both encrypted copies, then apply ALL user choices atomically with CAS. */
export async function resolvePageConflict(
  account:string,cipher:PrivateCipher,store:Store,remote:PagesTransport,
  review:PageConflictReview,choices:Record<string,'local'|'remote'>,
):Promise<number> {
  if(!review.dates.length||Object.keys(choices).length!==review.dates.length||
    review.dates.some(day=>!['local','remote'].includes(choices[day]!)))
    throw new Error('Choose one version for every conflicting date before continuing.');
  // Re-read the LIVE baseline each time; capturing an old object would miss
  // a sync or another review changing pagesSync while this modal is open.
  const unchanged=()=>{
    const meta=store.current.sabha.pagesSync;
    return same(reportedPages(store.current.sabha),review.local)&&
      meta?.version===review.baseVersion&&same(ordered(meta?.days??{}),review.base);
  };
  if(!unchanged())throw new Error('Local page data changed during review. No version was replaced; reopen the review.');
  if(!store.flush())throw new Error('Local page data could not be saved before conflict review. Neither copy was replaced.');
  const currentRow=await remote.get();
  if(!currentRow||!rowEqual(currentRow,review.row))
    throw new Error('Online page data changed during review. No version was replaced; reopen the review.');
  const {days:merged,conflicts}=mergePages(review.base,review.local,review.online);
  if(JSON.stringify(conflicts)!==JSON.stringify(review.dates))
    throw new Error('Page conflict changed during review. No version was replaced.');
  for(const day of review.dates)merged[day]=(choices[day]==='local'?review.local:review.online)[day]!;
  const selected=ordered(merged);
  // The local copy and the exact encrypted online copy are both persisted and
  // verified ON THIS DEVICE first. If IndexedDB is unavailable, fail closed.
  await savePageRescue(account,cipher,[
    {source:'this device',days:review.local},
    {source:'online copy',days:review.online,cipher:review.row},
  ]);
  if(!unchanged())throw new Error('Local page data changed while saving recovery copies. Neither version was replaced.');
  const needsUpload=!same(selected,review.online);
  let version=review.row.version;
  if(needsUpload){
    const encrypted=await cipher.encryptPages(account,selected);
    if(!unchanged()||!store.flush())throw new Error('Local page data changed or could not be saved before the conflict upload. Both recovery copies remain; no online change was attempted.');
    version=await remote.put(review.row.version,encrypted);
    if(version!==review.row.version+1)throw new Error('Online page server did not confirm the expected version; recovery copies were kept.');
  }else{
    const verified=await remote.get();
    if(!verified||!rowEqual(verified,review.row))throw new Error('Online page changed while reviewing. Recovery copies were kept; retry.');
  }
  if(!unchanged())throw new Error('Local page data changed while saving the choice. Both encrypted recovery copies remain; retry to reconcile.');
  const applied=store.update(data=>{
    for(const [day,pages] of Object.entries(selected)){
      (data.sabha.days[day]??={}).pages=pages;
      if(!data.sabha.startedOn||day<data.sabha.startedOn)data.sabha.startedOn=day;
    }
    data.sabha.pagesSync={version,days:selected};
  });
  if(!applied||!store.flush())throw new Error('The chosen page copy reached the server, but local storage failed. Recovery copies were saved; retry before signing out.');
  return version;
}
/** Restoring a rescue copy archives current pages first and never deletes days. */
export async function restorePageRescue(
  account:string,cipher:PrivateCipher,store:Store,copy:Cipher,
):Promise<void> {
  const restored=ordered(await cipher.decryptPages(account,copy));
  const current=reportedPages(store.current.sabha);
  if(!store.flush())throw new Error('Current pages could not be saved locally; no recovery copy was activated. Retry local save first.');
  await savePageRescue(account,cipher,[{source:'this device',days:current}]);
  if(!same(reportedPages(store.current.sabha),current))throw new Error('Local pages changed during recovery. Nothing was replaced.');
  const applied=store.update(data=>{
    for(const [day,pages] of Object.entries(restored)){
      (data.sabha.days[day]??={}).pages=pages;
      if(!data.sabha.startedOn||day<data.sabha.startedOn)data.sabha.startedOn=day;
    }
  });
  if(!applied||!store.flush())throw new Error('Restored pages are in memory but could not be saved locally. Both encrypted backups remain; do not close this tab.');
}
