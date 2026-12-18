import type { KioskSleepSchedule } from '../../shared/types.js';
import { normalizeKioskSleepSchedule, shouldActivateSleepMode } from '../../shared/kioskSleep.js';
import type { WallDisplayErrorCode, WallDisplaySettings } from '../../shared/wallDisplay.js';
import { FullyKioskError } from './fullyKiosk.js';

export interface WallDisplaySleepDeps {
  getSchedule: () => KioskSleepSchedule | undefined;
  getConfig: () => WallDisplaySettings;
  /** `on: false` = screenOff. */
  setScreen: (cfg: WallDisplaySettings, on: boolean) => Promise<void>;
  now?: () => number;
}

export type SleepOutcome =
  | { result: 'sent'; sleeping: boolean }
  | { result: 'unchanged'; sleeping: boolean }
  /** Fully Kiosk is switched off or not configured: the black overlay on the clients does it all. */
  | { result: 'inactive'; sleeping: boolean }
  /** The display did not take the command; it is retried on the next tick. */
  | { result: 'error'; sleeping: boolean; code: WallDisplayErrorCode };

/**
 * One sleep mechanism for the wall display: the schedule (`kioskSleepSchedule`) and the manual button feed the
 * same decision (`shouldActivateSleepMode`, the one the clients use for their black overlay). The display is only
 * commanded on a change of that decision, so a manual wake inside the sleep window is never switched off again
 * by the next tick. A failed command keeps the old state and is retried; it never breaks the overlay.
 */
export function createWallDisplaySleep(deps: WallDisplaySleepDeps) {
  const now = deps.now ?? Date.now;
  /** What the display was last told: true = asleep (screenOff sent). The display is assumed awake at start. */
  let lastSent = false;
  let manual = false;
  let wokeUntil: number | null = null;
  let lastError: WallDisplayErrorCode | null = null;
  let queue: Promise<unknown> = Promise.resolve();

  const usable = (cfg: WallDisplaySettings) => cfg.enabled && Boolean(cfg.host.trim()) && Boolean(cfg.password);

  async function run(): Promise<SleepOutcome> {
    const cfg = deps.getConfig();
    const schedule = normalizeKioskSleepSchedule(deps.getSchedule());
    const target = shouldActivateSleepMode(schedule, new Date(now()), wokeUntil, manual);
    if (!usable(cfg)) return { result: 'inactive', sleeping: target };
    if (target === lastSent) return { result: 'unchanged', sleeping: target };
    try {
      await deps.setScreen(cfg, !target);
      lastSent = target;
      lastError = null;
      return { result: 'sent', sleeping: target };
    } catch (err) {
      lastError = err instanceof FullyKioskError ? err.code : 'bad_response';
      return { result: 'error', sleeping: target, code: lastError };
    }
  }

  /** Serialised, so a button press and a tick never send two commands at once. */
  function evaluate(): Promise<SleepOutcome> {
    const next = queue.then(run, run);
    queue = next.catch(() => undefined);
    return next;
  }

  return {
    /** Periodic schedule check (also retries a failed command). */
    tick: evaluate,
    /** Button "Ruhemodus": sleep now, overrides the schedule until someone wakes the display. */
    enter(): Promise<SleepOutcome> {
      manual = true;
      wokeUntil = null;
      return evaluate();
    },
    /** Wake (touch on the wall display): awake for the grace period, then the schedule applies again. */
    wake(): Promise<SleepOutcome> {
      const schedule = normalizeKioskSleepSchedule(deps.getSchedule());
      manual = false;
      wokeUntil = now() + (schedule.wakeGraceMinutes ?? 5) * 60_000;
      return evaluate();
    },
    state: () => ({ lastSent, manual, wokeUntil, lastError }),
  };
}

export type WallDisplaySleep = ReturnType<typeof createWallDisplaySleep>;
