// Only use when a native installer is built, independently tested and ready
// to publish. It signs metadata; it never uploads or executes the installer.
import { createReadStream } from 'node:fs';
import { readFile, stat, writeFile } from 'node:fs/promises';
import { createHash, createPrivateKey, createPublicKey, sign } from 'node:crypto';
import { basename, resolve } from 'node:path';
import { createRequire } from 'node:module';
const require=createRequire(import.meta.url);
const {SCHEMA,canonical,verifyNativeRelease}=require('../desktop/native-release.cjs');
const [platform,rawCode,versionName,artifact,output]=process.argv.slice(2);
if(!platform||!rawCode||!versionName||!artifact||!output||process.argv.length!==7)
 throw new Error('Usage: node scripts/sign-native-release.mjs android|windows VERSION_CODE VERSION_NAME INSTALLER_PATH MANIFEST_OUTPUT');
const versionCode=Number(rawCode),filename=basename(artifact);
if(!['android','windows'].includes(platform)||!Number.isSafeInteger(versionCode)||versionCode<1)
 throw new Error('Invalid platform or version code');
const fileInfo=await stat(artifact);
if(!fileInfo.isFile()||fileInfo.size<1||fileInfo.size>(platform==='android'?100_000_000:750_000_000))
 throw new Error('Invalid installer size');
const hash=createHash('sha256');
for await(const block of createReadStream(artifact))hash.update(block);
const item={schema:SCHEMA,platform,versionCode,versionName,
 path:`native/${platform}/${filename}`,size:fileInfo.size,sha256:hash.digest('hex')};
const keyPath=process.env.SABHA_NATIVE_FEED_PRIVATE_KEY||'/home/user/sabha-signing/native-update-feed-private.pem';
const key=createPrivateKey(await readFile(keyPath));
const signature=sign('sha256',Buffer.from(canonical(item),'utf8'),key).toString('base64');
const feed={...item,signature};
verifyNativeRelease(feed,{platform,currentVersionCode:0,publicKey:createPublicKey(key)});
await writeFile(resolve(output),JSON.stringify(feed,null,2)+'\n',{flag:'wx',mode:0o600});
console.log('Signed native release metadata:',platform,versionCode,filename,'(no installer deployed)');
