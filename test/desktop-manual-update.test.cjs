const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {checkWebsiteUpdate,checkWindowsUpdates}=require('../desktop/manual-update.cjs');
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const bytes=Buffer.from('<h1>Sabha test</h1>');
const files=[{path:'index.html',size:bytes.length,sha256:sha(bytes)},
  {path:'recover.html',size:bytes.length,sha256:sha(bytes)}];
const feed={schema:'sabha-site-bundle-v1',version:sha(Buffer.from(JSON.stringify(files))),files,pageSyncEnabled:false};
const settings={mode:'verified-update'};
const fetcher=async url=>{const response=new Response(url.endsWith('.json')?JSON.stringify(feed):bytes);
  Object.defineProperty(response,'url',{value:url});return response;};
test('manual Windows check stages website only for next launch; missing feed is not called current',async()=>{
 const userData=await fs.mkdtemp(path.join(os.tmpdir(),'sabha-manual-update-'));
 try {
  const initial=await checkWebsiteUpdate({settings,userData,activeRoot:path.join(userData,'packaged'),fetcher:async()=>{throw Error('offline');}});
  assert.deepEqual(initial,{website:'unavailable',nativeApp:'disabled'});
  const staged=await checkWebsiteUpdate({settings,userData,activeRoot:path.join(userData,'packaged'),fetcher});
  assert.deepEqual(staged,{website:'ready',nativeApp:'disabled'});
  const current=await checkWebsiteUpdate({settings,userData,
    activeRoot:path.join(userData,'sabha-verified-site',feed.version),fetcher});
  assert.deepEqual(current,{website:'current',nativeApp:'disabled'});
  assert.equal(await fs.readFile(path.join(userData,'sabha-verified-site',feed.version,'index.html'),'utf8'),bytes.toString());
  assert.deepEqual(await checkWebsiteUpdate({settings:{mode:'packaged'},userData,activeRoot:userData,fetcher}),
    {website:'unavailable',nativeApp:'disabled'});
 }finally{await fs.rm(userData,{recursive:true,force:true});}
});
test('Windows check never contacts a native feed while disabled; enabled native failures do not lose a staged website bundle',async()=>{
 const userData=await fs.mkdtemp(path.join(os.tmpdir(),'sabha-windows-update-'));
 const args={userData,activeRoot:path.join(userData,'packaged'),win:{},app:{},dialog:{},shell:{},
  runtimePlatform:'win32',fetcher};
 try{
  let calls=0;
  const offerNative=async()=>{calls++;return 'offered';};
  const disabled=await checkWindowsUpdates({...args,settings:{...settings,nativeUpdatesEnabled:false},offerNative});
  assert.deepEqual(disabled,{website:'ready',nativeApp:'disabled'});
  assert.equal(calls,0);
  const offered=await checkWindowsUpdates({...args,settings:{...settings,nativeUpdatesEnabled:true},offerNative});
  assert.deepEqual(offered,{website:'ready',nativeApp:'offered'});
  assert.equal(calls,1);
  const unavailable=await checkWindowsUpdates({...args,settings:{...settings,nativeUpdatesEnabled:true},
    offerNative:async()=>{throw Error('missing feed');}});
  assert.deepEqual(unavailable,{website:'ready',nativeApp:'unavailable'});
  assert.equal(await fs.readFile(path.join(userData,'sabha-verified-site',feed.version,'index.html'),'utf8'),bytes.toString());
 }finally{await fs.rm(userData,{recursive:true,force:true});}
});
