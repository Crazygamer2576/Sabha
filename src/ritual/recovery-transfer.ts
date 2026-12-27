import { SLOTS, type Slot, type Cipher, type PrivateCipher, digest } from './sync-crypto';
import { listRecovery, saveImportedRecovery, type Recovery } from './sync-rescue';

/** A transport for encrypted ORIGINAL recovery copies, not a plaintext export. */
export interface OriginalRecoveryFile {
  format:'sabha-original-recovery-v1'; account:string; exportedAt:string;
  copies:Omit<Recovery,'id'|'account'>[];
}
const MAX_FILE_BYTES=200_000_000;
const MAX_COPIES=2000;
function validCipher(value:unknown):value is Cipher {
  if(!value||typeof value!=='object'||Array.isArray(value))return false;
  const c=value as Partial<Cipher>;
  return typeof c.salt==='string'&&c.salt.length>=16&&c.salt.length<=256&&
    typeof c.nonce==='string'&&c.nonce.length>=12&&c.nonce.length<=256&&
    typeof c.ciphertext==='string'&&c.ciphertext.length>=20&&c.ciphertext.length<=35_000_000;
}
function validCopy(value:unknown):value is Omit<Recovery,'id'|'account'> {
  if(!value||typeof value!=='object'||Array.isArray(value))return false;
  const c=value as Partial<Recovery>;
  return SLOTS.includes(c.slot as Slot)&&
    (c.source==='this device'||c.source==='online copy')&&
    typeof c.savedAt==='string'&&!Number.isNaN(Date.parse(c.savedAt))&&
    validCipher(c.cipher);
}
function verifiedFile(raw:unknown,account:string):OriginalRecoveryFile {
  if(!raw||typeof raw!=='object'||Array.isArray(raw))throw new Error('Invalid encrypted original recovery file.');
  const value=raw as Partial<OriginalRecoveryFile>;
  if(value.format!=='sabha-original-recovery-v1'||value.account!==account||
    typeof value.exportedAt!=='string'||Number.isNaN(Date.parse(value.exportedAt))||
    !Array.isArray(value.copies)||value.copies.length===0||value.copies.length>MAX_COPIES||
    !value.copies.every(validCopy))
    throw new Error('Encrypted original recovery file is invalid or belongs to a different account. Nothing was imported.');
  return value as OriginalRecoveryFile;
}
/** Verify every IndexedDB copy before preparing a portable encrypted file. */
export async function exportOriginalRecovery(account:string,cipher:PrivateCipher):Promise<string> {
  const copies=await listRecovery(account);
  if(!copies.length)throw new Error('There are no encrypted original-app recovery copies to download.');
  if(copies.length>MAX_COPIES)throw new Error('Too many recovery copies to export in one file; nothing was deleted.');
  for(const item of copies)await cipher.decrypt(item.slot,item.cipher);
  const file:OriginalRecoveryFile={format:'sabha-original-recovery-v1',account,
    exportedAt:new Date().toISOString(),
    copies:copies.map(({slot,source,savedAt,cipher:payload})=>({slot,source,savedAt,cipher:payload})),
  };
  const text=JSON.stringify(file);
  if(new Blob([text]).size>MAX_FILE_BYTES)throw new Error('Encrypted original recovery export is too large for one download. Nothing was deleted.');
  return text;
}
/** All-or-nothing validation before writing. Never replaces active originals. */
export async function importOriginalRecovery(account:string,cipher:PrivateCipher,text:string):Promise<number> {
  if(new Blob([text]).size>MAX_FILE_BYTES)throw new Error('Encrypted recovery file is too large. Nothing was imported.');
  let parsed:unknown;
  try{parsed=JSON.parse(text);}catch{throw new Error('Encrypted recovery file is not valid JSON. Nothing was imported.');}
  const file=verifiedFile(parsed,account);
  const expected:Record<string,string>[]=[];
  for(const item of file.copies)expected.push(await cipher.decrypt(item.slot,item.cipher));
  const result=await saveImportedRecovery(account,file.copies);
  if(result.length!==expected.length)throw new Error('Imported recovery count could not be verified. Active originals were not changed.');
  for(let i=0;i<result.length;i++){
    const saved=result[i]!,source=file.copies[i]!;
    if(saved.slot!==source.slot||saved.source!==source.source||saved.savedAt!==source.savedAt||
      await digest(await cipher.decrypt(saved.slot,saved.cipher))!==await digest(expected[i]!))
      throw new Error('An encrypted imported recovery copy could not be read back. Active originals were not changed.');
  }
  return result.length;
}
