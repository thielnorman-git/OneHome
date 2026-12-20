import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Bot, Mic, MicOff, Send, Square, X } from 'lucide-react';
import type { AgentStage } from '@shared/agent';
import { AGENT_MAX_INPUT_CHARS } from '@shared/agent';
import { useAgent } from '../agent/useAgent';
import { UiButton, UiInput } from './ui/Primitives';

const STAGE_LABEL: Record<AgentStage, string> = {
  local: 'Lokal',
  ollama: 'Ollama',
  gemini: 'Gemini',
  fallback: 'Fallback',
};

function formatWhen(iso: string, allDay: boolean): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const day = d.toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit' });
  return allDay ? `${day}, ganztägig` : `${day}, ${d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}`;
}

/**
 * Floating assistant: a trigger (44 px, 48 px on the wall display) and a collapsible panel.
 * Renders nothing while the agent is off or this device has no session, so a disabled agent
 * leaves no trace in the UI.
 */
export function AgentPanel({ hidden = false, kiosk = false }: { hidden?: boolean; kiosk?: boolean }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const agent = useAgent({ panelOpen: open, speakAnswers: kiosk });
  const listRef = useRef<HTMLDivElement | null>(null);
  const size = kiosk ? 'h-[48px] w-[48px]' : 'h-[44px] w-[44px]';

  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [agent.messages, agent.pending, open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  if (hidden || !agent.available) return null;

  const submit = (ev: FormEvent) => {
    ev.preventDefault();
    const value = text.trim();
    if (!value || agent.busy) return;
    setText('');
    void agent.send(value);
  };

  const micListening = agent.voice === 'listening';

  return (
    <div
      data-testid="agent-root"
      className="pointer-events-none fixed bottom-[calc(0.75rem+env(safe-area-inset-bottom))] left-3 z-40 flex max-w-[calc(100vw-1.5rem)] flex-col items-start gap-2 sm:bottom-4 sm:left-4"
    >
      {open && (
        <section
          data-testid="agent-panel"
          aria-label="Assistent"
          className="pointer-events-auto flex max-h-[min(70vh,560px)] w-[min(380px,calc(100vw-1.5rem))] flex-col rounded-2xl border border-slate-700 bg-slate-900 shadow-lg"
        >
          <header className="flex items-center justify-between gap-2 border-b border-slate-800 px-3 py-1.5">
            <h2 className="text-sm font-semibold text-slate-100">Assistent</h2>
            <div className="flex items-center gap-1">
              {agent.speaking && (
                <UiButton size="icon" variant="ghost" onClick={agent.stopSpeaking} aria-label="Sprachausgabe stoppen">
                  <Square className="h-4 w-4" />
                </UiButton>
              )}
              <UiButton size="icon" variant="ghost" onClick={() => setOpen(false)} aria-label="Assistent schließen">
                <X className="h-4 w-4" />
              </UiButton>
            </div>
          </header>

          <div ref={listRef} className="flex min-h-[120px] flex-1 flex-col gap-2 overflow-y-auto px-3 py-2" aria-live="polite">
            {agent.messages.length === 0 && (
              <p className="text-xs text-slate-400">
                Zum Beispiel: „Licht im Wohnzimmer aus“, „Heizung Küche auf 21 Grad“, „Tagesbriefing“, „Radio an“.
              </p>
            )}
            {agent.messages.map((m) => (
              <div
                key={m.id}
                data-testid={`agent-msg-${m.role}`}
                className={`max-w-[92%] rounded-xl px-3 py-2 text-sm ${
                  m.role === 'user'
                    ? 'self-end bg-slate-800 text-slate-100'
                    : m.role === 'error'
                      ? 'border border-rose-500/40 bg-rose-500/10 text-rose-200'
                      : 'border border-slate-700 bg-slate-950 text-slate-200'
                }`}
              >
                <p className="whitespace-pre-wrap break-words">{m.text}</p>
                {m.role === 'agent' && m.stage && (
                  <span
                    data-testid="agent-stage"
                    className="mt-1 inline-block rounded-md border border-slate-700 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-slate-400"
                  >
                    {STAGE_LABEL[m.stage]}
                  </span>
                )}
              </div>
            ))}

            {agent.pending && (
              <div data-testid="agent-pending" className="rounded-xl border border-amber-400/50 bg-slate-950 p-3">
                <p className="text-xs font-semibold uppercase tracking-wide text-amber-300">Termin speichern?</p>
                <p className="mt-1 text-sm font-semibold text-slate-100">{agent.pending.title}</p>
                <p className="text-xs text-slate-300">{formatWhen(agent.pending.start, agent.pending.allDay)}</p>
                <p className="text-xs text-slate-400">Kalender: {agent.pending.calendarName}</p>
                <div className="mt-2 flex gap-2">
                  <UiButton
                    variant="primary"
                    size={kiosk ? 'kiosk' : 'default'}
                    onClick={() => void agent.confirm()}
                    disabled={agent.busy}
                    data-testid="agent-confirm"
                  >
                    Speichern
                  </UiButton>
                  <UiButton
                    variant="secondary"
                    size={kiosk ? 'kiosk' : 'default'}
                    onClick={() => void agent.discard()}
                    disabled={agent.busy}
                    data-testid="agent-discard"
                  >
                    Verwerfen
                  </UiButton>
                </div>
              </div>
            )}
            {agent.busy && <p className="text-xs text-slate-400">Einen Moment …</p>}
          </div>

          {agent.voiceHint && (
            <p role="status" data-testid="agent-voice-hint" className="border-t border-slate-800 px-3 py-1.5 text-xs text-amber-300">
              {agent.voiceHint}
            </p>
          )}

          <form onSubmit={submit} className="flex items-center gap-2 border-t border-slate-800 p-2">
            <UiInput
              kiosk={kiosk}
              value={text}
              onChange={(ev) => setText(ev.target.value)}
              maxLength={AGENT_MAX_INPUT_CHARS}
              placeholder="Frag etwas oder gib einen Befehl …"
              aria-label="Nachricht an den Assistenten"
              data-testid="agent-input"
              className="min-w-0 flex-1"
              autoComplete="off"
            />
            {agent.voice !== 'unsupported' && (
              <UiButton
                size={kiosk ? 'kioskIcon' : 'icon'}
                variant={micListening ? 'primary' : 'secondary'}
                onClick={agent.toggleVoice}
                aria-label={micListening ? 'Aufnahme beenden' : 'Sprechen'}
                aria-pressed={micListening}
                data-testid="agent-mic"
              >
                {agent.voice === 'denied' ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
              </UiButton>
            )}
            <UiButton
              type="submit"
              size={kiosk ? 'kioskIcon' : 'icon'}
              variant="primary"
              disabled={agent.busy || !text.trim()}
              aria-label="Senden"
              data-testid="agent-send"
            >
              <Send className="h-4 w-4" />
            </UiButton>
          </form>
        </section>
      )}

      <button
        type="button"
        data-testid="agent-trigger"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-label={open ? 'Assistent schließen' : 'Assistent öffnen'}
        className={`pointer-events-auto inline-flex ${size} items-center justify-center rounded-2xl border border-slate-700 bg-slate-900 text-slate-100 shadow-lg transition hover:border-slate-500`}
      >
        <Bot className="h-5 w-5" />
      </button>
    </div>
  );
}
