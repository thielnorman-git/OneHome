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
import { useUiStyle } from '../uiStyle';
import { WeatherWidgetClassic } from './WeatherWidget.classic';

interface WeatherWidgetProps {
  weather: WeatherForecastData | null;
  compact?: boolean;
  onRefresh?: () => void;
  onConfigure?: () => void;
}

function WeatherGlyph({
  icon,
  className = 'h-5 w-5',
}: {
  icon: WeatherForecastData['current']['icon'];
  className?: string;
}) {
  switch (icon) {
    case 'sun':
      return <Sun className={`${className} text-amber-400`} />;
    case 'partly_cloudy':
      return <CloudSun className={`${className} text-amber-400`} />;
    case 'fog':
      return <CloudFog className={`${className} text-zinc-400`} />;
    case 'rain':
      return <CloudRain className={`${className} text-cyan-400`} />;
    case 'snow':
      return <CloudSnow className={`${className} text-cyan-300`} />;
    case 'storm':
      return <CloudLightning className={`${className} text-amber-400`} />;
    default:
      return <Cloud className={`${className} text-zinc-300`} />;
  }
}

function WeatherWidgetSwiss({ weather, compact = false, onRefresh, onConfigure }: WeatherWidgetProps) {
  const { t, locale, lang } = useI18n();

  if (!weather) {
    return (
      <div className="flex items-center justify-between rounded-[2px] border border-zinc-800 bg-zinc-900 p-4 text-xs text-zinc-400">
        <span>{t('weather.unavailable')}</span>
        {onConfigure && (
          <button
            type="button"
            onClick={onConfigure}
            className="rounded-[2px] border border-zinc-700 bg-zinc-950 px-2.5 py-1 text-xs font-medium text-amber-400 transition-colors hover:border-amber-400"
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
      <div className="flex items-center justify-between gap-4 rounded-[2px] border border-zinc-800 bg-zinc-900 p-4">
        <div className="flex items-center gap-3">
          <WeatherGlyph icon={weather.current.icon} className="h-7 w-7" />
          <div>
            <div className="font-mono text-2xl font-semibold text-zinc-100 tabular-nums">
              {weather.current.temp}
              {unitSymbol}
            </div>
            <div className="text-xs text-zinc-400">
              {weather.locationName} · {weather.current.condition}
            </div>
          </div>
        </div>
        <div className="grid grid-cols-3 gap-px border border-zinc-800 bg-zinc-800">
          {weather.daily.slice(0, 3).map((d) => (
            <div key={d.date} className="bg-zinc-950 px-2.5 py-1.5 text-center">
              <div className="text-[10px] font-medium tracking-wider text-zinc-400 uppercase">
                {new Date(`${d.date}T12:00:00`).toLocaleDateString(undefined, { weekday: 'short' })}
              </div>
              <WeatherGlyph icon={d.icon} className="mx-auto my-1 h-4 w-4" />
              <div className="font-mono text-[10px] text-zinc-200 tabular-nums">
                {d.maxTemp}°/{d.minTemp}°
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col justify-between rounded-[2px] border border-zinc-800 bg-zinc-900 shadow-none">
      {/* Header bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-800 px-5 py-3">
        <div className="flex items-center gap-2.5">
          <span className="h-1.5 w-1.5 rounded-full bg-cyan-400" />
          <span className="text-xs font-medium tracking-wider text-zinc-400 uppercase">
            {lang === 'de' ? 'Wetter' : 'Weather'}
          </span>
          <span className="text-zinc-700">/</span>
          <span className="text-xs font-medium text-zinc-200">{weather.locationName}</span>
        </div>
        <div className="flex items-center gap-1.5">
          {onRefresh && (
            <button
              type="button"
              onClick={onRefresh}
              className="rounded-[2px] border border-zinc-800 bg-zinc-950 p-1.5 text-zinc-400 transition-colors hover:border-zinc-600 hover:text-zinc-100"
              title={t('action.refresh')}
            >
              <RefreshCw className="h-3.5 w-3.5" />
            </button>
          )}
          {onConfigure && (
            <button
              type="button"
              onClick={onConfigure}
              className="rounded-[2px] border border-zinc-800 bg-zinc-950 px-2.5 py-1 text-[11px] font-medium text-zinc-400 transition-colors hover:border-zinc-600 hover:text-zinc-100"
            >
              {lang === 'de' ? 'Standort' : 'Location'}
            </button>
          )}
        </div>
      </div>

      {/* Current Readings */}
      <div className="flex flex-wrap items-center justify-between gap-4 px-5 py-5">
        <div className="flex items-center gap-4">
          <div className="flex h-12 w-12 items-center justify-center rounded-[2px] border border-zinc-800 bg-zinc-950">
            <WeatherGlyph icon={weather.current.icon} className="h-6 w-6" />
          </div>
          <div>
            <div className="flex items-baseline gap-3">
              <span className="font-mono text-3xl font-semibold tracking-tight text-zinc-100 tabular-nums">
                {weather.current.temp}
                {unitSymbol}
              </span>
              <span className="text-xs font-medium tracking-wider text-amber-400 uppercase">
                {weather.current.condition}
              </span>
            </div>
            <div className="mt-1.5 flex flex-wrap items-center gap-4 font-mono text-[11px] text-zinc-400 tabular-nums">
              <span>
                {t('weather.feelsLike')} {weather.current.feelsLike}
                {unitSymbol}
              </span>
              <span className="inline-flex items-center gap-1">
                <Droplets className="h-3 w-3 text-cyan-400" /> {weather.current.humidity}%
              </span>
              <span className="inline-flex items-center gap-1">
                <Wind className="h-3 w-3 text-zinc-400" /> {weather.current.windKmh} km/h
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* 6-Day Hairline Forecast Matrix */}
      <div className="grid grid-cols-3 gap-px border-t border-zinc-800 bg-zinc-800 sm:grid-cols-6">
        {weather.daily.slice(0, 6).map((day, idx) => (
          <div
            key={day.date}
            className={`px-3 py-3 text-center ${
              idx === 0 ? 'border-t-2 border-t-amber-400 bg-zinc-950' : 'bg-zinc-900'
            }`}
          >
            <div
              className={`text-[10px] font-medium tracking-wider uppercase ${
                idx === 0 ? 'text-amber-400' : 'text-zinc-400'
              }`}
            >
              {idx === 0
                ? t('weather.today')
                : new Date(`${day.date}T12:00:00`).toLocaleDateString(locale, { weekday: 'short' })}
            </div>
            <WeatherGlyph icon={day.icon} className="mx-auto my-2 h-4 w-4" />
            <div className="font-mono text-xs font-semibold text-zinc-100 tabular-nums">
              {day.maxTemp}° <span className="font-normal text-zinc-500">{day.minTemp}°</span>
            </div>
            <div className="mt-0.5 font-mono text-[10px] text-cyan-400 tabular-nums">
              {day.precipProb > 0 ? `${day.precipProb}%` : '—'}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function WeatherWidget(props: WeatherWidgetProps) {
  const uiStyle = useUiStyle();
  return uiStyle === 'classic' ? <WeatherWidgetClassic {...props} /> : <WeatherWidgetSwiss {...props} />;
}
