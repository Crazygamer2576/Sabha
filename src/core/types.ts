/**
 * साधना · Dharma Suite — data model
 *
 * One typed shape that supersedes the four separate single-file apps.
 * Every field here maps onto a field that already exists in one of the
 * originals, so nothing has to be re-typed by hand during migration.
 *
 * Provenance of each section:
 *   kahaani  <-  "आज की कहानी — Aaj Ki Kahaani"   localStorage['jaya-journal']
 *   karm     <-  "आज के कर्म / dharma-todo-v9"    localStorage['dharmaTodo::*']
 *   yatra    <-  "महाभारत साप्ताहिक योजना"          localStorage['mahabharata-yatra' | '-chronicles']
 *   kathaa   <-  "कथा — Reading Notebook"         localStorage['kathaa.v2']
 */

export const DATA_VERSION = 2;

/* ------------------------------------------------------------------ kahaani */

export type Mood = '' | '🔥' | '🌧️' | '🌤️' | '😌' | '⚡' | '🌙' | '💔' | '🙏';

/** A written chapter of the diary. `id` is a millisecond timestamp in the originals. */
export interface Entry {
  id: number;
  ts: string;
  title: string;
  body: string;
  /** Aaj Ki Seekh */
  lesson: string;
  /** Bevajah Krodh */
  krodh: string;
  /** Kal Ki Pratigya — also mirrored into karm as a task, see links.ts */
  vow: string;
  /** The karm date this vow was written to, once it has one. */
  vowDate?: string;
  /** Aaj Ka Aabhaar */
  aabhaar: string;
  mood: Mood;
  /** Data-URL image, if one was attached. */
  img: string;
  tags: string[];
  rating: 0 | 1 | 2 | 3 | 4 | 5;
  parvas: string[];
  yoddha: string;
  fav: boolean;
  edited?: string;
  locked?: boolean;
}

export interface Parva {
  id: string;
  name: string;
}

export interface KahaaniData {
  entries: Entry[];
  parvas: Parva[];
  profile: {
    name: string;
  };
  draft: Record<string, unknown> | null;
}

/* --------------------------------------------------------------------- karm */

export type Period = 'morning' | 'afternoon' | 'evening' | null;

export interface Task {
  id: string;
  name: string;
  done: boolean;
  /** A "Discipline" — re-added automatically every day. */
  fav: boolean;
  period: Period;
  createdDate: string;
  /** Set when this task came from a diary vow. Format: `vow-<entryId>`. */
  source?: 'vow';
  /** Per-task note from Dharma Todo. */
  note?: string;
  /** Calendar date of the binding deadline in IST. */
  dueDate?: string;
  /** Saved at completion, for historical on-time scoring. */
  completedAt?: string;
  /** A shared planner battle has this ID; never scored twice. */
  plannerBattleId?: string;
}

export interface Day {
  tasks: Task[];
  note?: string;
}

export interface Template {
  id: string;
  name: string;
  period: Period;
}

export interface KarmData {
  /** Keyed by `YYYY-MM-DD` (IST). */
  days: Record<string, Day>;
  templates: Template[];
  /** verse ref -> chosen reaction */
  quoteReactions: Record<string, string>;
}

/* -------------------------------------------------------------------- yatra */

export type DayId = 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun';

export const DAY_IDS: DayId[] = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];

export interface Battle {
  id?: string;
  text: string;
  done: boolean;
}

export interface YatraDay {
  battles: Battle[];
  gratitude: string;
  lesson: string;
}

export interface Chronicle {
  id: number;
  range: string;
  sankalpa: string;
  days: { id: DayId; dev: string; tasks: { text: string; done: boolean }[]; grat?: string; lesson?: string }[];
  council: string[];
  planned?: number;
  won?: number;
}

export interface YatraData {
  weekMonday?: string;
  weekRange: string;
  sankalpa: string;
  days: Record<DayId, YatraDay>;
  /** Exactly 5, one per COUNCIL question. */
  council: string[];
  chronicles: Chronicle[];
}

/* ------------------------------------------------------------------- kathaa */

export interface KathaaNote {
  id: string;
  date: string;
  from: number;
  to: number;
  volume: number;
  title: string;
  body: string;
  cont: string;
  words: string;
  questions: string;
  theories: string;
  concl: string;
  created: number;
}

export interface Word {
  id: string;
  word: string;
  meaning: string;
}

export interface Question {
  id: string;
  q: string;
  a: string;
  done: boolean;
}

export interface Theory {
  id: string;
  t: string;
  ev: string;
}

export interface Conclusion {
  id: string;
  text: string;
}

export interface KathaaSection {
  id: string;
  name: string;
  nameHi?: string;
  sub?: string;
  notes: KathaaNote[];
  words: Word[];
  questions: Question[];
  theories: Theory[];
  concl: Conclusion[];
  subs?: KathaaSection[];
}

export interface Book {
  id: string;
  title: string;
  label: string;
  volumes: number;
  color: string;
  desc: string;
  year: string;
  sections: KathaaSection[];
}

export interface KathaaData {
  books: Book[];
}

/* -------------------------------------------------------------------- shell */

export interface Settings {
  night: boolean;
  sound: boolean;
  /** Which module the shell opens on. */
  lastModule: ModuleId | 'home';
}

export type ModuleId = 'kahaani' | 'karm' | 'yatra' | 'kathaa';

export interface SabhaDay {
  /** ISO timestamps, recorded when the user intentionally checks in. */
  punchAt?: string;
  windDownAt?: string;
  /** Display-only source; score previews must obtain this from a server receipt. */
  punchMethod?: 'qr' | 'biometric';
  nightMethod?: 'qr' | 'biometric';
  /** Manual pages logged for this calendar day; 50 earns full reading credit. */
  pages?: number;
}

export interface SabhaData {
  /** First date the user explicitly activated tracking; old imports do not count as activation. */
  startedOn?: string;
  days: Record<string, SabhaDay>;
  /** Device's last acknowledged encrypted page snapshot; kept inside the sealed suite store. */
  pagesSync?: {version:number; days:Record<string,number>};
}

export interface SuiteData {
  sabha: SabhaData;
  version: number;
  createdAt: string;
  updatedAt: string;
  kahaani: KahaaniData;
  karm: KarmData;
  yatra: YatraData;
  kathaa: KathaaData;
  settings: Settings;
}

/* ---------------------------------------------------------------- factories */

export const uid = (): string =>
  Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

export const emptyDay = (): YatraDay => ({ battles: [], gratitude: '', lesson: '' });

export const emptyYatraDays = (): Record<DayId, YatraDay> =>
  DAY_IDS.reduce(
    (acc, id) => {
      acc[id] = emptyDay();
      return acc;
    },
    {} as Record<DayId, YatraDay>,
  );

export function emptyData(now: Date = new Date()): SuiteData {
  return {
    version: DATA_VERSION,
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
    sabha: { days: {} },
    kahaani: { entries: [], parvas: [], profile: { name: '' }, draft: null },
    karm: { days: {}, templates: [], quoteReactions: {} },
    yatra: { weekRange: '', sankalpa: '', days: emptyYatraDays(), council: ['', '', '', '', ''], chronicles: [] },
    kathaa: { books: [] },
    settings: { night: false, sound: false, lastModule: 'kahaani' },
  };
}
