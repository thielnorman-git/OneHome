import { useEffect, useMemo, useRef, useState } from 'react';
import { GraduationCap, MapPin } from 'lucide-react';
import type { CalendarEvent } from '@shared/types';
import {
  formatTimeShort,
  layoutDayTimedEvents,
  minutesSinceMidnight,
  toLocalDateKey,
} from './calendarUtils';

interface TimeGridViewProps {
  days: Date[];
  events: CalendarEvent[];
  onSelectEvent: (ev: CalendarEvent) => void;
  onSelectDay?: (d: Date) => void;
}

const HOUR_HEIGHT = 58; // px per hour
const HOURS = Array.from({ length: 24 }, (_, i) => i);

export function TimeGridView({ days, events, onSelectEvent, onSelectDay }: TimeGridViewProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [now, setNow] = useState(() => new Date());

  // Live current-time needle updates every 30s
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(t);
  }, []);

  // Scroll to 07:15 (or 2h before current time if mid-day) on initial mount
  useEffect(() => {
    if (!scrollRef.current) return;
    const currentHour = new Date().getHours();
    const targetHour = currentHour >= 9 && currentHour <= 21 ? Math.max(7, currentHour - 2) : 7;
    scrollRef.current.scrollTop = targetHour * HOUR_HEIGHT - 12;
  }, [days.length]);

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

  return (
    <div className="np-card flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl">
      {/* Sticky Day Column Headers */}
      <div
        className="grid border-b border-slate-800/90 bg-slate-950/80"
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
                    className="block w-full truncate rounded-md px-2 py-1 text-left text-[11px] font-semibold text-white transition hover:brightness-110"
                    style={{
                      backgroundColor: `${ev.color}28`,
                      borderLeft: `3px solid ${ev.color}`,
                    }}
                  >
                    {ev.title}
                  </button>
                ))}
              </div>
            );
          })}
        </div>
      )}

      {/* Scrollable 24h Time Grid */}
      <div ref={scrollRef} className="relative min-h-[380px] max-h-[620px] flex-1 overflow-y-auto scroll-smooth">
        <div
          className="relative grid"
          style={{
            height: `${24 * HOUR_HEIGHT}px`,
            gridTemplateColumns: `56px repeat(${days.length}, minmax(0, 1fr))`,
          }}
        >
          {/* Left Hour Gutter */}
          <div className="relative select-none">
            {HOURS.map((h) => (
              <div
                key={h}
                className="relative pr-2 text-right font-mono text-[10px] text-slate-500 tabular-nums"
                style={{ height: `${HOUR_HEIGHT}px` }}
              >
                {h > 0 && (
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
                {HOURS.map((h) => (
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
                {isToday && (
                  <div
                    className="pointer-events-none absolute right-0 left-0 z-20 flex items-center"
                    style={{ top: `${(nowMinutes / 60) * HOUR_HEIGHT}px` }}
                  >
                    <span className="-ml-1.5 h-2.5 w-2.5 rounded-full bg-cyan-400 shadow-[0_0_8px_#22d3ee]" />
                    <div className="h-[2px] flex-1 bg-cyan-400 shadow-[0_0_6px_rgba(34,211,238,0.8)]" />
                  </div>
                )}

                {/* Positioned Event Blocks */}
                {positioned.map(({ event: ev, startMin, endMin, col, totalCols }) => {
                  const topPx = (startMin / 60) * HOUR_HEIGHT + 1;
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
                        <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10px] text-slate-300/90 tabular-nums">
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
  );
}
