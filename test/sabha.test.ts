import { describe, expect, it } from 'vitest';
import { emptyData } from '../src/core/types';
import { scoreWeek, sundayBelowCutoffPreviewWindow } from '../src/domain/sabha';
import { syncBattle, toggleBattle } from '../src/core/planner-link';
import { syncVow } from '../src/core/links';

const timestamp = (day: string, hh: string) => new Date(`${day}T${hh}:00+05:30`).toISOString();

describe('Sabha / synced commitments', () => {
  it('links a planner battle to one due-dated To-Do item and back', () => {
    const d = emptyData();
    d.yatra.weekMonday = '2026-10-26';
    const battle = { id: 'one', text: 'Finish draft', done: false };
    d.yatra.days.tue.battles.push(battle);
    syncBattle(d, 'tue', battle);
    syncBattle(d, 'tue', battle);
    expect(d.karm.days['2026-10-27']?.tasks).toHaveLength(1);
    expect(d.karm.days['2026-10-27']?.tasks[0]).toMatchObject({ id: 'plan-one', dueDate: '2026-10-27' });
    toggleBattle(d, 'tue', battle);
    expect(d.karm.days['2026-10-27']?.tasks[0]?.done).toBe(true);
  });
  it('makes the next-day oath binding without duplicating it', () => {
    const d = emptyData();
    d.kahaani.entries.push({ id: 123, ts: timestamp('2026-10-26','20:00'), title:'', body:'', lesson:'', krodh:'', vow:'Write today', aabhaar:'', mood:'', img:'', tags:[], rating:0, parvas:[], yoddha:'', fav:false });
    syncVow(d, 123, '2026-10-26');
    syncVow(d, 123, '2026-10-26');
    expect(d.karm.days['2026-10-27']?.tasks).toHaveLength(1);
    expect(d.karm.days['2026-10-27']?.tasks[0]?.dueDate).toBe('2026-10-27');
  });
  it('uses 50 flexible physical pages plus a Kathaa story for the 10 book points', () => {
    const d = emptyData();
    const mon = '2026-10-26';
    d.sabha.days[mon] = { pages: 50, punchAt: timestamp(mon,'05:34'), windDownAt: timestamp(mon,'20:59') };
    d.kathaa.books.push({ id:'b',title:'Mahabharata',label:'Chapter',volumes:1,color:'#fff',desc:'',year:'',sections:[{id:'s',name:'Section',notes:[{id:'n',date:mon,from:1,to:50,volume:1,title:'',body:'A short account of today’s story.',cont:'',words:'',questions:'',theories:'',concl:'',created:0}],words:[],questions:[],theories:[],concl:[]}] });
    const score = scoreWeek(d, mon);
    expect(score.sections.book).toBe(10);
    expect(score.sections.punch).toBe(20);
    expect(score.sections.night).toBe(15);
  });
  it('never restricts a fresh account with no tracking week', () => {
    const d = emptyData();
    const result = scoreWeek(d, '2026-11-01');
    expect(result.eligible).toBe(false);
    expect(result.belowCutoffSunday).toBe(false);
  });
  it('marks the full 24-hour Sunday preview, midnight to the next midnight IST', () => {
    const d=emptyData();d.sabha.startedOn='2026-10-26';
    const decision=scoreWeek(d,'2026-11-01');
    expect(decision.belowCutoffSunday).toBe(true);
    const at=(date:string,hour:string)=>new Date(`${date}T${hour}:00+05:30`);
    expect(sundayBelowCutoffPreviewWindow(decision,at('2026-10-31','23:59'))).toBe(false);
    expect(sundayBelowCutoffPreviewWindow(decision,at('2026-11-01','00:00'))).toBe(true);
    expect(sundayBelowCutoffPreviewWindow(decision,at('2026-11-01','11:59'))).toBe(true);
    expect(sundayBelowCutoffPreviewWindow(decision,at('2026-11-01','12:00'))).toBe(true);
    expect(sundayBelowCutoffPreviewWindow(decision,at('2026-11-01','23:59'))).toBe(true);
    expect(sundayBelowCutoffPreviewWindow(decision,at('2026-11-02','00:00'))).toBe(false);
    expect(sundayBelowCutoffPreviewWindow({...decision,belowCutoffSunday:false},at('2026-11-01','06:00'))).toBe(false);
  });
  it('marks a below-cutoff Sunday preview at under 85, not on Saturday while in progress', () => {
    const d = emptyData();
    const start = '2026-10-26';
    d.sabha.startedOn = start;
    for (let i=0;i<6;i++) {
      const day = `2026-10-${String(26+i).padStart(2,'0')}`;
      d.sabha.days[day] = { pages:50, punchAt:timestamp(day,'05:30'),windDownAt:timestamp(day,'21:00') };
      d.karm.days[day] = {tasks:[{id:'t'+i,name:'Do work',done:true,fav:false,period:null,createdDate:day,dueDate:day}]};
      d.kahaani.entries.push({id:i+1,ts:timestamp(day,'20:00'),title:'',body:'',lesson:'',krodh:'',vow:'',aabhaar:'',mood:'',img:'',tags:[],rating:0,parvas:[],yoddha:'',fav:false});
    }
    expect(scoreWeek(d,'2026-10-31').complete).toBe(false);
    const final=scoreWeek(d,'2026-11-01');
    expect(final.week).toBe(start);
    expect(final.total).toBe(92);
    expect(final.belowCutoffSunday).toBe(false);
    d.sabha.days['2026-10-26']!.pages=0;
    d.sabha.days['2026-10-27']!.pages=0;
    d.sabha.days['2026-10-28']!.pages=0;
    d.sabha.days['2026-10-29']!.pages=0;
    d.sabha.days['2026-10-26']!.windDownAt=undefined;
    d.sabha.days['2026-10-27']!.windDownAt=undefined;
    expect(scoreWeek(d,'2026-11-01').belowCutoffSunday).toBe(true);
  });
});
