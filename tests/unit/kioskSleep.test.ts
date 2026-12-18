import { describe, expect, it } from 'vitest';
import {
  isWithinSleepWindow,
  normalizeKioskSleepSchedule,
  parseTimeToMinutes,
  shouldActivateSleepMode,
} from '../../shared/kioskSleep.js';

/** Helper creating a local Date for a given ISO-like date & time (avoids UTC offset surprises). */
function localDate(year: number, month: number, day: number, hour: number, minute: number): Date {
  return new Date(year, month - 1, day, hour, minute, 0, 0);
}

describe('kioskSleep schedule logic', () => {
  it('parses valid HH:MM strings and rejects invalid ones', () => {
    expect(parseTimeToMinutes('00:00')).toBe(0);
    expect(parseTimeToMinutes('06:30')).toBe(390);
    expect(parseTimeToMinutes('23:59')).toBe(1439);
    expect(parseTimeToMinutes('24:00')).toBeNull();
    expect(parseTimeToMinutes('9:00')).toBeNull();
    expect(parseTimeToMinutes('12:60')).toBeNull();
    expect(parseTimeToMinutes('abc')).toBeNull();
  });

  it('handles overnight window (23:00–06:00)', () => {
    const sched = normalizeKioskSleepSchedule({ enabled: true, startTime: '23:00', endTime: '06:00' });
    // Wednesday 2026-12-16
    expect(isWithinSleepWindow(sched, localDate(2026, 12, 16, 22, 59))).toBe(false);
    expect(isWithinSleepWindow(sched, localDate(2026, 12, 16, 23, 0))).toBe(true);
    expect(isWithinSleepWindow(sched, localDate(2026, 12, 17, 2, 30))).toBe(true);
    expect(isWithinSleepWindow(sched, localDate(2026, 12, 17, 5, 59))).toBe(true);
    expect(isWithinSleepWindow(sched, localDate(2026, 12, 17, 6, 0))).toBe(false);
  });

  it('handles same-day window (13:00–15:00) and equal start/end', () => {
    const daytime = normalizeKioskSleepSchedule({ enabled: true, startTime: '13:00', endTime: '15:00' });
    expect(isWithinSleepWindow(daytime, localDate(2026, 12, 16, 12, 59))).toBe(false);
    expect(isWithinSleepWindow(daytime, localDate(2026, 12, 16, 13, 0))).toBe(true);
    expect(isWithinSleepWindow(daytime, localDate(2026, 12, 16, 14, 59))).toBe(true);
    expect(isWithinSleepWindow(daytime, localDate(2026, 12, 16, 15, 0))).toBe(false);

    const equal = normalizeKioskSleepSchedule({ enabled: true, startTime: '22:00', endTime: '22:00' });
    expect(isWithinSleepWindow(equal, localDate(2026, 12, 16, 22, 0))).toBe(false);
  });

  it('handles separate weekend schedule including midnight rollover', () => {
    const sched = normalizeKioskSleepSchedule({
      enabled: true,
      startTime: '22:30',
      endTime: '06:00',
      weekendSeparate: true,
      weekendStartTime: '23:45',
      weekendEndTime: '08:30',
    });
    // Friday 2026-12-18 (weekday)
    expect(isWithinSleepWindow(sched, localDate(2026, 12, 18, 22, 30))).toBe(true);
    // Saturday 2026-12-19 early morning spills over from Friday (ends 06:00)
    expect(isWithinSleepWindow(sched, localDate(2026, 12, 19, 5, 30))).toBe(true);
    expect(isWithinSleepWindow(sched, localDate(2026, 12, 19, 6, 30))).toBe(false);
    // Saturday night uses weekend start 23:45
    expect(isWithinSleepWindow(sched, localDate(2026, 12, 19, 23, 0))).toBe(false);
    expect(isWithinSleepWindow(sched, localDate(2026, 12, 19, 23, 45))).toBe(true);
    // Sunday 2026-12-20 morning spills over from Saturday (ends 08:30)
    expect(isWithinSleepWindow(sched, localDate(2026, 12, 20, 8, 15))).toBe(true);
    expect(isWithinSleepWindow(sched, localDate(2026, 12, 20, 8, 30))).toBe(false);
  });

  it('respects manual sleep, disabled flag, and wake grace period', () => {
    const disabled = normalizeKioskSleepSchedule({ enabled: false, startTime: '00:00', endTime: '23:59' });
    const now = localDate(2026, 12, 16, 23, 30);
    expect(shouldActivateSleepMode(disabled, now, null, false)).toBe(false);
    expect(shouldActivateSleepMode(disabled, now, null, true)).toBe(true);

    const enabled = normalizeKioskSleepSchedule({ enabled: true, startTime: '23:00', endTime: '06:00' });
    expect(shouldActivateSleepMode(enabled, now, null, false)).toBe(true);
    expect(shouldActivateSleepMode(enabled, now, now.getTime() + 60_000, false)).toBe(false);
    expect(shouldActivateSleepMode(enabled, now, now.getTime() - 1, false)).toBe(true);
    // Manual sleep ignores grace period
    expect(shouldActivateSleepMode(enabled, now, now.getTime() + 60_000, true)).toBe(true);
    // Pause ("3 Stunden Ruhe") and inhibitor hold back the schedule, but never the manual sleep
    expect(shouldActivateSleepMode(enabled, now, null, false, { pausedUntilMs: now.getTime() + 1000 })).toBe(false);
    expect(shouldActivateSleepMode(enabled, now, null, false, { pausedUntilMs: now.getTime() - 1 })).toBe(true);
    expect(shouldActivateSleepMode(enabled, now, null, false, { inhibited: true })).toBe(false);
    expect(shouldActivateSleepMode(enabled, now, null, true, { inhibited: true, pausedUntilMs: now.getTime() + 1000 })).toBe(true);
  });
});
