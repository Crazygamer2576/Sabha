/**
 * Reader for Aaj Ki Kahaani's "Gupt Lipi" backup, implemented independently
 * from the original app so its exported .json works on a different origin.
 *
 * Original: PBKDF2-SHA256(iter), AES-GCM-256, IV prepended to ciphertext;
 * backup blob is base64 mapped to a 64-character Devanagari alphabet and
 * prefixed with ॥॥. Passcodes/recovery keys never enter localStorage.
 *
 * NOTE: the imported chapters are not encrypted at rest by this suite;
 * the import UI warns about that explicitly before asking for a secret.
 */

const DEV = Array.from('कखगघङचछजझञटठडढणतथदधनपफबभमयरलवशषसहअआइईउऊऋएऐओऔ०१२३४५६७८९ािीुूेैोौॐ');
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const A32 = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const encode = new TextEncoder();
const decode = new TextDecoder();

type SealedBackup = {
  app: 'aaj-ki-kahaani-enc';
  vault: {
    iter: number;
    salt: string;
    wp: string;
    rsalt: string;
    wr: string;
  };
  blob: string;
};

function fromDev(text: string): string {
  let out = '';
  for (const c of text) {
    const index = DEV.indexOf(c);
    if (index === -1) throw new Error('The cipher alphabet in this file is not recognised.');
    out += B64[index];
  }
  return out + '='.repeat((4 - (out.length % 4)) % 4);
}

function b64bytes(input: string): Uint8Array {
  return Uint8Array.from(atob(input), (c) => c.charCodeAt(0));
}

async function open(key: CryptoKey, payload: string): Promise<Uint8Array> {
  const bytes = b64bytes(payload);
  if (bytes.length < 29) throw new Error('The encrypted file is incomplete.');
  const plain = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: bytes.slice(0, 12) },
    key,
    bytes.slice(12),
  );
  return new Uint8Array(plain);
}

async function kdf(secret: string, salt: string, iterations: number): Promise<CryptoKey> {
  if (iterations < 10_000 || iterations > 2_000_000) throw new Error('Invalid encryption parameters.');
  const key = await crypto.subtle.importKey('raw', encode.encode(secret), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt: new Uint8Array(b64bytes(salt)), iterations },
    key,
    { name: 'AES-GCM', length: 256 },
    false,
    ['decrypt'],
  );
}

function recNorm(s: string): string {
  return s.toUpperCase().replace(/O/g, '0').replace(/[IL]/g, '1').replace(/[^0-9A-Z]/g, '');
}

async function checkRecovery(raw: string): Promise<string> {
  const n = recNorm(raw);
  if (n.length === 32) return n;
  if (n.length !== 36) throw new Error('Recovery key must be 32 or 36 characters.');
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', encode.encode(n.slice(0, 32))));
  let bits = '';
  for (const b of bytes) bits += b.toString(2).padStart(8, '0');
  const checksum = Array.from({ length: 4 }, (_, i) => A32[parseInt(bits.slice(i * 5, i * 5 + 5), 2)]).join('');
  if (checksum !== n.slice(32)) throw new Error('Recovery key has a typo.');
  return n.slice(0, 32);
}

/** Decrypts on-device using the secret; returns the original bookData() object. */
export async function decryptOldBook(input: unknown, secret: string): Promise<unknown> {
  if (!input || typeof input !== 'object') throw new Error('Not a sealed Aaj Ki Kahaani backup.');
  const b = input as SealedBackup;
  if (b.app !== 'aaj-ki-kahaani-enc' || !b.vault || !b.blob?.startsWith('॥॥')) {
    throw new Error('Not a sealed Aaj Ki Kahaani backup.');
  }
  if (!crypto?.subtle) throw new Error('This browser cannot decrypt the old backup. Use HTTPS or localhost.');

  const vault = b.vault;
  let raw: Uint8Array | null = null;
  try {
    raw = await open(await kdf(secret, vault.salt, vault.iter), vault.wp);
  } catch {
    // The original also tries the recovery key when the passcode fails.
    try {
      const rec = await checkRecovery(secret);
      raw = await open(await kdf(rec, vault.rsalt, vault.iter), vault.wr);
    } catch {
      throw new Error('Wrong passcode or recovery key. The file was not changed.');
    }
  }

  if (raw.length !== 32) throw new Error('The old vault key is incomplete.');
  const contentKey = await crypto.subtle.importKey('raw', new Uint8Array(raw), 'AES-GCM', false, ['decrypt']);
  const plain = await open(contentKey, fromDev(b.blob.slice(2)));
  const parsed: unknown = JSON.parse(decode.decode(plain));
  if (!parsed || typeof parsed !== 'object' || (parsed as { app?: string }).app !== 'aaj-ki-kahaani') {
    throw new Error('Decrypted data is not an Aaj Ki Kahaani book.');
  }
  return parsed;
}
