/**
 * Wake word ("Hey OneHome"): the engine-independent part. A detector is anything that listens to the microphone
 * on the device and says "heard it"; this file decides WHEN it may listen and what a hit does.
 *
 * Rules:
 * - It listens only while the assistant is idle (a hit starts a turn, like a tap). During listening, thinking and
 *   speaking it is stopped: the recognizer needs the microphone for itself, and an open microphone disturbed the voice
 *   of the wall display. A spoken answer is interrupted by a tap.
 * - On a hit the detector is stopped before the callback runs (the microphone is free for the recognizer at once),
 *   and it stays stopped for a short hold-off, so one word never fires twice.
 * - A detector that cannot start (no model, no microphone) is retried a few times with a growing pause, then the
 *   controller gives up with state `error` until the setting is toggled or `retry()` is called. No endless loop.
 * - Switching off (setting, sleep mode, hidden tab, another device) stops the detector at once.
 */

export type WakeWordPhase = 'idle' | 'listening' | 'thinking' | 'speaking';

export type WakeWordState =
  /** Not wanted here (setting off, not the wall display, screen dark, tab hidden, agent off). */
  | 'off'
  /** Wanted, but the assistant is busy with the microphone itself or thinking. */
  | 'suspended'
  | 'starting'
  /** The microphone is open and the detector hears. This is the state the "Ich höre" notice shows. */
  | 'listening'
  /** Wanted, but this build has no model for the word (the engine factory returned nothing). */
  | 'no_model'
  /** The detector failed repeatedly (microphone refused, busy, engine error). */
  | 'error';

/** What an engine implements. `start` opens the microphone and rejects when it cannot; `stop` releases it at once. */
export interface WakeWordDetector {
  start(): Promise<void>;
  stop(): void;
}

export interface WakeWordCallbacks {
  /** The word was heard. */
  onWake(): void;
  /** The microphone or the engine failed after a successful start (e.g. the track ended). */
  onFailure(error: unknown): void;
  /** The detector scores from now on (it needs a run-up after every start). */
  onReady?(): void;
  /** Where the start currently is (diagnosis only: a start that hangs names its step). */
  onStep?(step: WakeWordStep): void;
}

export type WakeWordStep = 'models' | 'runtime' | 'session' | 'mic' | 'audio_context' | 'worklet' | 'waiting_for_touch';

export type WakeWordErrorCode = 'unsupported' | 'wasm_error' | 'mic_error' | 'audio_error' | 'too_slow';

/** A failure of the engine with the kind of place it happened; for the controller it is any other error. */
export class WakeWordError extends Error {
  readonly code: WakeWordErrorCode;
  constructor(code: WakeWordErrorCode, cause: unknown) {
    super(cause instanceof Error ? `${cause.name}: ${cause.message}` : String(cause));
    this.name = 'WakeWordError';
    this.code = code;
  }
}

/**
 * start() rejects with this when the model files of the engine are not there. That is not a fault to retry:
 * the controller goes to 
o_model at once and stays there until it is switched off and on again.
 */
export class WakeWordNoModelError extends Error {
  constructor(message = 'Wake word model files are missing') {
    super(message);
    this.name = 'WakeWordNoModelError';
  }
}

/** Builds a detector, or returns `null` when there is no engine or model for the word. */
export type WakeWordDetectorFactory = (callbacks: WakeWordCallbacks) => WakeWordDetector | null;

export const WAKE_WORD_HOLD_OFF_MS = 2000;
export const WAKE_WORD_MAX_FAILURES = 3;
export const WAKE_WORD_RETRY_BASE_MS = 1500;
/** After a stop caused by a phase change, the microphone is reopened only after this pause (the recognizer lets go first). */
export const WAKE_WORD_RESTART_DELAY_MS = 400;
/** After `release()` the detector comes back on its own when no turn started meanwhile. */
export const WAKE_WORD_RELEASE_REARM_MS = 1000;

export interface WakeWordInput {
  /** The word is allowed here: agent on, setting on, wall display, screen on, tab visible. */
  enabled: boolean;
  phase: WakeWordPhase;
}

export interface WakeWordController {
  update(input: WakeWordInput): void;
  /** Gives a controller in state `error` another round of attempts. */
  retry(): void;
  /** Frees the microphone at once (a tap is about to start the recognizer), before the phase changes. */
  release(): void;
  state(): WakeWordState;
  dispose(): void;
}

export interface WakeWordControllerOptions {
  factory: WakeWordDetectorFactory;
  /** A hit while idle. The detector is already stopped when this runs. */
  onWake(): void;
  onState?(state: WakeWordState): void;
  onReady?(): void;
  /** Every failure, including the ones that are retried (diagnosis only). */
  onError?(error: unknown): void;
  onStep?(step: WakeWordStep): void;
  now?(): number;
  setTimer?(fn: () => void, ms: number): unknown;
  clearTimer?(handle: unknown): void;
}

export function createWakeWordController(options: WakeWordControllerOptions): WakeWordController {
  const now = options.now ?? (() => Date.now());
  const setTimer = options.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimer = options.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>));

  let input: WakeWordInput = { enabled: false, phase: 'idle' };
  let state: WakeWordState = 'off';
  let detector: WakeWordDetector | null = null;
  /** Every start gets a number; a stale start that finishes late must not touch the current state. */
  let run = 0;
  let failures = 0;
  let holdUntil = 0;
  let timer: unknown = null;
  let disposed = false;

  const setState = (next: WakeWordState) => {
    if (state === next) return;
    state = next;
    options.onState?.(next);
  };
  const clearPending = () => {
    if (timer !== null) clearTimer(timer);
    timer = null;
  };
  const wanted = () => input.enabled && input.phase === 'idle';

  const stopDetector = () => {
    run += 1;
    const d = detector;
    detector = null;
    try {
      d?.stop();
    } catch {
      /* a failing stop must not keep the microphone state stuck */
    }
  };

  /** Starts the detector after ms, but only if it is still wanted by then (and nothing runs already). */
  const scheduleStart = (ms: number) => {
    clearPending();
    timer = setTimer(() => {
      timer = null;
      if (disposed || detector || !wanted() || state === 'error' || state === 'no_model') return;
      if (now() < holdUntil) {
        reconcile();
        return;
      }
      begin();
    }, ms);
  };

  const fail = (error: unknown) => {
    stopDetector();
    options.onError?.(error);
    if (error instanceof WakeWordNoModelError) {
      setState('no_model');
      return;
    }
    failures += 1;
    if (failures >= WAKE_WORD_MAX_FAILURES) {
      setState('error');
      return;
    }
    setState('starting');
    scheduleStart(WAKE_WORD_RETRY_BASE_MS * failures);
  };

  const begin = () => {
    const mine = ++run;
    const created = options.factory({
      onWake: () => {
        // Only a running detector counts; a late event of a stopped one is ignored
        if (mine !== run || state !== 'listening' || now() < holdUntil) return;
        // The microphone is released BEFORE the callback: the recognizer starts inside it
        stopDetector();
        holdUntil = now() + WAKE_WORD_HOLD_OFF_MS;
        setState('suspended');
        scheduleStart(WAKE_WORD_HOLD_OFF_MS);
        options.onWake();
      },
      onFailure: (error) => {
        if (mine === run) fail(error);
      },
      onReady: () => {
        if (mine === run) options.onReady?.();
      },
      onStep: (step) => {
        if (mine === run) options.onStep?.(step);
      },
    });
    if (!created) {
      setState('no_model');
      return;
    }
    detector = created;
    setState('starting');
    created.start().then(
      () => {
        if (mine !== run || disposed) return;
        failures = 0;
        setState('listening');
      },
      (error) => {
        if (mine === run) fail(error);
      }
    );
  };

  function reconcile() {
    if (disposed) return;
    if (!input.enabled) {
      clearPending();
      stopDetector();
      failures = 0;
      setState('off');
      return;
    }
    if (!wanted()) {
      clearPending();
      stopDetector();
      setState(state === 'error' || state === 'no_model' ? state : 'suspended');
      return;
    }
    if (state === 'error' || state === 'no_model') return;
    // Running, or a start is already scheduled
    if (detector || timer !== null) return;
    const wait = Math.max(holdUntil - now(), 0) + (state === 'suspended' ? WAKE_WORD_RESTART_DELAY_MS : 0);
    if (wait > 0) {
      // The recognizer (or the voice) lets go of the audio device first
      scheduleStart(wait);
      return;
    }
    begin();
  }

  return {
    update(next) {
      const wasEnabled = input.enabled;
      input = next;
      if (next.enabled && !wasEnabled) {
        // A fresh start (setting turned on, device became eligible): earlier failures do not count any more
        failures = 0;
        if (state === 'error' || state === 'no_model') state = 'off';
      }
      reconcile();
    },
    retry() {
      if (state !== 'error') return;
      failures = 0;
      state = 'off';
      options.onState?.('off');
      reconcile();
    },
    release() {
      if (disposed || !input.enabled || state === 'error' || state === 'no_model') return;
      clearPending();
      stopDetector();
      setState('suspended');
      scheduleStart(WAKE_WORD_RELEASE_REARM_MS);
    },
    state: () => state,
    dispose() {
      disposed = true;
      clearPending();
      stopDetector();
      setState('off');
    },
  };
}
