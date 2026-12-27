import {Capacitor,registerPlugin} from '@capacitor/core';
import {currentRouteId} from '../shell/router';
import {unlockedAccountId} from '../ritual/original-sync';

interface NativeReminders {
  schedule(data:{account:string;id:string;name:string;at:number}):Promise<void>;
  remove(data:{account:string;id:string}):Promise<void>;
  reconcile(data:{account:string;calls:{id:string;name:string;at:number}[]}):Promise<void>;
  access():Promise<{notifications:boolean;exact:boolean}>;
  requestAccess():Promise<void>;
}
const native=registerPlugin<NativeReminders>('SabhaReminders');
const topic='sabha-todo-reminder-v1';
/** Only the currently mounted original To-Do iframe may use the native bridge;
 * account ID comes from the unlocked parent, not the untrusted message. */
export function startReminderBridge():void {
  window.addEventListener('message',async event=>{
    const msg=event.data as Record<string,unknown>|null;
    if(!msg||msg.topic!==topic||typeof msg.request!=='string'||msg.request.length>100||
      event.origin!==location.origin||currentRouteId()!=='karm')return;
    const frame=document.querySelector<HTMLIFrameElement>('.original-frame');
    if(!frame||event.source!==frame.contentWindow)return;
    const account=unlockedAccountId();
    const reply=(result:unknown,error?:string)=>frame.contentWindow?.postMessage(
      {topic,request:msg.request,result,error},location.origin);
    if(!account){reply(null,'Unlock your account and private sync before scheduling reminders.');return;}
    const onAndroid=Capacitor.getPlatform()==='android';
    try{
      if(msg.action==='platform'){reply({native:onAndroid});return;}
      if(!onAndroid){reply({native:false});return;}
      if(msg.action==='access'){reply(await native.access());return;}
      if(msg.action==='reconcile'){
        const rows=msg.calls;
        if(!Array.isArray(rows)||rows.length>100||rows.some(row=>!row||typeof row.id!=='string'||
          !row.id||row.id.length>160||typeof row.name!=='string'||!row.name||row.name.length>300||
          typeof row.at!=='number'||!Number.isSafeInteger(row.at))){reply(null,'Invalid reminder list.');return;}
        await native.reconcile({account,calls:rows});reply({ok:true});return;
      }
      if(msg.action==='requestAccess'){await native.requestAccess();reply({ok:true});return;}
      const id=msg.id,name=msg.name,at=msg.at;
      if(typeof id!=='string'||!id||id.length>160){reply(null,'Invalid task ID');return;}
      if(msg.action==='remove'){await native.remove({account,id});reply({ok:true});return;}
      if(msg.action==='schedule'){
        if(typeof name!=='string'||!name.trim()||name.length>300||
          typeof at!=='number'||!Number.isSafeInteger(at)){reply(null,'Invalid reminder');return;}
        await native.schedule({account,id,name,at});reply({ok:true});return;
      }
    }catch(error){reply(null,error instanceof Error?error.message:'Android reminder request failed.');}
  });
}
