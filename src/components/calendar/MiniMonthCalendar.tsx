import { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { CalendarEvent } from '@shared/types';
import {
  WEEKDAYS_COMPACT_DE,
  WEEKDAYS_COMPACT_EN,
  addMonths,
  getMonthGridDays,
  toLocalDateKey,
} from './calendarUtils';
import { useI18n } from '../../i18n';

interface MiniMonthCalendarProps {
  selectedDate: Date;
  events: CalendarEvent[];
  onSelectDate: (d: Date) => void;
}

export function MiniMonthCalendar({ selectedDate, events, onSelectDate }: MiniMonthCalendarProps) {
  const { lang } = useI18n();
  const weekdays = lang === 'de' ? WEEKDAYS_COMPACT_DE : WEEKDAYS_COMPACT_EN;
  const [viewMonth, setViewMonth] = useState(
    () => new Date(selectedDate.getFullYear(), selectedDate.getMonth(), 1, 12, 0, 0, 0)
  );

  // Follow parent navigation when selectedDate enters a different month
  useEffect(() => {
    if (
      selectedDate.getFullYear() !== viewMonth.getFullYear() ||
      selectedDate.getMonth() !== viewMonth.getMonth()
    ) {
      setViewMonth(new Date(selectedDate.getFullYear(), selectedDate.getMonth(), 1, 12, 0, 0, 0));
    }
  }, [selectedDate]);

  const gridDays = useMemo(() => getMonthGridDays(viewMonth), [viewMonth]);
  const todayKey = toLocalDateKey(new Date());
  const selectedKey = toLocalDateKey(selectedDate);

  // Map YYYY-MM-DD -> up to 3 distinct event colors
  const dotsByDay = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const ev of events) {
      const key = toLocalDateKey(ev.start);
      const list = map.get(key) ?? [];
      if (!list.includes(ev.color) && list.length < 3) {
        list.push(ev.color);
        map.set(key, list);
      }
    }
    return map;
  }, [events]);

  return (
    <div className="np-card rounded-2xl p-4">
      <div className="mb-3 flex items-center justify-between">
        <span className="text-xs font-semibold tracking-wide text-slate-100">
          {viewMonth.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}
        </span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setViewMonth((m) => addMonths(m, -1))}
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg p-1 text-slate-400 transition hover:bg-slate-800 hover:text-white"
            aria-label="Previous month"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setViewMonth((m) => addMonths(m, 1))}
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg p-1 text-slate-400 transition hover:bg-slate-800 hover:text-white"
            aria-label="Next month"
          >
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <div className="mb-1.5 grid grid-cols-7 text-center">
        {weekdays.map((wd) => (
          <div key={wd} className="text-[10px] font-medium text-slate-500">
            {wd}
          </div>
        ))}
      </div>

      <div className="grid grid-cols-7 gap-y-1">
        {gridDays.map((day) => {
          const key = toLocalDateKey(day);
          const inMonth = day.getMonth() === viewMonth.getMonth();
          const isToday = key === todayKey;
          const isSelected = key === selectedKey;
          const dots = dotsByDay.get(key) ?? [];

          return (
            <button
              key={key}
              type="button"
              onClick={() => onSelectDate(day)}
              className={`group relative flex h-8 flex-col items-center justify-center rounded-lg text-[11px] tabular-nums transition ${
                isSelected
                  ? 'bg-cyan-500 font-bold text-slate-950 shadow-[0_0_12px_rgba(34,211,238,0.4)]'
                  : isToday
                    ? 'border border-cyan-500/60 bg-cyan-500/10 font-semibold text-cyan-300'
                    : inMonth
                      ? 'text-slate-200 hover:bg-slate-800/80'
                      : 'text-slate-600 hover:bg-slate-800/40'
              }`}
            >
              <span>{day.getDate()}</span>
              {dots.length > 0 && (
                <span className="mt-0.5 flex gap-0.5">
                  {dots.map((color, idx) => (
                    <span
                      key={idx}
                      className="h-1 w-1 rounded-full"
                      style={{ backgroundColor: isSelected ? '#020617' : color }}
                    />
                  ))}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}
