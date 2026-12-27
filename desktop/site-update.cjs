const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { PINNED_SITE } = require('./navigation.cjs');

const SCHEMA = 'sabha-site-bundle-v1';
const MAX_TOTAL = 60_000_000;
const MAX_FILE = 25_000_000;
const HEX = /^[0-9a-f]{64}$/;
// A downloaded manifest is controlled by the website host, not a code-signing
// authority. Even a self-consistent manifest must not add executable pages or
// quietly turn on optional two-device page syncing before its acceptance gate.
const allowed = p => p === 'index.html' || p === 'recover.html' ||
  p === 'manifest.webmanifest' || /^icons\/icon(?:-192|-512)?\.(?:png|svg)$/.test(p) ||
  /^assets\/[A-Za-z0-9._-]+\.(?:js|css|ttf|woff2)$/.test(p);
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
function verifyManifest(raw) {
  if (!raw || raw.schema !== SCHEMA || raw.pageSyncEnabled !== false ||
      !HEX.test(raw.version) || !Array.isArray(raw.files) ||
      raw.files.length < 2 || raw.files.length > 100) throw new Error('Unrecognised site manifest');
  let total = 0;
  const seen = new Set();
  for (const file of raw.files) {
    if (!file || typeof file.path !== 'string' || !/^[A-Za-z0-9._/-]+$/.test(file.path) ||
        file.path.startsWith('/') || file.path.split('/').some(s => !s || s === '.' || s === '..') ||
        file.path === 'sabha-release.json' || !allowed(file.path) || seen.has(file.path) ||
        !Number.isSafeInteger(file.size) || file.size < 0 || file.size > MAX_FILE || !HEX.test(file.sha256))
      throw new Error('Unsafe site manifest entry');
    seen.add(file.path); total += file.size;
  }
  if (total > MAX_TOTAL || !seen.has('index.html') || !seen.has('recover.html') ||
      sha(Buffer.from(JSON.stringify(raw.files))) !== raw.version)
    throw new Error('Incomplete or inconsistent site manifest');
  return raw;
}
async function limited(response,limit) {
  if (!response.ok || !response.body) throw new Error('Site download failed');
  const chunks = [];let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > limit) throw new Error('Site response exceeds safety limit');
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}
async function fetchPinned(url,fetcher,deadline) {
  const remaining = Math.min(12_000,deadline-Date.now());
  if(remaining<=0)throw new Error('Site update exceeded startup time limit');
  const response = await fetcher(url,{redirect:'error',signal:AbortSignal.timeout(remaining)});
  if (new URL(response.url).origin !== new URL(PINNED_SITE).origin || response.url !== url)
    throw new Error('Site download was redirected');
  return response;
}
async function verifyDirectory(root,manifest) {
  for (const file of manifest.files) {
    const bytes = await fs.readFile(path.join(root,file.path));
    if (bytes.length !== file.size || sha(bytes) !== file.sha256)
      throw new Error('A cached site asset failed verification');
  }
  return root;
}
async function cachedSite(cache) {
  try {
    const pointer = JSON.parse(await fs.readFile(path.join(cache,'current.json'),'utf8'));
    if (!HEX.test(pointer.version)) throw new Error('Invalid cached site pointer');
    const root = path.join(cache,pointer.version);
    const manifest = verifyManifest(JSON.parse(await fs.readFile(path.join(root,'sabha-release.json'),'utf8')));
    if (manifest.version !== pointer.version) throw new Error('Cached site version mismatch');
    return await verifyDirectory(root,manifest);
  } catch { return null; }
}
async function downloadSite(cache,fetcher) {
  const deadline=Date.now()+30_000;
  const manifestURL = new URL('sabha-release.json',PINNED_SITE).href;
  const manifestBytes = await limited(await fetchPinned(manifestURL,fetcher,deadline),1_000_000);
  const manifest = verifyManifest(JSON.parse(manifestBytes.toString('utf8')));
  const root = path.join(cache,manifest.version);
  try { await verifyDirectory(root,manifest); }
  catch {
    // Download into a fresh temporary directory. NEVER serve a partial update.
    await fs.mkdir(cache,{recursive:true});
    const staging = await fs.mkdtemp(path.join(cache,'staging-'));
    try {
      for (const file of manifest.files) {
        const url = new URL(file.path,PINNED_SITE).href;
        const bytes = await limited(await fetchPinned(url,fetcher,deadline),file.size);
        if (bytes.length !== file.size || sha(bytes) !== file.sha256)
          throw new Error(`Site asset did not match the manifest: ${file.path}`);
        const destination = path.join(staging,file.path);
        await fs.mkdir(path.dirname(destination),{recursive:true});
        await fs.writeFile(destination,bytes);
      }
      await fs.writeFile(path.join(staging,'sabha-release.json'),manifestBytes);
      await verifyDirectory(staging,manifest);
      // Existing version may be corrupt. Remove only this GENERATED cache.
      await fs.rm(root,{recursive:true,force:true});
      await fs.rename(staging,root);
    } finally {await fs.rm(staging,{recursive:true,force:true});}
  }
  await fs.writeFile(path.join(cache,'current.json'),JSON.stringify({version:manifest.version}));
  return root;
}
/** Keep the sabha://bundle storage origin stable across website updates. */
async function resolveSiteRoot(settings,userData,packaged,fetcher=fetch) {
  if (settings.mode !== 'verified-update') return packaged;
  const cache = path.join(userData,'sabha-verified-site');
  try { return await downloadSite(cache,fetcher); }
  catch { return (await cachedSite(cache)) || packaged; }
}
module.exports = { resolveSiteRoot, verifyManifest, downloadSite, cachedSite };
