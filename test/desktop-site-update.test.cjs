const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {createHash} = require('node:crypto');
const {resolveSiteRoot,verifyManifest} = require('../desktop/site-update.cjs');
const {PINNED_SITE}=require('../desktop/navigation.cjs');
const settings={mode:'verified-update',site:PINNED_SITE};
const sha=s=>createHash('sha256').update(s).digest('hex');
const bundle={
  'index.html':Buffer.from('<html><script src="/assets/main.js"></script></html>'),
  'recover.html':Buffer.from('<html>recover</html>'),
  'assets/main.js':Buffer.from('console.log("verified update")'),
};
const files=Object.entries(bundle).sort(([a],[b])=>a.localeCompare(b)).map(([file,bytes])=>({path:file,size:bytes.length,sha256:sha(bytes)}));
const release={schema:'sabha-site-bundle-v1',version:sha(Buffer.from(JSON.stringify(files))),files,pageSyncEnabled:false};
const fetcher=(url)=>{
  const file=new URL(url).pathname.slice(1);
  const bytes=file==='sabha-release.json'?Buffer.from(JSON.stringify(release)):bundle[file];
  const response=new Response(bytes??'not found',{status:bytes?200:404});
  Object.defineProperty(response,'url',{value:url});
  return Promise.resolve(response);
};
test('verified website updates keep the installed Windows app storage origin and work offline',async()=>{
  const folder=await fs.mkdtemp(path.join(os.tmpdir(),'sabha-site-update-'));
  try{
    const packaged=path.join(folder,'packaged');
    assert.equal(await resolveSiteRoot({mode:'packaged',site:PINNED_SITE},folder,packaged,fetcher),packaged);
    assert.equal(await resolveSiteRoot(settings,folder,packaged,async()=>{throw Error('offline');}),packaged);
    const root=await resolveSiteRoot(settings,folder,packaged,fetcher);
    assert.notEqual(root,packaged);
    assert.equal((await fs.readFile(path.join(root,'assets/main.js'))).toString(),bundle['assets/main.js'].toString());
    const offline=await resolveSiteRoot(settings,folder,packaged,async()=>{throw Error('offline');});
    assert.equal(offline,root);
    await fs.writeFile(path.join(root,'assets/main.js'),'tampered cache');
    assert.equal(await resolveSiteRoot(settings,folder,packaged,async()=>{throw Error('offline');}),packaged);
  }finally{await fs.rm(folder,{recursive:true,force:true});}
});
test('no partial update and no traversal from a malformed or inconsistent site manifest',async()=>{
  const folder=await fs.mkdtemp(path.join(os.tmpdir(),'sabha-site-reject-'));
  try{
    assert.throws(()=>verifyManifest({...release,files:[{path:'../secret.txt',size:1,sha256:sha('x')},...release.files]}),/Unsafe/);
    assert.throws(()=>verifyManifest({...release,pageSyncEnabled:true}),/Unrecognised/);
    const {pageSyncEnabled:ignored,...legacy}=release;
    assert.throws(()=>verifyManifest(legacy),/Unrecognised/);
    for(const extra of ['script.js','assets/evil.html','native/windows/update.exe','icons/other.svg']){
      const unexpected=[...files,{path:extra,size:1,sha256:sha('x')}];
      assert.throws(()=>verifyManifest({...release,files:unexpected,
        version:sha(Buffer.from(JSON.stringify(unexpected)))}),/Unsafe/,extra);
    }
    const packaged=path.join(folder,'packaged');
    const wrong=(url)=>{
      const file=new URL(url).pathname.slice(1);
      const bytes=file==='sabha-release.json'?Buffer.from(JSON.stringify(release)):
        file==='assets/main.js'?Buffer.from('other script'):bundle[file];
      const response=new Response(bytes,{status:200});Object.defineProperty(response,'url',{value:url});
      return Promise.resolve(response);
    };
    assert.equal(await resolveSiteRoot(settings,folder,packaged,wrong),packaged);
    const remoteFiles=await fs.readdir(path.join(folder,'sabha-verified-site'));
    assert.equal(remoteFiles.some(name=>/^[0-9a-f]{64}$/.test(name)),false);
    const redirected=async(url)=>{const response=new Response('bad',{status:200});
      Object.defineProperty(response,'url',{value:'https://evil.example/index.html'});return response;};
    assert.equal(await resolveSiteRoot(settings,folder,packaged,redirected),packaged);
  }finally{await fs.rm(folder,{recursive:true,force:true});}
});
