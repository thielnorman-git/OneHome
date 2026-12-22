import { useCallback, useEffect, useRef, useState } from 'react';
import {
  createWakeWordController,
  type WakeWordController,
  type WakeWordPhase,
  type WakeWordState,
  type WakeWordStep,
} from './wakeWord';
import { DEFAULT_THRESHOLD as DEFAULT_WAKE_THRESHOLD } from './openWakeWordAdapter';
import { readWakeDebug, wakeLog } from './wakeWordDiagnostics';
import { resolveWakeWordFactory } from './wakeWordEngine';

export interface UseWakeWord {
  state: WakeWordState;
  /** The microphone is open and the detector scores: show the "Ich höre" notice. */
  hearing: boolean;
  /** Frees the microphone synchronously (inside a tap). */
  release: () => void;
  /** The following are for the diagnosis only. */
  visible: boolean;
  step: WakeWordStep | null;
  error: unknown;
  /** The start takes so long that something is waiting or hanging. */
  stuck: boolean;
}

const STUCK_AFTER_MS = 10_000;

/**
 * Connects the wake-word controller to the assistant. `allowed` already contains every reason to stay silent
 * (setting, wall display, screen dark, agent off, microphone refused); the tab being hidden is added here.
 * A hit runs `onWake`, which is the same function as a tap on the trigger.
 */
export function useWakeWord(input: {
  allowed: boolean;
  phase: WakeWordPhase;
  onWake: () => void;
  /** Detector threshold of the admin setting; read for every audio chunk. */
  threshold?: number;
}): UseWakeWord {
  const [state, setState] = useState<WakeWordState>('off');
  const [visible, setVisible] = useState(() => typeof document === 'undefined' || document.visibilityState === 'visible');
  const [step, setStep] = useState<WakeWordStep | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [stuck, setStuck] = useState(false);
  const [ready, setReady] = useState(false);
  const onWakeRef = useRef(input.onWake);
  onWakeRef.current = input.onWake;
  const thresholdRef = useRef(input.threshold);
  thresholdRef.current = input.threshold;

  const controllerRef = useRef<WakeWordController | null>(null);
  const inputRef = useRef({ enabled: false, phase: input.phase });
  inputRef.current = { enabled: input.allowed && visible, phase: input.phase };

  // Created in an effect (not during render): a disposed controller must never be reused, e.g. by StrictMode remounts
  useEffect(() => {
    const c = createWakeWordController({
      factory: resolveWakeWordFactory({
        getThreshold: () => thresholdRef.current ?? DEFAULT_WAKE_THRESHOLD,
        debug: readWakeDebug(),
      }),
      onWake: () => {
        wakeLog('triggered');
        onWakeRef.current();
      },
      onState: (next) => {
        wakeLog(next === 'starting' ? 'detector=rearming' : `detector=${next}`);
        if (next === 'listening' || next === 'off') setError(null);
        // Every stop needs a new run-up; the detector may report ready before its start has resolved
        if (next !== 'listening') setReady(false);
        setState(next);
      },
      onReady: () => {
        wakeLog('detector=ready');
        setReady(true);
      },
      onStep: setStep,
      onError: (e) => {
        console.warn('[wake-word] start or microphone failed:', e);
        setError(e);
      },
    });
    controllerRef.current = c;
    c.update(inputRef.current);
    return () => {
      c.dispose();
      controllerRef.current = null;
    };
  }, []);

  useEffect(() => {
    const onVisibility = () => setVisible(document.visibilityState === 'visible');
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  useEffect(() => {
    controllerRef.current?.update({ enabled: input.allowed && visible, phase: input.phase });
  }, [input.allowed, input.phase, visible]);

  useEffect(() => {
    setStuck(false);
    if (state !== 'starting') return;
    const timer = setTimeout(() => setStuck(true), STUCK_AFTER_MS);
    return () => clearTimeout(timer);
  }, [state]);

  const release = useCallback(() => controllerRef.current?.release(), []);

  return { state, hearing: state === 'listening' && ready, release, visible, step, error, stuck };
}
