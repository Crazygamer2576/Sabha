import { type Cipher, type PrivateCipher } from './sync-crypto';
import { listPageRescue, savePageRescue, type PageRescue } from './page-rescue';

/** Portable, account-bound encrypted self-reported page history. */
export interface PageRecoveryFile {
  format:'sabha-page-recovery-v1';account:string;exportedAt:string;
  copies:{source:PageRescue['source'];cipher:Cipher}[];
}
const MAX_BYTES=50_000_000,MAX_COPIES=2000;
export async function exportPageRecovery(account:string,cipher:PrivateCipher):Promise<string> {
  const copies=await listPageRescue(account);
  if(!copies.length)throw new Error('No encrypted page-report backups exist yet.');
  if(copies.length>MAX_COPIES)throw new Error('Too many page backups for one file; nothing was deleted.');
  for(const copy of copies)await cipher.decryptPages(account,copy.cipher);
  const text=JSON.stringify({format:'sabha-page-recovery-v1',account,exportedAt:new Date().toISOString(),
    copies:copies.map(({source,cipher:payload})=>({source,cipher:payload}))} satisfies PageRecoveryFile);
  if(new Blob([text]).size>MAX_BYTES)throw new Error('Encrypted page backup exceeds the 50 MB safety limit.');
  return text;
}
export async function importPageRecovery(account:string,cipher:PrivateCipher,text:string):Promise<number> {
  if(new Blob([text]).size>MAX_BYTES)throw new Error('Encrypted page backup exceeds the 50 MB safety limit.');
  let raw:unknown;
  try{raw=JSON.parse(text);}catch{throw new Error('Invalid encrypted page backup JSON. Nothing was imported.');}
  if(!raw||typeof raw!=='object'||Array.isArray(raw))throw new Error('Invalid encrypted page backup. Nothing was imported.');
  const file=raw as Partial<PageRecoveryFile>;
  if(file.format!=='sabha-page-recovery-v1'||file.account!==account||
    typeof file.exportedAt!=='string'||Number.isNaN(Date.parse(file.exportedAt))||
    !Array.isArray(file.copies)||file.copies.length<1||file.copies.length>MAX_COPIES)
    throw new Error('Page backup is invalid or belongs to a different account. Nothing was imported.');
  const copies: {source:PageRescue['source'];days:Record<string,number>;cipher:Cipher}[]=[];
  for(const value of file.copies){
    if(!value||typeof value!=='object'||!['this device','online copy'].includes(value.source)||
       !value.cipher||typeof value.cipher.salt!=='string'||typeof value.cipher.nonce!=='string'||
       typeof value.cipher.ciphertext!=='string'||value.cipher.ciphertext.length>35_000_000)
      throw new Error('Invalid encrypted page copy. Nothing was imported.');
    copies.push({source:value.source,days:await cipher.decryptPages(account,value.cipher),cipher:value.cipher});
  }
  // savePageRescue inserts all copies in one transaction and verifies readback.
  await savePageRescue(account,cipher,copies);
  return copies.length;
}
