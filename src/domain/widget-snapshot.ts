import {shiftISO,weekdayIndex,weekStart,weekRangeOf} from '../core/dates';
import {readHomeTodo} from './home-todo';

export interface WidgetItem { id:string; name:string; done:boolean; }
export interface WidgetSection { day:string; label:string; items:WidgetItem[]; error:string; }
export interface WidgetSnapshot { account:string; day:string; todo:WidgetSection; planner:WidgetSection; }
const days=['mon','tue','wed','thu','fri','sat','sun'] as const;

/** Mirror only the real original To-Do day, never the suite's migration copy. */
export function widgetTodo(storage:Pick<Storage,'getItem'>,day:string):WidgetSection {
  try {
    const tasks=readHomeTodo(storage,day).tasks;
    if(tasks.some(t=>t.id.length>150||!t.name.trim()||t.name.length>500))
      throw new Error('A To-Do task is too long for the widget; the original was not changed.');
    return {day,label:`To-Do · ${day}`,items:tasks.map(t=>({id:t.id,name:t.name,done:t.done})),error:''};
  }catch(error){return {day,label:`To-Do · ${day}`,items:[],error:error instanceof Error?error.message:'To-Do unreadable'};}
}

/** On Sunday the original Planner edits NEXT week: display its next Monday. */
export function widgetPlanner(storage:Pick<Storage,'getItem'>,today:string):WidgetSection {
  const sunday=weekdayIndex(today)===0;
  const monday=shiftISO(weekStart(today),sunday?7:0);
  const date=sunday?monday:today;
  const prefix=days[sunday?0:((weekdayIndex(today)+6)%7)];
  const label=`Planner · ${sunday?'Next Monday':today}`;
  const raw=storage.getItem('mahabharata-yatra');
  if(raw===null)return {day:date,label,items:[],error:''};
  try {
    const value:unknown=JSON.parse(raw);
    if(!value||typeof value!=='object'||Array.isArray(value))throw Error('Planner data is unreadable.');
    const plan=value as Record<string,unknown>;
    if(typeof plan['week-date']!=='string'||plan['week-date'].trim()!==weekRangeOf(monday))
      throw Error('Open Planner to check its saved week; no widget changes were made.');
    const items:WidgetItem[]=[];
    for(let n=1;n<=3;n++){
      const text=plan[`${prefix}-t${n}`],done=plan[`${prefix}-d${n}`];
      if(text===undefined||text==='')continue;
      if(typeof text!=='string'||text.trim().length>300||done!==undefined&&typeof done!=='boolean')
        throw Error('Planner has an invalid battle. Nothing was changed.');
      if(text.trim())items.push({id:`${prefix}-d${n}`,name:text.trim(),done:done===true});
    }
    return {day:date,label,items,error:''};
  }catch(error){return {day:date,label,items:[],error:error instanceof Error?error.message:'Planner unreadable'};}
}

export function widgetSnapshot(storage:Pick<Storage,'getItem'>,account:string,day:string):WidgetSnapshot {
  return {account,day,todo:widgetTodo(storage,day),planner:widgetPlanner(storage,day)};
}
