// Write a public GitHub Releases manifest from exactly two locally verified APKs.
// No network, credentials, user data, or signing keys are read here.
import {readFile,stat,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {join} from 'node:path';
const [dir,tag,repo,rawCode]=process.argv.slice(2);
if(process.argv.length!==6||!/^v(?:0|[1-9]\d{0,2})\.(?:0|[1-9]\d{0,2})\.(?:0|[1-9]\d{0,2})$/.test(tag)||
   !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo))throw Error('Usage: create-github-version.mjs DIR vMAJOR.MINOR.PATCH OWNER/REPO VERSION_CODE');
const [major,minor,patch]=tag.slice(1).split('.').map(Number);
const code=major*1_000_000+minor*1000+patch;
if(!Number.isSafeInteger(code)||code>1_000_000_000||Number(rawCode)!==code||code<=22)
 throw Error('Tag/version code is invalid or would not update v22');
const asset={};
for(const abi of ['arm64-v8a','armeabi-v7a']){
 const name=`sabha-${abi}.apk`,file=join(dir,name),bytes=await readFile(file);
 const info=await stat(file);
 if(!info.isFile()||bytes.length!==info.size||info.size<1||info.size>100_000_000)throw Error(`Invalid ${abi} APK`);
 asset[abi]={url:`https://github.com/${repo}/releases/download/${tag}/${name}`,
   size:info.size,sha256:createHash('sha256').update(bytes).digest('hex')};
}
const notes=(await readFile(join(dir,'changelog.txt'),'utf8')).trim().slice(0,2800)||`Sabha ${tag.slice(1)} Android update.`;
const version={package:'app.sabha.personal',version:tag.slice(1),versionCode:code,
 changelog:notes,arm64_url:asset['arm64-v8a'].url,arm32_url:asset['armeabi-v7a'].url,
 sha256:{'arm64-v8a':asset['arm64-v8a'].sha256,'armeabi-v7a':asset['armeabi-v7a'].sha256},
 size:{'arm64-v8a':asset['arm64-v8a'].size,'armeabi-v7a':asset['armeabi-v7a'].size}};
await writeFile(join(dir,'version.json'),JSON.stringify(version,null,2)+'\n',{flag:'wx'});
console.log(`Wrote public ${tag} metadata and checksums for two APKs; no release uploaded.`);
