/**
 * Voice timers of the assistant. The countdown itself is the kitchen timer of the device (`KitchenTimerContext`: chips,
 * persistence, alarm); this file holds the pure parts: what is said for stop, status and expiry, and the expiry
 * announcement through the media-pause bracket.
 */
import { spokenDuration } from '@shared/agent';
import { getTimerRemainingMs, isTimerFinished, type KitchenTimer } from '@shared/kitchenTimer';

const NONE = 'Es läuft gerade kein Timer.';

const isRinging = (t: KitchenTimer, nowMs: number) => isTimerFinished(t, nowMs) && !t.acknowledged;
const isRunning = (t: KitchenTimer, nowMs: number) => t.status === 'running' && !isTimerFinished(t, nowMs);

/** "Der Timer läuft noch 3 Minuten 20 Sekunden." / several: the next one to ring. */
export function timerStatusText(timers: KitchenTimer[], nowMs: number): string {
  const running = timers.filter((t) => isRunning(t, nowMs));
  if (running.length === 0) return timers.some((t) => isRinging(t, nowMs)) ? 'Der Timer ist abgelaufen.' : NONE;
  const next = running.reduce((a, b) => (getTimerRemainingMs(a, nowMs) <= getTimerRemainingMs(b, nowMs) ? a : b));
  // Round up like the clock on the chip does
  const left = spokenDuration(Math.ceil(getTimerRemainingMs(next, nowMs) / 1000));
  return running.length === 1
    ? `Der Timer läuft noch ${left}.`
    : `Es laufen ${running.length} Timer. Der nächste läuft noch ${left}.`;
}

export interface StopPlan {
  /** A ringing timer is silenced (acknowledged) before anything else is stopped. */
  acknowledgeRinging: boolean;
  removeIds: string[];
  text: string;
}

/** "Timer stoppen": the ringing one first; without any ringing, the timers that are running or paused. */
export function timerStopPlan(timers: KitchenTimer[], nowMs: number): StopPlan {
  if (timers.some((t) => isRinging(t, nowMs))) {
    return { acknowledgeRinging: true, removeIds: [], text: 'Okay, der Timer ist aus.' };
  }
  const live = timers.filter((t) => !isTimerFinished(t, nowMs));
  if (live.length === 0) return { acknowledgeRinging: false, removeIds: [], text: NONE };
  return {
    acknowledgeRinging: false,
    removeIds: live.map((t) => t.id),
    text: live.length === 1 ? 'Okay, Timer gestoppt.' : `Okay, ${live.length} Timer gestoppt.`,
  };
}

/** "Dein 5-Minuten-Timer ist abgelaufen." (one unit), otherwise "Dein Timer über 1 Minute 30 Sekunden ist abgelaufen." */
export function timerExpiredText(durationMs: number): string {
  const total = Math.max(1, Math.round(durationMs / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const units = [h > 0, m > 0, s > 0].filter(Boolean).length;
  if (units === 1) {
    const label = h > 0 ? `${h}-Stunden` : m > 0 ? `${m}-Minuten` : `${s}-Sekunden`;
    return `Dein ${label}-Timer ist abgelaufen.`;
  }
  return `Dein Timer über ${spokenDuration(total)} ist abgelaufen.`;
}

export interface ExpiryDeps {
  /** Pauses the radio at once and remembers that the assistant did it. */
  holdMediaPause: () => void;
  /** Silences the alarm loop of the kitchen timer (it would talk over the voice). */
  stopAlarm: () => void;
  canSpeak: () => boolean;
  /** Speaks the line and lets the media resume once, after the real end of the voice (`speakLine`). */
  speak: (text: string) => Promise<void>;
}

/**
 * A voice timer ran out: pause the media, say so, let the media come back. When nothing can speak on this device, the
 * kitchen alarm keeps ringing instead (it is the only signal then) and nothing is paused.
 */
export async function announceTimerExpiry(deps: ExpiryDeps, timer: Pick<KitchenTimer, 'durationMs'>): Promise<boolean> {
  if (!deps.canSpeak()) return false;
  deps.holdMediaPause();
  deps.stopAlarm();
  await deps.speak(timerExpiredText(timer.durationMs));
  return true;
}
