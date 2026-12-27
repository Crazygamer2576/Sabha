import {Capacitor,registerPlugin} from '@capacitor/core';
import {client,refreshRitualRecords,ritualToday,type RitualKind,type RitualRecord} from '../ritual/service';
interface NativeBiometricVault {
  availability(data:{account:string}):Promise<{saved:boolean}>;
  save(data:{account:string;passphrase:string}):Promise<void>;
  unlock(data:{account:string}):Promise<{passphrase:string}>;
  forget(data:{account:string}):Promise<void>;
}
const vault=registerPlugin<NativeBiometricVault>('SabhaBiometricVault');

interface NativeBiometricProof {
 capability(data:{account:string}):Promise<{strong:boolean;enrolledKey:boolean}>;
 enroll(data:{account:string;nonce:string}):Promise<{chain:string[]}>;
  sign(data:{account:string;kind:RitualKind|'unlock';nonce:string}):Promise<{signature:string}>;
 forgetLocalKey(data:{account:string}):Promise<void>;
}
const native=registerPlugin<NativeBiometricProof>('SabhaBiometricProof');
const assertAndroid=()=>{if(Capacitor.getPlatform()!=='android')throw new Error('Biometrics are available only in the Android app.');};
async function account():Promise<string>{
 assertAndroid();if(!client)throw new Error('Account service unavailable.');
 const {data,error}=await client.auth.getUser();
 if(error||!data.user)throw new Error('Sign in again before biometric proof.');
 return data.user.id;
}
async function endpoint(input:Record<string,unknown>):Promise<Record<string,unknown>>{
 if(!client)throw new Error('Account service unavailable.');
 const {data,error}=await client.functions.invoke('biometric-verifier',{body:input});
 if(error){
   // FunctionsHttpError exposes the JSON body via context; the server remains authoritative.
   const message=await error.context?.json?.().catch(()=>null);
   throw new Error(message?.error ? `Server verifier: ${message.error}` :
     `Server request: ${error.message??'Biometric service unavailable; use QR.'}`);
 }
 if(!data||typeof data!=='object')throw new Error('Invalid biometric service response.');
 return data as Record<string,unknown>;
}
async function challenge(kind:'enroll'|RitualKind|'unlock'):Promise<string>{
 if(!client)throw new Error('Account service unavailable.');
 const {data,error}=await client.rpc('sabha_biometric_challenge',{p_purpose:kind});
 if(error||typeof data?.nonce!=='string'||!/^[a-f0-9]{64}$/.test(data.nonce)||data.purpose!==kind)
   throw new Error(error?.message??'Server challenge unavailable. No punch recorded.');
 return data.nonce;
}
export async function biometricStatus():Promise<{strong:boolean;enrolledKey:boolean;keyId:string|null}>{
 const id=await account();
 const [capability,server]=await Promise.all([native.capability({account:id}),endpoint({action:'status'})]);
 return {strong:capability.strong===true,enrolledKey:capability.enrolledKey===true,
  keyId:typeof server.key_id==='string'?server.key_id:null};
}
export async function enrollBiometric():Promise<void>{
 const id=await account();
 const cap=await native.capability({account:id});
 if(!cap.strong)throw new Error('No strong biometric is enrolled on this phone. Use QR.');
 const status=await endpoint({action:'status'});
 if(status.key_id||cap.enrolledKey)throw new Error('A key already exists. To replace it, revoke the old server key first.');
 const nonce=await challenge('enroll');
 try{
  const result=await native.enroll({account:id,nonce});
  if(!Array.isArray(result.chain)||result.chain.length<2)throw new Error('Android attestation chain unavailable; use QR.');
  const registered=await endpoint({action:'enroll',nonce,chain:result.chain});
  if(typeof registered.key_id!=='string')throw new Error('No server-verified biometric key was registered. Use QR.');
 }catch(err){
  // A rejected attestation can leave a newly generated but UNREGISTERED local
  // key behind. Delete it only after checking that the server still has NO
  // active key. Never erase a key when the server's result is uncertain.
  try{
   const after=await endpoint({action:'status'});
   if(typeof after.key_id==='string')return; // server committed even if response was lost
   if(after.key_id===null)await native.forgetLocalKey({account:id});
  }catch{/* keep any possibly registered local key until owner checks status */}
  throw err;
 }
}
export async function revokeBiometric():Promise<void>{
 const id=await account();
 const status=await endpoint({action:'status'});
 if(typeof status.key_id==='string')await endpoint({action:'revoke',key_id:status.key_id});
 // Keep the old local key if server revocation failed. This removes ONLY the
 // ritual-proof key. The separately opted-in device-only private-sync vault
 // remains until the owner removes it at the private-sync unlock screen.
 await native.forgetLocalKey({account:id});
}
export async function hasBiometricSyncUnlock():Promise<boolean>{
 if(Capacitor.getPlatform()!=='android')return false;
 const id=await account();
 return (await vault.availability({account:id})).saved===true;
}
/** Verify the account online ONCE as the sync screen opens. Keep the local
 * vault check near that result, then reuse this verified account for the
 * immediate biometric prompt instead of making two more network round trips.
 * A changed/signed-out session is still rejected just before the prompt. */
export async function prepareBiometricSyncUnlock():Promise<{
 accountId:string;saved:boolean;unlock:()=>Promise<string>;
}>{
 const id=await account();
 let saved=false;
 try{saved=(await vault.availability({account:id})).saved===true;}
 catch{/* a missing/old native vault must never block the manual passphrase */}
 return {accountId:id,saved,unlock:async()=>{
   if(!saved)throw new Error('No saved fingerprint unlock. Use your passphrase.');
   if(!client)throw new Error('Account service unavailable.');
   const sameSession=async()=>{
     const {data,error}=await client!.auth.getSession();
     if(error||data.session?.user?.id!==id)
       throw new Error('Sign in again before opening this phone’s saved unlock.');
   };
   await sameSession();
   const opened=await vault.unlock({account:id});
   // A sign-out/account switch while the Android prompt was open must not
   // hand the recovered passphrase to the old screen's decrypt pipeline.
   await sameSession();
   if(typeof opened.passphrase!=='string'||opened.passphrase.length<12)
     throw new Error('Private-sync unlock failed. Use your passphrase.');
   return opened.passphrase;
 }};
}
// This is an opt-in, DEVICE-ONLY unlock of the owner's encrypted private-sync
// passphrase, not a ritual punch and not proof of a Google-attested key. The
// authenticated online account still has to be checked before opening the
// account-bound Android Keystore vault; Android requires BIOMETRIC_STRONG with
// a CryptoObject on every encryption/decryption. Never call a punch endpoint.
export async function saveBiometricSyncUnlock(passphrase:string):Promise<void>{
 const id=await account();
 if(!(await native.capability({account:id})).strong)
   throw new Error('Strong biometrics are unavailable on this phone. Use your private sync passphrase.');
 if(passphrase.length<12)throw new Error('Private sync passphrase too short.');
 await vault.save({account:id,passphrase});
}
export async function unlockBiometricSync():Promise<string>{
 const id=await account();
 if(!(await native.capability({account:id})).strong)
   throw new Error('Strong biometrics are unavailable on this phone. Use your private sync passphrase.');
 if(!(await vault.availability({account:id})).saved)
   throw new Error('No saved biometric private-sync unlock. Use your passphrase.');
 const opened=await vault.unlock({account:id});
 if(typeof opened.passphrase!=='string'||opened.passphrase.length<12)
   throw new Error('Private-sync unlock failed. Use your passphrase.');
 return opened.passphrase;
}
export async function forgetBiometricSyncUnlock():Promise<void>{
 const id=await account();await vault.forget({account:id});
}
export async function biometricPunch(kind:RitualKind):Promise<RitualRecord>{
 const id=await account();
 const status=await biometricStatus();
 if(!status.strong||!status.enrolledKey||!status.keyId)
   throw new Error('A server-verified strong biometric key is needed. Use QR or enroll first.');
 const nonce=await challenge(kind);
 const {signature}=await native.sign({account:id,kind,nonce});
 if(typeof signature!=='string')throw new Error('No authorized signature. Nothing was recorded.');
 const receipt=await endpoint({action:'punch',kind,key_id:status.keyId,nonce,signature});
 if(receipt.kind!==kind||receipt.method!=='biometric'||typeof receipt.ist_day!=='string'||
   typeof receipt.recorded_at!=='string')throw new Error('No server biometric receipt. Check synced record.');
 await refreshRitualRecords();
 const verified=ritualToday(kind);
 if(!verified||verified.method!=='biometric'||verified.ist_day!==receipt.ist_day||
   verified.recorded_at!==receipt.recorded_at)
   throw new Error('Server accepted the proof, but the synced receipt could not be reloaded. Check synced record before repeating.');
 return verified;
}
