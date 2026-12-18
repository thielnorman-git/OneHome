import { useMemo, useState } from 'react';
import { BellRing, Check, Pause, Play, Timer, X } from 'lucide-react';
import {
  formatTimerClock,
  getTimerRemainingMs,
  isTimerFinished,
  sortKitchenTimers,
} from '@shared/kitchenTimer';
import { useKitchenTimers } from '../context/KitchenTimerContext';
import { useI18n } from '../i18n';
import { Dialog } from './ui/Dialog';
import { KitchenTimerPanel } from './KitchenTimerPanel';

/**
 * Compact floating status pill shown across the app whenever at least one kitchen timer exists.
 * Centered at the bottom edge so it stays clear of the top header, left sidebar and bottom-right FAB.
 */
export function KitchenTimerFloating({ hidden = false }: { hidden?: boolean }) {
  const { lang } = useI18n();
  const { timers, nowMs, setDialogOpen, toggleTimer, acknowledgeAll } = useKitchenTimers();

  const sorted = useMemo(() => sortKitchenTimers(timers, nowMs), [timers, nowMs]);
  // A timer paused from the pill stays in it, so that "resume" means the same one
  const [pausedId, setPausedId] = useState<string | null>(null);
  if (hidden || sorted.length === 0) return null;

  const urgent = sorted[0];
  const pinned = sorted.find((t) => t.id === pausedId && t.status === 'paused');
  const primary = pinned && !(isTimerFinished(urgent, nowMs) && !urgent.acknowledged) ? pinned : urgent;
  const remaining = getTimerRemainingMs(primary, nowMs);
  const finished = isTimerFinished(primary, nowMs);
  const ringing = finished && !primary.acknowledged;
  const extraCount = sorted.length - 1;
  const primaryLabel = primary.name || (lang === 'de' ? 'Kochtimer' : 'Timer');

  return (
    <div
      data-testid="kitchen-timer-floating"
      role="status"
      aria-live="polite"
      className="pointer-events-none fixed inset-x-0 bottom-[max(1rem,env(safe-area-inset-bottom))] z-40 flex justify-center px-4"
    >
      <div
        className={`pointer-events-auto flex max-w-full items-center gap-1.5 rounded-full border px-2 py-1 shadow-2xl backdrop-blur-md transition ${
          ringing
            ? 'animate-pulse border-amber-400/90 bg-amber-950/90 text-amber-200'
            : 'border-slate-700/90 bg-slate-900/95 text-slate-100'
        }`}
      >
        <button
          type="button"
          data-testid="kitchen-timer-floating-open"
          onClick={() => setDialogOpen(true)}
          className="inline-flex min-h-[44px] min-w-0 items-center gap-2 rounded-full px-3 py-1.5 text-left text-xs font-semibold transition hover:bg-white/5"
        >
          {ringing ? (
            <BellRing className="h-4 w-4 shrink-0 text-amber-300" aria-hidden="true" />
          ) : (
            <Timer className="h-4 w-4 shrink-0 text-cyan-400" aria-hidden="true" />
          )}
          <span className="max-w-[140px] truncate">{primaryLabel}</span>
          <span className="font-mono text-sm font-bold tabular-nums">
            {finished ? (lang === 'de' ? 'Fertig!' : 'Done!') : formatTimerClock(remaining)}
          </span>
          {extraCount > 0 && (
            <span className="rounded-md bg-cyan-500/20 px-1.5 py-0.5 text-[10px] font-bold text-cyan-200">
              +{extraCount}
            </span>
          )}
        </button>

        {ringing ? (
          <button
            type="button"
            data-testid="kitchen-timer-floating-ack"
            onClick={acknowledgeAll}
            aria-label={lang === 'de' ? 'Alarm stoppen' : 'Stop alarm'}
            className="inline-flex h-[44px] w-[44px] shrink-0 items-center justify-center rounded-full bg-amber-400 text-slate-950 transition hover:bg-amber-300"
          >
            <Check className="h-4 w-4" />
          </button>
        ) : !finished ? (
          <button
            type="button"
            data-testid="kitchen-timer-floating-toggle"
            onClick={() => {
              setPausedId(primary.status === 'running' ? primary.id : null);
              toggleTimer(primary.id);
            }}
            aria-label={
              primary.status === 'running'
                ? lang === 'de'
                  ? 'Timer pausieren'
                  : 'Pause timer'
                : lang === 'de'
                  ? 'Timer fortsetzen'
                  : 'Resume timer'
            }
            className="inline-flex h-[44px] w-[44px] shrink-0 items-center justify-center rounded-full border border-slate-700 bg-slate-800/80 text-slate-100 transition hover:border-cyan-500/50"
          >
            {primary.status === 'running' ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
          </button>
        ) : null}
      </div>
    </div>
  );
}

/** Global modal hosting the full KitchenTimerPanel (opened from the floating widget). */
export function KitchenTimerDialog() {
  const { lang } = useI18n();
  const { dialogOpen, setDialogOpen } = useKitchenTimers();

  if (!dialogOpen) return null;

  return (
    <Dialog
      onClose={() => setDialogOpen(false)}
      ariaLabelledBy="kitchen-timer-dialog-title"
      backdropClassName="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      panelClassName="np-card flex max-h-[90dvh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-800 shadow-2xl"
    >
      <div className="flex items-center justify-between gap-3 border-b border-slate-800/80 px-5 py-3.5">
        <div className="flex items-center gap-2">
          <Timer className="h-5 w-5 text-cyan-400" aria-hidden="true" />
          <h2 id="kitchen-timer-dialog-title" className="text-base font-bold text-white">
            {lang === 'de' ? 'Kochtimer' : 'Kitchen Timers'}
          </h2>
        </div>
        <button
          type="button"
          onClick={() => setDialogOpen(false)}
          aria-label={lang === 'de' ? 'Schließen' : 'Close'}
          className="inline-flex h-[44px] w-[44px] items-center justify-center rounded-lg text-slate-400 transition hover:bg-slate-800/60 hover:text-white"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
      <div className="overflow-y-auto p-4 sm:p-5" style={{ touchAction: 'pan-y' }}>
        <KitchenTimerPanel compact />
      </div>
    </Dialog>
  );
}
