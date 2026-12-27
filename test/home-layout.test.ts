// @vitest-environment jsdom
import {it,expect,vi} from 'vitest';
vi.mock('../src/ritual/service',()=>({
 configured:true, ritualToday:()=>undefined, ritualRecords:()=>[],
 istClock:()=>'', missedMorningToday:()=>true,
}));
vi.mock('../src/domain/score-sources',()=>({
 scoreFromCurrentOriginals:()=>({
  score:{week:'2026-11-09',total:0,sections:{tasks:0,punch:0,night:0,journal:0,book:0,plan:0}},
  issues:['Original-app data absent on this device'],receipts:0,
 }),
}));
vi.mock('../src/ritual/original-sync',()=>({
 pageSyncConfigured:false,pageSyncStatus:()=>'',syncPageReports:vi.fn(),copyPlanToTodo:vi.fn(),
 syncIsUnlocked:()=>true,toggleHomeTodoTask:vi.fn(),
}));
vi.mock('../src/shell/router',()=>({navigate:vi.fn()}));
import {mountHome} from '../src/modules/home';

it('puts a compact score at the top, omits old footer/copy, and shows a 12-hour IST clock',()=>{
 document.body.className='';
 document.body.innerHTML='<div id="host"></div>';
 const host=document.getElementById('host')!;
 const update=mountHome({host,store:{current:{sabha:{days:{}}}}} as never);
 update({} as never);
 const top=host.querySelector('.sabha-heading')!;
 expect(top.nextElementSibling?.classList.contains('sabha-home-todo')).toBe(true);
 expect(top.nextElementSibling?.nextElementSibling?.classList.contains('sabha-score')).toBe(true);
 expect(host.querySelector('.sabha-score-line strong')?.textContent).toBe('0');
 expect(host.querySelector('.sabha-score-details')?.hasAttribute('open')).toBe(false);
 expect(host.querySelector('.sabha-punch-foot')).toBeNull();
 expect(host.querySelector('.sabha-side .sabha-score')).toBeNull();
 expect(host.textContent).not.toContain('No fake check-in. Keep using your original apps');
 expect(host.textContent).not.toContain('Review 07:30 / 08:30 rule (mock)');
 expect(host.textContent).not.toContain('WEEKLY SCORE · PREVIEW');
 expect(host.textContent).not.toContain('No Sunday restriction is active');
 expect(host.querySelector('.sabha-clock')?.textContent).toMatch(/\d{2}:\d{2}:\d{2} (AM|PM)/);
 host.remove();
});
