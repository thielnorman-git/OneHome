/**
 * Audio coordination for spoken agent answers.
 *
 * Speaking pauses whatever the media player plays, speaks through Fully Kiosk's native TTS
 * (`fully.textToSpeech`, Android wall display) or the Web Speech API, and resumes the media only
 * if this coordinator paused it itself (a user who paused earlier stays paused).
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

/** Fully Kiosk exposes no end event for its TTS; this estimate decides when the media resumes. */
export function estimateSpeechMs(text: string): number {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  return Math.min(60_000, Math.max(1_500, Math.round(words * 420) + 600));
}

function getFully(): FullyBridge | null {
  const fully = (globalThis as { fully?: FullyBridge }).fully;
  return fully && typeof fully.textToSpeech === 'function' ? fully : null;
}

export function canSpeak(): boolean {
  return Boolean(getFully()) || (typeof window !== 'undefined' && 'speechSynthesis' in window);
}

export interface AudioCoordinator {
  speak: (text: string, locale?: string) => Promise<void>;
  /** Stops speaking and resumes the media if it was paused by `speak`. */
  cancel: () => void;
  isSpeaking: () => boolean;
}

export function createAudioCoordinator(deps: AudioCoordinatorDeps): AudioCoordinator {
  let token = 0;
  let ownPause = false;
  let speaking = false;
  let finish: (() => void) | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const settle = (mine: number) => {
    if (mine !== token) return;
    if (timer) clearTimeout(timer);
    timer = null;
    speaking = false;
    finish = null;
    if (ownPause) {
      ownPause = false;
      deps.resumeMedia();
    }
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
    const mine = token;
    stopOutput();
    const done = finish;
    token += 1;
    if (timer) clearTimeout(timer);
    timer = null;
    speaking = false;
    finish = null;
    if (ownPause) {
      ownPause = false;
      deps.resumeMedia();
    }
    done?.();
    void mine;
  };

  const speak = async (text: string, locale = 'de-DE') => {
    const clean = text.trim();
    if (!clean || !canSpeak()) return;
    // A new answer replaces the one being spoken; the media stays paused in between
    const carriedPause = ownPause;
    if (speaking) {
      stopOutput();
      finish?.();
      if (timer) clearTimeout(timer);
    }
    token += 1;
    const mine = token;
    ownPause = carriedPause || deps.pauseMedia();
    speaking = true;

    await new Promise<void>((resolve) => {
      finish = resolve;
      const fully = getFully();
      if (fully) {
        try {
          fully.textToSpeech!(clean, locale, '', false);
          timer = setTimeout(resolve, estimateSpeechMs(clean));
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
        // Safety net: a browser that never fires `end` must not keep the media paused
        timer = setTimeout(resolve, estimateSpeechMs(clean) + 5_000);
      } catch {
        resolve();
      }
    });
    settle(mine);
  };

  return { speak, cancel, isSpeaking: () => speaking };
}
