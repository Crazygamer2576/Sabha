/** Yatra (महाभारत साप्ताहिक योजना) maths — battles won, week ranges, archiving. */

import { weekRangeOf, weekStart } from '../core/dates';
import { DAY_IDS, type Chronicle, type DayId, type YatraData } from '../core/types';

export interface YatraStats {
  planned: number;
  won: number;
  /** 0..1 */
  rate: number;
  /** The week is "sealed" once a resolve is written and every planned battle is settled. */
  sealed: boolean;
}

export function yatraStats(y: YatraData): YatraStats {
  let planned = 0;
  let won = 0;
  for (const id of DAY_IDS) {
    for (const b of y.days[id].battles) {
      planned++;
      if (b.done) won++;
    }
  }
  return {
    planned,
    won,
    rate: planned === 0 ? 0 : won / planned,
    sealed: planned > 0 && won === planned,
  };
}

export const battlesOf = (y: YatraData, id: DayId) => y.days[id].battles;

/** The planner's own rule: a day is complete when battle 1 is planned and every planned battle is won. */
export function dayComplete(y: YatraData, id: DayId): boolean {
  const b = y.days[id].battles;
  return b.length > 0 && b.every((x) => x.done);
}

export const weekRangeFor = (date: string): string => weekRangeOf(weekStart(date));

/**
 * Freeze the current week into the chronicles.
 * Mirrors archiveWeek() in the planner: range, resolve, the days that had
 * anything planned, and the five council answers.
 */
export function archiveWeek(y: YatraData, devNames: Record<DayId, string>): Chronicle {
  return {
    id: Date.now(),
    range: y.weekRange || weekRangeFor(new Date().toISOString().slice(0, 10)),
    sankalpa: y.sankalpa,
    days: DAY_IDS.map((id) => ({
      id,
      dev: devNames[id],
      tasks: y.days[id].battles.map((b) => ({ text: b.text, done: b.done })),
      grat: y.days[id].gratitude,
      lesson: y.days[id].lesson,
    })).filter((d) => d.tasks.length > 0 || !!d.grat || !!d.lesson),
    council: y.council.slice(),
    planned: yatraStats(y).planned,
    won: yatraStats(y).won,
  };
}

/** Total battles won across every archived week plus this one. */
export function lifetimeBattles(y: YatraData): { won: number; planned: number; weeks: number } {
  let won = 0;
  let planned = 0;
  for (const c of y.chronicles) {
    for (const d of c.days) {
      for (const t of d.tasks) {
        planned++;
        if (t.done) won++;
      }
    }
  }
  const now = yatraStats(y);
  return { won: won + now.won, planned: planned + now.planned, weeks: y.chronicles.length + 1 };
}
