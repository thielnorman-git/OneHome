/**
 * What a failure of the speech recognizer means, and how long a request may take. Pure, so it can be tested.
 */

/** `silent`: nothing happened. `denied`/`unsupported`: stays until a reload. `transient`: the next try may work. */
export type RecognitionErrorKind = 'silent' | 'denied' | 'unsupported' | 'transient';

export function classifyRecognitionError(error: string | undefined): RecognitionErrorKind {
  if (error === 'no-speech' || error === 'aborted') return 'silent';
  if (error === 'not-allowed' || error === 'service-not-allowed') return 'denied';
  if (error === 'language-not-supported') return 'unsupported';
  return 'transient';
}

export function recognitionErrorText(error: string | undefined): string {
  if (error === 'network') return 'Spracherkennung ohne Netz. Bitte nochmal versuchen.';
  if (error === 'audio-capture') return 'Das Mikrofon war nicht frei. Bitte nochmal versuchen.';
  return 'Die Spracherkennung hat nicht geklappt. Bitte nochmal versuchen.';
}

/** After this many failures in a row the microphone pauses (one-line field), for longer each time. */
export const RECOGNITION_LOCK_AFTER = 3;
export const RECOGNITION_LOCK_PAUSES_MS = [30_000, 120_000, 300_000];

export interface RecognitionFailures {
  /** Counts one transient failure; returns how long to pause the microphone, or `null` to stay ready. */
  fail: () => number | null;
  /** The microphone and the recognizer work again. */
  ok: () => void;
}

export function createRecognitionFailures(): RecognitionFailures {
  let inRow = 0;
  let locks = 0;
  return {
    fail() {
      inRow += 1;
      if (inRow < RECOGNITION_LOCK_AFTER) return null;
      inRow = 0;
      const pause = RECOGNITION_LOCK_PAUSES_MS[Math.min(locks, RECOGNITION_LOCK_PAUSES_MS.length - 1)];
      locks += 1;
      return pause;
    },
    ok() {
      inRow = 0;
      locks = 0;
    },
  };
}

/** A recognizer that hears for this long without a result is stopped. */
export const LISTEN_TIMEOUT_MS = 15_000;
/** A recognizer that does not report its end after `stop()` is aborted and treated as ended. */
export const STOP_GUARD_MS = 2_000;
/**
 * Generous against the default model timeouts (8 s and 6 s, web search 4 s, a search turn asks the model twice).
 * Admin timeouts of up to 60 s per stage can exceed it, so a timeout never means "not done".
 */
export const AGENT_REPLY_TIMEOUT_MS = 45_000;

/** Runs `task` with a signal that aborts after `ms`; `timedOut` tells whether that is why it failed. */
export async function withDeadline<T>(
  ms: number,
  task: (signal: AbortSignal) => Promise<T>
): Promise<{ timedOut: false; value: T } | { timedOut: true }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    const value = await task(controller.signal);
    return controller.signal.aborted ? { timedOut: true } : { timedOut: false, value };
  } catch (error) {
    if (controller.signal.aborted) return { timedOut: true };
    throw error;
  } finally {
    clearTimeout(timer);
  }
}
