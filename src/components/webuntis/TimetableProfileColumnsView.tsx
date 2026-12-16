import { useEffect, useMemo, useRef } from 'react';
import { GraduationCap, MapPin } from 'lucide-react';
import type {
  CalendarEvent,
  CalendarSource,
  FamilyProfile,
  WebUntisHomeworkItem,
  WebUntisSourceExtras,
} from '@shared/types';
import { ProfileAvatar } from '../ProfileSwitcher';
import {
  formatTimeShort,
  layoutDayTimedEvents,
  minutesSinceMidnight,
  toLocalDateKey,
} from '../calendar/calendarUtils';
import { formatClock } from '../../timetableTimeline';
import { getSubjectRailColor } from './webUntisHelpers';

interface TimetableProfileColumnsViewProps {
  day: Date;
  events: CalendarEvent[];
  sources: CalendarSource[];
  webUntisData: WebUntisSourceExtras[];
  profiles: FamilyProfile[];
  homeworks: WebUntisHomeworkItem[];
  nowMs: number;
  lang: 'de' | 'en';
  onSelectEvent: (ev: CalendarEvent) => void;
  onOpenExamsHw: () => void;
}

const HOUR_HEIGHT = 64;

/**
 * „Schüler / Profile“-Spaltenansicht für WebUntis im Stil von `ProfileColumnsView`:
 * Eine Spalte je Kind mit freigeschaltetem WebUntis-Stundenplan (Avatar, Farbkopf, Zeitraster
 * und aktuelle Zeitlinie). Profile ohne freigeschalteten Kalender werden nicht als „schulfrei“
 * dargestellt.
 */
export function TimetableProfileColumnsView({
  day,
  events,
  sources,
  webUntisData,
  profiles,
  homeworks,
  nowMs,
  lang,
  onSelectEvent,
  onOpenExamsHw,
}: TimetableProfileColumnsViewProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const nowDate = new Date(nowMs);
  const dayKey = toLocalDateKey(day);
  const isToday = dayKey === toLocalDateKey(nowDate);
  const nowMinutes = minutesSinceMidnight(nowDate);

  const dayEvents = useMemo(
    () => events.filter((ev) => toLocalDateKey(ev.start) === dayKey),
    [events, dayKey]
  );

  // Spalten pro Kind mit mindestens einer freigeschalteten WebUntis-Quelle (+ unzugeordnete Quellen)
  const columns = useMemo(() => {
    const enabledSourceMap = new Map(sources.map((s) => [s.id, s]));
    const classBySource = new Map<string, string>();
    for (const ex of webUntisData) {
      if (ex.className) classBySource.set(ex.sourceId, ex.className);
    }

    const cols: Array<{
      id: string;
      label: string;
      subtitle?: string;
      color: string;
      profile: FamilyProfile | null;
      sourceIds: string[];
      events: CalendarEvent[];
      homeworks: WebUntisHomeworkItem[];
    }> = [];

    const coveredSources = new Set<string>();

    for (const prof of profiles) {
      if (prof.role !== 'member') continue;
      const sourceIds = (prof.assignedTimetableIds ?? []).filter((id) => enabledSourceMap.has(id));
      // Ohne freigeschalteten Stundenplan nicht als „schulfrei“ anzeigen
      if (sourceIds.length === 0) continue;
      for (const id of sourceIds) coveredSources.add(id);
      const classLabel = sourceIds.map((id) => classBySource.get(id)).find(Boolean);
      cols.push({
        id: prof.id,
        label: prof.displayName || prof.name,
        subtitle: classLabel,
        color: prof.color || enabledSourceMap.get(sourceIds[0])?.color || '#f59e0b',
        profile: prof,
        sourceIds,
        events: dayEvents.filter((ev) => sourceIds.includes(ev.sourceId)),
        homeworks: homeworks.filter((h) => h.dueDate === dayKey && sourceIds.includes(h.sourceId)),
      });
    }

    for (const src of sources) {
      if (coveredSources.has(src.id)) continue;
      const label = src.name.replace(/^webuntis\s+/i, '').trim() || src.name;
      cols.push({
        id: `src-${src.id}`,
        label,
        subtitle: classBySource.get(src.id) || src.className,
        color: src.color || '#f59e0b',
        profile: null,
        sourceIds: [src.id],
        events: dayEvents.filter((ev) => ev.sourceId === src.id),
        homeworks: homeworks.filter((h) => h.dueDate === dayKey && h.sourceId === src.id),
      });
    }

    return cols;
  }, [sources, webUntisData, profiles, dayEvents, homeworks, dayKey]);

  // Dynamischer Stundenbereich (Standard 07:00–17:00, erweitert sich bei früheren/späteren Stunden)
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

  if (columns.length === 0) {
    return (
      <div
        data-testid="timetable-profile-columns"
        className="np-card flex min-h-0 flex-1 items-center justify-center rounded-2xl p-8 text-center text-xs text-slate-400"
      >
        {lang === 'de'
          ? 'Keine freigeschalteten WebUntis-Stundenpläne für diese Ansicht.'
          : 'No enabled WebUntis timetables available for this view.'}
      </div>
    );
  }

  const hasBanner = columns.some((c) => c.events.some((e) => e.allDay) || c.homeworks.length > 0);
  const gridTemplate = `56px repeat(${columns.length}, minmax(170px, 1fr))`;

  return (
    <div
      data-testid="timetable-profile-columns"
      className="np-card flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl"
    >
      <div className="flex min-h-0 flex-1 flex-col overflow-x-auto">
        {/* Farbige Schüler-/Profil-Spaltenköpfe */}
        <div
          className="grid shrink-0 gap-2 border-b border-slate-800/70 px-2 py-2"
          style={{ gridTemplateColumns: gridTemplate }}
        >
          <div className="flex items-center justify-center text-[10px] font-semibold text-slate-400 uppercase">
            {lang === 'de' ? 'Zeit' : 'Time'}
          </div>
          {columns.map((col) => {
            const changes = col.events.filter(
              (ev) =>
                ev.meta?.code === 'cancelled' ||
                ev.meta?.code === 'irregular' ||
                Boolean(ev.meta?.originalRoom || ev.meta?.originalTeacher)
            ).length;
            return (
              <div
                key={col.id}
                data-testid={`timetable-profile-col-${col.id}`}
                style={{ backgroundColor: `${col.color}2e`, borderColor: `${col.color}55` }}
                className="flex min-h-[44px] min-w-0 items-center justify-between gap-2 rounded-xl border px-2.5 py-1"
              >
                <div className="flex min-w-0 items-center gap-2">
                  {col.profile ? (
                    <ProfileAvatar profile={col.profile} size="sm" />
                  ) : (
                    <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-amber-500/25 text-amber-300">
                      <GraduationCap className="h-3.5 w-3.5" />
                    </span>
                  )}
                  <div className="min-w-0">
                    <div className="truncate text-xs font-bold text-slate-100">{col.label}</div>
                    {col.subtitle && (
                      <div className="truncate font-mono text-[10px] text-slate-400">{col.subtitle}</div>
                    )}
                  </div>
                </div>
                {changes > 0 && (
                  <span className="shrink-0 rounded-md bg-amber-500/20 px-1.5 py-0.5 font-mono text-[10px] font-bold text-amber-300 tabular-nums">
                    {changes}×
                  </span>
                )}
              </div>
            );
          })}
        </div>

        {/* Ganztägige Infos & fällige Hausaufgaben */}
        {hasBanner && (
          <div
            className="grid shrink-0 gap-2 border-b border-slate-800/60 px-2 py-1.5"
            style={{ gridTemplateColumns: gridTemplate }}
          >
            <div className="flex items-center justify-center text-[10px] font-medium text-slate-400">
              {lang === 'de' ? 'Info' : 'All'}
            </div>
            {columns.map((col) => {
              const allDay = col.events.filter((e) => e.allDay);
              return (
                <div key={col.id} className="space-y-1">
                  {allDay.map((ev) => (
                    <button
                      key={ev.id}
                      type="button"
                      onClick={() => onSelectEvent(ev)}
                      style={{ backgroundColor: `${ev.color || col.color}2e`, borderLeftColor: ev.color || col.color }}
                      className="block w-full truncate rounded-lg border-l-3 px-2 py-1 text-left text-[11px] font-semibold text-slate-100"
                    >
                      {ev.title}
                    </button>
                  ))}
                  {col.homeworks.map((hw) => (
                    <button
                      key={hw.id}
                      type="button"
                      onClick={onOpenExamsHw}
                      className={`block w-full truncate rounded-lg border-l-3 px-2 py-1 text-left text-[11px] ${
                        hw.completed
                          ? 'border-l-slate-600 bg-slate-800/30 text-slate-500 line-through'
                          : 'border-l-emerald-400 bg-emerald-500/15 text-emerald-200'
                      }`}
                    >
                      HA {hw.subject}: {hw.text}
                    </button>
                  ))}
                </div>
              );
            })}
          </div>
        )}

        {/* Scrollbares Tages-Zeitraster mit aktueller Zeitlinie */}
        <div ref={scrollRef} className="relative min-h-0 flex-1 overflow-y-auto px-2">
          <div
            className="relative grid gap-2"
            style={{
              height: `${hours.length * HOUR_HEIGHT}px`,
              gridTemplateColumns: gridTemplate,
            }}
          >
            {/* Aktuelle Zeitlinie über das gesamte Raster */}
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

            {/* Zeit-Spalte */}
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

            {/* Schüler-Spalten */}
            {columns.map((col) => {
              const positioned = layoutDayTimedEvents(col.events);
              return (
                <div key={col.id} className="relative border-l border-slate-800/50">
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
                    const heightPx = Math.max(42, ((clampedEnd - clampedStart) / 60) * HOUR_HEIGHT - 2);
                    const widthPct = 100 / totalCols;
                    const leftPct = subCol * widthPct;
                    const isCancelled = ev.meta?.code === 'cancelled';
                    const isExam = !isCancelled && ev.meta?.entryType === 'exam';
                    const roomChanged = !isCancelled && Boolean(ev.meta?.originalRoom);
                    const isSubst =
                      !isCancelled && !isExam && (ev.meta?.code === 'irregular' || Boolean(ev.meta?.originalTeacher));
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
                          backgroundColor: `${accent}26`,
                          borderLeftColor: accent,
                        }}
                        className="absolute z-10 flex flex-col overflow-hidden rounded-lg border border-transparent border-l-3 px-2 py-1 text-left transition hover:z-30 hover:brightness-95"
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span
                            className={`truncate text-[11px] font-semibold ${
                              isCancelled ? 'text-rose-300 line-through' : 'text-slate-100'
                            }`}
                          >
                            {ev.meta?.subject || ev.title}
                          </span>
                          {ev.meta?.room && (
                            <span
                              className={`inline-flex shrink-0 items-center gap-0.5 font-mono text-[9.5px] ${
                                roomChanged ? 'font-bold text-amber-300' : 'text-slate-300'
                              }`}
                            >
                              <MapPin className="h-2.5 w-2.5 opacity-70" />
                              {ev.meta.room}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center justify-between gap-1 truncate text-[10px] text-slate-400 tabular-nums">
                          <span>
                            {formatTimeShort(new Date(ev.start))}–{formatTimeShort(new Date(ev.end))}
                          </span>
                          {ev.meta?.teacher && (
                            <span className="truncate">
                              {ev.meta.teacher}
                              {ev.meta.originalTeacher ? ` (${ev.meta.originalTeacher})` : ''}
                            </span>
                          )}
                        </div>
                        {(ev.meta?.substText || ev.meta?.info) && heightPx >= 54 && (
                          <span className="truncate text-[9.5px] text-amber-300">
                            {ev.meta.substText || ev.meta.info}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
