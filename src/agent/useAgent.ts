import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { AgentChatResponse, AgentPendingActionView, AgentStage, AgentStatusResponse } from '@shared/agent';
import type { MediaPreset } from '@shared/types';
import {
  checkAgentPendingApi,
  decideAgentActionApi,
  fetchAgentStatusApi,
  HUB_CHANGED_EVENT,
  SESSION_CHANGED_EVENT,
  sendAgentChatApi,
} from '../api';
import { spokenDuration } from '@shared/agent';
import { isTimerFinished } from '@shared/kitchenTimer';
import { useKitchenTimers } from '../context/KitchenTimerContext';
import { useMediaPlayback } from '../context/MediaPlaybackContext';
import { canSpeak, createAudioCoordinator, unlockSpeech } from './audioCoordinator';
import { createOwnSpeechGuard } from './echoGuard';
import { wakeLog } from './wakeWordDiagnostics';
import {
  classifyRecognitionError,
  createRecognitionFailures,
  LISTEN_TIMEOUT_MS,
  recognitionErrorText,
  STOP_GUARD_MS,
} from './voicePolicy';
import {
  createConversationMemory,
  createFollowUpWindow,
  FOLLOW_UP_START_DELAY_MS,
  FOLLOW_UP_WINDOW_MS,
} from './followUp';
import { announceTimerExpiry, timerStatusText, timerStopPlan } from './timerActions';

/** What the assistant is doing right now; shown as a small label at the trigger button. */
export type AgentPhase = 'idle' | 'listening' | 'thinking' | 'speaking';

export interface AgentToast {
  id: number;
  kind: 'reply' | 'error';
  text: string;
  stage?: AgentStage;
}

export type AgentVoiceState = 'unsupported' | 'idle' | 'listening' | 'denied' | 'unavailable';

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((ev: { error?: string }) => void) | null;
  onend: (() => void) | null;
  /** Not every WebView fires these two. */
  onaudiostart?: (() => void) | null;
  onspeechstart?: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort?: () => void;
}

function getRecognitionCtor(): (new () => SpeechRecognitionLike) | null {
  const w = window as unknown as {
    SpeechRecognition?: new () => SpeechRecognitionLike;
    webkitSpeechRecognition?: new () => SpeechRecognitionLike;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

/** Without `audiostart` the "Hört zu…" label shows after this time. */
const AUDIO_START_FALLBACK_MS = 1_500;

export const AGENT_VOICE_HINTS: Record<'unsupported' | 'denied' | 'unavailable', string> = {
  unsupported: 'Spracheingabe wird hier nicht unterstützt. Bitte tippen.',
  denied: 'Mikrofon blockiert. Freigabe in den Browser- bzw. Geräte-Einstellungen erteilen oder tippen.',
  unavailable: 'Mikrofon gerade gestört, in Kürze wieder verfügbar. Solange bitte tippen.',
};

const ERROR_TEXT: Record<string, string> = {
  agent_disabled: 'Der Assistent ist ausgeschaltet.',
  agent_busy: 'Der Assistent ist gerade ausgelastet. Bitte gleich nochmal versuchen.',
  agent_session_busy: 'Es läuft noch eine Anfrage. Bitte kurz warten.',
  network: 'Keine Verbindung zum Server.',
  timeout: 'Keine Antwort erhalten. Bitte prüfen, ob der Befehl schon ausgeführt wurde.',
};

/** How long a line stays after the last word was spoken (or after it was shown, when nothing is spoken). */
const TOAST_AFTER_SPEECH_MS = 4_000;
const TOAST_SILENT_MS = 7_000;

export interface UseAgent {
  /** `null` until the first answer; `enabled: false` hides the whole feature. */
  status: AgentStatusResponse | null;
  available: boolean;
  phase: AgentPhase;
  toast: AgentToast | null;
  pending: AgentPendingActionView | null;
  busy: boolean;
  voice: AgentVoiceState;
  /** A recognizer exists that has not reported its end: the microphone is not free yet. */
  recognizing: boolean;
  /** A one-line field replaces the microphone: no recognition here, or the microphone was refused. */
  textFallback: boolean;
  voiceHint: string | null;
  /** The trigger: starts listening; while listening it ends the recording, while speaking it stops the speech. */
  tap: () => void;
  /** The recognizer really records: only then the label says "Hört zu…". */
  micLive: boolean;
  send: (text: string, opts?: { voice?: boolean }) => Promise<void>;
  confirm: () => Promise<void>;
  discard: () => Promise<void>;
  dismissToast: () => void;
}

export function useAgent(): UseAgent {
  const media = useMediaPlayback();
  const mediaRef = useRef(media);
  mediaRef.current = media;
  // The voice timers are kitchen timers of this device: same chips, same persistence, same alarm
  const kitchen = useKitchenTimers();
  const kitchenRef = useRef(kitchen);
  kitchenRef.current = kitchen;
  /** Timers the assistant started (announced by voice when they run out); in memory, a reload keeps only the alarm. */
  const agentTimerIds = useRef(new Set<string>());
  const announcedTimers = useRef(new Set<string>());

  const [status, setStatus] = useState<AgentStatusResponse | null>(null);
  const [phase, setPhaseState] = useState<AgentPhase>('idle');
  const [toast, setToast] = useState<AgentToast | null>(null);
  const [pending, setPending] = useState<AgentPendingActionView | null>(null);
  const [busy, setBusy] = useState(false);
  const [voice, setVoice] = useState<AgentVoiceState>(() =>
    typeof window !== 'undefined' && getRecognitionCtor() ? 'idle' : 'unsupported'
  );
  const [recognizing, setRecognizing] = useState(false);
  const [micLive, setMicLive] = useState(false);
  const audioTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const replyTimeoutRef = useRef<number | undefined>(undefined);
  replyTimeoutRef.current = status?.replyTimeoutMs;
  const failures = useMemo(() => createRecognitionFailures(), []);
  const listenTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stopGuard = useRef<ReturnType<typeof setTimeout> | null>(null);
  const unlockTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const phaseRef = useRef<AgentPhase>('idle');
  const busyRef = useRef(false);
  const pendingRef = useRef<AgentPendingActionView | null>(null);
  pendingRef.current = pending;
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const heardRef = useRef(false);
  const sendRef = useRef<(text: string, opts?: { voice?: boolean }) => Promise<void>>(async () => {});
  // Follow-up window (the microphone opens again after an answer) and the short memory it answers against
  const memory = useMemo(() => createConversationMemory(), []);
  // What was spoken lately: a transcript that merely repeats it is the assistant overheard by its own microphone
  const ownSpeech = useMemo(() => createOwnSpeechGuard(), []);
  const followUpRef = useRef(false);
  const voiceTurnRef = useRef(false);
  const bargeInRef = useRef(false);
  const lastLineRef = useRef<Omit<AgentToast, 'id'> | null>(null);
  const followUpDelay = useRef<ReturnType<typeof setTimeout> | null>(null);
  const startRecognitionRef = useRef<(followUp: boolean) => void>(() => {});
  const silentCloseRef = useRef<() => void>(() => {});
  const voiceRef = useRef<AgentVoiceState>('idle');
  const enabledRef = useRef(false);
  const clearRecognitionTimers = useCallback(() => {
    if (listenTimer.current) clearTimeout(listenTimer.current);
    if (stopGuard.current) clearTimeout(stopGuard.current);
    listenTimer.current = null;
    stopGuard.current = null;
    if (audioTimer.current) clearTimeout(audioTimer.current);
    audioTimer.current = null;
  }, []);
  /** A recognizer that was told to end and never says so is aborted and treated as ended. */
  const guardRecognizerEnd = useCallback(() => {
    const rec = recognitionRef.current;
    if (!rec) return;
    if (stopGuard.current) clearTimeout(stopGuard.current);
    stopGuard.current = setTimeout(() => {
      if (recognitionRef.current !== rec) return;
      wakeLog('voice_end missing, aborted');
      try {
        rec.abort?.();
      } catch {
        /* already gone */
      }
      rec.onend?.();
    }, STOP_GUARD_MS);
  }, []);
  const stopRecognizer = useCallback(() => {
    try {
      recognitionRef.current?.stop();
    } catch {
      /* already gone */
    }
    guardRecognizerEnd();
  }, [guardRecognizerEnd]);
  /** A transient failure: ready for the next try, or paused for a while after several in a row. */
  const noteRecognitionFailure = useCallback(() => {
    const pause = failures.fail();
    if (pause === null) return;
    wakeLog(`voice paused for ${pause / 1000}s`);
    setVoice('unavailable');
    if (unlockTimer.current) clearTimeout(unlockTimer.current);
    unlockTimer.current = setTimeout(() => setVoice((v) => (v === 'unavailable' ? 'idle' : v)), pause);
  }, [failures]);
  const followWindow = useMemo(
    () =>
      createFollowUpWindow({
        listen: () => startRecognitionRef.current(true),
        stop: () => stopRecognizer(),
        onSilentClose: () => silentCloseRef.current(),
      }),
    [stopRecognizer]
  );
  const toastId = useRef(1);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Every spoken answer gets a number; a newer one (or a cancel) makes older completions inert
  const speechRun = useRef(0);

  const setPhase = useCallback((next: AgentPhase) => {
    if (phaseRef.current !== next) wakeLog(`phase=${next}`);
    phaseRef.current = next;
    setPhaseState(next);
  }, []);

  const audio = useMemo(
    () =>
      createAudioCoordinator({
        pauseMedia: () => mediaRef.current.pause(),
        resumeMedia: () => mediaRef.current.resume(),
      }),
    []
  );

  const clearToastTimer = () => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = null;
  };

  const dismissToast = useCallback(() => {
    clearToastTimer();
    setToast(null);
  }, []);

  const showToast = useCallback((t: Omit<AgentToast, 'id'>, hideAfterMs: number | null) => {
    clearToastTimer();
    setToast({ ...t, id: toastId.current++ });
    if (hideAfterMs !== null) {
      toastTimer.current = setTimeout(() => {
        toastTimer.current = null;
        setToast(null);
      }, hideAfterMs);
    }
  }, []);

  const cancelFollowUpStart = useCallback(() => {
    if (followUpDelay.current) clearTimeout(followUpDelay.current);
    followUpDelay.current = null;
  }, []);

  /**
   * Speaks `text` (media paused meanwhile, resumed after end or error) and removes the line shortly after.
   * With `followUp` the media stays paused and the microphone opens for a few seconds instead (a question may follow).
   */
  const speakLine = useCallback(
    async (text: string, line: Omit<AgentToast, 'id'>, opts: { followUp?: boolean } = {}) => {
      const run = ++speechRun.current;
      if (!canSpeak()) {
        showToast(line, TOAST_SILENT_MS);
        setPhase('idle');
        audio.releaseMediaPause({ immediate: true });
        return;
      }
      showToast(line, null);
      ownSpeech.remember(text);
      setPhase('speaking');
      // Only an answer of the spoken conversation may be barged into (see `tap`)
      bargeInRef.current = Boolean(opts.followUp);
      lastLineRef.current = line;
      try {
        wakeLog(`speech_start chars=${text.length}`);
        await audio.speak(text);
        // The guard's window counts from the end: a long answer must still be known when the microphone opens
        ownSpeech.remember(text);
        wakeLog('speech_end');
      } catch {
        /* speak() never rejects, but a failing voice must not leave the state stuck either */
      }
      // Cut or replaced meanwhile: whoever did that owns the end of the turn
      if (run !== speechRun.current) return;
      if (opts.followUp && enabledRef.current && voiceRef.current === 'idle' && getRecognitionCtor()) {
        // Stay inside the pause: "Hört zu…" at once, the recognizer follows a moment later
        showToast(line, FOLLOW_UP_START_DELAY_MS + FOLLOW_UP_WINDOW_MS + TOAST_AFTER_SPEECH_MS);
        setPhase('listening');
        cancelFollowUpStart();
        followUpDelay.current = setTimeout(() => {
          followUpDelay.current = null;
          if (speechRun.current === run) followWindow.open();
        }, FOLLOW_UP_START_DELAY_MS);
        return;
      }
      setPhase('idle');
      // Only now, after the real end of the voice (plus the guard buffer), does the music come back
      audio.releaseMediaPause();
      showToast(line, TOAST_AFTER_SPEECH_MS);
    },
    [audio, cancelFollowUpStart, followWindow, ownSpeech, setPhase, showToast]
  );

  const refreshStatus = useCallback(async () => {
    const next = await fetchAgentStatusApi();
    setStatus(next);
    if (!next || !next.enabled) {
      // Off (or no session any more): nothing may keep running or stay open
      speechRun.current += 1;
      audio.abortTurn();
      cancelFollowUpStart();
      followWindow.cancel();
      followUpRef.current = false;
      memory.clear();
      recognitionRef.current?.abort?.();
      stopRecognizer();
      setPending(null);
      setToast(null);
      clearToastTimer();
      setPhase('idle');
      return;
    }
    const open = pendingRef.current;
    if (open) {
      const state = await checkAgentPendingApi(open.id);
      if (state === 'gone' || state === 'decided') {
        setPending(null);
        showToast(
          {
            kind: 'error',
            text:
              state === 'gone'
                ? 'Der Vorschlag ist abgelaufen oder verworfen. Bitte erneut anfragen.'
                : 'Der Vorschlag wurde bereits entschieden.',
          },
          TOAST_SILENT_MS
        );
      }
    }
  }, [audio, cancelFollowUpStart, followWindow, memory, setPhase, showToast, stopRecognizer]);

  // Status: at start, on session change, on SSE reconnect (HUB_CHANGED_EVENT also fires then) and on return to the tab.
  // No timer, no polling: with the agent off this is a single cheap GET per trigger.
  useEffect(() => {
    void refreshStatus();
    const onVisible = () => {
      if (document.visibilityState === 'visible') void refreshStatus();
    };
    const onEvent = () => void refreshStatus();
    // The fetch wrapper in api.ts learns the new profile only after this event; asking at once would count as guest.
    let sessionTimer: ReturnType<typeof setTimeout> | null = null;
    const onSession = () => {
      // Another person, another conversation: the short memory never crosses a sign-in
      memory.clear();
      ownSpeech.clear();
      if (sessionTimer) clearTimeout(sessionTimer);
      sessionTimer = setTimeout(() => void refreshStatus(), 500);
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener(SESSION_CHANGED_EVENT, onSession);
    window.addEventListener(HUB_CHANGED_EVENT, onEvent);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      if (sessionTimer) clearTimeout(sessionTimer);
      window.removeEventListener(SESSION_CHANGED_EVENT, onSession);
      window.removeEventListener(HUB_CHANGED_EVENT, onEvent);
    };
  }, [memory, ownSpeech, refreshStatus]);

  /** Media commands: the agent itself decides the media state now, so the earlier pause must not be undone later. */
  const runClientAction = useCallback(
    (res: AgentChatResponse) => {
      const action = res.clientAction;
      if (action?.type !== 'play_radio' && action?.type !== 'pause_media' && action?.type !== 'resume_media') return;
      audio.overrideMedia();
      if (action.type === 'play_radio') {
        const preset: MediaPreset = { id: action.presetId, kind: 'radio', title: action.title, url: action.url };
        mediaRef.current.playPreset(preset);
      } else if (action.type === 'resume_media') {
        mediaRef.current.resume();
      }
      // pause_media: the turn already paused it and keeps it paused
    },
    [audio]
  );

  /** Timer commands run in the browser; returns the sentence to speak (the real state, not the server's guess), or null. */
  const runTimerAction = useCallback((res: AgentChatResponse): string | null => {
    const action = res.clientAction;
    const k = kitchenRef.current;
    const now = Date.now();
    if (action?.type === 'set_timer') {
      const id = k.addTimer(action.seconds * 1000, spokenDuration(action.seconds));
      agentTimerIds.current.add(id);
      return res.reply;
    }
    if (action?.type === 'stop_timer') {
      const plan = timerStopPlan(k.timers, now);
      if (plan.acknowledgeRinging) k.acknowledgeAll();
      for (const id of plan.removeIds) k.removeTimer(id);
      return plan.text;
    }
    if (action?.type === 'timer_status') return timerStatusText(k.timers, now);
    return null;
  }, []);

  const send = useCallback(
    async (raw: string, opts: { voice?: boolean } = {}) => {
      const text = raw.trim();
      if (!text || busyRef.current) return;
      // Typed input comes from a tap on Send: the one chance to allow the voice on iOS
      unlockSpeech();
      busyRef.current = true;
      setBusy(true);
      speechRun.current += 1;
      // A new turn (also a typed one) ends a follow-up window that may still be open; the pause carries on
      cancelFollowUpStart();
      followWindow.cancel();
      if (followUpRef.current) {
        followUpRef.current = false;
        recognitionRef.current?.abort?.();
        guardRecognizerEnd();
      }
      voiceTurnRef.current = opts.voice === true;
      // The voice stops, the turn (and with it the media pause) goes on; typed input starts the turn here
      audio.cancel();
      audio.holdMediaPause();
      setPhase('thinking');
      showToast({ kind: 'reply', text: `„${text}“` }, null);
      try {
        const res = await sendAgentChatApi(text, memory.history(), replyTimeoutRef.current);
        if (!res.ok) {
          if (res.code === 'agent_disabled') void refreshStatus();
          setPhase('idle');
          audio.releaseMediaPause();
          showToast(
            { kind: 'error', text: ERROR_TEXT[res.code ?? ''] ?? res.error ?? 'Die Anfrage hat nicht geklappt.' },
            TOAST_SILENT_MS
          );
          return;
        }
        const data = res.data;
        setPending(data.pendingAction ?? null);
        // What was said and answered is the context of a follow-up (memory only, dropped after 60 s or a silent window)
        memory.remember(text, data.reply);
        // A station that starts (or media that is paused/resumed) is its own answer: no voice over it
        if (
          data.clientAction?.type === 'play_radio' ||
          data.clientAction?.type === 'pause_media' ||
          data.clientAction?.type === 'resume_media'
        ) {
          runClientAction(data);
          setPhase('idle');
          audio.releaseMediaPause({ immediate: true });
          showToast({ kind: 'reply', text: data.reply, stage: data.stage }, TOAST_SILENT_MS);
          return;
        }
        // Timer commands are confirmed by voice with the state the browser knows (stop and status come from its list)
        const timerText = runTimerAction(data);
        // The question of a pending action is read out as well, the card below it carries the buttons
        // A spoken question may be followed up (not while a confirmation card waits for its buttons)
        void speakLine(
          timerText ?? data.speech ?? data.reply,
          { kind: 'reply', text: timerText ?? data.reply, stage: data.stage },
          { followUp: voiceTurnRef.current && !data.pendingAction }
        );
      } finally {
        // Nothing started speaking (an exception on the way): the turn must not keep the media paused
        if (phaseRef.current === 'thinking') {
          setPhase('idle');
          audio.releaseMediaPause();
        }
        busyRef.current = false;
        setBusy(false);
      }
    },
    [
      audio,
      cancelFollowUpStart,
      followWindow,
      guardRecognizerEnd,
      memory,
      refreshStatus,
      runClientAction,
      runTimerAction,
      setPhase,
      showToast,
      speakLine,
    ]
  );
  sendRef.current = send;
  voiceRef.current = voice;
  useEffect(() => {
    if (voice === 'denied' || voice === 'unavailable') wakeLog(`voice=${voice}`);
  }, [voice]);
  enabledRef.current = Boolean(status?.enabled);

  // A timer of the assistant ran out: pause the media, say so, give the media back (one bracket, like any answer).
  // Waits while a turn is going on; the next effect run (phase back to idle) announces it.
  const agentEnabled = Boolean(status?.enabled);
  useEffect(() => {
    if (!agentEnabled || phase !== 'idle' || busyRef.current) return;
    const now = Date.now();
    const due = kitchen.timers.find(
      (t) =>
        agentTimerIds.current.has(t.id) && !announcedTimers.current.has(t.id) && isTimerFinished(t, now) && !t.acknowledged
    );
    if (!due) return;
    announcedTimers.current.add(due.id);
    void announceTimerExpiry(
      {
        holdMediaPause: () => audio.holdMediaPause(),
        // Only the assistant's own timers are silenced for the voice; another ringing timer keeps its alarm
        stopAlarm: () => {
          const others = kitchenRef.current.timers.some(
            (t) => isTimerFinished(t, Date.now()) && !t.acknowledged && !agentTimerIds.current.has(t.id)
          );
          if (!others) kitchenRef.current.stopAlarm();
        },
        canSpeak,
        speak: (text) => speakLine(text, { kind: 'reply', text }),
      },
      due
    );
  }, [agentEnabled, audio, kitchen.timers, phase, speakLine]);

  const decide = useCallback(
    async (decision: 'confirm' | 'discard') => {
      const open = pendingRef.current;
      if (!open || busyRef.current) return;
      busyRef.current = true;
      setBusy(true);
      try {
        const res = await decideAgentActionApi(open.id, decision);
        setPending(null);
        if (res.ok) {
          const text = decision === 'confirm' ? `Gespeichert: ${open.title}.` : 'Verworfen. Es wurde nichts gespeichert.';
          void speakLine(text, { kind: 'reply', text });
        } else {
          const text =
            res.status === 409
              ? 'Der Vorschlag wurde bereits entschieden.'
              : res.status === 410
                ? 'Der Vorschlag ist abgelaufen. Bitte erneut anfragen.'
                : (res.error ?? 'Speichern hat nicht geklappt.');
          showToast({ kind: 'error', text }, TOAST_SILENT_MS);
        }
      } finally {
        busyRef.current = false;
        setBusy(false);
      }
    },
    [showToast, speakLine]
  );

  const confirm = useCallback(() => decide('confirm'), [decide]);
  const discard = useCallback(() => decide('discard'), [decide]);

  /** The window ran out without a word (or the recognizer ended by itself): end the turn, the music comes back once. */
  silentCloseRef.current = () => {
    followUpRef.current = false;
    cancelFollowUpStart();
    memory.clear();
    setPhase('idle');
    setVoice((v) => (v === 'listening' ? 'idle' : v));
    audio.releaseMediaPause();
  };

  const startListening = useCallback(
    (followUp = false) => {
    const Ctor = getRecognitionCtor();
    if (!Ctor) {
      setVoice('unsupported');
      if (followUp) silentCloseRef.current();
      return;
    }
    // The recognizer must not hear the assistant itself, and music is paused for the same reason: the pause
    // is issued first (synchronously, inside the tap, which iOS needs for the microphone) and holds until the
    // answer was spoken. Nothing resumes between listening, thinking and speaking.
    speechRun.current += 1;
    // Still inside the tap: iOS only allows Web Speech output after a silent utterance started here
    unlockSpeech();
    // The follow-up window opens when the answer counts as spoken: it must not cut a voice that is still finishing
    // (a tap that interrupts has cancelled before it opens the window)
    if (!followUp) audio.cancel();
    audio.holdMediaPause();
    heardRef.current = false;
    followUpRef.current = followUp;
    let failed = false;
    clearRecognitionTimers();
    setMicLive(false);
    let startedAt = 0;
    const rec = new Ctor();
    rec.lang = 'de-DE';
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    rec.onresult = (ev) => {
      if (recognitionRef.current !== rec) return;
      failures.ok();
      if (listenTimer.current) clearTimeout(listenTimer.current);
      // The recognizer ends by itself after a result; should the WebView never say so, the guard does. Not `stop()`
      // here: an end reported before the result is handled would close the turn as silent
      guardRecognizerEnd();
      // The window has run out: what arrives now is too late (the music already has its turn back)
      if (followUp && !followWindow.isOpen()) {
        wakeLog('voice_result ignored, window closed');
        return;
      }
      const transcript = ev.results[0]?.[0]?.transcript ?? '';
      wakeLog(`voice_result chars=${transcript.trim().length}`);
      if (!transcript.trim()) return;
      // The assistant overheard by its own microphone is no command: treated like silence
      if (ownSpeech.isOwnSpeech(transcript)) return;
      heardRef.current = true;
      // Spoken inside the window: the new turn takes over within the same media pause
      followWindow.speech();
      followUpRef.current = false;
      void sendRef.current(transcript, { voice: true });
    };
    rec.onaudiostart = () => {
      if (recognitionRef.current !== rec) return;
      if (audioTimer.current) clearTimeout(audioTimer.current);
      audioTimer.current = null;
      wakeLog(`voice_audio ms=${Date.now() - startedAt}`);
      setMicLive(true);
    };
    rec.onspeechstart = () => {
      if (recognitionRef.current !== rec) return;
      wakeLog('voice_speech');
      if (!followUp || !followWindow.isOpen()) return;
      // Somebody is speaking: the window's deadline is off, the listening limit still holds
      followWindow.hold();
      if (listenTimer.current) clearTimeout(listenTimer.current);
      listenTimer.current = setTimeout(stopRecognizer, LISTEN_TIMEOUT_MS);
    };
    rec.onerror = (ev) => {
      if (recognitionRef.current !== rec) return;
      wakeLog(`voice_error ${ev.error}`);
      const kind = classifyRecognitionError(ev.error);
      if (kind === 'silent') {
        // Nobody spoke: the microphone and the recognizer work
        if (ev.error === 'no-speech') failures.ok();
        return;
      }
      console.warn('[agent] speech recognition error:', ev.error);
      failed = true;
      // No microphone, no turn: the music comes back
      audio.releaseMediaPause({ immediate: true });
      if (kind === 'denied') setVoice('denied');
      else if (kind === 'unsupported') setVoice('unsupported');
      else {
        showToast({ kind: 'error', text: recognitionErrorText(ev.error) }, TOAST_SILENT_MS);
        noteRecognitionFailure();
      }
    };
    rec.onend = () => {
      // Only the current recognizer ends a turn; a late end of an earlier one is ignored
      if (recognitionRef.current !== rec) return;
      wakeLog('voice_end');
      recognitionRef.current = null;
      clearRecognitionTimers();
      setRecognizing(false);
      setMicLive(false);
      if (phaseRef.current === 'listening') {
        if (followUpRef.current && !heardRef.current) {
          // The follow-up window ended without speech (no-speech, a tap): same as running out, guard buffer included
          followUpRef.current = false;
          followWindow.ended();
          return;
        }
        // Ended without a usable result: no chat window to fall back to, one short line instead
        setPhase('idle');
        audio.releaseMediaPause({ immediate: true });
        if (!heardRef.current && !failed) showToast({ kind: 'error', text: 'Ich habe nichts gehört.' }, 3_000);
      }
      setVoice((v) => (v === 'listening' ? 'idle' : v));
    };
    recognitionRef.current = rec;
    try {
      setVoice('listening');
      setPhase('listening');
      // A follow-up keeps the line of the answer on screen
      if (!followUp) dismissToast();
      wakeLog(`voice_start followUp=${followUp}`);
      startedAt = Date.now();
      rec.start();
      setRecognizing(true);
      audioTimer.current = setTimeout(() => {
        audioTimer.current = null;
        if (recognitionRef.current !== rec) return;
        wakeLog('voice_audio missing, fallback');
        setMicLive(true);
      }, AUDIO_START_FALLBACK_MS);
      // The follow-up window has its own, shorter limit
      if (!followUp) listenTimer.current = setTimeout(stopRecognizer, LISTEN_TIMEOUT_MS);
    } catch (err) {
      wakeLog(`voice_start failed ${(err as { name?: string })?.name}`);
      recognitionRef.current = null;
      clearRecognitionTimers();
      setRecognizing(false);
      followUpRef.current = false;
      followWindow.cancel();
      memory.clear();
      setPhase('idle');
      audio.releaseMediaPause({ immediate: true });
      const name = (err as { name?: string })?.name;
      if (name === 'NotAllowedError') setVoice('denied');
      else {
        setVoice('idle');
        showToast({ kind: 'error', text: recognitionErrorText(undefined) }, TOAST_SILENT_MS);
        noteRecognitionFailure();
      }
    }
    },
    [
      audio,
      cancelFollowUpStart,
      clearRecognitionTimers,
      dismissToast,
      failures,
      followWindow,
      guardRecognizerEnd,
      memory,
      noteRecognitionFailure,
      ownSpeech,
      setPhase,
      showToast,
      stopRecognizer,
    ]
  );
  startRecognitionRef.current = startListening;

  const tap = useCallback(() => {
    switch (phaseRef.current) {
      case 'speaking':
        // Barge-in: a tap on a spoken answer of the conversation cuts the voice at once and opens the microphone
        // inside the same media pause. The interrupted question and answer stay in the memory, so a correction
        // ("Nein, morgen früh um 7 Uhr") is understood against it. Silence, no-speech or another tap end it cleanly
        // (memory cleared, the radio resumes once), exactly like a follow-up window.
        if (bargeInRef.current && enabledRef.current && voiceRef.current === 'idle' && getRecognitionCtor()) {
          speechRun.current += 1;
          cancelFollowUpStart();
          audio.cancel();
          if (lastLineRef.current) {
            showToast(lastLineRef.current, FOLLOW_UP_WINDOW_MS + TOAST_AFTER_SPEECH_MS);
          }
          // Synchronous in the tap (iOS needs the gesture for the microphone)
          followWindow.open();
          return;
        }
        // Not part of a conversation (timer announcement, confirmation) or no recognition: a plain cut,
        // the turn ends, the media resumes and the memory goes with it
        speechRun.current += 1;
        audio.abortTurn();
        cancelFollowUpStart();
        followWindow.cancel();
        followUpRef.current = false;
        memory.clear();
        setPhase('idle');
        dismissToast();
        return;
      case 'listening':
        if (recognitionRef.current) {
          stopRecognizer();
        } else if (followUpDelay.current) {
          // The window is about to open: a tap closes it before the microphone starts
          followWindow.cancel();
          silentCloseRef.current();
        }
        return;
      case 'thinking':
        return;
      default:
        if (voice === 'unsupported' || voice === 'denied' || voice === 'unavailable') return;
        startListening(false);
    }
  }, [audio, cancelFollowUpStart, dismissToast, followWindow, memory, setPhase, startListening, stopRecognizer, voice]);

  useEffect(
    () => () => {
      speechRun.current += 1;
      audio.abortTurn();
      cancelFollowUpStart();
      followWindow.cancel();
      memory.clear();
      recognitionRef.current?.stop();
      clearRecognitionTimers();
      if (unlockTimer.current) clearTimeout(unlockTimer.current);
      clearToastTimer();
    },
    [audio, cancelFollowUpStart, clearRecognitionTimers, followWindow, memory]
  );

  const textFallback = voice === 'unsupported' || voice === 'denied' || voice === 'unavailable';
  return {
    status,
    available: Boolean(status?.enabled),
    phase,
    toast,
    pending,
    busy,
    voice,
    recognizing,
    micLive,
    textFallback,
    voiceHint: textFallback ? AGENT_VOICE_HINTS[voice as 'unsupported' | 'denied' | 'unavailable'] : null,
    tap,
    send,
    confirm,
    discard,
    dismissToast,
  };
}
