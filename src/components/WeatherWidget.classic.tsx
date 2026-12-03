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

interface WeatherWidgetProps {
  weather: WeatherForecastData | null;
  compact?: boolean;
  size?: WidgetSize;
  onRefresh?: () => void;
  onConfigure?: () => void;
}

type WeatherTab = 'overview' | 'hourly' | 'daily' | 'air';

export function WeatherWidgetClassic({ weather, compact = false, size, onRefresh, onConfigure }: WeatherWidgetProps) {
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

  if (!weather) {
    return (
      <div className="np-card flex items-center justify-between rounded-3xl p-4 text-xs text-slate-400">
        <span>{t('weather.unavailable')}</span>
        {onConfigure && (
          <button
            type="button"
            onClick={onConfigure}
            className="rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-cyan-300 hover:bg-slate-700"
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
      <div className="np-card flex h-full flex-col justify-between gap-3 rounded-2xl p-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <WeatherGlyph
              icon={weather.current.icon}
              isDay={weather.current.isDay ?? true}
              className="h-9 w-9"
              tone="classic"
            />
            <div>
              <div className="flex items-baseline gap-2">
                <span className="text-2xl font-bold text-white tabular-nums">
                  {weather.current.temp}
                  {unitSymbol}
                </span>
                {today && (
                  <span className="font-mono text-[11px] text-slate-400 tabular-nums">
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
            <span className={`font-mono text-[10px] font-semibold ${aqiMeta.colorClass}`}>
              AQI {weather.airQuality.europeanAqi}
            </span>
          )}
        </div>
        <div className="grid grid-cols-3 gap-2">
          {weather.daily.slice(0, 3).map((d, idx) => (
            <div key={d.date} className="rounded-xl border border-slate-800 bg-slate-950/60 px-2 py-1.5 text-center">
              <div className="text-[10px] text-slate-400">
                {idx === 0
                  ? t('weather.today')
                  : new Date(`${d.date}T12:00:00`).toLocaleDateString(locale, { weekday: 'short' })}
              </div>
              <WeatherGlyph icon={d.icon} className="mx-auto my-1 h-4 w-4" tone="classic" />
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
    <div className="np-card flex h-full flex-col justify-between rounded-3xl p-5">
      {/* Top Bar: Location + Sub-Tabs + Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <span className="text-sm font-semibold text-white">{weather.locationName}</span>
          <span className="font-mono text-[11px] text-slate-500 tabular-nums">· {updatedTime}</span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-xl border border-slate-800 bg-slate-950 p-0.5">
            {tabs.map((tab) => {
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`rounded-lg px-2.5 py-1 text-[11px] font-medium transition ${
                    active ? 'bg-cyan-500/20 text-cyan-300' : 'text-slate-400 hover:text-white'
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
              className="rounded-xl border border-slate-800 bg-slate-950 p-2 text-slate-400 hover:text-cyan-300"
              title={t('action.refresh')}
            >
              <RefreshCw className="h-3.5 w-3.5" />
            </button>
          )}
          {onConfigure && (
            <button
              type="button"
              onClick={onConfigure}
              className="rounded-xl border border-slate-800 bg-slate-950 px-3 py-1.5 text-[11px] text-slate-400 hover:text-white"
            >
              {lang === 'de' ? 'Standort' : 'Location'}
            </button>
          )}
        </div>
      </div>

      {/* TAB 1: OVERVIEW */}
      {activeTab === 'overview' && (
        <div className="mt-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-4">
              <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-slate-800 bg-slate-950/70">
                <WeatherGlyph
                  icon={weather.current.icon}
                  isDay={weather.current.isDay ?? true}
                  className="h-8 w-8"
                  tone="classic"
                />
              </div>
              <div>
                <div className="flex items-baseline gap-2.5">
                  <span className="text-3xl font-bold tracking-tight text-white tabular-nums">
                    {weather.current.temp}
                    {unitSymbol}
                  </span>
                  <span className="text-sm font-medium text-cyan-300">{curCondition}</span>
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-3 text-xs text-slate-400 tabular-nums">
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
                    <span className="text-sky-400">{weather.current.precipitationMm?.toFixed(1)} mm/h</span>
                  )}
                </div>
              </div>
            </div>

            {weather.advisories && weather.advisories.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {weather.advisories.map((adv, i) => (
                  <span
                    key={`${adv.kind}-${i}`}
                    className={`inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1 text-[11px] font-medium ${
                      adv.level === 'warn'
                        ? 'border-amber-500/40 bg-amber-500/10 text-amber-200'
                        : 'border-slate-800 bg-slate-950/70 text-slate-300'
                    }`}
                  >
                    {adv.level === 'warn' ? (
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                    ) : (
                      <Info className="h-3.5 w-3.5 shrink-0 text-cyan-400" />
                    )}
                    <span>{lang === 'de' ? adv.textDe : adv.textEn}</span>
                  </span>
                ))}
              </div>
            )}
          </div>

          {/* 4 (md) or 6 (lg) KPI Metric Chips */}
          <div
            className={`grid gap-2 ${
              effectiveSize === 'md' ? 'grid-cols-2 sm:grid-cols-4' : 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-6'
            }`}
          >
            <div className="rounded-2xl border border-slate-800/80 bg-slate-950/60 p-2.5">
              <div className="flex items-center gap-1 text-[10px] text-slate-400">
                <Wind className="h-3 w-3 text-cyan-400" /> {lang === 'de' ? 'Wind' : 'Wind'}
              </div>
              <div className="mt-1 font-mono text-xs font-semibold text-white tabular-nums">
                {weather.current.windKmh} km/h {weather.current.windDirectionLabel ?? ''}
              </div>
              <div className="text-[10px] text-slate-500 tabular-nums">
                {weather.current.windGustsKmh !== undefined
                  ? `${lang === 'de' ? 'Böen' : 'Gusts'} ${weather.current.windGustsKmh}`
                  : '—'}
              </div>
            </div>

            <div className="rounded-2xl border border-slate-800/80 bg-slate-950/60 p-2.5">
              <div className="flex items-center gap-1 text-[10px] text-slate-400">
                <Droplets className="h-3 w-3 text-sky-400" /> {lang === 'de' ? 'Feuchte' : 'Humidity'}
              </div>
              <div className="mt-1 font-mono text-xs font-semibold text-white tabular-nums">
                {weather.current.humidity}%
              </div>
              <div className="text-[10px] text-slate-500 tabular-nums">
                {weather.current.dewPoint !== undefined
                  ? `${lang === 'de' ? 'Tau' : 'Dew'} ${weather.current.dewPoint}${unitSymbol}`
                  : '—'}
              </div>
            </div>

            {effectiveSize === 'lg' && (
            <div className="rounded-2xl border border-slate-800/80 bg-slate-950/60 p-2.5">
              <div className="flex items-center gap-1 text-[10px] text-slate-400">
                <Gauge className="h-3 w-3 text-indigo-400" /> {lang === 'de' ? 'Druck' : 'Pressure'}
              </div>
              <div className="mt-1 font-mono text-xs font-semibold text-white tabular-nums">
                {weather.current.pressureHpa !== undefined ? `${weather.current.pressureHpa} hPa` : '—'}
              </div>
              <div className="text-[10px] text-slate-500 tabular-nums">
                {weather.current.cloudCoverPct !== undefined
                  ? `${lang === 'de' ? 'Wolken' : 'Clouds'} ${weather.current.cloudCoverPct}%`
                  : '—'}
              </div>
            </div>
            )}

            <div className="rounded-2xl border border-slate-800/80 bg-slate-950/60 p-2.5">
              <div className="flex items-center gap-1 text-[10px] text-slate-400">
                <Sun className="h-3 w-3 text-amber-400" /> UV-Index
              </div>
              <div className="mt-1 font-mono text-xs font-semibold text-white tabular-nums">
                {weather.current.uvIndex !== undefined ? weather.current.uvIndex.toFixed(1) : '—'}{' '}
                <span className={`text-[10px] font-normal ${uvMeta.colorClass}`}>{uvMeta.label}</span>
              </div>
              <div className="text-[10px] text-slate-500 tabular-nums">
                {today?.uvIndexMax !== undefined ? `Max ${today.uvIndexMax.toFixed(1)}` : '—'}
              </div>
            </div>

            <div className="rounded-2xl border border-slate-800/80 bg-slate-950/60 p-2.5">
              <div className="flex items-center gap-1 text-[10px] text-slate-400">
                <Sunrise className="h-3 w-3 text-amber-300" /> {lang === 'de' ? 'Sonne' : 'Sun'}
              </div>
              <div className="mt-1 font-mono text-xs font-semibold text-white tabular-nums">
                {weather.sun ? `${weather.sun.sunrise}–${weather.sun.sunset}` : '—'}
              </div>
              {weather.sun && (
                <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                  <div
                    className="h-full rounded-full bg-amber-400"
                    style={{ width: `${weather.sun.progressPct}%` }}
                  />
                </div>
              )}
            </div>

            {effectiveSize === 'lg' && (
            <div className="rounded-2xl border border-slate-800/80 bg-slate-950/60 p-2.5">
              <div className="flex items-center gap-1 text-[10px] text-slate-400">
                <Eye className="h-3 w-3 text-emerald-400" />{' '}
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
                  <div className="mt-1 font-mono text-xs font-semibold text-white tabular-nums">
                    {weather.airQuality.europeanAqi}{' '}
                    <span className={`text-[10px] font-normal ${aqiMeta.colorClass}`}>{aqiMeta.label}</span>
                  </div>
                  <div className="text-[10px] text-slate-500 tabular-nums">
                    {weather.airQuality.pm25 !== undefined ? `PM2.5 ${weather.airQuality.pm25}` : 'EU-CAMS'}
                  </div>
                </>
              ) : (
                <div className="mt-1 font-mono text-xs font-semibold text-white tabular-nums">
                  {weather.current.visibilityKm !== undefined ? `${weather.current.visibilityKm} km` : '—'}
                </div>
              )}
            </div>
            )}
          </div>

          {/* Compact 24h strip (lg) */}
          {effectiveSize === 'lg' && compactHourly.length > 0 && (
            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <span className="text-[11px] font-medium text-slate-400">
                  {lang === 'de' ? 'Nächste 24 Stunden' : 'Next 24 Hours'}
                </span>
                <button
                  type="button"
                  onClick={() => setActiveTab('hourly')}
                  className="text-[11px] font-medium text-cyan-300 hover:underline"
                >
                  {lang === 'de' ? 'Diagramm öffnen →' : 'Open chart →'}
                </button>
              </div>
              <div className="grid grid-cols-4 gap-2 sm:grid-cols-8">
                {compactHourly.map((h, idx) => (
                  <div
                    key={h.time}
                    className={`rounded-xl border px-2 py-1.5 text-center ${
                      idx === 0
                        ? 'border-cyan-500/40 bg-cyan-500/10'
                        : 'border-slate-800/80 bg-slate-950/60'
                    }`}
                  >
                    <div className="font-mono text-[10px] text-slate-400 tabular-nums">
                      {formatHourLabel(h.time, idx, lang)}
                    </div>
                    <WeatherGlyph
                      icon={h.icon}
                      isDay={h.isDay ?? true}
                      className="mx-auto my-1 h-4 w-4"
                      tone="classic"
                    />
                    <div className="font-mono text-xs font-semibold text-white tabular-nums">{h.temp}°</div>
                    <div className="text-[9px] text-sky-400 tabular-nums">
                      {h.precipProb > 0 ? `${h.precipProb}%` : '·'}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 5-Day (md) or 7-Day (lg) Interactive Forecast Strip */}
          <div
            className={`grid gap-2 ${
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
                  className={`rounded-2xl border p-2.5 text-center transition ${
                    isSelected
                      ? 'border-cyan-500/50 bg-cyan-500/[0.10]'
                      : 'border-slate-800/80 bg-slate-950/60 hover:border-slate-700'
                  }`}
                >
                  <div className="text-[11px] font-medium text-slate-300">
                    {idx === 0
                      ? t('weather.today')
                      : new Date(`${day.date}T12:00:00`).toLocaleDateString(locale, { weekday: 'short' })}
                  </div>
                  <WeatherGlyph icon={day.icon} className="mx-auto my-1.5 h-5 w-5" tone="classic" />
                  <div className="font-mono text-xs font-semibold text-white tabular-nums">
                    {day.maxTemp}° <span className="font-normal text-slate-500">{day.minTemp}°</span>
                  </div>
                  <div className="mx-auto mt-1.5 h-1.5 w-full max-w-[56px] overflow-hidden rounded-full bg-slate-800">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-sky-400 to-amber-400"
                      style={{ marginLeft: `${leftPct}%`, width: `${Math.min(100 - leftPct, widthPct)}%` }}
                    />
                  </div>
                  <div className="mt-1 text-[10px] text-sky-400 tabular-nums">
                    {day.precipProb > 0 ? `${day.precipProb}%` : '—'}
                  </div>
                </button>
              );
            })}
          </div>

          {effectiveSize === 'lg' && selectedDay && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-800/80 bg-slate-950/70 px-3.5 py-2 text-[11px] text-slate-400 tabular-nums">
              <span className="font-medium text-slate-200">
                {selectedDayIdx === 0
                  ? t('weather.today')
                  : new Date(`${selectedDay.date}T12:00:00`).toLocaleDateString(locale, {
                      weekday: 'long',
                      day: '2-digit',
                      month: '2-digit',
                    })}
                {' · '}
                <span className="text-cyan-300">{getConditionLabel(selectedDay, lang)}</span>
              </span>
              <div className="flex flex-wrap items-center gap-3 font-mono text-[10px]">
                {selectedDay.precipSumMm !== undefined && (
                  <span className="text-sky-400">
                    {selectedDay.precipProb}% ({selectedDay.precipSumMm.toFixed(1)} mm)
                  </span>
                )}
                {selectedDay.sunshineHours !== undefined && (
                  <span>
                    {lang === 'de' ? 'Sonne' : 'Sun'} {selectedDay.sunshineHours}h
                  </span>
                )}
                {selectedDay.windMaxKmh !== undefined && (
                  <span>
                    Wind {selectedDay.windMaxKmh}
                    {selectedDay.windGustsMaxKmh ? `/${selectedDay.windGustsMaxKmh}` : ''} km/h
                  </span>
                )}
                {selectedDay.uvIndexMax !== undefined && <span>UV {selectedDay.uvIndexMax.toFixed(1)}</span>}
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 2: 24-HOUR CHART */}
      {activeTab === 'hourly' && (
        <div className="mt-4 space-y-3">
          <div className="rounded-2xl border border-slate-800/80 bg-slate-950/70 p-3">
            <WeatherHourlyChart hourly={hourly} unitSymbol={unitSymbol} variant="classic" lang={lang} />
          </div>
          <div className="overflow-x-auto">
            <div className="grid min-w-[640px] grid-cols-12 gap-1.5">
              {hourly.filter((_, idx) => idx % 2 === 0).slice(0, 12).map((h, idx) => (
                <div
                  key={h.time}
                  className={`rounded-xl border px-2 py-2 text-center ${
                    idx === 0
                      ? 'border-cyan-500/40 bg-cyan-500/10'
                      : 'border-slate-800/80 bg-slate-950/60'
                  }`}
                >
                  <div className="font-mono text-[10px] text-slate-400 tabular-nums">
                    {formatHourLabel(h.time, idx, lang)}
                  </div>
                  <WeatherGlyph
                    icon={h.icon}
                    isDay={h.isDay ?? true}
                    className="mx-auto my-1 h-4 w-4"
                    tone="classic"
                  />
                  <div className="font-mono text-xs font-semibold text-white tabular-nums">{h.temp}°</div>
                  <div className="mt-0.5 font-mono text-[10px] text-sky-400 tabular-nums">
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

      {/* TAB 3: 7-DAY DETAILED */}
      {activeTab === 'daily' && (
        <div className="mt-4 space-y-1.5">
          {weather.daily.slice(0, 7).map((day, idx) => {
            const leftPct = ((day.minTemp - weekBounds.min) / (weekBounds.max - weekBounds.min)) * 100;
            const widthPct = Math.max(
              10,
              ((day.maxTemp - day.minTemp) / (weekBounds.max - weekBounds.min)) * 100
            );
            return (
              <div
                key={day.date}
                className={`grid grid-cols-12 items-center gap-2 rounded-2xl border px-3.5 py-2 text-xs ${
                  idx === 0
                    ? 'border-cyan-500/40 bg-cyan-500/[0.08]'
                    : 'border-slate-800/80 bg-slate-950/60'
                }`}
              >
                <div className="col-span-3 flex items-center gap-2">
                  <WeatherGlyph icon={day.icon} className="h-4 w-4 shrink-0" tone="classic" />
                  <div className="min-w-0">
                    <div className="truncate font-medium text-white">
                      {idx === 0
                        ? t('weather.today')
                        : new Date(`${day.date}T12:00:00`).toLocaleDateString(locale, {
                            weekday: 'short',
                            day: '2-digit',
                            month: '2-digit',
                          })}
                    </div>
                    <div className="truncate text-[10px] text-slate-400">{getConditionLabel(day, lang)}</div>
                  </div>
                </div>

                <div className="col-span-3 flex items-center gap-2 font-mono text-xs tabular-nums">
                  <span className="w-7 text-right text-slate-500">{day.minTemp}°</span>
                  <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-800">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-sky-400 to-amber-400"
                      style={{ marginLeft: `${leftPct}%`, width: `${Math.min(100 - leftPct, widthPct)}%` }}
                    />
                  </div>
                  <span className="w-7 font-semibold text-white">{day.maxTemp}°</span>
                </div>

                <div className="col-span-2 text-right font-mono text-[11px] tabular-nums">
                  <div className={day.precipProb > 0 ? 'text-sky-400' : 'text-slate-500'}>{day.precipProb}%</div>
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

      {/* TAB 4: AIR QUALITY, POLLEN & SUN */}
      {activeTab === 'air' && (
        <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
          <div className="space-y-3 rounded-2xl border border-slate-800/80 bg-slate-950/60 p-4">
            <div className="flex items-center justify-between text-xs font-semibold text-slate-200">
              <span>{lang === 'de' ? 'Sonne & Atmosphäre' : 'Sun & Atmosphere'}</span>
              {weather.sun && (
                <span className="font-mono text-[11px] text-amber-300 tabular-nums">
                  {formatDaylightMinutes(weather.sun.daylightMinutes)}
                </span>
              )}
            </div>
            {weather.sun && (
              <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-3">
                <div className="flex items-center justify-between font-mono text-xs tabular-nums">
                  <span className="inline-flex items-center gap-1 text-amber-300">
                    <Sunrise className="h-3.5 w-3.5" /> {weather.sun.sunrise}
                  </span>
                  <span className="text-[10px] text-slate-400">{weather.sun.progressPct}%</span>
                  <span className="inline-flex items-center gap-1 text-orange-300">
                    <Sunset className="h-3.5 w-3.5" /> {weather.sun.sunset}
                  </span>
                </div>
                <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-amber-400 to-orange-400"
                    style={{ width: `${weather.sun.progressPct}%` }}
                  />
                </div>
              </div>
            )}
            <div className="grid grid-cols-2 gap-2 text-xs">
              <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-2.5">
                <div className="flex items-center gap-1 text-[10px] text-slate-400">
                  <Thermometer className="h-3 w-3" /> {lang === 'de' ? 'Taupunkt' : 'Dew Point'}
                </div>
                <div className="mt-0.5 font-mono font-semibold text-white tabular-nums">
                  {weather.current.dewPoint !== undefined ? `${weather.current.dewPoint}${unitSymbol}` : '—'}
                </div>
              </div>
              <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-2.5">
                <div className="flex items-center gap-1 text-[10px] text-slate-400">
                  <Gauge className="h-3 w-3" /> {lang === 'de' ? 'Luftdruck' : 'Pressure'}
                </div>
                <div className="mt-0.5 font-mono font-semibold text-white tabular-nums">
                  {weather.current.pressureHpa !== undefined ? `${weather.current.pressureHpa} hPa` : '—'}
                </div>
              </div>
              <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-2.5">
                <div className="flex items-center gap-1 text-[10px] text-slate-400">
                  <Cloud className="h-3 w-3" /> {lang === 'de' ? 'Bewölkung' : 'Cloud Cover'}
                </div>
                <div className="mt-0.5 font-mono font-semibold text-white tabular-nums">
                  {weather.current.cloudCoverPct !== undefined ? `${weather.current.cloudCoverPct}%` : '—'}
                </div>
              </div>
              <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-2.5">
                <div className="flex items-center gap-1 text-[10px] text-slate-400">
                  <Eye className="h-3 w-3" /> {lang === 'de' ? 'Sichtweite' : 'Visibility'}
                </div>
                <div className="mt-0.5 font-mono font-semibold text-white tabular-nums">
                  {weather.current.visibilityKm !== undefined ? `${weather.current.visibilityKm} km` : '—'}
                </div>
              </div>
              <div className="col-span-2 rounded-xl border border-slate-800 bg-slate-900/60 p-2.5">
                <div className="flex items-center gap-1 text-[10px] text-slate-400">
                  <Compass className="h-3 w-3" /> {lang === 'de' ? 'Wind & Böen' : 'Wind & Gusts'}
                </div>
                <div className="mt-0.5 font-mono font-semibold text-white tabular-nums">
                  {weather.current.windKmh} km/h {weather.current.windDirectionLabel ?? ''}{' '}
                  {weather.current.windGustsKmh !== undefined
                    ? `· ${lang === 'de' ? 'Böen' : 'Gusts'} ${weather.current.windGustsKmh} km/h`
                    : ''}
                </div>
              </div>
            </div>
          </div>

          <div className="space-y-3 rounded-2xl border border-slate-800/80 bg-slate-950/60 p-4">
            <div className="flex items-center justify-between text-xs font-semibold text-slate-200">
              <span>{lang === 'de' ? 'Luftqualität & Pollen' : 'Air Quality & Pollen'}</span>
              {weather.airQuality?.europeanAqi !== undefined && (
                <span className={`font-mono text-xs ${aqiMeta.colorClass}`}>
                  AQI {weather.airQuality.europeanAqi} · {aqiMeta.label}
                </span>
              )}
            </div>
            {weather.airQuality ? (
              <>
                <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-3">
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                    <div
                      className={`h-full rounded-full ${aqiMeta.barClass}`}
                      style={{
                        width: `${Math.min(100, Math.max(6, weather.airQuality.europeanAqi ?? 0))}%`,
                      }}
                    />
                  </div>
                  <div className="mt-2.5 grid grid-cols-4 gap-2 text-center font-mono tabular-nums">
                    <div>
                      <div className="text-[10px] text-slate-400">PM2.5</div>
                      <div className="text-xs font-semibold text-white">{weather.airQuality.pm25 ?? '—'}</div>
                    </div>
                    <div>
                      <div className="text-[10px] text-slate-400">PM10</div>
                      <div className="text-xs font-semibold text-white">{weather.airQuality.pm10 ?? '—'}</div>
                    </div>
                    <div>
                      <div className="text-[10px] text-slate-400">NO₂</div>
                      <div className="text-xs font-semibold text-white">{weather.airQuality.no2 ?? '—'}</div>
                    </div>
                    <div>
                      <div className="text-[10px] text-slate-400">O₃</div>
                      <div className="text-xs font-semibold text-white">{weather.airQuality.ozone ?? '—'}</div>
                    </div>
                  </div>
                </div>

                <div>
                  <div className="mb-1.5 flex items-center gap-1 text-[11px] font-medium text-slate-400">
                    <Flower2 className="h-3.5 w-3.5 text-amber-300" />
                    {lang === 'de' ? 'Pollenflug' : 'Pollen Count'}
                  </div>
                  {pollenItems.length > 0 ? (
                    <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
                      {pollenItems.map((p) => {
                        const meta = getPollenMeta(p.value, lang);
                        return (
                          <div key={p.key} className="rounded-xl border border-slate-800 bg-slate-900/60 p-2">
                            <div className="flex items-center justify-between text-[11px]">
                              <span className="text-slate-300">{p.label}</span>
                              <span className={`font-mono text-[10px] ${meta.colorClass}`}>{meta.label}</span>
                            </div>
                            <div className="mt-1 h-1 w-full overflow-hidden rounded-full bg-slate-800">
                              <div
                                className="h-full rounded-full bg-amber-400"
                                style={{ width: `${meta.pct}%` }}
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="rounded-xl border border-slate-800 bg-slate-900/60 px-3 py-2 text-xs text-slate-400">
                      {lang === 'de' ? 'Keine Pollenflug-Daten verfügbar.' : 'No pollen data available.'}
                    </div>
                  )}
                </div>
              </>
            ) : (
              <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-3 text-xs text-slate-400">
                {lang === 'de'
                  ? 'Luftqualitätsdaten sind momentan nicht verfügbar.'
                  : 'Air quality data currently unavailable.'}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
