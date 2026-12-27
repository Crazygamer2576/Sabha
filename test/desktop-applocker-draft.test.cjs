const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {draftAuditOnlyExePolicy}=require('../desktop/applocker-audit-draft.cjs');
const fs=require('node:fs');
const path=require('node:path');
const sid='S-1-5-21-100-200-300-1001'; // Synthetic test-only SID, not a real Windows account.
const exe='C:\\Program Files\\Harmless Example\\Example.exe';
test('offline canary only ever audits one exact program for a disposable SID',()=>{
 for(const badSid of [undefined,'S-1-1-0','S-1-5-32-544','S-1-5-18',
  'S-1-5-21-100-200-300-500','S-1-5-21-100-200-300-501','S-1-5-21-100-200-300-999',
  'S-1-5-21-4294967296-200-300-1001','S-1-5-21-100-200-300-4294967296',
  'S-1-5-21-100-200-300-1001" Action="Allow'])
  assert.throws(()=>draftAuditOnlyExePolicy({testUserSid:badSid,targetExe:exe}),/disposable|privileged/);
 for(const badExe of [undefined,'*','C:\\Program Files\\Example.exe','C:\\Program Files\\Harmless Example\\*',
  'C:\\Windows\\System32\\calc.exe','C:\\Program Files\\WindowsApps\\Camera.exe',
  'C:\\Program Files\\Common Files\\Example.exe','C:\\Program Files\\Example\\explorer.exe',
  'C:\\Program Files\\Example\\..\\Example.exe','C:\\Program Files\\Example\\.\\Example.exe',
  'C:\\Program Files\\Example\\Example.exe" Action="Deny','C:\\Program Files\\Example\\x&y.exe',
  'C:\\Users\\Public\\Downloads\\Example.exe','\\\\server\\share\\Example.exe',
  'C:\\Program Files\\Example\\Example.dll','C:\\Program Files\\Example\\Example.exe\\other.exe'])
  assert.throws(()=>draftAuditOnlyExePolicy({testUserSid:sid,targetExe:badExe}),/canary|Refusing/);
 const xml=draftAuditOnlyExePolicy({testUserSid:sid,targetExe:exe});
 assert.match(xml,/RuleCollection Type="Exe" EnforcementMode="AuditOnly"/);
 assert.equal((xml.match(/EnforcementMode=/g)||[]).length,1);
 assert.match(xml,/<FilePathRule[^>]*UserOrGroupSid="S-1-1-0" Action="Allow">/);
 assert.match(xml,new RegExp(`<FilePathRule[^>]*UserOrGroupSid="${sid}" Action="Deny">`));
 assert.equal((xml.match(/Action="Deny"/g)||[]).length,1);
 assert.match(xml,/Action="Deny">\s*<Conditions><FilePathCondition Path="C:\\Program Files\\Harmless Example\\Example\.exe"/);
 assert.equal((xml.match(/Path="\*"/g)||[]).length,1,'Only the Everyone allow may use a wildcard');
 assert.doesNotMatch(xml,/EnforcementMode="Enabled"|Set-AppLockerPolicy|Schedule|Appx|Dll/i);
});
test('audit-only draft generator is never packaged, applied, elevated or scheduled',()=>{
 const src=readFileSync(path.join(__dirname,'../desktop/applocker-audit-draft.cjs'),'utf8');
 for(const command of [/Set-AppLockerPolicy\s*\(/,/exec(?:Sync|File)?\s*\(/,/spawn\s*\(/,/schtasks/i,/Register-ScheduledTask/i])
  assert.doesNotMatch(src,command);
 for(const script of ['scripts/package-windows.mjs','scripts/package-windows-installer.mjs'])
  assert.doesNotMatch(fs.readFileSync(path.join(__dirname,'..',script),'utf8'),/['"]applocker-audit-draft\.cjs['"]/);
});
