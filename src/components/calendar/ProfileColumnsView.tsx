import { useFitsWidth } from '../../hooks/useFitsWidth';
import { useEffect, useMemo, useState } from 'react';
import { Plus, Users } from 'lucide-react';
import type { CalendarEvent, FamilyProfile } from '@shared/types';
import { ProfileAvatar } from '../ProfileSwitcher';
import { TaskMarker, taskEntryClass } from './TaskMarker';
import {
  formatTimeShort,
  layoutDayTimedEvents,
  minutesSinceMidnight,
  toLocalDateKey,
} from './calendarUtils';

interface ProfileColumnsViewProps {
  day: Date;
  events: CalendarEvent[];
  profiles: FamilyProfile[];
  lang: 'de' | 'en';
  canCreateEvent: boolean;
  onSelectEvent: (ev: CalendarEvent) => void;
  onAddEventForDate?: (date: Date) => void;
}

const HOUR_HEIGHT = 48;
const HOURS = Array.from({ length: 18 }, (_, i) => i + 6); // 06:00–23:00 kompakt

/**
 * „Profile“-Spaltenansicht: Tages-Zeitraster mit einer eigenen farbigen Spalte je Familienmitglied
 * (+ „Familie“-Spalte für gemeinsame/nicht zugewiesene Kalender).
 */
export function ProfileColumnsView({
  day,
  events,
  profiles,
  lang,
  canCreateEvent,
  onSelectEvent,
  onAddEventForDate,
}: ProfileColumnsViewProps) {
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const t = window.setInterval(() => setNow(new Date()), 30_000);
    return () => window.clearInterval(t);
  }, []);

  const dayKey = toLocalDateKey(day);
  const isToday = dayKey === toLocalDateKey(now);
  const nowMinutes = minutesSinceMidnight(now);

  const dayEvents = useMemo(
    () => events.filter((ev) => toLocalDateKey(ev.start) === dayKey),
    [events, dayKey]
  );

  // Spalten: Familie (allgemein) + alle Familienprofile
  const columns = useMemo(() => {
    const cols: Array<{
      id: string;
      label: string;
      color: string;
      profile: FamilyProfile | null;
      events: CalendarEvent[];
    }> = [];

    const assignedMap = new Map<string, CalendarEvent[]>();
    const familyEvents: CalendarEvent[] = [];

    for (const ev of dayEvents) {
      const matching = profiles.filter((p) => {
        if (ev.meta?.task) return ev.meta.task.assigneeIds.includes(p.id);
        if (ev.sourceId && (p.assignedCalendarIds ?? []).includes(ev.sourceId)) return true;
        if (ev.sourceName) {
          const lower = ev.sourceName.toLowerCase();
          if (lower.includes(p.name.toLowerCase()) || lower.includes((p.displayName || '').toLowerCase())) {
            return true;
          }
        }
        return false;
      });
      if (matching.length === 0) {
        familyEvents.push(ev);
      } else {
        for (const prof of matching) {
          const arr = assignedMap.get(prof.id) ?? [];
          arr.push(ev);
          assignedMap.set(prof.id, arr);
        }
      }
    }

    cols.push({
      id: '__family__',
      label: lang === 'de' ? 'Familie' : 'Family',
      color: '#d99b26',
      profile: null,
      events: familyEvents,
    });

    for (const prof of profiles) {
      cols.push({
        id: prof.id,
        label: prof.displayName || prof.name,
        color: prof.color || '#0ea5e9',
        profile: prof,
        events: assignedMap.get(prof.id) ?? [],
      });
    }
    return cols;
  }, [dayEvents, profiles, lang]);

  const hasAllDay = columns.some((c) => c.events.some((e) => e.allDay));
  const gridTemplate = `52px repeat(${columns.length}, minmax(140px, 1fr))`;
  // Columns, 8px gaps and padding
  const minGridWidth = 68 + columns.length * 148;
  const [widthRef, fitsWidth] = useFitsWidth(minGridWidth);

  return (
    <div
      data-testid="calendar-profile-columns"
      className="np-card flex flex-[1_0_auto] flex-col overflow-clip rounded-2xl"
    >
      <div ref={widthRef} className={`flex flex-col ${fitsWidth ? '' : 'overflow-x-auto'}`}>
        <div style={{ minWidth: minGridWidth }}>
        {/* Farbige Profil-Spaltenköpfe */}
        <div
          className="oh-sticky-head grid shrink-0 gap-2 border-b border-slate-800/70 bg-slate-950 px-2 py-2"
          style={{ gridTemplateColumns: gridTemplate }}
        >
          <div className="flex items-center justify-center text-[10px] font-semibold text-slate-400 uppercase">
            {lang === 'de' ? 'Zeit' : 'Time'}
          </div>
          {columns.map((col) => (
            <div
              key={col.id}
              data-testid={`calendar-profile-col-${col.id}`}
              style={{ backgroundColor: `${col.color}2e`, borderColor: `${col.color}55` }}
              className="flex min-h-[44px] min-w-0 items-center justify-between gap-2 rounded-xl border px-2.5 py-1"
            >
              <div className="flex min-w-0 items-center gap-2">
                {col.profile ? (
                  <ProfileAvatar profile={col.profile} size="sm" />
                ) : (
                  <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-amber-500/25 text-amber-300">
                    <Users className="h-3.5 w-3.5" />
                  </span>
                )}
                <span className="truncate text-xs font-bold text-slate-100">{col.label}</span>
              </div>
              {canCreateEvent && onAddEventForDate && (
                <button
                  type="button"
                  onClick={() => onAddEventForDate(day)}
                  aria-label={lang === 'de' ? `Termin für ${col.label} anlegen` : `Add event for ${col.label}`}
                  className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-slate-300 hover:bg-black/10"
                >
                  <Plus className="h-4 w-4" />
                </button>
              )}
            </div>
          ))}
        </div>

        {/* Ganztägige Termine */}
        {hasAllDay && (
          <div
            className="grid shrink-0 gap-2 border-b border-slate-800/60 px-2 py-1.5"
            style={{ gridTemplateColumns: gridTemplate }}
          >
            <div className="flex items-center justify-center text-[10px] font-medium text-slate-400">
              {lang === 'de' ? 'Tag' : 'All'}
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
                      className={`block w-full truncate rounded-lg border-l-3 px-2 py-1 text-left text-[11px] font-semibold text-slate-100 ${taskEntryClass(ev)}`}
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

        {/* Scrollbares Tages-Zeitraster (06:00–23:00) */}
        <div className="relative px-2 pt-2">
          <div
            className="relative grid gap-2"
            style={{
              height: `${HOURS.length * HOUR_HEIGHT}px`,
              gridTemplateColumns: gridTemplate,
            }}
          >
            {/* Zeit-Spalte */}
            <div className="relative select-none">
              {HOURS.map((h) => (
                <div
                  key={h}
                  className="pr-1.5 text-right font-mono text-[10px] text-slate-400 tabular-nums"
                  style={{ height: `${HOUR_HEIGHT}px` }}
                >
                  <span className="relative -top-1.5">{String(h).padStart(2, '0')}:00</span>
                </div>
              ))}
            </div>

            {/* Personenspalten */}
            {columns.map((col) => {
              const positioned = layoutDayTimedEvents(col.events);
              return (
                <div key={col.id} className="relative border-l border-slate-800/50">
                  {HOURS.map((h) => (
                    <div
                      key={h}
                      className="pointer-events-none border-b border-slate-800/40"
                      style={{ height: `${HOUR_HEIGHT}px` }}
                    />
                  ))}

                  {isToday && nowMinutes >= 360 && nowMinutes <= 1440 && (
                    <div
                      className="pointer-events-none absolute right-0 left-0 z-20 flex items-center"
                      style={{ top: `${((nowMinutes - 360) / 60) * HOUR_HEIGHT}px` }}
                    >
                      <span
                        className="-ml-1 h-2 w-2 rounded-full"
                        style={{ backgroundColor: 'var(--accent-today, #c75320)' }}
                      />
                      <div
                        className="h-[1.5px] flex-1"
                        style={{ backgroundColor: 'var(--accent-today, #c75320)' }}
                      />
                    </div>
                  )}

                  {positioned.map(({ event: ev, startMin, endMin, col: subCol, totalCols }) => {
                    const clampedStart = Math.max(360, startMin);
                    const clampedEnd = Math.max(clampedStart + 30, Math.min(1440, endMin));
                    const topPx = ((clampedStart - 360) / 60) * HOUR_HEIGHT + 1;
                    const heightPx = Math.max(36, ((clampedEnd - clampedStart) / 60) * HOUR_HEIGHT - 2);
                    const widthPct = 100 / totalCols;
                    const leftPct = subCol * widthPct;
                    const accent = ev.color || col.color;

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
                          backgroundColor: `${accent}28`,
                          borderLeftColor: accent,
                        }}
                        className="absolute z-10 flex flex-col overflow-hidden rounded-lg border border-transparent border-l-3 px-2 py-1 text-left transition hover:z-30 hover:brightness-95"
                      >
                        <span className="truncate text-[11px] font-semibold text-slate-100">{ev.title}</span>
                        <span className="truncate text-[10px] text-slate-400 tabular-nums">
                          {formatTimeShort(new Date(ev.start))} – {formatTimeShort(new Date(ev.end))}
                        </span>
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
