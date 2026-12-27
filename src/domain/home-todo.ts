import type { StorageLike } from '../core/migrate';

export interface HomeTodoTask { id:string; name:string; done:boolean; }
export interface HomeTodoDay { raw:string|null; tasks:HomeTodoTask[]; }
export const homeTodoKey=(date:string):string=>`dharmaTodo::day:${date}`;

/** Read the original To-Do's actual day key, never the separate suite mirror. */
export function readHomeTodo(storage:Pick<StorageLike,'getItem'>,date:string):HomeTodoDay {
  const raw=storage.getItem(homeTodoKey(date));
  if(raw===null)return {raw,tasks:[]};
  let value:unknown;
  try{value=JSON.parse(raw);}catch{throw new Error('Original To-Do day is unreadable. Nothing was changed.');}
  if(!value||typeof value!=='object'||Array.isArray(value)||
    !Array.isArray((value as {tasks?:unknown}).tasks))
    throw new Error('Original To-Do day has an invalid shape. Nothing was changed.');
  const tasks=(value as {tasks:unknown[]}).tasks;
  const ids=new Set<string>();
  for(const task of tasks){
    if(!task||typeof task!=='object'||Array.isArray(task))
      throw new Error('Original To-Do day contains an invalid task. Nothing was changed.');
    const item=task as Record<string,unknown>;
    if(typeof item.id!=='string'||!item.id||typeof item.name!=='string'||
      typeof item.done!=='boolean'||ids.has(item.id))
      throw new Error('Original To-Do day contains an invalid or duplicate task. Nothing was changed.');
    ids.add(item.id);
  }
  return {raw,tasks:tasks as HomeTodoTask[]};
}

/** Atomic local toggle: reject a stale Home view, never replace unrelated fields. */
export function toggleHomeTodoInStorage(storage:Pick<Storage,'getItem'|'setItem'>,
  date:string,id:string,expectedRaw:string|null,expectedDone:boolean):void {
  const key=homeTodoKey(date);
  if(storage.getItem(key)!==expectedRaw)
    throw new Error('To-Do changed since Home loaded. Check the current tasks and try again.');
  const current=readHomeTodo(storage,date);
  if(current.raw!==expectedRaw)throw new Error('To-Do changed while reading it. Nothing was changed.');
  const task=current.tasks.find(t=>t.id===id);
  if(!task||task.done!==expectedDone)throw new Error('That task changed. Reload the current To-Do before ticking it.');
  const value=JSON.parse(current.raw!) as Record<string,unknown>;
  const next=JSON.stringify({...value,tasks:current.tasks.map(t=>t.id===id?{...t,done:!expectedDone}:t)});
  if(storage.getItem(key)!==expectedRaw)throw new Error('To-Do changed in another tab. Nothing was overwritten.');
  storage.setItem(key,next);
  if(storage.getItem(key)!==next)throw new Error('To-Do write could not be verified. Do not assume the tick was saved.');
}
