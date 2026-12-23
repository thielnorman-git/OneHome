import { useAgentUi } from '../agent/agentUiStore';
import { WAKE_WORD_PHRASE } from '../agent/wakeWordEngine';
import { useWideViewport } from './AgentTrigger';

/**
 * Where "Ich höre: „Hey OneHome“" (and the wake-word diagnosis) lives: a place in the normal flow, so it never covers
 * content. Every layout mounts its own slot, exactly one of them shows:
 * - `header`: card shell from 768 px up, inside the header
 * - `strip`: card shell below that, a row under the header
 * - `classic`: last row of the classic and swiss header
 * - `kiosk`, `screensaver`: a row of its own at the top
 * The place stays reserved while the wake word is on for this device, so nothing jumps when the detector pauses.
 */
export function AgentWakeSlot({ place }: { place: 'header' | 'strip' | 'classic' | 'kiosk' | 'screensaver' }) {
  const ui = useAgentUi();
  const wide = useWideViewport();
  const surface = ui.screensaver ? 'screensaver' : ui.kiosk ? 'kiosk' : 'app';
  // The screensaver is dark in every colour mode, where the colour tokens turn dark in light mode
  const onDark = place === 'screensaver' ? { color: 'rgba(255, 255, 255, 0.72)' } : undefined;

  const active =
    place === 'screensaver' || place === 'kiosk'
      ? surface === place
      : surface === 'app' && (place === 'classic' || (place === 'header') === wide);
  if (!active || (!ui.wakeArmed && !ui.wakeDiagnosis)) return null;

  return (
    <div className={`oh-wake-slot oh-wake-slot--${place}`} data-testid="agent-wake-slot" data-place={place}>
      {ui.wakeDiagnosis && (
        <p data-testid="agent-wake-diagnosis" title={ui.wakeDiagnosis} className="oh-wake-diagnosis text-amber-300" style={onDark}>
          {ui.wakeDiagnosis}
        </p>
      )}
      {ui.wakeArmed && (
        <span
          data-testid={ui.wakeHearing ? 'agent-wake-hint' : undefined}
          role={ui.wakeHearing ? 'status' : undefined}
          aria-hidden={ui.wakeHearing ? undefined : true}
          className={`inline-flex shrink-0 items-center gap-1.5 text-xs font-semibold whitespace-nowrap text-slate-300 ${
            ui.wakeHearing ? '' : 'invisible'
          }`}
          style={onDark}
        >
          <span aria-hidden className="h-2 w-2 rounded-full bg-emerald-400" />
          Ich höre: „{WAKE_WORD_PHRASE}“
        </span>
      )}
    </div>
  );
}
