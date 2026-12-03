import {
  Cloud,
  CloudFog,
  CloudLightning,
  CloudRain,
  CloudSnow,
  CloudSun,
  Droplets,
  RefreshCw,
  Sun,
  Wind,
} from 'lucide-react';
import type { WeatherForecastData } from '@shared/types';
import { useI18n } from '../i18n';

interface WeatherWidgetProps {
  weather: WeatherForecastData | null;
  compact?: boolean;
  onRefresh?: () => void;
  onConfigure?: () => void;
}

function WeatherGlyph({ icon, className = 'h-6 w-6' }: { icon: WeatherForecastData['current']['icon']; className?: string }) {
  switch (icon) {
    case 'sun':
      return <Sun className={`${className} text-amber-400`} />;
    case 'partly_cloudy':
      return <CloudSun className={`${className} text-amber-300`} />;
    case 'fog':
      return <CloudFog className={`${className} text-slate-300`} />;
    case 'rain':
      return <CloudRain className={`${className} text-sky-400`} />;
    case 'snow':
      return <CloudSnow className={`${className} text-cyan-200`} />;
    case 'storm':
      return <CloudLightning className={`${className} text-violet-400`} />;
    default:
      return <Cloud className={`${className} text-slate-300`} />;
  }
}

export function WeatherWidgetClassic({ weather, compact = false, onRefresh, onConfigure }: WeatherWidgetProps) {
  const { t, locale, lang } = useI18n();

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

  if (compact) {
    return (
      <div className="np-card flex items-center justify-between gap-4 rounded-2xl p-4">
        <div className="flex items-center gap-3">
          <WeatherGlyph icon={weather.current.icon} className="h-9 w-9" />
          <div>
            <div className="text-2xl font-bold text-white tabular-nums">
              {weather.current.temp}
              {unitSymbol}
            </div>
            <div className="text-xs text-slate-400">
              {weather.locationName} · {weather.current.condition}
            </div>
          </div>
        </div>
        <div className="flex gap-2">
          {weather.daily.slice(0, 3).map((d) => (
            <div key={d.date} className="rounded-xl border border-slate-800 bg-slate-950/60 px-2.5 py-1.5 text-center">
              <div className="text-[10px] text-slate-400">
                {new Date(`${d.date}T12:00:00`).toLocaleDateString(undefined, { weekday: 'short' })}
              </div>
              <WeatherGlyph icon={d.icon} className="mx-auto my-1 h-4 w-4" />
              <div className="font-mono text-[10px] text-slate-200 tabular-nums">
                {d.maxTemp}°/{d.minTemp}°
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="np-card rounded-3xl p-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-center gap-4">
          <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-slate-800 bg-slate-950/70">
            <WeatherGlyph icon={weather.current.icon} className="h-8 w-8" />
          </div>
          <div>
            <div className="flex items-baseline gap-2.5">
              <span className="text-3xl font-bold tracking-tight text-white tabular-nums">
                {weather.current.temp}
                {unitSymbol}
              </span>
              <span className="text-sm font-medium text-cyan-300">{weather.current.condition}</span>
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-3 text-xs text-slate-400 tabular-nums">
              <span className="font-medium text-slate-200">{weather.locationName}</span>
              <span>
                {t('weather.feelsLike')} {weather.current.feelsLike}
                {unitSymbol}
              </span>
              <span className="inline-flex items-center gap-1">
                <Droplets className="h-3.5 w-3.5 text-sky-400" /> {weather.current.humidity}%
              </span>
              <span className="inline-flex items-center gap-1">
                <Wind className="h-3.5 w-3.5 text-cyan-400" /> {weather.current.windKmh} km/h
              </span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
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

      {/* 5-6 Day Forecast Strip */}
      <div className="mt-4 grid grid-cols-3 gap-2.5 sm:grid-cols-6">
        {weather.daily.slice(0, 6).map((day, idx) => (
          <div
            key={day.date}
            className={`rounded-2xl border p-2.5 text-center ${
              idx === 0 ? 'border-cyan-500/40 bg-cyan-500/[0.08]' : 'border-slate-800/80 bg-slate-950/60'
            }`}
          >
            <div className="text-[11px] font-medium text-slate-300">
              {idx === 0
                ? t('weather.today')
                : new Date(`${day.date}T12:00:00`).toLocaleDateString(locale, { weekday: 'short' })}
            </div>
            <WeatherGlyph icon={day.icon} className="mx-auto my-1.5 h-5 w-5" />
            <div className="font-mono text-xs font-semibold text-white tabular-nums">
              {day.maxTemp}° <span className="font-normal text-slate-500">{day.minTemp}°</span>
            </div>
            {day.precipProb > 0 && (
              <div className="mt-0.5 text-[10px] text-sky-400 tabular-nums">
                {day.precipProb}% {lang === 'de' ? 'Regen' : 'rain'}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
