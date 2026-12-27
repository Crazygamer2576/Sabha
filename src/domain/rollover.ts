/**
 * Midnight rollover from Dharma Todo v9.
 *
 * (1) Discipline templates return fresh every day with their stable id.
 * (2) Unfinished tasks from the most recent earlier day carry forward,
 *     preserving their original createdDate and their notes.
 * A call is idempotent; it never duplicates a task on repeated opens.
 */

import type { KarmData, Task } from '../core/types';

export function rollForward(karm: KarmData, date: string): boolean {
  let changed = false;
  const day = (karm.days[date] ??= { tasks: [] });

  for (const tpl of karm.templates) {
    if (day.tasks.some((t) => t.id === tpl.id)) continue;
    day.tasks.push({ id: tpl.id, name: tpl.name, done: false, fav: true,
      period: tpl.period ?? null, createdDate: date });
    changed = true;
  }

  const prev = Object.keys(karm.days).filter((d) => d < date).sort().pop();
  if (prev) {
    for (const task of karm.days[prev]?.tasks ?? []) {
      if (task.done || day.tasks.some((t) => t.id === task.id)) continue;
      const carried: Task = { ...task, done: false, createdDate: task.createdDate || prev };
      day.tasks.push(carried);
      changed = true;
    }
  }

  if (!changed && day.tasks.length === 0 && !day.note) delete karm.days[date];
  return changed;
}

/** The original streak is *disciplines all done*, not just any task done. */
export function disciplineStreak(karm: KarmData, end: string): number {
  let count = 0;
  const cursor = new Date(end + 'T00:00:00Z');
  if (Number.isNaN(cursor.getTime())) return 0;
  for (let i = 0; i < 3650; i++) {
    const date = cursor.toISOString().slice(0, 10);
    const fav = karm.days[date]?.tasks.filter((t) => t.fav) ?? [];
    if (fav.length === 0 || !fav.every((t) => t.done)) break;
    count++;
    cursor.setUTCDate(cursor.getUTCDate() - 1);
  }
  return count;
}
