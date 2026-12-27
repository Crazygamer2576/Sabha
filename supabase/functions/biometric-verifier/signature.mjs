/** The signature half of the future TRUSTED verifier. A valid signature alone
 * NEVER proves that a key required biometric auth; key enrollment MUST first
 * pass Google-rooted Android hardware attestation and revocation policy. */
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const NONCE=/^[a-f0-9]{64}$/;
const B64=/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
export function payload(account,kind,nonce){
  if(typeof account!=='string'||!UUID.test(account)||!['morning','night'].includes(kind)||
    typeof nonce!=='string'||!NONCE.test(nonce))throw new Error('Invalid signed challenge');
  return `sabha-biometric-v1\n${account}\n${kind}\n${nonce}`;
}
export function enrollmentPayload(account,nonce){
  if(typeof account!=='string'||!UUID.test(account)||typeof nonce!=='string'||!NONCE.test(nonce))
    throw new Error('Invalid enrollment challenge');
  return `sabha-biometric-enroll-v1\n${account}\n${nonce}`;
}
function decode64(text,max){
  if(typeof text!=='string'||!text||text.length>max||!B64.test(text))throw new Error('Invalid base64');
  const bytes=Uint8Array.from(atob(text),c=>c.charCodeAt(0));
  if(btoa(String.fromCharCode(...bytes))!==text)throw new Error('Non-canonical base64');
  return bytes;
}
/** Android SHA256withECDSA emits strict DER; WebCrypto ECDSA expects r||s. */
export function strictEcdsaDerToRaw(der){
  if(!(der instanceof Uint8Array)||der.length<8||der.length>72||der[0]!==0x30||der[1]!==der.length-2)
    throw new Error('Invalid ECDSA sequence');
  let pos=2;
  const readInt=()=>{
    if(der[pos++]!==0x02)throw new Error('Not an ECDSA integer');
    const len=der[pos++];
    if(!Number.isInteger(len)||len<1||len>33||pos+len>der.length)throw new Error('Invalid ECDSA integer length');
    let part=der.subarray(pos,pos+len);pos+=len;
    if(part[0]&0x80 || len>1&&part[0]===0 && !(part[1]&0x80))
      throw new Error('Negative or nonminimal ECDSA integer');
    if(part.length===33){if(part[0]!==0 || !(part[1]&0x80))throw new Error('Oversized ECDSA integer');part=part.subarray(1);}
    if(part.length>32||part.every(b=>b===0))throw new Error('ECDSA integer out of range');
    const padded=new Uint8Array(32);padded.set(part,32-part.length);return padded;
  };
  const r=readInt(),s=readInt();
  if(pos!==der.length)throw new Error('Trailing ECDSA bytes');
  const raw=new Uint8Array(64);raw.set(r);raw.set(s,32);return raw;
}
/** Caller must provide a key from a *validated and stored* attestation row. */
export async function verifyEnrolledSignature(spkiBase64,signatureBase64,account,kind,nonce){
  const message=payload(account,kind,nonce);
  const spki=decode64(spkiBase64,512),der=decode64(signatureBase64,128);
  const raw=strictEcdsaDerToRaw(der);
  const key=await crypto.subtle.importKey('spki',spki,{name:'ECDSA',namedCurve:'P-256'},false,['verify']);
  return await crypto.subtle.verify({name:'ECDSA',hash:'SHA-256'},key,raw,new TextEncoder().encode(message));
}
