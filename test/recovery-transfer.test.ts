import { describe,it,expect } from 'vitest';
import 'fake-indexeddb/auto';
import { webcrypto } from 'node:crypto';
import { PrivateCipher } from '../src/ritual/sync-crypto';
import { archiveVerifiedOriginals,listRecovery } from '../src/ritual/sync-rescue';
import { exportOriginalRecovery,importOriginalRecovery } from '../src/ritual/recovery-transfer';
Object.defineProperty(globalThis,'crypto',{value:webcrypto,configurable:true});

describe('portable encrypted recovery for the exact original apps',()=>{
 it('exports only ciphertext and imports verified choices without replacing active data',async()=>{
  const account='portable-recovery-1',cipher=new PrivateCipher('LongPrivateTestPassphrase2026!');
  await archiveVerifiedOriginals(account,'diary',cipher,{'jaya-journal':'secret diary'});
  await archiveVerifiedOriginals(account,'todo',cipher,{'dharmaTodo::2026-11-01':'secret task'});
  const file=await exportOriginalRecovery(account,cipher);
  expect(file).not.toContain('secret diary');expect(file).not.toContain('secret task');
  const before=(await listRecovery(account)).length;
  await expect(importOriginalRecovery('another-account',cipher,file)).rejects.toThrow('different account');
  await expect(importOriginalRecovery(account,new PrivateCipher('wrong-long-passphrase-2026'),file)).rejects.toThrow();
  const altered=JSON.parse(file);
  altered.copies[1].cipher.ciphertext='AAAAAAAAAAAAAAAAAAAAAAAA';
  await expect(importOriginalRecovery(account,cipher,JSON.stringify(altered))).rejects.toThrow();
  expect((await listRecovery(account)).length).toBe(before); // Invalid file must not partially write.
  expect(await importOriginalRecovery(account,cipher,file)).toBe(2);
  const after=await listRecovery(account);
  expect(after.length).toBe(before+2);
  expect(await cipher.decrypt('diary',after.find(x=>x.slot==='diary')!.cipher)).toEqual({'jaya-journal':'secret diary'});
  expect(await cipher.decrypt('todo',after.find(x=>x.slot==='todo')!.cipher)).toEqual({'dharmaTodo::2026-11-01':'secret task'});
 });
 it('rejects a forged id/account without replacing an existing backup',async()=>{
  const account='portable-recovery-2',cipher=new PrivateCipher('AnotherPrivateTestPassphrase2026!');
  await archiveVerifiedOriginals(account,'diary',cipher,{'jaya-journal':'original entry'});
  const file=JSON.parse(await exportOriginalRecovery(account,cipher));
  file.copies[0].id=1;file.copies[0].account='unrelated-account';
  const count=(await listRecovery(account)).length;
  await importOriginalRecovery(account,cipher,JSON.stringify(file));
  expect((await listRecovery(account)).length).toBe(count+1);
  expect((await listRecovery('unrelated-account')).length).toBe(0);
 });
});
