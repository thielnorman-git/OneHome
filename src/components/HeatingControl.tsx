import { Flame, Minus, Plus, Power, Rocket, Sparkles } from 'lucide-react';
import type { SmartHomeEntity } from '@shared/types';
import { clampTemp, climateState, setClimateMode, toggleBoost, type ClimateAction } from '../climate';
import { useI18n } from '../i18n';
import { DeviceValueBadges } from './DeviceValueBadges';
import { readableDeviceName } from '@shared/deviceName';

interface HeatingControlProps {
  entity: SmartHomeEntity;
  onAction: ClimateAction;
}

/** Compact thermostat for the room cards: current and target temperature, steps, modes and boost. */
export function HeatingControl({ entity, onAction }: HeatingControlProps) {
  const { lang } = useI18n();
  const { targetTemp, currentTemp, isOff, isAuto, isManualHeat, isBoost } = climateState(entity);
  const step = (delta: number) =>
    onAction(entity.id, { action: 'set_temperature', value: clampTemp(targetTemp + delta) });
  const stepClass =
    'flex h-[44px] w-[44px] shrink-0 items-center justify-center rounded-full border border-slate-700 bg-slate-900 text-slate-200 transition hover:border-orange-500/50 active:scale-95';
  const modes = [
    { key: 'auto' as const, label: 'Auto', Icon: Sparkles, active: isAuto, color: 'border-cyan-500/50 bg-cyan-500/20 text-cyan-200' },
    { key: 'heat' as const, label: lang === 'de' ? 'Heizen' : 'Heat', Icon: Flame, active: isManualHeat, color: 'border-orange-500/50 bg-orange-500/20 text-orange-300' },
    { key: 'off' as const, label: lang === 'de' ? 'Aus' : 'Off', Icon: Power, active: isOff, color: 'border-slate-600 bg-slate-700/80 text-white' },
  ];
  const modeClass = 'flex min-h-[44px] min-w-0 flex-col items-center justify-center gap-0.5 rounded-xl border text-[11px] font-semibold transition';
  const idleClass = 'border-slate-800 bg-slate-950 text-slate-400 hover:text-slate-200';

  return (
    <div role="group" aria-label={`${lang === 'de' ? 'Heizung' : 'Heating'} ${entity.room}`} className="min-w-0 space-y-1.5">
      <div className="flex min-w-0 items-center justify-between gap-1.5">
        <div className="flex min-w-0 items-center gap-1.5 text-[11px] text-slate-400">
          <Flame className="h-3.5 w-3.5 shrink-0 text-orange-400" aria-hidden="true" />
          <span className="truncate">
            {currentTemp !== undefined
              ? `${lang === 'de' ? 'Ist' : 'Current'} ${currentTemp.toFixed(1)}°C`
              : readableDeviceName(entity.name, entity.room)}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={() => step(-0.5)}
            aria-label={lang === 'de' ? 'Temperatur um 0,5 Grad senken' : 'Decrease temperature by 0.5 degrees'}
            className={stepClass}
          >
            <Minus className="h-4 w-4" aria-hidden="true" />
          </button>
          <span
            data-testid="target-temperature"
            title={lang === 'de' ? 'Soll-Temperatur' : 'Target temperature'}
            className="w-14 text-center font-mono text-base font-bold text-white tabular-nums"
          >
            {targetTemp.toFixed(1)}°
          </span>
          <button
            type="button"
            onClick={() => step(0.5)}
            aria-label={lang === 'de' ? 'Temperatur um 0,5 Grad erhöhen' : 'Increase temperature by 0.5 degrees'}
            className={stepClass}
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </div>

      <div className={`grid gap-1.5 ${entity.source === 'bosch' ? 'grid-cols-4' : 'grid-cols-3'}`}>
        {modes.map(({ key, label, Icon, active, color }) => (
          <button
            key={key}
            type="button"
            aria-pressed={active}
            onClick={() => setClimateMode(entity, key, onAction)}
            className={`${modeClass} ${active ? color : idleClass}`}
          >
            <Icon className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{label}</span>
          </button>
        ))}
        {entity.source === 'bosch' && (
          <button
            type="button"
            aria-pressed={isBoost}
            onClick={() => toggleBoost(entity, onAction)}
            className={`${modeClass} ${isBoost ? 'border-orange-500/50 bg-orange-500/20 text-orange-200' : idleClass}`}
          >
            <Rocket className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Boost</span>
          </button>
        )}
      </div>
      <DeviceValueBadges entity={entity} />
    </div>
  );
}
