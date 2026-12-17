import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  acknowledgeKitchenTimer,
  adjustKitchenTimer,
  createKitchenTimer,
  isTimerFinished,
  pauseKitchenTimer,
  reconcileKitchenTimers,
  resetKitchenTimer,
  resumeKitchenTimer,
  type KitchenTimer,
} from '@shared/kitchenTimer';

const STORAGE_KEY = 'oh-kitchen-timers-v1';
const SOUND_STORAGE_KEY = 'oh-kitchen-timer-sound-v1';

function loadStoredTimers(): KitchenTimer[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is KitchenTimer =>
        Boolean(item) &&
        typeof item === 'object' &&
        typeof item.id === 'string' &&
        typeof item.name === 'string' &&
        typeof item.durationMs === 'number' &&
        typeof item.remainingMs === 'number' &&
        (item.status === 'running' || item.status === 'paused' || item.status === 'finished') &&
        (item.endsAtMs === null || typeof item.endsAtMs === 'number') &&
        typeof item.createdAtMs === 'number'
    );
  } catch {
    return [];
  }
}

function loadSoundEnabled(): boolean {
  try {
    const raw = localStorage.getItem(SOUND_STORAGE_KEY);
    if (raw === '0' || raw === 'false') return false;
    return true;
  } catch {
    return true;
  }
}

type AudioContextCtor = typeof AudioContext;

function getAudioContextCtor(): AudioContextCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { AudioContext?: AudioContextCtor; webkitAudioContext?: AudioContextCtor };
  return w.AudioContext ?? w.webkitAudioContext ?? null;
}

export interface KitchenTimerContextValue {
  timers: KitchenTimer[];
  nowMs: number;
  soundEnabled: boolean;
  dialogOpen: boolean;
  activeCount: number;
  finishedCount: number;
  setDialogOpen: (open: boolean) => void;
  setSoundEnabled: (enabled: boolean) => void;
  unlockAudio: () => void;
  addTimer: (durationMs: number, name?: string) => void;
  pauseTimer: (id: string) => void;
  resumeTimer: (id: string) => void;
  toggleTimer: (id: string) => void;
  resetTimer: (id: string) => void;
  adjustTimer: (id: string, deltaMs: number) => void;
  removeTimer: (id: string) => void;
  acknowledgeTimer: (id: string) => void;
  acknowledgeAll: () => void;
}

const KitchenTimerContext = createContext<KitchenTimerContextValue | null>(null);

export function KitchenTimerProvider({ children }: { children: ReactNode }) {
  const [timers, setTimers] = useState<KitchenTimer[]>(() => {
    const now = Date.now();
    return reconcileKitchenTimers(loadStoredTimers(), now).timers;
  });
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [soundEnabled, setSoundEnabledState] = useState<boolean>(() => loadSoundEnabled());
  const [dialogOpen, setDialogOpen] = useState(false);

  const audioCtxRef = useRef<AudioContext | null>(null);
  const soundEnabledRef = useRef(soundEnabled);
  soundEnabledRef.current = soundEnabled;

  const ensureAudioContext = useCallback((): AudioContext | null => {
    try {
      if (audioCtxRef.current && audioCtxRef.current.state !== 'closed') {
        return audioCtxRef.current;
      }
      const Ctor = getAudioContextCtor();
      if (!Ctor) return null;
      const ctx = new Ctor();
      audioCtxRef.current = ctx;
      return ctx;
    } catch {
      return null;
    }
  }, []);

  const unlockAudio = useCallback(() => {
    try {
      const ctx = ensureAudioContext();
      if (ctx && ctx.state === 'suspended') {
        void ctx.resume().catch(() => {});
      }
    } catch {
      // Ignore autoplay/audio restriction errors silently
    }
  }, [ensureAudioContext]);

  const playChime = useCallback(() => {
    if (!soundEnabledRef.current) return;
    try {
      const ctx = ensureAudioContext();
      if (!ctx) return;
      const startTones = () => {
        try {
          const base = ctx.currentTime + 0.02;
          const freqs = [880, 1174.66, 880];
          freqs.forEach((freq, idx) => {
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();
            osc.type = 'sine';
            osc.frequency.setValueAtTime(freq, base + idx * 0.18);
            gain.gain.setValueAtTime(0.0001, base + idx * 0.18);
            gain.gain.exponentialRampToValueAtTime(0.18, base + idx * 0.18 + 0.02);
            gain.gain.exponentialRampToValueAtTime(0.0001, base + idx * 0.18 + 0.16);
            osc.connect(gain);
            gain.connect(ctx.destination);
            osc.start(base + idx * 0.18);
            osc.stop(base + idx * 0.18 + 0.17);
          });
        } catch {
          // Ignore synthesis errors
        }
      };
      if (ctx.state === 'suspended') {
        void ctx.resume().then(startTones).catch(() => {});
      } else {
        startTones();
      }
    } catch {
      // Ignore autoplay block or missing AudioContext
    }
  }, [ensureAudioContext]);

  // Persist timers whenever they change
  useEffect(() => {
    try {
      if (timers.length === 0) localStorage.removeItem(STORAGE_KEY);
      else localStorage.setItem(STORAGE_KEY, JSON.stringify(timers));
    } catch {
      // Ignore quota/storage errors
    }
  }, [timers]);

  const setSoundEnabled = useCallback(
    (enabled: boolean) => {
      setSoundEnabledState(enabled);
      if (enabled) unlockAudio();
      try {
        localStorage.setItem(SOUND_STORAGE_KEY, enabled ? '1' : '0');
      } catch {
        // Ignore storage errors
      }
    },
    [unlockAudio]
  );

  const hasRunning = useMemo(() => timers.some((t) => t.status === 'running'), [timers]);

  // Tick every 250 ms while at least one timer is running
  useEffect(() => {
    if (!hasRunning) return;
    const tick = () => {
      const now = Date.now();
      setNowMs(now);
      setTimers((prev) => {
        const res = reconcileKitchenTimers(prev, now);
        if (res.newlyFinishedIds.length > 0) {
          playChime();
        }
        return res.timers;
      });
    };
    tick();
    const id = window.setInterval(tick, 250);
    return () => window.clearInterval(id);
  }, [hasRunning, playChime]);

  // Re-sync when the tab becomes visible again
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState !== 'visible') return;
      const now = Date.now();
      setNowMs(now);
      setTimers((prev) => {
        const res = reconcileKitchenTimers(prev, now);
        if (res.newlyFinishedIds.length > 0) playChime();
        return res.timers;
      });
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [playChime]);

  const addTimer = useCallback(
    (durationMs: number, name?: string) => {
      unlockAudio();
      const now = Date.now();
      setNowMs(now);
      setTimers((prev) => [...prev, createKitchenTimer(durationMs, name, now)]);
    },
    [unlockAudio]
  );

  const pauseTimer = useCallback((id: string) => {
    const now = Date.now();
    setNowMs(now);
    setTimers((prev) => prev.map((t) => (t.id === id ? pauseKitchenTimer(t, now) : t)));
  }, []);

  const resumeTimer = useCallback(
    (id: string) => {
      unlockAudio();
      const now = Date.now();
      setNowMs(now);
      setTimers((prev) => prev.map((t) => (t.id === id ? resumeKitchenTimer(t, now) : t)));
    },
    [unlockAudio]
  );

  const toggleTimer = useCallback(
    (id: string) => {
      unlockAudio();
      const now = Date.now();
      setNowMs(now);
      setTimers((prev) =>
        prev.map((t) => {
          if (t.id !== id) return t;
          return t.status === 'running' ? pauseKitchenTimer(t, now) : resumeKitchenTimer(t, now);
        })
      );
    },
    [unlockAudio]
  );

  const resetTimer = useCallback((id: string) => {
    setTimers((prev) => prev.map((t) => (t.id === id ? resetKitchenTimer(t) : t)));
  }, []);

  const adjustTimer = useCallback(
    (id: string, deltaMs: number) => {
      if (deltaMs > 0) unlockAudio();
      const now = Date.now();
      setNowMs(now);
      setTimers((prev) => prev.map((t) => (t.id === id ? adjustKitchenTimer(t, deltaMs, now) : t)));
    },
    [unlockAudio]
  );

  const removeTimer = useCallback((id: string) => {
    setTimers((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const acknowledgeTimer = useCallback((id: string) => {
    setTimers((prev) => prev.map((t) => (t.id === id ? acknowledgeKitchenTimer(t) : t)));
  }, []);

  const acknowledgeAll = useCallback(() => {
    setTimers((prev) => prev.map((t) => acknowledgeKitchenTimer(t)));
  }, []);

  const finishedCount = useMemo(
    () => timers.filter((t) => isTimerFinished(t, nowMs) && !t.acknowledged).length,
    [timers, nowMs]
  );

  const value = useMemo<KitchenTimerContextValue>(
    () => ({
      timers,
      nowMs,
      soundEnabled,
      dialogOpen,
      activeCount: timers.length,
      finishedCount,
      setDialogOpen,
      setSoundEnabled,
      unlockAudio,
      addTimer,
      pauseTimer,
      resumeTimer,
      toggleTimer,
      resetTimer,
      adjustTimer,
      removeTimer,
      acknowledgeTimer,
      acknowledgeAll,
    }),
    [
      timers,
      nowMs,
      soundEnabled,
      dialogOpen,
      finishedCount,
      setSoundEnabled,
      unlockAudio,
      addTimer,
      pauseTimer,
      resumeTimer,
      toggleTimer,
      resetTimer,
      adjustTimer,
      removeTimer,
      acknowledgeTimer,
      acknowledgeAll,
    ]
  );

  return <KitchenTimerContext.Provider value={value}>{children}</KitchenTimerContext.Provider>;
}

export function useKitchenTimers(): KitchenTimerContextValue {
  const ctx = useContext(KitchenTimerContext);
  if (!ctx) throw new Error('useKitchenTimers must be used inside KitchenTimerProvider');
  return ctx;
}
