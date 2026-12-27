import {Capacitor,registerPlugin} from '@capacitor/core';
import {istDate} from '../core/dates';
import {widgetSnapshot} from '../domain/widget-snapshot';
import {applyWidgetPending,unlockedAccountId,type WidgetPending} from '../ritual/original-sync';
import {currentRouteId} from '../shell/router';
import {toast} from '../ui/dom';

interface NativePending extends WidgetPending { account:string; }
interface WidgetPlugin {
  publish(data:{snapshot:unknown}):Promise<void>;
  pending():Promise<{account:string;edits:NativePending[]}>;
  acknowledge(data:{account:string;token:string}):Promise<void>;
}
const native=registerPlugin<WidgetPlugin>('SabhaWidgets');
let account:string|null=null;
let scheduled:ReturnType<typeof setTimeout>|null=null;
let interval:ReturnType<typeof setInterval>|null=null;
let draining=false;
const announced=new Set<number>();

function toNative():unknown {
  const state=widgetSnapshot(localStorage,account!,istDate());
  const section=(source:typeof state.todo,max:number)=>({
    ...source,total:source.items.length,items:source.items.slice(0,max),
  });
  return {...state,todo:section(state.todo,4),planner:section(state.planner,3)};
}
async function publish():Promise<void> {
  if(!account||unlockedAccountId()!==account)return;
  try{await native.publish({snapshot:toNative()});}
  catch(error){console.warn('Widget mirror paused; original apps unchanged:',error);}
}
function schedule():void {
  if(!account||unlockedAccountId()!==account)return;
  if(scheduled)clearTimeout(scheduled);
  scheduled=setTimeout(()=>{scheduled=null;void publish();},100);
}
async function drain():Promise<void> {
  if(!account||draining||unlockedAccountId()!==account||currentRouteId()!=='home')return;
  draining=true;
  try {
    const response=await native.pending();
    if(response.account && response.account!==account){
      console.warn('Widget has pending changes for a different account; no original data was touched.');return;
    }
    for(const item of response.edits){
      if(!account||unlockedAccountId()!==account||currentRouteId()!=='home')break;
      if(!item||typeof item!=='object'||item.account!==account||!Number.isSafeInteger(item.token))continue;
      try{
        await applyWidgetPending(account,item);
        await native.acknowledge({account,token:String(item.token)});
        announced.delete(item.token);
        schedule();
      }catch(error){
        if(!announced.has(item.token)){
          toast(`Widget tick is still pending: ${error instanceof Error?error.message:'check the original task before retrying'}`,'bad');
          announced.add(item.token);
        }
        // Stop on a conflict; do not turn an unrelated later action into a success.
        break;
      }
    }
  }catch(error){console.warn('Widget pending actions could not be checked; no originals changed:',error);}
  finally{draining=false;}
}
const onChange=(event:StorageEvent)=>{
  if(event.key===null||event.key.startsWith('dharmaTodo::')||event.key==='mahabharata-yatra')schedule();
};
const onSync=()=>schedule();
const onFocus=()=>{schedule();void drain();};
const onRoute=()=>setTimeout(()=>{schedule();void drain();},120);
const onVisible=()=>{if(!document.hidden)onFocus();};

/** Only the unlocked native app can publish genuine originals or apply a queued tick. */
export function startWidgetBridge(id:string):void {
  if(Capacitor.getPlatform()!=='android'||!id)return;
  stopWidgetBridge();account=id;announced.clear();
  window.addEventListener('storage',onChange);
  window.addEventListener('sabha:sync-status',onSync);
  window.addEventListener('focus',onFocus);
  window.addEventListener('hashchange',onRoute);
  document.addEventListener('visibilitychange',onVisible);
  interval=setInterval(()=>{if(!document.hidden){schedule();void drain();}},5000);
  schedule();void drain();
}
export function stopWidgetBridge():void {
  account=null;
  if(scheduled)clearTimeout(scheduled);scheduled=null;
  if(interval)clearInterval(interval);interval=null;
  window.removeEventListener('storage',onChange);
  window.removeEventListener('sabha:sync-status',onSync);
  window.removeEventListener('focus',onFocus);
  window.removeEventListener('hashchange',onRoute);
  document.removeEventListener('visibilitychange',onVisible);
}
