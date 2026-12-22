import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Send, X } from 'lucide-react';
import type { AgentStage } from '@shared/agent';
import { AGENT_MAX_INPUT_CHARS } from '@shared/agent';
import { publishAgent, useAgentUi } from '../agent/agentUiStore';
import { useAgent, type AgentPhase } from '../agent/useAgent';
import { useWakeWord } from '../agent/useWakeWord';
import { diagnoseWakeWord, readWakeDebug } from '../agent/wakeWordDiagnostics';
import { isWakeWordDevice, WAKE_WORD_PHRASE } from '../agent/wakeWordEngine';
import { AgentTriggerButton } from './AgentTrigger';
import { UiButton, UiInput } from './ui/Primitives';

const STAGE_LABEL: Record<AgentStage, string> = {
  local: 'Lokal',
  ollama: 'Ollama',
  gemini: 'Gemini',
  fallback: 'Fallback',
};

const PHASE_LABEL: Record<Exclude<AgentPhase, 'idle'>, string> = {
  listening: 'Hört zu…',
  thinking: 'Denkt…',
  speaking: 'Spricht…',
};

function formatWhen(iso: string, allDay: boolean): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const day = d.toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit' });
  return allDay ? `${day}, ganztägig` : `${day}, ${d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}`;
}

/**
 * Voice-first assistant: one round trigger (44 px, 48 px on the wall display). A tap starts listening, the answer is
 * spoken; only a short status label and a one-line banner show what happens. No chat window. A proposal that would
 * write something (calendar event) shows a compact confirmation card. Renders nothing while the agent is off or this
 * device has no session.
 *
 * Where the trigger is: in the shell header (left of "Alle") from 768 px up, otherwise floating at the bottom right,
 * stacked directly above the contextual "+" button of the shells (`card-fab--floating`) and lifted above the mini
 * player while one is open; on the screensaver it is the quiet one under the profile pill. Exactly one is on screen:
 * the floating one steps aside while the header or the screensaver has its own. Status label, banner and
 * confirmation card never sit in the header; they stay bottom right (top centre over the screensaver).
 */
export function AgentPanel({
  hidden = false,
  overScreensaver = false,
  kiosk = false,
  liftForMiniPlayer = false,
}: {
  /** The screen is dark (sleep mode): nothing shows. */
  hidden?: boolean;
  /** The screensaver is open: banner and card show above it, the trigger is the screensaver's own. */
  overScreensaver?: boolean;
  kiosk?: boolean;
  /** The floating mini player spans the bottom edge on narrow screens: sit above it. */
  liftForMiniPlayer?: boolean;
}) {
  const agent = useAgent();
  const [typing, setTyping] = useState(false);
  const [text, setText] = useState('');
  const ui = useAgentUi();
  const onTriggerRef = useRef<() => void>(() => {});

  // The text field only exists while it is needed: no recognition here or the microphone was refused
  const showInput = agent.textFallback && typing;
  useEffect(() => {
    if (!agent.textFallback) setTyping(false);
  }, [agent.textFallback]);
  // The microphone just failed or was refused: the field opens by itself, together with the hint
  useEffect(() => {
    if (agent.voice === 'denied' || agent.voice === 'unavailable') setTyping(true);
  }, [agent.voice]);

  const onTrigger = () => {
    if (agent.phase === 'speaking') {
      agent.tap();
      return;
    }
    if (agent.textFallback) {
      setTyping((v) => !v);
      return;
    }
    // The detector lets go of the microphone before the recognizer asks for it
    wake.release();
    agent.tap();
  };

  onTriggerRef.current = onTrigger;
  const available = agent.available && !hidden;
  // Hands-free start: only on the wall display, only with the admin's switch, never while the screen is dark or
  // the microphone is refused. A hit does exactly what a tap on the trigger does (start a turn).
  const wake = useWakeWord({
    allowed: available && agent.status?.wakeWordEnabled === true && !agent.textFallback && isWakeWordDevice({ kiosk }),
    // A recognizer that has not ended yet still owns the microphone
    phase: agent.recognizing ? 'listening' : agent.phase,
    onWake: agent.tap,
    threshold: agent.status?.wakeWordThreshold,
  });
  // Diagnosis: names the closed gate or the failing step; console always, on screen only where it helps
  const [wakeDebug] = useState(readWakeDebug);
  const fullyApi = typeof window !== 'undefined' && 'fully' in window;
  const wallDevice = isWakeWordDevice({ kiosk });
  const settingOn = agent.status?.wakeWordEnabled === true;
  const diagnosis = diagnoseWakeWord({
    available: agent.available,
    screenDark: hidden,
    settingOn,
    voice: agent.voice,
    wallDevice,
    tabVisible: wake.visible,
    state: wake.state,
    step: wake.step,
    error: wake.error,
    kiosk,
    fullyApi,
    userAgent: navigator.userAgent,
  });
  const reportDiagnosis = settingOn || wakeDebug;
  const diagnosisLine = `Wake-Word: ${diagnosis.code} · ${diagnosis.text}`;
  useEffect(() => {
    if (!reportDiagnosis) return;
    if (diagnosis.normal) console.info(`[wake-word] ${diagnosisLine}`);
    else console.warn(`[wake-word] ${diagnosisLine}`);
  }, [reportDiagnosis, diagnosisLine, diagnosis.normal]);
  // Once per stuck start: the steps that follow a slow one must not repeat the line
  const wakeStepRef = useRef(wake.step);
  wakeStepRef.current = wake.step;
  useEffect(() => {
    if (reportDiagnosis && wake.stuck) console.warn(`[wake-word] still starting after 10 s, step: ${wakeStepRef.current ?? 'models'}`);
  }, [reportDiagnosis, wake.stuck]);
  // A short start is normal (it happens after every turn); only a slow or failed one shows without the debug flag
  const shortStart = wake.state === 'starting' && !wake.stuck && !wake.error && diagnosis.code.startsWith('starting');
  const showDiagnosis =
    !hidden && (wakeDebug || (settingOn && (wallDevice || fullyApi) && !diagnosis.normal && !shortStart));
  const diagnosisView = showDiagnosis ? (
    <p
      data-testid="agent-wake-diagnosis"
      className="pointer-events-none max-w-[min(420px,calc(100vw-1.5rem))] break-words rounded-xl border border-amber-500/40 bg-slate-900 px-2.5 py-1 text-xs text-amber-300 shadow-lg"
    >
      {diagnosisLine}
    </p>
  ) : null;

  // Header and screensaver triggers read this and call back into the one instance owned here
  useEffect(() => {
    publishAgent({ available, phase: agent.phase, screensaver: overScreensaver }, () => onTriggerRef.current());
  }, [available, agent.phase, overScreensaver]);
  useEffect(() => () => publishAgent({ available: false, phase: 'idle', screensaver: false }, null), []);

  if (!available) {
    return diagnosisView && <div className="pointer-events-none fixed bottom-2 left-2 z-[66]">{diagnosisView}</div>;
  }

  const submit = (ev: FormEvent) => {
    ev.preventDefault();
    const value = text.trim();
    if (!value || agent.busy) return;
    setText('');
    void agent.send(value);
  };

  const floatingTrigger = !overScreensaver && !ui.headerSlot;
  // "Hört zu…" only once the recognizer records: whoever speaks before that loses the start of the sentence
  const label = agent.phase === 'idle' || (agent.phase === 'listening' && !agent.micLive) ? null : PHASE_LABEL[agent.phase];
  // Stacked right above the floating "+" button of the shells (52 px, 16 px from the edge, 12 px air in between);
  // with the mini player open (bottom right as well, up to about 110 px tall) above that
  const bottom = liftForMiniPlayer
    ? 'bottom-[calc(11.5rem+env(safe-area-inset-bottom))]'
    : 'bottom-[calc(80px+env(safe-area-inset-bottom))]';
  // Over the screensaver (z 65) at the top centre: its bottom right belongs to the clock and the profile pill
  const position = overScreensaver
    ? 'top-[max(16px,env(safe-area-inset-top))] left-1/2 z-[66] -translate-x-1/2'
    : `${bottom} right-3 z-40 sm:right-4`;

  return (
    <div
      data-testid="agent-root"
      className={`pointer-events-none fixed ${position} flex max-w-[calc(100vw-1.5rem)] flex-col gap-2 ${overScreensaver ? 'items-center' : 'items-end'}`}
    >
      {diagnosisView}

      {agent.pending && (
        <div
          data-testid="agent-pending"
          role="group"
          aria-label="Bestätigung"
          className="pointer-events-auto w-[min(340px,calc(100vw-1.5rem))] rounded-2xl border border-amber-400/60 bg-slate-900 p-3 shadow-lg"
        >
          <p className="text-[11px] font-semibold uppercase tracking-wide text-amber-300">Termin speichern?</p>
          <p className="mt-1 truncate text-sm font-semibold text-slate-100">{agent.pending.title}</p>
          <p className="text-xs text-slate-300">
            {formatWhen(agent.pending.start, agent.pending.allDay)} · {agent.pending.calendarName}
          </p>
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

      {agent.toast && (
        <div
          data-testid="agent-toast"
          role={agent.toast.kind === 'error' ? 'alert' : 'status'}
          className={`pointer-events-auto flex max-w-[min(420px,calc(100vw-1.5rem))] items-start gap-2 rounded-xl border px-3 py-2 text-sm shadow-lg ${
            agent.toast.kind === 'error'
              ? 'border-rose-500/40 bg-slate-900 text-rose-200'
              : 'border-slate-700 bg-slate-900 text-slate-100'
          }`}
        >
          <p className="min-w-0 flex-1 break-words" data-testid="agent-toast-text">
            {agent.toast.text}
          </p>
          {agent.toast.stage && (
            <span
              data-testid="agent-stage"
              className="shrink-0 rounded-md border border-slate-700 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-slate-400"
            >
              {STAGE_LABEL[agent.toast.stage]}
            </span>
          )}
          <button
            type="button"
            onClick={agent.dismissToast}
            aria-label="Hinweis schließen"
            className="-my-1 -mr-1 inline-flex h-[44px] w-[44px] shrink-0 items-center justify-center rounded-lg text-slate-400 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {showInput && (
        <form
          onSubmit={submit}
          data-testid="agent-text-form"
          className="pointer-events-auto flex w-[min(380px,calc(100vw-1.5rem))] flex-col gap-1 rounded-2xl border border-slate-700 bg-slate-900 p-2 shadow-lg"
        >
          {agent.voiceHint && (
            <p role="status" data-testid="agent-voice-hint" className="px-1 text-xs text-amber-300">
              {agent.voiceHint}
            </p>
          )}
          <div className="flex items-center gap-2">
            <UiInput
              autoFocus
              kiosk={kiosk}
              value={text}
              onChange={(ev) => setText(ev.target.value)}
              maxLength={AGENT_MAX_INPUT_CHARS}
              placeholder="Befehl oder Frage …"
              aria-label="Nachricht an den Assistenten"
              data-testid="agent-input"
              className="min-w-0 flex-1"
              autoComplete="off"
            />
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
          </div>
        </form>
      )}

      <div className={`flex flex-row-reverse items-center gap-2 ${floatingTrigger || label || wake.hearing ? '' : 'hidden'}`}>
        {floatingTrigger && <AgentTriggerButton phase={agent.phase} onClick={onTrigger} size={kiosk ? 'lg' : 'md'} />}
        {wake.hearing && (
          <span
            data-testid="agent-wake-hint"
            role="status"
            className="pointer-events-none inline-flex items-center gap-1.5 rounded-full border border-slate-700 bg-slate-900 px-2.5 py-1 text-xs font-semibold text-slate-300 shadow-lg"
          >
            <span aria-hidden className="h-2 w-2 rounded-full bg-emerald-400" />
            Ich höre: „{WAKE_WORD_PHRASE}“
          </span>
        )}
        {label && (
          <span
            data-testid="agent-status"
            role="status"
            className="pointer-events-none rounded-full border border-slate-700 bg-slate-900 px-2.5 py-1 text-xs font-semibold text-slate-200 shadow-lg"
          >
            {label}
          </span>
        )}
      </div>
    </div>
  );
}
