import { describe, expect, it } from 'vitest';

import {
  DRAFT_KEY,
  JOURNAL_KEY,
  KATHAA_KEY,
  MemoryStorage,
  TODO_PREFIX,
  USER_KEY,
  VAULT_PREFIX,
  YATRA_CHRON_KEY,
  YATRA_KEY,
  detectLegacy,
  migrate,
} from '../src/core/migrate';
import { DATA_VERSION, emptyData } from '../src/core/types';

/* --------------------------------------------------------------------------
 * Fixtures — shaped to match the originals byte-for-byte where it matters.
 * ------------------------------------------------------------------------ */

/** "आज की कहानी" writes entries with entries.unshift({ id: Date.now(), ...fields, ts }) */
const journal = JSON.stringify([
  {
    id: 1729800000000,
    ts: '2025-10-24T18:30:00.000Z',
    title: 'Chakravyuh Day',
    body: 'Aaj bahut kuch hua.\n\nDoosra panna bhi bhara.',
    lesson: 'Dhairya sabse bada hathiyar hai',
    krodh: 'Traffic pe gussa aaya',
    vow: 'Subah 6 baje uthna',
    vowDate: '2025-10-25',
    aabhaar: 'Maa ke haath ka khaana',
    mood: '🔥',
    img: 'data:image/png;base64,AAAA',
    tags: ['yudh', 'seva'],
    rating: 4,
    parvas: ['Adi Parva'],
    yoddha: '🏹 Arjuna',
  },
  // An older chapter written before `parvas` was a list.
  {
    id: 1729700000000,
    ts: '2025-10-23T06:00:00.000Z',
    title: 'Pehla adhyaya',
    body: 'Shuruaat.',
    parva: 'Vana Parva',
  },
]);

/** dharma-todo-v9 writes { tasks: [...] } per date under dharmaTodo::day:<date> */
const todoStorage: Record<string, string> = {
  [TODO_PREFIX + 'day:2025-10-24']: JSON.stringify({
    tasks: [
      { id: 'vow-1729800000000', name: 'Subah 6 baje uthna', done: true, fav: false, period: null, createdDate: '2025-10-25' },
      { id: 'abc123', name: 'Dhyaan 20 min', done: false, fav: true, period: 'morning', createdDate: '2025-10-24' },
      { id: 'def456', name: 'Shaam ki walk', done: false, fav: false, period: 'evening', createdDate: '2025-10-24' },
      { id: 'empty1', name: '   ', done: false, fav: false, period: null, createdDate: '2025-10-24' },
    ],
  }),
  [TODO_PREFIX + 'day:2025-10-25']: JSON.stringify({ tasks: [] }),
  [TODO_PREFIX + 'templates']: JSON.stringify([
    { id: 'tpl1', name: 'Dhyaan 20 min', period: 'morning' },
    { id: 'tpl2', name: 'Surya Namaskar', period: null },
  ]),
  [TODO_PREFIX + 'quoteReactions']: JSON.stringify({ '2.47': '🙏' }),
};

/** Weekly Planner's flat map: <dayId>-t<n> / -d<n> / -grat / -lesson / council-<i> */
const yatraStorage: Record<string, string> = {
  [YATRA_KEY]: JSON.stringify({
    'week-date': '20 Oct – 26 Oct 2025',
    'week-sankalpa': 'Roz ek adhyaya padhna',
    'mon-t1': 'Ripport khatam karo',
    'mon-d1': true,
    'mon-t2': 'Gym',
    'mon-t3': 'Maa ko call',
    'mon-d3': true,
    'mon-grat': 'Garam chai',
    'mon-lesson': 'Subah jaldi uthna acha laga',
    'wed-t1': 'Deploy ship karo',
    'wed-d1': false,
    'council-0': 'Do yudh jeete',
    'council-4': 'Roz padhna jaari',
    night: true,
    'sound-on': false,
  }),
  [YATRA_CHRON_KEY]: JSON.stringify([
    {
      id: 1729000000000,
      range: '13 Oct – 19 Oct 2025',
      sankalpa: 'Purana sankalpa',
      days: [{ id: 'sun', dev: 'रविवार', tasks: [{ text: 'Review', done: true }] }],
      council: ['a', 'b', 'c', 'd', 'e'],
    },
  ]),
};

/** Kathaa v5: nested books > sections > subs, with pointer lists on each page */
const kathaaStorage: Record<string, string> = {
  [KATHAA_KEY]: JSON.stringify({
    version: 5,
    books: [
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
            nameHi: 'आदि पर्व',
            sub: '1',
            notes: [
              {
                id: 'n1',
                date: '2025-10-20',
                from: 1,
                to: 40,
                volume: 1,
                title: 'Shantanu',
                body: 'Ganga ka pravesha',
                cont: 'Aage kya hoga',
                words: '',
                questions: '',
                theories: '',
                concl: '',
                created: 1729400000000,
              },
            ],
            words: [{ id: 'w1', word: 'dharma', meaning: 'duty' }],
            questions: [{ id: 'q1', q: 'Bhishma ne kyun pratigya li?', a: '', done: false }],
            theories: [{ id: 't1', t: 'Ganga ka plan', ev: 'shloka 12' }],
            concl: [{ id: 'c1', text: 'Pratigya sabse bhaari hoti hai' }],
            subs: [
              {
                id: 'sub1',
                name: 'Adi Parva',
                notes: [],
                words: [],
                questions: [],
                theories: [],
                concl: [],
              },
            ],
          },
        ],
      },
    ],
  }),
};

const legacyAll = () =>
  new MemoryStorage({
    [JOURNAL_KEY]: journal,
    [USER_KEY]: JSON.stringify({ name: 'Parth' }),
    [DRAFT_KEY]: JSON.stringify({ title: 'Adhoora', body: '…' }),
    'akk-parvas': JSON.stringify(['Adi Parva', 'Vana Parva']),
    ...todoStorage,
    ...yatraStorage,
    ...kathaaStorage,
  });

/* -------------------------------------------------------------------- tests */

describe('detectLegacy', () => {
  it('finds all four apps in a real browser profile', () => {
    const r = detectLegacy(legacyAll());
    expect(r.apps.kahaani.found).toBe(true);
    expect(r.apps.karm.found).toBe(true);
    expect(r.apps.yatra.found).toBe(true);
    expect(r.apps.kathaa.found).toBe(true);
    expect(r.vaultLocked).toBe(false);
  });

  it('reports nothing on a fresh browser', () => {
    const r = detectLegacy(new MemoryStorage());
    expect(r.apps.kahaani.found).toBe(false);
    expect(r.apps.karm.found).toBe(false);
    expect(r.apps.yatra.found).toBe(false);
    expect(r.apps.kathaa.found).toBe(false);
  });

  it('flags a passcode-sealed diary instead of guessing at it', () => {
    const s = new MemoryStorage({ [JOURNAL_KEY]: VAULT_PREFIX + 'कखगघsealed' });
    const r = detectLegacy(s);
    expect(r.vaultLocked).toBe(true);
    expect(r.apps.kahaani.found).toBe(true);
    expect(r.issues.join(' ')).toMatch(/encrypted/i);
  });
});

describe('migrate · आज की कहानी', () => {
  it('carries chapters across with every field intact', () => {
    const { data } = migrate(new MemoryStorage({ [JOURNAL_KEY]: journal }));
    expect(data.kahaani.entries).toHaveLength(2);

    const first = data.kahaani.entries[0]!;
    expect(first.id).toBe(1729800000000);
    expect(first.title).toBe('Chakravyuh Day');
    expect(first.lesson).toBe('Dhairya sabse bada hathiyar hai');
    expect(first.vow).toBe('Subah 6 baje uthna');
    expect(first.vowDate).toBe('2025-10-25');
    expect(first.mood).toBe('🔥');
    expect(first.rating).toBe(4);
    expect(first.tags).toEqual(['yudh', 'seva']);
    expect(first.yoddha).toBe('🏹 Arjuna');
    expect(first.fav).toBe(false);
  });

  it('upgrades the old single `parva` field into the parvas list', () => {
    const { data } = migrate(new MemoryStorage({ [JOURNAL_KEY]: journal }));
    expect(data.kahaani.entries[1]!.parvas).toEqual(['Vana Parva']);
  });

  it('never invents a rating or mood for a chapter that had none', () => {
    const { data } = migrate(new MemoryStorage({ [JOURNAL_KEY]: journal }));
    expect(data.kahaani.entries[1]!.rating).toBe(0);
    expect(data.kahaani.entries[1]!.mood).toBe('');
    expect(data.kahaani.entries[1]!.tags).toEqual([]);
  });

  it('reads the profile name and parva list from their own keys', () => {
    const { data } = migrate(legacyAll());
    expect(data.kahaani.profile.name).toBe('Parth');
    expect(data.kahaani.parvas.map((p) => p.name)).toEqual(['Adi Parva', 'Vana Parva']);
    expect(data.kahaani.draft).toEqual({ title: 'Adhoora', body: '…' });
  });

  it('leaves a sealed diary alone rather than importing ciphertext', () => {
    const { data, report } = migrate(new MemoryStorage({ [JOURNAL_KEY]: VAULT_PREFIX + 'कखगघ' }));
    expect(data.kahaani.entries).toEqual([]);
    expect(report.vaultLocked).toBe(true);
    expect(report.apps.kahaani.migrated).toBe(false);
  });
});

describe('migrate · आज के कर्म', () => {
  it('reads day records, keeps task order and drops blank tasks', () => {
    const { data } = migrate(new MemoryStorage(todoStorage));
    const day = data.karm.days['2025-10-24']!;
    expect(day.tasks).toHaveLength(3);
    expect(day.tasks.map((t) => t.name)).toEqual([
      'Subah 6 baje uthna',
      'Dhyaan 20 min',
      'Shaam ki walk',
    ]);
    expect(day.tasks[1]!.fav).toBe(true);
    expect(day.tasks[1]!.period).toBe('morning');
  });

  it('marks the task that came from a diary vow', () => {
    const { data } = migrate(new MemoryStorage(todoStorage));
    const vow = data.karm.days['2025-10-24']!.tasks[0]!;
    expect(vow.id).toBe('vow-1729800000000');
    expect(vow.source).toBe('vow');
    expect(vow.done).toBe(true);
  });

  it('skips a date that holds no tasks and no note', () => {
    const { data, report } = migrate(new MemoryStorage(todoStorage));
    expect(data.karm.days['2025-10-25']).toBeUndefined();
    expect(report.apps.karm.counts.days).toBe(1);
  });

  it('brings disciplines and verse reactions across', () => {
    const { data } = migrate(new MemoryStorage(todoStorage));
    expect(data.karm.templates).toHaveLength(2);
    expect(data.karm.templates[0]).toEqual({ id: 'tpl1', name: 'Dhyaan 20 min', period: 'morning' });
    expect(data.karm.quoteReactions).toEqual({ '2.47': '🙏' });
  });
});

describe('migrate · महाभारत साप्ताहिक योजना', () => {
  it('turns the flat map into battles with their done flags', () => {
    const { data } = migrate(new MemoryStorage(yatraStorage));
    expect(data.yatra.days.mon.battles).toEqual([
      { text: 'Ripport khatam karo', done: true },
      { text: 'Gym', done: false },
      { text: 'Maa ko call', done: true },
    ]);
    // A day with only one battle still lands on the right weekday.
    expect(data.yatra.days.wed.battles).toEqual([{ text: 'Deploy ship karo', done: false }]);
    expect(data.yatra.days.tue.battles).toEqual([]);
  });

  it('keeps the resolve, the reflections and the council answers', () => {
    const { data } = migrate(new MemoryStorage(yatraStorage));
    expect(data.yatra.sankalpa).toBe('Roz ek adhyaya padhna');
    expect(data.yatra.weekRange).toBe('20 Oct – 26 Oct 2025');
    expect(data.yatra.weekMonday).toBe('2025-10-20');
    expect(data.yatra.days.mon.gratitude).toBe('Garam chai');
    expect(data.yatra.days.mon.lesson).toBe('Subah jaldi uthna acha laga');
    expect(data.yatra.council[0]).toBe('Do yudh jeete');
    expect(data.yatra.council[4]).toBe('Roz padhna jaari');
    expect(data.yatra.council).toHaveLength(5);
  });

  it('accepts a year-spanning Monday–Sunday range, but not an unrelated or malformed week', () => {
    const parse=(range:string)=>migrate(new MemoryStorage({[YATRA_KEY]:JSON.stringify({'week-date':range,'mon-t1':'Write plan'})}));
    expect(parse('28 Dec – 3 Jan 2027').data.yatra.weekMonday).toBe('2026-12-28');
    const invalid=parse('28 Dec – 4 Jan 2027');
    expect(invalid.data.yatra.weekMonday).toBeUndefined();
    expect(invalid.report.issues.join(' ')).toContain('Planner week could not be verified');
    expect(parse('28 Dec – 3 Jan 2028').data.yatra.weekMonday).toBeUndefined();
  });

  it('preserves the chronicles of past weeks', () => {
    const { data, report } = migrate(new MemoryStorage(yatraStorage));
    expect(data.yatra.chronicles).toHaveLength(1);
    expect(data.yatra.chronicles[0]!.days[0]!.dev).toBe('रविवार');
    // 3 planned on Monday + 1 on Wednesday.
    expect(report.apps.yatra.counts.battles).toBe(4);
    expect(report.apps.yatra.counts.chronicles).toBe(1);
  });

  it('reads the real archived planner shape, which omits day IDs', () => {
    const archived = {
      range: '13 Oct – 19 Oct 2025', sankalpa: 'Seva', planned: 1, won: 1,
      days: [
        { dev: 'सोमवार', tasks: [{ text: 'Dhyaan', done: true }], grat: 'Maa', lesson: 'Sabr' },
        { dev: 'मंगलवार', tasks: [], grat: '', lesson: 'Vishram' },
      ],
      council: ['', '', '', '', ''],
    };
    const { data } = migrate(new MemoryStorage({ [YATRA_CHRON_KEY]: JSON.stringify([archived]) }));
    const c = data.yatra.chronicles[0]!;
    expect(c.days[0]!.id).toBe('mon');
    expect(c.days[1]!.id).toBe('tue');
    expect(c.days[0]!.grat).toBe('Maa');
    expect(c.days[1]!.lesson).toBe('Vishram');
    expect(c.planned).toBe(1);
    expect(c.won).toBe(1);
  });
});

describe('migrate · कथा', () => {
  it('keeps the book, its parvas, sub-parvas and every pointer list', () => {
    const { data, report } = migrate(new MemoryStorage(kathaaStorage));
    const book = data.kathaa.books[0]!;
    expect(book.id).toBe('mbh');
    expect(book.title).toBe('Mahabharata');

    const adi = book.sections[0]!;
    expect(adi.nameHi).toBe('आदि पर्व');
    expect(adi.notes[0]!.title).toBe('Shantanu');
    expect(adi.notes[0]!.from).toBe(1);
    expect(adi.words).toEqual([{ id: 'w1', word: 'dharma', meaning: 'duty' }]);
    expect(adi.questions[0]!.done).toBe(false);
    expect(adi.theories[0]!.ev).toBe('shloka 12');
    expect(adi.concl[0]!.text).toBe('Pratigya sabse bhaari hoti hai');
    expect(adi.subs).toHaveLength(1);
    expect(report.apps.kathaa.counts).toEqual({ books: 1, notes: 1 });
  });

  it('upgrades pre-v5 pages where words were one "word — meaning" per line', () => {
    const s = new MemoryStorage({
      [KATHAA_KEY]: JSON.stringify({
        version: 3,
        books: [
          {
            id: 'b1',
            title: 'Ramayan',
            sections: [
              {
                id: 's1',
                name: 'Bal Kand',
                notes: [],
                words: 'dharma — duty\nkshama — forgiveness',
                questions: 'Why did Rama leave?',
                theories: 'Kaikeyi was misled',
                concl: 'Promises bind',
              },
            ],
          },
        ],
      }),
    });
    const { data } = migrate(s);
    const sec = data.kathaa.books[0]!.sections[0]!;
    expect(sec.words).toEqual([
      { id: expect.any(String), word: 'dharma', meaning: 'duty' },
      { id: expect.any(String), word: 'kshama', meaning: 'forgiveness' },
    ]);
    expect(sec.questions[0]).toEqual({ id: expect.any(String), q: 'Why did Rama leave?', a: '', done: false });
    expect(sec.theories[0]!.t).toBe('Kaikeyi was misled');
    expect(sec.concl[0]!.text).toBe('Promises bind');
  });
});

describe('migrate · robustness', () => {
  it('returns clean defaults when nothing is there', () => {
    const { data, report } = migrate(new MemoryStorage());
    expect(data.version).toBe(DATA_VERSION);
    expect(data.kahaani.entries).toEqual([]);
    expect(data.yatra.days.mon.battles).toEqual([]);
    expect(report.issues).toEqual([]);
  });

  it('survives corrupt JSON in any one app and still migrates the others', () => {
    const s = legacyAll();
    s.setItem(JOURNAL_KEY, '{"not": json');
    s.setItem(KATHAA_KEY, 'undefined');
    const { data, report } = migrate(s);
    expect(data.karm.days['2025-10-24']!.tasks).toHaveLength(3);
    expect(data.yatra.sankalpa).toBe('Roz ek adhyaya padhna');
    expect(data.kahaani.entries).toEqual([]);
    expect(report.issues.length).toBeGreaterThan(0);
  });

  it('does not duplicate anything when run twice over the same data', () => {
    const first = migrate(legacyAll());
    const second = migrate(legacyAll(), first.data);
    expect(second.data.kahaani.entries).toHaveLength(first.data.kahaani.entries.length);
    expect(Object.keys(second.data.karm.days)).toEqual(Object.keys(first.data.karm.days));
    expect(second.data.yatra.days.mon.battles).toHaveLength(first.data.yatra.days.mon.battles.length);
    expect(second.data.kathaa.books).toHaveLength(1);
  });

  it('never overwrites data already in the suite when importing', () => {
    const existing = emptyData();
    existing.kahaani.entries = [
      {
        id: 1,
        ts: '2025-01-01T00:00:00.000Z',
        title: 'Mera apna adhyaya',
        body: 'x',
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
      },
    ];
    const { data } = migrate(legacyAll(), existing);
    expect(data.kahaani.entries).toHaveLength(1);
    expect(data.kahaani.entries[0]!.title).toBe('Mera apna adhyaya');
  });
});
