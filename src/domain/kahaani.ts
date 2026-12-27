/** Kahaani (आज की कहानी) maths — streaks, tags, tags-by-parva, averages. */

import { istDate, shiftISO } from '../core/dates';
import type { Entry, KahaaniData } from '../core/types';

export const entryDate = (e: Entry): string => e.ts.slice(0, 10);

export const entryDateIST = (e: Entry): string => istDate(new Date(e.ts));

/** Consecutive days ending at `end` that have a chapter written. */
export function writingStreak(k: KahaaniData, end: string = istDate()): number {
  const dates = new Set(k.entries.map(entryDateIST));
  let n = 0;
  let cursor = end;
  for (let i = 0; i < 3650; i++) {
    if (!dates.has(cursor)) break;
    n++;
    cursor = shiftISO(cursor, -1);
  }
  return n;
}

/** The same streak, but a day with nothing written doesn't break it until yesterday. */
export function writingStreakLenient(k: KahaaniData, end: string = istDate()): number {
  const today = writingStreak(k, end);
  if (today > 0) return today;
  return writingStreak(k, shiftISO(end, -1));
}

export function avgRating(entries: Entry[]): number {
  const rated = entries.filter((e) => e.rating > 0);
  if (rated.length === 0) return 0;
  return rated.reduce((n, e) => n + e.rating, 0) / rated.length;
}

/** Tag -> how many chapters carry it, most common first. */
export function tagCounts(entries: Entry[]): [string, number][] {
  const map = new Map<string, number>();
  for (const e of entries) {
    for (const t of e.tags) map.set(t, (map.get(t) ?? 0) + 1);
  }
  return [...map.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

/** Parva -> chapter ids in it. */
export function byParva(entries: Entry[]): Map<string, Entry[]> {
  const map = new Map<string, Entry[]>();
  for (const e of entries) {
    for (const p of e.parvas) {
      const list = map.get(p) ?? [];
      list.push(e);
      map.set(p, list);
    }
  }
  return map;
}

/** Which yoddha ruled most often. */
export function yoddhaCounts(entries: Entry[]): [string, number][] {
  const map = new Map<string, number>();
  for (const e of entries) {
    if (!e.yoddha) continue;
    map.set(e.yoddha, (map.get(e.yoddha) ?? 0) + 1);
  }
  return [...map.entries()].sort((a, b) => b[1] - a[1]);
}

export const wordCount = (e: Entry): number => e.body.trim().split(/\s+/).filter(Boolean).length;

export interface KahaaniStats {
  chapters: number;
  words: number;
  streak: number;
  avgRating: number;
  withVow: number;
}

export function kahaaniStats(k: KahaaniData, end: string = istDate()): KahaaniStats {
  return {
    chapters: k.entries.length,
    words: k.entries.reduce((n, e) => n + wordCount(e), 0),
    streak: writingStreak(k, end),
    avgRating: avgRating(k.entries),
    withVow: k.entries.filter((e) => e.vow).length,
  };
}

/** Case/whitespace-insensitive tag matching, the way the diary normalised chinh. */
export function normalizeTag(raw: string): string {
  return raw.trim().replace(/\s+/g, ' ').toLowerCase();
}

export function matchesQuery(e: Entry, q: string): boolean {
  const needle = normalizeTag(q);
  if (!needle) return true;
  return (
    normalizeTag(e.title).includes(needle) ||
    normalizeTag(e.body).includes(needle) ||
    normalizeTag(e.lesson).includes(needle) ||
    e.tags.some((t) => normalizeTag(t).includes(needle))
  );
}
