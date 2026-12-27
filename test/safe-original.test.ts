import { describe,it,expect } from 'vitest';
import 'fake-indexeddb/auto';
import { webcrypto } from 'node:crypto';
import { PrivateCipher, snapshot } from '../src/ritual/sync-crypto';
import { applyOnlineOriginal } from '../src/ritual/safe-original';
import { listRecovery } from '../src/ritual/sync-rescue';
Object.defineProperty(globalThis,'crypto',{value:webcrypto,configurable:true});
function storage():Storage {
 const map=new Map<string,string>();
 return {get length(){return map.size;},key:i=>[...map.keys()][i]??null,
  getItem:key=>map.get(key)??null,setItem:(key,value)=>{map.set(key,String(value));},
  removeItem:key=>{map.delete(key);},clear:()=>map.clear()};
}
describe('verified recovery before automatic original-app replacement',()=>{
 it('archives BOTH copies in encrypted IndexedDB and verifies them before changing local data',async()=>{
  const account='original-safe-auto-01',s=storage(),c=new PrivateCipher('a secure local passphrase 2026');
  s.setItem('jaya-journal','original private chapter');
  const cloud={'jaya-journal':'new chapter from laptop','akk-draft':'new cloud draft'};
  const encrypted=await c.encrypt('diary',cloud);
  await applyOnlineOriginal(account,'diary',c,s,cloud,encrypted);
  expect(snapshot('diary',s)).toEqual(cloud);
  const backups=await listRecovery(account);
  expect(backups).toHaveLength(2);
  expect(JSON.stringify(backups)).not.toContain('original private chapter');
  expect(await c.decrypt('diary',backups.find(x=>x.source==='this device')!.cipher))
    .toEqual({'jaya-journal':'original private chapter'});
  expect(await c.decrypt('diary',backups.find(x=>x.source==='online copy')!.cipher)).toEqual(cloud);
  c.clear();
 });
 it('refuses to replace any local keys when encrypted recovery storage is unavailable',async()=>{
  const account='original-safe-auto-02',s=storage(),c=new PrivateCipher('another very long passphrase');
  s.setItem('jaya-journal','irreplaceable entry');
  const cloud={'jaya-journal':'different entry'},encrypted=await c.encrypt('diary',cloud);
  const original=globalThis.indexedDB;
  try{
   Object.defineProperty(globalThis,'indexedDB',{value:undefined,configurable:true});
   await expect(applyOnlineOriginal(account,'diary',c,s,cloud,encrypted)).rejects.toThrow();
   expect(snapshot('diary',s)).toEqual({'jaya-journal':'irreplaceable entry'});
  }finally{Object.defineProperty(globalThis,'indexedDB',{value:original,configurable:true});c.clear();}
 });
 it('rolls back partial localStorage writes if quota fails; keeps encrypted rescue copies',async()=>{
  const account='original-safe-auto-03',s=storage(),c=new PrivateCipher('third very long passphrase');
  s.setItem('jaya-journal','before quota');
  const cloud={'jaya-journal':'after quota','akk-draft':'unavailable'},encrypted=await c.encrypt('diary',cloud);
  const write=s.setItem.bind(s);
  s.setItem=(key,value)=>{if(key==='akk-draft')throw new Error('QuotaExceededError');write(key,value);};
  await expect(applyOnlineOriginal(account,'diary',c,s,cloud,encrypted)).rejects.toThrow('prior local values were restored');
  expect(snapshot('diary',s)).toEqual({'jaya-journal':'before quota'});
  expect(await listRecovery(account)).toHaveLength(2);
  c.clear();
 });
 it('keeps a verified old copy even when a platform failure prevents rollback',async()=>{
  const account='original-safe-auto-04',s=storage(),c=new PrivateCipher('fourth private passphrase 2026');
  s.setItem('jaya-journal','old still recoverable');
  const cloud={'jaya-journal':'new partial','akk-draft':'quota'},encrypted=await c.encrypt('diary',cloud);
  const write=s.setItem.bind(s);
  s.setItem=(key,value)=>{
   if(key==='akk-draft'||key==='jaya-journal'&&value==='old still recoverable')throw new Error('storage failure');
   write(key,value);
  };
  await expect(applyOnlineOriginal(account,'diary',c,s,cloud,encrypted)).rejects.toThrow('rollback could not be verified');
  const old=(await listRecovery(account)).find(x=>x.source==='this device')!;
  expect(await c.decrypt('diary',old.cipher)).toEqual({'jaya-journal':'old still recoverable'});
  c.clear();
 });
});
