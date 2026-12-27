import { applySnapshot, digest, snapshot, type Slot, type Cipher, type PrivateCipher } from './sync-crypto';
import { archiveVerifiedOriginals } from './sync-rescue';

/**
 * Ordinary cloud pulls must be as recoverable as an explicit conflict choice.
 * Keep the current device copy and the exact encrypted online copy in verified
 * device-local IndexedDB BEFORE any original-app localStorage key is replaced.
 */
export async function applyOnlineOriginal(
  account:string,slot:Slot,cipher:PrivateCipher,storage:Storage,
  online:Record<string,string>,remoteCipher:Cipher,
  safeToApply:()=>boolean=()=>true,
):Promise<void> {
  const local=snapshot(slot,storage),before=await digest(local),after=await digest(online);
  if(before===after)return;
  await archiveVerifiedOriginals(account,slot,cipher,local,{days:online,cipher:remoteCipher});
  if(await digest(snapshot(slot,storage))!==before)
    throw new Error('Original-app data changed while encrypted recovery copies were saved. Neither version was intentionally overwritten.');
  if(!safeToApply()) throw new Error('Original app became active during a safe sync. Neither copy was overwritten; return Home and retry.');
  applySnapshot(slot,online,storage);
  if(await digest(snapshot(slot,storage))!==after)
    throw new Error('Original-app replacement was not verified. Both encrypted recovery copies remain on this device.');
}
