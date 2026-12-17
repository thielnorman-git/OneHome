import { useMemo } from 'react';
import { ChevronRight, Plus } from 'lucide-react';
import type { CalendarEvent, FamilyProfile } from '@shared/types';
import { ProfileAvatar } from '../ProfileSwitcher';
import { addDays, formatTimeShort, toLocalDateKey } from './calendarUtils';
import { TaskMarker, taskEntryClass } from './TaskMarker';

interface CardBoardWeekGridProps {
  weekDays: Date[];
  events: CalendarEvent[];
  profiles: FamilyProfile[];
  lang: 'de' | 'en';
  canCreateEvent: boolean;
  onSelectEvent: (ev: CalendarEvent) => void;
  onAddEventForDate?: (date: Date) => void;
  onNextWeek: () => void;
}

function findProfileForEvent(ev: CalendarEvent, profiles: FamilyProfile[]): FamilyProfile | null {
  if (ev.meta?.task) {
    const ids = ev.meta.task.assigneeIds;
    return ids.length === 1 ? (profiles.find((p) => p.id === ids[0]) ?? null) : null;
  }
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
  return null;
}

/**
 * Kompaktes 2×4-Wochenkartenraster für das Card Board (Mo–Do oben, Fr–So + „Nächste Woche“ unten).
 * Optimiert für 1366×768 und 1920×1080 ohne äußeres Scrollen und ohne 24h-Zeitraster.
 */
export function CardBoardWeekGrid({
  weekDays,
  events,
  profiles,
  lang,
  canCreateEvent,
  onSelectEvent,
  onAddEventForDate,
  onNextWeek,
}: CardBoardWeekGridProps) {
  const locale = lang === 'de' ? 'de-DE' : 'en-GB';
  const todayKey = toLocalDateKey(new Date());

  const eventsByDay = useMemo(() => {
    const map = new Map<string, CalendarEvent[]>();
    for (const ev of events) {
      const key = toLocalDateKey(ev.start);
      const list = map.get(key) ?? [];
      list.push(ev);
      map.set(key, list);
    }
    for (const list of map.values()) {
      list.sort((a, b) => {
        if (a.allDay !== b.allDay) return a.allDay ? -1 : 1;
        return new Date(a.start).getTime() - new Date(b.start).getTime();
      });
    }
    return map;
  }, [events]);

  const nextWeekStart = addDays(weekDays[0], 7);
  const nextWeekEnd = addDays(weekDays[0], 13);
  const nextWeekDays = useMemo(
    () => Array.from({ length: 7 }, (_, i) => toLocalDateKey(addDays(nextWeekStart, i))),
    [nextWeekStart]
  );
  const nextWeekEvents = useMemo(() => {
    const keySet = new Set(nextWeekDays);
    return events
      .filter((ev) => keySet.has(toLocalDateKey(ev.start)))
      .sort((a, b) => new Date(a.start).getTime() - new Date(b.start).getTime());
  }, [events, nextWeekDays]);

  const fmtShortDate = (d: Date) =>
    `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')}.`;

  return (
    <div
      data-testid="calendar-week-cards"
      className="grid flex-[1_0_auto] grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4 lg:auto-rows-fr"
    >
      {weekDays.map((day) => {
        const key = toLocalDateKey(day);
        const isToday = key === todayKey;
        const dayEvents = eventsByDay.get(key) ?? [];
        const weekdayShort = day.toLocaleDateString(locale, { weekday: 'short' }).replace(/\.$/, '');
        const dayLabel = `${weekdayShort}, ${day.getDate()}.`;
        const eventCount = dayEvents.filter((ev) => !ev.meta?.task).length;
        const countLabel =
          lang === 'de'
            ? `${eventCount} ${eventCount === 1 ? 'Termin' : 'Termine'}`
            : `${eventCount} ${eventCount === 1 ? 'event' : 'events'}`;

        return (
          <section
            key={key}
            data-testid={`calendar-day-card-${key}`}
            data-today={isToday ? 'true' : 'false'}
            className="np-card flex min-h-[180px] min-w-0 flex-col rounded-2xl p-2"
          >
            {/* Tages-Kopfzeile (Heute im warmen Akzent hervorgehoben) */}
            <div
              className="flex min-h-[44px] shrink-0 items-center justify-between gap-2 rounded-xl px-3 py-1.5"
              style={
                isToday
                  ? { backgroundColor: 'var(--accent-today, #c75320)', color: 'var(--accent-today-fg, #ffffff)' }
                  : { backgroundColor: 'var(--surface-pill, rgba(148,163,184,0.14))' }
              }
            >
              <span className="truncate text-sm font-bold tracking-tight">{dayLabel}</span>
              {canCreateEvent && onAddEventForDate && (
                <button
                  type="button"
                  onClick={() => onAddEventForDate(day)}
                  aria-label={
                    lang === 'de' ? `Neuen Termin am ${dayLabel} erstellen` : `Add event on ${dayLabel}`
                  }
                  className={`inline-flex h-[44px] w-[44px] -mr-2 items-center justify-center rounded-xl transition ${
                    isToday ? 'text-white hover:bg-white/15' : 'text-slate-400 hover:bg-slate-800/30 hover:text-slate-100'
                  }`}
                >
                  <Plus className="h-4 w-4" />
                </button>
              )}
            </div>

            {/* Zähler-Zeile nur bei tatsächlich vorhandenen Terminen */}
            {eventCount > 0 && (
              <div className="shrink-0 px-1.5 pt-1.5 pb-1 text-[11px] font-medium text-slate-400 tabular-nums">
                {countLabel}
              </div>
            )}

            {/* Kompakte Termin-Karten */}
            <div className="flex-1 space-y-1.5 px-0.5 pb-0.5">
              {dayEvents.map((ev) => {
                const prof = findProfileForEvent(ev, profiles);
                const isCancelled = ev.meta?.code === 'cancelled';
                const accent = isCancelled ? '#e11d48' : ev.color || prof?.color || '#0ea5e9';
                const timeText = ev.meta?.task
                  ? lang === 'de'
                    ? 'Aufgabe'
                    : 'Task'
                  : ev.allDay
                  ? lang === 'de'
                    ? 'Ganztägig'
                    : 'All day'
                  : `${formatTimeShort(new Date(ev.start))} – ${formatTimeShort(new Date(ev.end))}`;

                return (
                  <button
                    key={ev.id}
                    type="button"
                    onClick={() => onSelectEvent(ev)}
                    style={{
                      backgroundColor: `${accent}24`,
                      borderLeftColor: accent,
                    }}
                    className={`flex min-h-[44px] w-full items-center justify-between gap-2 rounded-xl border-l-4 px-2.5 py-1.5 text-left transition hover:brightness-95 ${
                      ev.meta?.task ? taskEntryClass(ev) : 'border border-transparent'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div
                        className={`truncate text-xs font-semibold text-slate-100 ${
                          isCancelled ? 'line-through opacity-75' : ''
                        }`}
                      >
                        <TaskMarker event={ev} />
                        {ev.title}
                      </div>
                      <div className="truncate text-[10.5px] font-medium text-slate-400 tabular-nums">
                        {timeText}
                      </div>
                    </div>
                    {prof && (
                      <span className="shrink-0">
                        <ProfileAvatar profile={prof} size="sm" />
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </section>
        );
      })}

      {/* 8. Karte: Nächste Woche */}
      <button
        type="button"
        onClick={onNextWeek}
        data-testid="calendar-next-week-card"
        className="np-card flex min-h-[180px] min-w-0 flex-col rounded-2xl p-2 text-left transition hover:border-cyan-500/40"
      >
        <div
          className="flex min-h-[44px] shrink-0 items-center justify-between gap-2 rounded-xl px-3 py-1.5"
          style={{ backgroundColor: 'var(--surface-pill, rgba(148,163,184,0.14))' }}
        >
          <span className="truncate text-sm font-bold tracking-tight text-slate-100">
            {lang === 'de' ? 'Nächste Woche' : 'Next Week'}
          </span>
          <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" />
        </div>
        <div className="shrink-0 px-1.5 pt-1.5 pb-1 text-xs font-medium text-slate-400 tabular-nums">
          {fmtShortDate(nextWeekStart)} – {fmtShortDate(nextWeekEnd)}
        </div>
        <div className="flex-1 space-y-1.5 px-1 pt-0.5">
          {nextWeekEvents.length === 0 ? (
            <p className="text-[11px] text-slate-400">
              {lang === 'de' ? 'Noch keine Termine eingetragen.' : 'No events scheduled yet.'}
            </p>
          ) : (
            nextWeekEvents.slice(0, 3).map((ev) => (
              <div
                key={ev.id}
                className="flex items-center gap-2 rounded-lg px-2 py-1 text-[11px]"
                style={{ backgroundColor: `${ev.color || '#0ea5e9'}1e` }}
              >
                <span
                  className="h-2 w-2 shrink-0 rounded-full"
                  style={{ backgroundColor: ev.color || '#0ea5e9' }}
                />
                <span className="min-w-0 flex-1 truncate font-medium text-slate-200">{ev.title}</span>
              </div>
            ))
          )}
          {nextWeekEvents.length > 3 && (
            <div className="px-1 text-[10.5px] font-semibold text-slate-400 tabular-nums">
              +{nextWeekEvents.length - 3} {lang === 'de' ? 'weitere' : 'more'}
            </div>
          )}
        </div>
      </button>
    </div>
  );
}
