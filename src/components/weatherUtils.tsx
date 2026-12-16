import {
  Cloud,
  CloudFog,
  CloudLightning,
  CloudMoon,
  CloudRain,
  CloudSnow,
  CloudSun,
  Moon,
  Sun,
} from 'lucide-react';
import type {
  AppLanguage,
  WeatherAirQuality,
  WeatherHourlyPoint,
  WeatherIconKind,
} from '@shared/types';

export function WeatherGlyph({
  icon,
  isDay = true,
  className = 'h-5 w-5',
  tone = 'swiss',
}: {
  icon: WeatherIconKind;
  isDay?: boolean;
  className?: string;
  tone?: 'swiss' | 'classic';
}) {
  if (!isDay && icon === 'sun') {
    return <Moon className={`${className} ${tone === 'swiss' ? 'text-amber-300' : 'text-indigo-300'}`} />;
  }
  if (!isDay && icon === 'partly_cloudy') {
    return <CloudMoon className={`${className} ${tone === 'swiss' ? 'text-slate-300' : 'text-indigo-200'}`} />;
  }
  switch (icon) {
    case 'sun':
      return <Sun className={`${className} text-amber-400`} />;
    case 'partly_cloudy':
      return <CloudSun className={`${className} ${tone === 'swiss' ? 'text-amber-400' : 'text-amber-300'}`} />;
    case 'fog':
      return <CloudFog className={`${className} ${tone === 'swiss' ? 'text-slate-400' : 'text-slate-300'}`} />;
    case 'rain':
      return <CloudRain className={`${className} ${tone === 'swiss' ? 'text-cyan-400' : 'text-sky-400'}`} />;
    case 'snow':
      return <CloudSnow className={`${className} ${tone === 'swiss' ? 'text-cyan-300' : 'text-cyan-200'}`} />;
    case 'storm':
      return <CloudLightning className={`${className} ${tone === 'swiss' ? 'text-amber-400' : 'text-violet-400'}`} />;
    default:
      return <Cloud className={`${className} ${tone === 'swiss' ? 'text-slate-300' : 'text-slate-300'}`} />;
  }
}

export function getConditionLabel(
  item: { condition: string; conditionDe?: string },
  lang: AppLanguage
): string {
  return lang === 'de' ? item.conditionDe || item.condition : item.condition;
}

export function getUvMeta(uv: number | undefined, lang: AppLanguage): { label: string; colorClass: string } {
  if (uv === undefined) return { label: '—', colorClass: 'text-slate-400' };
  if (uv < 3) return { label: lang === 'de' ? 'Niedrig' : 'Low', colorClass: 'text-emerald-400' };
  if (uv < 6) return { label: lang === 'de' ? 'Mäßig' : 'Moderate', colorClass: 'text-amber-400' };
  if (uv < 8) return { label: lang === 'de' ? 'Hoch' : 'High', colorClass: 'text-orange-400' };
  if (uv < 11) return { label: lang === 'de' ? 'Sehr hoch' : 'Very high', colorClass: 'text-rose-400' };
  return { label: lang === 'de' ? 'Extrem' : 'Extreme', colorClass: 'text-fuchsia-400' };
}

export function getAqiMeta(
  cat: WeatherAirQuality['aqiCategory'],
  lang: AppLanguage
): { label: string; colorClass: string; barClass: string } {
  switch (cat) {
    case 'good':
      return {
        label: lang === 'de' ? 'Gut' : 'Good',
        colorClass: 'text-emerald-400',
        barClass: 'bg-emerald-400',
      };
    case 'fair':
      return {
        label: lang === 'de' ? 'Befriedigend' : 'Fair',
        colorClass: 'text-cyan-400',
        barClass: 'bg-cyan-400',
      };
    case 'moderate':
      return {
        label: lang === 'de' ? 'Mäßig' : 'Moderate',
        colorClass: 'text-amber-400',
        barClass: 'bg-amber-400',
      };
    case 'poor':
      return {
        label: lang === 'de' ? 'Schlecht' : 'Poor',
        colorClass: 'text-orange-400',
        barClass: 'bg-orange-400',
      };
    case 'very_poor':
      return {
        label: lang === 'de' ? 'Sehr schlecht' : 'Very poor',
        colorClass: 'text-rose-400',
        barClass: 'bg-rose-400',
      };
    default:
      return {
        label: '—',
        colorClass: 'text-slate-400',
        barClass: 'bg-slate-600',
      };
  }
}

export function getPollenMeta(
  value: number | undefined,
  lang: AppLanguage
): { label: string; colorClass: string; pct: number } {
  const v = value ?? 0;
  if (v <= 0) {
    return { label: lang === 'de' ? 'Keine' : 'None', colorClass: 'text-slate-500', pct: 0 };
  }
  if (v < 15) {
    return { label: lang === 'de' ? 'Gering' : 'Low', colorClass: 'text-emerald-400', pct: 28 };
  }
  if (v < 50) {
    return { label: lang === 'de' ? 'Mäßig' : 'Moderate', colorClass: 'text-amber-400', pct: 62 };
  }
  return { label: lang === 'de' ? 'Hoch' : 'High', colorClass: 'text-rose-400', pct: 100 };
}

export function formatDaylightMinutes(mins: number): string {
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return `${h}h ${String(m).padStart(2, '0')}m`;
}

export function formatHourLabel(isoTime: string, idx: number, lang: AppLanguage): string {
  if (idx === 0) return lang === 'de' ? 'Jetzt' : 'Now';
  const match = isoTime.match(/T(\d{2}:\d{2})/);
  return match ? match[1] : isoTime.slice(-5);
}

/**
 * Crisp inline SVG 24-hour temperature line + precipitation probability bar chart.
 */
export function WeatherHourlyChart({
  hourly,
  unitSymbol,
  variant = 'swiss',
  lang = 'de',
}: {
  hourly: WeatherHourlyPoint[];
  unitSymbol: string;
  variant?: 'swiss' | 'classic';
  lang?: AppLanguage;
}) {
  if (!hourly.length) return null;

  const width = 640;
  const height = 148;
  const padLeft = 26;
  const padRight = 14;
  const padTop = 22;
  const padBottom = 26;
  const chartW = width - padLeft - padRight;
  const chartH = height - padTop - padBottom;

  const temps = hourly.map((h) => h.temp);
  const rawMin = Math.min(...temps);
  const rawMax = Math.max(...temps);
  const span = Math.max(4, rawMax - rawMin);
  const minT = rawMin - 1;
  const maxT = minT + span + 2;

  const xAt = (i: number) =>
    hourly.length === 1 ? padLeft + chartW / 2 : padLeft + (i / (hourly.length - 1)) * chartW;
  const yTemp = (t: number) => padTop + (1 - (t - minT) / (maxT - minT)) * chartH;

  const linePoints = hourly.map((h, i) => `${xAt(i).toFixed(1)},${yTemp(h.temp).toFixed(1)}`).join(' ');
  const areaPath =
    `M ${xAt(0).toFixed(1)},${(padTop + chartH).toFixed(1)} ` +
    hourly.map((h, i) => `L ${xAt(i).toFixed(1)},${yTemp(h.temp).toFixed(1)}`).join(' ') +
    ` L ${xAt(hourly.length - 1).toFixed(1)},${(padTop + chartH).toFixed(1)} Z`;

  const strokeColor = variant === 'swiss' ? '#fbbf24' : '#38bdf8';
  const fillId = variant === 'swiss' ? 'ohWeatherGradSwiss' : 'ohWeatherGradClassic';
  const rainColor = variant === 'swiss' ? 'rgba(34, 211, 238, 0.28)' : 'rgba(56, 189, 248, 0.30)';
  const gridColor = variant === 'swiss' ? '#27272a' : '#1e293b';

  const labelStep = hourly.length > 16 ? 3 : 2;
  const barW = Math.max(6, Math.min(18, chartW / Math.max(1, hourly.length) - 4));

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      className="h-36 w-full overflow-visible select-none"
      role="img"
      aria-label="24-hour temperature and precipitation forecast"
    >
      <defs>
        <linearGradient id={fillId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={strokeColor} stopOpacity="0.22" />
          <stop offset="100%" stopColor={strokeColor} stopOpacity="0.01" />
        </linearGradient>
      </defs>

      {/* Subtle horizontal guides */}
      {[0, 0.5, 1].map((frac) => {
        const y = padTop + frac * chartH;
        const val = Math.round(maxT - frac * (maxT - minT));
        return (
          <g key={frac}>
            <line x1={padLeft} y1={y} x2={width - padRight} y2={y} stroke={gridColor} strokeDasharray="2 3" />
            <text
              x={padLeft - 5}
              y={y + 3}
              textAnchor="end"
              className="fill-slate-500 font-mono text-[9px]"
            >
              {val}°
            </text>
          </g>
        );
      })}

      {/* Precipitation probability bars */}
      {hourly.map((h, i) => {
        if (h.precipProb <= 0) return null;
        const barH = Math.max(2, (h.precipProb / 100) * (chartH * 0.55));
        const x = xAt(i) - barW / 2;
        const y = padTop + chartH - barH;
        return (
          <rect
            key={`rain-${h.time}`}
            x={x}
            y={y}
            width={barW}
            height={barH}
            rx={variant === 'swiss' ? 0 : 2}
            fill={rainColor}
          />
        );
      })}

      {/* Temperature area & polyline */}
      <path d={areaPath} fill={`url(#${fillId})`} />
      <polyline
        fill="none"
        stroke={strokeColor}
        strokeWidth="2"
        strokeLinejoin="round"
        strokeLinecap="round"
        points={linePoints}
      />

      {/* Key temperature points & hour labels */}
      {hourly.map((h, i) => {
        const showLabel = i % labelStep === 0 || i === hourly.length - 1;
        const cx = xAt(i);
        const cy = yTemp(h.temp);
        const timeText = i === 0 ? (lang === 'de' ? 'Jetzt' : 'Now') : h.time.slice(11, 16);
        return (
          <g key={h.time}>
            {showLabel && (
              <>
                <circle cx={cx} cy={cy} r="2.8" fill={strokeColor} />
                <text
                  x={cx}
                  y={cy - 7}
                  textAnchor="middle"
                  className="fill-slate-200 font-mono text-[9.5px] font-semibold"
                >
                  {h.temp}
                  {unitSymbol}
                </text>
                <text
                  x={cx}
                  y={height - 6}
                  textAnchor="middle"
                  className="fill-slate-500 font-mono text-[9px]"
                >
                  {timeText}
                </text>
              </>
            )}
          </g>
        );
      })}
    </svg>
  );
}
