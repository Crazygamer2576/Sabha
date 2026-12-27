/**
 * One backup format for all four apps — plus readers for the formats the
 * standalone apps used, so an old export still imports.
 */

import { DATA_VERSION, type SuiteData, emptyData } from './types';
import { migrate, MemoryStorage, YATRA_CHRON_KEY, YATRA_KEY, JOURNAL_KEY, KATHAA_KEY, TODO_PREFIX } from './migrate';

export const BACKUP_KIND = 'sadhana-suite-backup';
export const BACKUP_VERSION = 1;

export interface SuiteBackup {
  kind: typeof BACKUP_KIND;
  version: number;
  appVersion: number;
  exportedAt: string;
  data: SuiteData;
}

export type ImportedFormat =
  | 'suite'
  | 'kahaani-book'
  | 'kahaani-sealed'
  | 'planner'
  | 'kathaa'
  | 'dharma-todo'
  | 'unknown';

export interface ImportResult {
  data: SuiteData;
  format: ImportedFormat;
  notes: string[];
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const isSuiteData = (v: unknown): v is SuiteData =>
  isObj(v) && isObj(v.kahaani) && Array.isArray(v.kahaani.entries) &&
  isObj(v.kahaani.profile) && typeof v.kahaani.profile.name === 'string' &&
  isObj(v.karm) && isObj(v.karm.days) && Array.isArray(v.karm.templates) &&
  isObj(v.yatra) && isObj(v.yatra.days) && Array.isArray(v.yatra.chronicles) &&
  isObj(v.kathaa) && Array.isArray(v.kathaa.books) && isObj(v.settings);

/** Which of the known shapes this parsed JSON is. */
export function sniff(parsed: unknown): ImportedFormat {
  if (isObj(parsed) && parsed.app === 'aaj-ki-kahaani-enc' && isObj(parsed.vault) && typeof parsed.blob === 'string') return 'kahaani-sealed';
  if (isObj(parsed) && parsed.kind === BACKUP_KIND && isObj(parsed.data) && isSuiteData(parsed.data)) return 'suite';
  if (isSuiteData(parsed)) return 'suite';
  if (isObj(parsed) && ('week' in parsed || 'chronicles' in parsed)) return 'planner';
  if (isObj(parsed) && Array.isArray(parsed.books)) return 'kathaa';
  if (isObj(parsed) && parsed.app === 'aaj-ki-kahaani' && Array.isArray(parsed.entries)) return 'kahaani-book';
  if (isObj(parsed) && isObj(parsed.days) && Array.isArray(parsed.templates) && typeof parsed.exportedAt === 'string') return 'dharma-todo';
  if (Array.isArray(parsed) && parsed.every((e) => isObj(e) && e.id && e.ts)) return 'kahaani-book';
  return 'unknown';
}

/**
 * Merge an imported file onto the current suite.
 *
 * The legacy paths hand the file to the same `migrate()` that reads the old
 * apps out of localStorage, so there is exactly one implementation of "what
 * does an old record mean".
 */
export function applyImport(parsed: unknown, base: SuiteData): ImportResult {
  const format = sniff(parsed);
  const notes: string[] = [];

  switch (format) {
    case 'suite': {
      const incoming = isObj(parsed) && isSuiteData(parsed.data) ? parsed.data : parsed as SuiteData;
      // A suite backup is authoritative: replace, but keep whichever side has
      // a profile name if one is missing.
      const merged: SuiteData = structuredClone(incoming);
      merged.version = DATA_VERSION;
      merged.sabha ??= { days: {} };
      if (!merged.kahaani.profile.name) merged.kahaani.profile.name = base.kahaani.profile.name;
      notes.push('Read a साधना suite backup — it replaced the current contents.');
      return { data: merged, format, notes };
    }

    case 'planner': {
      const p = parsed as Record<string, unknown>;
      const storage = new MemoryStorage({
        [YATRA_KEY]: JSON.stringify(p.week ?? {}),
        [YATRA_CHRON_KEY]: JSON.stringify(p.chronicles ?? []),
      });
      const { data, report } = migrate(storage, base);
      if (report.apps.yatra.migrated) notes.push('Imported a Weekly Planner backup.');
      else notes.push('The planner backup was read, but this week already has battles — nothing was overwritten.');
      return { data, format, notes };
    }

    case 'kathaa': {
      const storage = new MemoryStorage({ [KATHAA_KEY]: JSON.stringify(parsed) });
      const { data, report } = migrate(storage, base);
      if (report.apps.kathaa.migrated) notes.push('Imported a Kathaa notebook.');
      else notes.push('The Kathaa file was read, but the library already has books — nothing was overwritten.');
      return { data, format, notes };
    }

    case 'kahaani-book': {
      const p = Array.isArray(parsed) ? { entries: parsed } : parsed as Record<string, unknown>;
      const storage = new MemoryStorage({ [JOURNAL_KEY]: JSON.stringify(p.entries) });
      const user = isObj(p.user) ? p.user : null;
      if (user) storage.setItem('akk-user', JSON.stringify(user));
      if (Array.isArray(p.parvas)) storage.setItem('akk-parvas', JSON.stringify(p.parvas));
      const { data: imported } = migrate(storage);
      const data = structuredClone(base);
      const have = new Set(data.kahaani.entries.map((e) => e.id));
      const fresh = imported.kahaani.entries.filter((e) => !have.has(e.id));
      data.kahaani.entries = [...data.kahaani.entries, ...fresh]
        .sort((a, b) => new Date(b.ts).getTime() - new Date(a.ts).getTime());
      if (!data.kahaani.profile.name) data.kahaani.profile.name = imported.kahaani.profile.name;
      const parvaNames = new Set(data.kahaani.parvas.map((p) => p.name));
      for (const p of imported.kahaani.parvas) if (!parvaNames.has(p.name)) {
        data.kahaani.parvas.push(p);
        parvaNames.add(p.name);
      }
      notes.push(`${fresh.length} new chapters imported from Aaj Ki Kahaani.`);
      return { data, format, notes };
    }

    case 'kahaani-sealed': {
      notes.push('This book is passcode-sealed. Enter its passcode or recovery key to decrypt it locally.');
      return { data: structuredClone(base), format, notes };
    }

    case 'dharma-todo': {
      // The original exports {exportedAt,templates,days:{date:{tasks:[]}}}.
      const p = parsed as { days: Record<string, unknown>; templates: unknown[] };
      const storage = new MemoryStorage();
      for (const [date, day] of Object.entries(p.days)) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !isObj(day) || !Array.isArray(day.tasks)) continue;
        storage.setItem(TODO_PREFIX + 'day:' + date, JSON.stringify(day));
      }
      storage.setItem(TODO_PREFIX + 'templates', JSON.stringify(p.templates));
      const { data, report } = migrate(storage, base);
      notes.push(`Imported ${report.apps.karm.counts.days ?? 0} days and ${report.apps.karm.counts.tasks ?? 0} tasks from आज के कर्म.`);
      return { data, format, notes };
    }

    default: {
      notes.push('That file is not a recognised backup — nothing was changed.');
      return { data: structuredClone(base), format: 'unknown', notes };
    }
  }
}

export function makeBackup(data: SuiteData, now: Date = new Date()): SuiteBackup {
  return {
    kind: BACKUP_KIND,
    version: BACKUP_VERSION,
    appVersion: DATA_VERSION,
    exportedAt: now.toISOString(),
    data,
  };
}

export const backupFilename = (now: Date = new Date()): string =>
  `sadhana-backup-${now.toISOString().slice(0, 10)}.json`;

/* ---- writers for the old formats, so the standalone files still open them ---- */

export function legacyPlannerBackup(data: SuiteData): string {
  const week: Record<string, unknown> = {
    'week-date': data.yatra.weekRange,
    'week-sankalpa': data.yatra.sankalpa,
  };
  for (const [id, d] of Object.entries(data.yatra.days)) {
    d.battles.forEach((b, i) => {
      week[`${id}-t${i + 1}`] = b.text;
      if (b.done) week[`${id}-d${i + 1}`] = true;
    });
    if (d.gratitude) week[`${id}-grat`] = d.gratitude;
    if (d.lesson) week[`${id}-lesson`] = d.lesson;
  }
  data.yatra.council.forEach((c, i) => {
    if (c) week[`council-${i}`] = c;
  });
  return JSON.stringify({ week, chronicles: data.yatra.chronicles }, null, 2);
}

export const legacyKathaaBackup = (data: SuiteData): string =>
  JSON.stringify({ app: 'kathaa', exported: new Date().toISOString(), version: 5, books: data.kathaa.books }, null, 2);

export const legacyJournalBackup = (data: SuiteData): string =>
  JSON.stringify({app:'aaj-ki-kahaani',exported:new Date().toISOString(),
    user:{name:data.kahaani.profile.name},parvas:data.kahaani.parvas.map((p)=>p.name),
    entries:data.kahaani.entries}, null, 2);

export const legacyTodoBackup = (data: SuiteData): string =>
  JSON.stringify({exportedAt:new Date().toISOString(),templates:data.karm.templates,days:data.karm.days}, null, 2);

/* ------------------------------------------------------------------ browser */

export function download(filename: string, text: string): void {
  const blob = new Blob([text], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function readFileAsText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(new Error('Could not read that file.'));
    r.readAsText(file);
  });
}

/** A blank suite, handy for the "start over" action. */
export const blankSuite = (): SuiteData => emptyData();
