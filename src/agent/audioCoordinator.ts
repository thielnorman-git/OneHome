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
 * Speaking goes through Fully Kiosk's native TTS (`fully.textToSpeech`, Android wall display) or the Web Speech API
 * (real `end`/`error` events plus a net). Fully reports the end through `fully.bind('ttsUtteranceDone', …)`; where no
 * event arrives the duration is estimated generously from the text. Reaching the estimate never stops the voice.
 */
import { wakeLog } from './wakeWordDiagnostics';

export interface AudioCoordinatorDeps {
  /** Pauses the active source. True only if something was playing and is now paused. */
  pauseMedia: () => boolean;
  /** Resumes a paused session. True only if something was resumed. */
  resumeMedia: () => boolean;
}

interface FullyBridge {
  textToSpeech?: (text: string, locale?: string, engine?: string, queue?: boolean) => void;
  stopTextToSpeech?: () => void;
  bind?: (event: string, code: string) => void;
}

type TtsEvent = 'start' | 'done' | 'error';
/** The one listener of the utterance that is being spoken. */
let ttsListener: ((event: TtsEvent, id: string) => void) | null = null;
const boundBridges = new WeakSet<object>();

/** Fully runs the given code string in the page when the event happens; bound once per bridge. */
function bindTtsEvents(fully: FullyBridge): void {
  if (boundBridges.has(fully)) return;
  if (typeof fully.bind !== 'function') {
    wakeLog('tts_bind missing');
    return;
  }
  try {
    (globalThis as { __onehomeTts?: (event: TtsEvent, id: string) => void }).__onehomeTts = (event, id) => {
      wakeLog(`tts_${event} id=${id}`);
      ttsListener?.(event, id);
    };
    const events: Array<[string, TtsEvent]> = [
      ['ttsUtteranceStart', 'start'],
      ['ttsUtteranceDone', 'done'],
      ['ttsUtteranceError', 'error'],
    ];
    for (const [name, event] of events) {
      fully.bind(name, `window.__onehomeTts&&window.__onehomeTts('${event}','$id')`);
    }
    boundBridges.add(fully);
    wakeLog('tts_bind ok');
  } catch {
    wakeLog('tts_bind failed');
    /* no events: the estimate decides */
  }
}

/** Pause between the end of the speech and the media coming back (last syllable, echo). */
export const RESUME_GUARD_MS = 500;

/**
 * How long a text takes to speak, erring on the long side: start-up of the engine, 90 ms a character, pauses at
 * punctuation and extra time for digits ("10:30" is far longer spoken than written).
 */
export function estimateSpeechMs(text: string): number {
  const clean = text.trim();
  const count = (pattern: RegExp) => clean.match(pattern)?.length ?? 0;
  const ms =
    1_200 + clean.length * 90 + count(/[.!?;:](?=\s|$)/g) * 400 + count(/,(?=\s|$)/g) * 200 + count(/\d/g) * 150;
  return Math.min(90_000, Math.max(2_500, ms));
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
    ttsListener = null;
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
          bindTtsEvents(fully);
          const estimate = estimateSpeechMs(clean);
          // Only the utterance that started after this call may end it: a late event of a stopped one is ignored
          let id: string | null = null;
          ttsListener = (event, eventId) => {
            if (mine !== token) return;
            if (event === 'start') {
              if (id !== null) return;
              id = eventId;
              // The voice really runs: the estimate is only the net for a lost end event now
              clearSpeechTimer();
              speechTimer = setTimeout(() => {
                wakeLog('tts_done missing, net reached');
                resolve();
              }, estimate * 2 + 5_000);
            } else if (eventId === id) {
              resolve();
            }
          };
          speechTimer = setTimeout(() => {
            wakeLog('tts_no_event, estimate reached');
            resolve();
          }, estimate);
          fully.textToSpeech!(clean, fullyLocale(locale), '', false);
          return;
        } catch {
          clearSpeechTimer();
          ttsListener = null;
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
    ttsListener = null;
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
