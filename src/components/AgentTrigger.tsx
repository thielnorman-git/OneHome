import { useEffect, useState, type MouseEvent } from 'react';
import { Bot, Loader2, Mic, Volume2 } from 'lucide-react';
import { setAgentHeaderSlot, tapAgent, useAgentUi } from '../agent/agentUiStore';
import type { AgentPhase } from '../agent/useAgent';

/** Header triggers appear from this width on; below it exactly one floating trigger stays. */
export const AGENT_HEADER_MIN_WIDTH = 768;

const ICON: Record<AgentPhase, typeof Bot> = { idle: Bot, listening: Mic, thinking: Loader2, speaking: Volume2 };

export function triggerLabel(phase: AgentPhase): string {
  return phase === 'speaking' ? 'Sprachausgabe stoppen' : phase === 'listening' ? 'Aufnahme beenden' : 'Assistent: sprechen';
}

/** The round assistant button, one look for the floating, header and screensaver places. Touch target >= 44 px. */
export function AgentTriggerButton({
  phase,
  onClick,
  size = 'md',
  subtle = false,
  className = '',
}: {
  phase: AgentPhase;
  onClick: (ev: MouseEvent<HTMLButtonElement>) => void;
  /** `md` 44 px, `lg` 48 px (kiosk, screensaver). */
  size?: 'md' | 'lg';
  /** Screensaver: a quiet, translucent look. */
  subtle?: boolean;
  className?: string;
}) {
  const active = phase !== 'idle';
  const Icon = ICON[phase];
  const dims = size === 'lg' ? 'h-[48px] w-[48px] min-h-[48px] min-w-[48px]' : 'h-[44px] w-[44px] min-h-[44px] min-w-[44px]';
  const look = active
    ? 'border-amber-400 bg-amber-400 text-slate-950'
    : subtle
      ? 'border-white/20 bg-black/35 text-white/80 hover:text-white'
      : 'border-slate-700 bg-slate-900 text-slate-100 hover:border-slate-500';
  return (
    <button
      type="button"
      data-testid="agent-trigger"
      data-phase={phase}
      onClick={onClick}
      aria-pressed={active}
      aria-label={triggerLabel(phase)}
      className={`pointer-events-auto inline-flex shrink-0 ${dims} items-center justify-center rounded-full border shadow-lg transition ${look} ${className}`.trim()}
    >
      <Icon className={`h-5 w-5 ${phase === 'thinking' ? 'animate-spin' : ''}`} />
    </button>
  );
}

/** True from `AGENT_HEADER_MIN_WIDTH` px up. */
export function useWideViewport(): boolean {
  const query = `(min-width: ${AGENT_HEADER_MIN_WIDTH}px)`;
  const [wide, setWide] = useState(() => typeof window !== 'undefined' && window.matchMedia(query).matches);
  useEffect(() => {
    const mql = window.matchMedia(query);
    const on = () => setWide(mql.matches);
    on();
    mql.addEventListener('change', on);
    return () => mql.removeEventListener('change', on);
  }, [query]);
  return wide;
}

/**
 * The trigger in the shell header (left of "Alle", first in the right group). Visible only while the agent is on and
 * the viewport is wide enough; it then tells the floating trigger to step aside. Below the breakpoint it renders
 * nothing and the floating trigger is the one.
 */
export function AgentHeaderTrigger() {
  const ui = useAgentUi();
  const wide = useWideViewport();
  const visible = ui.available && wide && !ui.screensaver;
  useEffect(() => {
    setAgentHeaderSlot(visible);
    return () => setAgentHeaderSlot(false);
  }, [visible]);
  if (!visible) return null;
  return <AgentTriggerButton phase={ui.phase} onClick={tapAgent} />;
}

/** The screensaver's quiet trigger under the profile pill; a tap here must not end the screensaver. */
export function AgentScreensaverTrigger() {
  const ui = useAgentUi();
  if (!ui.available) return null;
  return (
    <div className="mt-2 flex justify-end" onKeyDown={(ev) => ev.stopPropagation()}>
      <AgentTriggerButton
        phase={ui.phase}
        size="lg"
        subtle
        onClick={(ev) => {
          ev.stopPropagation();
          tapAgent();
        }}
      />
    </div>
  );
}
