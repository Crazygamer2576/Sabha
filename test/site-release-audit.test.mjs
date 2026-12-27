import {test} from 'node:test';
import assert from 'node:assert/strict';
import {cp,mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {auditSiteRelease} from '../scripts/audit-site-release.mjs';
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
test('preflight rejects unexpected files, tampering and secrets even in a self-consistent bundle',async()=>{
 const root=await mkdtemp(join(tmpdir(),'sabha-site-audit-'));
 try{
  await cp(new URL('../dist/',import.meta.url).pathname,root,{recursive:true});
  assert.equal((await auditSiteRelease(root)).originals,4);
  const file=join(root,'sabha-release.json');
  const originalManifest=await readFile(file,'utf8');
  const onManifest=JSON.parse(originalManifest);
  onManifest.pageSyncEnabled=true;
  await writeFile(file,JSON.stringify(onManifest));
  await assert.rejects(auditSiteRelease(root),/page sync OFF/);
  delete onManifest.pageSyncEnabled;
  await writeFile(file,JSON.stringify(onManifest));
  await assert.rejects(auditSiteRelease(root),/page sync OFF/);
  await writeFile(file,originalManifest);
  await writeFile(join(root,'unapproved.sql'),'select private_data');
  await assert.rejects(auditSiteRelease(root),/unexpected file/);
  await rm(join(root,'unapproved.sql'));
  await writeFile(join(root,'recover.html'),'tampered');
  await assert.rejects(auditSiteRelease(root),/integrity check/);
  const content=Buffer.from('-----BEGIN PRIVATE KEY-----\ntest-do-not-ship\n-----END PRIVATE KEY-----');
  await writeFile(join(root,'recover.html'),content);
  const manifest=JSON.parse(await readFile(file,'utf8'));
  const entry=manifest.files.find(item=>item.path==='recover.html');
  entry.size=content.length;entry.sha256=sha(content);
  manifest.version=sha(Buffer.from(JSON.stringify(manifest.files)));
  await writeFile(file,JSON.stringify(manifest));
  await assert.rejects(auditSiteRelease(root),/secret/);
  // Even a harmless-looking substituted recovery page with a freshly
  // recomputed, internally valid manifest must not pass the final audit.
  const wrongRecovery=Buffer.from('<!doctype html><html><title>Stale recovery</title></html>');
  await writeFile(join(root,'recover.html'),wrongRecovery);
  entry.size=wrongRecovery.length;entry.sha256=sha(wrongRecovery);
  manifest.version=sha(Buffer.from(JSON.stringify(manifest.files)));
  await writeFile(file,JSON.stringify(manifest));
  await assert.rejects(auditSiteRelease(root),/Recovery page differs/);
 }finally{await rm(root,{recursive:true,force:true});}
});
