'use strict';
const {randomUUID}=require('node:crypto');
/**
 * OFFLINE DRAFT ONLY. Never applied, imported, scheduled, or bundled into Sabha.
 * One exact ordinary EXE for a DISPOSABLE standard Windows account; AuditOnly
 * does not block launch. This does not prove the SID is a standard account or
 * that AppLocker management/enforcement works on the owner's laptop.
 * DO NOT change EnforcementMode to Enabled; recovery remains unverified.
 */
function draftAuditOnlyExePolicy({testUserSid,targetExe}={}) {
  if(typeof testUserSid!=='string'||
    !/^S-1-5-21-(?:[0-9]{1,10}-){3}[0-9]{1,10}$/.test(testUserSid))
    throw new Error('Require the SID of a disposable local STANDARD user; never pass the daily or admin account.');
  const components=testUserSid.split('-').slice(4).map(Number);
  const rid=components.at(-1);
  if(components.some(n=>n<1||n>0xffffffff)||rid<1000)
    throw new Error('Built-in, out-of-range, or privileged account SIDs are not permitted.');
  // Only an EXE beneath an ordinary Program Files app directory. No wildcards,
  // UNC, environment variables, WindowsApps (packaged apps), shell hosts, or
  // user-writable directories. Camera is packaged; it is NOT this first canary.
  if(typeof targetExe!=='string'||targetExe.length>240||
     !/^C:\\Program Files(?: \(x86\))?\\[A-Za-z0-9 _().-]+\\(?:[A-Za-z0-9 _().-]+\\)*[A-Za-z0-9 _().-]+\.exe$/i.test(targetExe))
    throw new Error('Require one exact non-system Program Files executable path for a canary.');
  const segments=targetExe.split('\\');
  if(segments.some(s=>s==='.'||s==='..'||s.endsWith(' ')||s.endsWith('.'))||
     segments.some(s=>/^(?:WindowsApps|Common Files)$/i.test(s))||
     segments.slice(2,-1).some(s=>/\.(?:exe|dll|com|bat|cmd|ps1)$/i.test(s))||
     /^(?:explorer|taskmgr|cmd|powershell|pwsh|regedit|mmc|services|msiexec|rundll32|conhost|svchost|lsass|winlogon|dwm|sihost)\.exe$/i.test(segments.at(-1)))
    throw new Error('Refusing a system, ambiguous, or packaged-app target.');
  // The Everyone allow preserves other accounts in this isolated collection;
  // a precise SID deny would take precedence for the single canary executable.
  // Never merge this into an unknown effective CSP/GPO policy without a verified
  // independent backup and admin recovery. Even AuditOnly needs device review.
  const allowId=randomUUID(),denyId=randomUUID();
  return `<?xml version="1.0" encoding="utf-8"?>\n`+
   `<AppLockerPolicy Version="1">\n`+
   `  <RuleCollection Type="Exe" EnforcementMode="AuditOnly">\n`+
   `    <FilePathRule Id="${allowId}" Name="DRAFT: leave other apps/accounts alone" Description="Offline audit only; never import without recovery checks" UserOrGroupSid="S-1-1-0" Action="Allow">\n`+
   `      <Conditions><FilePathCondition Path="*" /></Conditions>\n`+
   `    </FilePathRule>\n`+
   `    <FilePathRule Id="${denyId}" Name="DRAFT: one EXE canary for disposable account" Description="Offline audit only; do not switch to Enforce" UserOrGroupSid="${testUserSid}" Action="Deny">\n`+
   `      <Conditions><FilePathCondition Path="${targetExe}" /></Conditions>\n`+
   `    </FilePathRule>\n`+
   `  </RuleCollection>\n`+
   `</AppLockerPolicy>\n`;
}
module.exports={draftAuditOnlyExePolicy};
