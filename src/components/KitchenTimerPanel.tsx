import { useState } from 'react';
import {
  BellRing,
  Check,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Timer,
  Trash2,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  TIMER_PRESETS_MINUTES,
  formatTimerClock,
  getKitchenTimerTone,
  getTimerProgress,
  getTimerRemainingMs,
  isTimerFinished,
} from '@shared/kitchenTimer';
import { useKitchenTimers } from '../context/KitchenTimerContext';
import { useI18n } from '../i18n';
import { useStableTimerOrder } from '../hooks/useStableTimerOrder';

const QUICK_ADD_MINUTES = [1, 5, 10] as const;
export interface KitchenTimerPanelProps {
  compact?: boolean;
}

/**
 * Touch-friendly multi-timer panel for Meals & Recipes and the global timer dialog.
 * All interactive controls meet the >= 44x44 px touch target guideline.
 */
export function KitchenTimerPanel({ compact = false }: KitchenTimerPanelProps) {
  const { lang } = useI18n();
  const {
    timers,
    nowMs,
    soundEnabled,
    isRinging,
    setSoundEnabled,
    addTimer,
    toggleTimer,
    resetTimer,
    adjustTimer,
    removeTimer,
    acknowledgeTimer,
  } = useKitchenTimers();

  const [draftName, setDraftName] = useState('');
  const [draftMinutes, setDraftMinutes] = useState(0);

  const sortedTimers = useStableTimerOrder(timers, nowMs);

  const handleStartDraft = () => {
    if (draftMinutes <= 0) return;
    addTimer(draftMinutes * 60_000, draftName);
    setDraftName('');
    setDraftMinutes(0);
  };

  const handleQuickPreset = (minutes: number) => {
    addTimer(minutes * 60_000, draftName);
    setDraftName('');
  };

  return (
    <div className={`space-y-4 ${compact ? '' : 'mx-auto max-w-4xl'}`} data-testid="kitchen-timer-panel">
      {/* Builder Card */}
      <section className="np-card rounded-2xl border border-slate-800 p-4 sm:p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Timer className="h-5 w-5 text-cyan-400" aria-hidden="true" />
            <h3 className="text-sm font-bold text-white">
              {lang === 'de' ? 'Neuer Kochtimer' : 'New Kitchen Timer'}
            </h3>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setSoundEnabled(!soundEnabled)}
              aria-pressed={soundEnabled}
              data-testid="kitchen-timer-sound-toggle"
              className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-semibold transition ${
                soundEnabled
                  ? 'border-cyan-500/40 bg-cyan-500/15 text-cyan-200 hover:bg-cyan-500/25'
                  : 'border-slate-700 bg-slate-900/70 text-slate-400 hover:text-slate-200'
              }`}
            >
              {soundEnabled ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
              <span>
                {soundEnabled
                  ? lang === 'de'
                    ? 'Ton an'
                    : 'Sound on'
                  : lang === 'de'
                    ? 'Ton aus'
                    : 'Sound off'}
              </span>
            </button>
          </div>
        </div>

        {/* Optional Name + Custom Builder */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_auto]">
          <input
            type="text"
            value={draftName}
            maxLength={60}
            data-testid="kitchen-timer-name-input"
            onChange={(e) => setDraftName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && draftMinutes > 0) {
                e.preventDefault();
                handleStartDraft();
              }
            }}
            placeholder={lang === 'de' ? 'Name (optional, z. B. Nudeln, Ofen)' : 'Name (optional, e.g. Pasta, Oven)'}
            className="min-h-[44px] w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder:text-slate-500 focus:border-cyan-500/60 focus:outline-none"
          />
          <div className="flex flex-wrap items-center gap-1.5">
            {QUICK_ADD_MINUTES.map((min) => (
              <button
                key={min}
                type="button"
                data-testid={`kitchen-timer-add-${min}`}
                onClick={() => setDraftMinutes((prev) => Math.min(1440, prev + min))}
                className="inline-flex min-h-[44px] min-w-[60px] items-center justify-center rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-semibold text-slate-200 transition hover:border-cyan-500/50 hover:text-white"
              >
                +{min} {lang === 'de' ? 'Min.' : 'min'}
              </button>
            ))}
            {draftMinutes > 0 && (
              <button
                type="button"
                onClick={() => setDraftMinutes(0)}
                aria-label={lang === 'de' ? 'Eingabe zurücksetzen' : 'Clear time'}
                className="inline-flex h-[44px] w-[44px] items-center justify-center rounded-lg border border-slate-700 bg-slate-900 text-slate-300 transition hover:border-slate-600 hover:text-white"
              >
                <RotateCcw className="h-4 w-4" />
              </button>
            )}
            <button
              type="button"
              disabled={draftMinutes <= 0}
              data-testid="kitchen-timer-start-draft"
              onClick={handleStartDraft}
              className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg bg-cyan-500 px-4 py-2 text-xs font-bold text-slate-950 transition hover:bg-cyan-400 disabled:cursor-not-allowed disabled:opacity-45"
            >
              <Play className="h-4 w-4" />
              <span className="font-mono tabular-nums">
                {draftMinutes > 0 ? formatTimerClock(draftMinutes * 60_000) : lang === 'de' ? 'Start' : 'Start'}
              </span>
            </button>
          </div>
        </div>

        {/* One-Tap Presets */}
        <div className="mt-3">
          <div className="mb-1.5 text-[11px] font-medium text-slate-400">
            {lang === 'de' ? 'Schnellstart' : 'Quick start'}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {TIMER_PRESETS_MINUTES.map((min) => (
              <button
                key={min}
                type="button"
                data-testid={`kitchen-timer-preset-${min}`}
                onClick={() => handleQuickPreset(min)}
                className="inline-flex min-h-[44px] min-w-[58px] items-center justify-center rounded-lg border border-slate-800 bg-slate-950/70 px-3 py-2 text-xs font-semibold text-slate-200 transition hover:border-cyan-500/50 hover:bg-cyan-500/10 hover:text-cyan-200"
              >
                {min} {lang === 'de' ? 'Min.' : 'min'}
              </button>
            ))}
          </div>
        </div>
      </section>

      {/* Active Timers List */}
      {sortedTimers.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-800 px-6 py-8 text-center text-xs text-slate-400">
          {lang === 'de'
            ? 'Aktuell läuft kein Kochtimer. Wähle oben eine Schnellstart-Zeit oder stelle mehrere parallele Timer ein.'
            : 'No active kitchen timers. Pick a quick-start time above or start multiple timers in parallel.'}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2" data-testid="kitchen-timer-list">
          {sortedTimers.map((timer) => {
            const remaining = getTimerRemainingMs(timer, nowMs);
            const finished = isTimerFinished(timer, nowMs);
            const ringing = finished && !timer.acknowledged;
            const progress = getTimerProgress(timer, nowMs);
            const label = timer.name || (lang === 'de' ? 'Kochtimer' : 'Kitchen Timer');

            return (
              <div
                key={timer.id}
                data-testid="kitchen-timer-card"
                data-status={finished ? 'finished' : timer.status}
                className={`np-card flex flex-col justify-between gap-3 rounded-2xl border p-4 transition ${
                  ringing
                    ? 'animate-pulse border-amber-400/80 bg-amber-500/10'
                    : finished
                      ? 'border-emerald-500/40 bg-emerald-500/5'
                      : timer.status === 'paused'
                        ? 'border-slate-700/80'
                        : 'border-cyan-500/35'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      {ringing && <BellRing className="h-4 w-4 shrink-0 text-amber-300" aria-hidden="true" />}
                      <span className="truncate text-sm font-bold text-white">{label}</span>
                    </div>
                    <div className="mt-0.5 text-[11px] text-slate-400">
                      {finished
                        ? lang === 'de'
                          ? 'Abgelaufen!'
                          : 'Finished!'
                        : timer.status === 'paused'
                          ? lang === 'de'
                            ? 'Pausiert'
                            : 'Paused'
                          : lang === 'de'
                            ? 'Läuft'
                            : 'Running'}
                    </div>
                  </div>
                  <div
                    data-testid="kitchen-timer-remaining"
                    className={`font-mono text-2xl font-bold tabular-nums tracking-tight ${
                      ringing
                        ? 'text-amber-300'
                        : finished
                          ? 'text-emerald-300'
                          : timer.status === 'paused'
                            ? 'text-slate-300'
                            : 'text-white'
                    }`}
                  >
                    {formatTimerClock(remaining)}
                  </div>
                </div>

                {/* Progress Bar */}
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-800" aria-hidden="true">
                  <div
                    className={`h-full transition-all duration-200 ${
                      ringing
                        ? 'bg-amber-400'
                        : finished
                          ? 'bg-emerald-400'
                          : timer.status === 'paused'
                            ? 'bg-slate-500'
                            : 'bg-cyan-400'
                    }`}
                    style={{ width: `${Math.round(progress * 100)}%` }}
                  />
                </div>

                {/* Controls */}
                <div className="flex flex-wrap items-center gap-1.5">
                  {ringing ? (
                    <button
                      type="button"
                      data-testid="kitchen-timer-ack"
                      onClick={() => acknowledgeTimer(timer.id)}
                      className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-lg bg-amber-400 px-3 py-2 text-xs font-bold text-slate-950 transition hover:bg-amber-300"
                    >
                      <Check className="h-4 w-4" />
                      <span>
                        {isRinging
                          ? lang === 'de'
                            ? 'Stopp'
                            : 'Stop'
                          : lang === 'de'
                            ? 'Fertig'
                            : 'Dismiss'}
                      </span>
                    </button>
                  ) : !finished ? (
                    <button
                      type="button"
                      data-testid="kitchen-timer-toggle"
                      onClick={() => toggleTimer(timer.id)}
                      className={`inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-semibold transition ${
                        timer.status === 'running'
                          ? 'border-amber-500/40 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25'
                          : 'border-cyan-500/40 bg-cyan-500/15 text-cyan-200 hover:bg-cyan-500/25'
                      }`}
                    >
                      {timer.status === 'running' ? (
                        <>
                          <Pause className="h-4 w-4" />
                          <span>{lang === 'de' ? 'Pause' : 'Pause'}</span>
                        </>
                      ) : (
                        <>
                          <Play className="h-4 w-4" />
                          <span>{lang === 'de' ? 'Weiter' : 'Resume'}</span>
                        </>
                      )}
                    </button>
                  ) : null}

                  <button
                    type="button"
                    data-testid="kitchen-timer-plus-1"
                    onClick={() => adjustTimer(timer.id, 60_000)}
                    aria-label={lang === 'de' ? '1 Minute hinzufügen' : 'Add 1 minute'}
                    className="inline-flex min-h-[44px] min-w-[52px] items-center justify-center gap-0.5 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-2 text-xs font-semibold text-slate-200 transition hover:border-cyan-500/50 hover:text-white"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>1m</span>
                  </button>

                  <button
                    type="button"
                    data-testid="kitchen-timer-reset"
                    onClick={() => resetTimer(timer.id)}
                    aria-label={lang === 'de' ? 'Zurücksetzen' : 'Reset'}
                    className="inline-flex h-[44px] w-[44px] items-center justify-center rounded-lg border border-slate-700 bg-slate-900 text-slate-300 transition hover:border-slate-600 hover:text-white"
                  >
                    <RotateCcw className="h-4 w-4" />
                  </button>

                  <button
                    type="button"
                    data-testid="kitchen-timer-delete"
                    onClick={() => removeTimer(timer.id)}
                    aria-label={lang === 'de' ? 'Löschen' : 'Delete'}
                    className="inline-flex h-[44px] w-[44px] items-center justify-center rounded-lg border border-rose-500/30 bg-rose-500/10 text-rose-200 transition hover:bg-rose-500/20"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
