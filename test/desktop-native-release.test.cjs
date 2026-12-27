const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {createHash,generateKeyPairSync,sign}=require('node:crypto');
const {NATIVE_RELEASE_SITE,SCHEMA,canonical,verifyNativeRelease,fetchManifest,stageNativeRelease}=require('../desktop/native-release.cjs');
const {offerNativeWindowsUpdate}=require('../desktop/native-update-ui.cjs');
const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048});
const bytes=Buffer.from('test-native-installer-content');
function signed(platform='android',versionCode=4){
 const item={schema:SCHEMA,platform,versionCode,versionName:'1.3-test',
  path:`native/${platform}/Sabha-${versionCode}.${platform==='android'?'apk':'exe'}`,
  size:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')};
 return {...item,signature:sign('sha256',Buffer.from(canonical(item)),privateKey).toString('base64')};
}
const opts=(platform='android',currentVersionCode=3)=>({platform,currentVersionCode,publicKey});
const response=(url,body,status=200)=>{
 const r=new Response(body,{status});Object.defineProperty(r,'url',{value:url});return r;
};
test('signed Android/Windows feeds accept only newer exact pinned release metadata',()=>{
 const android=signed(),windows=signed('windows',2);
 assert.equal(verifyNativeRelease(android,opts()).versionCode,4);
 assert.equal(verifyNativeRelease(android,opts('android',4)),null);
 assert.equal(verifyNativeRelease(android,opts('android',5)),null);
 assert.equal(verifyNativeRelease(windows,opts('windows',1)).platform,'windows');
 assert.throws(()=>verifyNativeRelease(windows,opts()),/Invalid native update manifest/);
 assert.throws(()=>verifyNativeRelease({...windows,path:'native/windows/Sabha-2.msix'},opts('windows',1)),/Invalid native update manifest/);
});
test('manifest tampering, path tricks, extra URL and alternate key fail before any binary',()=>{
 for(const patch of [{size:5},{size:100_000_001},{versionCode:9},{path:'native/android/../evil.apk'},
   {path:'https://attacker.example/evil.apk'},{sha256:'a'.repeat(64)},
   {signature:'A'.repeat(512)},{url:'https://attacker.example/evil.apk'}]){
  assert.throws(()=>verifyNativeRelease({...signed(),...patch},opts()),/Invalid native update manifest|signature/);
 }
 const other=generateKeyPairSync('rsa',{modulusLength:2048}).publicKey;
 assert.throws(()=>verifyNativeRelease(signed(),{...opts(),publicKey:other}),/signature/);
});
test('feed fetch refuses redirects, missing responses and oversized manifest',async()=>{
 const feed=signed(),url='https://sabhastore.netlify.app/native-android.json';
 assert.deepEqual(await fetchManifest('android',async requested=>response(requested,JSON.stringify(feed))),feed);
 let windowsUrl;
 await fetchManifest('windows',async requested=>{windowsUrl=requested;return response(requested,JSON.stringify(signed('windows',2)));});
 assert.equal(windowsUrl,NATIVE_RELEASE_SITE+'native-windows.json');
 await assert.rejects(fetchManifest('android',async()=>response('https://evil.example/native-android.json','{}')),/redirected/);
 await assert.rejects(fetchManifest('android',async requested=>response(requested,'not published',404)),/unavailable/);
 await assert.rejects(fetchManifest('android',async requested=>response(requested,'x'.repeat(5000))),/too large/);
 assert.equal(url,NATIVE_RELEASE_SITE+'native-android.json');
});
test('new Android and Windows native source pins the owner store, not the website bundle host',async()=>{
 const android=await fs.readFile(path.join(__dirname,'../android/app/src/main/java/app/sabha/personal/NativeUpdate.java'),'utf8');
 assert.match(android,/private static final String SITE="https:\/\/sabhastore\.netlify\.app\/";/);
 assert.equal(NATIVE_RELEASE_SITE,'https://sabhastore.netlify.app/');
 assert.notEqual(NATIVE_RELEASE_SITE,require('../desktop/navigation.cjs').PINNED_SITE);
});
test('Windows update prompt never downloads before consent or launches without separate consent',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'sabha-native-prompt-test-'));
 const item=signed('windows',2),requests=[],opened=[];
 const win={isDestroyed:()=>false},app={getPath:()=>root},shell={openPath:async file=>{opened.push(file);return '';}};
 const fetcher=async url=>{requests.push(url);return response(url,url.endsWith('.json')?JSON.stringify(item):bytes);};
 try{
  let choices=[0],dialog={showMessageBox:async()=>({response:choices.shift()})};
  assert.equal(await offerNativeWindowsUpdate({win,app,dialog,shell,fetcher,currentVersionCode:1,
    runtimePlatform:'win32',publicKey}),'offered');
  assert.equal(requests.length,1);assert.deepEqual(opened,[]);
  choices=[1,0];
  assert.equal(await offerNativeWindowsUpdate({win,app,dialog,shell,fetcher,currentVersionCode:1,
    runtimePlatform:'win32',publicKey}),'offered');
  assert.equal(requests.length,3);assert.deepEqual(opened,[]);
  choices=[1,1];
  assert.equal(await offerNativeWindowsUpdate({win,app,dialog,shell,fetcher,currentVersionCode:1,
    runtimePlatform:'win32',publicKey}),'offered');
  assert.equal(await fs.readFile(opened[0],'utf8'),bytes.toString());
  const promptsBefore=opened.length;
  assert.equal(await offerNativeWindowsUpdate({win,app,dialog,shell,fetcher,currentVersionCode:2,
    runtimePlatform:'win32',publicKey}),'current');
  assert.equal(opened.length,promptsBefore);
 }finally{await fs.rm(root,{recursive:true,force:true});}
});
test('staging verifies entire binary and never retains corrupt or partial downloads',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'sabha-native-feed-test-'));
 try{
  const item=signed(),url='https://sabhastore.netlify.app/'+item.path;
  const good=await stageNativeRelease(item,{...opts(),dir:root,fetcher:async()=>response(url,bytes)});
  assert.equal(await fs.readFile(good.file,'utf8'),bytes.toString());
  await fs.rm(good.file);
  await assert.rejects(stageNativeRelease(item,{...opts(),dir:root,fetcher:async()=>response(url,Buffer.from('corrupt binary'))}),/signed size\/hash/);
  assert.deepEqual(await fs.readdir(root),[]);
  await assert.rejects(stageNativeRelease(item,{...opts(),dir:root,fetcher:async()=>response('https://evil.example/x',bytes)}),/redirected/);
  assert.deepEqual(await fs.readdir(root),[]);
 }finally{await fs.rm(root,{recursive:true,force:true});}
});
