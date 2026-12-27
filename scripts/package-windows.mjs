// Build a Windows app from an explicit allowlist, never the working tree.
// This prevents .env.local, tests, SQL and private backups from leaking into
// an installer. The output is a portable APP DIRECTORY, not an MSI installer.
import { cp, mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { packager } from '@electron/packager';
import { listPackage } from '@electron/asar';
const root=fileURLToPath(new URL('../',import.meta.url));
if (Number(process.versions.node.split('.')[0])<22) throw new Error('Windows packaging requires Node 22 or newer');
const product=JSON.parse(await readFile(join(root,'package.json'),'utf8'));
const electron=JSON.parse(await readFile(join(root,'node_modules/electron/package.json'),'utf8'));
const stage=await mkdtemp(join(tmpdir(),'sabha-win-allowlist-'));
try {
  await cp(join(root,'dist'),join(stage,'dist'),{recursive:true});
  await mkdir(join(stage,'desktop'));
  for(const file of ['main.cjs','navigation.cjs','site-update.cjs','manual-update.cjs',
    'update-preload.cjs','native-release.cjs','native-update-ui.cjs',
    'restriction-gate.cjs','native-update-public.pem','site.json','icon.ico'])
    await cp(join(root,'desktop',file),join(stage,'desktop',file));
  await writeFile(join(stage,'package.json'),JSON.stringify({name:'sabha',version:product.version,
    description:product.description,main:'desktop/main.cjs',private:true},null,2)+'\n');
  const outputs=await packager({dir:stage,name:'Sabha',platform:'win32',arch:'x64',
    electronVersion:electron.version,out:join(root,'release'),overwrite:true,
    asar:true,prune:false,icon:join(stage,'desktop/icon.ico')});
  for(const output of outputs){
    const files=listPackage(join(output,'resources','app.asar')).map(p=>p.replace(/^\//,''));
    const expected=['package.json','desktop/main.cjs','desktop/navigation.cjs',
      'desktop/site-update.cjs','desktop/manual-update.cjs','desktop/update-preload.cjs',
      'desktop/native-release.cjs','desktop/native-update-ui.cjs','desktop/restriction-gate.cjs','desktop/native-update-public.pem',
      'desktop/site.json','desktop/icon.ico',
      'dist/index.html','dist/recover.html','dist/sabha-release.json'];
    for(const file of expected)if(!files.includes(file))throw new Error(`Windows app missing ${file}`);
    for(const file of files)if(file && file!=='desktop' && file!=='dist' &&
      !file.startsWith('desktop/') && !file.startsWith('dist/') && file!=='package.json')
      throw new Error(`Unexpected file in Windows app: ${file}`);
  }
  console.log('Windows portable application built in:',outputs.join(', '));
  console.log('Archive audit passed: no workspace secrets, SQL, or tests shipped.');
  console.log('This is NOT a verified Windows installer or tested Sunday OS restriction.');
} catch(error) {
  // Never leave a partially built or unaudited app that could be mistaken for
  // a deliverable. The release directory contains generated output only.
  await rm(join(root,'release'),{recursive:true,force:true});
  throw error;
} finally {await rm(stage,{recursive:true,force:true});}
