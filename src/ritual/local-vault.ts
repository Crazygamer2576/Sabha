/**
 * Local-at-rest safeguard for the four originals and the Sabha suite store.
 * This module NEVER deletes source data unless an encrypted IndexedDB record
 * has been written, read back, decrypted, and matched byte-for-byte first.
 * It does not claim to protect against a compromised browser, same-origin JS,
 * an already-open tab, or browser storage being cleared by the OS/user.
 */
import { STORE_KEY } from '../core/store';
import { localSlot, type PrivateCipher, type Cipher } from './sync-crypto';

const DATABASE = 'sabha-local-vault';
const STORE = 'records';
export interface VaultRecord { account: string; savedAt: string; encrypted: Cipher; restoredAt?: string; }
export interface PreparedVault { account: string; values: Record<string,string>; encrypted: Cipher; }

export function protectedValues(storage: Storage): Record<string,string> {
  const result:Record<string,string> = {};
  for (let i=0;i<storage.length;i++) {
    const key=storage.key(i);
    if (!key || (key!==STORE_KEY && !localSlot(key))) continue;
    const value=storage.getItem(key);
    if (value!==null) result[key]=value;
  }
  return Object.fromEntries(Object.entries(result).sort(([a],[b])=>a.localeCompare(b)));
}
const same=(a:Record<string,string>,b:Record<string,string>):boolean=>JSON.stringify(a)===JSON.stringify(b);

function openVault():Promise<IDBDatabase> {
  return new Promise((resolve,reject)=>{
    const req=indexedDB.open(DATABASE,1);
    req.onupgradeneeded=()=>{if(!req.result.objectStoreNames.contains(STORE))req.result.createObjectStore(STORE,{keyPath:'account'});};
    req.onsuccess=()=>resolve(req.result);
    req.onerror=()=>reject(req.error??new Error('Cannot open encrypted local backup'));
  });
}
async function save(record:VaultRecord):Promise<void> {
  const db=await openVault();
  try {await new Promise<void>((resolve,reject)=>{
    const tx=db.transaction(STORE,'readwrite');
    tx.oncomplete=()=>resolve();tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error);
    tx.objectStore(STORE).put(record);
  });}finally{db.close();}
}
export async function savedVault(account:string):Promise<VaultRecord|undefined> {
  const db=await openVault();
  try {return await new Promise<VaultRecord|undefined>((resolve,reject)=>{
    const req=db.transaction(STORE,'readonly').objectStore(STORE).get(account);
    req.onsuccess=()=>resolve(req.result as VaultRecord|undefined);
    req.onerror=()=>reject(req.error);
  });}finally{db.close();}
}
/** Keep the encrypted record for recovery, but never replay an already restored snapshot. */
async function markRestored(record:VaultRecord):Promise<void> {
  const db=await openVault();
  try {await new Promise<void>((resolve,reject)=>{
    const tx=db.transaction(STORE,'readwrite'),store=tx.objectStore(STORE);
    const request=store.get(record.account);
    request.onsuccess=()=>{
      const latest=request.result as VaultRecord|undefined;
      if(!latest||latest.encrypted.ciphertext!==record.encrypted.ciphertext||
        latest.encrypted.salt!==record.encrypted.salt||latest.encrypted.nonce!==record.encrypted.nonce){
        tx.abort();return;
      }
      store.put({...latest,restoredAt:new Date().toISOString()});
    };
    tx.oncomplete=()=>resolve();
    tx.onerror=()=>reject(tx.error??new Error('Could not mark local vault restored'));
    tx.onabort=()=>reject(tx.error??new Error('Local vault changed during restoration; retry'));
  });}finally{db.close();}
}
/** Prepare without removing any plaintext. A stored record is verified again. */
export async function prepareLocalVault(account:string,cipher:PrivateCipher,storage:Storage):Promise<PreparedVault|undefined> {
  if (!account) throw new Error('Account is required before locking local data.');
  const values=protectedValues(storage);
  if (!Object.keys(values).length) return undefined;
  const encrypted=await cipher.encryptVault(values,account);
  await save({account,savedAt:new Date().toISOString(),encrypted});
  const stored=await savedVault(account);
  if (!stored || !same(await cipher.decryptVault(stored.encrypted,account),values))
    throw new Error('Encrypted local backup could not be verified; original data was left in place.');
  if (!same(protectedValues(storage),values))
    throw new Error('Original data changed during backup; nothing was removed. Retry later.');
  return {account,values,encrypted};
}
/** A rejected sign-out leaves the entries readable; do not replay this snapshot later. */
export async function cancelPreparedVault(prepared:PreparedVault|undefined,_storage:Storage):Promise<void> {
  if(!prepared)return;
  // An auth sign-out failure keeps this device signed in. A tab may have
  // changed/deleted an original while the request was in flight: disarm this
  // prepared snapshot anyway so an old copy cannot replay that deletion on
  // a later unlock. Disarming never clears any readable data.
  const current=await savedVault(prepared.account);
  if(current&&current.encrypted.ciphertext===prepared.encrypted.ciphertext&&
    current.encrypted.salt===prepared.encrypted.salt&&current.encrypted.nonce===prepared.encrypted.nonce)
    await markRestored(current);
}
/** Called only after a successful account sign-out. Never removes changed keys. */
export function clearPreparedVault(prepared:PreparedVault|undefined,storage:Storage):boolean {
  if (!prepared) return true;
  if (!same(protectedValues(storage),prepared.values)) return false;
  for(const [key,value] of Object.entries(prepared.values)) {
    if(storage.getItem(key)!==value)return false;
    storage.removeItem(key);
  }
  return Object.keys(protectedValues(storage)).length===0;
}
/** Restore before cloud sync or Store.load. A conflict never overwrites local edits. */
export async function restoreLocalVault(account:string,cipher:PrivateCipher,storage:Storage):Promise<boolean> {
  const record=await savedVault(account);
  if(!record||record.restoredAt)return false;
  const saved=await cipher.decryptVault(record.encrypted,account);
  const current=protectedValues(storage);
  for(const [key,value] of Object.entries(current)){
    if(key in saved && saved[key]!==value)throw new Error('Readable and encrypted local copies differ. Nothing was overwritten; keep both copies and ask for help.');
    if(!(key in saved))throw new Error('Readable local data changed while locked. Nothing was overwritten; keep both copies and ask for help.');
  }
  for(const [key,value] of Object.entries(saved)) if(storage.getItem(key)===null)storage.setItem(key,value);
  if(!same(protectedValues(storage),saved))throw new Error('Restoring the local copy was interrupted. The encrypted copy remains available.');
  // A logout vault is a one-time restore source, NOT a perpetual baseline:
  // deleted original-app keys must not silently reappear after a later reload.
  await markRestored(record);
  return true;
}
