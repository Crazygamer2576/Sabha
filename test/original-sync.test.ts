import { describe, expect, it } from 'vitest';
import { webcrypto } from 'node:crypto';
import { PrivateCipher, applySnapshot, snapshot, digest, localSlot, SLOTS } from '../src/ritual/sync-crypto';
// Vitest runs in Node; shipped code uses the browser's built-in SubtleCrypto.
Object.defineProperty(globalThis,'crypto',{value:webcrypto,configurable:true});
function memory():Storage {
  const values = new Map<string,string>();
  return {
    get length(){return values.size;},clear:()=>values.clear(),
    getItem:(k)=>values.get(k)??null,key:(i)=>[...values.keys()][i]??null,
    removeItem:(k)=>{values.delete(k);},setItem:(k,v)=>{values.set(k,v);},
  };
}
describe('four exact localStorage scopes',()=>{
  it('selects only known original app data and never Sabha state',()=>{
    expect(SLOTS).toEqual(['diary','todo','planner','kathaa']);
    const s=memory();
    for(const key of ['jaya-journal','akk-note','dharmaTodo::2026-10-26','mahabharata-yatra','mahabharata-chronicles','kathaa.v2'])s.setItem(key,'yes');
    s.setItem('sabha::original-sync::meta','NEVER UPLOAD');s.setItem('random','NEVER UPLOAD');
    expect(Object.values(snapshot('diary',s))).toEqual(['yes','yes']);
    expect(snapshot('todo',s)).toEqual({'dharmaTodo::2026-10-26':'yes'});
    expect(localSlot('sabha::original-sync::meta')).toBeNull();
    applySnapshot('diary',{'jaya-journal':'new'},s);
    expect(s.getItem('akk-note')).toBeNull();
    expect(s.getItem('random')).toBe('NEVER UPLOAD');
    expect(()=>applySnapshot('diary',{'kathaa.v2':'not allowed'},s)).toThrow();
  });
  it('encrypts with a unique salt/nonce, authenticates slot and passphrase',async()=>{
    const a=new PrivateCipher('separate-strong-secret-2026');
    const data={'jaya-journal':'हिन्दी story 🔒'};
    const first=await a.encrypt('diary',data),second=await a.encrypt('diary',data);
    expect(first.ciphertext).not.toContain('हिन्दी');
    expect(first.salt).not.toBe(second.salt);
    expect(first.nonce).not.toBe(second.nonce);
    expect(await a.decrypt('diary',first)).toEqual(data);
    await expect(a.decrypt('todo',first)).rejects.toThrow();
    await expect(new PrivateCipher('other-secret-incorrect').decrypt('diary',first)).rejects.toThrow('SAME sync passphrase');
    expect(await digest(data)).toBe(await digest({'jaya-journal':'हिन्दी story 🔒'}));
    expect(await digest({'jaya-journal':'first','akk-draft':'second'})).toBe(
      await digest({'akk-draft':'second','jaya-journal':'first'}));
    a.clear();
  });
  it('rejects an oversized decrypted original before it reaches localStorage',async()=>{
    const cipher=new PrivateCipher('oversized-originals-passphrase-2026');
    const huge=Object.fromEntries(Array.from({length:10001},(_,i)=>[`akk-${i}`,'x']));
    const encrypted=await cipher.encrypt('diary',huge);
    await expect(cipher.decrypt('diary',encrypted)).rejects.toThrow('too many entries');
    const s=memory();s.setItem('jaya-journal','keep');
    expect(()=>applySnapshot('diary',huge,s)).toThrow('Invalid snapshot');
    expect(s.getItem('jaya-journal')).toBe('keep');
  });
});
