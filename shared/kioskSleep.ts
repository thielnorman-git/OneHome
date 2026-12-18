import type { KioskSleepSchedule } from './types.js';

export const DEFAULT_KIOSK_SLEEP_SCHEDULE: KioskSleepSchedule = {
  enabled: false,
  startTime: '23:00',
  endTime: '06:00',
  weekendSeparate: false,
  weekendStartTime: '23:30',
  weekendEndTime: '08:00',
  wakeGraceMinutes: 5,
};

const HHMM_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** Parses a 24-hour `HH:MM` string into minutes since midnight (0..1439), or `null` if invalid. */
export function parseTimeToMinutes(raw: unknown): number | null {
  if (typeof raw !== 'string') return null;
  const match = HHMM_RE.exec(raw.trim());
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

function normalizeTime(raw: unknown, fallback: string): string {
  if (typeof raw === 'string' && HHMM_RE.test(raw.trim())) return raw.trim();
  return fallback;
}

export function normalizeKioskSleepSchedule(
  raw?: Partial<KioskSleepSchedule> | null
): KioskSleepSchedule {
  const src = raw && typeof raw === 'object' ? raw : {};
  const graceRaw = typeof src.wakeGraceMinutes === 'number' && Number.isFinite(src.wakeGraceMinutes)
    ? Math.round(src.wakeGraceMinutes)
    : DEFAULT_KIOSK_SLEEP_SCHEDULE.wakeGraceMinutes!;
  return {
    enabled: Boolean(src.enabled),
    startTime: normalizeTime(src.startTime, DEFAULT_KIOSK_SLEEP_SCHEDULE.startTime),
    endTime: normalizeTime(src.endTime, DEFAULT_KIOSK_SLEEP_SCHEDULE.endTime),
    weekendSeparate: Boolean(src.weekendSeparate),
    weekendStartTime: normalizeTime(src.weekendStartTime, DEFAULT_KIOSK_SLEEP_SCHEDULE.weekendStartTime!),
    weekendEndTime: normalizeTime(src.weekendEndTime, DEFAULT_KIOSK_SLEEP_SCHEDULE.weekendEndTime!),
    wakeGraceMinutes: Math.max(1, Math.min(120, graceRaw)),
  };
}

function isWeekendDay(dayOfWeek: number): boolean {
  return dayOfWeek === 0 || dayOfWeek === 6;
}

function windowForDay(schedule: KioskSleepSchedule, dayOfWeek: number): { start: number; end: number } | null {
  const useWeekend = Boolean(schedule.weekendSeparate) && isWeekendDay(dayOfWeek);
  const start = parseTimeToMinutes(useWeekend ? schedule.weekendStartTime : schedule.startTime);
  const end = parseTimeToMinutes(useWeekend ? schedule.weekendEndTime : schedule.endTime);
  if (start === null || end === null) return null;
  return { start, end };
}

/**
 * Checks whether `now` falls inside the configured sleep window (local time).
 * Supports overnight windows (e.g. 23:00–06:00), same-day windows (e.g. 13:00–15:00),
 * and optional weekday/weekend separation (overnight spill-over into the next morning
 * follows the window that started the previous evening).
 */
export function isWithinSleepWindow(schedule: KioskSleepSchedule, now: Date): boolean {
  const currentMinutes = now.getHours() * 60 + now.getMinutes();
  const today = now.getDay();
  const yesterday = (today + 6) % 7;

  const todayWin = windowForDay(schedule, today);
  if (todayWin && todayWin.start !== todayWin.end) {
    if (todayWin.start < todayWin.end) {
      if (currentMinutes >= todayWin.start && currentMinutes < todayWin.end) return true;
    } else {
      // Overnight window starting today (e.g. 23:00..23:59)
      if (currentMinutes >= todayWin.start) return true;
    }
  }

  // Overnight window that started yesterday (e.g. 00:00..05:59)
  const prevWin = windowForDay(schedule, yesterday);
  if (prevWin && prevWin.start > prevWin.end && currentMinutes < prevWin.end) {
    return true;
  }

  return false;
}

/** "3 Stunden Ruhe": how long the schedule stays paused. */
export const SLEEP_PAUSE_MS = 3 * 60 * 60_000;
/** Extra time after the last timer/recipe/music activity before the schedule may sleep again. */
export const SLEEP_INHIBIT_BUFFER_MS = 5 * 60_000;

export interface SleepHold {
  pausedUntilMs?: number | null;
  inhibited?: boolean;
}

/** `2h 45m` / `45m` for the remaining pause, `''` when it is over. */
export function formatPauseRemaining(pausedUntilMs: number | null | undefined, nowMs: number): string {
  if (pausedUntilMs == null || pausedUntilMs <= nowMs) return '';
  const totalMin = Math.ceil((pausedUntilMs - nowMs) / 60_000);
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

/**
 * Decides whether the deep-black sleep overlay should be active right now.
 * `manualSleep` overrides the schedule; a recent touch/key wake suppresses scheduled sleep
 * until `wokeUntilMs` expires.
 */
export function shouldActivateSleepMode(
  schedule: KioskSleepSchedule,
  now: Date,
  wokeUntilMs: number | null,
  manualSleep: boolean,
  /** Keeps the display awake: a paused schedule ("3 Stunden Ruhe") or running timer/recipe/music. Never beats `manualSleep`. */
  hold: SleepHold = {}
): boolean {
  if (manualSleep) return true;
  if (!schedule.enabled) return false;
  if (hold.inhibited) return false;
  if (hold.pausedUntilMs != null && now.getTime() < hold.pausedUntilMs) return false;
  if (wokeUntilMs !== null && now.getTime() < wokeUntilMs) return false;
  return isWithinSleepWindow(schedule, now);
}
