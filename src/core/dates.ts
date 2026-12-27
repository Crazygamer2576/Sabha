/**
 * Date helpers.
 *
 * The originals all keyed their data on Indian Standard Time — a chapter
 * written at 11pm IST must land on the same day as the todo it vows for.
 * These use a fixed +05:30 offset rather than the browser's own zone so the
 * diary and the karm list can never disagree about what "today" is.
 */

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

const pad = (n: number) => String(n).padStart(2, '0');

/** `YYYY-MM-DD` in IST. */
export function istDate(d: Date = new Date()): string {
  const t = new Date(d.getTime() + IST_OFFSET_MS);
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
}

export const today = (): string => istDate(new Date());

/** Live home clock in IST, with an explicit 12-hour AM/PM indicator. */
export function istTime12(d:Date=new Date()):string {
  return d.toLocaleTimeString('en-US', {
    timeZone:'Asia/Kolkata', hour:'2-digit', minute:'2-digit', second:'2-digit', hour12:true,
  });
}

export function shiftISO(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number);
  if (!y || !m || !d) return date;
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + days);
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
}

export function daysBetween(a: string, b: string): number {
  const ta = Date.parse(a + 'T00:00:00Z');
  const tb = Date.parse(b + 'T00:00:00Z');
  if (Number.isNaN(ta) || Number.isNaN(tb)) return 0;
  return Math.round((tb - ta) / 86_400_000);
}

const WEEKDAY_HI = ['रविवार', 'सोमवार', 'मंगलवार', 'बुधवार', 'गुरुवार', 'शुक्रवार', 'शनिवार'];
const WEEKDAY_EN = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTH_EN = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

/** Which weekday a `YYYY-MM-DD` is, 0 = Sunday. */
export function weekdayIndex(date: string): number {
  const t = Date.parse(date + 'T00:00:00Z');
  if (Number.isNaN(t)) return 0;
  return new Date(t).getUTCDay();
}

export const weekdayHi = (date: string): string => WEEKDAY_HI[weekdayIndex(date)] ?? '';
export const weekdayEn = (date: string): string => WEEKDAY_EN[weekdayIndex(date)] ?? '';

/** "सोमवार · Monday, 20 October 2025" */
export function longDate(date: string): string {
  const t = Date.parse(date + 'T00:00:00Z');
  if (Number.isNaN(t)) return date;
  const d = new Date(t);
  return `${weekdayHi(date)} · ${weekdayEn(date)}, ${d.getUTCDate()} ${MONTH_EN[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

export function shortDate(date: string): string {
  const t = Date.parse(date + 'T00:00:00Z');
  if (Number.isNaN(t)) return date;
  const d = new Date(t);
  return `${d.getUTCDate()} ${MONTH_EN[d.getUTCMonth()]?.slice(0, 3)}`;
}

/** The Monday this date falls in, as `YYYY-MM-DD`. */
export function weekStart(date: string): string {
  const wd = weekdayIndex(date);
  return shiftISO(date, wd === 0 ? -6 : 1 - wd);
}

/** "20 Oct – 26 Oct 2025" — the format the planner's chronicles use. */
export function weekRangeOf(monday: string): string {
  const sunday = shiftISO(monday, 6);
  const a = new Date(Date.parse(monday + 'T00:00:00Z'));
  const b = new Date(Date.parse(sunday + 'T00:00:00Z'));
  if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime())) return '';
  return `${a.getUTCDate()} ${MONTH_EN[a.getUTCMonth()]?.slice(0, 3)} – ${b.getUTCDate()} ${MONTH_EN[b.getUTCMonth()]?.slice(0, 3)} ${b.getUTCFullYear()}`;
}
