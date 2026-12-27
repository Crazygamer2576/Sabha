/** Karma (आज के कर्म) maths — streaks and completion, as pure functions. */

import { daysBetween, istDate, shiftISO } from '../core/dates';
import type { KarmData } from '../core/types';

export interface DayTally {
  date: string;
  total: number;
  done: number;
}

export function dayTally(karm: KarmData, date: string): DayTally {
  const tasks = karm.days[date]?.tasks ?? [];
  return { date, total: tasks.length, done: tasks.filter((t) => t.done).length };
}

/**
 * Consecutive days ending at `end` that have at least one completed task.
 *
 * A gap is only a gap if a day exists in the record with nothing ticked;
 * days that were never written at all end the streak too, matching how the
 * todo app counted it.
 */
export function karmStreak(karm: KarmData, end: string = istDate()): number {
  let n = 0;
  let cursor = end;
  for (let i = 0; i < 3650; i++) {
    if (dayTally(karm, cursor).done === 0) break;
    n++;
    cursor = shiftISO(cursor, -1);
  }
  return n;
}

/** The same, but ignoring today — for the "you are on day N" caption. */
export function karmStreakThroughYesterday(karm: KarmData, end: string = istDate()): number {
  return karmStreak(karm, shiftISO(end, -1));
}

export function completionRate(karm: KarmData, days = 30, end: string = istDate()): number {
  let total = 0;
  let done = 0;
  for (let i = 0; i < days; i++) {
    const t = dayTally(karm, shiftISO(end, -i));
    total += t.total;
    done += t.done;
  }
  return total === 0 ? 0 : done / total;
}

/** The most recent day before `date` that has any record at all. */
export function previousRecordedDay(karm: KarmData, date: string): string | null {
  const dates = Object.keys(karm.days).filter((d) => d < date).sort();
  return dates.length ? dates[dates.length - 1]! : null;
}

/** Every date in the record, ascending. */
export function recordedDates(karm: KarmData): string[] {
  return Object.keys(karm.days).sort();
}

/** How many days of the record exist. */
export const recordedDays = (karm: KarmData): number => Object.keys(karm.days).length;

/** Days since the very first recorded day, inclusive. */
export function daysSinceStart(karm: KarmData, end: string = istDate()): number {
  const first = recordedDates(karm)[0];
  return first ? daysBetween(first, end) + 1 : 0;
}

/** Count of tasks marked as disciplines. */
export const disciplineCount = (karm: KarmData): number => karm.templates.length;
