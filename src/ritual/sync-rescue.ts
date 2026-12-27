import { type Slot, type Cipher, type PrivateCipher, digest } from './sync-crypto';

/** Encrypted, device-local recovery copies. They are never deleted automatically. */
export interface Recovery { id?:number; account:string; slot:Slot; source:'this device'|'online copy'; savedAt:string; cipher:Cipher; }
const DB='sabha-encrypted-recovery',STORE='copies';
function open():Promise<IDBDatabase> {
  return new Promise((resolve,reject)=>{
    const request=indexedDB.open(DB,1);
    request.onupgradeneeded=()=>{
      if(!request.result.objectStoreNames.contains(STORE))request.result.createObjectStore(STORE,{keyPath:'id',autoIncrement:true});
    };
    request.onsuccess=()=>resolve(request.result);
    request.onerror=()=>reject(request.error??new Error('Could not open encrypted original-app backups'));
  });
}
async function saveRecovery(copies:Recovery[]):Promise<number[]> {
  const db=await open();
  try {return await new Promise<number[]>((resolve,reject)=>{
    const tx=db.transaction(STORE,'readwrite'),ids:number[]=[];
    tx.oncomplete=()=>resolve(ids);
    tx.onerror=()=>reject(tx.error??new Error('Could not save original-app backups'));
    tx.onabort=()=>reject(tx.error??new Error('Could not save original-app backups'));
    for(const copy of copies){const request=tx.objectStore(STORE).add(copy);
      request.onsuccess=()=>ids.push(Number(request.result));}
  });}finally{db.close();}
}
async function readCopy(id:number):Promise<Recovery|undefined> {
  const db=await open();
  try{return await new Promise<Recovery|undefined>((resolve,reject)=>{
    const request=db.transaction(STORE,'readonly').objectStore(STORE).get(id);
    request.onsuccess=()=>resolve(request.result as Recovery|undefined);
    request.onerror=()=>reject(request.error??new Error('Could not verify original-app backup'));
  });}finally{db.close();}
}
/** Save and VERIFY local + optional online plaintext before replacing originals. */
export async function archiveVerifiedOriginals(
  account:string,slot:Slot,cipher:PrivateCipher,local:Record<string,string>,
  online?:{days:Record<string,string>;cipher:Cipher},
):Promise<Recovery[]> {
  if(!account)throw new Error('An account is required before archiving originals');
  const when=new Date().toISOString();
  const copies:Recovery[]=[{account,slot,source:'this device',savedAt:when,cipher:await cipher.encrypt(slot,local)}];
  if(online)copies.push({account,slot,source:'online copy',savedAt:when,cipher:online.cipher});
  const ids=await saveRecovery(copies);
  const result:Recovery[]=[];
  for(let i=0;i<ids.length;i++) {
    const saved=await readCopy(ids[i]!);
    const expected=i===0?local:online!.days;
    if(!saved||saved.account!==account||saved.slot!==slot||saved.source!==copies[i]!.source||
       await digest(await cipher.decrypt(slot,saved.cipher))!==await digest(expected))
      throw new Error('Encrypted original-app backup could not be verified. Neither version was intentionally replaced.');
    result.push(saved);
  }
  return result;
}
/** Import only adds encrypted copies; active originals are NEVER modified. */
export async function saveImportedRecovery(
  account:string,copies:Omit<Recovery,'id'|'account'>[],
):Promise<Recovery[]> {
  // Never carry an untrusted file's id, account or extra fields into IndexedDB.
  const ids=await saveRecovery(copies.map(({slot,source,savedAt,cipher})=>({account,slot,source,savedAt,cipher})));
  const saved:Recovery[]=[];
  for(const id of ids){
    const row=await readCopy(id);
    if(!row||row.account!==account)
      throw new Error('Could not verify an imported encrypted original recovery copy.');
    saved.push(row);
  }
  return saved;
}
export async function listRecovery(account:string):Promise<Recovery[]> {
  const db=await open();
  try{return await new Promise<Recovery[]>((resolve,reject)=>{
    const request=db.transaction(STORE,'readonly').objectStore(STORE).getAll();
    request.onsuccess=()=>resolve((request.result as Recovery[]).filter(x=>x.account===account).reverse());
    request.onerror=()=>reject(request.error??new Error('Could not read original-app backups'));
  });}finally{db.close();}
}
