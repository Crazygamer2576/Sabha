import { describe, expect, it } from 'vitest';

import { applyImport, legacyJournalBackup, legacyKathaaBackup, legacyPlannerBackup, makeBackup, sniff } from '../src/core/backup';
import { daysBetween, istDate, shiftISO, weekRangeOf, weekStart } from '../src/core/dates';
import { syncVow, vowStatus, vowTaskId } from '../src/core/links';
import { migrate } from '../src/core/migrate';
import { completionRate, dayTally, karmStreak, previousRecordedDay } from '../src/domain/karm';
import { kahaaniStats, normalizeTag, tagCounts, writingStreak } from '../src/domain/kahaani';
import { archiveWeek, dayComplete, lifetimeBattles, yatraStats } from '../src/domain/yatra';
import { DAY_IDS, emptyData, type Entry, type SuiteData } from '../src/core/types';

/* ------------------------------------------------------------------ helpers */

function entry(over: Partial<Entry> = {}): Entry {
  return {
    id: 1729800000000,
    // 19:30 IST on 24 Oct 2025 — an evening's chapter, on the 24th in IST.
    ts: '2025-10-24T14:00:00.000Z',
    title: 'Chakravyuh Day',
    body: 'Aaj bahut kuch hua',
    lesson: '',
    krodh: '',
    vow: '',
    aabhaar: '',
    mood: '',
    img: '',
    tags: [],
    rating: 0,
    parvas: [],
    yoddha: '',
    fav: false,
    ...over,
  };
}

function withDays(...dates: string[]): SuiteData {
  const d = emptyData();
  for (const date of dates) d.karm.days[date] = { tasks: [{ id: 'x', name: 'x', done: true, fav: false, period: null, createdDate: date }] };
  return d;
}

const DEV_NAMES = Object.fromEntries(DAY_IDS.map((id) => [id, id.toUpperCase()])) as Record<(typeof DAY_IDS)[number], string>;

/** A week with 3 battles planned, 2 of them won. */
function planned(): SuiteData {
  const d = emptyData();
  d.yatra.days.mon.battles = [
    { text: 'Report', done: true },
    { text: 'Gym', done: false },
  ];
  d.yatra.days.wed.battles = [{ text: 'Deploy', done: true }];
  d.yatra.sankalpa = 'Roz padhna';
  d.yatra.weekRange = '20 Oct – 26 Oct 2025';
  return d;
}

/* -------------------------------------------------------------------- dates */

describe('dates', () => {
  it('shifts across month and year boundaries', () => {
    expect(shiftISO('2025-10-31', 1)).toBe('2025-11-01');
    expect(shiftISO('2025-12-31', 1)).toBe('2026-01-01');
    expect(shiftISO('2025-03-01', -1)).toBe('2025-02-28');
    expect(shiftISO('2024-03-01', -1)).toBe('2024-02-29'); // leap year
  });

  it('counts days between two dates in either direction', () => {
    expect(daysBetween('2025-10-20', '2025-10-26')).toBe(6);
    expect(daysBetween('2025-10-26', '2025-10-20')).toBe(-6);
  });

  it('finds the Monday a date belongs to, treating Sunday as the last day', () => {
    expect(weekStart('2025-10-25')).toBe('2025-10-20'); // a Saturday
    expect(weekStart('2025-10-26')).toBe('2025-10-20'); // the Sunday after
    expect(weekStart('2025-10-20')).toBe('2025-10-20'); // already Monday
    expect(weekRangeOf('2025-10-20')).toBe('20 Oct – 26 Oct 2025');
  });

  it('reads IST, not the sandbox clock', () => {
    // 23:00 UTC on 24 Oct is already 04:30 IST on 25 Oct.
    expect(istDate(new Date('2025-10-24T23:00:00Z'))).toBe('2025-10-25');
    expect(istDate(new Date('2025-10-24T12:00:00Z'))).toBe('2025-10-24');
  });
});

/* ---------------------------------------------------------------- the link */

describe('the diary -> karm link', () => {
  // A fixed clock: the chapter is written on the evening of 24 Oct 2025 IST,
  // so its pratigya belongs to the 25th.
  const TODAY = '2025-10-24';
  const TARGET = '2025-10-25';

  it('writes a pratigya into the karm list for the next day', () => {
    const d = emptyData();
    d.kahaani.entries = [entry({ vow: 'Subah 6 baje uthna' })];
    expect(syncVow(d, 1729800000000, TODAY)).toBe(true);

    const tasks = d.karm.days[TARGET]!.tasks;
    expect(tasks).toHaveLength(1);
    expect(tasks[0]!.id).toBe(vowTaskId(1729800000000));
    expect(tasks[0]!.name).toBe('Subah 6 baje uthna');
    expect(tasks[0]!.source).toBe('vow');
    expect(d.kahaani.entries[0]!.vowDate).toBe(TARGET);
  });

  it('never lands a vow in the past when the chapter is old', () => {
    const d = emptyData();
    d.kahaani.entries = [entry({ id: 5, ts: '2020-01-01T10:00:00.000Z', vow: 'Purani pratigya' })];
    syncVow(d, 5, TODAY);
    const dates = Object.keys(d.karm.days);
    expect(dates).toEqual([TODAY]);
  });

  it('renames the task when the pratigya is edited, and leaves a finished one alone', () => {
    const d = emptyData();
    d.kahaani.entries = [entry({ vow: 'Pehla' })];
    syncVow(d, 1729800000000, TODAY);

    d.kahaani.entries[0]!.vow = 'Doosra';
    expect(syncVow(d, 1729800000000, TODAY)).toBe(true);
    expect(d.karm.days[TARGET]!.tasks[0]!.name).toBe('Doosra');

    // Now tick it off and edit again — the record must not be rewritten.
    d.karm.days[TARGET]!.tasks[0]!.done = true;
    d.kahaani.entries[0]!.vow = 'Teesra';
    expect(syncVow(d, 1729800000000, TODAY)).toBe(false);
    expect(d.karm.days[TARGET]!.tasks[0]!.name).toBe('Doosra');
  });

  it('withdraws an unfinished vow but keeps a vow that was already kept', () => {
    const d = emptyData();
    d.kahaani.entries = [entry({ vow: 'Todo kaam' })];
    syncVow(d, 1729800000000, TODAY);
    expect(vowStatus(d, d.kahaani.entries[0]!)).toBe('pending');

    d.kahaani.entries[0]!.vow = '';
    expect(syncVow(d, 1729800000000, TODAY)).toBe(true);
    expect(d.karm.days[TARGET]).toBeUndefined(); // the empty day is cleaned up
    expect(d.kahaani.entries[0]!.vowDate).toBeUndefined();
  });

  it('reports a vow that was kept as done', () => {
    const d = emptyData();
    d.kahaani.entries = [entry({ vow: 'Nibhaya hua kaam' })];
    syncVow(d, 1729800000000, TODAY);
    d.karm.days[TARGET]!.tasks[0]!.done = true;
    expect(vowStatus(d, d.kahaani.entries[0]!)).toBe('done');
  });

  it('renames all carried copies, and clears only the unfinished ones on deletion', () => {
    const d = emptyData();
    d.kahaani.entries = [entry({ vow: 'Pehla' })];
    syncVow(d, 1729800000000, TODAY);
    const original = d.karm.days[TARGET]!.tasks[0]!;
    d.karm.days['2025-10-26'] = { tasks: [{ ...original, done: false }] };
    d.karm.days['2025-10-27'] = { tasks: [{ ...original, done: true }] };
    d.kahaani.entries[0]!.vow = 'Doosra';
    expect(syncVow(d, 1729800000000, TODAY)).toBe(true);
    expect(d.karm.days[TARGET]!.tasks[0]!.name).toBe('Doosra');
    expect(d.karm.days['2025-10-26']!.tasks[0]!.name).toBe('Doosra');
    expect(d.karm.days['2025-10-27']!.tasks[0]!.name).toBe('Pehla');
    expect(vowStatus(d, d.kahaani.entries[0]!)).toBe('done');
    d.kahaani.entries[0]!.vow = '';
    syncVow(d, 1729800000000, TODAY);
    expect(d.karm.days[TARGET]).toBeUndefined();
    expect(d.karm.days['2025-10-26']).toBeUndefined();
    expect(d.karm.days['2025-10-27']!.tasks).toHaveLength(1);
  });

  it('does nothing for a chapter with no pratigya', () => {
    const d = emptyData();
    d.kahaani.entries = [entry()];
    expect(syncVow(d, 1729800000000, TODAY)).toBe(false);
    expect(Object.keys(d.karm.days)).toEqual([]);
  });

  it('does nothing for a chapter id that is not there', () => {
    expect(syncVow(emptyData(), 999, TODAY)).toBe(false);
  });
});

/* --------------------------------------------------------------------- karm */

describe('karm maths', () => {
  it('tallies a day', () => {
    const d = emptyData();
    d.karm.days['2025-10-24'] = {
      tasks: [
        { id: 'a', name: 'a', done: true, fav: false, period: null, createdDate: '2025-10-24' },
        { id: 'b', name: 'b', done: false, fav: false, period: null, createdDate: '2025-10-24' },
      ],
    };
    expect(dayTally(d.karm, '2025-10-24')).toEqual({ date: '2025-10-24', total: 2, done: 1 });
    expect(dayTally(d.karm, '2025-01-01')).toEqual({ date: '2025-01-01', total: 0, done: 0 });
  });

  it('counts a streak of consecutive completed days and stops at a gap', () => {
    const d = withDays('2025-10-22', '2025-10-23', '2025-10-24');
    expect(karmStreak(d.karm, '2025-10-24')).toBe(3);

    const gap = withDays('2025-10-22', '2025-10-24');
    expect(karmStreak(gap.karm, '2025-10-24')).toBe(1);
  });

  it('treats a day with tasks but none ticked as a broken streak', () => {
    const d = emptyData();
    d.karm.days['2025-10-23'] = { tasks: [{ id: 'a', name: 'a', done: false, fav: false, period: null, createdDate: '2025-10-23' }] };
    d.karm.days['2025-10-24'] = { tasks: [{ id: 'b', name: 'b', done: true, fav: false, period: null, createdDate: '2025-10-24' }] };
    expect(karmStreak(d.karm, '2025-10-24')).toBe(1);
  });

  it('computes a 30-day completion rate', () => {
    const d = emptyData();
    d.karm.days['2025-10-24'] = {
      tasks: [
        { id: 'a', name: 'a', done: true, fav: false, period: null, createdDate: '2025-10-24' },
        { id: 'b', name: 'b', done: true, fav: false, period: null, createdDate: '2025-10-24' },
        { id: 'c', name: 'c', done: false, fav: false, period: null, createdDate: '2025-10-24' },
        { id: 'e', name: 'e', done: true, fav: false, period: null, createdDate: '2025-10-24' },
      ],
    };
    expect(completionRate(d.karm, 30, '2025-10-24')).toBeCloseTo(0.75);
    expect(completionRate(emptyData().karm, 30, '2025-10-24')).toBe(0);
  });

  it('finds the previous recorded day', () => {
    const d = withDays('2025-10-20', '2025-10-24');
    expect(previousRecordedDay(d.karm, '2025-10-24')).toBe('2025-10-20');
    expect(previousRecordedDay(d.karm, '2025-10-20')).toBeNull();
  });
});

/* -------------------------------------------------------------------- yatra */

describe('yatra maths', () => {
  it('counts battles won out of battles planned', () => {
    expect(yatraStats(planned().yatra)).toEqual({ planned: 3, won: 2, rate: 2 / 3, sealed: false });
  });

  it('seals the week only when everything planned is won', () => {
    const d = planned();
    d.yatra.days.mon.battles[1]!.done = true;
    expect(yatraStats(d.yatra).sealed).toBe(true);
  });

  it('applies the planner rule for a complete day', () => {
    const d = planned();
    expect(dayComplete(d.yatra, 'mon')).toBe(false);
    expect(dayComplete(d.yatra, 'wed')).toBe(true);
    expect(dayComplete(d.yatra, 'tue')).toBe(false); // nothing planned
  });

  it('archives the week with its days, resolve and council answers', () => {
    const d = planned();
    d.yatra.council = ['Jeeta', 'Bhatka', 'Suno', 'Chhodo', 'Padho'];
    const c = archiveWeek(d.yatra, DEV_NAMES);
    expect(c.range).toBe('20 Oct – 26 Oct 2025');
    expect(c.sankalpa).toBe('Roz padhna');
    expect(c.council).toEqual(['Jeeta', 'Bhatka', 'Suno', 'Chhodo', 'Padho']);
    // Days with nothing planned are left out, as the planner did.
    expect(c.days.map((x) => x.id)).toEqual(['mon', 'wed']);
    expect(c.days[0]!.tasks).toEqual([
      { text: 'Report', done: true },
      { text: 'Gym', done: false },
    ]);
  });

  it('adds archived weeks into the lifetime total', () => {
    const d = planned();
    d.yatra.chronicles = [
      {
        id: 1,
        range: 'last week',
        sankalpa: '',
        days: [{ id: 'mon', dev: 'सोमवार', tasks: [{ text: 'a', done: true }, { text: 'b', done: false }] }],
        council: ['', '', '', '', ''],
      },
    ];
    expect(lifetimeBattles(d.yatra)).toEqual({ won: 3, planned: 5, weeks: 2 });
  });
});

/* ------------------------------------------------------------------ kahaani */

describe('kahaani maths', () => {
  it('counts a writing streak in IST', () => {
    const k = {
      entries: [
        entry({ id: 1, ts: '2025-10-24T18:00:00.000Z' }),
        entry({ id: 2, ts: '2025-10-23T18:00:00.000Z' }),
        entry({ id: 3, ts: '2025-10-21T18:00:00.000Z' }),
      ],
      parvas: [],
      profile: { name: '' },
      draft: null,
    };
    expect(writingStreak(k, '2025-10-24')).toBe(2);
  });

  it('counts a late-night chapter on the IST day it belongs to', () => {
    const k = {
      entries: [entry({ id: 1, ts: '2025-10-24T20:30:00.000Z' })], // 02:00 IST on the 25th
      parvas: [],
      profile: { name: '' },
      draft: null,
    };
    expect(writingStreak(k, '2025-10-25')).toBe(1);
    expect(writingStreak(k, '2025-10-24')).toBe(0);
  });

  it('ranks tags and averages only the chapters that were rated', () => {
    const entries = [
      entry({ id: 1, tags: ['yudh', 'seva'], rating: 4 }),
      entry({ id: 2, tags: ['yudh'], rating: 2 }),
      entry({ id: 3, tags: [], rating: 0 }),
    ];
    expect(tagCounts(entries)).toEqual([
      ['yudh', 2],
      ['seva', 1],
    ]);
    expect(kahaaniStats({ entries, parvas: [], profile: { name: '' }, draft: null }, '2025-10-24').avgRating).toBe(3);
  });

  it('normalises tags the way the diary did', () => {
    expect(normalizeTag('  Yudh   Ki   Raat ')).toBe('yudh ki raat');
  });
});

/* ------------------------------------------------------------------- backup */

describe('backup', () => {
  it('recognises every format it claims to read', () => {
    const suite = makeBackup(emptyData());
    expect(sniff(suite)).toBe('suite');
    expect(sniff({ week: {}, chronicles: [] })).toBe('planner');
    expect(sniff({ books: [] })).toBe('kathaa');
    expect(sniff([])).toBe('kahaani-book');
    expect(sniff({ exportedAt: '2025-10-25T00:00:00.000Z', templates: [], days: {} })).toBe('dharma-todo');
    expect(sniff({ nope: 1 })).toBe('unknown');
  });

  it('refuses an unrecognised file without touching the data', () => {
    const base = emptyData();
    base.kahaani.entries = [entry()];
    const r = applyImport({ nope: 1 }, base);
    expect(r.format).toBe('unknown');
    expect(r.data.kahaani.entries).toHaveLength(1);
  });

  it('round-trips the planner export through the legacy reader', () => {
    const d = planned();
    d.yatra.council = ['a', 'b', 'c', 'd', 'e'];
    const file = JSON.parse(legacyPlannerBackup(d));
    const r = applyImport(file, emptyData());
    expect(r.format).toBe('planner');
    expect(r.data.yatra.days.mon.battles).toEqual([
      { text: 'Report', done: true },
      { text: 'Gym', done: false },
    ]);
    expect(r.data.yatra.sankalpa).toBe('Roz padhna');
    expect(r.data.yatra.council).toEqual(['a', 'b', 'c', 'd', 'e']);
  });

  it('round-trips the diary export through the legacy reader', () => {
    const d = emptyData();
    d.kahaani.entries = [entry({ tags: ['yudh'], rating: 5, parvas: ['Adi Parva'] })];
    const r = applyImport(JSON.parse(legacyJournalBackup(d)), emptyData());
    expect(r.format).toBe('kahaani-book');
    expect(r.data.kahaani.entries[0]!.rating).toBe(5);
    expect(r.data.kahaani.entries[0]!.tags).toEqual(['yudh']);
    expect(r.data.kahaani.entries[0]!.parvas).toEqual(['Adi Parva']);
  });

  it('imports the real Dharma Todo export shape with object-keyed days', () => {
    const file = {
      exportedAt: '2025-10-25T00:00:00.000Z',
      templates: [{ id: 'habit-1', name: 'Dhyaan', period: 'morning' }],
      days: { '2025-10-24': { tasks: [{ id: 't1', name: 'Read', done: true, fav: false,
        period: 'evening', createdDate: '2025-10-24', note: 'first chapter' }] } },
    };
    const r = applyImport(file, emptyData());
    expect(r.format).toBe('dharma-todo');
    expect(r.data.karm.templates[0]!.name).toBe('Dhyaan');
    expect(r.data.karm.days['2025-10-24']!.tasks[0]!.note).toBe('first chapter');
  });

  it('round-trips the Kathaa export through the legacy reader', () => {
    const d = emptyData();
    d.kathaa.books = [
      {
        id: 'mbh',
        title: 'Mahabharata',
        label: 'Parva',
        volumes: 0,
        color: '#6e1b1b',
        desc: '',
        year: '',
        sections: [
          {
            id: 'p1',
            name: 'Adi Parva',
            notes: [],
            words: [{ id: 'w1', word: 'dharma', meaning: 'duty' }],
            questions: [],
            theories: [],
            concl: [],
          },
        ],
      },
    ];
    const r = applyImport(JSON.parse(legacyKathaaBackup(d)), emptyData());
    expect(r.format).toBe('kathaa');
    expect(r.data.kathaa.books[0]!.sections[0]!.words).toEqual([{ id: 'w1', word: 'dharma', meaning: 'duty' }]);
  });

  it('imports a suite backup and keeps the profile name if the file lacks one', () => {
    const base = emptyData();
    base.kahaani.profile.name = 'Parth';
    const file = makeBackup(emptyData());
    const r = applyImport(file, base);
    expect(r.format).toBe('suite');
    expect(r.data.kahaani.profile.name).toBe('Parth');
  });

  it('never overwrites existing content when importing a legacy file', () => {
    const base = emptyData();
    base.yatra.days.mon.battles = [{ text: 'Mera apna yudh', done: false }];
    const r = applyImport({ week: { 'mon-t1': 'Backup ka yudh' }, chronicles: [] }, base);
    expect(r.data.yatra.days.mon.battles).toEqual([{ text: 'Mera apna yudh', done: false }]);
    expect(r.notes.join(' ')).toMatch(/nothing was overwritten/);
  });
});

/* --------------------------------------------------------------- migration */

describe('migration into a live store', () => {
  it('reads a whole browser profile in one pass', () => {
    const storage = {
      getItem: (k: string) =>
        ({
          'jaya-journal': JSON.stringify([entry({ vow: 'Kal ka kaam' })]),
          'dharmaTodo::day:2025-10-24': JSON.stringify({
            tasks: [{ id: 't1', name: 'Dhyaan', done: true, fav: true, period: 'morning', createdDate: '2025-10-24' }],
          }),
          'mahabharata-yatra': JSON.stringify({ 'week-sankalpa': 'Roz padhna', 'mon-t1': 'Report' }),
          'kathaa.v2': JSON.stringify({ version: 5, books: [{ id: 'mbh', title: 'M', sections: [] }] }),
        })[k] ?? null,
      key: () => null,
      length: 0,
    };
    // key()/length are stubbed, so hand the day keys over explicitly.
    const withKeys = {
      getItem: storage.getItem,
      length: 1,
      key: (i: number) => (i === 0 ? 'dharmaTodo::day:2025-10-24' : null),
    };
    const { data, report } = migrate(withKeys);
    expect(report.apps.kahaani.migrated).toBe(true);
    expect(report.apps.karm.migrated).toBe(true);
    expect(report.apps.yatra.migrated).toBe(true);
    expect(report.apps.kathaa.migrated).toBe(true);
    expect(data.karm.days['2025-10-24']!.tasks[0]!.fav).toBe(true);
  });
});
