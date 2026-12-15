import { describe, expect, it } from 'vitest';
import { compareNewestFirst, isExamDone } from '../../src/schoolEntries';
import { formatClock, placeTimeline } from '../../src/timetableTimeline';

const slots = [
  { startMin: 480, endMin: 525 }, // 08:00-08:45
  { startMin: 530, endMin: 575 }, // 08:50-09:35, 5 min gap: no break strip
  { startMin: 595, endMin: 640 }, // 09:55-10:40, 20 min gap: break strip
];

describe('placeTimeline', () => {
  it('places the line proportionally inside a period', () => {
    expect(placeTimeline(slots, 480)).toEqual({ slotIndex: 0, area: 'slot', pct: 0 });
    const mid = placeTimeline(slots, 502.5);
    expect(mid?.slotIndex).toBe(0);
    expect(mid?.pct).toBeCloseTo(50);
  });

  it('places the line inside a break strip between two periods', () => {
    const p = placeTimeline(slots, 585);
    expect(p).toMatchObject({ slotIndex: 2, area: 'break' });
    expect(p?.pct).toBeCloseTo(50);
  });

  it('pins short gaps without a break strip to the top of the next period', () => {
    expect(placeTimeline(slots, 527)).toEqual({ slotIndex: 1, area: 'slot', pct: 0 });
  });

  it('returns null outside school hours or without slots', () => {
    expect(placeTimeline(slots, 479)).toBeNull();
    expect(placeTimeline(slots, 640)).toBeNull();
    expect(placeTimeline([], 500)).toBeNull();
  });

  it('formats the clock as HH:MM', () => {
    expect(formatClock(8 * 60 + 5)).toBe('08:05');
    expect(formatClock(13 * 60 + 40)).toBe('13:40');
  });
});

describe('school entries', () => {
  it('sorts newest first', () => {
    const dates = ['2026-12-01', '2026-12-20', '2026-12-10'];
    expect([...dates].sort(compareNewestFirst)).toEqual(['2026-12-20', '2026-12-10', '2026-12-01']);
  });

  it('treats past or graded exams as done', () => {
    expect(isExamDone({ examDate: '2026-12-01' }, '2026-12-15')).toBe(true);
    expect(isExamDone({ examDate: '2026-12-20', grade: '2' }, '2026-12-15')).toBe(true);
    expect(isExamDone({ examDate: '2026-12-15' }, '2026-12-15')).toBe(false);
    expect(isExamDone({ examDate: '2026-12-20' }, '2026-12-15')).toBe(false);
  });
});
