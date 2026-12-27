import { describe,it,expect } from 'vitest';
import { MemoryStorage } from '../src/core/migrate';
import { emptyData } from '../src/core/types';
import { scoreFromCurrentOriginals } from '../src/domain/score-sources';
import type { RitualRecord } from '../src/ritual/service';
const mon='2026-10-26';
const time=(h:string)=>new Date(`${mon}T${h}:00+05:30`).toISOString();
const storage=()=>new MemoryStorage({
 'jaya-journal':JSON.stringify([{id:1,ts:time('19:00'),title:'My diary'}]),
 [`dharmaTodo::day:${mon}`]:JSON.stringify({tasks:[{id:'one',name:'One real task',done:true,createdDate:mon,dueDate:mon,completedAt:time('18:00')}]}),
});
describe('informational score from original app data',()=>{
 it('uses live original keys, verified QR receipts, and clearly device-only page reports',()=>{
  const suite=emptyData();suite.sabha.startedOn=mon;suite.sabha.days[mon]={pages:50};
  const events:RitualRecord[]=[{kind:'morning',ist_day:mon,recorded_at:time('05:30')},
   {kind:'night',ist_day:mon,recorded_at:time('21:00')}];
  const result=scoreFromCurrentOriginals(storage(),suite,events,mon);
  expect(result.score.sections).toMatchObject({tasks:40,punch:20,night:15,journal:10,book:7});
  expect(result.score.total).toBe(92);
  expect(result.receipts).toBe(2);
  expect(result.enforceable).toBe(false);
  expect(result.issues.join(' ')).toContain('self-reported');
 });
 it('follows existing timing tiers for server-confirmed biometric methods without changing QR points',()=>{
  const suite=emptyData();suite.sabha.startedOn=mon;
  const at=(hh:string)=>time(hh);
  for(const [clock,qr,bio] of [['05:35',20,15],['05:36',10,7.5],['06:00',10,7.5],['06:01',0,0]] as const){
    const qrReceipt:RitualRecord={kind:'morning',ist_day:mon,recorded_at:at(clock),method:'qr'};
    expect(scoreFromCurrentOriginals(storage(),suite,[qrReceipt],mon).score.sections.punch).toBe(qr);
    expect(scoreFromCurrentOriginals(storage(),suite,[{...qrReceipt,method:'biometric'}],mon).score.sections.punch).toBe(bio);
  }
  const night:RitualRecord={kind:'night',ist_day:mon,recorded_at:at('21:00'),method:'biometric'};
  expect(scoreFromCurrentOriginals(storage(),suite,[night],mon).score.sections.night).toBe(15);
  expect(scoreFromCurrentOriginals(storage(),suite,[{...night,recorded_at:at('21:01')}],mon).score.sections.night).toBe(7.5);
 });
 it('does not give local editable suite timestamps or biometric labels any receipt points',()=>{
  const suite=emptyData();suite.sabha.startedOn=mon;
  suite.sabha.days[mon]={punchAt:time('05:30'),punchMethod:'biometric',windDownAt:time('21:00'),nightMethod:'biometric',pages:10};
  const preview=scoreFromCurrentOriginals(storage(),suite,[],mon);
  expect(preview.receipts).toBe(0);
  expect(preview.score.sections.punch).toBe(0);
  expect(preview.score.sections.night).toBe(0);
 });
 it('does not count forged/mismatched timestamps as QR evidence',()=>{
  const suite=emptyData();suite.sabha.days[mon]={pages:0};
  const bad:RitualRecord[]=[{kind:'morning',ist_day:mon,recorded_at:'2026-10-27T05:30:00+05:30'}];
  const result=scoreFromCurrentOriginals(storage(),suite,bad,mon);
  expect(result.score.sections.punch).toBe(0);
  expect(result.receipts).toBe(0);
 });
 it('credits only the current dated Planner original, not an older plan',()=>{
  const suite=emptyData();suite.sabha.startedOn=mon;
  const data=storage();
  data.setItem('mahabharata-yatra',JSON.stringify({'week-date':'26 Oct – 1 Nov 2026','mon-t1':'Plan this week'}));
  expect(scoreFromCurrentOriginals(data,suite,[],mon).score.sections.plan).toBe(5);
  data.setItem('mahabharata-yatra',JSON.stringify({'week-date':'19 Oct – 25 Oct 2026','mon-t1':'Old plan'}));
  expect(scoreFromCurrentOriginals(data,suite,[],mon).score.sections.plan).toBe(0);
 });
 it('warns when diary cannot be decoded and does not grant diary points',()=>{
  const suite=emptyData();suite.sabha.startedOn=mon;
  const data=storage();data.setItem('jaya-journal','॥॥sealed');
  const result=scoreFromCurrentOriginals(data,suite,[],mon);
  expect(result.score.sections.journal).toBe(0);
  expect(result.issues.join(' ')).toContain('diary is encrypted at rest');
 });
 it('does not reuse old suite task/diary copies when original keys are missing',()=>{
  const suite=emptyData();suite.sabha.startedOn=mon;
  suite.karm.days[mon]={tasks:[{id:'old',name:'stale',done:true,fav:false,period:null,createdDate:mon}]};
  const result=scoreFromCurrentOriginals(new MemoryStorage(),suite,[],mon);
  expect(result.score.sections.tasks).toBe(0);
  expect(result.enforceable).toBe(false);
 });
});
