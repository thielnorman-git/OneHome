/** Pure, timestamp-based kitchen timer logic shared across UI and tests. */

export type KitchenTimerStatus = 'running' | 'paused' | 'finished';

export interface KitchenTimer {
  id: string;
  name: string;
  /** Originally configured duration in milliseconds (> 0). */
  durationMs: number;
  /** Snapshot of remaining milliseconds while paused (or 0 when finished). */
  remainingMs: number;
  status: KitchenTimerStatus;
  /** Epoch timestamp (ms) when the timer reaches 0 while running; null otherwise. */
  endsAtMs: number | null;
  createdAtMs: number;
  /** True after the user silences/acknowledges an expired timer. */
  acknowledged?: boolean;
}

export const TIMER_PRESETS_MINUTES = [1, 3, 5, 8, 10, 15, 20, 30, 45] as const;

export const MAX_TIMER_DURATION_MS = 24 * 60 * 60 * 1000;

export function normalizeTimerDurationMs(durationMs: number): number {
  if (!Number.isFinite(durationMs)) return 0;
  return Math.max(0, Math.min(MAX_TIMER_DURATION_MS, Math.round(durationMs)));
}

export function normalizeTimerName(name?: string): string {
  return String(name ?? '').trim().slice(0, 60);
}

export function createKitchenTimer(
  durationMs: number,
  name: string | undefined,
  nowMs: number,
  id?: string
): KitchenTimer {
  const safeDuration = Math.max(1000, normalizeTimerDurationMs(durationMs));
  return {
    id: id || `kt-${nowMs}-${Math.random().toString(36).slice(2, 7)}`,
    name: normalizeTimerName(name),
    durationMs: safeDuration,
    remainingMs: safeDuration,
    status: 'running',
    endsAtMs: nowMs + safeDuration,
    createdAtMs: nowMs,
    acknowledged: false,
  };
}

export function getTimerRemainingMs(timer: KitchenTimer, nowMs: number): number {
  if (timer.status === 'finished') return 0;
  if (timer.status === 'running' && typeof timer.endsAtMs === 'number') {
    return Math.max(0, timer.endsAtMs - nowMs);
  }
  return Math.max(0, Math.round(timer.remainingMs));
}

export function isTimerFinished(timer: KitchenTimer, nowMs: number): boolean {
  if (timer.status === 'finished') return true;
  if (timer.status === 'running' && typeof timer.endsAtMs === 'number') {
    return timer.endsAtMs <= nowMs;
  }
  return timer.remainingMs <= 0;
}

export function pauseKitchenTimer(timer: KitchenTimer, nowMs: number): KitchenTimer {
  if (timer.status !== 'running') return timer;
  const remaining = getTimerRemainingMs(timer, nowMs);
  if (remaining <= 0) {
    return { ...timer, status: 'finished', remainingMs: 0, endsAtMs: null };
  }
  return { ...timer, status: 'paused', remainingMs: remaining, endsAtMs: null };
}

export function resumeKitchenTimer(timer: KitchenTimer, nowMs: number): KitchenTimer {
  if (timer.status !== 'paused') return timer;
  const remaining = Math.max(0, Math.round(timer.remainingMs));
  if (remaining <= 0) {
    return { ...timer, status: 'finished', remainingMs: 0, endsAtMs: null };
  }
  return {
    ...timer,
    status: 'running',
    remainingMs: remaining,
    endsAtMs: nowMs + remaining,
    acknowledged: false,
  };
}

export function resetKitchenTimer(timer: KitchenTimer): KitchenTimer {
  const safeDuration = Math.max(1000, normalizeTimerDurationMs(timer.durationMs));
  return {
    ...timer,
    durationMs: safeDuration,
    remainingMs: safeDuration,
    status: 'paused',
    endsAtMs: null,
    acknowledged: false,
  };
}

export function adjustKitchenTimer(timer: KitchenTimer, deltaMs: number, nowMs: number): KitchenTimer {
  const currentRemaining = getTimerRemainingMs(timer, nowMs);
  const nextRemaining = normalizeTimerDurationMs(currentRemaining + deltaMs);
  const nextDuration = Math.max(timer.durationMs, nextRemaining, 1000);

  if (nextRemaining <= 0) {
    return {
      ...timer,
      durationMs: nextDuration,
      remainingMs: 0,
      status: 'finished',
      endsAtMs: null,
    };
  }

  if (timer.status === 'running' || (timer.status === 'finished' && deltaMs > 0)) {
    return {
      ...timer,
      durationMs: nextDuration,
      remainingMs: nextRemaining,
      status: 'running',
      endsAtMs: nowMs + nextRemaining,
      acknowledged: false,
    };
  }

  return {
    ...timer,
    durationMs: nextDuration,
    remainingMs: nextRemaining,
    status: 'paused',
    endsAtMs: null,
    acknowledged: false,
  };
}

export function acknowledgeKitchenTimer(timer: KitchenTimer): KitchenTimer {
  if (timer.status !== 'finished') return timer;
  return { ...timer, acknowledged: true };
}

/**
 * Transitions running timers whose deadline has passed into `finished` and reports which IDs just finished.
 */
export function reconcileKitchenTimers(
  timers: KitchenTimer[],
  nowMs: number
): { timers: KitchenTimer[]; newlyFinishedIds: string[] } {
  const newlyFinishedIds: string[] = [];
  let changed = false;
  const next = timers.map((timer) => {
    if (timer.status === 'running' && typeof timer.endsAtMs === 'number' && timer.endsAtMs <= nowMs) {
      changed = true;
      newlyFinishedIds.push(timer.id);
      return {
        ...timer,
        status: 'finished' as const,
        remainingMs: 0,
        endsAtMs: null,
        acknowledged: false,
      };
    }
    return timer;
  });
  return { timers: changed ? next : timers, newlyFinishedIds };
}

/** Formats milliseconds as `MM:SS` (or `HH:MM:SS` for >= 1 hour), rounding partial seconds up. */
export function formatTimerClock(ms: number): string {
  const totalSeconds = Math.max(0, Math.ceil(ms / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const mm = String(minutes).padStart(2, '0');
  const ss = String(seconds).padStart(2, '0');
  if (hours > 0) {
    return `${hours}:${mm}:${ss}`;
  }
  return `${mm}:${ss}`;
}

export function getTimerProgress(timer: KitchenTimer, nowMs: number): number {
  if (timer.durationMs <= 0) return 0;
  const remaining = getTimerRemainingMs(timer, nowMs);
  return Math.max(0, Math.min(1, remaining / timer.durationMs));
}

/**
 * Orders timers by urgency: unacknowledged finished -> running (soonest first) -> paused -> acknowledged finished.
 */
export function sortKitchenTimers(timers: KitchenTimer[], nowMs: number): KitchenTimer[] {
  const rank = (t: KitchenTimer): number => {
    const finished = isTimerFinished(t, nowMs);
    if (finished && !t.acknowledged) return 0;
    if (!finished && t.status === 'running') return 1;
    if (!finished && t.status === 'paused') return 2;
    return 3;
  };
  return [...timers].sort((a, b) => {
    const diff = rank(a) - rank(b);
    if (diff !== 0) return diff;
    const remDiff = getTimerRemainingMs(a, nowMs) - getTimerRemainingMs(b, nowMs);
    if (remDiff !== 0) return remDiff;
    return a.createdAtMs - b.createdAtMs;
  });
}
