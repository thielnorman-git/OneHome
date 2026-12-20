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

export interface AgentMessage {
  id: number;
  role: 'user' | 'agent' | 'error';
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
}

function getRecognitionCtor(): (new () => SpeechRecognitionLike) | null {
  const w = window as unknown as {
    SpeechRecognition?: new () => SpeechRecognitionLike;
    webkitSpeechRecognition?: new () => SpeechRecognitionLike;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export const AGENT_VOICE_HINTS: Record<'denied' | 'unavailable', string> = {
  denied: 'Mikrofon blockiert. Freigabe in den Browser- bzw. Gerät-Einstellungen erteilen oder per Text eingeben.',
  unavailable: 'Mikrofon nicht verfügbar (von einer anderen App belegt?). Bitte per Text eingeben.',
};

const ERROR_TEXT: Record<string, string> = {
  agent_disabled: 'Der Assistent ist ausgeschaltet.',
  agent_busy: 'Der Assistent ist gerade ausgelastet. Bitte gleich nochmal versuchen.',
  agent_session_busy: 'Es läuft noch eine Anfrage. Bitte kurz warten.',
  network: 'Keine Verbindung zum Server.',
};

export interface UseAgent {
  /** `null` until the first answer; `enabled: false` hides the whole feature. */
  status: AgentStatusResponse | null;
  available: boolean;
  messages: AgentMessage[];
  pending: AgentPendingActionView | null;
  busy: boolean;
  speaking: boolean;
  voice: AgentVoiceState;
  voiceHint: string | null;
  send: (text: string) => Promise<void>;
  confirm: () => Promise<void>;
  discard: () => Promise<void>;
  toggleVoice: () => void;
  stopSpeaking: () => void;
}

export function useAgent(options: { panelOpen: boolean; speakAnswers: boolean }): UseAgent {
  const { panelOpen, speakAnswers } = options;
  const media = useMediaPlayback();
  const mediaRef = useRef(media);
  mediaRef.current = media;

  const [status, setStatus] = useState<AgentStatusResponse | null>(null);
  const [messages, setMessages] = useState<AgentMessage[]>([]);
  const [pending, setPending] = useState<AgentPendingActionView | null>(null);
  const [busy, setBusy] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [voice, setVoice] = useState<AgentVoiceState>(() =>
    typeof window !== 'undefined' && getRecognitionCtor() ? 'idle' : 'unsupported'
  );
  const nextId = useRef(1);
  const busyRef = useRef(false);
  const pendingRef = useRef<AgentPendingActionView | null>(null);
  pendingRef.current = pending;
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const sendRef = useRef<(text: string) => Promise<void>>(async () => {});

  const audio = useMemo(
    () =>
      createAudioCoordinator({
        pauseMedia: () => mediaRef.current.pause(),
        resumeMedia: () => mediaRef.current.resume(),
      }),
    []
  );

  const push = useCallback((m: Omit<AgentMessage, 'id'>) => {
    setMessages((prev) => [...prev.slice(-39), { ...m, id: nextId.current++ }]);
  }, []);

  const refreshStatus = useCallback(async () => {
    const next = await fetchAgentStatusApi();
    setStatus(next);
    if (!next || !next.enabled) {
      // Off (or no session any more): nothing may stay open
      setPending(null);
      audio.cancel();
      return;
    }
    const open = pendingRef.current;
    if (open) {
      const state = await checkAgentPendingApi(open.id);
      if (state === 'gone' || state === 'decided') {
        setPending(null);
        push({
          role: 'error',
          text:
            state === 'gone'
              ? 'Der Vorschlag ist abgelaufen oder verworfen. Bitte erneut anfragen.'
              : 'Der Vorschlag wurde bereits entschieden.',
        });
      }
    }
  }, [audio, push]);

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

  // Opening the panel re-checks too (the flag may have changed while the page stayed open)
  useEffect(() => {
    if (panelOpen) void refreshStatus();
  }, [panelOpen, refreshStatus]);

  useEffect(() => {
    if (!status?.enabled) {
      recognitionRef.current?.stop();
      setMessages([]);
    }
  }, [status?.enabled]);

  const speak = useCallback(
    async (text: string) => {
      if (!canSpeak()) return;
      setSpeaking(true);
      try {
        await audio.speak(text);
      } finally {
        setSpeaking(audio.isSpeaking());
      }
    },
    [audio]
  );

  const runClientAction = useCallback((res: AgentChatResponse) => {
    const action = res.clientAction;
    if (!action) return;
    if (action.type === 'play_radio') {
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
      audio.cancel();
      push({ role: 'user', text });
      try {
        const res = await sendAgentChatApi(text);
        if (!res.ok) {
          if (res.code === 'agent_disabled') void refreshStatus();
          push({ role: 'error', text: ERROR_TEXT[res.code ?? ''] ?? res.error ?? 'Die Anfrage hat nicht geklappt.' });
          return;
        }
        const data = res.data;
        push({ role: 'agent', text: data.reply, stage: data.stage });
        setPending(data.pendingAction ?? null);
        runClientAction(data);
        if (speakAnswers && !data.clientAction) void speak(data.speech ?? data.reply);
      } finally {
        busyRef.current = false;
        setBusy(false);
      }
    },
    [audio, push, refreshStatus, runClientAction, speak, speakAnswers]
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
          push({
            role: 'agent',
            text: decision === 'confirm' ? `Gespeichert: ${open.title}.` : 'Verworfen. Es wurde nichts gespeichert.',
          });
        } else if (res.status === 409) {
          push({ role: 'error', text: 'Der Vorschlag wurde bereits entschieden.' });
        } else if (res.status === 410) {
          push({ role: 'error', text: 'Der Vorschlag ist abgelaufen. Bitte erneut anfragen.' });
        } else {
          push({ role: 'error', text: res.error ?? 'Speichern hat nicht geklappt.' });
        }
      } finally {
        busyRef.current = false;
        setBusy(false);
      }
    },
    [push]
  );

  const confirm = useCallback(() => decide('confirm'), [decide]);
  const discard = useCallback(() => decide('discard'), [decide]);

  const toggleVoice = useCallback(() => {
    const Ctor = getRecognitionCtor();
    if (!Ctor) {
      setVoice('unsupported');
      return;
    }
    if (recognitionRef.current) {
      recognitionRef.current.stop();
      return;
    }
    audio.cancel();
    const rec = new Ctor();
    rec.lang = 'de-DE';
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    rec.onresult = (ev) => {
      const transcript = ev.results[0]?.[0]?.transcript ?? '';
      if (transcript.trim()) void sendRef.current(transcript);
    };
    rec.onerror = (ev) => {
      if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') setVoice('denied');
      else if (ev.error === 'audio-capture') setVoice('unavailable');
      else if (ev.error !== 'no-speech' && ev.error !== 'aborted') setVoice('unavailable');
    };
    rec.onend = () => {
      recognitionRef.current = null;
      setVoice((v) => (v === 'listening' ? 'idle' : v));
    };
    recognitionRef.current = rec;
    try {
      setVoice('listening');
      rec.start();
    } catch (err) {
      recognitionRef.current = null;
      const name = (err as { name?: string })?.name;
      setVoice(name === 'NotAllowedError' ? 'denied' : 'unavailable');
    }
  }, [audio]);

  const stopSpeaking = useCallback(() => {
    audio.cancel();
    setSpeaking(false);
  }, [audio]);

  useEffect(
    () => () => {
      audio.cancel();
      recognitionRef.current?.stop();
    },
    [audio]
  );

  const available = Boolean(status?.enabled);
  return {
    status,
    available,
    messages,
    pending,
    busy,
    speaking,
    voice,
    voiceHint: voice === 'denied' || voice === 'unavailable' ? AGENT_VOICE_HINTS[voice] : null,
    send,
    confirm,
    discard,
    toggleVoice,
    stopSpeaking,
  };
}
