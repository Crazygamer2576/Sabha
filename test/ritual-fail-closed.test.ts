// @vitest-environment jsdom
import {beforeEach, describe, expect, it, vi} from 'vitest';
vi.mock('../src/ritual/service',()=>({configured:false,client:null,ritualToday:()=>undefined}));
vi.mock('../src/native/updates',()=>({mountUpdateCheck:()=>{}}));
import {setupRitualGate} from '../src/ritual/gate';

describe('login gate on a misconfigured release',()=>{
 beforeEach(()=>{document.body.innerHTML='<main id="root">Protected original apps</main>';document.body.className='';});
 it('fails closed instead of opening saved original apps when account config is missing',()=>{
   let entered=0,previewed=0;
   setupRitualGate(()=>entered++,()=>previewed++);
   expect(document.body.classList.contains('ritual-gated')).toBe(true);
   expect(document.querySelector('.ritual-gate')?.hasAttribute('hidden')).toBe(false);
   expect(document.querySelector('.ritual-gate')?.textContent).toContain('Account unavailable');
   expect(entered).toBe(0);
   expect(previewed).toBe(0);
 });
});
