import {describe,it,expect} from 'vitest';
import {istTime12} from '../src/core/dates';

describe('home IST clock',()=>{
 it.each([
  ['2026-10-26T01:59:59Z','07:29:59 AM'],
  ['2026-10-26T02:00:00Z','07:30:00 AM'],
  ['2026-10-26T07:00:00Z','12:30:00 PM'],
  ['2026-10-26T18:30:00Z','12:00:00 AM'],
 ])('renders %s as %s', (instant,expected)=>{
  expect(istTime12(new Date(instant))).toBe(expected);
 });
});
