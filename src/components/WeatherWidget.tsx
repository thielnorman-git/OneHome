import { useDeviceWeather } from '../weatherUnits';
import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Cloud,
  Compass,
  Droplets,
  Eye,
  Flower2,
  Gauge,
  Info,
  RefreshCw,
  Sun,
  Sunrise,
  Sunset,
  Thermometer,
  Wind,
} from 'lucide-react';
import type { WeatherForecastData, WidgetSize } from '@shared/types';
import { useI18n } from '../i18n';
import {
  WeatherGlyph,
  WeatherHourlyChart,
  formatDaylightMinutes,
  formatHourLabel,
  getAqiMeta,
  getConditionLabel,
  getPollenMeta,
  getUvMeta,
} from './weatherUtils';

export interface WeatherWidgetProps {
  weather: WeatherForecastData | null;
  compact?: boolean;
  /** Follow the preset radius tokens. */
  rounded?: boolean;
  size?: WidgetSize;
  onRefresh?: () => void;
  onConfigure?: () => void;
}

type WeatherTab = 'overview' | 'hourly' | 'daily' | 'air';

function WeatherWidgetSwiss({ weather, compact = false, size, onRefresh, onConfigure, rounded = false }: WeatherWidgetProps) {
  const { t, locale, lang } = useI18n();
  const effectiveSize: WidgetSize = compact ? 'sm' : (size ?? 'lg');
  const [activeTab, setActiveTab] = useState<WeatherTab>('overview');
  const [selectedDayIdx, setSelectedDayIdx] = useState<number>(0);

  const weekBounds = useMemo(() => {
    const days = weather?.daily ?? [];
    if (!days.length) return { min: 0, max: 20 };
    const min = Math.min(...days.map((d) => d.minTemp));
    const max = Math.max(...days.map((d) => d.maxTemp));
    return { min, max: Math.max(min + 1, max) };
  }, [weather?.daily]);

  // `rounded` follows the preset radius tokens (overview); without it the fixed 2px look stays (kiosk).
  const panel = rounded ? 'rounded-2xl' : 'rounded-[2px]';
  const box = rounded ? 'rounded-xl' : 'rounded-[2px]';
  const control = rounded ? 'rounded-lg' : 'rounded-[2px]';
  const chip = rounded ? 'rounded-md' : 'rounded-[2px]';
  const frame = rounded ? 'overflow-hidden rounded-xl' : '';

  if (!weather) {
    return (
      <div className={`flex items-center justify-between ${panel} border border-slate-800 bg-slate-900 p-4 text-xs text-slate-400`}>
        <span>{t('weather.unavailable')}</span>
        {onConfigure && (
          <button
            type="button"
            onClick={onConfigure}
            className={`${control} border border-slate-700 bg-slate-950 px-2.5 py-1 text-xs font-medium text-amber-400 transition-colors hover:border-amber-400`}
          >
            {lang === 'de' ? 'Wetter konfigurieren' : 'Configure Weather'}
          </button>
        )}
      </div>
    );
  }

  const unitSymbol = `°${weather.units}`;
  const today = weather.daily[0];
  const curCondition = getConditionLabel(weather.current, lang);
  const uvMeta = getUvMeta(weather.current.uvIndex ?? today?.uvIndexMax, lang);
  const aqiMeta = getAqiMeta(weather.airQuality?.aqiCategory, lang);
  const hourly = weather.hourly ?? [];
  const compactHourly = hourly.filter((_, idx) => idx % 3 === 0).slice(0, 8);
  const selectedDay = weather.daily[selectedDayIdx] ?? today;
  const updatedTime = new Date(weather.updatedAt).toLocaleTimeString(locale, {
    hour: '2-digit',
    minute: '2-digit',
  });

  if (effectiveSize === 'sm') {
    return (
      <div className={`flex h-full flex-col justify-between gap-3 ${panel} border border-slate-800 bg-slate-900 p-4`}>
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <WeatherGlyph
              icon={weather.current.icon}
              isDay={weather.current.isDay ?? true}
              className="h-7 w-7"
              tone="swiss"
            />
            <div>
              <div className="flex items-baseline gap-2">
                <span className="font-mono text-2xl font-semibold text-slate-100 tabular-nums">
                  {weather.current.temp}
                  {unitSymbol}
                </span>
                {today && (
                  <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                    {today.maxTemp}°/{today.minTemp}°
                  </span>
                )}
              </div>
              <div className="text-xs text-slate-400">
                {weather.locationName} · {curCondition}
              </div>
            </div>
          </div>
          {weather.airQuality?.europeanAqi !== undefined && (
            <span className={`font-mono text-[10px] font-semibold tabular-nums ${aqiMeta.colorClass}`}>
              AQI {weather.airQuality.europeanAqi}
            </span>
          )}
        </div>
        <div className={`grid grid-cols-3 gap-px border border-slate-800 bg-slate-800 ${frame}`}>
          {weather.daily.slice(0, 3).map((d, idx) => (
            <div key={d.date} className="bg-slate-950 px-2 py-1.5 text-center">
              <div className="text-[10px] font-medium tracking-wider text-slate-400 uppercase">
                {idx === 0
                  ? t('weather.today')
                  : new Date(`${d.date}T12:00:00`).toLocaleDateString(locale, { weekday: 'short' })}
              </div>
              <WeatherGlyph icon={d.icon} className="mx-auto my-1 h-4 w-4" tone="swiss" />
              <div className="font-mono text-[10px] text-slate-200 tabular-nums">
                {d.maxTemp}°/{d.minTemp}°
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  const tabs: Array<{ id: WeatherTab; label: string }> = [
    { id: 'overview', label: lang === 'de' ? 'Übersicht' : 'Overview' },
    { id: 'hourly', label: lang === 'de' ? '24 Std.' : '24h' },
    { id: 'daily', label: lang === 'de' ? '7 Tage' : '7 Days' },
    { id: 'air', label: lang === 'de' ? 'Luft & Sonne' : 'Air & Sun' },
  ];

  const pollenItems = weather.airQuality?.pollen
    ? [
        { key: 'alder', label: lang === 'de' ? 'Erle' : 'Alder', value: weather.airQuality.pollen.alder },
        { key: 'birch', label: lang === 'de' ? 'Birke' : 'Birch', value: weather.airQuality.pollen.birch },
        { key: 'grass', label: lang === 'de' ? 'Gräser' : 'Grass', value: weather.airQuality.pollen.grass },
        { key: 'mugwort', label: lang === 'de' ? 'Beifuß' : 'Mugwort', value: weather.airQuality.pollen.mugwort },
        { key: 'olive', label: lang === 'de' ? 'Olive' : 'Olive', value: weather.airQuality.pollen.olive },
        { key: 'ragweed', label: lang === 'de' ? 'Ambrosia' : 'Ragweed', value: weather.airQuality.pollen.ragweed },
      ]
    : [];

  return (
    <div className={`flex h-full flex-col justify-between ${panel} ${rounded ? 'overflow-hidden' : ''} border border-slate-800 bg-slate-900 shadow-none`}>
      {/* Header bar with integrated sub-tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 px-5 py-2.5">
        <div className="flex items-center gap-2.5">
          <span className="h-1.5 w-1.5 rounded-full bg-cyan-400" />
          <span className="text-xs font-medium tracking-wider text-slate-400 uppercase">
            {lang === 'de' ? 'Wetter' : 'Weather'}
          </span>
          <span className="text-slate-700">/</span>
          <span className="text-xs font-medium text-slate-200">{weather.locationName}</span>
          <span className="hidden font-mono text-[10px] text-slate-500 tabular-nums sm:inline">
            · {updatedTime}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className={`flex border border-slate-800 bg-slate-950 ${rounded ? 'rounded-lg' : ''}`}>
            {tabs.map((tab) => {
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`border-r border-slate-800 px-2.5 py-1 text-[11px] font-medium tracking-wide transition-colors last:border-r-0 ${rounded ? 'first:rounded-l-lg last:rounded-r-lg' : ''} ${
                    active
                      ? 'bg-slate-900 text-amber-400'
                      : 'text-slate-400 hover:bg-slate-900/60 hover:text-slate-200'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          {onRefresh && (
            <button
              type="button"
              onClick={onRefresh}
              className={`${control} border border-slate-800 bg-slate-950 p-1.5 text-slate-400 transition-colors hover:border-slate-600 hover:text-slate-100`}
              title={t('action.refresh')}
            >
              <RefreshCw className="h-3.5 w-3.5" />
            </button>
          )}
          {onConfigure && (
            <button
              type="button"
              onClick={onConfigure}
              className={`${control} border border-slate-800 bg-slate-950 px-2.5 py-1 text-[11px] font-medium text-slate-400 transition-colors hover:border-slate-600 hover:text-slate-100`}
            >
              {lang === 'de' ? 'Standort' : 'Location'}
            </button>
          )}
        </div>
      </div>

      {/* TAB 1: OVERVIEW */}
      {activeTab === 'overview' && (
        <div className="flex flex-1 flex-col justify-between">
          {/* Hero + Advisories */}
          <div className="flex flex-wrap items-center justify-between gap-4 px-5 py-4">
            <div className="flex items-center gap-4">
              <div className={`flex h-13 w-13 shrink-0 items-center justify-center ${box} border border-slate-800 bg-slate-950`}>
                <WeatherGlyph
                  icon={weather.current.icon}
                  isDay={weather.current.isDay ?? true}
                  className="h-7 w-7"
                  tone="swiss"
                />
              </div>
              <div>
                <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
                  <span className="font-mono text-3xl font-semibold tracking-tight text-slate-100 tabular-nums">
                    {weather.current.temp}
                    {unitSymbol}
                  </span>
                  <span className="text-xs font-medium tracking-wider text-amber-400 uppercase">
                    {curCondition}
                  </span>
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11px] text-slate-400 tabular-nums">
                  <span>
                    {t('weather.feelsLike')} {weather.current.feelsLike}
                    {unitSymbol}
                  </span>
                  {today && (
                    <span>
                      H:{today.maxTemp}° · T:{today.minTemp}°
                    </span>
                  )}
                  {(weather.current.precipitationMm ?? 0) > 0 && (
                    <span className="text-cyan-400">
                      {weather.current.precipitationMm?.toFixed(1)} mm/h
                    </span>
                  )}
                </div>
              </div>
            </div>

            {/* Smart Daily Advisories */}
            {weather.advisories && weather.advisories.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {weather.advisories.map((adv, i) => (
                  <span
                    key={`${adv.kind}-${i}`}
                    className={`inline-flex items-center gap-1.5 ${chip} border px-2 py-1 text-[11px] font-medium ${
                      adv.level === 'warn'
                        ? 'border-amber-500/50 bg-amber-500/10 text-amber-300'
                        : 'border-slate-800 bg-slate-950 text-slate-300'
                    }`}
                  >
                    {adv.level === 'warn' ? (
                      <AlertTriangle className="h-3 w-3 shrink-0 text-amber-400" />
                    ) : (
                      <Info className="h-3 w-3 shrink-0 text-cyan-400" />
                    )}
                    <span>{lang === 'de' ? adv.textDe : adv.textEn}</span>
                  </span>
                ))}
              </div>
            )}
          </div>

          {/* Technical Telemetry Matrix: 4 cells in md, full 6 cells in lg */}
          <div
            className={`grid gap-px border-y border-slate-800 bg-slate-800 ${
              effectiveSize === 'md' ? 'grid-cols-2 sm:grid-cols-4' : 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-6'
            }`}
          >
            {/* Wind */}
            <div className="bg-slate-950/75 px-3.5 py-2.5">
              <div className="flex items-center gap-1.5 text-[10px] font-medium tracking-wider text-slate-500 uppercase">
                <Wind className="h-3 w-3 text-slate-400" />
                {lang === 'de' ? 'Wind' : 'Wind'}
              </div>
              <div className="mt-1 font-mono text-xs font-semibold text-slate-100 tabular-nums">
                {weather.current.windKmh} km/h{' '}
                {weather.current.windDirectionLabel && (
                  <span className="text-amber-400">{weather.current.windDirectionLabel}</span>
                )}
              </div>
              <div className="mt-0.5 font-mono text-[10px] text-slate-500 tabular-nums">
                {weather.current.windGustsKmh !== undefined
                  ? `${lang === 'de' ? 'Böen' : 'Gusts'} ${weather.current.windGustsKmh} km/h`
                  : '—'}
              </div>
            </div>

            {/* Humidity & Dew Point */}
            <div className="bg-slate-950/75 px-3.5 py-2.5">
              <div className="flex items-center gap-1.5 text-[10px] font-medium tracking-wider text-slate-500 uppercase">
                <Droplets className="h-3 w-3 text-cyan-400" />
                {lang === 'de' ? 'Feuchte' : 'Humidity'}
              </div>
              <div className="mt-1 font-mono text-xs font-semibold text-slate-100 tabular-nums">
                {weather.current.humidity}%
              </div>
              <div className="mt-0.5 font-mono text-[10px] text-slate-500 tabular-nums">
                {weather.current.dewPoint !== undefined
                  ? `${lang === 'de' ? 'Taupunkt' : 'Dew'} ${weather.current.dewPoint}${unitSymbol}`
                  : '—'}
              </div>
            </div>

            {/* Pressure & Clouds (shown in lg) */}
            {effectiveSize === 'lg' && (
            <div className="bg-slate-950/75 px-3.5 py-2.5">
              <div className="flex items-center gap-1.5 text-[10px] font-medium tracking-wider text-slate-500 uppercase">
                <Gauge className="h-3 w-3 text-slate-400" />
                {lang === 'de' ? 'Luftdruck' : 'Pressure'}
              </div>
              <div className="mt-1 font-mono text-xs font-semibold text-slate-100 tabular-nums">
                {weather.current.pressureHpa !== undefined ? `${weather.current.pressureHpa} hPa` : '—'}
              </div>
              <div className="mt-0.5 font-mono text-[10px] text-slate-500 tabular-nums">
                {weather.current.cloudCoverPct !== undefined
                  ? `${lang === 'de' ? 'Wolken' : 'Clouds'} ${weather.current.cloudCoverPct}%`
                  : '—'}
              </div>
            </div>
            )}

            {/* UV Index */}
            <div className="bg-slate-950/75 px-3.5 py-2.5">
              <div className="flex items-center gap-1.5 text-[10px] font-medium tracking-wider text-slate-500 uppercase">
                <Sun className="h-3 w-3 text-amber-400" />
                UV-Index
              </div>
              <div className="mt-1 flex items-baseline gap-1.5 font-mono text-xs font-semibold tabular-nums">
                <span className="text-slate-100">
                  {weather.current.uvIndex !== undefined ? weather.current.uvIndex.toFixed(1) : '—'}
                </span>
                <span className={`text-[10px] ${uvMeta.colorClass}`}>{uvMeta.label}</span>
              </div>
              <div className="mt-0.5 font-mono text-[10px] text-slate-500 tabular-nums">
                {today?.uvIndexMax !== undefined ? `Max ${today.uvIndexMax.toFixed(1)}` : '—'}
              </div>
            </div>

            {/* Sun / Daylight */}
            <div className="bg-slate-950/75 px-3.5 py-2.5">
              <div className="flex items-center gap-1.5 text-[10px] font-medium tracking-wider text-slate-500 uppercase">
                <Sunrise className="h-3 w-3 text-amber-400" />
                {lang === 'de' ? 'Sonne' : 'Sun'}
              </div>
              <div className="mt-1 font-mono text-xs font-semibold text-slate-100 tabular-nums">
                {weather.sun ? `${weather.sun.sunrise} – ${weather.sun.sunset}` : '—'}
              </div>
              {weather.sun ? (
                <div className="mt-1 flex items-center gap-1.5">
                  <div className="h-1 flex-1 bg-slate-800">
                    <div
                      className="h-full bg-amber-400"
                      style={{ width: `${weather.sun.progressPct}%` }}
                    />
                  </div>
                  <span className="font-mono text-[9px] text-slate-500 tabular-nums">
                    {weather.sun.sunshineHours !== undefined ? `${weather.sun.sunshineHours}h` : ''}
                  </span>
                </div>
              ) : (
                <div className="mt-0.5 font-mono text-[10px] text-slate-500">—</div>
              )}
            </div>

            {/* Air Quality or Visibility (shown in lg) */}
            {effectiveSize === 'lg' && (
            <div className="bg-slate-950/75 px-3.5 py-2.5">
              <div className="flex items-center gap-1.5 text-[10px] font-medium tracking-wider text-slate-500 uppercase">
                <Eye className="h-3 w-3 text-emerald-400" />
                {weather.airQuality?.europeanAqi !== undefined
                  ? lang === 'de'
                    ? 'Luft (AQI)'
                    : 'Air (AQI)'
                  : lang === 'de'
                    ? 'Sicht'
                    : 'Visibility'}
              </div>
              {weather.airQuality?.europeanAqi !== undefined ? (
                <>
                  <div className="mt-1 flex items-baseline gap-1.5 font-mono text-xs font-semibold tabular-nums">
                    <span className="text-slate-100">{weather.airQuality.europeanAqi}</span>
                    <span className={`text-[10px] ${aqiMeta.colorClass}`}>{aqiMeta.label}</span>
                  </div>
                  <div className="mt-0.5 font-mono text-[10px] text-slate-500 tabular-nums">
                    {weather.airQuality.pm25 !== undefined ? `PM2.5 ${weather.airQuality.pm25}` : 'EU-CAMS'}
                  </div>
                </>
              ) : (
                <>
                  <div className="mt-1 font-mono text-xs font-semibold text-slate-100 tabular-nums">
                    {weather.current.visibilityKm !== undefined ? `${weather.current.visibilityKm} km` : '—'}
                  </div>
                  <div className="mt-0.5 font-mono text-[10px] text-slate-500">
                    {lang === 'de' ? 'Sichtweite' : 'Range'}
                  </div>
                </>
              )}
            </div>
            )}
          </div>

          {/* Compact 24h Strip (3h steps, shown in lg) */}
          {effectiveSize === 'lg' && compactHourly.length > 0 && (
            <div className="border-b border-slate-800 px-5 py-3">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-[10px] font-medium tracking-wider text-slate-500 uppercase">
                  {lang === 'de' ? 'Nächste 24 Stunden' : 'Next 24 Hours'}
                </span>
                <button
                  type="button"
                  onClick={() => setActiveTab('hourly')}
                  className="font-mono text-[10px] text-amber-400 hover:underline"
                >
                  {lang === 'de' ? 'Verlauf & Diagramm →' : 'Chart & Hourly →'}
                </button>
              </div>
              <div className={`grid grid-cols-4 gap-px border border-slate-800 bg-slate-800 sm:grid-cols-8 ${frame}`}>
                {compactHourly.map((h, idx) => (
                  <div
                    key={h.time}
                    className={`px-2 py-2 text-center ${idx === 0 ? 'bg-slate-950' : 'bg-slate-900'}`}
                  >
                    <div
                      className={`font-mono text-[10px] tabular-nums ${
                        idx === 0 ? 'font-semibold text-amber-400' : 'text-slate-500'
                      }`}
                    >
                      {formatHourLabel(h.time, idx, lang)}
                    </div>
                    <WeatherGlyph
                      icon={h.icon}
                      isDay={h.isDay ?? true}
                      className="mx-auto my-1 h-4 w-4"
                      tone="swiss"
                    />
                    <div className="font-mono text-xs font-semibold text-slate-100 tabular-nums">
                      {h.temp}°
                    </div>
                    <div className="mt-0.5 font-mono text-[9px] text-cyan-400 tabular-nums">
                      {h.precipProb > 0 ? `${h.precipProb}%` : '·'}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 5-Day (md) or 7-Day (lg) Interactive Hairline Matrix */}
          <div
            className={`grid gap-px bg-slate-800 ${
              effectiveSize === 'md' ? 'grid-cols-5' : 'grid-cols-4 sm:grid-cols-7'
            }`}
          >
            {weather.daily.slice(0, effectiveSize === 'md' ? 5 : 7).map((day, idx) => {
              const isSelected = idx === selectedDayIdx;
              const leftPct = ((day.minTemp - weekBounds.min) / (weekBounds.max - weekBounds.min)) * 100;
              const widthPct = Math.max(
                10,
                ((day.maxTemp - day.minTemp) / (weekBounds.max - weekBounds.min)) * 100
              );
              return (
                <button
                  key={day.date}
                  type="button"
                  onClick={() => setSelectedDayIdx(idx)}
                  className={`px-2.5 py-2.5 text-center transition-colors ${rounded ? 'focus-visible:-outline-offset-2' : ''} ${
                    isSelected
                      ? 'border-t-2 border-t-amber-400 bg-slate-950'
                      : 'bg-slate-900 hover:bg-slate-950/70'
                  }`}
                >
                  <div
                    className={`text-[10px] font-medium tracking-wider uppercase ${
                      idx === 0 || isSelected ? 'text-amber-400' : 'text-slate-400'
                    }`}
                  >
                    {idx === 0
                      ? t('weather.today')
                      : new Date(`${day.date}T12:00:00`).toLocaleDateString(locale, { weekday: 'short' })}
                  </div>
                  <WeatherGlyph icon={day.icon} className="mx-auto my-1.5 h-4 w-4" tone="swiss" />
                  <div className="font-mono text-xs font-semibold text-slate-100 tabular-nums">
                    {day.maxTemp}° <span className="font-normal text-slate-500">{day.minTemp}°</span>
                  </div>
                  {/* Relative week temperature span bar */}
                  <div className="mx-auto mt-1.5 h-1 w-full max-w-[56px] bg-slate-800">
                    <div
                      className="h-full bg-amber-400/80"
                      style={{ marginLeft: `${leftPct}%`, width: `${Math.min(100 - leftPct, widthPct)}%` }}
                    />
                  </div>
                  <div className="mt-1 font-mono text-[10px] text-cyan-400 tabular-nums">
                    {day.precipProb > 0 ? `${day.precipProb}%` : '—'}
                  </div>
                </button>
              );
            })}
          </div>

          {/* Selected Day Compact Detail Footer (lg) */}
          {effectiveSize === 'lg' && selectedDay && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800 bg-slate-950 px-5 py-2 font-mono text-[11px] text-slate-400 tabular-nums">
              <span className="font-sans text-xs font-medium text-slate-200">
                {selectedDayIdx === 0
                  ? t('weather.today')
                  : new Date(`${selectedDay.date}T12:00:00`).toLocaleDateString(locale, {
                      weekday: 'long',
                      day: '2-digit',
                      month: '2-digit',
                    })}
                {' · '}
                <span className="text-amber-400">{getConditionLabel(selectedDay, lang)}</span>
              </span>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[10px]">
                {selectedDay.precipSumMm !== undefined && (
                  <span className="text-cyan-400">
                    {lang === 'de' ? 'Regen' : 'Rain'}: {selectedDay.precipProb}% ({selectedDay.precipSumMm.toFixed(1)}{' '}
                    mm)
                  </span>
                )}
                {selectedDay.sunshineHours !== undefined && (
                  <span>
                    {lang === 'de' ? 'Sonne' : 'Sun'}: {selectedDay.sunshineHours}h
                  </span>
                )}
                {selectedDay.windMaxKmh !== undefined && (
                  <span>
                    Wind: {selectedDay.windMaxKmh}
                    {selectedDay.windGustsMaxKmh ? `/${selectedDay.windGustsMaxKmh}` : ''} km/h{' '}
                    {selectedDay.windDirectionLabel ?? ''}
                  </span>
                )}
                {selectedDay.uvIndexMax !== undefined && <span>UV max {selectedDay.uvIndexMax.toFixed(1)}</span>}
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 2: 24-HOUR FORECAST */}
      {activeTab === 'hourly' && (
        <div className="flex flex-1 flex-col gap-4 p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-xs font-medium tracking-wider text-slate-400 uppercase">
                {lang === 'de' ? '24-Stunden-Verlauf' : '24-Hour Timeline'}
              </div>
              <div className="mt-0.5 text-[11px] text-slate-500">
                {lang === 'de'
                  ? 'Temperaturkurve (Gold) & Regenwahrscheinlichkeit (Cyan)'
                  : 'Temperature curve (Gold) & precipitation probability (Cyan)'}
              </div>
            </div>
            {hourly.length > 0 && (
              <div className="font-mono text-[11px] text-slate-400 tabular-nums">
                Min {Math.min(...hourly.map((h) => h.temp))}
                {unitSymbol} · Max {Math.max(...hourly.map((h) => h.temp))}
                {unitSymbol}
              </div>
            )}
          </div>

          <div className={`${box} border border-slate-800 bg-slate-950 p-3`}>
            <WeatherHourlyChart hourly={hourly} unitSymbol={unitSymbol} variant="swiss" lang={lang} />
          </div>

          <div className={`overflow-x-auto border border-slate-800 ${rounded ? 'rounded-xl' : ''}`}>
            <div className="grid min-w-[640px] grid-cols-12 gap-px bg-slate-800">
              {hourly.filter((_, idx) => idx % 2 === 0).slice(0, 12).map((h, idx) => (
                <div
                  key={h.time}
                  className={`px-2 py-2.5 text-center ${idx === 0 ? 'bg-slate-950' : 'bg-slate-900'}`}
                >
                  <div
                    className={`font-mono text-[10px] tabular-nums ${
                      idx === 0 ? 'font-semibold text-amber-400' : 'text-slate-500'
                    }`}
                  >
                    {formatHourLabel(h.time, idx, lang)}
                  </div>
                  <WeatherGlyph
                    icon={h.icon}
                    isDay={h.isDay ?? true}
                    className="mx-auto my-1.5 h-4 w-4"
                    tone="swiss"
                  />
                  <div className="font-mono text-xs font-semibold text-slate-100 tabular-nums">
                    {h.temp}°
                  </div>
                  <div className="mt-1 font-mono text-[10px] text-cyan-400 tabular-nums">
                    {h.precipProb > 0 ? `${h.precipProb}%` : '—'}
                  </div>
                  <div className="font-mono text-[9px] text-slate-500 tabular-nums">
                    {h.precipMm > 0 ? `${h.precipMm}mm` : `${h.windKmh}km/h`}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: 7-DAY DETAILED TABLE */}
      {activeTab === 'daily' && (
        <div className="flex-1 divide-y divide-slate-800">
          <div className="grid grid-cols-12 gap-2 bg-slate-950 px-5 py-2 text-[10px] font-medium tracking-wider text-slate-500 uppercase">
            <div className="col-span-3">{lang === 'de' ? 'Tag' : 'Day'}</div>
            <div className="col-span-3">{lang === 'de' ? 'Temperatur' : 'Temperature'}</div>
            <div className="col-span-2 text-right">{lang === 'de' ? 'Regen' : 'Precip'}</div>
            <div className="col-span-2 text-right">{lang === 'de' ? 'Wind / UV' : 'Wind / UV'}</div>
            <div className="col-span-2 text-right">{lang === 'de' ? 'Sonne' : 'Sun'}</div>
          </div>
          {weather.daily.slice(0, 7).map((day, idx) => {
            const leftPct = ((day.minTemp - weekBounds.min) / (weekBounds.max - weekBounds.min)) * 100;
            const widthPct = Math.max(
              8,
              ((day.maxTemp - day.minTemp) / (weekBounds.max - weekBounds.min)) * 100
            );
            return (
              <div
                key={day.date}
                className={`grid grid-cols-12 items-center gap-2 px-5 py-2.5 text-xs ${
                  idx === 0 ? 'bg-slate-950/60' : 'bg-slate-900'
                }`}
              >
                <div className="col-span-3 flex items-center gap-2.5">
                  <WeatherGlyph icon={day.icon} className="h-4 w-4 shrink-0" tone="swiss" />
                  <div className="min-w-0">
                    <div className={`truncate font-medium ${idx === 0 ? 'text-amber-400' : 'text-slate-100'}`}>
                      {idx === 0
                        ? t('weather.today')
                        : new Date(`${day.date}T12:00:00`).toLocaleDateString(locale, {
                            weekday: 'short',
                            day: '2-digit',
                            month: '2-digit',
                          })}
                    </div>
                    <div className="truncate text-[10px] text-slate-500">{getConditionLabel(day, lang)}</div>
                  </div>
                </div>

                <div className="col-span-3 flex items-center gap-2 font-mono text-xs tabular-nums">
                  <span className="w-7 text-right text-slate-500">{day.minTemp}°</span>
                  <div className="h-1.5 flex-1 bg-slate-800">
                    <div
                      className="h-full bg-amber-400"
                      style={{ marginLeft: `${leftPct}%`, width: `${Math.min(100 - leftPct, widthPct)}%` }}
                    />
                  </div>
                  <span className="w-7 font-semibold text-slate-100">{day.maxTemp}°</span>
                </div>

                <div className="col-span-2 text-right font-mono text-[11px] tabular-nums">
                  <div className={day.precipProb > 0 ? 'text-cyan-400' : 'text-slate-500'}>
                    {day.precipProb}%
                  </div>
                  <div className="text-[10px] text-slate-500">
                    {day.precipSumMm !== undefined ? `${day.precipSumMm.toFixed(1)} mm` : '—'}
                  </div>
                </div>

                <div className="col-span-2 text-right font-mono text-[11px] tabular-nums">
                  <div className="text-slate-200">
                    {day.windMaxKmh !== undefined ? `${day.windMaxKmh} km/h` : '—'}
                  </div>
                  <div className="text-[10px] text-slate-500">
                    UV {day.uvIndexMax !== undefined ? day.uvIndexMax.toFixed(1) : '—'}
                  </div>
                </div>

                <div className="col-span-2 text-right font-mono text-[11px] tabular-nums">
                  <div className="text-amber-300">
                    {day.sunshineHours !== undefined ? `${day.sunshineHours} h` : '—'}
                  </div>
                  <div className="text-[10px] text-slate-500">
                    {day.sunrise && day.sunset ? `${day.sunrise}–${day.sunset}` : '—'}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* TAB 4: AIR QUALITY, POLLEN & SUN/ATMOSPHERE */}
      {activeTab === 'air' && (
        <div className="grid flex-1 grid-cols-1 gap-px bg-slate-800 md:grid-cols-2">
          {/* Left: Sun & Atmosphere */}
          <div className="space-y-4 bg-slate-900 p-5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium tracking-wider text-slate-400 uppercase">
                {lang === 'de' ? 'Sonne & Atmosphäre' : 'Sun & Atmosphere'}
              </span>
              {weather.sun && (
                <span className="font-mono text-[11px] text-amber-400 tabular-nums">
                  {formatDaylightMinutes(weather.sun.daylightMinutes)}
                </span>
              )}
            </div>

            {weather.sun && (
              <div className={`${box} border border-slate-800 bg-slate-950 p-3.5`}>
                <div className="flex items-center justify-between font-mono text-xs tabular-nums">
                  <span className="inline-flex items-center gap-1.5 text-amber-300">
                    <Sunrise className="h-3.5 w-3.5" /> {weather.sun.sunrise}
                  </span>
                  <span className="text-[10px] text-slate-500">
                    {weather.sun.isDaylight
                      ? `${weather.sun.progressPct}% ${lang === 'de' ? 'Tageslicht' : 'daylight'}`
                      : lang === 'de'
                        ? 'Nacht'
                        : 'Night'}
                  </span>
                  <span className="inline-flex items-center gap-1.5 text-orange-300">
                    <Sunset className="h-3.5 w-3.5" /> {weather.sun.sunset}
                  </span>
                </div>
                <div className="mt-2.5 h-1.5 w-full bg-slate-800">
                  <div
                    className="h-full bg-amber-400"
                    style={{ width: `${weather.sun.progressPct}%` }}
                  />
                </div>
                {weather.sun.sunshineHours !== undefined && (
                  <div className="mt-2 flex justify-between font-mono text-[10px] text-slate-500 tabular-nums">
                    <span>{lang === 'de' ? 'Erwartete Sonnenstunden' : 'Expected sunshine'}</span>
                    <span className="text-slate-200">{weather.sun.sunshineHours} h</span>
                  </div>
                )}
              </div>
            )}

            <div className={`grid grid-cols-2 gap-px border border-slate-800 bg-slate-800 ${frame}`}>
              <div className="bg-slate-950 p-3">
                <div className="flex items-center gap-1 text-[10px] tracking-wider text-slate-500 uppercase">
                  <Thermometer className="h-3 w-3" /> {lang === 'de' ? 'Taupunkt' : 'Dew Point'}
                </div>
                <div className="mt-1 font-mono text-sm font-semibold text-slate-100 tabular-nums">
                  {weather.current.dewPoint !== undefined ? `${weather.current.dewPoint}${unitSymbol}` : '—'}
                </div>
              </div>
              <div className="bg-slate-950 p-3">
                <div className="flex items-center gap-1 text-[10px] tracking-wider text-slate-500 uppercase">
                  <Gauge className="h-3 w-3" /> {lang === 'de' ? 'Luftdruck' : 'Pressure'}
                </div>
                <div className="mt-1 font-mono text-sm font-semibold text-slate-100 tabular-nums">
                  {weather.current.pressureHpa !== undefined ? `${weather.current.pressureHpa} hPa` : '—'}
                </div>
              </div>
              <div className="bg-slate-950 p-3">
                <div className="flex items-center gap-1 text-[10px] tracking-wider text-slate-500 uppercase">
                  <Cloud className="h-3 w-3" /> {lang === 'de' ? 'Bewölkung' : 'Cloud Cover'}
                </div>
                <div className="mt-1 font-mono text-sm font-semibold text-slate-100 tabular-nums">
                  {weather.current.cloudCoverPct !== undefined ? `${weather.current.cloudCoverPct}%` : '—'}
                </div>
              </div>
              <div className="bg-slate-950 p-3">
                <div className="flex items-center gap-1 text-[10px] tracking-wider text-slate-500 uppercase">
                  <Eye className="h-3 w-3" /> {lang === 'de' ? 'Sichtweite' : 'Visibility'}
                </div>
                <div className="mt-1 font-mono text-sm font-semibold text-slate-100 tabular-nums">
                  {weather.current.visibilityKm !== undefined ? `${weather.current.visibilityKm} km` : '—'}
                </div>
              </div>
              <div className="col-span-2 bg-slate-950 p-3">
                <div className="flex items-center gap-1 text-[10px] tracking-wider text-slate-500 uppercase">
                  <Compass className="h-3 w-3" /> {lang === 'de' ? 'Windrichtung & Böen' : 'Wind & Gusts'}
                </div>
                <div className="mt-1 font-mono text-xs font-semibold text-slate-100 tabular-nums">
                  {weather.current.windKmh} km/h{' '}
                  {weather.current.windDirectionLabel ? `${weather.current.windDirectionLabel}` : ''}
                  {weather.current.windDirectionDeg !== undefined ? ` (${weather.current.windDirectionDeg}°)` : ''}
                  {weather.current.windGustsKmh !== undefined
                    ? ` · ${lang === 'de' ? 'Böen' : 'Gusts'} ${weather.current.windGustsKmh} km/h`
                    : ''}
                </div>
              </div>
            </div>
          </div>

          {/* Right: Air Quality & Pollen */}
          <div className="space-y-4 bg-slate-900 p-5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium tracking-wider text-slate-400 uppercase">
                {lang === 'de' ? 'Luftqualität & Pollen' : 'Air Quality & Pollen'}
              </span>
              {weather.airQuality?.europeanAqi !== undefined && (
                <span className={`font-mono text-xs font-semibold tabular-nums ${aqiMeta.colorClass}`}>
                  EU-AQI {weather.airQuality.europeanAqi} · {aqiMeta.label}
                </span>
              )}
            </div>

            {weather.airQuality ? (
              <>
                <div className={`${box} border border-slate-800 bg-slate-950 p-3.5`}>
                  <div className="h-1.5 w-full bg-slate-800">
                    <div
                      className={`h-full ${aqiMeta.barClass}`}
                      style={{
                        width: `${Math.min(100, Math.max(6, weather.airQuality.europeanAqi ?? 0))}%`,
                      }}
                    />
                  </div>
                  <div className="mt-3 grid grid-cols-4 gap-2 font-mono text-center tabular-nums">
                    <div>
                      <div className="text-[10px] text-slate-500">PM2.5</div>
                      <div className="text-xs font-semibold text-slate-100">
                        {weather.airQuality.pm25 ?? '—'}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] text-slate-500">PM10</div>
                      <div className="text-xs font-semibold text-slate-100">
                        {weather.airQuality.pm10 ?? '—'}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] text-slate-500">NO₂</div>
                      <div className="text-xs font-semibold text-slate-100">
                        {weather.airQuality.no2 ?? '—'}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] text-slate-500">O₃</div>
                      <div className="text-xs font-semibold text-slate-100">
                        {weather.airQuality.ozone ?? '—'}
                      </div>
                    </div>
                  </div>
                  <div className="mt-1.5 text-right font-mono text-[9px] text-slate-600">µg/m³ · CAMS Europe</div>
                </div>

                {/* Pollen Matrix */}
                <div>
                  <div className="mb-2 flex items-center gap-1.5 text-[10px] font-medium tracking-wider text-slate-500 uppercase">
                    <Flower2 className="h-3 w-3 text-amber-400" />
                    {lang === 'de' ? 'Pollenflug (Körner/m³)' : 'Pollen Count (grains/m³)'}
                  </div>
                  {pollenItems.length > 0 ? (
                    <div className={`grid grid-cols-2 gap-px border border-slate-800 bg-slate-800 sm:grid-cols-3 ${frame}`}>
                      {pollenItems.map((p) => {
                        const meta = getPollenMeta(p.value, lang);
                        return (
                          <div key={p.key} className="bg-slate-950 px-2.5 py-2">
                            <div className="flex items-center justify-between text-[11px]">
                              <span className="text-slate-300">{p.label}</span>
                              <span className={`font-mono text-[10px] tabular-nums ${meta.colorClass}`}>
                                {meta.label}
                              </span>
                            </div>
                            <div className="mt-1.5 h-1 w-full bg-slate-800">
                              <div
                                className="h-full bg-amber-400"
                                style={{ width: `${meta.pct}%` }}
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div className={`${box} border border-slate-800 bg-slate-950 px-3 py-2 text-xs text-slate-500`}>
                      {lang === 'de' ? 'Keine Pollenflug-Daten verfügbar.' : 'No pollen data available.'}
                    </div>
                  )}
                </div>
              </>
            ) : (
              <div className={`${box} border border-slate-800 bg-slate-950 p-4 text-xs text-slate-500`}>
                {lang === 'de'
                  ? 'Luftqualitätsdaten sind momentan nicht verfügbar – klicke auf Aktualisieren.'
                  : 'Air quality data currently unavailable — click Refresh.'}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export function WeatherWidget(props: WeatherWidgetProps) {
  // Die persönliche Einheit dieses Geräts (Mein Profil) rechnet nur die Anzeige um
  const weather = useDeviceWeather(props.weather);
  return <WeatherWidgetSwiss {...props} weather={weather} />;
}
