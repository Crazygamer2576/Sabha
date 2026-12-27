import { describe,it,expect } from 'vitest';
import 'fake-indexeddb/auto';
import { webcrypto } from 'node:crypto';
import { Store } from '../src/core/store';
import { MemoryStorage } from '../src/core/migrate';
import { emptyData } from '../src/core/types';
import { PrivateCipher, type Cipher } from '../src/ritual/sync-crypto';
import { mergePages, reportedPages, syncEncryptedPages, inspectPageConflict, resolvePageConflict, restorePageRescue, type EncryptedPagesRow, type PagesTransport } from '../src/ritual/page-sync';
import { listPageRescue } from '../src/ritual/page-rescue';
Object.defineProperty(globalThis,'crypto',{value:webcrypto,configurable:true});
const account='demo-account-id';
const create=()=>new Store(new MemoryStorage(),emptyData());
function backend():PagesTransport & {row:EncryptedPagesRow|null} {
 return {row:null,async get(){return this.row?structuredClone(this.row):null;},async put(expected:number,cipher:Cipher){
  const old=this.row?.version??0;
  if(old!==expected)throw new Error('PAGES_SYNC_CONFLICT');
  const version=old+1;this.row={...cipher,version};return version;
 }};
}
const set=(store:Store,day:string,pages:number)=>store.update(d=>{(d.sabha.days[day]??={}).pages=pages;});

describe('encrypted self-reported physical pages sync (not enforcement)',()=>{
 it('never contacts the cloud when a background retry sees unsaved in-memory pages',async()=>{
  const values=new Map<string,string>();let quota=false,reads=0,writes=0;
  const storage={getItem:(k:string)=>values.get(k)??null,
    setItem:(k:string,v:string)=>{if(quota&&k==='sadhana::suite::v1')throw new DOMException('Quota full','QuotaExceededError');values.set(k,v);},
    removeItem:(k:string)=>{values.delete(k);}};
  const store=new Store(storage,emptyData()),cipher=new PrivateCipher('separate private page test passphrase 2026!');
  const remote:PagesTransport={async get(){reads++;return null;},async put(){writes++;return 1;}};
  try{
   expect(store.flush()).toBe(true);
   set(store,'2026-10-26',50);quota=true;
   await expect(syncEncryptedPages(account,cipher,store,remote)).rejects.toThrow('could not be saved on this device');
   expect({reads,writes}).toEqual({reads:0,writes:0});
   expect(store.current.sabha.days['2026-10-26']?.pages).toBe(50);
   expect(JSON.parse(values.get('sadhana::suite::v1')!).sabha.days['2026-10-26']).toBeUndefined();
   quota=false;
   await syncEncryptedPages(account,cipher,store,remote);
   expect({reads,writes}).toEqual({reads:1,writes:1});
  }finally{cipher.clear();}
 });
 it('archives both encrypted copies before an ordinary remote pull, and fails closed if rescue storage is unavailable',async()=>{
  const id='page-ordinary-pull-rescue-01',c=new PrivateCipher('private ordinary pull rescue passphrase');
  const first=create(),second=create(),remote=backend();
  try {
   set(first,'2026-10-26',50);
   await syncEncryptedPages(id,c,first,remote);
   const savedRow=structuredClone(remote.row),previous=globalThis.indexedDB;
   try {
    Object.defineProperty(globalThis,'indexedDB',{value:undefined,configurable:true});
    await expect(syncEncryptedPages(id,c,second,remote)).rejects.toThrow();
    expect(reportedPages(second.current.sabha)).toEqual({});
    expect(remote.row).toEqual(savedRow);
   }finally{Object.defineProperty(globalThis,'indexedDB',{value:previous,configurable:true});}
   await syncEncryptedPages(id,c,second,remote);
   expect(reportedPages(second.current.sabha)).toEqual({'2026-10-26':50});
   const copies=await listPageRescue(id);
   expect(copies).toHaveLength(2);
   expect(await c.decryptPages(id,copies.find(x=>x.source==='this device')!.cipher)).toEqual({});
   expect(await c.decryptPages(id,copies.find(x=>x.source==='online copy')!.cipher)).toEqual({'2026-10-26':50});
   expect(JSON.stringify(copies)).not.toContain('"2026-10-26":50');
  }finally{c.clear();}
 });
 it('encrypts and merges two devices without replacing other suite or ritual data',async()=>{
  const cipher=new PrivateCipher('separate passphrase 2026 for pages');
  const a=create(),b=create(),remote=backend();
  a.update(d=>{d.sabha.days['2026-10-26']={pages:50,punchAt:'2026-10-25T23:59:00Z'};});
  expect(await syncEncryptedPages(account,cipher,a,remote)).toEqual({count:1});
  expect(remote.row!.ciphertext).not.toContain('2026-10-26');
  expect(remote.row!.ciphertext).not.toContain('"pages"');
  await syncEncryptedPages(account,cipher,b,remote);
  expect(b.current.sabha.days['2026-10-26']?.pages).toBe(50);
  set(b,'2026-10-27',25);
  await syncEncryptedPages(account,cipher,b,remote);
  await syncEncryptedPages(account,cipher,a,remote);
  expect(reportedPages(a.current.sabha)).toEqual({'2026-10-26':50,'2026-10-27':25});
  expect(a.current.sabha.days['2026-10-26']?.punchAt).toBe('2026-10-25T23:59:00Z');
  cipher.clear();
 });
 it('safely merges independent edits, but pauses divergent same-day edits',async()=>{
  const c=new PrivateCipher('account sync passphrase 2026!');
  const a=create(),b=create(),remote=backend();
  set(a,'2026-10-26',10);await syncEncryptedPages(account,c,a,remote);
  await syncEncryptedPages(account,c,b,remote);
  set(a,'2026-10-27',30);set(b,'2026-10-28',40);
  await syncEncryptedPages(account,c,a,remote);
  await syncEncryptedPages(account,c,b,remote);
  await syncEncryptedPages(account,c,a,remote);
  expect(reportedPages(a.current.sabha)).toEqual({'2026-10-26':10,'2026-10-27':30,'2026-10-28':40});
  set(a,'2026-10-26',15);set(b,'2026-10-26',20);
  await syncEncryptedPages(account,c,a,remote);
  const before=structuredClone(b.current.sabha), online=structuredClone(remote.row);
  await expect(syncEncryptedPages(account,c,b,remote)).rejects.toThrow('Page report conflict on 2026-10-26');
  expect(b.current.sabha).toEqual(before);
  expect(remote.row).toEqual(online);
  c.clear();
 });
 it('rejects a conflict choice if its live page baseline changed or its tab froze',async()=>{
  const id='page-review-stale-baseline-01',cipher=new PrivateCipher('stale review safe passphrase 2026!');
  const a=create(),b=create(),remote=backend();
  try{
   set(a,'2026-10-26',10);await syncEncryptedPages(id,cipher,a,remote);
   await syncEncryptedPages(id,cipher,b,remote);
   set(a,'2026-10-26',15);await syncEncryptedPages(id,cipher,a,remote);
   set(b,'2026-10-26',20);
   const review=await inspectPageConflict(id,cipher,b,remote);
   const rescueBefore= (await listPageRescue(id)).length;
   const old=structuredClone(remote.row);
   b.update(d=>{d.sabha.pagesSync={version:review.baseVersion!+1,days:review.base};});
   await expect(resolvePageConflict(id,cipher,b,remote,review,{'2026-10-26':'local'})).rejects.toThrow('changed during review');
   expect(remote.row).toEqual(old);
   expect(await listPageRescue(id)).toHaveLength(rescueBefore);
   b.update(d=>{d.sabha.pagesSync={version:review.baseVersion!,days:review.base};});
   b.flush();b.freeze();
   await expect(resolvePageConflict(id,cipher,b,remote,review,{'2026-10-26':'local'})).rejects.toThrow('could not be saved before conflict review');
   expect(remote.row).toEqual(old);
  }finally{cipher.clear();}
 });
 it('saves and verifies BOTH encrypted copies before a chosen conflict resolution; restore archives again',async()=>{
  const id='page-conflict-account-01',c=new PrivateCipher('separate private page passphrase 2026!');
  const a=create(),b=create(),remote=backend();
  set(a,'2026-10-26',10);await syncEncryptedPages(id,c,a,remote);
  await syncEncryptedPages(id,c,b,remote);
  set(a,'2026-10-26',15);await syncEncryptedPages(id,c,a,remote);
  set(b,'2026-10-26',20);
  const review=await inspectPageConflict(id,c,b,remote);
  const rescueBefore=(await listPageRescue(id)).length;
  expect(review.dates).toEqual(['2026-10-26']);
  await expect(resolvePageConflict(id,c,b,remote,review,{})).rejects.toThrow('Choose one version');
  expect(await listPageRescue(id)).toHaveLength(rescueBefore);
  expect(await resolvePageConflict(id,c,b,remote,review,{'2026-10-26':'local'})).toBe(3);
  expect(b.current.sabha.days['2026-10-26']?.pages).toBe(20);
  expect((await c.decryptPages(id,remote.row!))['2026-10-26']).toBe(20);
  const copies=await listPageRescue(id);
  expect(copies).toHaveLength(rescueBefore+2);
  expect(JSON.stringify(copies)).not.toContain('"2026-10-26":15');
  const previousOnline=copies.find(x=>x.source==='online copy')!;
  expect(await c.decryptPages(id,previousOnline.cipher)).toEqual({'2026-10-26':15});
  await restorePageRescue(id,c,b,previousOnline.cipher);
  expect(b.current.sabha.days['2026-10-26']?.pages).toBe(15);
  expect(await listPageRescue(id)).toHaveLength(rescueBefore+3); // New archive of chosen local count 20.
  await syncEncryptedPages(id,c,b,remote);
  expect((await c.decryptPages(id,remote.row!))['2026-10-26']).toBe(15);
  c.clear();
 });
 it('fails closed if encrypted rescue storage is unavailable, preserving remote and local',async()=>{
  const id='page-conflict-account-02',c=new PrivateCipher('private rescue cannot open 2026!');
  const a=create(),b=create(),remote=backend();
  set(a,'2026-10-26',5);await syncEncryptedPages(id,c,a,remote);
  await syncEncryptedPages(id,c,b,remote);
  set(a,'2026-10-26',8);await syncEncryptedPages(id,c,a,remote);
  set(b,'2026-10-26',9);
  const review=await inspectPageConflict(id,c,b,remote);
  const previous=globalThis.indexedDB,row=structuredClone(remote.row);
  try{
   Object.defineProperty(globalThis,'indexedDB',{value:undefined,configurable:true});
   await expect(resolvePageConflict(id,c,b,remote,review,{'2026-10-26':'remote'})).rejects.toThrow();
   expect(remote.row).toEqual(row);
   expect(b.current.sabha.days['2026-10-26']?.pages).toBe(9);
  }finally{Object.defineProperty(globalThis,'indexedDB',{value:previous,configurable:true});c.clear();}
 });
 it('never deletes local entries if device or remote keys disappear',()=>{
  expect(mergePages({'2026-10-26':50},{},{'2026-10-26':50}).days).toEqual({'2026-10-26':50});
  expect(mergePages({'2026-10-26':50},{'2026-10-26':50},{}).days).toEqual({'2026-10-26':50});
 });
 it('rejects wrong account/passphrase, invalid dates, and a vanished server row without overwriting',async()=>{
  const c=new PrivateCipher('long passphrase for private pages');
  const a=create(),remote=backend();set(a,'2026-10-26',37);
  await syncEncryptedPages(account,c,a,remote);
  const wrong=create(), before=structuredClone(wrong.current.sabha);
  await expect(syncEncryptedPages('another-account',c,wrong,remote)).rejects.toThrow('could not be decrypted');
  await expect(syncEncryptedPages(account,new PrivateCipher('another passphrase 2026'),wrong,remote)).rejects.toThrow('could not be decrypted');
  expect(wrong.current.sabha).toEqual(before);
  remote.row=null;
  await expect(syncEncryptedPages(account,c,a,remote)).rejects.toThrow('row vanished');
  expect(a.current.sabha.days['2026-10-26']?.pages).toBe(37);
  set(a,'2026-02-30',10);
  await expect(syncEncryptedPages(account,c,a,remote)).rejects.toThrow('Invalid saved page report');
  c.clear();
 });
});
