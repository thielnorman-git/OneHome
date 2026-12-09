import { useRef, useState } from 'react';
import { Flame, Minus, Plus, Power, SlidersHorizontal, Sparkles } from 'lucide-react';
import type { SmartHomeActionRequest, SmartHomeEntity } from '@shared/types';
import { useI18n } from '../i18n';

interface ThermostatDialProps {
  entity: SmartHomeEntity;
  onAction: (id: string, action: SmartHomeActionRequest) => void;
}

const MIN_TEMP = 5;
const MAX_TEMP = 30;
const START_ANGLE = 135; // bottom-left
const SWEEP_ANGLE = 270; // 270° arc to bottom-right

function polarToCartesian(cx: number, cy: number, r: number, angleDeg: number) {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return {
    x: cx + r * Math.cos(rad),
    y: cy + r * Math.sin(rad),
  };
}

function describeArc(cx: number, cy: number, r: number, startAngle: number, endAngle: number): string {
  const start = polarToCartesian(cx, cy, r, endAngle);
  const end = polarToCartesian(cx, cy, r, startAngle);
  const largeArc = endAngle - startAngle <= 180 ? '0' : '1';
  return `M ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${r} ${r} 0 ${largeArc} 0 ${end.x.toFixed(2)} ${end.y.toFixed(2)}`;
}

export function ThermostatDial({ entity, onAction }: ThermostatDialProps) {
  const { lang } = useI18n();
  const svgRef = useRef<SVGSVGElement>(null);
  const [dragging, setDragging] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);

  const targetTemp =
    typeof entity.numericValue === 'number'
      ? Math.min(MAX_TEMP, Math.max(MIN_TEMP, entity.numericValue))
      : 21;
  const currentTemp =
    typeof entity.attributes.currentTemperature === 'number'
      ? entity.attributes.currentTemperature
      : typeof entity.attributes.currentTemp === 'number'
        ? entity.attributes.currentTemp
        : undefined;

  const opMode = String(entity.attributes.operationMode ?? (entity.state === 'off' ? 'OFF' : 'AUTOMATIC')).toUpperCase();
  const isOff = entity.state === 'off' || targetTemp <= MIN_TEMP;
  const isAuto = !isOff && opMode === 'AUTOMATIC';
  const isManualHeat = !isOff && !isAuto;
  const isHeating =
    !isOff &&
    (entity.state === 'heat' ||
      entity.attributes.boostMode === true ||
      (currentTemp !== undefined && targetTemp > currentTemp + 0.2));

  const statusLabel = isOff
    ? lang === 'de'
      ? 'Aus'
      : 'Off'
    : isHeating
      ? lang === 'de'
        ? 'Heizen'
        : 'Heating'
      : lang === 'de'
        ? 'Leerlauf'
        : 'Idle';

  const ratio = (targetTemp - MIN_TEMP) / (MAX_TEMP - MIN_TEMP);
  const targetAngle = START_ANGLE + ratio * SWEEP_ANGLE;
  const currentRatio =
    currentTemp !== undefined
      ? Math.min(1, Math.max(0, (currentTemp - MIN_TEMP) / (MAX_TEMP - MIN_TEMP)))
      : null;
  const currentAngle = currentRatio !== null ? START_ANGLE + currentRatio * SWEEP_ANGLE : null;

  const cx = 110;
  const cy = 110;
  const radius = 84;
  const trackPath = describeArc(cx, cy, radius, START_ANGLE, START_ANGLE + SWEEP_ANGLE);
  const activePath =
    ratio > 0.005 ? describeArc(cx, cy, radius, START_ANGLE, Math.max(START_ANGLE + 1, targetAngle)) : '';
  const knobPos = polarToCartesian(cx, cy, radius, targetAngle);
  const currentPos = currentAngle !== null ? polarToCartesian(cx, cy, radius, currentAngle) : null;

  const updateTempFromPointer = (clientX: number, clientY: number) => {
    const svg = svgRef.current;
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    const x = clientX - (rect.left + rect.width / 2);
    const y = clientY - (rect.top + rect.height / 2);
    let deg = (Math.atan2(y, x) * 180) / Math.PI + 90;
    if (deg < 0) deg += 360;
    // Map deg into [135..405]
    let relative = deg - START_ANGLE;
    if (relative < -45) relative += 360;
    const clamped = Math.min(SWEEP_ANGLE, Math.max(0, relative));
    const nextTemp = Math.round((MIN_TEMP + (clamped / SWEEP_ANGLE) * (MAX_TEMP - MIN_TEMP)) * 2) / 2;
    if (nextTemp !== targetTemp) {
      onAction(entity.id, { action: 'set_temperature', value: nextTemp });
    }
  };

  const stepTemp = (delta: number) => {
    const next = Math.min(MAX_TEMP, Math.max(MIN_TEMP, Math.round((targetTemp + delta) * 2) / 2));
    onAction(entity.id, { action: 'set_temperature', value: next });
  };

  return (
    <div className="mt-3 flex flex-col items-center rounded-2xl border border-slate-800/90 bg-slate-950/75 p-4">
      {/* Large Circular Arc Dial */}
      <div className="relative flex w-full max-w-[230px] items-center justify-center">
        <svg
          ref={svgRef}
          viewBox="0 0 220 205"
          role="slider"
          tabIndex={0}
          aria-label={`${entity.name} ${lang === 'de' ? 'Zieltemperatur' : 'Target temperature'}`}
          aria-valuemin={MIN_TEMP}
          aria-valuemax={MAX_TEMP}
          aria-valuenow={targetTemp}
          aria-valuetext={`${targetTemp.toFixed(1)}°C`}
          className="h-48 w-full touch-none select-none"
          onKeyDown={(e) => {
            if (e.key === 'ArrowUp' || e.key === 'ArrowRight') {
              e.preventDefault();
              stepTemp(0.5);
            } else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') {
              e.preventDefault();
              stepTemp(-0.5);
            } else if (e.key === 'Home') {
              e.preventDefault();
              onAction(entity.id, { action: 'set_temperature', value: MIN_TEMP });
            } else if (e.key === 'End') {
              e.preventDefault();
              onAction(entity.id, { action: 'set_temperature', value: MAX_TEMP });
            }
          }}
          onPointerDown={(e) => {
            setDragging(true);
            (e.currentTarget as SVGSVGElement).setPointerCapture(e.pointerId);
            updateTempFromPointer(e.clientX, e.clientY);
          }}
          onPointerMove={(e) => {
            if (dragging) updateTempFromPointer(e.clientX, e.clientY);
          }}
          onPointerUp={() => setDragging(false)}
          onPointerCancel={() => setDragging(false)}
        >
          <defs>
            <linearGradient id={`dial-grad-${entity.id}`} x1="0%" y1="100%" x2="100%" y2="0%">
              <stop offset="0%" stopColor={isOff ? '#475569' : isHeating ? '#f59e0b' : '#06b6d4'} />
              <stop offset="100%" stopColor={isOff ? '#64748b' : isHeating ? '#f97316' : '#38bdf8'} />
            </linearGradient>
          </defs>

          {/* Background Track */}
          <path
            d={trackPath}
            fill="none"
            stroke="rgba(51, 65, 85, 0.55)"
            strokeWidth="14"
            strokeLinecap="round"
          />

          {/* Active Value Arc */}
          {activePath && (
            <path
              d={activePath}
              fill="none"
              stroke={`url(#dial-grad-${entity.id})`}
              strokeWidth="14"
              strokeLinecap="round"
            />
          )}

          {/* Current Temperature Tick Marker */}
          {currentPos && (
            <circle
              cx={currentPos.x}
              cy={currentPos.y}
              r="4.5"
              fill="#e2e8f0"
              stroke="#0f172a"
              strokeWidth="2"
            />
          )}

          {/* Draggable Target Knob */}
          <circle
            cx={knobPos.x}
            cy={knobPos.y}
            r="10"
            fill="#ffffff"
            stroke={isOff ? '#64748b' : isHeating ? '#f97316' : '#22d3ee'}
            strokeWidth="3.5"
            className="cursor-grab active:cursor-grabbing"
          />
        </svg>

        {/* Center Temperature & Status Readout */}
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center pt-1 text-center">
          <span
            className={`rounded-full px-2.5 py-0.5 text-[10px] font-semibold tracking-wider uppercase ${
              isOff
                ? 'bg-slate-800 text-slate-400'
                : isHeating
                  ? 'bg-orange-500/20 text-orange-300'
                  : 'bg-cyan-500/15 text-cyan-300'
            }`}
          >
            {statusLabel}
          </span>
          <div className="mt-1 font-mono text-3xl font-bold tracking-tight text-white tabular-nums">
            {targetTemp.toFixed(1)}
            <span className="text-base font-normal text-slate-400">°C</span>
          </div>
          {currentTemp !== undefined && (
            <div className="mt-0.5 text-[11px] text-slate-400 tabular-nums">
              {lang === 'de' ? 'Ist' : 'Current'}: <span className="font-mono text-slate-200">{currentTemp.toFixed(1)}°C</span>
            </div>
          )}
        </div>
      </div>

      {/* Minus / Plus Step Controls */}
      <div className="-mt-3 mb-3 flex items-center gap-6">
        <button
          type="button"
          onClick={() => stepTemp(-0.5)}
          aria-label={lang === 'de' ? 'Temperatur um 0,5 Grad senken' : 'Decrease temperature by 0.5 degrees'}
          className="flex h-11 w-11 items-center justify-center rounded-full border border-slate-700 bg-slate-900 text-slate-200 shadow transition hover:border-cyan-500/50 hover:bg-slate-800 active:scale-95"
          title="-0.5°C"
        >
          <Minus className="h-4 w-4" aria-hidden="true" />
        </button>
        <span className="font-mono text-[11px] text-slate-400">0.5°C</span>
        <button
          type="button"
          onClick={() => stepTemp(0.5)}
          aria-label={lang === 'de' ? 'Temperatur um 0,5 Grad erhöhen' : 'Increase temperature by 0.5 degrees'}
          className="flex h-11 w-11 items-center justify-center rounded-full border border-slate-700 bg-slate-900 text-slate-200 shadow transition hover:border-orange-500/50 hover:bg-slate-800 active:scale-95"
          title="+0.5°C"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      {/* Bottom Mode Bar: Auto / Flamme (Heizen) / Aus */}
      <div className="grid w-full grid-cols-3 gap-1.5 rounded-2xl border border-slate-800 bg-slate-900/90 p-1">
        <button
          type="button"
          aria-pressed={isAuto}
          onClick={() => {
            onAction(entity.id, { action: 'set_mode', mode: 'AUTOMATIC' });
            if (isOff) onAction(entity.id, { action: 'set_temperature', value: 21 });
          }}
          className={`flex flex-col items-center gap-1 rounded-xl py-2 text-[11px] font-semibold transition ${
            isAuto
              ? 'bg-cyan-500/20 text-cyan-200 ring-1 ring-cyan-500/40'
              : 'text-slate-400 hover:bg-slate-800/70 hover:text-slate-200'
          }`}
        >
          <Sparkles className="h-4 w-4" aria-hidden="true" />
          <span>Auto</span>
        </button>

        <button
          type="button"
          aria-pressed={isManualHeat}
          onClick={() => {
            onAction(entity.id, { action: 'set_mode', mode: 'MANUAL' });
            if (isOff) onAction(entity.id, { action: 'set_temperature', value: 21.5 });
          }}
          className={`flex flex-col items-center gap-1 rounded-xl py-2 text-[11px] font-semibold transition ${
            isManualHeat
              ? 'bg-orange-500/20 text-orange-300 ring-1 ring-orange-500/40'
              : 'text-slate-400 hover:bg-slate-800/70 hover:text-slate-200'
          }`}
        >
          <Flame className="h-4 w-4" aria-hidden="true" />
          <span>{lang === 'de' ? 'Heizen' : 'Heat'}</span>
        </button>

        <button
          type="button"
          aria-pressed={isOff}
          onClick={() => {
            onAction(entity.id, { action: 'set_mode', mode: 'MANUAL' });
            onAction(entity.id, { action: 'set_temperature', value: MIN_TEMP });
          }}
          className={`flex flex-col items-center gap-1 rounded-xl py-2 text-[11px] font-semibold transition ${
            isOff
              ? 'bg-slate-700/80 text-white ring-1 ring-slate-600'
              : 'text-slate-400 hover:bg-slate-800/70 hover:text-slate-200'
          }`}
        >
          <Power className="h-4 w-4" aria-hidden="true" />
          <span>{lang === 'de' ? 'Aus' : 'Off'}</span>
        </button>
      </div>

      {/* Collapsible Bosch Schedule / Calibration Controls */}
      {entity.source === 'bosch' && (
        <div className="mt-2.5 w-full">
          <button
            type="button"
            aria-expanded={showAdvanced}
            onClick={() => setShowAdvanced((v) => !v)}
            className="flex w-full items-center justify-center gap-1.5 py-1 text-[11px] text-slate-400 hover:text-slate-200"
          >
            <SlidersHorizontal className="h-3 w-3" />
            <span>
              {showAdvanced
                ? lang === 'de'
                  ? 'Zeitplan & Kalibrierung ausblenden'
                  : 'Hide Schedule & Calibration'
                : lang === 'de'
                  ? 'Zeitplan, Boost & Kalibrierung'
                  : 'Schedule, Boost & Calibration'}
            </span>
          </button>

          {showAdvanced && (
            <div className="mt-2 space-y-2.5 rounded-xl border border-slate-800 bg-slate-900/70 p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] text-slate-400">{lang === 'de' ? 'Zeitplan' : 'Schedule'}</span>
                <div className="flex gap-1">
                  {(['DEFAULT', 'BOOST'] as const).map((sched) => (
                    <button
                      key={sched}
                      type="button"
                      onClick={() => onAction(entity.id, { action: 'set_schedule', schedule: sched })}
                      className={`rounded-md border px-2 py-0.5 text-[10px] font-semibold transition ${
                        entity.attributes.activeSchedule === sched ||
                        (sched === 'BOOST' && entity.attributes.boostMode === true)
                          ? 'border-orange-500/50 bg-orange-500/20 text-orange-200'
                          : 'border-slate-800 bg-slate-950 text-slate-400 hover:text-white'
                      }`}
                    >
                      {sched === 'BOOST' ? 'Boost' : 'Auto'}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1">
                <div className="flex justify-between text-[11px] text-slate-400">
                  <span>{lang === 'de' ? 'Kalibrierung (Offset)' : 'Calibration Offset'}</span>
                  <span className="font-mono text-cyan-300 tabular-nums">
                    {typeof entity.attributes.temperatureOffset === 'number'
                      ? `${entity.attributes.temperatureOffset > 0 ? '+' : ''}${entity.attributes.temperatureOffset}°C`
                      : '0.0°C'}
                  </span>
                </div>
                <input
                  type="range"
                  aria-label={lang === 'de' ? 'Kalibrierung (Offset)' : 'Calibration Offset'}
                  min={-5}
                  max={5}
                  step={0.5}
                  value={
                    typeof entity.attributes.temperatureOffset === 'number'
                      ? entity.attributes.temperatureOffset
                      : 0
                  }
                  onChange={(e) =>
                    onAction(entity.id, { action: 'set_calibration', offset: Number(e.target.value) })
                  }
                  className="w-full"
                />
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
