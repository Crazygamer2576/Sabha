import { describe, it, expect } from 'vitest';
import 'fake-indexeddb/auto';
import { webcrypto } from 'node:crypto';
import { PrivateCipher } from '../src/ritual/sync-crypto';
import { STORE_KEY } from '../src/core/store';
import { cancelPreparedVault, clearPreparedVault, prepareLocalVault, protectedValues, restoreLocalVault, savedVault } from '../src/ritual/local-vault';
Object.defineProperty(globalThis,'crypto',{value:webcrypto,configurable:true});
function storage():Storage {
 const data=new Map<string,string>();
 return {get length(){return data.size;}, key:(i)=>[...data.keys()][i]??null,
  getItem:(k)=>data.get(k)??null,setItem:(k,v)=>{data.set(k,String(v));},
  removeItem:(k)=>{data.delete(k);},clear:()=>data.clear()};
}
describe('non-destructive local encryption',()=>{
 it('verifies a stored ciphertext before clearing and restores all four originals plus suite',async()=>{
  const s=storage(),c=new PrivateCipher('a separate long passphrase 2026');
  const entries={'jaya-journal':'private diary','akk-user':'profile','dharmaTodo::day:2026-10-31':'tasks',
   'dharmaTodo::routineTemplates':'{\"dawn\":[],\"dusk\":[]}',
   'dharmaTodo::dayChecklist:2026-10-31':'[]','dharmaTodo::callReminders':'[]',
   'mahabharata-yatra':'plan','kathaa.v2':'story',[STORE_KEY]:'suite data'};
  Object.entries(entries).forEach(([key,value])=>s.setItem(key,value));
  s.setItem('supabase-auth-token','do not encrypt or clear the account token');
  const prepared=await prepareLocalVault('account-vault-test-1',c,s);
  expect(prepared).toBeDefined();
  expect(s.getItem('jaya-journal')).toBe('private diary'); // no deletion during prepare
  const saved=await savedVault('account-vault-test-1');
  expect(JSON.stringify(saved)).not.toContain('private diary');
  expect(clearPreparedVault(prepared,s)).toBe(true);
  expect(s.getItem('jaya-journal')).toBeNull();
  expect(s.getItem(STORE_KEY)).toBeNull();
  expect(s.getItem('supabase-auth-token')).toBe('do not encrypt or clear the account token');
  expect(await restoreLocalVault('account-vault-test-1',c,s)).toBe(true);
  expect(protectedValues(s)).toEqual(Object.fromEntries(Object.entries(entries).sort(([a],[b])=>a.localeCompare(b))));
  // Keep encrypted rescue data, but do not replay it after restoration.
  expect((await savedVault('account-vault-test-1'))?.restoredAt).toBeTruthy();
  s.removeItem('jaya-journal');
  expect(await restoreLocalVault('account-vault-test-1',c,s)).toBe(false);
  expect(s.getItem('jaya-journal')).toBeNull();
  c.clear();
 });
 it('does not remove data changed after the backup was prepared',async()=>{
  const s=storage(),c=new PrivateCipher('another separate long passphrase');
  s.setItem('jaya-journal','old');
  const prepared=await prepareLocalVault('account-vault-test-2',c,s);
  s.setItem('jaya-journal','newer edit');
  expect(clearPreparedVault(prepared,s)).toBe(false);
  expect(s.getItem('jaya-journal')).toBe('newer edit');
  await expect(restoreLocalVault('account-vault-test-2',c,s)).rejects.toThrow('Nothing was overwritten');
  expect(s.getItem('jaya-journal')).toBe('newer edit');
 });
 it('disarms a prepared vault when account sign-out fails without removing plaintext',async()=>{
  const s=storage(),c=new PrivateCipher('failed sign-out passphrase');
  s.setItem('jaya-journal','old text');
  const prepared=await prepareLocalVault('account-vault-cancel-test',c,s);
  await cancelPreparedVault(prepared,s);
  expect((await savedVault('account-vault-cancel-test'))?.restoredAt).toBeTruthy();
  s.removeItem('jaya-journal');
  expect(await restoreLocalVault('account-vault-cancel-test',c,s)).toBe(false);
  expect(s.getItem('jaya-journal')).toBeNull();
 });
 it('disarms a failed sign-out snapshot even if an entry was edited or deleted while sign-out was pending',async()=>{
  const s=storage(),c=new PrivateCipher('do not replay old signout snapshot');
  s.setItem('jaya-journal','old diary');
  const edited=await prepareLocalVault('account-vault-edited-during-logout',c,s);
  s.setItem('jaya-journal','new diary');
  await cancelPreparedVault(edited,s);
  expect((await savedVault('account-vault-edited-during-logout'))?.restoredAt).toBeTruthy();
  expect(await restoreLocalVault('account-vault-edited-during-logout',c,s)).toBe(false);
  expect(s.getItem('jaya-journal')).toBe('new diary');
  const deleted=await prepareLocalVault('account-vault-deleted-during-logout',c,s);
  s.removeItem('jaya-journal');
  await cancelPreparedVault(deleted,s);
  expect((await savedVault('account-vault-deleted-during-logout'))?.restoredAt).toBeTruthy();
  expect(await restoreLocalVault('account-vault-deleted-during-logout',c,s)).toBe(false);
  expect(s.getItem('jaya-journal')).toBeNull();
 });
 it('keeps plaintext untouched when encrypted browser storage is unavailable',async()=>{
  const s=storage(),c=new PrivateCipher('safe-failure-long-passphrase');
  s.setItem('jaya-journal','irreplaceable draft');
  const previous=globalThis.indexedDB;
  try {
   Object.defineProperty(globalThis,'indexedDB',{value:undefined,configurable:true});
   await expect(prepareLocalVault('account-vault-test-storage-failure',c,s)).rejects.toThrow();
   expect(s.getItem('jaya-journal')).toBe('irreplaceable draft');
  }finally{Object.defineProperty(globalThis,'indexedDB',{value:previous,configurable:true});}
 });
 it('rejects wrong passphrase and wrong account without overwriting',async()=>{
  const s=storage(),c=new PrivateCipher('third separate long passphrase');
  s.setItem('kathaa.v2','my writing');
  const prepared=await prepareLocalVault('account-vault-test-3',c,s);
  expect(clearPreparedVault(prepared,s)).toBe(true);
  await expect(restoreLocalVault('account-vault-test-3',new PrivateCipher('a different long passphrase'),s)).rejects.toThrow();
  expect(s.getItem('kathaa.v2')).toBeNull();
  expect(await restoreLocalVault('unrelated-user',c,s)).toBe(false);
  await expect(c.decryptVault((await savedVault('account-vault-test-3'))!.encrypted,'unrelated-user')).rejects.toThrow();
  expect(await restoreLocalVault('account-vault-test-3',c,s)).toBe(true);
  expect(s.getItem('kathaa.v2')).toBe('my writing');
 });
});
