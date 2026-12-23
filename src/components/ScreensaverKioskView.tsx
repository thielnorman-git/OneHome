import { useEffect, useMemo, useRef, useState } from 'react';
import { Cake, CalendarDays, ListChecks, Mail, Megaphone, Sparkles, Users } from 'lucide-react';
import { dayKeyInZone, resolveTimeZone } from '@shared/timeZone';
import { buildTaskEvents, filterTaskEventsForProfile } from '../calendarTasks';
import { hideFinishedAndExpired, sortCalendarEntries } from '../calendarOrder';
import type {
  CalendarEvent,
  FamilyProfile,
  KioskMediaDisplayMode,
  KioskMediaItem,
  NetworkSnapshot,
  TodoList,
  WeatherForecastData,
} from '@shared/types';
import {
  buildKioskRotationPool,
  normalizeKioskDisplayMode,
  normalizeKioskRotationInterval,
  type KioskRotationSlide,
} from '@shared/kioskMedia';
import { useKioskDay } from '../hooks/useKioskDay';
import type { KioskLesson } from '../kioskDay';
import { AgentScreensaverTrigger } from './AgentTrigger';
import { AgentWakeSlot } from './AgentWakeSlot';
import { ProfileAvatar } from './ProfileSwitcher';
import { WeatherGlyph } from './weatherUtils';
import { KioskActivityDock } from './KioskActivityDock';
import type { MediaPlaybackSnapshot } from './MediaPlayerView';

export interface ScreensaverKioskViewProps {
  open: boolean;
  snapshot: NetworkSnapshot | null;
  profiles: FamilyProfile[];
  activeProfile: FamilyProfile | null;
  weather: WeatherForecastData | null;
  backgroundUrl?: string;
  mediaItems?: KioskMediaItem[];
  displayMode?: KioskMediaDisplayMode;
  rotationIntervalSec?: number;
  /** Pauses timers/rotation while the deep-black sleep overlay is active. */
  paused?: boolean;
  media?: MediaPlaybackSnapshot;
  onToggleMedia?: () => void;
  lang: 'de' | 'en';
  /** Task lists as the server sent them for this session (already rights-filtered). */
  todoLists?: TodoList[];
  /** Household time zone (days and expiry of tasks). */
  timeZone?: string;
  /** Family view (admin/parent or paired display): tasks of all profiles, not only the active one. */
  familyView?: boolean;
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
  mediaItems = [],
  displayMode = 'mixed',
  rotationIntervalSec = 30,
  paused = false,
  media,
  onToggleMedia,
  lang,
  todoLists = [],
  timeZone,
  familyView = false,
  onExit,
}: ScreensaverKioskViewProps) {
  const [now, setNow] = useState(() => new Date());
  const [failedIds, setFailedIds] = useState<Set<string>>(() => new Set());
  const [slideIndex, setSlideIndex] = useState(0);
  const [prevSlide, setPrevSlide] = useState<KioskRotationSlide | null>(null);
  const prevFadeTimerRef = useRef<number | null>(null);

  const kioskDay = useKioskDay(snapshot, profiles, now);
  const zone = resolveTimeZone(timeZone);
  const nowHalfMinute = Math.floor(now.getTime() / 30_000);
  // Open tasks of today, same rules as the kiosk tile: finished and expired ones are gone,
  // in the family view all profiles' tasks, otherwise only the signed-in profile's own
  const openTasks = useMemo(() => {
    const today = dayKeyInZone(nowHalfMinute * 30_000, zone);
    const entries = filterTaskEventsForProfile(
      buildTaskEvents(todoLists, today, today, today),
      familyView ? null : activeProfile?.id
    ).filter((ev) => !ev.meta?.task?.projected && ev.meta?.task?.date === today);
    return sortCalendarEntries(hideFinishedAndExpired(entries, nowHalfMinute * 30_000, zone, { upcomingOnly: true }), zone).slice(0, 8);
  }, [todoLists, familyView, activeProfile?.id, zone, nowHalfMinute]);
  const effectiveBg = (backgroundUrl?.trim() || activeProfile?.backgroundImageUrl?.trim() || '').trim();
  const normalizedMode = normalizeKioskDisplayMode(displayMode);
  const intervalMs = normalizeKioskRotationInterval(rotationIntervalSec) * 1000;

  const slides = useMemo(() => {
    const pool = buildKioskRotationPool(mediaItems, normalizedMode, effectiveBg, lang);
    return pool.filter((slide) => !failedIds.has(slide.id));
  }, [mediaItems, normalizedMode, effectiveBg, lang, failedIds]);

  const currentSlide = slides.length > 0 ? slides[slideIndex % slides.length] : null;
  const currentSlideId = currentSlide?.id ?? '';

  // Keep slide index within bounds when the pool shrinks
  useEffect(() => {
    if (slides.length === 0) {
      setSlideIndex(0);
      setPrevSlide(null);
      return;
    }
    setSlideIndex((idx) => idx % slides.length);
  }, [slides.length]);

  // Clear previously failed IDs if fallback URL or media list changes
  useEffect(() => {
    setFailedIds(new Set());
  }, [effectiveBg, mediaItems]);

  // Smooth crossfade rotation (paused during sleep mode)
  useEffect(() => {
    if (!open || paused || slides.length <= 1) return;
    const id = window.setInterval(() => {
      setSlideIndex((idx) => {
        const nextIdx = (idx + 1) % slides.length;
        setPrevSlide(slides[idx % slides.length] ?? null);
        if (prevFadeTimerRef.current !== null) window.clearTimeout(prevFadeTimerRef.current);
        prevFadeTimerRef.current = window.setTimeout(() => setPrevSlide(null), 1300);
        return nextIdx;
      });
    }, intervalMs);
    return () => {
      window.clearInterval(id);
      if (prevFadeTimerRef.current !== null) {
        window.clearTimeout(prevFadeTimerRef.current);
        prevFadeTimerRef.current = null;
      }
    };
  }, [open, paused, slides, intervalMs]);

  // Preload next image slide
  useEffect(() => {
    if (!open || paused || slides.length <= 1) return;
    const next = slides[(slideIndex + 1) % slides.length];
    if (next?.kind === 'image' && next.url) {
      const preload = new Image();
      preload.src = next.url;
    }
  }, [open, paused, slides, slideIndex]);

  useEffect(() => {
    if (!open || paused) return;
    setNow(new Date());
    const id = window.setInterval(() => setNow(new Date()), 15_000);
    return () => window.clearInterval(id);
  }, [open, paused]);

  useEffect(() => {
    if (!open || paused) return;
    const onKeyDown = (e: KeyboardEvent) => {
      e.preventDefault();
      onExit();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, paused, onExit]);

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

  if (!open) return null;

  const clockStr = now.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
  const dateStr = now.toLocaleDateString(locale, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  });

  const todayWord = lang === 'de' ? 'Heute' : 'Today';
  const tomorrowWord = lang === 'de' ? 'Morgen' : 'Tomorrow';
  const futureWord = lang === 'de' ? 'Demnächst' : 'Upcoming';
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
      {prevSlide && prevSlide.id !== currentSlideId && (
        <div
          key={`prev-${prevSlide.id}`}
          className="oh-screensaver-slide"
          aria-hidden="true"
          style={prevSlide.kind === 'motif' ? { background: prevSlide.backgroundCss } : undefined}
        >
          {prevSlide.kind === 'image' && prevSlide.url && <img src={prevSlide.url} alt="" />}
        </div>
      )}
      {currentSlide ? (
        <div
          key={`cur-${currentSlide.id}`}
          className="oh-screensaver-slide is-active"
          data-testid="screensaver-active-slide"
          data-slide-kind={currentSlide.kind}
          aria-hidden="true"
          style={currentSlide.kind === 'motif' ? { background: currentSlide.backgroundCss } : undefined}
        >
          {currentSlide.kind === 'image' && currentSlide.url && (
            <img
              src={currentSlide.url}
              alt=""
              onError={() =>
                setFailedIds((prev) => {
                  const next = new Set(prev);
                  next.add(currentSlide.id);
                  return next;
                })
              }
            />
          )}
        </div>
      ) : (
        <div className="oh-screensaver-fallback" aria-hidden="true" />
      )}
      <div className="oh-screensaver-scrim" aria-hidden="true" />

      {/* Ruhiger unterer Bereich: links tagesaktuelle Liste (HEUTE), rechts Wetter + Uhrzeit + Datum + Feiertage/Geburtstage */}
      <AgentWakeSlot place="screensaver" />
      <div className="oh-screensaver-content">
        <div className="oh-screensaver-events" data-testid="screensaver-events">
          {/* 1. Gemeinsam chronologisch sortierte Termine (Kalender + WebUntis-Highlights): Heute verbleibend, Morgen, sonst Demnächst */}
          {kioskDay.upcomingItems.map((item) => {
            const dayTag = item.day === 'today' ? todayWord : item.day === 'tomorrow' ? tomorrowWord : futureWord;
            const dateLabel = formatDateKeyLabel(item.date, locale);
            const dayTagClass =
              item.day === 'tomorrow'
                ? 'oh-screensaver-day-tag is-tomorrow'
                : item.day === 'future'
                  ? 'oh-screensaver-day-tag is-future'
                  : 'oh-screensaver-day-tag';

            if (item.kind === 'appointment') {
              const ev = item.event;
              const prof = findProfileForEvent(ev);
              const accent = ev.color || prof?.color || '#38bdf8';

              return (
                <div
                  key={item.key}
                  data-testid="screensaver-event-item"
                  data-kind="appointment"
                  data-day={item.day}
                  className="oh-screensaver-event"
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
                      <span className={dayTagClass}>{dayTag}</span>
                      <span>{dateLabel}</span>
                    </span>
                    <span className="oh-screensaver-event-title">{ev.title}</span>
                    <span className="oh-screensaver-event-time">
                      {formatEventTimeRange(ev, locale, lang)}
                      {ev.location ? ` · ${ev.location}` : ''}
                    </span>
                  </div>
                </div>
              );
            }

            const { profile, lesson } = item;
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
                key={item.key}
                data-testid="screensaver-school-item"
                data-kind="school"
                data-day={item.day}
                data-profile-id={profile.id}
                data-status={lesson.status}
                className={`oh-screensaver-event ${isCancelled ? 'is-cancelled' : ''}`}
              >
                <ProfileAvatar profile={profile} size="md" />
                <span className="oh-screensaver-bar" style={{ backgroundColor: accent }} aria-hidden="true" />
                <div className="oh-screensaver-event-body">
                  <span className="oh-screensaver-event-date">
                    {item.day !== 'today' && <span className={dayTagClass}>{dayTag}</span>}
                    {item.day === 'future' && <span>{dateLabel}</span>}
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

          {/* 2. Offene Aufgaben von heute (alle Profile in der Familiensicht) */}
          {openTasks.map((ev) => {
            const assignees = (ev.meta?.task?.assigneeIds ?? [])
              .map((id) => profileById.get(id))
              .filter((p): p is FamilyProfile => Boolean(p));
            const owner = assignees.length === 1 ? assignees[0] : null;
            return (
              <div key={ev.id} data-testid="screensaver-task-item" className="oh-screensaver-event">
                {owner ? (
                  <ProfileAvatar profile={owner} size="md" />
                ) : (
                  <span className="oh-screensaver-fallback-avatar" aria-hidden="true">
                    <ListChecks className="h-5 w-5" />
                  </span>
                )}
                <span className="oh-screensaver-bar" style={{ backgroundColor: owner?.color || ev.color || '#8b5cf6' }} aria-hidden="true" />
                <div className="oh-screensaver-event-body">
                  <span className="oh-screensaver-event-date">
                    <span className="oh-screensaver-day-tag">{lang === 'de' ? 'Aufgabe' : 'Task'}</span>
                    <span>{assignees.length > 0 ? assignees.map((p) => p.displayName || p.name).join(', ') : lang === 'de' ? 'Alle' : 'Everyone'}</span>
                  </span>
                  <span className="oh-screensaver-event-title">{ev.title}</span>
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
          {/* Hidden while the screen is off */}
          {!paused && <KioskActivityDock media={media} onToggleMedia={onToggleMedia} lang={lang} />}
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
          {/* Nur mit aktivem Assistenten; ein Tipp hier beendet den Schoner nicht */}
          <AgentScreensaverTrigger />
        </div>
      </div>
    </div>
  );
}
