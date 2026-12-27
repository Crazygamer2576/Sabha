'use strict';
/**
 * Step 7: READ-ONLY safety gate. This is NOT an OS restriction implementation.
 * Nothing here writes a Windows policy, changes a shell or trusts the local score.
 */
function restrictionStatus({platform=process.platform,edition='',requested=false}={}) {
  const reasons=[];
  if(platform!=='win32') reasons.push('Not running on a verified Windows device.');
  const name=String(edition).toLowerCase();
  if(/(^core|home)/.test(name))
    reasons.push('Windows Home lacks Assigned Access/Shell Launcher kiosks; AppLocker user-scoped enforcement may be possible, but this device has not been tested.');
  else if(!name)
    reasons.push('The actual Windows edition and account isolation have not been verified on the device.');
  else if(/pro/.test(name))
    reasons.push('Pro Assigned Access does not make this Electron shell a custom single-app kiosk.');
  else reasons.push('Shell Launcher alone does not block other desktop apps; the essential-app policy and rollback are untested.');
  if(requested) reasons.push('An OS restriction request was ignored: no approved native policy writer exists.');
  reasons.push('The 85-point score is informational, editable and not a trusted cross-device decision.');
  reasons.push('Separate recovery administrator, essential-app allowlist and supervised rollback remain unverified.');
  // No combination of input flags can grant permission to restrict this PC.
  return Object.freeze({state:'BLOCKED',active:false,mayApplyPolicy:false,reasons:Object.freeze(reasons)});
}
module.exports={restrictionStatus};
