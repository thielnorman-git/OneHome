import { useEffect, useMemo, useRef } from 'react';
import { Award, ClipboardList, Mail, MapPin, Megaphone, User } from 'lucide-react';
import type {
  CalendarEvent,
  FamilyProfile,
  WebUntisAbsenceItem,
  WebUntisExamItem,
  WebUntisHolidayItem,
  WebUntisHomeworkItem,
  WebUntisMessageItem,
  WebUntisNewsItem,
} from '@shared/types';
import { ProfileAvatar } from '../ProfileSwitcher';
import {
  formatTimeShort,
  layoutDayTimedEvents,
  minutesSinceMidnight,
  toLocalDateKey,
} from '../calendar/calendarUtils';
import { formatClock } from '../../timetableTimeline';
import { findHolidayForDay, findProfileForUntisSource, getSubjectRailColor } from './webUntisHelpers';

interface TimetableDayViewProps {
  day: Date;
  events: CalendarEvent[];
  profiles: FamilyProfile[];
  homeworks: WebUntisHomeworkItem[];
  exams: WebUntisExamItem[];
  messages: WebUntisMessageItem[];
  absences: WebUntisAbsenceItem[];
  holidays: WebUntisHolidayItem[];
  newsOfDay: WebUntisNewsItem[];
  systemMessage?: string;
  showSourceBadge: boolean;
  nowMs: number;
  lang: 'de' | 'en';
  onSelectEvent: (ev: CalendarEvent) => void;
  onOpenExamsHw: () => void;
  onOpenMessages: () => void;
  onOpenClassbook: () => void;
}

const HOUR_HEIGHT = 64;

/**
 * Einzeltag-Ansicht (`Tag`) für den WebUntis-Hub mit Zeitraster, aktueller Zeitlinie
 * und kompakter Tages-Zusammenfassung (Prüfungen, Hausaufgaben, Mitteilungen).
 */
export function TimetableDayView({
  day,
  events,
  profiles,
  homeworks,
  exams,
  messages,
  absences,
  holidays,
  newsOfDay,
  systemMessage,
  showSourceBadge,
  nowMs,
  lang,
  onSelectEvent,
  onOpenExamsHw,
  onOpenMessages,
  onOpenClassbook,
}: TimetableDayViewProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const locale = lang === 'de' ? 'de-DE' : 'en-GB';
  const nowDate = new Date(nowMs);
  const dayKey = toLocalDateKey(day);
  const isToday = dayKey === toLocalDateKey(nowDate);
  const nowMinutes = minutesSinceMidnight(nowDate);

  const dayEvents = useMemo(
    () => events.filter((ev) => toLocalDateKey(ev.start) === dayKey),
    [events, dayKey]
  );
  const dayAllDay = useMemo(() => dayEvents.filter((e) => e.allDay), [dayEvents]);
  const positioned = useMemo(() => layoutDayTimedEvents(dayEvents), [dayEvents]);

  const dayHomeworks = useMemo(() => homeworks.filter((h) => h.dueDate === dayKey), [homeworks, dayKey]);
  const dayExams = useMemo(() => exams.filter((e) => e.examDate === dayKey), [exams, dayKey]);
  const dayMessages = useMemo(
    () => messages.filter((m) => m.date === dayKey || m.targetDates.includes(dayKey)),
    [messages, dayKey]
  );
  const dayAbsences = useMemo(
    () => absences.filter((a) => a.startDate <= dayKey && a.endDate >= dayKey),
    [absences, dayKey]
  );
  const dayHoliday = findHolidayForDay(holidays, dayKey);

  const { startHour, hours } = useMemo(() => {
    let minH = 7;
    let maxH = 17;
    for (const ev of dayEvents) {
      if (ev.allDay) continue;
      const s = new Date(ev.start);
      const e = new Date(ev.end);
      minH = Math.min(minH, s.getHours());
      maxH = Math.max(maxH, Math.min(23, e.getHours() + (e.getMinutes() > 0 ? 1 : 0)));
    }
    const list = Array.from({ length: Math.max(8, maxH - minH) }, (_, i) => minH + i);
    return { startHour: minH, hours: list };
  }, [dayEvents]);

  const startMinutes = startHour * 60;
  const endMinutes = (startHour + hours.length) * 60;

  useEffect(() => {
    if (!scrollRef.current) return;
    const focusHour = isToday
      ? Math.max(startHour, Math.min(startHour + hours.length - 4, new Date(nowMs).getHours() - 1))
      : Math.max(startHour, 7);
    scrollRef.current.scrollTop = Math.max(0, (focusHour - startHour) * HOUR_HEIGHT - 8);
  }, [dayKey, startHour, hours.length, isToday]);

  const hasSidebarContent =
    (isToday && (Boolean(systemMessage) || newsOfDay.length > 0)) ||
    dayExams.length > 0 ||
    dayHomeworks.length > 0 ||
    dayMessages.length > 0 ||
    dayAbsences.length > 0;

  return (
    <div
      data-testid="timetable-day-view"
      className="grid min-h-0 flex-1 grid-cols-1 gap-3 lg:grid-cols-12"
    >
      {/* Tages-Zeitraster */}
      <div
        className={`np-card flex min-h-0 flex-col overflow-hidden rounded-2xl ${
          hasSidebarContent ? 'lg:col-span-8' : 'lg:col-span-12'
        }`}
      >
        <div
          className="flex min-h-[44px] shrink-0 items-center justify-between gap-2 border-b border-slate-800/70 px-4 py-2"
          style={
            isToday
              ? { backgroundColor: 'var(--accent-today, #c75320)', color: 'var(--accent-today-fg, #ffffff)' }
              : { backgroundColor: 'var(--surface-pill, rgba(148,163,184,0.14))' }
          }
        >
          <span className="truncate text-sm font-bold">
            {day.toLocaleDateString(locale, {
              weekday: 'long',
              day: 'numeric',
              month: 'long',
            })}
          </span>
          <span className="shrink-0 font-mono text-xs font-semibold tabular-nums">
            {dayHoliday
              ? dayHoliday.name
              : positioned.length > 0
                ? `${positioned.length} ${lang === 'de' ? 'Std.' : 'lessons'}`
                : '—'}
          </span>
        </div>

        {dayAllDay.length > 0 && (
          <div className="flex shrink-0 flex-wrap gap-1.5 border-b border-slate-800/60 px-3 py-2">
            {dayAllDay.map((ev) => (
              <button
                key={ev.id}
                type="button"
                onClick={() => onSelectEvent(ev)}
                style={{ backgroundColor: `${ev.color}24`, borderLeftColor: ev.color }}
                className="min-h-[36px] rounded-lg border-l-3 px-2.5 py-1 text-xs font-semibold text-slate-100"
              >
                {ev.title}
              </button>
            ))}
          </div>
        )}

        <div ref={scrollRef} className="relative min-h-0 flex-1 overflow-y-auto px-2 py-1">
          <div
            className="relative grid gap-2"
            style={{
              height: `${hours.length * HOUR_HEIGHT}px`,
              gridTemplateColumns: '56px minmax(0, 1fr)',
            }}
          >
            {isToday && nowMinutes >= startMinutes && nowMinutes <= endMinutes && (
              <div
                data-testid="time-ticker"
                data-time={formatClock(nowMinutes)}
                aria-hidden="true"
                className="pointer-events-none absolute right-0 left-0 z-20 flex items-center"
                style={{ top: `${((nowMinutes - startMinutes) / 60) * HOUR_HEIGHT}px` }}
              >
                <span className="flex w-[56px] shrink-0 -translate-y-1/2 justify-center">
                  <span className="rounded-md bg-rose-500 px-1.5 py-0.5 font-mono text-[10px] leading-none font-semibold text-white tabular-nums">
                    {formatClock(nowMinutes)}
                  </span>
                </span>
                <div className="h-[2px] flex-1 -translate-y-1/2 bg-rose-500" />
              </div>
            )}

            <div className="relative select-none">
              {hours.map((h) => (
                <div
                  key={h}
                  className="pr-1.5 text-right font-mono text-[10px] text-slate-400 tabular-nums"
                  style={{ height: `${HOUR_HEIGHT}px` }}
                >
                  <span className="relative -top-1.5">{String(h).padStart(2, '0')}:00</span>
                </div>
              ))}
            </div>

            <div className="relative border-l border-slate-800/50">
              {hours.map((h) => (
                <div
                  key={h}
                  className="pointer-events-none border-b border-slate-800/40"
                  style={{ height: `${HOUR_HEIGHT}px` }}
                />
              ))}

              {positioned.map(({ event: ev, startMin, endMin, col: subCol, totalCols }) => {
                const clampedStart = Math.max(startMinutes, startMin);
                const clampedEnd = Math.max(clampedStart + 30, Math.min(endMinutes, endMin));
                const topPx = ((clampedStart - startMinutes) / 60) * HOUR_HEIGHT + 1;
                const heightPx = Math.max(44, ((clampedEnd - clampedStart) / 60) * HOUR_HEIGHT - 2);
                const widthPct = 100 / totalCols;
                const leftPct = subCol * widthPct;
                const isCancelled = ev.meta?.code === 'cancelled';
                const isExam = !isCancelled && ev.meta?.entryType === 'exam';
                const roomChanged = !isCancelled && Boolean(ev.meta?.originalRoom);
                const isSubst =
                  !isCancelled && !isExam && (ev.meta?.code === 'irregular' || Boolean(ev.meta?.originalTeacher));
                const prof = findProfileForUntisSource(ev.sourceId, profiles);
                const accent = isCancelled
                  ? '#e11d48'
                  : isExam
                    ? '#d946ef'
                    : isSubst || roomChanged
                      ? '#f59e0b'
                      : getSubjectRailColor(ev.meta?.subject || ev.title);

                return (
                  <button
                    key={ev.id}
                    type="button"
                    onClick={() => onSelectEvent(ev)}
                    style={{
                      top: `${topPx}px`,
                      height: `${heightPx}px`,
                      left: `calc(${leftPct}% + 2px)`,
                      width: `calc(${widthPct}% - 4px)`,
                      backgroundColor: `${accent}24`,
                      borderLeftColor: accent,
                    }}
                    className="absolute z-10 flex flex-col justify-center overflow-hidden rounded-xl border border-transparent border-l-4 px-3 py-1.5 text-left transition hover:z-30 hover:brightness-95"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`truncate text-xs font-semibold ${
                          isCancelled ? 'text-rose-300 line-through' : 'text-slate-100'
                        }`}
                      >
                        {ev.meta?.subject || ev.title}
                      </span>
                      <div className="flex shrink-0 items-center gap-1.5">
                        {ev.meta?.room && (
                          <span
                            className={`inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 font-mono text-[10px] ${
                              roomChanged
                                ? 'bg-amber-500/20 font-semibold text-amber-300'
                                : 'bg-slate-900/50 text-slate-300'
                            }`}
                          >
                            <MapPin className="h-2.5 w-2.5 opacity-70" />
                            {ev.meta.room}
                            {ev.meta.originalRoom && (
                              <span className="ml-0.5 opacity-65 line-through">{ev.meta.originalRoom}</span>
                            )}
                          </span>
                        )}
                        {showSourceBadge && prof && <ProfileAvatar profile={prof} size="xs" />}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 text-[11px] text-slate-400 tabular-nums">
                      <span className="font-mono">
                        {formatTimeShort(new Date(ev.start))} – {formatTimeShort(new Date(ev.end))}
                      </span>
                      {ev.meta?.teacher && (
                        <span className="inline-flex items-center gap-1 truncate">
                          <User className="h-3 w-3 opacity-60" />
                          <span>{ev.meta.teacher}</span>
                          {ev.meta.originalTeacher && (
                            <span className="font-mono text-amber-300 line-through">{ev.meta.originalTeacher}</span>
                          )}
                        </span>
                      )}
                    </div>
                    {(ev.meta?.substText || ev.meta?.info) && heightPx >= 56 && (
                      <div className="truncate text-[10.5px] font-medium text-amber-300">
                        {ev.meta.substText || ev.meta.info}
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {/* Kompakte Tages-Begleitkarte (Prüfungen, HA, Mitteilungen, Schwarzes Brett) */}
      {hasSidebarContent && (
        <aside className="np-card flex min-h-0 flex-col gap-3 overflow-y-auto rounded-2xl p-3 lg:col-span-4">
          {isToday && (systemMessage || newsOfDay.length > 0) && (
            <div className="space-y-1.5 rounded-xl border border-amber-500/35 bg-amber-500/10 p-3 text-xs">
              <div className="flex items-center gap-1.5 font-mono text-[10px] font-semibold tracking-wider text-amber-300 uppercase">
                <Megaphone className="h-3.5 w-3.5" />
                <span>{lang === 'de' ? 'Nachrichten zum Tag' : 'School News'}</span>
              </div>
              {systemMessage && <p className="text-slate-200">{systemMessage}</p>}
              {newsOfDay.map((n) => (
                <div key={n.id} className="text-slate-300">
                  <strong className="text-slate-100">{n.subject}:</strong> {n.text}
                </div>
              ))}
            </div>
          )}

          {(dayExams.length > 0 || dayHomeworks.length > 0) && (
            <div className="space-y-1.5">
              <button
                type="button"
                onClick={onOpenExamsHw}
                className="flex min-h-[36px] w-full items-center justify-between text-xs font-semibold text-slate-200 hover:text-amber-300"
              >
                <span className="inline-flex items-center gap-1.5">
                  <Award className="h-3.5 w-3.5 text-fuchsia-400" />
                  {lang === 'de' ? 'Prüfungen & Hausaufgaben' : 'Exams & Homework'}
                </span>
                <span className="font-mono text-[11px] text-slate-400">
                  {dayExams.length + dayHomeworks.length}
                </span>
              </button>
              {dayExams.map((ex) => (
                <div key={ex.id} className="rounded-xl border-l-3 border-l-fuchsia-400 bg-fuchsia-500/10 px-3 py-2 text-xs">
                  <div className="font-semibold text-fuchsia-300">
                    {ex.examType || (lang === 'de' ? 'Prüfung' : 'Exam')}: {ex.subject}
                  </div>
                  {(ex.name || ex.text) && <p className="mt-0.5 text-[11px] text-slate-300">{ex.name || ex.text}</p>}
                </div>
              ))}
              {dayHomeworks.map((hw) => (
                <div
                  key={hw.id}
                  className={`rounded-xl border-l-3 px-3 py-2 text-xs ${
                    hw.completed
                      ? 'border-l-slate-600 bg-slate-800/30 text-slate-500 line-through'
                      : 'border-l-emerald-400 bg-emerald-500/10 text-slate-200'
                  }`}
                >
                  <div className="flex items-center gap-1.5 font-semibold">
                    <ClipboardList className="h-3.5 w-3.5 text-emerald-400" />
                    <span>{hw.subject}</span>
                  </div>
                  <p className="mt-0.5 text-[11px] text-slate-300">{hw.text}</p>
                </div>
              ))}
            </div>
          )}

          {dayMessages.length > 0 && (
            <div className="space-y-1.5">
              <button
                type="button"
                onClick={onOpenMessages}
                className="flex min-h-[36px] w-full items-center justify-between text-xs font-semibold text-slate-200 hover:text-cyan-300"
              >
                <span className="inline-flex items-center gap-1.5">
                  <Mail className="h-3.5 w-3.5 text-cyan-400" />
                  {lang === 'de' ? 'Mitteilungen' : 'Messages'}
                </span>
                <span className="font-mono text-[11px] text-slate-400">{dayMessages.length}</span>
              </button>
              {dayMessages.map((m) => (
                <div key={m.id} className="rounded-xl border-l-3 border-l-cyan-400 bg-cyan-500/10 px-3 py-2 text-xs">
                  <div className="font-semibold text-slate-100">{m.subject}</div>
                  {m.body && <p className="mt-0.5 line-clamp-3 text-[11px] text-slate-300">{m.body}</p>}
                </div>
              ))}
            </div>
          )}

          {dayAbsences.length > 0 && (
            <div className="space-y-1.5">
              <button
                type="button"
                onClick={onOpenClassbook}
                className="flex min-h-[36px] w-full items-center justify-between text-xs font-semibold text-slate-200 hover:text-amber-300"
              >
                <span>{lang === 'de' ? 'Fehlzeiten / Verspätungen' : 'Absences / Tardiness'}</span>
                <span className="font-mono text-[11px] text-slate-400">{dayAbsences.length}</span>
              </button>
              {dayAbsences.map((ab) => (
                <div
                  key={ab.id}
                  className={`rounded-xl border-l-3 px-3 py-2 text-xs ${
                    ab.isLate ? 'border-l-amber-400 bg-amber-500/10 text-amber-300' : 'border-l-rose-500 bg-rose-500/10 text-rose-300'
                  }`}
                >
                  <span className="font-semibold">
                    {ab.isLate ? (lang === 'de' ? 'Verspätung' : 'Late') : lang === 'de' ? 'Fehlzeit' : 'Absence'}
                  </span>
                  {ab.startTime && <span className="ml-1.5 font-mono">{ab.startTime}</span>}
                  {ab.reason && <span className="ml-1.5 text-slate-300">· {ab.reason}</span>}
                </div>
              ))}
            </div>
          )}
        </aside>
      )}
    </div>
  );
}
