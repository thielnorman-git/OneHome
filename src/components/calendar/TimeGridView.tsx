import { useEffect, useMemo, useState } from 'react';
import { GraduationCap, MapPin } from 'lucide-react';
import type { CalendarEvent } from '@shared/types';
import {
  formatTimeShort,
  layoutDayTimedEvents,
  minutesSinceMidnight,
  toLocalDateKey,
} from './calendarUtils';
import { useFitsWidth } from '../../hooks/useFitsWidth';
import { TaskMarker, taskEntryClass } from './TaskMarker';

interface TimeGridViewProps {
  days: Date[];
  events: CalendarEvent[];
  onSelectEvent: (ev: CalendarEvent) => void;
  onSelectDay?: (d: Date) => void;
}

const HOUR_HEIGHT = 58; // px per hour
/** Shown without events; earlier or later entries widen the range. */
const DEFAULT_FIRST_HOUR = 7;
const DEFAULT_END_HOUR = 20;

export function TimeGridView({ days, events, onSelectEvent, onSelectDay }: TimeGridViewProps) {
  const [now, setNow] = useState(() => new Date());

  // Live current-time needle updates every 30s
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(t);
  }, []);

  const todayKey = toLocalDateKey(now);
  const nowMinutes = minutesSinceMidnight(now);

  // Bucket events by local date key
  const eventsByDay = useMemo(() => {
    const map = new Map<string, CalendarEvent[]>();
    for (const ev of events) {
      const key = toLocalDateKey(ev.start);
      const list = map.get(key) ?? [];
      list.push(ev);
      map.set(key, list);
    }
    return map;
  }, [events]);

  const hasAnyAllDay = useMemo(
    () =>
      days.some((d) => (eventsByDay.get(toLocalDateKey(d)) ?? []).some((ev) => ev.allDay)),
    [days, eventsByDay]
  );

  const isSingleDay = days.length === 1;
  const minGridWidth = isSingleDay ? 0 : 56 + days.length * 104;
  const [widthRef, fitsWidth] = useFitsWidth(minGridWidth);

  // The page scrolls, not the grid: only render the hours that are needed
  const { startHour, hours } = useMemo(() => {
    let first = DEFAULT_FIRST_HOUR;
    let end = DEFAULT_END_HOUR;
    for (const day of days) {
      const timed = (eventsByDay.get(toLocalDateKey(day)) ?? []).filter((e) => !e.allDay);
      for (const { startMin, endMin } of layoutDayTimedEvents(timed)) {
        first = Math.min(first, Math.floor(startMin / 60));
        end = Math.max(end, Math.min(24, Math.ceil(endMin / 60)));
      }
    }
    return { startHour: first, hours: Array.from({ length: end - first }, (_, i) => first + i) };
  }, [days, eventsByDay]);
  const startMinutes = startHour * 60;
  const endMinutes = startMinutes + hours.length * 60;

  return (
    <div className="np-card flex flex-[1_0_auto] flex-col overflow-clip rounded-2xl">
      {/* Narrow screens: day columns keep a readable width and pan sideways */}
      <div ref={widthRef} className={fitsWidth ? '' : 'overflow-x-auto'}>
      <div style={{ minWidth: minGridWidth || undefined }}>
      {/* Day Column Headers */}
      <div
        className="oh-sticky-head grid border-b border-slate-800/90 bg-slate-950"
        style={{ gridTemplateColumns: `56px repeat(${days.length}, minmax(0, 1fr))` }}
      >
        <div className="flex items-end justify-center pb-2 text-[10px] font-medium text-slate-500 uppercase">
          Time
        </div>
        {days.map((day) => {
          const key = toLocalDateKey(day);
          const isToday = key === todayKey;
          const isWeekend = day.getDay() === 0 || day.getDay() === 6;
          const count = (eventsByDay.get(key) ?? []).length;

          return (
            <button
              key={key}
              type="button"
              onClick={() => onSelectDay?.(day)}
              className={`flex flex-col items-center justify-center border-l border-slate-800/70 py-2.5 transition hover:bg-slate-900/60 ${
                isToday ? 'bg-cyan-500/[0.06]' : isWeekend ? 'bg-slate-950/40' : ''
              }`}
            >
              <span
                className={`text-[10px] font-semibold tracking-wider uppercase ${
                  isToday ? 'text-cyan-400' : 'text-slate-400'
                }`}
              >
                {day.toLocaleDateString(undefined, { weekday: isSingleDay ? 'long' : 'short' })}
              </span>
              <div className="mt-1 flex items-center gap-1.5">
                <span
                  className={`flex h-7 w-7 items-center justify-center rounded-full text-sm font-bold tabular-nums ${
                    isToday
                      ? 'bg-cyan-500 text-slate-950 shadow-[0_0_14px_rgba(34,211,238,0.45)]'
                      : 'text-slate-100'
                  }`}
                >
                  {day.getDate()}
                </span>
                {count > 0 && !isSingleDay && (
                  <span className="hidden rounded-md bg-slate-800 px-1.5 py-0.5 text-[10px] font-medium text-slate-400 tabular-nums sm:inline">
                    {count}
                  </span>
                )}
              </div>
            </button>
          );
        })}
      </div>

      {/* All-Day Banner Row */}
      {hasAnyAllDay && (
        <div
          className="grid border-b border-slate-800/80 bg-slate-950/50"
          style={{ gridTemplateColumns: `56px repeat(${days.length}, minmax(0, 1fr))` }}
        >
          <div className="flex items-center justify-center p-1.5 text-[10px] font-medium text-slate-500">
            All day
          </div>
          {days.map((day) => {
            const key = toLocalDateKey(day);
            const allDayEvents = (eventsByDay.get(key) ?? []).filter((e) => e.allDay);
            return (
              <div key={key} className="space-y-1 border-l border-slate-800/70 p-1.5">
                {allDayEvents.map((ev) => (
                  <button
                    key={ev.id}
                    type="button"
                    onClick={() => onSelectEvent(ev)}
                    className={`block w-full truncate rounded-md px-2 py-1 text-left text-[11px] font-semibold text-white transition hover:brightness-110 ${taskEntryClass(ev)}`}
                    style={{
                      backgroundColor: `${ev.color}28`,
                      borderLeft: `3px solid ${ev.color}`,
                    }}
                  >
                    <TaskMarker event={ev} />
                    {ev.title}
                  </button>
                ))}
              </div>
            );
          })}
        </div>
      )}

      {/* Time Grid (scrolls with the page) */}
      <div className="relative">
        <div
          className="relative grid"
          style={{
            height: `${hours.length * HOUR_HEIGHT}px`,
            gridTemplateColumns: `56px repeat(${days.length}, minmax(0, 1fr))`,
          }}
        >
          {/* Left Hour Gutter */}
          <div className="relative select-none">
            {hours.map((h) => (
              <div
                key={h}
                className="relative pr-2 text-right font-mono text-[10px] text-slate-500 tabular-nums"
                style={{ height: `${HOUR_HEIGHT}px` }}
              >
                {h > startHour && (
                  <span className="relative -top-2">
                    {String(h).padStart(2, '0')}:00
                  </span>
                )}
              </div>
            ))}
          </div>

          {/* Day Columns */}
          {days.map((day) => {
            const key = toLocalDateKey(day);
            const isToday = key === todayKey;
            const isWeekend = day.getDay() === 0 || day.getDay() === 6;
            const dayEvents = eventsByDay.get(key) ?? [];
            const positioned = layoutDayTimedEvents(dayEvents);

            return (
              <div
                key={key}
                className={`relative border-l border-slate-800/70 ${
                  isToday ? 'bg-cyan-500/[0.025]' : isWeekend ? 'bg-slate-950/30' : ''
                }`}
              >
                {/* Hour + Half-Hour Horizontal Hairlines */}
                {hours.map((h) => (
                  <div
                    key={h}
                    className="pointer-events-none border-b border-slate-800/60"
                    style={{ height: `${HOUR_HEIGHT}px` }}
                  >
                    <div
                      className="border-b border-dashed border-slate-800/30"
                      style={{ height: `${HOUR_HEIGHT / 2}px` }}
                    />
                  </div>
                ))}

                {/* Live Current-Time Needle */}
                {isToday && nowMinutes >= startMinutes && nowMinutes <= endMinutes && (
                  <div
                    className="pointer-events-none absolute right-0 left-0 z-20 flex items-center"
                    // The 10px marker stays inside the grid, else the grid scrolls shortly before its last hour
                    style={{
                      top: `${Math.min(((nowMinutes - startMinutes) / 60) * HOUR_HEIGHT, hours.length * HOUR_HEIGHT - 10)}px`,
                    }}
                  >
                    <span className="-ml-1.5 h-2.5 w-2.5 rounded-full bg-cyan-400 shadow-[0_0_8px_#22d3ee]" />
                    <div className="h-[2px] flex-1 bg-cyan-400 shadow-[0_0_6px_rgba(34,211,238,0.8)]" />
                  </div>
                )}

                {/* Positioned Event Blocks */}
                {positioned.map(({ event: ev, startMin, endMin, col, totalCols }) => {
                  const topPx = ((startMin - startMinutes) / 60) * HOUR_HEIGHT + 1;
                  const heightPx = Math.max(24, ((endMin - startMin) / 60) * HOUR_HEIGHT - 2);
                  const widthPct = 100 / totalCols;
                  const leftPct = col * widthPct;

                  const isCancelled = ev.meta?.code === 'cancelled';
                  const isIrregular = ev.meta?.code === 'irregular';
                  const startDate = new Date(ev.start);
                  const endDate = new Date(ev.end);
                  const isPast = endDate.getTime() < now.getTime();
                  const accent = isCancelled ? '#f43f5e' : ev.color;
                  const showDetails = heightPx >= 48;
                  const showExtraMeta = heightPx >= 72 || isSingleDay;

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
                        backgroundColor: isCancelled ? 'rgba(244, 63, 94, 0.12)' : `${accent}20`,
                        borderColor: isCancelled ? 'rgba(244, 63, 94, 0.45)' : `${accent}55`,
                        borderLeftColor: accent,
                      }}
                      className={`group absolute z-10 flex flex-col overflow-hidden rounded-lg border border-l-[3px] px-2 py-1 text-left transition hover:z-30 hover:brightness-125 ${
                        isPast && !isCancelled ? 'opacity-65 hover:opacity-100' : ''
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span
                          className={`truncate text-[11px] leading-tight font-semibold ${
                            isCancelled ? 'text-rose-200 line-through' : 'text-white'
                          }`}
                        >
                          {ev.title}
                        </span>
                        {ev.sourceType === 'webuntis' && (
                          <GraduationCap className="h-3 w-3 shrink-0 text-amber-300/90" />
                        )}
                      </div>

                      {showDetails && (
                        <div className="mt-0.5 flex items-center gap-1.5 overflow-hidden whitespace-nowrap text-[10px] text-slate-300/90 tabular-nums">
                          <span>
                            {formatTimeShort(startDate)}–{formatTimeShort(endDate)}
                          </span>
                          {ev.location && (
                            <span className="inline-flex items-center gap-0.5 truncate text-slate-300">
                              · <MapPin className="h-2.5 w-2.5 shrink-0" />
                              <span className="truncate">{ev.location}</span>
                            </span>
                          )}
                        </div>
                      )}

                      {showExtraMeta && (isCancelled || isIrregular || ev.meta?.teacher) && (
                        <div className="mt-auto flex flex-wrap items-center gap-1 pt-0.5">
                          {isCancelled && (
                            <span className="rounded bg-rose-500/30 px-1 py-0.2 text-[9px] font-bold text-rose-200 uppercase">
                              Cancelled
                            </span>
                          )}
                          {isIrregular && (
                            <span className="rounded bg-purple-500/30 px-1 py-0.2 text-[9px] font-bold text-purple-200 uppercase">
                              Changed
                            </span>
                          )}
                          {ev.meta?.teacher && isSingleDay && (
                            <span className="truncate text-[10px] text-slate-400">
                              Teacher: {ev.meta.teacher}
                            </span>
                          )}
                        </div>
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
    </div>
  );
}
