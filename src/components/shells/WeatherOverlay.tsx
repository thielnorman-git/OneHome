import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ChevronDown,
  ChevronUp,
  Cloud,
  Droplets,
  Gauge,
  Sun,
  Sunrise,
  Sunset,
  Wind,
  X,
} from 'lucide-react';
import type { AppLanguage, WeatherForecastData, WeatherHourlyPoint } from '@shared/types';
import {
  WeatherGlyph,
  formatDaylightMinutes,
  getConditionLabel,
  getUvMeta,
} from '../weatherUtils';

interface WeatherOverlayProps {
  open: boolean;
  weather: WeatherForecastData | null;
  lang: AppLanguage;
  onClose: () => void;
}

function getTimeOfDayLabel(isoTime: string, index: number, lang: AppLanguage): { period: string; clock: string } {
  const match = isoTime.match(/T(\d{2}):(\d{2})/);
  const hour = match ? Number(match[1]) : 12;
  const clock = match ? `${match[1]}:${match[2]}` : isoTime.slice(-5);
  if (index === 0) {
    return { period: lang === 'de' ? 'Jetzt' : 'Now', clock };
  }
  if (hour >= 5 && hour < 11) return { period: lang === 'de' ? 'Morgens' : 'Morning', clock };
  if (hour >= 11 && hour < 15) return { period: lang === 'de' ? 'Mittags' : 'Midday', clock };
  if (hour >= 15 && hour < 18) return { period: lang === 'de' ? 'Nachmittags' : 'Afternoon', clock };
  if (hour >= 18 && hour < 22) return { period: lang === 'de' ? 'Abends' : 'Evening', clock };
  return { period: lang === 'de' ? 'Nachts' : 'Night', clock };
}

function selectHourlySlots(hourly: WeatherHourlyPoint[] | undefined): WeatherHourlyPoint[] {
  if (!hourly || hourly.length === 0) return [];
  if (hourly.length <= 5) return hourly;
  const step = Math.max(2, Math.floor((hourly.length - 1) / 4));
  const picks: WeatherHourlyPoint[] = [];
  for (let i = 0; i < hourly.length && picks.length < 5; i += step) {
    picks.push(hourly[i]);
  }
  return picks;
}

function formatDayParts(dateIso: string, locale: string): { weekday: string; day: string; month: string } {
  const d = new Date(`${dateIso}T12:00:00`);
  if (Number.isNaN(d.getTime())) {
    return { weekday: dateIso, day: '', month: '' };
  }
  return {
    weekday: d.toLocaleDateString(locale, { weekday: 'short' }).replace(/\.$/, ''),
    day: String(d.getDate()),
    month: d.toLocaleDateString(locale, { month: 'short' }).replace(/\.$/, ''),
  };
}

/**
 * Luftiges, zentriertes Wetter-Overlay für CardTabsShell (reine Anzeige ohne Eingabeformular):
 * schließt per Klick außerhalb, Schließen-Button oder Escape (CLAUDE.md §3.7).
 */
export default function WeatherOverlay({ open, weather, lang, onClose }: WeatherOverlayProps) {
  const [expandedDay, setExpandedDay] = useState<string | null>(null);
  const locale = lang === 'de' ? 'de-DE' : 'en-US';

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const weekBounds = useMemo(() => {
    const days = weather?.daily ?? [];
    if (days.length === 0) return { min: 0, max: 20 };
    const min = Math.min(...days.map((d) => d.minTemp));
    const max = Math.max(...days.map((d) => d.maxTemp));
    return { min, max: Math.max(min + 1, max) };
  }, [weather?.daily]);

  if (!open || !weather) return null;

  const today = weather.daily[0];
  const todayParts = today ? formatDayParts(today.date, locale) : null;
  const condition = getConditionLabel(weather.current, lang);
  const hourlySlots = selectHourlySlots(weather.hourly);
  const uvValue = weather.current.uvIndex ?? today?.uvIndexMax;
  const uvMeta = getUvMeta(uvValue, lang);
  const precipProb = today?.precipProb ?? weather.hourly?.[0]?.precipProb ?? 0;
  const precipMm = weather.current.precipitationMm ?? today?.precipSumMm ?? 0;
  const windDeg = weather.current.windDirectionDeg;
  const windLabel = weather.current.windDirectionLabel ?? '';

  const content = (
    <div
      className="oh-weather-overlay"
      role="presentation"
      data-testid="weather-overlay"
    >
      <div
        className="oh-weather-overlay-backdrop"
        onClick={onClose}
        data-testid="weather-overlay-backdrop"
      />
      <section
        role="dialog"
        aria-modal="true"
        aria-label={lang === 'de' ? 'Wettervorhersage' : 'Weather forecast'}
        className="oh-weather-overlay-panel"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="oh-weather-overlay-head">
          <button
            type="button"
            onClick={onClose}
            aria-label={lang === 'de' ? 'Wetter schließen' : 'Close weather'}
            data-testid="weather-overlay-close"
            className="oh-shell-touch oh-weather-close-btn"
          >
            <X className="h-5 w-5" />
          </button>
          <div className="oh-weather-overlay-heading">
            <h2 className="oh-weather-overlay-title">
              {lang === 'de' ? 'Wettervorhersage' : 'Weather Forecast'}
            </h2>
            <div className="oh-weather-overlay-location">{weather.locationName}</div>
          </div>
          <div className="oh-weather-head-spacer" aria-hidden="true" />
        </div>

        <div className="oh-weather-overlay-scroll">
          {/* Heute & 24h-Verlauf */}
          <div className="oh-weather-hero-card">
            {todayParts && (
              <div className="oh-weather-date-row">
                <span>{todayParts.weekday},</span>
                <span className="oh-weather-day-pill">{todayParts.day}</span>
                <span>{todayParts.month}</span>
              </div>
            )}

            <div className="oh-weather-hero-grid">
              <div className="oh-weather-current">
                <div className="oh-weather-current-main">
                  <WeatherGlyph
                    icon={weather.current.icon}
                    isDay={weather.current.isDay ?? true}
                    className="h-14 w-14 shrink-0"
                    tone="classic"
                  />
                  <span className="oh-weather-temp-big">
                    {Math.round(weather.current.temp)}°
                  </span>
                </div>
                <div className="oh-weather-condition">{condition}</div>
                <div className="oh-weather-submeta">
                  <span>
                    {lang === 'de' ? 'Gefühlt' : 'Feels like'} {Math.round(weather.current.feelsLike)}°
                  </span>
                  {today && (
                    <span>
                      H:{Math.round(today.maxTemp)}° · T:{Math.round(today.minTemp)}°
                    </span>
                  )}
                </div>
              </div>

              {hourlySlots.length > 0 && (
                <div className="oh-weather-hourly" data-testid="weather-overlay-hourly">
                  {hourlySlots.map((slot, idx) => {
                    const { period, clock } = getTimeOfDayLabel(slot.time, idx, lang);
                    const isNow = idx === 0;
                    return (
                      <div
                        key={slot.time}
                        className={`oh-weather-hourly-row${isNow ? ' is-current' : ''}`}
                      >
                        <div className="oh-weather-hourly-time">
                          <span className="oh-weather-hourly-period">{period}</span>
                          <span className="oh-weather-hourly-clock">{clock}</span>
                        </div>
                        <WeatherGlyph
                          icon={slot.icon}
                          isDay={slot.isDay ?? true}
                          className="h-4 w-4 shrink-0"
                          tone="classic"
                        />
                        <span className="oh-weather-hourly-temp">{Math.round(slot.temp)}°</span>
                        <span className="oh-weather-hourly-rain">
                          <Droplets className="h-3.5 w-3.5 shrink-0" />
                          {slot.precipProb}%
                        </span>
                        <span className="oh-weather-hourly-feels">
                          {slot.feelsLike !== undefined
                            ? `${lang === 'de' ? 'Gefühlt' : 'Feels'} ${Math.round(slot.feelsLike)}°`
                            : `${Math.round(slot.windKmh)} km/h`}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* 4 ruhige Telemetrie-Karten: Wind, Niederschlag/UV, Feuchtigkeit/Luft, Sonne */}
            <div className="oh-weather-metrics" data-testid="weather-overlay-metrics">
              <div className="oh-weather-metric-card">
                <div className="oh-weather-metric-label">
                  <Wind className="h-3.5 w-3.5 shrink-0" />
                  <span>Wind</span>
                </div>
                <div className="oh-weather-compass-wrap">
                  <svg viewBox="0 0 88 88" className="oh-weather-compass" aria-hidden="true">
                    <circle cx="44" cy="44" r="31" fill="none" stroke="currentColor" strokeOpacity="0.16" strokeWidth="5" />
                    <text x="44" y="9" textAnchor="middle" className="oh-weather-compass-dir is-north">N</text>
                    <text x="81" y="47" textAnchor="middle" className="oh-weather-compass-dir">
                      {lang === 'de' ? 'O' : 'E'}
                    </text>
                    <text x="44" y="86" textAnchor="middle" className="oh-weather-compass-dir">S</text>
                    <text x="7" y="47" textAnchor="middle" className="oh-weather-compass-dir">W</text>
                    {windDeg !== undefined && (
                      <g transform={`rotate(${windDeg} 44 44)`}>
                        <polygon points="44,10 39.5,19 48.5,19" fill="currentColor" />
                        <circle cx="44" cy="75" r="2.6" fill="currentColor" />
                      </g>
                    )}
                  </svg>
                  <div className="oh-weather-compass-reading">
                    <span className="oh-weather-compass-val">{Math.round(weather.current.windKmh)}</span>
                    <span className="oh-weather-compass-unit">km/h</span>
                  </div>
                </div>
                <div className="oh-weather-metric-foot">
                  <span>{lang === 'de' ? 'Böen' : 'Gusts'}</span>
                  <strong>
                    {weather.current.windGustsKmh !== undefined
                      ? `${Math.round(weather.current.windGustsKmh)} km/h`
                      : windLabel || '—'}
                  </strong>
                </div>
              </div>

              <div className="oh-weather-metric-card">
                <div className="oh-weather-metric-label">
                  <Droplets className="h-3.5 w-3.5 shrink-0" />
                  <span>{lang === 'de' ? 'Niederschlag & UV' : 'Rain & UV'}</span>
                </div>
                <div className="oh-weather-metric-big">{precipProb}%</div>
                <div className="oh-weather-metric-rows">
                  <div className="oh-weather-metric-foot">
                    <span>{lang === 'de' ? 'Menge' : 'Amount'}</span>
                    <strong>{precipMm.toFixed(1)} mm</strong>
                  </div>
                  <div className="oh-weather-metric-foot">
                    <span className="inline-flex items-center gap-1">
                      <Sun className="h-3.5 w-3.5" />
                      UV
                    </span>
                    <strong>
                      {uvValue !== undefined ? `${uvValue.toFixed(1)} · ${uvMeta.label}` : '—'}
                    </strong>
                  </div>
                </div>
              </div>

              <div className="oh-weather-metric-card">
                <div className="oh-weather-metric-label">
                  <Cloud className="h-3.5 w-3.5 shrink-0" />
                  <span>{lang === 'de' ? 'Feuchtigkeit & Luft' : 'Humidity & Air'}</span>
                </div>
                <div className="oh-weather-metric-big">{Math.round(weather.current.humidity)}%</div>
                <div className="oh-weather-metric-rows">
                  <div className="oh-weather-metric-foot">
                    <span>{lang === 'de' ? 'Wolken' : 'Clouds'}</span>
                    <strong>
                      {weather.current.cloudCoverPct !== undefined ? `${Math.round(weather.current.cloudCoverPct)}%` : '—'}
                    </strong>
                  </div>
                  <div className="oh-weather-metric-foot">
                    <span className="inline-flex items-center gap-1">
                      <Gauge className="h-3.5 w-3.5" />
                      {lang === 'de' ? 'Druck' : 'Pressure'}
                    </span>
                    <strong>
                      {weather.current.pressureHpa !== undefined ? `${Math.round(weather.current.pressureHpa)} hPa` : '—'}
                    </strong>
                  </div>
                </div>
              </div>

              <div className="oh-weather-metric-card">
                <div className="oh-weather-metric-label">
                  <Sunset className="h-3.5 w-3.5 shrink-0" />
                  <span>{lang === 'de' ? 'Sonnenuntergang' : 'Sunset'}</span>
                </div>
                <div className="oh-weather-metric-big">{weather.sun?.sunset ?? today?.sunset ?? '—'}</div>
                <div className="oh-weather-metric-rows">
                  <div className="oh-weather-metric-foot">
                    <span className="inline-flex items-center gap-1">
                      <Sunrise className="h-3.5 w-3.5" />
                      {lang === 'de' ? 'Aufgang' : 'Sunrise'}
                    </span>
                    <strong>{weather.sun?.sunrise ?? today?.sunrise ?? '—'}</strong>
                  </div>
                  <div className="oh-weather-metric-foot">
                    <span>{lang === 'de' ? 'Tageslänge' : 'Daylight'}</span>
                    <strong>
                      {weather.sun ? formatDaylightMinutes(weather.sun.daylightMinutes) : '—'}
                    </strong>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* 7-Tage-Vorschau */}
          {weather.daily.length > 0 && (
            <div className="oh-weather-daily" data-testid="weather-overlay-daily">
              <div className="oh-weather-section-label">
                {lang === 'de' ? '7-Tage-Vorschau' : '7-Day Forecast'}
              </div>
              <div className="oh-weather-daily-list">
                {weather.daily.slice(0, 7).map((day, idx) => {
                  const parts = formatDayParts(day.date, locale);
                  const isExpanded = expandedDay === day.date;
                  const leftPct = ((day.minTemp - weekBounds.min) / (weekBounds.max - weekBounds.min)) * 100;
                  const widthPct = Math.max(
                    12,
                    ((day.maxTemp - day.minTemp) / (weekBounds.max - weekBounds.min)) * 100
                  );
                  return (
                    <div key={day.date} className="oh-weather-day-card">
                      <button
                        type="button"
                        onClick={() => setExpandedDay(isExpanded ? null : day.date)}
                        aria-expanded={isExpanded}
                        className="oh-weather-day-btn"
                      >
                        <div className="oh-weather-day-date">
                          <span>{idx === 0 ? (lang === 'de' ? 'Heute' : 'Today') : `${parts.weekday},`}</span>
                          {idx > 0 && <span className="oh-weather-day-num">{parts.day}</span>}
                          {idx > 0 && <span className="oh-weather-day-month">{parts.month}</span>}
                        </div>

                        <div className="oh-weather-day-temps">
                          <span className="oh-weather-day-max">{Math.round(day.maxTemp)}°</span>
                          <div className="oh-weather-day-bar">
                            <div
                              className="oh-weather-day-bar-fill"
                              style={{
                                marginLeft: `${leftPct}%`,
                                width: `${Math.min(100 - leftPct, widthPct)}%`,
                              }}
                            />
                          </div>
                          <span className="oh-weather-day-min">{Math.round(day.minTemp)}°</span>
                        </div>

                        <WeatherGlyph icon={day.icon} className="h-5 w-5 shrink-0" tone="classic" />

                        <span className="oh-weather-day-rain">
                          <Droplets className="h-3.5 w-3.5 shrink-0" />
                          {day.precipProb}%
                        </span>

                        <span className="oh-weather-day-wind">
                          <Wind className="h-3.5 w-3.5 shrink-0" />
                          {day.windDirectionLabel ? `${day.windDirectionLabel} · ` : ''}
                          {day.windMaxKmh !== undefined ? `${Math.round(day.windMaxKmh)} km/h` : '—'}
                        </span>

                        <span className="oh-weather-day-chevron" aria-hidden="true">
                          {isExpanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                        </span>
                      </button>

                      {isExpanded && (
                        <div className="oh-weather-day-details">
                          <span>{getConditionLabel(day, lang)}</span>
                          {day.precipSumMm !== undefined && (
                            <span>
                              {lang === 'de' ? 'Niederschlag' : 'Rain'}: {day.precipSumMm.toFixed(1)} mm
                            </span>
                          )}
                          {day.uvIndexMax !== undefined && <span>UV max {day.uvIndexMax.toFixed(1)}</span>}
                          {day.sunshineHours !== undefined && (
                            <span>
                              {lang === 'de' ? 'Sonne' : 'Sun'}: {day.sunshineHours} h
                            </span>
                          )}
                          {day.sunrise && day.sunset && (
                            <span>
                              {day.sunrise} – {day.sunset}
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </section>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(content, document.body) : content;
}
