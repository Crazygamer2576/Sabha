/**
 * The live store: one SuiteData in memory, persisted to localStorage, with a
 * tiny subscribe loop so every module re-renders when anything changes.
 */

import { DATA_VERSION, type SuiteData, emptyData } from './types';
import { migrate } from './migrate';

export const STORE_KEY = 'sadhana::suite::v1';
export const SIGNOUT_EPOCH_KEY = 'sabha::auth::signed-out-epoch';

export type Listener = (data: SuiteData) => void;
const record=(x:unknown):x is Record<string,unknown>=>!!x&&typeof x==='object'&&!Array.isArray(x);
function safeSections(value:unknown,depth=0):boolean {
  return depth<=30&&Array.isArray(value)&&value.every(section=>
    record(section)&&Array.isArray(section.notes)&&section.notes.every(note=>
      record(note)&&typeof note.date==='string'&&typeof note.body==='string')&&
    (section.subs===undefined||safeSections(section.subs,depth+1)));
}
/** Only accept a shell shape that the dashboard can safely read. */
function validSuiteShell(x:unknown):x is SuiteData {
  if(!record(x)||!record(x.kahaani)||!Array.isArray(x.kahaani.entries)||
    !Array.isArray(x.kahaani.parvas)||!record(x.kahaani.profile)||
    !record(x.karm)||!record(x.karm.days)||!Array.isArray(x.karm.templates)||
    !record(x.yatra)||!record(x.yatra.days)||!Array.isArray(x.yatra.chronicles)||
    !record(x.kathaa)||!Array.isArray(x.kathaa.books)||
    !record(x.settings)||typeof x.settings.night!=='boolean')return false;
  const sabha=x.sabha??{days:{}};
  if(!record(sabha)||!record(sabha.days))return false;
  if(x.kahaani.entries.some(entry=>!record(entry)||typeof entry.ts!=='string'))return false;
  if(Object.values(x.karm.days).some(day=>!record(day)||!Array.isArray(day.tasks)||
    day.tasks.some(task=>!record(task)||typeof task.id!=='string'||
      typeof task.name!=='string'||typeof task.done!=='boolean')))return false;
  if(Object.values(x.yatra.days).some(day=>!record(day)||!Array.isArray(day.battles)||
    day.battles.some(battle=>!record(battle)||typeof battle.text!=='string')))return false;
  if(x.kathaa.books.some(book=>!record(book)||!safeSections(book.sections)))return false;
  const days=sabha.days;
  return Object.values(days).every(day=>record(day)&&
    (!('pages' in day)||(typeof day.pages==='number'&&Number.isInteger(day.pages)&&day.pages>=0&&day.pages<=500))&&
    (day.punchAt===undefined||typeof day.punchAt==='string')&&
    (day.windDownAt===undefined||typeof day.windDownAt==='string')&&
    (day.punchMethod===undefined||day.punchMethod==='qr'||day.punchMethod==='biometric')&&
    (day.nightMethod===undefined||day.nightMethod==='qr'||day.nightMethod==='biometric'));
}

export class Store {
  private data: SuiteData;
  private listeners = new Set<Listener>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private frozen = false;
  private signoutEpoch: string | null;
  private savedRaw: string | null;

  constructor(
    private storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>,
    initial?: SuiteData,
  ) {
    this.data = initial ?? emptyData();
    this.signoutEpoch = storage.getItem(SIGNOUT_EPOCH_KEY);
    this.savedRaw = storage.getItem(STORE_KEY);
  }

  /** Stop stale tabs from re-persisting plaintext after another tab signs out. */
  freeze(): void {
    this.frozen = true;
    if(this.timer){clearTimeout(this.timer);this.timer=null;}
  }
  private writable():boolean {
    if(this.frozen)return false;
    try {
      if(this.storage.getItem(SIGNOUT_EPOCH_KEY)===this.signoutEpoch)return true;
    } catch { /* inaccessible storage must never trigger a stale write */ }
    this.freeze();return false;
  }

  /** Read from storage, migrating anything the four old apps left behind. */
  static load(storage: Storage): { store: Store; migrated: boolean } {
    const raw = storage.getItem(STORE_KEY);
    if (raw !== null) {
      let parsed:unknown;
      try {parsed=JSON.parse(raw);}catch { /* keep the exact original bytes */ }
      if(validSuiteShell(parsed)){
        parsed.sabha ??= { days: {} };
        parsed.version = DATA_VERSION;
        return { store: new Store(storage, parsed), migrated: false };
      }
      // Never overwrite an existing but damaged suite with a new empty suite.
      // It may be the only remaining copy of a diary, task or page report.
      throw new Error('Saved Sabha suite data is unreadable. Its original bytes were kept; do not clear browser data. Download a backup before recovery.');
    }
    const { data } = migrate(storage);
    const store = new Store(storage, data);
    store.flush();
    return { store, migrated: true };
  }

  get current(): SuiteData {
    return this.data;
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** Mutate the data, then schedule a write. */
  update(fn: (d: SuiteData) => void): boolean {
    if(!this.writable())return false;
    fn(this.data);
    this.data.updatedAt = new Date().toISOString();
    this.persist();
    for (const l of this.listeners) l(this.data);
    return true;
  }

  /** Replace wholesale — used by import. */
  replace(next: SuiteData): void {
    if(!this.writable())return;
    this.data = next;
    this.data.updatedAt = new Date().toISOString();
    this.flush();
    for (const l of this.listeners) l(this.data);
  }

  /** Write now instead of waiting for the debounce. */
  flush(): boolean {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if(!this.writable())return false;
    try {
      if(this.storage.getItem(STORE_KEY)!==this.savedRaw){
        // Another tab, migration or recovery changed the suite. Never replace
        // it with this tab's old in-memory copy on a timer or pagehide.
        this.failed=true;this.freeze();
        for(const listener of this.listeners)listener(this.data);
        return false;
      }
      const next=JSON.stringify(this.data);
      this.storage.setItem(STORE_KEY,next);
      this.savedRaw=next;
      this.failed=false;
      return true;
    } catch {
      // Quota exceeded — the caller surfaces this through saveFailed.
      this.failed = true;
      for (const l of this.listeners) l(this.data);
      return false;
    }
  }

  private failed = false;

  get saveFailed(): boolean {
    return this.failed;
  }

  private persist(): void {
    this.failed = false;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), 120);
  }

  /** How many bytes the serialised suite occupies. */
  size(): number {
    try {
      return new Blob([JSON.stringify(this.data)]).size;
    } catch {
      return JSON.stringify(this.data).length;
    }
  }
}

export const versionOf = (d: SuiteData): number => d.version || DATA_VERSION;
