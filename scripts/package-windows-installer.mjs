// EXPERIMENTAL cross-build of a real per-user NSIS installer from an explicit
// allowlist. Never hand it to the owner, publish a feed, or enable native
// updating merely because this succeeds on Linux. Windows data/device testing
// and installer identity/signing are mandatory release gates.
import {cp,mkdtemp,mkdir,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const {build,Platform,Arch}=require('electron-builder');
const {listPackage}=require('@electron/asar');
const {auditSiteRelease}=await import('./audit-site-release.mjs');
const root=fileURLToPath(new URL('../',import.meta.url));
if(Number(process.versions.node.split('.')[0])<22)throw new Error('Installer packaging requires Node 22+');
const product=JSON.parse(await readFile(join(root,'package.json'),'utf8'));
const electron=JSON.parse(await readFile(join(root,'node_modules/electron/package.json'),'utf8'));
await auditSiteRelease(join(root,'dist'));
const stage=await mkdtemp(join(tmpdir(),'sabha-installer-allowlist-'));
const desktop=['main.cjs','navigation.cjs','site-update.cjs','manual-update.cjs',
 'update-preload.cjs','native-release.cjs','native-update-ui.cjs',
 'restriction-gate.cjs','native-update-public.pem','site.json','icon.ico'];
const expected=['package.json',...desktop.map(f=>'desktop/'+f),
 'dist/index.html','dist/recover.html','dist/sabha-release.json'];
try {
 await cp(join(root,'dist'),join(stage,'dist'),{recursive:true});
 await mkdir(join(stage,'desktop'));
 for(const file of desktop)await cp(join(root,'desktop',file),join(stage,'desktop',file));
 await writeFile(join(stage,'package.json'),JSON.stringify({
  name:'sabha',productName:'Sabha',version:product.version,
  description:product.description,main:'desktop/main.cjs',private:true,
 },null,2)+'\n');
 const artifacts=await build({
  projectDir:stage,targets:Platform.WINDOWS.createTarget('nsis',Arch.x64),
  config:{
   appId:'app.sabha.personal',productName:'Sabha',electronVersion:electron.version,
   asar:true,files:['package.json','dist/**/*','desktop/**/*'],
   directories:{output:join(root,'release')},
   win:{target:'nsis',icon:'desktop/icon.ico',artifactName:'Sabha-${version}-${arch}-Setup.${ext}'},
   nsis:{oneClick:false,perMachine:false,allowElevation:false,
    allowToChangeInstallationDirectory:false,deleteAppDataOnUninstall:false,
    createDesktopShortcut:true,createStartMenuShortcut:true},
   afterPack:async ({appOutDir})=>{
    const archive=join(appOutDir,'resources','app.asar');
    const files=listPackage(archive).map(p=>p.replace(/^\//,''));
    for(const file of expected)if(!files.includes(file))throw new Error(`Installer lacks ${file}`);
    for(const file of files)if(file&&file!=='desktop'&&file!=='dist'&&
      !file.startsWith('desktop/')&&!file.startsWith('dist/')&&file!=='package.json')
      throw new Error(`Installer includes unexpected file: ${file}`);
   },
  },
 });
 if(!artifacts.length||!artifacts.some(f=>f.endsWith('.exe')))
  throw new Error('No NSIS installer artifact was generated');
 console.log('UNTESTED Windows NSIS cross-build/audit succeeded. No feed published or Windows update enabled.');
 for(const artifact of artifacts)console.log('Generated internally:',artifact);
} catch(error) {
 await rm(join(root,'release'),{recursive:true,force:true});
 throw error;
} finally {await rm(stage,{recursive:true,force:true});}
