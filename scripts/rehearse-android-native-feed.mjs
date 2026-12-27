// Host-only TEST rehearsal using real APK bytes, a disposable RSA feed key and
// a mocked HTTPS response. Never touches the owner's phone, actual feed key,
// pinned website or Android installer. This is NOT an in-app acceptance test.
import {readFile,mkdtemp,readdir,rm,stat} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash,generateKeyPairSync,sign} from 'node:crypto';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const {NATIVE_RELEASE_SITE}=require('../desktop/native-release.cjs');
const {SCHEMA,canonical,verifyNativeRelease,stageNativeRelease}=require('../desktop/native-release.cjs');
const [file,rawNext,rawInstalled]=process.argv.slice(2);
const next=Number(rawNext),installed=Number(rawInstalled);
if(!file||process.argv.length!==5||!Number.isSafeInteger(next)||!Number.isSafeInteger(installed)||
   next<=installed||installed<1||next>1_000_000_000)
  throw new Error('Usage: node scripts/rehearse-android-native-feed.mjs CANDIDATE.apk NEXT_CODE BASELINE_CODE');
const apk=await readFile(file),meta=await stat(file);
if(meta.size!==apk.length||apk.length<1||apk.length>100_000_000)
  throw new Error('Candidate APK is empty/too large or changed during read');
const sdk=process.env.ANDROID_HOME||process.env.ANDROID_SDK_ROOT;
if(!sdk)throw new Error('Set ANDROID_HOME to the Android SDK for real APK version inspection');
const badging=execFileSync(join(sdk,'build-tools','35.0.0','aapt'),['dump','badging',file],
  {encoding:'utf8',timeout:15_000,maxBuffer:2_000_000});
const identity=/^package: name='([^']+)' versionCode='(\d+)' versionName='([^']+)'/m.exec(badging);
if(!identity||identity[1]!=='app.sabha.personal'||Number(identity[2])!==next)
  throw new Error('APK package/version does not match the declared next code');
const hash=createHash('sha256').update(apk).digest('hex');
// Not Sabha's production private key: a fresh ephemeral pair proves the
// parser/stager protocol only. It cannot authorize an actual installed app.
const {publicKey,privateKey}=generateKeyPairSync('rsa',{modulusLength:2048});
const item={schema:SCHEMA,platform:'android',versionCode:next,versionName:identity[3],
  path:`native/android/INTERNAL-TEST-Sabha-${next}.apk`,size:apk.length,sha256:hash};
const feed={...item,signature:sign('sha256',Buffer.from(canonical(item),'utf8'),privateKey).toString('base64')};
const url=new URL(item.path,NATIVE_RELEASE_SITE).href;
const opts={platform:'android',currentVersionCode:installed,publicKey};
if(verifyNativeRelease(feed,opts)?.url!==url||
   verifyNativeRelease(feed,{...opts,currentVersionCode:next})!==null)
  throw new Error('Newer/rollback check failed');
let refusedBadSignature=false;
try{verifyNativeRelease({...feed,sha256:'0'.repeat(64)},opts);}
catch{refusedBadSignature=true;}
if(!refusedBadSignature)throw new Error('Tampered signed metadata accepted');
const folder=await mkdtemp(join(tmpdir(),'sabha-test-feed-'));
const response=(bytes)=>{
  const result=new Response(bytes,{status:200});
  Object.defineProperty(result,'url',{value:url});
  return result;
};
try{
  let requests=0;
  const good=await stageNativeRelease(feed,{...opts,dir:folder,fetcher:async requested=>{
    if(requested!==url)throw new Error('Unexpected APK URL');
    requests++;return response(apk);
  }});
  if(requests!==1||!good||createHash('sha256').update(await readFile(good.file)).digest('hex')!==hash)
    throw new Error('Staged APK did not match real candidate bytes');
  const before=(await readdir(folder)).length;
  let refusedBadBytes=false;
  try{await stageNativeRelease(feed,{...opts,dir:folder,fetcher:async()=>response(Buffer.from('corrupt APK'))});}
  catch{refusedBadBytes=true;}
  if(!refusedBadBytes||(await readdir(folder)).length!==before)
    throw new Error('Corrupt/partial APK was not rejected and cleaned');
  console.log(`HOST-ONLY TEST PASS: declared baseline ${installed}→inspected candidate ${next} (${identity[3]}), real APK SHA-256 ${hash}`);
  console.log('Ephemeral signed metadata, mocked pinned URL, exact-byte staging, tampering/rollback/corruption rejected.');
  console.log('NO production feed signed/published, NO Android installer, NO phone/data-retention test.');
}finally{await rm(folder,{recursive:true,force:true});}
