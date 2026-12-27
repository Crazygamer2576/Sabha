import { expect,it,vi } from 'vitest';
import { Store, STORE_KEY, SIGNOUT_EPOCH_KEY } from '../src/core/store';
import { emptyData } from '../src/core/types';

it('never re-saves stale suite plaintext after another tab signals sign-out',async()=>{
  vi.useFakeTimers();
  try{
    const data=new Map<string,string>();
    const storage={
      getItem:(key:string)=>data.get(key)??null,
      setItem:(key:string,value:string)=>{data.set(key,value);},
      removeItem:(key:string)=>{data.delete(key);},
    };
    const store=new Store(storage);
    expect(store.update(value=>{value.settings.night=true;})).toBe(true); // debounced, not yet written
    data.set(SIGNOUT_EPOCH_KEY,'other-tab-logged-out');
    data.delete(STORE_KEY);
    await vi.runAllTimersAsync();
    expect(data.has(STORE_KEY)).toBe(false);
    store.flush();store.replace(store.current);
    expect(store.update(value=>{value.settings.night=false;})).toBe(false);
    expect(store.flush()).toBe(false);
    expect(data.has(STORE_KEY)).toBe(false);
    const nextSession=new Store(storage);
    nextSession.flush();
    expect(data.has(STORE_KEY)).toBe(true); // A fresh unlocked session may persist normally.
    nextSession.freeze();data.delete(STORE_KEY);nextSession.flush();
    expect(data.has(STORE_KEY)).toBe(false);
  }finally{vi.useRealTimers();}
});

it('does not overwrite a suite changed by another tab or recovery tool',()=>{
  const values=new Map<string,string>();
  const storage={getItem:(k:string)=>values.get(k)??null,
    setItem:(k:string,v:string)=>{values.set(k,v);},removeItem:(k:string)=>{values.delete(k);}};
  const first=new Store(storage),second=new Store(storage);
  first.flush();
  const saved=values.get(STORE_KEY)!;
  expect(second.update(value=>{value.settings.night=true;})).toBe(true);
  expect(second.flush()).toBe(false);
  expect(values.get(STORE_KEY)).toBe(saved);
  expect(second.saveFailed).toBe(true);
  values.set(STORE_KEY,'{"damaged":"private but recoverable"');
  first.flush();
  expect(values.get(STORE_KEY)).toBe('{"damaged":"private but recoverable"');
  expect(first.saveFailed).toBe(true);
});

it('reports a failed page-report save without claiming success or erasing the in-memory value',()=>{
  const values=new Map<string,string>();
  let full=false;
  const storage={getItem:(k:string)=>values.get(k)??null,
    setItem:(k:string,v:string)=>{if(full&&k===STORE_KEY)throw new DOMException('Quota full','QuotaExceededError');values.set(k,v);},
    removeItem:(k:string)=>{values.delete(k);}};
  const store=new Store(storage);
  expect(store.flush()).toBe(true);
  full=true;
  expect(store.update(d=>{(d.sabha.days['2026-11-01']??={}).pages=50;})).toBe(true);
  expect(store.flush()).toBe(false);
  expect(store.saveFailed).toBe(true);
  expect(store.current.sabha.days['2026-11-01']?.pages).toBe(50);
  expect(JSON.parse(values.get(STORE_KEY)!).sabha.days['2026-11-01']).toBeUndefined();
  full=false;
  expect(store.flush()).toBe(true);
  expect(JSON.parse(values.get(STORE_KEY)!).sabha.days['2026-11-01'].pages).toBe(50);
});

it('keeps malformed existing suite bytes instead of silently migrating over them',()=>{
  const data=new Map<string,string>();
  const storage={
    get length(){return data.size;},key:(n:number)=>[...data.keys()][n]??null,
    getItem:(key:string)=>data.get(key)??null,
    setItem:(key:string,value:string)=>{data.set(key,value);},
    removeItem:(key:string)=>{data.delete(key);},clear:()=>data.clear(),
  } as Storage;
  data.set(STORE_KEY,'{"partial":"irreplaceable diary"');
  expect(()=>Store.load(storage)).toThrow('unreadable');
  expect(data.get(STORE_KEY)).toBe('{"partial":"irreplaceable diary"');
  const malicious=emptyData();
  (malicious.sabha.days['2026-11-01'] as unknown)={pages:'"><img src=x onerror=alert(1)>'};
  data.set(STORE_KEY,JSON.stringify(malicious));
  expect(()=>Store.load(storage)).toThrow('unreadable');
  expect(data.get(STORE_KEY)).toBe(JSON.stringify(malicious));
  data.set(STORE_KEY,JSON.stringify(emptyData()));
  expect(Store.load(storage).migrated).toBe(false);
});
