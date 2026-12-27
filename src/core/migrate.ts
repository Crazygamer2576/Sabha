/**
 * Migration from the four standalone single-file apps into the unified store.
 *
 * Everything here is pure: hand it a `StorageLike` (the browser's localStorage
 * or a plain map in tests) and it returns a `SuiteData` plus a report of what
 * it found and what it refused to touch. Nothing is written to storage here —
 * the caller decides.
 *
 * Key names are taken verbatim from the originals:
 *   dharma-todo-v9.html   -> 'dharmaTodo::'  (LS_PREFIX, line 382)
 *   Kathaa (2).html       -> 'kathaa.v2'     (KEY, line 217)
 *   Weekly Planner.html   -> 'mahabharata-yatra', 'mahabharata-chronicles' (line 245)
 *   Aaj Ki Kahaani.html   -> 'jaya-journal'  (JK, line 1426)
 */

import { shiftISO, weekRangeOf, weekStart } from './dates';
import {
  DATA_VERSION,
  DAY_IDS,
  type Battle,
  type Book,
  type Chronicle,
  type Conclusion,
  type Day,
  type DayId,
  type Entry,
  type KathaaNote,
  type KathaaSection,
  type Mood,
  type Period,
  type Question,
  type SuiteData,
  type Task,
  type Template,
  type Theory,
  type Word,
  emptyData,
  uid,
} from './types';

export interface StorageLike {
  getItem(key: string): string | null;
  key(index: number): string | null;
  readonly length: number;
}

/** An in-memory StorageLike, used by tests and by the import screen. */
export class MemoryStorage implements StorageLike {
  private map = new Map<string, string>();

  constructor(seed?: Record<string, string>) {
    if (seed) for (const [k, v] of Object.entries(seed)) this.map.set(k, v);
  }

  getItem(key: string): string | null {
    return this.map.has(key) ? this.map.get(key)! : null;
  }

  setItem(key: string, value: string): void {
    this.map.set(key, String(value));
  }

  removeItem(key: string): void {
    this.map.delete(key);
  }

  key(index: number): string | null {
    const keys = [...this.map.keys()];
    return index >= 0 && index < keys.length ? keys[index]! : null;
  }

  get length(): number {
    return this.map.size;
  }
}

export const TODO_PREFIX = 'dharmaTodo::';
export const KATHAA_KEY = 'kathaa.v2';
export const YATRA_KEY = 'mahabharata-yatra';
export const YATRA_CHRON_KEY = 'mahabharata-chronicles';
export const JOURNAL_KEY = 'jaya-journal';
export const USER_KEY = 'akk-user';
export const DRAFT_KEY = 'akk-draft';

/** The vault in Aaj Ki Kahaani prefixes sealed values with this. */
export const VAULT_PREFIX = '॥॥';

const MOODS: Mood[] = ['', '🔥', '🌧️', '🌤️', '😌', '⚡', '🌙', '💔', '🙏'];
const PERIODS: Period[] = ['morning', 'afternoon', 'evening', null];

/* ------------------------------------------------------------------ helpers */

export function keysWithPrefix(storage: StorageLike, prefix: string): string[] {
  const out: string[] = [];
  for (let i = 0; i < storage.length; i++) {
    const k = storage.key(i);
    if (k && k.startsWith(prefix)) out.push(k.slice(prefix.length));
  }
  return out;
}

function parseJson<T>(raw: string | null): T | null {
  if (raw === null) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

const str = (v: unknown): string => (typeof v === 'string' ? v : v == null ? '' : String(v));
const num = (v: unknown, fallback = 0): number =>
  typeof v === 'number' && Number.isFinite(v) ? v : fallback;

/* ------------------------------------------------------------------ kahaani */

function normRating(v: unknown): 0 | 1 | 2 | 3 | 4 | 5 {
  const n = Math.round(num(v, 0));
  if (n < 0 || n > 5) return 0;
  return n as 0 | 1 | 2 | 3 | 4 | 5;
}

function normEntry(raw: unknown, index: number): Entry | null {
  if (!raw || typeof raw !== 'object') return null;
  const e = raw as Record<string, unknown>;

  // Legacy entries sometimes carried a single `parva` before it became a list.
  const parvas = Array.isArray(e.parvas)
    ? e.parvas.map(str)
    : e.parva
      ? [str(e.parva)]
      : [];

  const id = typeof e.id === 'number' ? e.id : num(e.id, Date.now() - index);

  return {
    id,
    ts: str(e.ts) || new Date(id).toISOString(),
    title: str(e.title),
    body: str(e.body),
    lesson: str(e.lesson),
    krodh: str(e.krodh),
    vow: str(e.vow),
    ...(e.vowDate ? { vowDate: str(e.vowDate) } : {}),
    aabhaar: str(e.aabhaar),
    mood: (MOODS as string[]).includes(str(e.mood)) ? (str(e.mood) as Mood) : '',
    img: str(e.img),
    tags: Array.isArray(e.tags) ? e.tags.map(str).filter(Boolean) : [],
    rating: normRating(e.rating),
    parvas,
    yoddha: str(e.yoddha),
    fav: !!e.fav,
    ...(e.edited ? { edited: str(e.edited) } : {}),
    ...(e.locked ? { locked: true } : {}),
  };
}

/* --------------------------------------------------------------------- karm */

function normPeriod(v: unknown): Period {
  const s = str(v);
  return (PERIODS as string[]).includes(s) && s !== '' ? (s as Period) : null;
}

function normTask(raw: unknown): Task | null {
  if (!raw || typeof raw !== 'object') return null;
  const t = raw as Record<string, unknown>;
  const name = str(t.name).trim();
  if (!name) return null;
  const id = str(t.id) || uid();
  return {
    id,
    name,
    done: !!t.done,
    fav: !!t.fav,
    period: normPeriod(t.period),
    createdDate: str(t.createdDate),
    ...(id.startsWith('vow-') ? { source: 'vow' as const } : {}),
    ...(t.note ? { note: str(t.note) } : {}),
  };
}

function normDay(raw: unknown): Day | null {
  const parsed = parseJson<Record<string, unknown>>(typeof raw === 'string' ? raw : null);
  if (!parsed || !Array.isArray(parsed.tasks)) return null;
  const tasks = parsed.tasks.map(normTask).filter((t): t is Task => t !== null);
  const note = str(parsed.note);
  if (tasks.length === 0 && !note) return null;
  return { tasks, ...(note ? { note } : {}) };
}

/* -------------------------------------------------------------------- yatra */

const isDayId = (v: string): v is DayId => (DAY_IDS as string[]).includes(v);

/**
 * The planner keeps one flat map: `mon-t1`…`mon-t3` are the three battles,
 * `mon-d1`…`mon-d3` mark them won, `mon-grat` / `mon-lesson` are the
 * reflections, `council-0`…`council-4` the five closing questions.
 */
// The unmodified Planner saves a human-readable range ending in the Sunday
// year, e.g. "29 Dec – 4 Jan 2027". Only a matching Monday–Sunday range
// proves which scoring week these battles belong to. Never award plan points
// for an ambiguous, stale, or malformed range.
function plannerMonday(range: unknown): string | undefined {
  if (typeof range !== 'string') return undefined;
  const match = range.trim().match(/^(\d{1,2})\s+([A-Za-z]{3})\s*[–-]\s*(\d{1,2})\s+([A-Za-z]{3})\s+(\d{4})$/);
  if (!match) return undefined;
  const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  const endMonth = months.findIndex(m=>m.toLowerCase()===match[4]!.toLowerCase());
  if (endMonth<0) return undefined;
  const endDay=Number(match[3]),year=Number(match[5]);
  const end=new Date(Date.UTC(year,endMonth,endDay));
  if (end.getUTCFullYear()!==year||end.getUTCMonth()!==endMonth||end.getUTCDate()!==endDay)return undefined;
  const sunday=`${year}-${String(endMonth+1).padStart(2,'0')}-${String(endDay).padStart(2,'0')}`;
  const monday=shiftISO(sunday,-6);
  const normalized=(s:string)=>s.replace(/\s*[–-]\s*/g,' – ').replace(/\s+/g,' ').trim().toLowerCase();
  return weekStart(monday)===monday && normalized(weekRangeOf(monday))===normalized(range) ? monday : undefined;
}

function normYatra(store: Record<string, unknown> | null, chronicles: unknown): SuiteData['yatra'] {
  const base = emptyData().yatra;
  if (!store) return { ...base, chronicles: normChronicles(chronicles) };

  for (const id of DAY_IDS) {
    const battles: Battle[] = [];
    for (const n of [1, 2, 3]) {
      const text = str(store[`${id}-t${n}`]).trim();
      if (!text) continue;
      battles.push({ text, done: !!store[`${id}-d${n}`] });
    }
    base.days[id] = {
      battles,
      gratitude: str(store[`${id}-grat`]),
      lesson: str(store[`${id}-lesson`]),
    };
  }

  base.sankalpa = str(store['week-sankalpa']);
  base.weekRange = str(store['week-date']);
  base.weekMonday = plannerMonday(store['week-date']);
  base.council = [0, 1, 2, 3, 4].map((i) => str(store[`council-${i}`]));
  base.chronicles = normChronicles(chronicles);
  return base;
}

function normChronicles(raw: unknown): Chronicle[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((c, i) => {
      if (!c || typeof c !== 'object') return null;
      const r = c as Record<string, unknown>;
      const days = Array.isArray(r.days)
        ? r.days
            .map((d, index) => {
              if (!d || typeof d !== 'object') return null;
              const dd = d as Record<string, unknown>;
              // Old archives omit `id` and write all seven days in DAYS order.
              const id = str(dd.id) || DAY_IDS[index]!;
              if (!isDayId(id)) return null;
              return {
                id,
                dev: str(dd.dev),
                ...(dd.grat ? { grat: str(dd.grat) } : {}),
                ...(dd.lesson ? { lesson: str(dd.lesson) } : {}),
                tasks: Array.isArray(dd.tasks)
                  ? dd.tasks.map((t) => ({
                      text: str((t as Record<string, unknown>)?.text),
                      done: !!(t as Record<string, unknown>)?.done,
                    }))
                  : [],
              };
            })
            .filter((d): d is NonNullable<typeof d> => d !== null)
        : [];
      return {
        id: num(r.id, Date.now() + i),
        range: str(r.range),
        sankalpa: str(r.sankalpa),
        days,
        council: Array.isArray(r.council) ? r.council.map(str) : ['', '', '', '', ''],
        ...(r.planned !== undefined ? { planned: num(r.planned) } : {}),
        ...(r.won !== undefined ? { won: num(r.won) } : {}),
      };
    })
    .filter((c): c is Chronicle => c !== null);
}

/* ------------------------------------------------------------------- kathaa */

function normNote(raw: unknown): KathaaNote {
  const n = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    id: str(n.id) || uid(),
    date: str(n.date),
    from: num(n.from),
    to: num(n.to),
    volume: num(n.volume),
    title: str(n.title),
    body: str(n.body),
    cont: str(n.cont),
    words: str(n.words),
    questions: str(n.questions),
    theories: str(n.theories),
    concl: str(n.concl),
    created: num(n.created, Date.now()),
  };
}

function normWords(raw: unknown): Word[] {
  if (typeof raw === 'string') {
    // Pre-v5 format: one "word — meaning" per line.
    return raw
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
      .map((line) => {
        const m = line.split(/\s*[—-]\s*/);
        return { id: uid(), word: (m[0] ?? '').trim(), meaning: (m[1] ?? '').trim() };
      });
  }
  if (!Array.isArray(raw)) return [];
  return raw.map((w) => {
    const r = (w && typeof w === 'object' ? w : {}) as Record<string, unknown>;
    return { id: str(r.id) || uid(), word: str(r.word), meaning: str(r.meaning) };
  });
}

function normQuestions(raw: unknown): Question[] {
  if (typeof raw === 'string') {
    return raw
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
      .map((q) => ({ id: uid(), q, a: '', done: false }));
  }
  if (!Array.isArray(raw)) return [];
  return raw.map((q) => {
    const r = (q && typeof q === 'object' ? q : {}) as Record<string, unknown>;
    return { id: str(r.id) || uid(), q: str(r.q), a: str(r.a), done: !!r.done };
  });
}

function normTheories(raw: unknown): Theory[] {
  if (typeof raw === 'string') {
    return raw
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
      .map((t) => ({ id: uid(), t, ev: '' }));
  }
  if (!Array.isArray(raw)) return [];
  return raw.map((t) => {
    const r = (t && typeof t === 'object' ? t : {}) as Record<string, unknown>;
    return { id: str(r.id) || uid(), t: str(r.t), ev: str(r.ev) };
  });
}

function normConcl(raw: unknown): Conclusion[] {
  if (typeof raw === 'string') {
    return raw
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
      .map((text) => ({ id: uid(), text }));
  }
  if (!Array.isArray(raw)) return [];
  return raw.map((c) => {
    const r = (c && typeof c === 'object' ? c : {}) as Record<string, unknown>;
    return { id: str(r.id) || uid(), text: str(r.text) };
  });
}

function normSection(raw: unknown): KathaaSection | null {
  if (!raw || typeof raw !== 'object') return null;
  const s = raw as Record<string, unknown>;
  return {
    id: str(s.id) || uid(),
    name: str(s.name),
    ...(s.nameHi ? { nameHi: str(s.nameHi) } : {}),
    ...(s.sub ? { sub: str(s.sub) } : {}),
    notes: Array.isArray(s.notes) ? s.notes.map(normNote) : [],
    words: normWords(s.words),
    questions: normQuestions(s.questions),
    theories: normTheories(s.theories),
    concl: normConcl(s.concl),
    ...(Array.isArray(s.subs)
      ? { subs: s.subs.map(normSection).filter((x): x is KathaaSection => x !== null) }
      : {}),
  };
}

function normBook(raw: unknown): Book | null {
  if (!raw || typeof raw !== 'object') return null;
  const b = raw as Record<string, unknown>;
  return {
    id: str(b.id) || uid(),
    title: str(b.title) || 'Untitled',
    label: str(b.label) || 'Chapter',
    volumes: num(b.volumes),
    color: str(b.color),
    desc: str(b.desc),
    year: str(b.year),
    sections: Array.isArray(b.sections)
      ? b.sections.map(normSection).filter((s): s is KathaaSection => s !== null)
      : [],
  };
}

/* -------------------------------------------------------------------- report */

export interface AppReport {
  app: string;
  found: boolean;
  migrated: boolean;
  /** Human-readable counts of what came across. */
  counts: Record<string, number>;
  notes: string[];
}

export interface MigrationReport {
  apps: Record<'kahaani' | 'karm' | 'yatra' | 'kathaa', AppReport>;
  /** True when the diary is sealed behind its passcode and could not be read. */
  vaultLocked: boolean;
  issues: string[];
}

function report(app: string): AppReport {
  return { app, found: false, migrated: false, counts: {}, notes: [] };
}

function countBooks(books: Book[]): number {
  let notes = 0;
  const walk = (secs: KathaaSection[]) => {
    for (const s of secs) {
      notes += s.notes.length;
      if (s.subs) walk(s.subs);
    }
  };
  walk(books.flatMap((b) => b.sections));
  return notes;
}

/* ----------------------------------------------------------------- pipeline */

export function detectLegacy(storage: StorageLike): MigrationReport {
  const issues: string[] = [];
  const vaultLocked = (storage.getItem(JOURNAL_KEY) ?? '').startsWith(VAULT_PREFIX);

  const apps = {
    kahaani: report('आज की कहानी · Aaj Ki Kahaani'),
    karm: report('आज के कर्म · Dharma Todo'),
    yatra: report('महाभारत साप्ताहिक योजना · Weekly Planner'),
    kathaa: report('कथा · Kathaa Reading Notebook'),
  };

  const journal = storage.getItem(JOURNAL_KEY);
  if (journal !== null) {
    apps.kahaani.found = true;
    if (vaultLocked) {
      apps.kahaani.notes.push(
        'Sealed behind its passcode (गुप्त लिपि). Export a backup from the old app and import that instead.',
      );
    }
  }
  if (storage.getItem(USER_KEY) !== null) apps.kahaani.found = true;

  if (keysWithPrefix(storage, TODO_PREFIX).length > 0) apps.karm.found = true;
  if (storage.getItem(YATRA_KEY) !== null || storage.getItem(YATRA_CHRON_KEY) !== null)
    apps.yatra.found = true;
  if (storage.getItem(KATHAA_KEY) !== null) apps.kathaa.found = true;

  if (vaultLocked) {
    issues.push(
      'The diary is encrypted at rest. Its chapters stay in the old app until you export and import them.',
    );
  }

  return { apps, vaultLocked, issues };
}

/**
 * Build a SuiteData from whatever the four apps left in storage.
 *
 * `into` lets you merge onto existing data (the import screen does this);
 * anything already populated in `into` wins, so importing twice never
 * duplicates a week's worth of battles.
 */
export function migrate(storage: StorageLike, into?: SuiteData): { data: SuiteData; report: MigrationReport } {
  const data = into ? structuredClone(into) : emptyData();
  const rep = detectLegacy(storage);
  const issues = [...rep.issues];

  /* ---- kahaani ---- */
  if (rep.apps.kahaani.found) {
    const raw = storage.getItem(JOURNAL_KEY);
    if (raw !== null && !rep.vaultLocked) {
      const arr = parseJson<unknown[]>(raw);
      if (Array.isArray(arr)) {
        const entries = arr
          .map(normEntry)
          .filter((e): e is Entry => e !== null);
        if (data.kahaani.entries.length === 0) {
          data.kahaani.entries = entries;
          rep.apps.kahaani.migrated = true;
        }
        rep.apps.kahaani.counts.entries = entries.length;
      } else {
        issues.push('jaya-journal was not a readable list of chapters — skipped.');
      }
    }

    const user = parseJson<Record<string, unknown>>(storage.getItem(USER_KEY));
    if (user && !data.kahaani.profile.name) {
      data.kahaani.profile.name = str(user.name) || str(user.naam);
    }

    const draft = parseJson<Record<string, unknown>>(storage.getItem(DRAFT_KEY));
    if (draft && !data.kahaani.draft) data.kahaani.draft = draft;

    // Parvas lived in their own key in the originals.
    const parvas = parseJson<unknown>(storage.getItem('akk-parvas'));
    if (Array.isArray(parvas) && data.kahaani.parvas.length === 0) {
      data.kahaani.parvas = parvas
        .map((p) =>
          typeof p === 'string'
            ? { id: uid(), name: p }
            : { id: str((p as Record<string, unknown>).id) || uid(), name: str((p as Record<string, unknown>).name) },
        )
        .filter((p) => p.name);
    }
  }

  /* ---- karm ---- */
  if (rep.apps.karm.found) {
    const dates = keysWithPrefix(storage, TODO_PREFIX)
      .filter((k) => k.startsWith('day:'))
      .map((k) => k.slice('day:'.length))
      .sort();

    let days = 0;
    let tasks = 0;
    for (const date of dates) {
      const day = normDay(storage.getItem(TODO_PREFIX + 'day:' + date));
      if (!day) continue;
      if (!data.karm.days[date]) {
        data.karm.days[date] = day;
        days++;
        tasks += day.tasks.length;
      }
    }

    const templates = parseJson<unknown[]>(storage.getItem(TODO_PREFIX + 'templates'));
    if (Array.isArray(templates) && data.karm.templates.length === 0) {
      data.karm.templates = templates
        .map((t) => {
          if (!t || typeof t !== 'object') return null;
          const r = t as Record<string, unknown>;
          const name = str(r.name).trim();
          if (!name) return null;
          return {
            id: str(r.id) || uid(),
            name,
            period: normPeriod(r.period),
          } satisfies Template;
        })
        .filter((t): t is Template => t !== null);
    }

    const reactions = parseJson<Record<string, string>>(storage.getItem(TODO_PREFIX + 'quoteReactions'));
    if (reactions && typeof reactions === 'object' && Object.keys(data.karm.quoteReactions).length === 0) {
      data.karm.quoteReactions = reactions;
    }

    rep.apps.karm.migrated = days > 0;
    rep.apps.karm.counts = { days, tasks, templates: data.karm.templates.length };
  }

  /* ---- yatra ---- */
  if (rep.apps.yatra.found) {
    const store = parseJson<Record<string, unknown>>(storage.getItem(YATRA_KEY));
    const chron = parseJson<unknown>(storage.getItem(YATRA_CHRON_KEY));
    if (store) {
      data.settings.night = !!store['night'];
      data.settings.sound = !!store['sound-on'];
    }
    const yatra = normYatra(store, chron);
    if (!yatra.weekMonday && DAY_IDS.some(d=>yatra.days[d].battles.some(b=>b.text.trim())))
      issues.push('Planner week could not be verified from its saved date range; planning points are not counted.');

    const empty = DAY_IDS.every((d) => data.yatra.days[d]!.battles.length === 0);
    if (empty && !data.yatra.sankalpa) {
      data.yatra = yatra;
      rep.apps.yatra.migrated = true;
    }
    rep.apps.yatra.counts = {
      battles: DAY_IDS.reduce((n, id) => n + yatra.days[id].battles.length, 0),
      chronicles: yatra.chronicles.length,
    };
  }

  /* ---- kathaa ---- */
  if (rep.apps.kathaa.found) {
    const raw = parseJson<{ books?: unknown }>(storage.getItem(KATHAA_KEY));
    if (raw && Array.isArray(raw.books)) {
      const books = raw.books
        .map(normBook)
        .filter((b): b is Book => b !== null);
      if (data.kathaa.books.length === 0) {
        data.kathaa.books = books;
        rep.apps.kathaa.migrated = true;
      }
      rep.apps.kathaa.counts = { books: books.length, notes: countBooks(books) };
    } else {
      issues.push('kathaa.v2 could not be read — skipped.');
    }
  }

  data.version = DATA_VERSION;
  data.updatedAt = new Date().toISOString();

  return { data, report: { ...rep, issues } };
}
