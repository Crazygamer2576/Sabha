import 'reflect-metadata';
import { X509Certificate, BasicConstraintsExtension, KeyUsagesExtension, KeyUsageFlags } from '@peculiar/x509';
import { AsnConvert } from '@peculiar/asn1-schema';
import { KeyDescription, KeyMintKeyDescription, NonStandardKeyDescription, NonStandardKeyMintKeyDescription, AttestationApplicationId } from '@peculiar/asn1-android';
import roots from './google-attestation-roots.json' with {type:'json'};
import { enrollmentPayload } from './signature.mjs';

/** Google Android Key Attestation roots are pinned from https://android.googleapis.com/attestation/root.
 * Never replace them with roots supplied by a handset. A missing/invalid revocation list
 * denies enrollment AND punch verification; the owner's QR/manual route still works. */
const SHA256=/^[0-9a-f]{64}$/;
const B64=/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
const ATTESTATION_OID='1.3.6.1.4.1.11129.2.1.17';
const ROOT_HASHES=new Set(['cedb1cb6dc896ae5ec797348bce9286753c2b38ee71ce0fbe34a9a1248800dfc','6d9db4ce6c5c0b293166d08986e05774a8776ceb525d9e4329520de12ba4bcc0','186b2e7eeb8d5b6a644fb6cf26d03ffed25c803da1fb7791d798dac390c4ae28']);
const decoder=new TextDecoder('utf-8',{fatal:true});
function fail(message){throw new Error(`Attestation rejected: ${message}`);}
function strict64(s,max){
  if(typeof s!=='string'||!s.length||s.length>max||!B64.test(s))fail('invalid certificate base64');
  const raw=Uint8Array.from(atob(s),c=>c.charCodeAt(0));
  if(btoa(String.fromCharCode(...raw))!==s)fail('noncanonical certificate');
  return raw;
}
function to64(bytes){let str='';for(let i=0;i<bytes.length;i+=0x4000)str+=String.fromCharCode(...bytes.subarray(i,i+0x4000));return btoa(str);}
function hex(bytes){return Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');}
async function hash(bytes){return hex(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)));}
function prop(list,key){
  if(Array.isArray(list)){const found=list.filter(item=>item[key]!==undefined);if(found.length>1)fail(`duplicate ${key}`);return found[0]?.[key];}
  return list?.[key];
}
function values(list,key){let result=prop(list,key);return result===undefined?[]:Array.from(result);}
function pemBytes(pem){return strict64(pem.replace(/-----BEGIN CERTIFICATE-----|-----END CERTIFICATE-----|\s/g,''),20000);}
const pins=await Promise.all(roots.map(async pem=>({digest:await hash(pemBytes(pem)),cert:new X509Certificate(pem)})));
// Google documents earlier self-signed certificates with the SAME root public
// key and subject as its still-current f92009e853b6b045 root. Pin that active
// public key; never trust an unrelated OEM/software/attacker root.
const legacyGoogleKey=pins.find(p=>p.digest==='cedb1cb6dc896ae5ec797348bce9286753c2b38ee71ce0fbe34a9a1248800dfc')?.cert.publicKey;
if(pins.length!==3||pins.some(x=>!ROOT_HASHES.has(x.digest))||new Set(pins.map(x=>x.digest)).size!==3)
  throw new Error('Pinned Google attestation roots do not match their expected SHA-256 digests');

/** Check a fresh Google status snapshot. Call at enrollment AND before accepting any punch.
 * Serial numbers in the JSON are lower-case hex, potentially with leading zeroes. */
export async function fetchRevocations(fetcher=fetch){
  const controller=new AbortController(), timer=setTimeout(()=>controller.abort(),6000);
  try{
    const response=await fetcher('https://android.googleapis.com/attestation/status',{signal:controller.signal,cache:'no-store'});
    if(!response.ok)fail('revocation service unavailable');
    const text=await response.text();
    if(text.length>2_000_000)fail('revocation list too large');
    const json=JSON.parse(text);
    if(!json||typeof json!=='object'||!json.entries||typeof json.entries!=='object'||Array.isArray(json.entries))fail('invalid revocation list');
    for(const [serial,row] of Object.entries(json.entries))if(!/^[0-9a-f]+$/.test(serial)||
      !row||typeof row.status!=='string')fail('invalid revocation entry');
    return json.entries;
  }finally{clearTimeout(timer);}
}
export function requireNotRevoked(serials,entries){
  if(!Array.isArray(serials)||!serials.length||serials.length>10||
     serials.some(s=>typeof s!=='string'||!/^[0-9a-f]+$/.test(s))||!entries||typeof entries!=='object')fail('invalid revocation evidence');
  for(const s of serials){
    const status=entries[s]?.status??entries[s.replace(/^0+(?=[0-9a-f])/,'')]?.status;
    if(status!==undefined)fail(`certificate status ${status}`); // treat *any* listed status as unsafe
  }
}
/** Only use trusted root -> first attestation extension. Lower extensions must never
 * supply attested app identity or key policy; reject if the attested public key
 * differs from the leaf, even when an attacker has extended a valid chain. */
export async function verifyAttestation(chain,account,nonce,appSigningDigest,revocations,now=new Date()){
  if(!Array.isArray(chain)||chain.length<2||chain.length>10||typeof account!=='string'||
     typeof nonce!=='string'||typeof appSigningDigest!=='string'||!SHA256.test(appSigningDigest))
    fail('invalid enrollment request');
  const der=chain.map(s=>strict64(s,20000));
  const certs=der.map(b=>new X509Certificate(b));
  const root=certs.at(-1),rootHash=await hash(der.at(-1));
  const exact=ROOT_HASHES.has(rootHash)&&pins.some(p=>p.digest===rootHash&&p.cert.equal(root));
  const historical=!!legacyGoogleKey && root.subject==='2.5.4.5=f92009e853b6b045' &&
    root.issuer===root.subject && root.publicKey.equal(legacyGoogleKey);
  if(!exact&&!historical)fail('unknown trust anchor');
  if(root.subject!==root.issuer||!await root.verify({publicKey:root.publicKey,signatureOnly:true}))fail('invalid root signature');
  const nowMs=now.getTime();
  if(!Number.isFinite(nowMs)||nowMs<root.notBefore.getTime()||
    (!historical&&nowMs>=root.notAfter.getTime()))fail('expired trust anchor');
  const factory=certs.length===4&&historical&&
    /^2\.5\.4\.5=[0-9a-f]+$/.test(certs.at(-2).subject)&&
    certs.every(c=>!c.extensions.some(e=>e.type==='1.3.6.1.4.1.11129.2.1.30'));
  for(let i=0;i<certs.length-1;i++){
    const child=certs[i],issuer=certs[i+1];
    if(child.issuer!==issuer.subject||!await child.verify({publicKey:issuer.publicKey,signatureOnly:true}))fail('broken certificate chain');
    if(nowMs<child.notBefore.getTime())fail('certificate not yet valid');
    // Google's factory-provisioned attestation keys cannot rotate. The older
    // Google root key remains pinned above, all signatures/revocations checked.
    // Never waive expiry on a remotely provisioned or unknown chain.
    if(!factory&&nowMs>=child.notAfter.getTime())fail('certificate expired');
    const ca=issuer.extensions.find(e=>e.type==='2.5.29.19');
    const use=issuer.extensions.find(e=>e.type==='2.5.29.15');
    // Older Google factory attestation certificates sign the leaf while
    // declaring ca=false + digitalSignature rather than keyCertSign. Accept
    // that exception ONLY at the leaf edge of a pinned, four-cert factory path.
    const factoryAttester=factory&&i===0&&ca instanceof BasicConstraintsExtension&&
       ca.ca===false&&use instanceof KeyUsagesExtension&&!!(use.usages&KeyUsageFlags.digitalSignature);
    if(!factoryAttester&&(!(ca instanceof BasicConstraintsExtension)||!ca.ca||
       !(use instanceof KeyUsagesExtension)||!(use.usages&KeyUsageFlags.keyCertSign)))
       fail('invalid CA authorization');
  }
  const serials=certs.map(c=>c.serialNumber.toLowerCase().replace(/^0+(?=[0-9a-f])/,'')).map(s=>s||'0');
  requireNotRevoked(serials,revocations);
  let chosen=-1;
  for(let i=certs.length-2;i>=0;i--)if(certs[i].extensions.some(e=>e.type===ATTESTATION_OID)){chosen=i;break;}
  if(chosen<0)fail('missing Android attestation extension');
  if(chosen!==0||!certs[0].publicKey.equal(certs[chosen].publicKey))fail('attestation does not certify leaf key');
  const extension=certs[chosen].extensions.find(e=>e.type===ATTESTATION_OID);
  let desc;
  for(const schema of [KeyMintKeyDescription,KeyDescription,NonStandardKeyMintKeyDescription,NonStandardKeyDescription]){
    try{desc=AsnConvert.parse(extension.value,schema);break;}catch{/* try compatible Android schema */}
  }
  if(!desc)fail('unparseable key authorization');
  const hardware=desc.hardwareEnforced??desc.teeEnforced;
  const keyLevel=desc.keyMintSecurityLevel??desc.keymasterSecurityLevel;
  if(![1,2].includes(desc.attestationSecurityLevel)||![1,2].includes(keyLevel))fail('not hardware attested');
  if(decoder.decode(desc.attestationChallenge.buffer)!==enrollmentPayload(account,nonce))fail('wrong enrollment challenge');
  const appData=prop(desc.softwareEnforced,'attestationApplicationId')??prop(hardware,'attestationApplicationId');
  if(!appData?.buffer)fail('app identity missing');
  const app=AsnConvert.parse(appData.buffer,AttestationApplicationId);
  if(app.packageInfos?.length!==1||decoder.decode(app.packageInfos[0].packageName)!=='app.sabha.personal'||
     app.signatureDigests?.length!==1||hex(new Uint8Array(app.signatureDigests[0]))!==appSigningDigest)
    fail('application or signing certificate mismatch');
  const boot=prop(hardware,'rootOfTrust');
  if(!boot||boot.deviceLocked!==true||boot.verifiedBootState!==0)fail('unlocked or unverified boot');
  if(prop(hardware,'algorithm')!==3||prop(hardware,'ecCurve')!==1||prop(hardware,'keySize')!==256||
    prop(hardware,'origin')!==0||!values(hardware,'purpose').includes(2)||
    !values(hardware,'digest').includes(4))fail('wrong EC signing-key policy');
  // Keymaster HW_AUTH_FINGERPRINT=2; HW_AUTH_PASSWORD=1. Reject mixed auth,
  // credentials, noAuthRequired, and ANY authorization timeout (per-use only).
  if(prop(hardware,'userAuthType')!==2||prop(hardware,'authTimeout')!==undefined||
    prop(hardware,'noAuthRequired')!==undefined||prop(desc.softwareEnforced,'noAuthRequired')!==undefined||
    prop(desc.softwareEnforced,'authTimeout')!==undefined||
    (prop(desc.softwareEnforced,'userAuthType')!==undefined&&prop(desc.softwareEnforced,'userAuthType')!==2))
    fail('not biometric-only per operation');
  if(prop(hardware,'unlockedDeviceRequired')!==undefined||prop(hardware,'allowWhileOnBody')!==undefined)
    fail('unsupported key authorization');
  const spki=new Uint8Array(certs[0].publicKey.rawData);
  try{await crypto.subtle.importKey('spki',spki,{name:'ECDSA',namedCurve:'P-256'},false,['verify']);}
  catch{fail('leaf is not an EC P-256 verification key');}
  return {public_key_spki:to64(spki),attestation_fingerprint:await hash(der[0]),cert_serials:serials};
}
