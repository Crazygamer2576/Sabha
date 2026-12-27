import { describe, expect, it } from 'vitest';

import { applyImport, sniff } from '../src/core/backup';
import { emptyData } from '../src/core/types';
import { decryptOldBook } from '../src/core/vault-import';

/* A synthetic file encrypted with the exact algorithm in the original. */
const DEV = Array.from('कखगघङचछजझञटठडढणतथदधनपफबभमयरलवशषसहअआइईउऊऋएऐओऔ०१२३४५६७८९ािीुूेैोौॐ');
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const te = new TextEncoder();

function b64(b: Uint8Array): string {
  let s = '';
  for (const c of b) s += String.fromCharCode(c);
  return btoa(s);
}

async function seal(key: CryptoKey, bytes: Uint8Array): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: new Uint8Array(iv) }, key, new Uint8Array(bytes)));
  const out = new Uint8Array(12 + encrypted.length);
  out.set(iv);
  out.set(encrypted, 12);
  return b64(out);
}

async function fixture(): Promise<object> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const keyBytes = crypto.getRandomValues(new Uint8Array(32));
  const base = await crypto.subtle.importKey('raw', te.encode('old-passcode'), 'PBKDF2', false, ['deriveKey']);
  const wrapKey = await crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: 10_000, hash: 'SHA-256' }, base,
    { name: 'AES-GCM', length: 256 }, false, ['encrypt'],
  );
  const contentKey = await crypto.subtle.importKey('raw', keyBytes, 'AES-GCM', false, ['encrypt']);
  const book = {
    app: 'aaj-ki-kahaani', exported: '2025-10-25T00:00:00.000Z',
    user: { name: 'Parth' }, parvas: ['Vana Parva'],
    entries: [{ id: 1729800000000, ts: '2025-10-24T14:00:00.000Z', title: 'Aaj ka yudh', body: 'Sab thik tha', vow: 'Kal padhna' }],
  };
  const ciphertext = await seal(contentKey, te.encode(JSON.stringify(book)));
  const devanagari = [...ciphertext.replace(/=+$/, '')].map((c) => DEV[B64.indexOf(c)]).join('');
  return {
    app: 'aaj-ki-kahaani-enc',
    vault: { v: 1, iter: 10_000, salt: b64(salt), wp: await seal(wrapKey, keyBytes), rsalt: b64(salt), wr: '' },
    blob: '॥॥' + devanagari,
  };
}

describe('Aaj Ki Kahaani sealed backup', () => {
  it('recognises the real encrypted export wrapper', async () => {
    expect(sniff(await fixture())).toBe('kahaani-sealed');
  });

  it('decrypts locally, then imports its chapters and profile', async () => {
    const sealed = await fixture();
    const book = await decryptOldBook(sealed, 'old-passcode');
    const r = applyImport(book, emptyData());
    expect(r.format).toBe('kahaani-book');
    expect(r.data.kahaani.profile.name).toBe('Parth');
    expect(r.data.kahaani.parvas.map((x) => x.name)).toEqual(['Vana Parva']);
    expect(r.data.kahaani.entries[0]!.title).toBe('Aaj ka yudh');
    expect(r.data.kahaani.entries[0]!.vow).toBe('Kal padhna');
  });

  it('rejects a bad passcode without revealing the book', async () => {
    await expect(decryptOldBook(await fixture(), 'wrong')).rejects.toThrow(/Wrong passcode/);
  });

  it('will not duplicate chapters on a second import', async () => {
    const book = await decryptOldBook(await fixture(), 'old-passcode');
    const first = applyImport(book, emptyData());
    const second = applyImport(book, first.data);
    expect(second.data.kahaani.entries).toHaveLength(1);
  });
});
