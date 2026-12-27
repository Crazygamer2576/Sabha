import {describe,it,expect} from 'vitest';
import {MemoryStorage} from '../src/core/migrate';
import {plannedTodoTasks,copyPlannerTasksToTodo} from '../src/domain/planner-todo';
import {scoreFromCurrentOriginals} from '../src/domain/score-sources';
import {emptyData} from '../src/core/types';
const at='2026-11-01'; // Sunday: original Planner prepares the NEXT week.
const plan={'week-date':'2 Nov – 8 Nov 2026','mon-t1':'First battle','mon-t2':'Already won',
  'mon-d2':true,'tue-t1':'Second battle'};
const seed=()=>new MemoryStorage({'mahabharata-yatra':JSON.stringify(plan)});
describe('explicit original Planner to original To-Do copy',()=>{
 it('uses next week on Sunday, skips checked tasks, remains idempotent and never edits Planner',()=>{
  const s=seed(),planner=s.getItem('mahabharata-yatra')!;
  const candidate=plannedTodoTasks(s,at);
  expect(candidate).toEqual([
    {date:'2026-11-02',id:'plan-2026-11-02-mon-t1',name:'First battle'},
    {date:'2026-11-03',id:'plan-2026-11-02-tue-t1',name:'Second battle'},
  ]);
  expect(copyPlannerTasksToTodo(s,candidate)).toEqual({imported:2,skipped:0});
  expect(copyPlannerTasksToTodo(s,candidate)).toEqual({imported:0,skipped:2});
  expect(s.getItem('mahabharata-yatra')).toBe(planner);
  const day=JSON.parse(s.getItem('dharmaTodo::day:2026-11-02')!);
  expect(day.tasks[0]).toMatchObject({name:'First battle',done:false,plannerBattleId:candidate[0]!.id});
 });
 it('preserves an existing To-Do task, note and completion when copying the same name',()=>{
  const s=seed();const saved={tasks:[{id:'manual',name:'First battle',done:true,createdDate:'2026-11-02'}],note:'Never replace me'};
  s.setItem('dharmaTodo::day:2026-11-02',JSON.stringify(saved));
  expect(copyPlannerTasksToTodo(s,plannedTodoTasks(s,at))).toEqual({imported:1,skipped:1});
  expect(JSON.parse(s.getItem('dharmaTodo::day:2026-11-02')!)).toEqual(saved);
 });
 it('uses copied original To-Do completion for the informational task score, never ticks Planner',()=>{
  const s=seed(),planner=s.getItem('mahabharata-yatra')!;
  copyPlannerTasksToTodo(s,plannedTodoTasks(s,at));
  expect(scoreFromCurrentOriginals(s,emptyData(),[],'2026-11-02').score.sections.tasks).toBe(0);
  const key='dharmaTodo::day:2026-11-02',day=JSON.parse(s.getItem(key)!);
  day.tasks[0].done=true;s.setItem(key,JSON.stringify(day));
  const score=scoreFromCurrentOriginals(s,emptyData(),[],'2026-11-02');
  expect(score.score.sections.tasks).toBe(40);
  expect(score.enforceable).toBe(false);
  expect(s.getItem('mahabharata-yatra')).toBe(planner);
 });
 it('refuses stale Planner or malformed To-Do data without overwriting either',()=>{
  const s=seed(),raw=s.getItem('mahabharata-yatra')!;
  expect(()=>plannedTodoTasks(s,'2026-11-10')).toThrow('different week');
  expect(s.getItem('mahabharata-yatra')).toBe(raw);
  const candidate=plannedTodoTasks(s,at);
  s.setItem('dharmaTodo::day:2026-11-02','{broken');
  expect(()=>copyPlannerTasksToTodo(s,candidate)).toThrow('unreadable');
  expect(s.getItem('dharmaTodo::day:2026-11-02')).toBe('{broken');
  expect(s.getItem('dharmaTodo::day:2026-11-03')).toBeNull();
 });
});
