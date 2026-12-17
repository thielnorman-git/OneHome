import { useEffect, useMemo, useState } from 'react';
import { Cake, CalendarDays, Mail, Megaphone, Sparkles, Users } from 'lucide-react';
import type { CalendarEvent, FamilyProfile, NetworkSnapshot, WeatherForecastData } from '@shared/types';
import { useKioskDay } from '../hooks/useKioskDay';
import type { KioskLesson } from '../kioskDay';
import { ProfileAvatar } from './ProfileSwitcher';
import { WeatherGlyph } from './weatherUtils';

export interface ScreensaverKioskViewProps {
  open: boolean;
  snapshot: NetworkSnapshot | null;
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

function formatLessonTimeRange(lesson: KioskLesson, locale: string): string {
  const start = new Date(lesson.start);
  const end = new Date(lesson.end);
  if (Number.isNaN(start.getTime())) return '';
  const fmt = (d: Date) => d.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
  if (!Number.isNaN(end.getTime()) && end.getTime() > start.getTime()) {
    return `${fmt(start)}–${fmt(end)}`;
  }
  return fmt(start);
}

function formatDateKeyLabel(dateKey: string, locale: string): string {
  const parts = dateKey.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return dateKey;
  const d = new Date(parts[0], parts[1] - 1, parts[2], 12, 0, 0);
  return d.toLocaleDateString(locale, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  });
}

function lessonStatusLabel(lesson: KioskLesson, lang: 'de' | 'en'): string | null {
  if (lesson.status === 'cancelled') return lang === 'de' ? 'Entfall' : 'Cancelled';
  if (lesson.isExam) return lang === 'de' ? 'Prüfung' : 'Exam';
  if (lesson.status === 'substitution') return lang === 'de' ? 'Vertretung' : 'Sub';
  if (lesson.status === 'room_change') return lang === 'de' ? 'Raumwechsel' : 'Room change';
  return null;
}

function lessonAccentColor(lesson: KioskLesson): string {
  if (lesson.status === 'cancelled') return '#f43f5e';
  if (lesson.isExam) return '#e879f9';
  return '#f59e0b';
}

/**
 * Ruhiger, vollflächiger Bildschirmschoner-Kioskmodus (Kioskmode.jpeg):
 * - Linke Spalte nutzt maximal die unteren 2/3 der Bildschirmhöhe (oberes Drittel bleibt frei fürs Hintergrundbild)
 *   und zeigt stets die vollständige Familien-„Alle“-Sicht für HEUTE:
 *   alle regulären Familientermine (ohne Feiertage/Geburtstage) + alle heutigen Kinder-Stundenplan-Highlights
 *   (Vertretung, Raumwechsel, Entfall, Prüfung) & alle heutigen Schulhinweise
 * - Rechts unten: Wetter, große Uhrzeit, Datum, dezente Feiertags-/Geburtstags-Pills & Profil-Badge (ohne Überlappung)
 * - Tippen oder Taste beendet sofort ohne Passwort und öffnet den Profilwechsel.
 */
export function ScreensaverKioskView({
  open,
  snapshot,
  profiles,
  activeProfile,
  weather,
  backgroundUrl,
  lang,
  onExit,
}: ScreensaverKioskViewProps) {
  const [now, setNow] = useState(() => new Date());
  const [imgError, setImgError] = useState(false);

  const kioskDay = useKioskDay(snapshot, profiles);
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

  const profileById = useMemo(() => {
    const map = new Map<string, FamilyProfile>();
    for (const p of profiles) map.set(p.id, p);
    return map;
  }, [profiles]);

  const findProfileForEvent = (ev: CalendarEvent): FamilyProfile | null => {
    if (ev.sourceId) {
      const assigned = profiles.filter((p) => (p.assignedCalendarIds ?? []).includes(ev.sourceId));
      // Nur eindeutig einem einzelnen Profil zugeordnete Kalender bekommen dessen Avatar;
      // geteilte Familienkalender bleiben neutral (kein Fallback auf das zuletzt aktive Kind).
      if (assigned.length === 1) return assigned[0];
    }
    if (ev.sourceName) {
      const lower = ev.sourceName.toLowerCase();
      const byName = profiles.find(
        (p) => lower.includes(p.name.toLowerCase()) || lower.includes((p.displayName || '').toLowerCase())
      );
      if (byName) return byName;
    }
    return null;
  };

  // Kompakte heutige Stundenplan-Highlights (Änderungen & Prüfungen) je Kind
  const schoolHighlights = useMemo(() => {
    const items: Array<{ profile: FamilyProfile; lesson: KioskLesson }> = [];
    for (const child of kioskDay.children) {
      for (const lesson of child.lessons) {
        if (lesson.status !== 'regular' || lesson.isExam) {
          items.push({ profile: child.profile, lesson });
        }
      }
    }
    items.sort((a, b) => Date.parse(a.lesson.start) - Date.parse(b.lesson.start));
    return items;
  }, [kioskDay.children]);

  if (!open) return null;

  const clockStr = now.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
  const dateStr = now.toLocaleDateString(locale, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  });

  const todayDateFormatted = formatDateKeyLabel(kioskDay.date, locale);
  const todayWord = lang === 'de' ? 'Heute' : 'Today';
  const visibleMessages = kioskDay.messages;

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

      {/* Ruhiger unterer Bereich: links tagesaktuelle Liste (HEUTE), rechts Wetter + Uhrzeit + Datum + Feiertage/Geburtstage */}
      <div className="oh-screensaver-content">
        <div className="oh-screensaver-events" data-testid="screensaver-events">
          {/* 1. Alle heutigen regulären Familientermine (ohne Feiertage/Geburtstage, keine Folgetage) */}
          {kioskDay.appointments.map((ev) => {
            const prof = findProfileForEvent(ev);
            const accent = ev.color || prof?.color || '#38bdf8';
            const isPastToday =
              !ev.allDay &&
              !Number.isNaN(new Date(ev.end || ev.start).getTime()) &&
              new Date(ev.end || ev.start).getTime() < now.getTime();

            return (
              <div
                key={`appt-${ev.id}`}
                data-testid="screensaver-event-item"
                data-kind="appointment"
                data-day="today"
                className={`oh-screensaver-event ${isPastToday ? 'is-past' : ''}`}
              >
                {prof ? (
                  <ProfileAvatar profile={prof} size="md" />
                ) : (
                  <span className="oh-screensaver-fallback-avatar" aria-hidden="true">
                    <CalendarDays className="h-5 w-5" />
                  </span>
                )}
                <span className="oh-screensaver-bar" style={{ backgroundColor: accent }} aria-hidden="true" />
                <div className="oh-screensaver-event-body">
                  <span className="oh-screensaver-event-date">
                    <span className="oh-screensaver-day-tag">{todayWord}</span>
                    <span>{todayDateFormatted}</span>
                  </span>
                  <span className="oh-screensaver-event-title">{ev.title}</span>
                  <span className="oh-screensaver-event-time">
                    {formatEventTimeRange(ev, locale, lang)}
                    {ev.location ? ` · ${ev.location}` : ''}
                  </span>
                </div>
              </div>
            );
          })}

          {/* 2. Kompakte heutige Stundenplan-Highlights / Änderungen (Vertretung, Raumwechsel, Entfall, Prüfung) */}
          {schoolHighlights.map(({ profile, lesson }) => {
            const badge = lessonStatusLabel(lesson, lang);
            const accent = lessonAccentColor(lesson);
            const isCancelled = lesson.status === 'cancelled';
            const roomDetail =
              lesson.room || lesson.originalRoom
                ? `${lesson.room ?? ''}${lesson.originalRoom ? ` (statt ${lesson.originalRoom})` : ''}`.trim()
                : '';
            const teacherDetail =
              lesson.teacher || lesson.originalTeacher
                ? `${lesson.teacher ?? ''}${lesson.originalTeacher ? ` (statt ${lesson.originalTeacher})` : ''}`.trim()
                : '';
            const detailParts = [
              formatLessonTimeRange(lesson, locale),
              roomDetail ? `${lang === 'de' ? 'Raum' : 'Room'} ${roomDetail}` : '',
              teacherDetail,
              lesson.note ?? '',
            ].filter(Boolean);

            return (
              <div
                key={`school-${profile.id}-${lesson.id}`}
                data-testid="screensaver-school-item"
                data-profile-id={profile.id}
                data-status={lesson.status}
                className={`oh-screensaver-event ${isCancelled ? 'is-cancelled' : ''}`}
              >
                <ProfileAvatar profile={profile} size="md" />
                <span className="oh-screensaver-bar" style={{ backgroundColor: accent }} aria-hidden="true" />
                <div className="oh-screensaver-event-body">
                  <span className="oh-screensaver-event-date">
                    {badge && (
                      <span
                        className={`oh-screensaver-status-tag ${
                          isCancelled ? 'is-danger' : lesson.isExam ? 'is-exam' : 'is-warn'
                        }`}
                      >
                        {badge}
                      </span>
                    )}
                    <span>{profile.displayName || profile.name}</span>
                  </span>
                  <span className={`oh-screensaver-event-title ${isCancelled ? 'is-struck' : ''}`}>
                    {lesson.subject}
                  </span>
                  <span className="oh-screensaver-event-time">{detailParts.join(' · ')}</span>
                </div>
              </div>
            );
          })}

          {/* 3. Kompakte heutige Schulmitteilungen / Tageshinweise */}
          {visibleMessages.map((msg) => {
            const targetNames = msg.profileIds
              .map((id) => profileById.get(id))
              .filter((p): p is FamilyProfile => Boolean(p))
              .map((p) => p.displayName || p.name);
            const kindLabel =
              msg.kind === 'system'
                ? lang === 'de'
                  ? 'Schule'
                  : 'School'
                : msg.kind === 'news'
                  ? lang === 'de'
                    ? 'Hinweis'
                    : 'Notice'
                  : lang === 'de'
                    ? 'Mitteilung'
                    : 'Message';
            const metaText = [msg.sender, targetNames.join(', ')].filter(Boolean).join(' · ');

            return (
              <div key={`msg-${msg.id}`} data-testid="screensaver-message" className="oh-screensaver-event">
                <span className="oh-screensaver-fallback-avatar" aria-hidden="true">
                  {msg.kind === 'message' ? <Mail className="h-5 w-5" /> : <Megaphone className="h-5 w-5" />}
                </span>
                <span className="oh-screensaver-bar" style={{ backgroundColor: '#f59e0b' }} aria-hidden="true" />
                <div className="oh-screensaver-event-body">
                  <span className="oh-screensaver-event-date">
                    <span className="oh-screensaver-status-tag is-warn">{kindLabel}</span>
                    {metaText && <span>{metaText}</span>}
                  </span>
                  <span className="oh-screensaver-event-title">{msg.title || msg.body}</span>
                  {msg.title && msg.body && <span className="oh-screensaver-event-time">{msg.body}</span>}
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
          {kioskDay.specialDays.length > 0 && (
            <div className="oh-screensaver-specials" data-testid="screensaver-special-days">
              {kioskDay.specialDays.map((sp) => (
                <span
                  key={sp.id}
                  data-testid="screensaver-special-day"
                  data-kind={sp.kind}
                  className={`oh-screensaver-special-pill ${
                    sp.kind === 'birthday' ? 'is-birthday' : 'is-holiday'
                  }`}
                >
                  {sp.kind === 'birthday' ? (
                    <Cake className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  ) : (
                    <Sparkles className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  )}
                  <span className="oh-screensaver-special-title">{sp.title}</span>
                </span>
              ))}
            </div>
          )}
          <div
            className="oh-screensaver-profile-badge"
            data-testid="screensaver-active-profile"
            data-profile-id={activeProfile?.id ?? 'all'}
          >
            {activeProfile ? (
              <>
                <span className="oh-screensaver-profile-label">
                  {lang === 'de' ? 'Angemeldet:' : 'Signed in:'}
                </span>
                <ProfileAvatar profile={activeProfile} size="xs" />
                <span
                  className="oh-screensaver-profile-dot"
                  style={{ backgroundColor: activeProfile.color || '#38bdf8' }}
                  aria-hidden="true"
                />
                <span className="oh-screensaver-profile-name">
                  {activeProfile.displayName || activeProfile.name}
                </span>
              </>
            ) : (
              <>
                <span className="oh-screensaver-profile-label">
                  {lang === 'de' ? 'Ansicht:' : 'View:'}
                </span>
                <Users className="h-3.5 w-3.5 shrink-0 opacity-85" aria-hidden="true" />
                <span className="oh-screensaver-profile-name">
                  {lang === 'de' ? 'Alle' : 'All'}
                </span>
              </>
            )}
          </div>
          <span className="oh-screensaver-hint">
            {lang === 'de' ? 'Tippen zum Profilwechsel' : 'Tap to switch profile'}
          </span>
        </div>
      </div>
    </div>
  );
}
