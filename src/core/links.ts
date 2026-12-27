/**
 * The link between apps.
 *
 * In the originals, Aaj Ki Kahaani reached directly into the todo app's
 * localStorage and wrote a task with id `vow-<entryId>` (syncVowFor, around
 * line 2108 of the diary file). That behaviour is preserved here, but it now
 * goes through the shared store instead of poking another app's keys.
 */

import { istDate, shiftISO } from './dates';
import type { Entry, SuiteData, Task } from './types';
import { uid } from './types';

export const vowTaskId = (entryId: number | string): string => `vow-${entryId}`;

/**
 * The date a new vow should land on: the day after the chapter was written —
 * but never in the past, so a vow added to an old chapter still shows up today.
 */
export function nextDay(ts: string, from = istDate()): string {
  const tomorrow = shiftISO(istDate(new Date(ts)), 1);
  return tomorrow > from ? tomorrow : from;
}

/** Does this task exist on any day from `from` onwards? */
export function findVowTask(data: SuiteData, entryId: number | string, from: string): { date: string; task: Task } | null {
  const id = vowTaskId(entryId);
  const dates = Object.keys(data.karm.days).filter((d) => d >= from).sort();
  for (const date of dates) {
    const task = data.karm.days[date]?.tasks.find((t) => t.id === id);
    if (task) return { date, task };
  }
  return null;
}

export type VowStatus = 'done' | 'pending' | null;

/** Matches the diary's own vowStatus(): done | pending | null. */
export function vowStatus(data: SuiteData, entry: Entry): VowStatus {
  if (!entry.vow) return null;
  const from = entry.vowDate ?? istDate(new Date(entry.ts));
  let pending = false;
  for (const [date, day] of Object.entries(data.karm.days)) {
    if (date < from) continue;
    for (const task of day.tasks) {
      if (task.id !== vowTaskId(entry.id)) continue;
      if (task.done) return 'done';
      pending = true;
    }
  }
  return pending ? 'pending' : null;
}

/** The label the diary shows under a pratigya. */
export const VOW_LABEL: Record<Exclude<VowStatus, null>, string> = {
  done: '✓ nibhayi',
  pending: 'todo mein baaki',
};

/**
 * Mirror a chapter's pratigya into the karm list.
 *
 * - empty vow + no task      -> nothing to do
 * - vow set, task missing    -> create it on the target day
 * - vow edited               -> rename the open task
 * - vow cleared              -> remove the task, if it was never ticked
 *
 * `today` is injectable so this stays testable without mocking a clock.
 * Returns true when anything changed, so callers can skip a pointless render.
 */
export function syncVow(data: SuiteData, entryId: number, today: string = istDate()): boolean {
  const entry = data.kahaani.entries.find((e) => e.id === entryId);
  if (!entry) return false;

  const id = vowTaskId(entry.id);
  const from = entry.vowDate ?? istDate(new Date(entry.ts));
  const existing = findVowTask(data, entry.id, from);
  let changed = false;

  if (entry.vow) {
    if (existing) {
      // A task might have been carried across multiple days. Rename every
      // unfinished copy, just as the diary's syncVowFor did.
      for (const [date, day] of Object.entries(data.karm.days)) {
        if (date < from) continue;
        for (const task of day.tasks) {
          if (task.id === id && !task.done && task.name !== entry.vow) {
            task.name = entry.vow;
            changed = true;
          }
        }
      }
    } else {
      const target = entry.vowDate ?? nextDay(entry.ts, today);
      const day = (data.karm.days[target] ??= { tasks: [] });
      day.tasks.unshift({
        id,
        name: entry.vow,
        done: false,
        fav: false,
        period: null,
        createdDate: target,
        source: 'vow',
        dueDate: target,
      });
      if (!entry.vowDate) entry.vowDate = target;
      changed = true;
    }
  } else if (existing || entry.vowDate) {
    // Withdraw unfinished copies on every date, but keep completed history.
    for (const [date, day] of Object.entries(data.karm.days)) {
      if (date < from) continue;
      const before = day.tasks.length;
      day.tasks = day.tasks.filter((task) => task.id !== id || task.done);
      if (day.tasks.length !== before) changed = true;
      if (day.tasks.length === 0 && !day.note) delete data.karm.days[date];
    }
    delete entry.vowDate;
    changed = true;
  }

  return changed;
}

/** A new task in karm, with the same shape the todo app always used. */
export function makeTask(name: string, date: string, period: Task['period'] = null, fav = false): Task {
  return { id: uid(), name, done: false, fav, period, createdDate: date };
}
