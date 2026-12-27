// Run after Vite builds dist/. The immutable manifest lets installed Windows
// shells fetch and verify a COMPLETE site before swapping their local cache.
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { loadEnv } from 'vite';
const project=fileURLToPath(new URL('../',import.meta.url));
const root=fileURLToPath(new URL('../dist/',import.meta.url));
// Mirror Vite's production-mode env resolution (including .env.local and
// process.env). This is a release preflight flag, not an anti-tamper signature.
const pageSyncEnabled=loadEnv('production',project,'VITE_').VITE_PAGE_SYNC==='true';
async function files(dir){
 const result=[];
 for(const item of await readdir(dir,{withFileTypes:true})){
   if(item.isDirectory())result.push(...await files(join(dir,item.name)));
   else if(item.isFile()&&item.name!=='sabha-release.json')result.push(join(dir,item.name));
 }
 return result;
}
const base=root;
const manifest=[];
for(const path of (await files(base)).sort()){
 const bytes=await readFile(path);
 manifest.push({path:relative(base,path).split('\\').join('/'),size:bytes.length,
   sha256:createHash('sha256').update(bytes).digest('hex')});
}
if(!manifest.some(x=>x.path==='index.html')||!manifest.some(x=>x.path==='recover.html'))
 throw new Error('Site bundle lacks its entry/recovery page');
const version=createHash('sha256').update(JSON.stringify(manifest)).digest('hex');
await writeFile(join(base,'sabha-release.json'),JSON.stringify({schema:'sabha-site-bundle-v1',version,files:manifest,pageSyncEnabled},null,2)+'\n');
console.log(`Verified site manifest: ${manifest.length} files, version ${version.slice(0,12)}, optional page sync ${pageSyncEnabled?'ON (test only)':'OFF'}`);
