// The installed Windows shell can eventually load the SAME pinned production
// HTTPS site for ordinary web UI changes. Hosted mode must stay disabled until
// that site has received the final, verified build. Neither mode grants Node
// or Electron APIs to website JavaScript.
const PACKAGED_ENTRY = 'sabha://bundle/index.html';
const PINNED_SITE = 'https://resplendent-tanuki-7a98c9.netlify.app/';
const ALLOWED_PATHS = new Set(['/','/index.html','/recover.html']);
function selectEntry(config) {
  if (!config || config.site !== PINNED_SITE) throw new Error('Unrecognised Sabha site');
  if (config.mode === 'packaged' || config.mode === 'verified-update') return PACKAGED_ENTRY;
  // A direct switch to https:// would abandon the existing sabha:// storage
  // origin. Verified updates are cached under the SAME local origin instead.
  throw new Error('Unrecognised or unsafe Sabha shell mode');
}
function allowedNavigation(target, entry=PACKAGED_ENTRY) {
  try {
    const url=new URL(target),base=new URL(entry);
    return url.protocol===base.protocol && url.hostname===base.hostname && url.port===base.port &&
      !url.username && !url.password && ALLOWED_PATHS.has(url.pathname);
  } catch { return false; }
}
// Retain old public API for the standalone navigation test.
const allowedBundleNavigation=(target)=>allowedNavigation(target,PACKAGED_ENTRY);
module.exports={PACKAGED_ENTRY,PINNED_SITE,selectEntry,allowedNavigation,allowedBundleNavigation};
