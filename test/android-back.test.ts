// @vitest-environment jsdom
import {beforeEach, expect, it, vi} from 'vitest';
vi.mock('../src/modules/home',()=>({mountHome:({host}:{host:HTMLElement})=>{host.textContent='Home';return ()=>{};}}));
vi.mock('../src/modules/original',()=>({mountOriginal:()=>({host}:{host:HTMLElement})=>{host.classList.add('module-original');host.innerHTML='<iframe class="original-frame"></iframe>';return ()=>{};}}));
vi.mock('../src/modules/original-settings',()=>({mountOriginalSettings:({host}:{host:HTMLElement})=>{host.textContent='Settings';return ()=>{};}}));
vi.mock('../src/shell/original-switch',()=>({confirmLeaveOriginal:vi.fn(()=>true)}));
import {confirmLeaveOriginal} from '../src/shell/original-switch';
import {startRouter,navigate,goBackInSabha} from '../src/shell/router';
const settle=()=>new Promise<void>(resolve=>setTimeout(resolve,0));
const store={current:{settings:{night:false}},subscribe:()=>{}} as never;
beforeEach(()=>{
  history.replaceState(null,'','#/home');
  document.body.innerHTML='<div id="root"></div>';
  vi.spyOn(window,'scrollTo').mockImplementation(()=>{});
  vi.mocked(confirmLeaveOriginal).mockReturnValue(true);
});
it('Android Back follows visited spaces, returns Home, and never exits on Home',async()=>{
  startRouter(document.getElementById('root')!,store);
  navigate('kathaa');await settle();
  expect(location.hash).toBe('#/kathaa');
  goBackInSabha();await settle();
  expect(location.hash).toBe('#/home'); // Direct tap to Notes did not visit Week.
  goBackInSabha();await settle();
  expect(location.hash).toBe('#/home');
  navigate('kahaani');await settle();
  navigate('karm');await settle();
  navigate('yatra');await settle();
  goBackInSabha();await settle();expect(location.hash).toBe('#/karm');
  goBackInSabha();await settle();expect(location.hash).toBe('#/kahaani');
  goBackInSabha();await settle();expect(location.hash).toBe('#/home');
  goBackInSabha();await settle();expect(location.hash).toBe('#/home');
});
it('Android Back respects an unfinished original editor and a cancel decision',async()=>{
  startRouter(document.getElementById('root')!,store);
  navigate('karm');await settle();
  vi.mocked(confirmLeaveOriginal).mockReturnValue(false);
  goBackInSabha();await settle();
  expect(confirmLeaveOriginal).toHaveBeenCalled();
  expect(location.hash).toBe('#/karm');
  vi.mocked(confirmLeaveOriginal).mockReturnValue(true);
  goBackInSabha();await settle();
  expect(location.hash).toBe('#/home');
});
it('Android Back on a fresh deep link falls back to Home without leaving Sabha',async()=>{
  history.replaceState(null,'','#/yatra');
  startRouter(document.getElementById('root')!,store);
  goBackInSabha();await settle();
  expect(location.hash).toBe('#/home');
});
