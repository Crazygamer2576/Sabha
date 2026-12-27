export type Slot = 'diary' | 'todo' | 'planner' | 'kathaa';
export const SLOTS: Slot[] = ['diary','todo','planner','kathaa'];
const enc = new TextEncoder(), dec = new TextDecoder();
const b64 = (u: Uint8Array): string => {
  let result = '';
  for (let i = 0; i < u.length; i += 0x8000) result += String.fromCharCode(...u.subarray(i,i+0x8000));
  return btoa(result);
};
const unb64 = (s: string): Uint8Array => Uint8Array.from(atob(s),ch=>ch.charCodeAt(0));
export interface Cipher { salt:string; nonce:string; ciphertext:string; }
export const localSlot = (key: string): Slot | null => {
  if (key === 'jaya-journal' || key.startsWith('akk-')) return 'diary';
  if (key.startsWith('dharmaTodo::')) return 'todo';
  if (key === 'mahabharata-yatra' || key === 'mahabharata-chronicles') return 'planner';
  if (key === 'kathaa.v2') return 'kathaa';
  return null;
};
export function snapshot(slot: Slot, storage: Storage): Record<string,string> {
  const data:Record<string,string> = {};
  for (let i=0;i<storage.length;i++) {
    const key=storage.key(i);
    if (key && localSlot(key)===slot) { const value=storage.getItem(key); if(value!==null)data[key]=value; }
  }
  return Object.fromEntries(Object.entries(data).sort(([a],[b])=>a.localeCompare(b)));
}
export function applySnapshot(slot: Slot, data: Record<string,string>, storage: Storage): void {
  if (typeof data !== 'object' || !data || Array.isArray(data)) throw new Error('Invalid snapshot');
  if (Object.keys(data).length>10000 || Object.entries(data).some(([k,v]) => localSlot(k)!==slot || typeof v!=='string')) throw new Error('Invalid snapshot keys');
  const old=snapshot(slot,storage);
  const newKeys:string[]=[];
  try {
    // Write replacements before pruning stale keys. A failed write must not
    // silently leave a partially replaced diary or task list.
    for (const [key,value] of Object.entries(data)) {
      storage.setItem(key,value);
      if (!(key in old)) newKeys.push(key);
    }
    for (const key of Object.keys(old)) if (!(key in data)) storage.removeItem(key);
  } catch (cause) {
    try {
      // Drop only NEW keys that this operation wrote, and only if unchanged.
      for (const key of newKeys) if (storage.getItem(key)===data[key]) storage.removeItem(key);
      for (const [key,value] of Object.entries(old)) {
        const current=storage.getItem(key);
        if (current===value) continue;
        if (current!==null && current!==data[key]) throw new Error('Concurrent local edit; automatic rollback stopped');
        storage.setItem(key,value);
      }
      if (JSON.stringify(snapshot(slot,storage))!==JSON.stringify(old))
        throw new Error('Local data changed during rollback');
    } catch {
      throw new Error('Original-app replacement was interrupted and rollback could not be verified. Keep this device; encrypted recovery copies remain available.',{cause});
    }
    throw new Error('Original-app replacement was interrupted; prior local values were restored.',{cause});
  }
}
export const digest = async (data:Record<string,string>): Promise<string> => {
  const sorted=Object.fromEntries(Object.entries(data).sort(([a],[b])=>a.localeCompare(b)));
  return b64(new Uint8Array(await crypto.subtle.digest('SHA-256',enc.encode(JSON.stringify(sorted)))));
};
export class PrivateCipher {
  private keys = new Map<string,CryptoKey>();
  constructor(private passphrase:string) { if (passphrase.length<12) throw new Error('Use at least 12 characters for the private sync passphrase.'); }
  private async key(salt:string): Promise<CryptoKey> {
    const cached=this.keys.get(salt);if(cached)return cached;
    const material=await crypto.subtle.importKey('raw',enc.encode(this.passphrase),'PBKDF2',false,['deriveKey']);
    const key=await crypto.subtle.deriveKey({name:'PBKDF2',salt:unb64(salt) as BufferSource,iterations:310000,hash:'SHA-256'},material,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
    this.keys.set(salt,key);return key;
  }
  async encrypt(slot:Slot, data:Record<string,string>): Promise<Cipher> {
    const salt=b64(crypto.getRandomValues(new Uint8Array(16)));
    const nonce=b64(crypto.getRandomValues(new Uint8Array(12)));
    const plaintext=enc.encode(JSON.stringify(data));
    const ciphertext=new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv:unb64(nonce) as BufferSource,additionalData:enc.encode('sabha-original-v1:'+slot)},await this.key(salt),plaintext));
    return {salt,nonce,ciphertext:b64(ciphertext)};
  }
  async decrypt(slot:Slot, data:Cipher): Promise<Record<string,string>> {
    try {
      const raw=await crypto.subtle.decrypt({name:'AES-GCM',iv:unb64(data.nonce) as BufferSource,additionalData:enc.encode('sabha-original-v1:'+slot)},await this.key(data.salt),unb64(data.ciphertext) as BufferSource);
      const result=JSON.parse(dec.decode(raw));
      if (!result || typeof result!=='object' || Array.isArray(result) || Object.keys(result).length>10000 ||
          Object.entries(result).some(([k,v])=>localSlot(k)!==slot||typeof v!=='string')) throw new Error('Invalid snapshot');
      return result;
    } catch(error) {
      if(error instanceof Error&&error.message==='Invalid snapshot')
        throw new Error('Encrypted original contained invalid keys or too many entries. Local data was kept; do not overwrite it.');
      throw new Error('Cannot decrypt this app. Check that you entered the SAME sync passphrase on both devices.');
    }
  }
  /** Separate authenticated domain for the device-only at-rest copy. */
  async encryptVault(data:Record<string,string>,account:string):Promise<Cipher> {
    if(!account)throw new Error('Account required for local vault');
    const salt=b64(crypto.getRandomValues(new Uint8Array(16)));
    const nonce=b64(crypto.getRandomValues(new Uint8Array(12)));
    const ciphertext=new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv:unb64(nonce) as BufferSource,
      additionalData:enc.encode('sabha-local-vault-v1:'+account)},await this.key(salt),enc.encode(JSON.stringify(data))));
    return {salt,nonce,ciphertext:b64(ciphertext)};
  }
  async decryptVault(payload:Cipher,account:string):Promise<Record<string,string>> {
    try {
      const raw=await crypto.subtle.decrypt({name:'AES-GCM',iv:unb64(payload.nonce) as BufferSource,
        additionalData:enc.encode('sabha-local-vault-v1:'+account)},await this.key(payload.salt),unb64(payload.ciphertext) as BufferSource);
      const values=JSON.parse(dec.decode(raw));
      if(!values||typeof values!=='object'||Array.isArray(values)||Object.entries(values).some(([k,v])=>
        (k!=='sadhana::suite::v1'&&!localSlot(k))||typeof v!=='string'))throw new Error('Invalid vault data');
      return values as Record<string,string>;
    }catch{throw new Error('Local data could not be unlocked. Check the same private sync passphrase; nothing was removed.');}
  }
  /** Account-bound encryption for separately synced paper-page self-reports. */
  async encryptPages(account:string, days:Record<string,number>):Promise<Cipher> {
    if(!account)throw new Error('Account required for private pages');
    const salt=b64(crypto.getRandomValues(new Uint8Array(16)));
    const nonce=b64(crypto.getRandomValues(new Uint8Array(12)));
    const ciphertext=new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv:unb64(nonce) as BufferSource,
      additionalData:enc.encode('sabha-pages-v1:'+account)},await this.key(salt),enc.encode(JSON.stringify(days))));
    return {salt,nonce,ciphertext:b64(ciphertext)};
  }
  async decryptPages(account:string, payload:Cipher):Promise<Record<string,number>> {
    try {
      if(!account)throw new Error('Account required');
      const raw=await crypto.subtle.decrypt({name:'AES-GCM',iv:unb64(payload.nonce) as BufferSource,
        additionalData:enc.encode('sabha-pages-v1:'+account)},await this.key(payload.salt),unb64(payload.ciphertext) as BufferSource);
      const days:unknown=JSON.parse(dec.decode(raw));
      if(!days||typeof days!=='object'||Array.isArray(days)||Object.keys(days).length>10000||
        Object.entries(days).some(([date,value])=>!validPageDay(date,value)))throw new Error('Invalid pages');
      return days as Record<string,number>;
    }catch{throw new Error('Encrypted page reports could not be decrypted. Check the same private sync passphrase; no local values were overwritten.');}
  }
  clear():void { this.keys.clear();this.passphrase=''; }
}
/** Reject non-ISO dates and out-of-range values rather than silently losing entries. */
export function validPageDay(day:string,value:unknown):value is number {
  return /^\d{4}-\d{2}-\d{2}$/.test(day)&&!Number.isNaN(Date.parse(day+'T00:00:00Z'))&&
    new Date(day+'T00:00:00Z').toISOString().slice(0,10)===day&&
    Number.isInteger(value)&&Number(value)>=0&&Number(value)<=500;
}
