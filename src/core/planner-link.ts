import { shiftISO } from './dates';
import type { Battle, DayId, SuiteData } from './types';
import { uid } from './types';

const offsets: Record<DayId, number> = { mon: 0, tue: 1, wed: 2, thu: 3, fri: 4, sat: 5, sun: 6 };

/** Keep one shared task behind a planner battle, not a second copy of the work. */
export function syncBattle(data: SuiteData, day: DayId, battle: Battle): void {
  if (!data.yatra.weekMonday) return;
  battle.id ??= uid();
  const taskId = 'plan-' + battle.id;
  const target = shiftISO(data.yatra.weekMonday, offsets[day]);
  const match = Object.entries(data.karm.days).flatMap(([date, d]) => d.tasks.map((t) => ({ date, task: t })))
    .find(({ task }) => task.id === taskId);
  if (!battle.text.trim()) {
    if (match && !match.task.done) data.karm.days[match.date]!.tasks = data.karm.days[match.date]!.tasks.filter((t) => t.id !== taskId);
    return;
  }
  if (match) {
    match.task.name = battle.text.trim();
    battle.done = match.task.done;
  } else {
    const dayData = (data.karm.days[target] ??= { tasks: [] });
    dayData.tasks.push({ id: taskId, name: battle.text.trim(), done: battle.done, fav: false,
      period: null, createdDate: target, dueDate: target, plannerBattleId: battle.id });
  }
}

export function toggleBattle(data: SuiteData, day: DayId, battle: Battle): void {
  battle.done = !battle.done;
  if (!battle.id) syncBattle(data, day, battle);
  const task = Object.values(data.karm.days).flatMap((d) => d.tasks).find((t) => t.id === 'plan-' + battle.id);
  if (task) {
    task.done = battle.done;
    task.completedAt = task.done ? new Date().toISOString() : undefined;
  }
}
