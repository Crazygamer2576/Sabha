import { SIGNOUT_EPOCH_KEY } from '../core/store';

const CHANNEL = 'sabha-account-signout';
// BroadcastChannel delivers messages to other channel objects in this SAME
// document too. Distinguish our own sign-out from another tab's sign-out so
// a night check-out can finish marking its verified closed state before reload.
const TAB_ID = crypto.randomUUID();
/** Notify other live tabs BEFORE clearing the verified local vault. */
export function announceSignout(): boolean {
  const token=crypto.randomUUID();
  let sent=false;
  try {localStorage.setItem(SIGNOUT_EPOCH_KEY,token);sent=true;} catch { /* broadcast fallback */ }
  try {
    const channel=new BroadcastChannel(CHANNEL);
    channel.postMessage({token,sender:TAB_ID});channel.close();sent=true;
  } catch { /* neither transport is guaranteed by private browser modes */ }
  return sent;
}
/** The origin is shared; no secret or diary content goes into the signal. */
export function watchSignout(onSignout:()=>void):void {
  window.addEventListener('storage',event=>{
    if(event.key===SIGNOUT_EPOCH_KEY && event.newValue!==event.oldValue)onSignout();
  });
  try {
    const channel=new BroadcastChannel(CHANNEL);
    channel.onmessage=event=>{
      if(event.data && typeof event.data==='object' && event.data.sender===TAB_ID)return;
      onSignout();
    };
  } catch { /* storage event may still work */ }
}
