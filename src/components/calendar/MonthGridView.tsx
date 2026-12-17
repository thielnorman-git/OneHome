import { useMemo } from 'react';
import type { CalendarEvent } from '@shared/types';
import {
  WEEKDAYS_SHORT_DE,
  WEEKDAYS_SHORT_EN,
  formatTimeShort,
  getMonthGridDays,
  toLocalDateKey,
} from './calendarUtils';
import { useI18n } from '../../i18n';
import { TaskMarker, taskEntryClass } from './TaskMarker';

interface MonthGridViewProps {
  anchorDate: Date;
  selectedDate: Date;
  events: CalendarEvent[];
  onSelectEvent: (ev: CalendarEvent) => void;
  onSelectDay: (d: Date) => void;
}

export function MonthGridView({
  anchorDate,
  selectedDate,
  events,
  onSelectEvent,
  onSelectDay,
}: MonthGridViewProps) {
  const { lang } = useI18n();
  const weekdays = lang === 'de' ? WEEKDAYS_SHORT_DE : WEEKDAYS_SHORT_EN;
  const gridDays = useMemo(() => getMonthGridDays(anchorDate), [anchorDate]);
  const todayKey = toLocalDateKey(new Date());
  const selectedKey = toLocalDateKey(selectedDate);

  const eventsByDay = useMemo(() => {
    const map = new Map<string, CalendarEvent[]>();
    for (const ev of events) {
      const key = toLocalDateKey(ev.start);
      const list = map.get(key) ?? [];
      list.push(ev);
      map.set(key, list);
    }
    for (const list of map.values()) {
      list.sort((a, b) => new Date(a.start).getTime() - new Date(b.start).getTime());
    }
    return map;
  }, [events]);

  return (
    <div className="np-card overflow-hidden rounded-2xl">
      {/* Weekday Header */}
      <div className="grid grid-cols-7 border-b border-slate-800/90 bg-slate-950/80">
        {weekdays.map((day, idx) => (
          <div
            key={day}
            className={`py-2.5 text-center text-[11px] font-semibold tracking-wider uppercase ${
              idx >= 5 ? 'text-slate-500' : 'text-slate-400'
            }`}
          >
            {day}
          </div>
        ))}
      </div>

      {/* Month Cells */}
      <div className="grid grid-cols-7 divide-x divide-y divide-slate-800/70">
        {gridDays.map((day) => {
          const key = toLocalDateKey(day);
          const inMonth = day.getMonth() === anchorDate.getMonth();
          const isToday = key === todayKey;
          const isSelected = key === selectedKey;
          const isWeekend = day.getDay() === 0 || day.getDay() === 6;
          const dayEvents = eventsByDay.get(key) ?? [];
          const visibleEvents = dayEvents.slice(0, 3);
          const overflowCount = dayEvents.length - visibleEvents.length;

          return (
            <div
              key={key}
              onClick={() => onSelectDay(day)}
              className={`min-h-[126px] cursor-pointer p-2 transition hover:bg-slate-900/60 ${
                isToday
                  ? 'bg-cyan-500/[0.05]'
                  : !inMonth
                    ? 'bg-slate-950/60 opacity-50'
                    : isWeekend
                      ? 'bg-slate-950/30'
                      : ''
              } ${isSelected ? 'ring-1 ring-inset ring-cyan-500/40' : ''}`}
            >
              <div className="mb-1.5 flex items-center justify-between">
                <span
                  className={`flex h-6 w-6 items-center justify-center rounded-full text-xs font-semibold tabular-nums ${
                    isToday
                      ? 'bg-cyan-500 font-bold text-slate-950 shadow-[0_0_12px_rgba(34,211,238,0.45)]'
                      : inMonth
                        ? 'text-slate-200'
                        : 'text-slate-500'
                  }`}
                >
                  {day.getDate()}
                </span>
                {dayEvents.length > 0 && (
                  <span className="text-[10px] font-medium text-slate-500 tabular-nums">
                    {dayEvents.length}
                  </span>
                )}
              </div>

              <div className="space-y-1">
                {visibleEvents.map((ev) => {
                  const isCancelled = ev.meta?.code === 'cancelled';
                  return (
                    <button
                      key={ev.id}
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onSelectEvent(ev);
                      }}
                      className={`flex w-full items-center gap-1.5 rounded-md border border-l-[3px] px-1.5 py-0.5 text-left text-[11px] transition hover:brightness-125 ${taskEntryClass(ev)}`}
                      style={{
                        backgroundColor: isCancelled ? 'rgba(244,63,94,0.12)' : `${ev.color}1c`,
                        borderColor: isCancelled ? 'rgba(244,63,94,0.4)' : `${ev.color}40`,
                        borderLeftColor: isCancelled ? '#f43f5e' : ev.color,
                      }}
                    >
                      {!ev.allDay && (
                        <span className="shrink-0 font-mono text-[10px] text-slate-400 tabular-nums">
                          {formatTimeShort(new Date(ev.start))}
                        </span>
                      )}
                      <span
                        className={`truncate font-medium ${
                          isCancelled ? 'text-rose-300 line-through' : 'text-slate-100'
                        }`}
                      >
                        <TaskMarker event={ev} />
                        {ev.title}
                      </span>
                    </button>
                  );
                })}
                {overflowCount > 0 && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onSelectDay(day);
                    }}
                    className="w-full rounded-md px-1.5 py-0.5 text-left text-[10px] font-semibold text-cyan-400 hover:bg-cyan-500/10"
                  >
                    +{overflowCount} more
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
