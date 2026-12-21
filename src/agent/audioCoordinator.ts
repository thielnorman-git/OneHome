/**
 * Audio coordination for the spoken agent.
 *
 * One turn (listening, thinking, speaking) holds the media pause as a whole:
 *   - `holdMediaPause()` pauses the active source at once, before the microphone opens, and remembers that this
 *     coordinator did it (`pausedByAgent`). A user who had paused earlier stays paused.
 *   - Nothing resumes between the phases. `releaseMediaPause()` resumes exactly once, after a short guard buffer
 *     (so the last syllable and the room echo are gone), or at once when the user aborts the turn.
 *   - `overrideMedia()` drops the claim when the agent itself starts a station or pauses/resumes the media: the old
 *     source must not overwrite the new state when the turn ends.
 * Speaking goes through Fully Kiosk's native TTS (`fully.textToSpeech`, Android wall display, no end event, so the
 * duration is estimated conservatively from the text) or the Web Speech API (real `end`/`error` events plus a net).
 */

export interface AudioCoordinatorDeps {
  /** Pauses the active source. True only if something was playing and is now paused. */
  pauseMedia: () => boolean;
  /** Resumes a paused session. True only if something was resumed. */
  resumeMedia: () => boolean;
}

interface FullyBridge {
  textToSpeech?: (text: string, locale?: string, engine?: string, queue?: boolean) => void;
  stopTextToSpeech?: () => void;
}

/** Pause between the end of the speech and the media coming back (last syllable, echo). */
export const RESUME_GUARD_MS = 500;

/**
 * Fully Kiosk exposes no end event for its TTS; this estimate decides when the speech counts as over, so it errs
 * on the long side: at least 2 s, otherwise 75 ms per character.
 */
export function estimateSpeechMs(text: string): number {
  return Math.min(90_000, Math.max(2_000, Math.round(text.trim().length * 75)));
}

/**
 * Fully Kiosk takes the Android locale spelling (`de_DE`); with a BCP-47 tag (`de-DE`) it shows
 * "TTS failed or locale not available" on the wall display and stays silent. The browser voice keeps `de-DE`.
 */
export function fullyLocale(tag: string): string {
  return tag.replace('-', '_');
}

function getFully(): FullyBridge | null {
  const fully = (globalThis as { fully?: FullyBridge }).fully;
  return fully && typeof fully.textToSpeech === 'function' ? fully : null;
}

export function canSpeak(): boolean {
  return Boolean(getFully()) || (typeof window !== 'undefined' && 'speechSynthesis' in window);
}

let speechUnlocked = false;

/**
 * iOS Safari only lets speechSynthesis speak after the page itself started a (silent) utterance inside a tap.
 * The answer is spoken after a server round trip, long after the tap, and would stay mute. Call this synchronously
 * from the tap (or the send button); it runs once per page and does nothing on Fully (native voice) or without Web Speech.
 */
export function unlockSpeech(): void {
  if (speechUnlocked || getFully() || typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  // Outside a tap (the follow-up window) the unlock would fail silently and then never be tried again
  const activation = (globalThis as { navigator?: { userActivation?: { isActive: boolean } } }).navigator?.userActivation;
  if (activation && !activation.isActive) return;
  try {
    const u = new SpeechSynthesisUtterance(' ');
    u.volume = 0;
    window.speechSynthesis.speak(u);
    speechUnlocked = true;
  } catch {
    /* no Web Speech here: nothing to unlock */
  }
}

/** Tests only. */
export function resetSpeechUnlockForTests(): void {
  speechUnlocked = false;
}

export interface AudioCoordinator {
  /** Begins (or continues) a turn: pauses the media now. Synchronous, so it runs inside the user's tap. */
  holdMediaPause: () => void;
  /** Ends the turn: resumes what this coordinator paused, once, after the guard buffer (`immediate`: at once). */
  releaseMediaPause: (options?: { immediate?: boolean }) => void;
  /** The agent changes the media itself: the earlier pause must not be undone any more. */
  overrideMedia: () => void;
  /** Speaks; the media stays paused. Resolves when the speech is over (or was cut). Never rejects. */
  speak: (text: string, locale?: string) => Promise<void>;
  /** Stops the voice only; the turn (and the pause) goes on until `releaseMediaPause`. */
  cancel: () => void;
  /** Stops the voice and ends the turn at once (second tap, agent switched off). */
  abortTurn: () => void;
  isSpeaking: () => boolean;
  isTurnActive: () => boolean;
}

export function createAudioCoordinator(deps: AudioCoordinatorDeps): AudioCoordinator {
  let token = 0;
  let turnActive = false;
  let pausedByAgent = false;
  let speaking = false;
  let finish: (() => void) | null = null;
  let speechTimer: ReturnType<typeof setTimeout> | null = null;
  let releaseTimer: ReturnType<typeof setTimeout> | null = null;

  const clearSpeechTimer = () => {
    if (speechTimer) clearTimeout(speechTimer);
    speechTimer = null;
  };
  const clearReleaseTimer = () => {
    if (releaseTimer) clearTimeout(releaseTimer);
    releaseTimer = null;
  };

  const holdMediaPause = () => {
    // A new turn inside the guard buffer takes the pending resume back: the media never flickers on
    clearReleaseTimer();
    if (turnActive) return;
    turnActive = true;
    pausedByAgent = deps.pauseMedia();
  };

  const releaseMediaPause = (options: { immediate?: boolean } = {}) => {
    if (!turnActive) return;
    clearReleaseTimer();
    const run = () => {
      releaseTimer = null;
      turnActive = false;
      if (pausedByAgent) {
        pausedByAgent = false;
        deps.resumeMedia();
      }
    };
    if (options.immediate) run();
    else releaseTimer = setTimeout(run, RESUME_GUARD_MS);
  };

  const overrideMedia = () => {
    pausedByAgent = false;
  };

  const stopOutput = () => {
    try {
      getFully()?.stopTextToSpeech?.();
    } catch {
      /* the bridge is optional */
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) window.speechSynthesis.cancel();
  };

  const cancel = () => {
    stopOutput();
    const done = finish;
    token += 1;
    clearSpeechTimer();
    speaking = false;
    finish = null;
    done?.();
  };

  const abortTurn = () => {
    cancel();
    releaseMediaPause({ immediate: true });
  };

  const speak = async (text: string, locale = 'de-DE') => {
    const clean = text.trim();
    if (!clean || !canSpeak()) return;
    // A new answer replaces the one being spoken; the media stays paused in between
    if (speaking) {
      stopOutput();
      clearSpeechTimer();
      finish?.();
    }
    token += 1;
    const mine = token;
    holdMediaPause();
    speaking = true;

    await new Promise<void>((resolve) => {
      finish = resolve;
      const fully = getFully();
      if (fully) {
        try {
          fully.textToSpeech!(clean, fullyLocale(locale), '', false);
          speechTimer = setTimeout(resolve, estimateSpeechMs(clean));
          return;
        } catch {
          /* fall through to the browser voice */
        }
      }
      try {
        const utterance = new SpeechSynthesisUtterance(clean);
        utterance.lang = locale;
        utterance.onend = () => resolve();
        utterance.onerror = () => resolve();
        window.speechSynthesis.cancel();
        window.speechSynthesis.speak(utterance);
        // Safety net: a browser that never fires `end` must not keep the media paused for ever
        speechTimer = setTimeout(resolve, estimateSpeechMs(clean) + 5_000);
      } catch {
        resolve();
      }
    });
    if (mine !== token) return;
    clearSpeechTimer();
    speaking = false;
    finish = null;
  };

  return {
    holdMediaPause,
    releaseMediaPause,
    overrideMedia,
    speak,
    cancel,
    abortTurn,
    isSpeaking: () => speaking,
    isTurnActive: () => turnActive,
  };
}
