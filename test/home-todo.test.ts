import {describe,it,expect} from 'vitest';
import {MemoryStorage} from '../src/core/migrate';
import {readHomeTodo,toggleHomeTodoInStorage,homeTodoKey} from '../src/domain/home-todo';
const day='2026-10-25',key=homeTodoKey(day);
const source={tasks:[{id:'original-1',name:'Owner task',done:false,fav:true,note:'keep this'},
  {id:'original-2',name:'Another task',done:true,period:'evening'}],additional:'preserve'};
const seed=()=>new MemoryStorage({[key]:JSON.stringify(source),'mahabharata-yatra':'keep planner'});
describe('compact Home mirrors the original To-Do day, never invents tasks',()=>{
 it('shows an empty state when the original day is absent',()=>{
  expect(readHomeTodo(new MemoryStorage(),day)).toEqual({raw:null,tasks:[]});
 });
 it('ticks and reopens the exact original task while preserving unrelated data',()=>{
  const storage=seed(),original=readHomeTodo(storage,day);
  expect(original.tasks.map(t=>t.name)).toEqual(['Owner task','Another task']);
  toggleHomeTodoInStorage(storage,day,'original-1',original.raw,false);
  expect(JSON.parse(storage.getItem(key)!)).toEqual({...source,tasks:[{...source.tasks[0],done:true},source.tasks[1]]});
  expect(storage.getItem('mahabharata-yatra')).toBe('keep planner');
  const next=readHomeTodo(storage,day);
  toggleHomeTodoInStorage(storage,day,'original-1',next.raw,true);
  expect(JSON.parse(storage.getItem(key)!)).toEqual(source);
 });
 it('rejects stale view, wrong completion state, malformed records and write failures',()=>{
  const storage=seed(),old=readHomeTodo(storage,day);
  storage.setItem(key,JSON.stringify({...source,note:'other tab edit'}));
  expect(()=>toggleHomeTodoInStorage(storage,day,'original-1',old.raw,false)).toThrow('changed');
  expect(()=>toggleHomeTodoInStorage(storage,day,'original-1',storage.getItem(key),true)).toThrow('changed');
  for(const raw of ['{bad','[]',JSON.stringify({tasks:[{id:'x',name:'bad',done:'yes'}]})]){
   storage.setItem(key,raw);
   expect(()=>readHomeTodo(storage,day)).toThrow();
   expect(storage.getItem(key)).toBe(raw);
  }
  const writable=seed(),before=writable.getItem(key);
  const failing={getItem:(k:string)=>writable.getItem(k),setItem:()=>{throw Error('quota');}};
  expect(()=>toggleHomeTodoInStorage(failing,day,'original-1',before,false)).toThrow('quota');
  expect(writable.getItem(key)).toBe(before);
 });
});
