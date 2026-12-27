const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash, verify } = require('node:crypto');
// Dedicated owner-provided Sabha Store host for FUTURE native-app binaries.
// This is not the separate, still-unpublished website/UI bundle origin.
// Older installed shells pin the earlier origin and cannot be retargeted by
// changing a web page. No native feed is published while device tests are open.
const NATIVE_RELEASE_SITE='https://sabhastore.netlify.app/';

// An installed shell must never execute an unsigned native binary from the
// website. The private RSA signing key lives OUTSIDE this repository; only the
// corresponding public key is shipped with the apps. Staging is not install.
const SCHEMA='sabha-native-release-v1';
const MAX_BYTES=750_000_000;
const pinnedOrigin=new URL(NATIVE_RELEASE_SITE).origin;
function canonical(item){
  return [SCHEMA,item.platform,String(item.versionCode),item.versionName,
    item.path,String(item.size),item.sha256,''].join('\n');
}
function validPath(platform,p){
  if(typeof p!=='string'||p.length>160)return false;
  return platform==='android'
    ? /^native\/android\/[A-Za-z0-9][A-Za-z0-9._-]*\.apk$/.test(p)
    : /^native\/windows\/[A-Za-z0-9][A-Za-z0-9._-]*\.exe$/.test(p); // Only the NSIS strategy under review.
}
function verifyNativeRelease(item,{platform,currentVersionCode,publicKey}){
  const fields=['schema','platform','versionCode','versionName','path','size','sha256','signature'];
  if(!item||typeof item!=='object'||Array.isArray(item)||
    Object.keys(item).sort().join('|')!==fields.sort().join('|')||
    item.schema!==SCHEMA||item.platform!==platform||
    !['android','windows'].includes(platform)||
    !Number.isSafeInteger(item.versionCode)||item.versionCode<1||item.versionCode>1_000_000_000||
    !Number.isSafeInteger(currentVersionCode)||currentVersionCode<0||
    !/^[0-9]+(?:\.[0-9]+){1,3}(?:-[A-Za-z0-9._-]+)?$/.test(item.versionName)||
    !validPath(platform,item.path)||
    !Number.isSafeInteger(item.size)||item.size<1||item.size>(platform==='android'?100_000_000:MAX_BYTES)||
    typeof item.sha256!=='string'||!/^[a-f0-9]{64}$/.test(item.sha256)||
    typeof item.signature!=='string'||!/^[A-Za-z0-9+/]+={0,2}$/.test(item.signature)||
    item.signature.length>1024)throw new Error('Invalid native update manifest');
  const sig=Buffer.from(item.signature,'base64');
  if(sig.toString('base64')!==item.signature||
    !verify('sha256',Buffer.from(canonical(item),'utf8'),publicKey,sig))
    throw new Error('Native update signature did not verify');
  if(item.versionCode<=currentVersionCode)return null; // Never downgrade.
  const url=new URL(item.path,NATIVE_RELEASE_SITE);
  if(url.origin!==pinnedOrigin||url.pathname!==`/${item.path}`||url.search||url.hash)
    throw new Error('Native update is not on the pinned site');
  return {...item,url:url.href};
}
async function fetchManifest(platform,fetcher=fetch){
  if(!['android','windows'].includes(platform))throw new Error('Unsupported platform');
  const url=new URL(`native-${platform}.json`,NATIVE_RELEASE_SITE).href;
  const response=await fetcher(url,{redirect:'error',signal:AbortSignal.timeout(12_000)});
  if(response.status!==200||response.url!==url||!response.body)throw new Error('Native update feed unavailable or redirected');
  const chunks=[];let length=0;
  for await(const chunk of response.body){
    length+=chunk.length;if(length>4096)throw new Error('Native update feed is too large');
    chunks.push(Buffer.from(chunk));
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
/** Download ONLY a signed, SHA-256-matched newer binary to private storage.
 * No code here runs an installer or changes app data. That needs separate
 * platform-specific confirmation and real-device/Windows testing. */
async function stageNativeRelease(item,opts){
  const release=verifyNativeRelease(item,opts);
  if(!release)return null;
  const {dir,fetcher=fetch}=opts;
  const response=await fetcher(release.url,{redirect:'error',signal:AbortSignal.timeout(90_000)});
  if(response.status!==200||response.url!==release.url||!response.body)
    throw new Error('Native update download unavailable or redirected');
  await fs.mkdir(dir,{recursive:true});
  const filename=path.join(dir,`${release.platform}-${release.versionCode}-${release.sha256.slice(0,16)}${path.extname(release.path)}`);
  const staging=filename+'.partial-'+process.pid+'-'+Date.now();
  let file;
  try{
    file=await fs.open(staging,'wx',0o600);
    const sha=createHash('sha256');let count=0;
    for await(const chunk of response.body){
      count+=chunk.length;
      if(count>release.size)throw new Error('Native update exceeded signed size');
      sha.update(chunk);await file.writeFile(chunk);
    }
    await file.sync();await file.close();file=null;
    if(count!==release.size||sha.digest('hex')!==release.sha256)
      throw new Error('Native update failed signed size/hash verification');
    await fs.rename(staging,filename);
    return {file:filename,versionCode:release.versionCode,versionName:release.versionName};
  }finally{if(file)await file.close();await fs.rm(staging,{force:true});}
}
module.exports={NATIVE_RELEASE_SITE,SCHEMA,canonical,verifyNativeRelease,fetchManifest,stageNativeRelease};
