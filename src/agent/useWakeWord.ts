import { useEffect, useRef, useState } from 'react';
import {
  createWakeWordController,
  type WakeWordController,
  type WakeWordPhase,
  type WakeWordState,
} from './wakeWord';
import { DEFAULT_THRESHOLD as DEFAULT_WAKE_THRESHOLD } from './openWakeWordAdapter';
import { resolveWakeWordFactory } from './wakeWordEngine';

export interface UseWakeWord {
  state: WakeWordState;
  /** The microphone is open and hears: show the "Ich höre" notice. */
  hearing: boolean;
}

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
      factory: resolveWakeWordFactory({ getThreshold: () => thresholdRef.current ?? DEFAULT_WAKE_THRESHOLD }),
      onWake: () => onWakeRef.current(),
      onState: setState,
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

  return { state, hearing: state === 'listening' };
}
