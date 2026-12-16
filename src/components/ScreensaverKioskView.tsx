import { useEffect, useMemo, useState } from 'react';
import { CalendarDays } from 'lucide-react';
import type { CalendarEvent, FamilyProfile, WeatherForecastData } from '@shared/types';
import { ProfileAvatar } from './ProfileSwitcher';
import { WeatherGlyph } from './weatherUtils';

export interface ScreensaverKioskViewProps {
  open: boolean;
  events: CalendarEvent[];
  profiles: FamilyProfile[];
  activeProfile: FamilyProfile | null;
  weather: WeatherForecastData | null;
  backgroundUrl?: string;
  lang: 'de' | 'en';
  /** Beendet den Bildschirmschoner ohne Passwort und öffnet den Profilwechsel. */
  onExit: () => void;
}

function formatEventTimeRange(ev: CalendarEvent, locale: string, lang: 'de' | 'en'): string {
  if (ev.allDay) return lang === 'de' ? 'Ganztägig' : 'All day';
  const start = new Date(ev.start);
  const end = new Date(ev.end);
  if (Number.isNaN(start.getTime())) return '';
  const fmt = (d: Date) =>
    d.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
  if (!Number.isNaN(end.getTime()) && end.getTime() > start.getTime()) {
    return `${fmt(start)}–${fmt(end)}`;
  }
  return fmt(start);
}

/**
 * Vollflächiger Bildschirmschoner-Kioskmodus (Kioskmode.jpeg):
 * - Hintergrundbild mit dezenter Abdunklung
 * - Links unten: anstehende Termine mit rundem Personen-Avatar, Datum, Titel und Zeitfenster
 * - Rechts unten: Wetter-Icon + Temperatur, große Uhrzeit und ausgeschriebenes Datum
 * - Tippen oder Taste beendet sofort ohne Passwort und öffnet den Profilwechsel.
 */
export function ScreensaverKioskView({
  open,
  events,
  profiles,
  activeProfile,
  weather,
  backgroundUrl,
  lang,
  onExit,
}: ScreensaverKioskViewProps) {
  const [now, setNow] = useState(() => new Date());
  const [imgError, setImgError] = useState(false);

  const effectiveBg = (backgroundUrl?.trim() || activeProfile?.backgroundImageUrl?.trim() || '').trim();

  useEffect(() => {
    setImgError(false);
  }, [effectiveBg]);

  useEffect(() => {
    if (!open) return;
    setNow(new Date());
    const id = window.setInterval(() => setNow(new Date()), 15_000);
    return () => window.clearInterval(id);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      e.preventDefault();
      onExit();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onExit]);

  const locale = lang === 'de' ? 'de-DE' : 'en-GB';

  const upcomingEvents = useMemo(() => {
    const nowMs = now.getTime();
    return [...events]
      .filter((ev) => {
        const endMs = new Date(ev.end || ev.start).getTime();
        const startMs = new Date(ev.start).getTime();
        return !Number.isNaN(startMs) && (Number.isNaN(endMs) ? startMs >= nowMs - 3_600_000 : endMs >= nowMs);
      })
      .sort((a, b) => new Date(a.start).getTime() - new Date(b.start).getTime())
      .slice(0, 4);
  }, [events, now]);

  const findProfileForEvent = (ev: CalendarEvent): FamilyProfile | null => {
    if (ev.sourceId) {
      const assigned = profiles.find((p) => (p.assignedCalendarIds ?? []).includes(ev.sourceId));
      if (assigned) return assigned;
    }
    if (ev.sourceName) {
      const lower = ev.sourceName.toLowerCase();
      const byName = profiles.find(
        (p) => lower.includes(p.name.toLowerCase()) || lower.includes((p.displayName || '').toLowerCase())
      );
      if (byName) return byName;
    }
    return activeProfile ?? profiles[0] ?? null;
  };

  if (!open) return null;

  const clockStr = now.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
  const dateStr = now.toLocaleDateString(locale, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  });

  return (
    <div
      role="button"
      tabIndex={0}
      aria-label={
        lang === 'de'
          ? 'Bildschirmschoner beenden und Profil wählen'
          : 'Exit screensaver and select profile'
      }
      data-testid="screensaver-kiosk"
      onClick={onExit}
      className="oh-screensaver"
    >
      {effectiveBg && !imgError ? (
        <img
          src={effectiveBg}
          alt=""
          aria-hidden="true"
          className="oh-screensaver-bg"
          onError={() => setImgError(true)}
        />
      ) : (
        <div className="oh-screensaver-fallback" aria-hidden="true" />
      )}
      <div className="oh-screensaver-scrim" aria-hidden="true" />

      <div className="oh-screensaver-content">
        <div className="oh-screensaver-events" data-testid="screensaver-events">
          {upcomingEvents.map((ev) => {
            const prof = findProfileForEvent(ev);
            const startDate = new Date(ev.start);
            const evDateLabel = Number.isNaN(startDate.getTime())
              ? ''
              : startDate.toLocaleDateString(locale, {
                  weekday: 'long',
                  day: 'numeric',
                  month: 'long',
                });
            const accent = ev.color || prof?.color || '#38bdf8';
            return (
              <div key={ev.id} className="oh-screensaver-event" data-testid="screensaver-event-item">
                {prof ? (
                  <ProfileAvatar profile={prof} size="md" />
                ) : (
                  <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/15 text-white">
                    <CalendarDays className="h-5 w-5" />
                  </span>
                )}
                <span className="oh-screensaver-bar" style={{ backgroundColor: accent }} aria-hidden="true" />
                <div className="oh-screensaver-event-body">
                  {evDateLabel && <span className="oh-screensaver-event-date">{evDateLabel}</span>}
                  <span className="oh-screensaver-event-title">{ev.title}</span>
                  <span className="oh-screensaver-event-time">
                    {formatEventTimeRange(ev, locale, lang)}
                  </span>
                </div>
              </div>
            );
          })}
        </div>

        <div className="oh-screensaver-clock-block">
          <div className="oh-screensaver-clock-row">
            {weather && (
              <span className="oh-screensaver-weather" data-testid="screensaver-weather">
                <span>{Math.round(weather.current.temp)}°C</span>
                <WeatherGlyph
                  icon={weather.current.icon}
                  isDay={weather.current.isDay ?? true}
                  className="h-7 w-7 shrink-0"
                  tone="classic"
                />
              </span>
            )}
            <span className="oh-screensaver-time" data-testid="screensaver-clock">
              {clockStr}
            </span>
          </div>
          <span className="oh-screensaver-date" data-testid="screensaver-date">
            {dateStr}
          </span>
          <span className="oh-screensaver-hint">
            {lang === 'de' ? 'Tippen zum Profilwechsel' : 'Tap to switch profile'}
          </span>
        </div>
      </div>
    </div>
  );
}
