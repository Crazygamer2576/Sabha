// Preflight ONLY: inspect a completed website bundle before any owner-approved
// Netlify upload. No network, no changes to the build, and no secret values
// printed. This cannot substitute for real device/account tests.
import {readdir, readFile, stat} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {join, relative, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const {verifyManifest}=require('../desktop/site-update.cjs');
const project=fileURLToPath(new URL('../',import.meta.url));
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const allowed=p=>p==='index.html'||p==='recover.html'||p==='manifest.webmanifest'||
 p==='sabha-release.json'||/^icons\/icon(?:-192|-512)?\.(?:png|svg)$/.test(p)||
 /^assets\/[A-Za-z0-9._-]+\.(?:js|css|ttf|woff2)$/.test(p);
async function walk(root,dir=root){
 const paths=[];
 for(const item of await readdir(dir,{withFileTypes:true})){
  const absolute=join(dir,item.name);
  if(item.isSymbolicLink())throw new Error('Release contains a symlink');
  if(item.isDirectory())paths.push(...await walk(root,absolute));
  else if(item.isFile())paths.push(relative(root,absolute).split('\\').join('/'));
  else throw new Error('Release contains an unsupported file');
 }
 return paths;
}
export async function auditSiteRelease(root=join(project,'dist')){
 const tree=(await walk(root)).sort();
 if(tree.some(p=>!allowed(p)))throw new Error('Website bundle contains an unexpected file');
 const manifest=JSON.parse(await readFile(join(root,'sabha-release.json'),'utf8'));
 // Optional encrypted page syncing has not passed authenticated two-device
 // acceptance. A locally successful ON build is TEST-ONLY, never a final upload.
 if(manifest.pageSyncEnabled!==false)
  throw new Error('Normal website release requires optional page sync OFF');
 verifyManifest(manifest);
 const listed=manifest.files.map(file=>file.path).sort();
 const actual=tree.filter(p=>p!=='sabha-release.json');
 if(JSON.stringify(listed)!==JSON.stringify(actual))throw new Error('Website manifest does not cover every file');
 for(const entry of manifest.files){
  const bytes=await readFile(join(root,entry.path));
  if(bytes.length!==entry.size||sha(bytes)!==entry.sha256)
   throw new Error(`Website file failed integrity check: ${entry.path}`);
  // An offline feed private key or cloud service-role key must never ship.
  if(/\.(?:js|css|html|json)$/.test(entry.path)){
   const content=bytes.toString('utf8');
   if(/-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/.test(content)||
      /sb_secret_[A-Za-z0-9]+/.test(content))
    throw new Error('A secret is present in the website bundle');
  }
 }
 // A self-consistent manifest alone can bless a stale or substituted reset
 // page. The public recovery page is copied verbatim by Vite; require the
 // final artifact to match the reviewed source, not just its own hash.
 const builtRecovery=await readFile(join(root,'recover.html'));
 const reviewedRecovery=await readFile(join(project,'public','recover.html'));
 if(!builtRecovery.equals(reviewedRecovery))
  throw new Error('Recovery page differs from the reviewed source');
 const originals=JSON.parse(await readFile(join(project,'original-manifest.json'),'utf8'));
 const approved=JSON.parse(await readFile(join(project,'approved-original-edits.json'),'utf8'));
 if(JSON.stringify(Object.keys(approved).sort())!==JSON.stringify(['diary.html','kathaa.html','todo.html'])||
    Object.keys(approved).some(file=>approved[file].baseUploadSha256!==originals[file]?.sha256))
  throw new Error('Reviewed layout edits do not match the original uploads');
 for(const [filename,expected] of Object.entries(originals)){
  const original=await readFile(join(project,'src','originals',filename));
  const upload=await readFile(join(project,'provenance','originals',expected.original));
  // The upload/manifest are provenance, never rewritten to bless an edit.
  if(upload.length!==expected.bytes||sha(upload)!==expected.sha256)
   throw new Error(`Uploaded original changed: ${filename}`);
  if(approved[filename]){
   if(original.length!==approved[filename].bytes||sha(original)!==approved[filename].approvedSha256)
    throw new Error(`Reviewed source changed: ${filename}`);
  }else if(!original.equals(upload))throw new Error(`Original file changed: ${filename}`);
 }
 if((await stat(root)).isDirectory()&&Object.keys(originals).length!==4)throw new Error('Expected exactly four owner apps');
 return {version:manifest.version,files:listed.length,originals:Object.keys(originals).length};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const result=await auditSiteRelease();
 console.log(`Website preflight PASS: ${result.files} verified files, one unchanged upload and three approved edits; version ${result.version.slice(0,12)}. No upload performed.`);
}
