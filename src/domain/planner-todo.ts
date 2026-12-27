import { shiftISO, weekRangeOf, weekStart, weekdayIndex } from '../core/dates';
import type { StorageLike } from '../core/migrate';

const ids=['mon','tue','wed','thu','fri','sat','sun'] as const;
const normalize=(s:string)=>s.replace(/\s*[–-]\s*/g,' – ').replace(/\s+/g,' ').trim().toLowerCase();
export interface PlannedTodo { date:string; id:string; name:string; }
/** Pure preview: copies the CURRENT original Planner week, never an old plan. */
export function plannedTodoTasks(storage:StorageLike,at:string):PlannedTodo[] {
  const raw=storage.getItem('mahabharata-yatra');
  if(raw===null)return [];
  let plan:unknown;
  try{plan=JSON.parse(raw);}catch{throw new Error('Planner data is unreadable. Nothing was copied.');}
  if(!plan||typeof plan!=='object'||Array.isArray(plan))throw new Error('Planner data is invalid. Nothing was copied.');
  const values=plan as Record<string,unknown>;
  const monday=weekdayIndex(at)===0?shiftISO(weekStart(at),7):weekStart(at);
  if(typeof values['week-date']!=='string'||normalize(values['week-date'])!==normalize(weekRangeOf(monday)))
    throw new Error('Planner is for a different week. Open the original Planner and verify its week before copying.');
  const tasks:PlannedTodo[]=[];
  ids.forEach((day,index)=>{
    for(let n=1;n<=3;n++){
      const text=values[`${day}-t${n}`];
      if(text===undefined||text==='')continue;
      if(typeof text!=='string'||text.trim().length>300)
        throw new Error('Planner has a task that cannot be copied safely. Nothing was copied.');
      const name=text.trim();
      if(name && values[`${day}-d${n}`]!==true)
        tasks.push({date:shiftISO(monday,index),id:`plan-${monday}-${day}-t${n}`,name});
    }
  });
  return tasks;
}
/** Explicit one-way copy. Never edits Planner or existing To-Do task records. */
export function copyPlannerTasksToTodo(storage:Pick<Storage,'getItem'|'setItem'>,planned:readonly PlannedTodo[]):{imported:number;skipped:number} {
  let imported=0,skipped=0;
  for(const date of [...new Set(planned.map(t=>t.date))]){
    const key=`dharmaTodo::day:${date}`,before=storage.getItem(key);
    let day:Record<string,unknown>;
    try{day=before===null?{tasks:[]}:JSON.parse(before) as Record<string,unknown>;}catch{
      throw new Error(`To-Do data for ${date} is unreadable; ${imported} earlier tasks copied, no existing data overwritten.`);
    }
    if(!day||typeof day!=='object'||Array.isArray(day)||!Array.isArray(day.tasks)||
      day.tasks.some(t=>!t||typeof t!=='object'||Array.isArray(t)||
        typeof t.id!=='string'||typeof t.name!=='string'))
      throw new Error(`To-Do data for ${date} is invalid; ${imported} earlier tasks copied, no existing data overwritten.`);
    const tasks=[...day.tasks] as unknown[];
    let addedForDay=0;
    for(const plannedTask of planned.filter(t=>t.date===date)){
      if(tasks.some(t=>t&&typeof t==='object'&&
        ((t as Record<string,unknown>).id===plannedTask.id||
         (t as Record<string,unknown>).name===plannedTask.name))){skipped++;continue;}
      tasks.push({id:plannedTask.id,name:plannedTask.name,done:false,fav:false,period:null,
        createdDate:date,plannerBattleId:plannedTask.id,
        note:'Copied from the original Planner. Completing To-Do does not tick Planner.'});
      addedForDay++;
    }
    if(!addedForDay)continue;
    if(storage.getItem(key)!==before)
      throw new Error(`To-Do changed in another tab. ${imported} earlier tasks may already be copied; retry after closing other tabs.`);
    try{
      const next=JSON.stringify({...day,tasks});storage.setItem(key,next);
      if(storage.getItem(key)!==next)throw new Error('Write verification failed');
      imported+=addedForDay;
    }catch{
      throw new Error(`Could not save the ${date} To-Do tasks; earlier days may already be copied. Your encrypted backup remains. Retry after checking browser storage.`);
    }
  }
  return {imported,skipped};
}
