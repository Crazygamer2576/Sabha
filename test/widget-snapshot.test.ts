import {describe,it,expect} from 'vitest';
import {MemoryStorage} from '../src/core/migrate';
import {widgetSnapshot,widgetPlanner,widgetTodo} from '../src/domain/widget-snapshot';
import {weekRangeOf,weekStart,shiftISO} from '../src/core/dates';
const at='2026-10-27'; // Tuesday in IST
const plan={'week-date':weekRangeOf(weekStart(at)),'tue-t1':'Actual planner battle','tue-d1':false,
 'tue-t2':'Already won','tue-d2':true,'mon-t1':'Do not show Monday'};
const s=()=>new MemoryStorage({[`dharmaTodo::day:${at}`]:JSON.stringify({tasks:[
 {id:'owner-1',name:'Existing original task',done:false,fav:true,note:'preserve'},
 {id:'owner-2',name:'Done original task',done:true}],other:'keep'}),
 'mahabharata-yatra':JSON.stringify(plan)});
describe('Android widget source snapshots',()=>{
 it('mirrors only the original To-Do and current original Planner day',()=>{
  const source=s(),before=source.getItem('mahabharata-yatra');
  const view=widgetSnapshot(source,'test-account-id',at);
  expect(view.todo.items).toEqual([{id:'owner-1',name:'Existing original task',done:false},
   {id:'owner-2',name:'Done original task',done:true}]);
  expect(view.planner.items).toEqual([{id:'tue-d1',name:'Actual planner battle',done:false},
   {id:'tue-d2',name:'Already won',done:true}]);
  expect(source.getItem('mahabharata-yatra')).toBe(before);
 });
 it('on Sunday shows the next-week Monday ONLY if the saved Planner week matches',()=>{
  const sunday='2026-11-01',monday=shiftISO(sunday,1);
  const source=new MemoryStorage({'mahabharata-yatra':JSON.stringify({'week-date':weekRangeOf(monday),'mon-t1':'Next week battle'})});
  expect(widgetPlanner(source,sunday)).toMatchObject({day:monday,label:'Planner · Next Monday',items:[{id:'mon-d1',name:'Next week battle',done:false}]});
  source.setItem('mahabharata-yatra',JSON.stringify({'week-date':weekRangeOf(weekStart(sunday)),'mon-t1':'Wrong week'}));
  expect(widgetPlanner(source,sunday)).toMatchObject({items:[],error:expect.stringContaining('check its saved week')});
 });
 it('never invents tasks on empty storage, hides malformed data and does not change originals',()=>{
  expect(widgetSnapshot(new MemoryStorage(),'test-account-id',at).todo.items).toEqual([]);
  const source=s();source.setItem(`dharmaTodo::day:${at}`,'{bad');
  expect(widgetTodo(source,at)).toMatchObject({items:[],error:expect.stringContaining('unreadable')});
  source.setItem('mahabharata-yatra',JSON.stringify({...plan,'tue-d1':'not a boolean'}));
  expect(widgetPlanner(source,at)).toMatchObject({items:[],error:expect.stringContaining('invalid battle')});
  expect(source.getItem(`dharmaTodo::day:${at}`)).toBe('{bad');
 });
});
