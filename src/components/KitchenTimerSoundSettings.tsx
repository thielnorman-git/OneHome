import { Play } from 'lucide-react';
import {
  KITCHEN_TIMER_RING_DURATIONS,
  KITCHEN_TIMER_TONES,
  type KitchenTimerToneId,
} from '@shared/kitchenTimer';
import { useKitchenTimers } from '../context/KitchenTimerContext';
import { useI18n } from '../i18n';

const VOLUME_PRESETS = [
  { value: 30, de: 'Leise', en: 'Low' },
  { value: 70, de: 'Mittel', en: 'Medium' },
  { value: 100, de: 'Laut', en: 'Loud' },
] as const;

/**
 * Signalton, Lautstärke und Klingeldauer der Kochtimer. Gilt für dieses Gerät (localStorage);
 * die Einstellung liegt unter „Mein Profil“, im Timer selbst bleibt nur Ton an/aus.
 */
export function KitchenTimerSoundSettings() {
  const { lang } = useI18n();
  const { soundSettings, updateSoundSettings, previewTone } = useKitchenTimers();

  return (
    <div
      data-testid="kitchen-timer-sound-panel"
      className="space-y-3 rounded-xl border border-slate-800 bg-slate-950/60 p-3 sm:p-3.5"
    >
      {/* Tone selector + Preview */}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
        <div>
          <label
            htmlFor="kitchen-timer-tone-select"
            className="mb-1 block text-[11px] font-medium text-slate-400"
          >
            {lang === 'de' ? 'Signalton' : 'Alarm tone'}
          </label>
          <select
            id="kitchen-timer-tone-select"
            data-testid="kitchen-timer-tone-select"
            value={soundSettings.tone}
            onChange={(e) => updateSoundSettings({ tone: e.target.value as KitchenTimerToneId })}
            className="min-h-[44px] w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-medium text-white focus:border-cyan-500/60 focus:outline-none"
          >
            {KITCHEN_TIMER_TONES.map((tone) => (
              <option key={tone.id} value={tone.id}>
                {lang === 'de' ? tone.labelDe : tone.labelEn}
              </option>
            ))}
          </select>
        </div>
        <button
          type="button"
          data-testid="kitchen-timer-tone-preview"
          onClick={() => previewTone(soundSettings.tone)}
          className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border border-cyan-500/40 bg-cyan-500/15 px-3.5 py-2 text-xs font-semibold text-cyan-200 transition hover:bg-cyan-500/25"
        >
          <Play className="h-3.5 w-3.5" />
          <span>{lang === 'de' ? 'Probehören' : 'Preview'}</span>
        </button>
      </div>

      {/* Volume slider + quick presets */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-2 text-[11px]">
          <label htmlFor="kitchen-timer-volume-slider" className="font-medium text-slate-400">
            {lang === 'de' ? 'Lautstärke' : 'Volume'}
          </label>
          <span className="font-mono font-semibold tabular-nums text-slate-200">
            {soundSettings.volume}%
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex min-h-[44px] min-w-[160px] flex-1 items-center">
            <input
              id="kitchen-timer-volume-slider"
              data-testid="kitchen-timer-volume-slider"
              type="range"
              min={0}
              max={100}
              step={5}
              value={soundSettings.volume}
              onChange={(e) => updateSoundSettings({ volume: Number(e.target.value) })}
              className="h-2 w-full cursor-pointer accent-cyan-400"
            />
          </div>
          <div className="flex flex-wrap items-center gap-1">
            {VOLUME_PRESETS.map((preset) => {
              const selected = soundSettings.volume === preset.value;
              return (
                <button
                  key={preset.value}
                  type="button"
                  onClick={() => updateSoundSettings({ volume: preset.value })}
                  className={`inline-flex min-h-[44px] items-center justify-center rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold transition ${
                    selected
                      ? 'border-cyan-500/50 bg-cyan-500/15 text-cyan-200'
                      : 'border-slate-800 bg-slate-900/70 text-slate-300 hover:border-slate-700'
                  }`}
                >
                  {lang === 'de' ? preset.de : preset.en}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Ring duration selector */}
      <div className="space-y-1.5">
        <div className="text-[11px] font-medium text-slate-400">
          {lang === 'de' ? 'Klingeldauer beim Ablauf' : 'Ring duration when finished'}
        </div>
        <div className="flex flex-wrap gap-1.5">
          {KITCHEN_TIMER_RING_DURATIONS.map((sec) => {
            const selected = soundSettings.ringDurationSec === sec;
            const label =
              sec === 0
                ? lang === 'de'
                  ? 'Bis quittiert'
                  : 'Until dismissed'
                : `${sec} s`;
            return (
              <button
                key={sec}
                type="button"
                data-testid={`kitchen-timer-duration-${sec}`}
                aria-pressed={selected}
                onClick={() => updateSoundSettings({ ringDurationSec: sec })}
                className={`inline-flex min-h-[44px] items-center justify-center rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${
                  selected
                    ? 'border-cyan-500/50 bg-cyan-500/15 text-cyan-200'
                    : 'border-slate-800 bg-slate-900/70 text-slate-300 hover:border-slate-700'
                }`}
              >
                {label}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}