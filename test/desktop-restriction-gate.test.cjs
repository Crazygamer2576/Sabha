const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const path=require('node:path');
const {restrictionStatus}=require('../desktop/restriction-gate.cjs');
const from=(file)=>readFileSync(path.join(__dirname,'..',file),'utf8');
test('Windows Sunday policy remains OFF for every edition, even if config requests it',()=>{
 for(const edition of ['CoreSingleLanguage','Home','Professional','Enterprise','Education','UNKNOWN']) {
  for(const requested of [false,true]) {
   const status=restrictionStatus({platform:'win32',edition,requested,
    // Caller-supplied or local-score values cannot confer OS authority.
    score:100,scoreTrusted:true,isolatedAccount:true,recoveryAdmin:true});
   assert.equal(status.state,'BLOCKED');
   assert.equal(status.active,false);
   assert.equal(status.mayApplyPolicy,false);
   assert.match(status.reasons.join(' '),/informational/);
   if(requested)assert.match(status.reasons.join(' '),/ignored/);
   if(edition.startsWith('Core')||edition==='Home')assert.match(status.reasons.join(' '),/Home/);
  }
 }
 assert.equal(restrictionStatus({platform:'linux',edition:'Enterprise'}).active,false);
});
test('shipped desktop has no OS-policy activation surface and diagnostic remains read-only',()=>{
 const config=JSON.parse(from('desktop/site.json'));
 assert.equal(config.osRestrictionEnabled,false);
 const main=from('desktop/main.cjs'),preload=from('desktop/update-preload.cjs');
 assert.match(main,/restrictionStatus/);
 assert.doesNotMatch(main,/ipcMain\.handle\(['"]sabha:.*(restrict|lock|policy)/);
 assert.doesNotMatch(preload,/(restrict|AppLocker|policy)/i);
 const diagnostic=from('desktop/check-windows-restriction-readiness.ps1');
 assert.match(diagnostic,/Get-ItemProperty/);
 assert.match(diagnostic,/Get-Command -Name Get-AppLockerPolicy/);
 assert.match(diagnostic,/Get-Command -Name Test-AppLockerPolicy/);
 assert.match(diagnostic,/\$null = Get-AppLockerPolicy -Local -ErrorAction Stop/);
 assert.match(diagnostic,/appLockerLocalPolicyReadable: \$appLockerLocalPolicyReadable/);
 assert.match(diagnostic,/Get-Service -Name AppIDSvc/);
 assert.match(diagnostic,/appIdentityServiceStartType: \$appIdentityServiceStartType/);
 assert.match(diagnostic,/\$languageMode -eq 'FullLanguage'/);
 assert.doesNotMatch(diagnostic,/\[System\.Collections\.Generic\.List\[string\]\]::new\(\)/);
 assert.match(diagnostic,/no OS restriction was applied/);
 for(const command of [/\bSet-ItemProperty\b/i,/\bNew-ItemProperty\b/i,/\bRemove-Item\b/i,
  /\bRegister-ScheduledTask\b/i,/\bSet-AppLockerPolicy\b/i,/\bSet-Service\b/i,
  /\bNew-LocalUser\b/i,/\bAdd-LocalGroupMember\b/i,/\bStart-Process\b/i,/\breg(?:\.exe)?\s+add\b/i])
  assert.doesNotMatch(diagnostic,command);
 // A one-file ACL canary is only a source-level option, not a shipped writer.
 for(const shipped of ['desktop/main.cjs','desktop/restriction-gate.cjs',
   'desktop/update-preload.cjs','desktop/site.json'])
  assert.doesNotMatch(from(shipped),/\bicacls(?:\.exe)?\b|\bSet-Acl\b|\bSetNamedSecurityInfo\b/i);
 for(const packaging of ['scripts/package-windows.mjs','scripts/package-windows-installer.mjs'])
  assert.match(from(packaging),/restriction-gate\.cjs/);
});
