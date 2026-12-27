// Independently verify a locally signed test candidate before CI publishes it.
// CI also uses Android's aapt/apksigner to check package, code and signer.
import {readFile,stat} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {join} from 'node:path';
const [dir,tag,repo,rawCode]=process.argv.slice(2);
if(process.argv.length!==6||!/^v(?:0|[1-9]\d{0,2})\.(?:0|[1-9]\d{0,2})\.(?:0|[1-9]\d{0,2})$/.test(tag)||
 !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo))throw Error('Invalid release identity');
const version=tag.slice(1),[major,minor,patch]=version.split('.').map(Number),code=major*1_000_000+minor*1000+patch;
if(!Number.isSafeInteger(code)||code<=23||code>1_000_000_000||Number(rawCode)!==code)throw Error('Invalid versionCode');
const raw=await readFile(join(dir,'version.json'),'utf8');
if(raw.length>16_384)throw Error('Oversized release manifest');
const manifest=JSON.parse(raw);
if(Object.keys(manifest).sort().join(',')!=='arm32_url,arm64_url,changelog,package,sha256,size,version,versionCode'||
 manifest.package!=='app.sabha.personal'||manifest.version!==version||manifest.versionCode!==code||
 typeof manifest.changelog!=='string'||!manifest.changelog.trim()||manifest.changelog.length>3000||
 Object.keys(manifest.sha256||{}).sort().join(',')!=='arm64-v8a,armeabi-v7a'||
 Object.keys(manifest.size||{}).sort().join(',')!=='arm64-v8a,armeabi-v7a')throw Error('Malformed release metadata');
const notes=(await readFile(join(dir,'changelog.txt'),'utf8')).trim().slice(0,2800)||`Sabha ${version} Android update.`;
if(manifest.changelog!==notes)throw Error('Release notes differ from manifest');
const checksums=[];
for(const [abi,urlKey] of [['arm64-v8a','arm64_url'],['armeabi-v7a','arm32_url']]){
 const name=`sabha-${abi}.apk`,file=join(dir,name),st=await stat(file);
 const bytes=await readFile(file);
 const sha=createHash('sha256').update(bytes).digest('hex');
 if(!st.isFile()||bytes.length!==st.size||st.size<1||st.size>100_000_000||
    manifest.size[abi]!==st.size||manifest.sha256[abi]!==sha||
    manifest[urlKey]!==`https://github.com/${repo}/releases/download/${tag}/${name}`)
   throw Error(`Invalid ${abi} APK or metadata`);
 checksums.push(`${sha}  ${name}`);
}
const manifestSha=createHash('sha256').update(await readFile(join(dir,'version.json'))).digest('hex');
checksums.push(`${manifestSha}  version.json`);
const file=(await readFile(join(dir,'SHA256SUMS'),'utf8')).trim();
if(file!==checksums.join('\n'))throw Error('Checksum file differs from release assets');
console.log(`Prebuilt ${tag} metadata, both APKs and SHA256SUMS verified offline. Android package/certificate verification is a separate mandatory CI step.`);
