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
import { useMediaPlayback } from '../context/MediaPlaybackContext';
import { canSpeak, createAudioCoordinator } from './audioCoordinator';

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

export const AGENT_VOICE_HINTS: Record<'unsupported' | 'denied' | 'unavailable', string> = {
  unsupported: 'Spracheingabe wird hier nicht unterstützt. Bitte tippen.',
  denied: 'Mikrofon blockiert. Freigabe in den Browser- bzw. Geräte-Einstellungen erteilen oder tippen.',
  unavailable: 'Mikrofon nicht verfügbar (von einer anderen App belegt?). Bitte tippen.',
};

const ERROR_TEXT: Record<string, string> = {
  agent_disabled: 'Der Assistent ist ausgeschaltet.',
  agent_busy: 'Der Assistent ist gerade ausgelastet. Bitte gleich nochmal versuchen.',
  agent_session_busy: 'Es läuft noch eine Anfrage. Bitte kurz warten.',
  network: 'Keine Verbindung zum Server.',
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
  /** A one-line field replaces the microphone: no recognition here, or the microphone was refused. */
  textFallback: boolean;
  voiceHint: string | null;
  /** The trigger: starts listening; while listening it ends the recording, while speaking it stops the speech. */
  tap: () => void;
  send: (text: string) => Promise<void>;
  confirm: () => Promise<void>;
  discard: () => Promise<void>;
  dismissToast: () => void;
}

export function useAgent(): UseAgent {
  const media = useMediaPlayback();
  const mediaRef = useRef(media);
  mediaRef.current = media;

  const [status, setStatus] = useState<AgentStatusResponse | null>(null);
  const [phase, setPhaseState] = useState<AgentPhase>('idle');
  const [toast, setToast] = useState<AgentToast | null>(null);
  const [pending, setPending] = useState<AgentPendingActionView | null>(null);
  const [busy, setBusy] = useState(false);
  const [voice, setVoice] = useState<AgentVoiceState>(() =>
    typeof window !== 'undefined' && getRecognitionCtor() ? 'idle' : 'unsupported'
  );
  const phaseRef = useRef<AgentPhase>('idle');
  const busyRef = useRef(false);
  const pendingRef = useRef<AgentPendingActionView | null>(null);
  pendingRef.current = pending;
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const heardRef = useRef(false);
  const sendRef = useRef<(text: string) => Promise<void>>(async () => {});
  const toastId = useRef(1);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Every spoken answer gets a number; a newer one (or a cancel) makes older completions inert
  const speechRun = useRef(0);

  const setPhase = useCallback((next: AgentPhase) => {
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

  /** Speaks `text` (media paused meanwhile, resumed after end or error) and removes the line shortly after. */
  const speakLine = useCallback(
    async (text: string, line: Omit<AgentToast, 'id'>) => {
      const run = ++speechRun.current;
      if (!canSpeak()) {
        showToast(line, TOAST_SILENT_MS);
        setPhase('idle');
        return;
      }
      showToast(line, null);
      setPhase('speaking');
      try {
        await audio.speak(text);
      } catch {
        /* speak() never rejects, but a failing voice must not leave the state stuck either */
      }
      if (run !== speechRun.current) return;
      setPhase('idle');
      showToast(line, TOAST_AFTER_SPEECH_MS);
    },
    [audio, setPhase, showToast]
  );

  const refreshStatus = useCallback(async () => {
    const next = await fetchAgentStatusApi();
    setStatus(next);
    if (!next || !next.enabled) {
      // Off (or no session any more): nothing may keep running or stay open
      speechRun.current += 1;
      audio.cancel();
      recognitionRef.current?.abort?.();
      recognitionRef.current?.stop();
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
  }, [audio, setPhase, showToast]);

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
  }, [refreshStatus]);

  const runClientAction = useCallback((res: AgentChatResponse) => {
    const action = res.clientAction;
    if (action?.type === 'play_radio') {
      const preset: MediaPreset = { id: action.presetId, kind: 'radio', title: action.title, url: action.url };
      mediaRef.current.playPreset(preset);
    }
  }, []);

  const send = useCallback(
    async (raw: string) => {
      const text = raw.trim();
      if (!text || busyRef.current) return;
      busyRef.current = true;
      setBusy(true);
      speechRun.current += 1;
      audio.cancel();
      setPhase('thinking');
      showToast({ kind: 'reply', text: `„${text}“` }, null);
      try {
        const res = await sendAgentChatApi(text);
        if (!res.ok) {
          if (res.code === 'agent_disabled') void refreshStatus();
          setPhase('idle');
          showToast(
            { kind: 'error', text: ERROR_TEXT[res.code ?? ''] ?? res.error ?? 'Die Anfrage hat nicht geklappt.' },
            TOAST_SILENT_MS
          );
          return;
        }
        const data = res.data;
        setPending(data.pendingAction ?? null);
        // A radio station that starts is its own answer: no voice over the music it just started
        if (data.clientAction?.type === 'play_radio') {
          runClientAction(data);
          setPhase('idle');
          showToast({ kind: 'reply', text: data.reply, stage: data.stage }, TOAST_SILENT_MS);
          return;
        }
        // The question of a pending action is read out as well, the card below it carries the buttons
        void speakLine(data.speech ?? data.reply, { kind: 'reply', text: data.reply, stage: data.stage });
      } finally {
        busyRef.current = false;
        setBusy(false);
      }
    },
    [audio, refreshStatus, runClientAction, setPhase, showToast, speakLine]
  );
  sendRef.current = send;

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

  const startListening = useCallback(() => {
    const Ctor = getRecognitionCtor();
    if (!Ctor) {
      setVoice('unsupported');
      return;
    }
    // The recognizer must not hear the assistant itself, and music is paused for the same reason
    speechRun.current += 1;
    audio.cancel();
    heardRef.current = false;
    const rec = new Ctor();
    rec.lang = 'de-DE';
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    rec.onresult = (ev) => {
      const transcript = ev.results[0]?.[0]?.transcript ?? '';
      if (!transcript.trim()) return;
      heardRef.current = true;
      void sendRef.current(transcript);
    };
    rec.onerror = (ev) => {
      if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') setVoice('denied');
      else if (ev.error === 'audio-capture') setVoice('unavailable');
      else if (ev.error !== 'no-speech' && ev.error !== 'aborted') setVoice('unavailable');
    };
    rec.onend = () => {
      recognitionRef.current = null;
      if (phaseRef.current === 'listening') {
        // Ended without a usable result: no chat window to fall back to, one short line instead
        setPhase('idle');
        if (!heardRef.current) showToast({ kind: 'error', text: 'Ich habe nichts gehört.' }, 3_000);
      }
      setVoice((v) => (v === 'listening' ? 'idle' : v));
    };
    recognitionRef.current = rec;
    try {
      setVoice('listening');
      setPhase('listening');
      dismissToast();
      rec.start();
    } catch (err) {
      recognitionRef.current = null;
      setPhase('idle');
      const name = (err as { name?: string })?.name;
      setVoice(name === 'NotAllowedError' ? 'denied' : 'unavailable');
    }
  }, [audio, dismissToast, setPhase, showToast]);

  const tap = useCallback(() => {
    switch (phaseRef.current) {
      case 'speaking':
        // A second tap while speaking cuts the voice at once; the media resumes
        speechRun.current += 1;
        audio.cancel();
        setPhase('idle');
        dismissToast();
        return;
      case 'listening':
        recognitionRef.current?.stop();
        return;
      case 'thinking':
        return;
      default:
        if (voice === 'unsupported' || voice === 'denied' || voice === 'unavailable') return;
        startListening();
    }
  }, [audio, dismissToast, setPhase, startListening, voice]);

  useEffect(
    () => () => {
      speechRun.current += 1;
      audio.cancel();
      recognitionRef.current?.stop();
      clearToastTimer();
    },
    [audio]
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
    textFallback,
    voiceHint: textFallback ? AGENT_VOICE_HINTS[voice as 'unsupported' | 'denied' | 'unavailable'] : null,
    tap,
    send,
    confirm,
    discard,
    dismissToast,
  };
}
