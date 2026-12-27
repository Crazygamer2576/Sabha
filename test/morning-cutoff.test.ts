import {describe,it,expect} from 'vitest';
import {morningCutoff} from '../src/ritual/morning-cutoff';

describe('morning missed cutoff, authoritative IST policy',()=>{
 it.each([
  ['2026-10-26T01:59:59.999Z','2026-10-26','07:30',false], // Monday 07:29:59.999
  ['2026-10-26T02:00:00.000Z','2026-10-26','07:30',true],
  ['2026-10-30T01:59:59.999Z','2026-10-30','07:30',false], // Friday
  ['2026-10-31T02:59:59.999Z','2026-10-31','08:30',false], // Saturday
  ['2026-10-31T03:00:00.000Z','2026-10-31','08:30',true],
  ['2026-11-01T02:59:59.999Z','2026-11-01','08:30',false], // Sunday
  ['2026-11-01T03:00:00.000Z','2026-11-01','08:30',true],
  ['2026-10-30T18:30:00.000Z','2026-10-31','08:30',false], // UTC Friday -> IST Saturday
 ])('at %s uses day %s and %s (missed=%s)',(iso,day,cutoff,missed)=>{
  expect(morningCutoff(new Date(iso))).toEqual({istDay:day,cutoff,missed});
 });
 it('invalid server time fails closed',()=>{
  expect(()=>morningCutoff(new Date('bad'))).toThrow(/Invalid server time/);
 });
});
