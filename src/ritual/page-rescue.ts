import { type Cipher, PrivateCipher } from './sync-crypto';

/** Encrypted, device-local recovery copies. Nothing is removed automatically. */
export interface PageRescue {
  id?:number;
  account:string;
  source:'this device'|'online copy';
  savedAt:string;
  cipher:Cipher;
}
const DB='sabha-page-rescue',STORE='copies';
function open():Promise<IDBDatabase> {
  return new Promise((resolve,reject)=>{
    const request=indexedDB.open(DB,1);
    request.onupgradeneeded=()=>{if(!request.result.objectStoreNames.contains(STORE))request.result.createObjectStore(STORE,{keyPath:'id',autoIncrement:true});};
    request.onsuccess=()=>resolve(request.result);
    request.onerror=()=>reject(request.error??new Error('Could not open encrypted page backups'));
  });
}
export async function listPageRescue(account:string):Promise<PageRescue[]> {
  const db=await open();
  try{return await new Promise<PageRescue[]>((resolve,reject)=>{
    const request=db.transaction(STORE,'readonly').objectStore(STORE).getAll();
    request.onsuccess=()=>resolve((request.result as PageRescue[]).filter(r=>r.account===account).reverse());
    request.onerror=()=>reject(request.error??new Error('Could not read page backups'));
  });}finally{db.close();}
}
/** Persist, read back, decrypt and compare BEFORE overwriting either version. */
export async function savePageRescue(
  account:string,cipher:PrivateCipher,
  copies:readonly {source:PageRescue['source'];days:Record<string,number>;cipher?:Cipher}[],
):Promise<PageRescue[]> {
  if(!account||!copies.length)throw new Error('Page backup account and copies are required');
  const savedAt=new Date().toISOString();
  const records:PageRescue[]=[];
  for(const copy of copies)records.push({account,source:copy.source,savedAt,
    cipher:copy.cipher??await cipher.encryptPages(account,copy.days)});
  const db=await open();
  try{
    const ids=await new Promise<number[]>((resolve,reject)=>{
      const tx=db.transaction(STORE,'readwrite'),created:number[]=[];
      tx.oncomplete=()=>resolve(created);
      tx.onerror=()=>reject(tx.error??new Error('Could not save encrypted page backups'));
      tx.onabort=()=>reject(tx.error??new Error('Could not save encrypted page backups'));
      for(const record of records){const req=tx.objectStore(STORE).add(record);
        req.onsuccess=()=>created.push(Number(req.result));}
    });
    const verified:PageRescue[]=[];
    for(let i=0;i<ids.length;i++){
      const id=ids[i]!;
      const record=await new Promise<PageRescue|undefined>((resolve,reject)=>{
        const req=db.transaction(STORE,'readonly').objectStore(STORE).get(id);
        req.onsuccess=()=>resolve(req.result as PageRescue|undefined);
        req.onerror=()=>reject(req.error??new Error('Could not verify encrypted page backup'));
      });
      if(!record||record.account!==account||record.source!==copies[i]!.source||
         JSON.stringify(await cipher.decryptPages(account,record.cipher))!==JSON.stringify(copies[i]!.days))
        throw new Error('Encrypted page backup could not be verified; no page values were changed.');
      verified.push(record);
    }
    return verified;
  }finally{db.close();}
}
