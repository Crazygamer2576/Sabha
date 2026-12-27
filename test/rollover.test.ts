import { describe, expect, it } from 'vitest';
import { emptyData } from '../src/core/types';
import { disciplineStreak, rollForward } from '../src/domain/rollover';

describe('Dharma Todo rollover', () => {
  it('adds recurring disciplines with the same stable id and carries unfinished work', () => {
    const d = emptyData();
    d.karm.templates = [{ id: 'tpl-1', name: 'Dhyaan', period: 'morning' }];
    d.karm.days['2025-10-23'] = { tasks: [
      { id: 'tpl-1', name: 'Dhyaan', done: true, fav: true, period: 'morning', createdDate: '2025-10-23' },
      { id: 'work-1', name: 'Read a chapter', done: false, fav: false, period: 'evening',
        createdDate: '2025-10-20', note: 'from chapter three' },
      { id: 'done-1', name: 'Finished', done: true, fav: false, period: null, createdDate: '2025-10-23' },
    ] };
    expect(rollForward(d.karm, '2025-10-24')).toBe(true);
    expect(d.karm.days['2025-10-24']!.tasks.map((t) => t.id)).toEqual(['tpl-1', 'work-1']);
    expect(d.karm.days['2025-10-24']!.tasks[0]!.done).toBe(false);
    expect(d.karm.days['2025-10-24']!.tasks[1]!.createdDate).toBe('2025-10-20');
    expect(d.karm.days['2025-10-24']!.tasks[1]!.note).toBe('from chapter three');
  });

  it('is idempotent even if called twice', () => {
    const d = emptyData();
    d.karm.templates = [{ id: 'tpl-1', name: 'Dhyaan', period: 'morning' }];
    expect(rollForward(d.karm, '2025-10-24')).toBe(true);
    expect(rollForward(d.karm, '2025-10-24')).toBe(false);
    expect(d.karm.days['2025-10-24']!.tasks).toHaveLength(1);
  });

  it('counts a streak only when all starred disciplines on every day are done', () => {
    const d = emptyData();
    for (const date of ['2025-10-22', '2025-10-23', '2025-10-24']) {
      d.karm.days[date] = { tasks: [
        { id: 'habit', name: 'Dhyaan', done: true, fav: true, period: null, createdDate: date },
      ] };
    }
    expect(disciplineStreak(d.karm, '2025-10-24')).toBe(3);
    d.karm.days['2025-10-23']!.tasks[0]!.done = false;
    expect(disciplineStreak(d.karm, '2025-10-24')).toBe(1);
  });
});
