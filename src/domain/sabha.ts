import { istDate, shiftISO, weekStart } from '../core/dates';
import type { KathaaSection, SuiteData, Task } from '../core/types';

export const SCORE_CUTOFF = 85;
export const SCORE_WEIGHTS = { tasks: 40, punch: 20, night: 15, journal: 10, book: 10, plan: 5 } as const;
// Informational window only: all Sunday, 00:00 IST until Monday 00:00 IST.
// END is exclusive. This preview is NOT an OS lock.
export const SUNDAY_PREVIEW_START_MINUTE = 0;
export const SUNDAY_PREVIEW_END_MINUTE = 24 * 60;

/** Could show a below-85 warning; must NEVER be wired to Windows policy. */
export function sundayBelowCutoffPreviewWindow(score:Score, now:Date):boolean {
  const day=istDate(now);
  if(!score.belowCutoffSunday || !score.complete || !score.eligible || shiftISO(score.week,6)!==day)return false;
  const minutes=minutesAtIST(now.toISOString());
  return minutes!==null && minutes>=SUNDAY_PREVIEW_START_MINUTE && minutes<SUNDAY_PREVIEW_END_MINUTE;
}

function minutesAtIST(iso?: string): number | null {
  if (!iso || Number.isNaN(Date.parse(iso))) return null;
  const d = new Date(Date.parse(iso) + 330 * 60_000);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
}

function onDay(iso: string | undefined, date: string): boolean {
  return Boolean(iso && !Number.isNaN(Date.parse(iso)) && istDate(new Date(iso)) === date);
}

function readNotes(section: KathaaSection): { date: string; body: string }[] {
  return [
    ...section.notes.map((n) => ({ date: n.date, body: n.body })),
    ...(section.subs ?? []).flatMap(readNotes),
  ];
}

/** Every source of a task uses the same task ID and contributes at most once on its due date. */
function dueTasks(data: SuiteData, date: string): Task[] {
  const found = new Map<string, Task>();
  for (const [storedDate, day] of Object.entries(data.karm.days)) {
    for (const task of day.tasks) {
      const due = task.dueDate ?? task.createdDate ?? storedDate;
      if (due === date && !found.has(task.id)) found.set(task.id, task);
    }
  }
  return [...found.values()];
}

export interface Score {
  week: string;
  through: string;
  complete: boolean;
  eligible: boolean;
  total: number;
  sections: { tasks: number; punch: number; night: number; journal: number; book: number; plan: number };
  days: number;
  missedTasks: number;
  /** Informational below-cutoff flag; NEVER an OS restriction decision. */
  belowCutoffSunday: boolean;
}

/**
 * Mon–Sat score. A live score uses only elapsed days; the final Sunday decision
 * uses all six. Sunday always displays the previous week's completed score.
 */
export function scoreWeek(data: SuiteData, at: string = istDate()): Score {
  const week = weekStart(at);
  const last = shiftISO(week, 5);
  const through = at > last ? last : at;
  const days = Math.max(1, Math.min(6, Math.round((Date.parse(through + 'T00:00:00Z') - Date.parse(week + 'T00:00:00Z')) / 86400000) + 1));
  const sums = { tasks: 0, punch: 0, night: 0, journal: 0, book: 0, plan: 0 };
  let missedTasks = 0;
  const entries = data.kahaani.entries;
  const notes = data.kathaa.books.flatMap((b) => b.sections.flatMap(readNotes));
  for (let i = 0; i < days; i++) {
    const date = shiftISO(week, i);
    const record = data.sabha?.days[date];
    const punch = onDay(record?.punchAt, date) ? minutesAtIST(record?.punchAt) : null;
    const wind = onDay(record?.windDownAt, date) ? minutesAtIST(record?.windDownAt) : null;
    // Biometrics follow the QR time curve, at 75% of each morning tier.
    // No receipt after the cutoff earns points, regardless of method.
    const morningQR = punch === null ? 0 : punch <= 335 ? 20 : punch <= 360 ? 10 : 0;
    sums.punch += record?.punchMethod === 'biometric' ? morningQR * 0.75 : morningQR;
    sums.night += wind === null ? 0 : wind <= 1260 ? 15 : wind <= 1275 ? 7.5 : 0;
    const tasks = dueTasks(data, date);
    const completed = tasks.filter((t) => t.done && (!t.completedAt || istDate(new Date(t.completedAt)) <= date));
    missedTasks += tasks.length - completed.length;
    sums.tasks += tasks.length ? 40 * completed.length / tasks.length : 0;
    sums.journal += entries.some((e) => onDay(e.ts, date)) ? 10 : 0;
    const pages = Math.max(0, Math.min(50, Number(record?.pages) || 0));
    sums.book += 7 * pages / 50 + (notes.some((n) => n.date === date && n.body.trim()) ? 3 : 0);
  }
  for (const key of ['tasks', 'punch', 'night', 'journal', 'book'] as const) sums[key] = Math.round(sums[key] / days * 10) / 10;
  // Planning on Sunday for the NEXT week counts towards that week's score.
  const hasBattles = data.yatra.weekMonday === week && Object.values(data.yatra.days).some((d) => d.battles.some((b) => b.text.trim()));
  sums.plan = hasBattles ? 5 : 0;
  const total = Math.min(100, Math.round(Object.values(sums).reduce((a, b) => a + b, 0)));
  const complete = at > last;
  const eligible = Boolean(data.sabha?.startedOn && data.sabha.startedOn <= week);
  return { week, through, days, complete, eligible, total, sections: sums, missedTasks, belowCutoffSunday: complete && eligible && total < SCORE_CUTOFF };
}
