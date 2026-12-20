import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  acknowledgeKitchenTimer,
  adjustKitchenTimer,
  createKitchenTimer,
  getKitchenTimerTone,
  isTimerFinished,
  normalizeTimerSoundSettings,
  pauseKitchenTimer,
  reconcileKitchenTimers,
  resetKitchenTimer,
  resumeKitchenTimer,
  volumeToGain,
  type KitchenTimer,
  type KitchenTimerSoundSettings,
  type KitchenTimerToneId,
} from '@shared/kitchenTimer';

const STORAGE_KEY = 'oh-kitchen-timers-v1';
const LEGACY_SOUND_STORAGE_KEY = 'oh-kitchen-timer-sound-v1';
const SOUND_SETTINGS_STORAGE_KEY = 'oh-kitchen-timer-sound-settings-v1';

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

function loadSoundSettings(): KitchenTimerSoundSettings {
  try {
    const raw = localStorage.getItem(SOUND_SETTINGS_STORAGE_KEY);
    if (raw) {
      return normalizeTimerSoundSettings(JSON.parse(raw));
    }
    const legacy = localStorage.getItem(LEGACY_SOUND_STORAGE_KEY);
    if (legacy === '0' || legacy === 'false') {
      return normalizeTimerSoundSettings({ enabled: false });
    }
    return normalizeTimerSoundSettings(undefined);
  } catch {
    return normalizeTimerSoundSettings(undefined);
  }
}

type AudioContextCtor = typeof AudioContext;

function getAudioContextCtor(): AudioContextCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { AudioContext?: AudioContextCtor; webkitAudioContext?: AudioContextCtor };
  return w.AudioContext ?? w.webkitAudioContext ?? null;
}

interface ToneNote {
  offsetSec: number;
  durationSec: number;
  freq: number;
  type: OscillatorType;
  /** Relative gain multiplier (0..1) applied on top of master gain. */
  level?: number;
  /** Optional glide target frequency at end of note. */
  freqEnd?: number;
  /** Optional exponential release (bell-like decay). */
  softDecay?: boolean;
}

function buildToneNotes(tone: KitchenTimerToneId): ToneNote[] {
  switch (tone) {
    case 'bell':
      return [
        // Warm chord chime with harmonic overtones
        { offsetSec: 0.0, durationSec: 0.95, freq: 523.25, type: 'sine', level: 0.85, softDecay: true },
        { offsetSec: 0.0, durationSec: 0.7, freq: 1046.5, type: 'sine', level: 0.35, softDecay: true },
        { offsetSec: 0.22, durationSec: 1.05, freq: 659.25, type: 'sine', level: 0.8, softDecay: true },
        { offsetSec: 0.22, durationSec: 0.75, freq: 1318.51, type: 'sine', level: 0.28, softDecay: true },
        { offsetSec: 0.44, durationSec: 1.15, freq: 783.99, type: 'sine', level: 0.9, softDecay: true },
      ];
    case 'double':
      return [
        { offsetSec: 0.0, durationSec: 0.16, freq: 987.77, type: 'triangle', level: 1.0 },
        { offsetSec: 0.18, durationSec: 0.2, freq: 1318.51, type: 'triangle', level: 1.0 },
        { offsetSec: 0.5, durationSec: 0.16, freq: 987.77, type: 'triangle', level: 1.0 },
        { offsetSec: 0.68, durationSec: 0.24, freq: 1318.51, type: 'triangle', level: 1.0 },
      ];
    case 'melody':
      return [
        { offsetSec: 0.0, durationSec: 0.18, freq: 523.25, type: 'triangle', level: 0.8 },
        { offsetSec: 0.19, durationSec: 0.18, freq: 659.25, type: 'triangle', level: 0.85 },
        { offsetSec: 0.38, durationSec: 0.18, freq: 783.99, type: 'triangle', level: 0.9 },
        { offsetSec: 0.57, durationSec: 0.45, freq: 1046.5, type: 'sine', level: 0.95, softDecay: true },
        { offsetSec: 0.57, durationSec: 0.45, freq: 523.25, type: 'sine', level: 0.4, softDecay: true },
      ];
    case 'digital':
      return [
        { offsetSec: 0.0, durationSec: 0.09, freq: 1760, type: 'square', level: 0.48 },
        { offsetSec: 0.13, durationSec: 0.09, freq: 1760, type: 'square', level: 0.48 },
        { offsetSec: 0.26, durationSec: 0.09, freq: 1760, type: 'square', level: 0.48 },
        { offsetSec: 0.39, durationSec: 0.14, freq: 2093, type: 'square', level: 0.52 },
      ];
    case 'classic':
    default:
      return [
        { offsetSec: 0.0, durationSec: 0.13, freq: 1000, type: 'sine', level: 0.95 },
        { offsetSec: 0.2, durationSec: 0.13, freq: 1000, type: 'sine', level: 0.95 },
        { offsetSec: 0.4, durationSec: 0.13, freq: 1000, type: 'sine', level: 0.95 },
        { offsetSec: 0.6, durationSec: 0.24, freq: 1000, type: 'sine', level: 1.0 },
      ];
  }
}

export interface KitchenTimerContextValue {
  timers: KitchenTimer[];
  nowMs: number;
  soundEnabled: boolean;
  soundSettings: KitchenTimerSoundSettings;
  isRinging: boolean;
  dialogOpen: boolean;
  activeCount: number;
  finishedCount: number;
  setDialogOpen: (open: boolean) => void;
  setSoundEnabled: (enabled: boolean) => void;
  updateSoundSettings: (patch: Partial<KitchenTimerSoundSettings>) => void;
  previewTone: (tone?: KitchenTimerToneId) => void;
  stopAlarm: () => void;
  unlockAudio: () => void;
  /** Starts a timer and returns its id. */
  addTimer: (durationMs: number, name?: string) => string;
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
  const [soundSettings, setSoundSettings] = useState<KitchenTimerSoundSettings>(() => loadSoundSettings());
  const [isRinging, setIsRinging] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);

  const audioCtxRef = useRef<AudioContext | null>(null);
  const soundSettingsRef = useRef(soundSettings);
  soundSettingsRef.current = soundSettings;

  // Single global alarm loop & active oscillator registry (prevents overlapping loops and enables instant stop)
  const alarmIntervalRef = useRef<number | null>(null);
  const alarmStopTimeoutRef = useRef<number | null>(null);
  const activeNodesRef = useRef<Set<{ osc: OscillatorNode; gain: GainNode }>>(new Set());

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

  const silenceActiveNodes = useCallback(() => {
    const ctx = audioCtxRef.current;
    const now = ctx ? ctx.currentTime : 0;
    for (const entry of activeNodesRef.current) {
      try {
        entry.gain.gain.cancelScheduledValues(now);
        entry.gain.gain.setTargetAtTime(0.0001, now, 0.01);
        entry.osc.stop(now + 0.03);
      } catch {
        // Ignore already-stopped oscillators
      }
    }
    activeNodesRef.current.clear();
  }, []);

  const stopAlarm = useCallback(() => {
    if (alarmIntervalRef.current !== null) {
      window.clearInterval(alarmIntervalRef.current);
      alarmIntervalRef.current = null;
    }
    if (alarmStopTimeoutRef.current !== null) {
      window.clearTimeout(alarmStopTimeoutRef.current);
      alarmStopTimeoutRef.current = null;
    }
    silenceActiveNodes();
    setIsRinging(false);
  }, [silenceActiveNodes]);

  const playTonePattern = useCallback(
    (tone: KitchenTimerToneId, volume: number) => {
      const masterGain = volumeToGain(volume, 0.3);
      if (masterGain <= 0) return;
      try {
        const ctx = ensureAudioContext();
        if (!ctx) return;
        const scheduleNotes = () => {
          try {
            const base = ctx.currentTime + 0.015;
            const notes = buildToneNotes(tone);
            for (const note of notes) {
              const osc = ctx.createOscillator();
              const gain = ctx.createGain();
              const start = base + note.offsetSec;
              const end = start + note.durationSec;
              const peak = Math.max(0.0002, masterGain * (note.level ?? 1));

              osc.type = note.type;
              osc.frequency.setValueAtTime(note.freq, start);
              if (note.freqEnd) {
                osc.frequency.exponentialRampToValueAtTime(note.freqEnd, end);
              }

              gain.gain.setValueAtTime(0.0001, start);
              gain.gain.exponentialRampToValueAtTime(peak, start + 0.018);
              if (note.softDecay) {
                gain.gain.exponentialRampToValueAtTime(0.0001, end);
              } else {
                const sustainEnd = Math.max(start + 0.025, end - 0.03);
                gain.gain.setValueAtTime(peak, sustainEnd);
                gain.gain.exponentialRampToValueAtTime(0.0001, end);
              }

              osc.connect(gain);
              gain.connect(ctx.destination);

              const entry = { osc, gain };
              activeNodesRef.current.add(entry);
              osc.onended = () => {
                activeNodesRef.current.delete(entry);
                try {
                  osc.disconnect();
                  gain.disconnect();
                } catch {
                  // ignore
                }
              };

              osc.start(start);
              osc.stop(end + 0.02);
            }
          } catch {
            // Ignore synthesis errors
          }
        };

        if (ctx.state === 'suspended') {
          void ctx.resume().then(scheduleNotes).catch(() => {});
        } else {
          scheduleNotes();
        }
      } catch {
        // Ignore autoplay block or missing AudioContext
      }
    },
    [ensureAudioContext]
  );

  const scheduleAlarmAutoStop = useCallback(
    (ringDurationSec: number) => {
      if (alarmStopTimeoutRef.current !== null) {
        window.clearTimeout(alarmStopTimeoutRef.current);
        alarmStopTimeoutRef.current = null;
      }
      if (ringDurationSec > 0) {
        alarmStopTimeoutRef.current = window.setTimeout(() => {
          stopAlarm();
        }, ringDurationSec * 1000);
      }
    },
    [stopAlarm]
  );

  const startAlarmLoop = useCallback(() => {
    const cfg = soundSettingsRef.current;
    if (!cfg.enabled || cfg.volume <= 0) return;

    // Never spawn overlapping intervals when multiple timers finish simultaneously
    if (alarmIntervalRef.current !== null) {
      scheduleAlarmAutoStop(cfg.ringDurationSec);
      return;
    }

    const toneMeta = getKitchenTimerTone(cfg.tone);
    setIsRinging(true);
    playTonePattern(cfg.tone, cfg.volume);

    alarmIntervalRef.current = window.setInterval(() => {
      const latest = soundSettingsRef.current;
      if (!latest.enabled || latest.volume <= 0) {
        stopAlarm();
        return;
      }
      playTonePattern(latest.tone, latest.volume);
    }, toneMeta.loopIntervalMs);

    scheduleAlarmAutoStop(cfg.ringDurationSec);
  }, [playTonePattern, scheduleAlarmAutoStop, stopAlarm]);

  const previewTone = useCallback(
    (tone?: KitchenTimerToneId) => {
      unlockAudio();
      const cfg = soundSettingsRef.current;
      const targetTone = tone ?? cfg.tone;
      const previewVolume = cfg.volume > 0 ? cfg.volume : 60;
      if (alarmIntervalRef.current === null) {
        silenceActiveNodes();
      }
      playTonePattern(targetTone, previewVolume);
    },
    [playTonePattern, silenceActiveNodes, unlockAudio]
  );

  // Clean up audio loop & oscillators on unmount
  useEffect(() => {
    return () => {
      stopAlarm();
      if (audioCtxRef.current && audioCtxRef.current.state !== 'closed') {
        void audioCtxRef.current.close().catch(() => {});
      }
    };
  }, [stopAlarm]);

  // Persist timers whenever they change
  useEffect(() => {
    try {
      if (timers.length === 0) localStorage.removeItem(STORAGE_KEY);
      else localStorage.setItem(STORAGE_KEY, JSON.stringify(timers));
    } catch {
      // Ignore quota/storage errors
    }
  }, [timers]);

  const persistSoundSettings = useCallback((next: KitchenTimerSoundSettings) => {
    try {
      localStorage.setItem(SOUND_SETTINGS_STORAGE_KEY, JSON.stringify(next));
      localStorage.setItem(LEGACY_SOUND_STORAGE_KEY, next.enabled ? '1' : '0');
    } catch {
      // Ignore storage errors
    }
  }, []);

  const updateSoundSettings = useCallback(
    (patch: Partial<KitchenTimerSoundSettings>) => {
      setSoundSettings((prev) => {
        const next = normalizeTimerSoundSettings({ ...prev, ...patch });
        soundSettingsRef.current = next;
        persistSoundSettings(next);
        if (!next.enabled || next.volume <= 0) {
          stopAlarm();
        } else if (patch.enabled === true) {
          unlockAudio();
        } else if (alarmIntervalRef.current !== null && (patch.ringDurationSec !== undefined || patch.tone !== undefined)) {
          // Restart loop cleanly so updated tone/interval/duration takes effect immediately
          stopAlarm();
          window.setTimeout(() => startAlarmLoop(), 0);
        }
        return next;
      });
    },
    [persistSoundSettings, startAlarmLoop, stopAlarm, unlockAudio]
  );

  const setSoundEnabled = useCallback(
    (enabled: boolean) => {
      updateSoundSettings({ enabled });
    },
    [updateSoundSettings]
  );

  const hasRunning = useMemo(() => timers.some((t) => t.status === 'running'), [timers]);

  const finishedCount = useMemo(
    () => timers.filter((t) => isTimerFinished(t, nowMs) && !t.acknowledged).length,
    [timers, nowMs]
  );

  // Immediately stop alarm loop once no unacknowledged finished timer remains
  useEffect(() => {
    if (finishedCount === 0 && alarmIntervalRef.current !== null) {
      stopAlarm();
    }
  }, [finishedCount, stopAlarm]);

  // Tick every 250 ms while at least one timer is running
  useEffect(() => {
    if (!hasRunning) return;
    const tick = () => {
      const now = Date.now();
      setNowMs(now);
      setTimers((prev) => {
        const res = reconcileKitchenTimers(prev, now);
        if (res.newlyFinishedIds.length > 0) {
          startAlarmLoop();
        }
        return res.timers;
      });
    };
    tick();
    const id = window.setInterval(tick, 250);
    return () => window.clearInterval(id);
  }, [hasRunning, startAlarmLoop]);

  // Re-sync when the tab becomes visible again
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState !== 'visible') return;
      const now = Date.now();
      setNowMs(now);
      setTimers((prev) => {
        const res = reconcileKitchenTimers(prev, now);
        if (res.newlyFinishedIds.length > 0) startAlarmLoop();
        return res.timers;
      });
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [startAlarmLoop]);

  const addTimer = useCallback(
    (durationMs: number, name?: string) => {
      unlockAudio();
      const now = Date.now();
      setNowMs(now);
      const timer = createKitchenTimer(durationMs, name, now);
      setTimers((prev) => [...prev, timer]);
      return timer.id;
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

  const stopIfNoRingingLeft = useCallback(
    (next: KitchenTimer[], refNow: number) => {
      if (!next.some((t) => isTimerFinished(t, refNow) && !t.acknowledged)) {
        stopAlarm();
      }
    },
    [stopAlarm]
  );

  const resetTimer = useCallback(
    (id: string) => {
      const now = Date.now();
      setTimers((prev) => {
        const next = prev.map((t) => (t.id === id ? resetKitchenTimer(t) : t));
        stopIfNoRingingLeft(next, now);
        return next;
      });
    },
    [stopIfNoRingingLeft]
  );

  const adjustTimer = useCallback(
    (id: string, deltaMs: number) => {
      if (deltaMs > 0) unlockAudio();
      const now = Date.now();
      setNowMs(now);
      setTimers((prev) => {
        const next = prev.map((t) => (t.id === id ? adjustKitchenTimer(t, deltaMs, now) : t));
        stopIfNoRingingLeft(next, now);
        return next;
      });
    },
    [stopIfNoRingingLeft, unlockAudio]
  );

  const removeTimer = useCallback(
    (id: string) => {
      const now = Date.now();
      setTimers((prev) => {
        const next = prev.filter((t) => t.id !== id);
        stopIfNoRingingLeft(next, now);
        return next;
      });
    },
    [stopIfNoRingingLeft]
  );

  const acknowledgeTimer = useCallback(
    (id: string) => {
      const now = Date.now();
      setTimers((prev) => {
        const next = prev.map((t) => (t.id === id ? acknowledgeKitchenTimer(t) : t));
        stopIfNoRingingLeft(next, now);
        return next;
      });
    },
    [stopIfNoRingingLeft]
  );

  const acknowledgeAll = useCallback(() => {
    stopAlarm();
    setTimers((prev) => prev.map((t) => acknowledgeKitchenTimer(t)));
  }, [stopAlarm]);

  const value = useMemo<KitchenTimerContextValue>(
    () => ({
      timers,
      nowMs,
      soundEnabled: soundSettings.enabled,
      soundSettings,
      isRinging,
      dialogOpen,
      activeCount: timers.length,
      finishedCount,
      setDialogOpen,
      setSoundEnabled,
      updateSoundSettings,
      previewTone,
      stopAlarm,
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
      soundSettings,
      isRinging,
      dialogOpen,
      finishedCount,
      setSoundEnabled,
      updateSoundSettings,
      previewTone,
      stopAlarm,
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
