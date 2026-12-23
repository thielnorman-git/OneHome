import type { CalendarEvent, CalendarSource, FamilyProfile, WidgetSize } from '@shared/types';
import { calendarDisplayName } from '@shared/calendarDisplayName';
import { dayKeyInZone } from '@shared/timeZone';
import { buildAgenda, type AgendaDay } from '../../overviewAgenda';
import { ProfileAvatar } from '../ProfileSwitcher';
import { TaskAssigneeBadges } from './TaskAssigneeBadges';

interface OverviewAgendaProps {
  /** Filtered entries (visible calendars, nothing finished or over), tasks included. */
  entries: CalendarEvent[];
  sources: CalendarSource[];
  profiles: FamilyProfile[];
  /** The one selected profile (its name is not repeated on tasks), 
ull for the family view. */
  selfId: string | null;
  size: WidgetSize;
  zone: string;
  locale: string;
  lang: string;
  onSelectEvent: (ev: CalendarEvent) => void;
  onOpenTasks: () => void;
  onOpenCalendar: () => void;
}

const CAPS: Record<WidgetSize, { day: number; tasks: number; outlook: number; later: number }> = {
  sm: { day: 2, tasks: 1, outlook: 1, later: 1 },
  md: { day: 4, tasks: 2, outlook: 2, later: 2 },
  lg: { day: 6, tasks: 3, outlook: 2, later: 3 },
};

function profileFor(ev: CalendarEvent, sources: CalendarSource[], profiles: FamilyProfile[]): FamilyProfile | undefined {
  const ids = ev.meta?.task?.assigneeIds;
  if (ids) return ids.length === 1 ? profiles.find((p) => p.id === ids[0]) : undefined;
  const owner = sources.find((s) => s.id === ev.sourceId)?.ownerProfileId;
  const assigned = profiles.filter((p) => p.id === owner || (p.assignedCalendarIds ?? []).includes(ev.sourceId));
  return assigned.length === 1 ? assigned[0] : undefined;
}

export function OverviewAgenda(props: OverviewAgendaProps) {
  const { entries, sources, profiles, selfId, size, zone, locale, lang, onSelectEvent, onOpenTasks, onOpenCalendar } = props;
  const de = lang === 'de';
  const agenda = buildAgenda(entries, sources, Date.now(), zone);
  const caps = CAPS[size];

  const dayLabel = (dayKey: string) =>
    new Date(`${dayKey}T12:00:00Z`).toLocaleDateString(locale, {
      weekday: 'short',
      day: '2-digit',
      month: '2-digit',
      timeZone: 'UTC',
    });
  const time = (iso: string) =>
    new Date(iso).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', timeZone: zone });

  /** Start time on the first day, "bis …" on the last one, nothing for whole days. */
  const timeText = (ev: CalendarEvent, dayKey: string): string | null => {
    if (ev.allDay) return null;
    if (dayKeyInZone(ev.start, zone) === dayKey) return time(ev.start);
    return dayKeyInZone(ev.end, zone) === dayKey ? `${de ? 'bis' : 'until'} ${time(ev.end)}` : null;
  };

  const more = (count: number, onClick: () => void, word: string) =>
    count > 0 && (
      <button
        type="button"
        onClick={onClick}
        className="min-h-[44px] px-2 text-left text-[11px] font-semibold text-slate-400 hover:text-slate-200"
      >
        +{count} {word}
      </button>
    );

  const card = (ev: CalendarEvent, dayKey: string) => {
    const profile = profileFor(ev, sources, profiles);
    const label = calendarDisplayName(ev.sourceName) ?? (profile ? profile.displayName || profile.name : null);
    const at = timeText(ev, dayKey);
    return (
      <button
        key={ev.id}
        type="button"
        data-testid="overview-appointment"
        onClick={() => onSelectEvent(ev)}
        // Whole-day entries are compact category chips, timed ones full cards
        className={`oh-agenda-card flex min-h-[44px] items-center gap-2 px-2.5 text-left transition hover:brightness-95 ${
          ev.allDay ? 'max-w-full rounded-md py-1' : 'w-full rounded-lg py-1.5'
        }`}
        style={{ borderLeftColor: ev.color, backgroundColor: `${ev.color}1f` }}
      >
        {at && <span className="oh-time-pill">{at}</span>}
        <span className="min-w-0 flex-1">
          <span className="block text-xs font-semibold break-words text-slate-100">{ev.title}</span>
          {label && size !== 'sm' && <span className="block truncate text-[11px] text-slate-400">{label}</span>}
        </span>
        {profile && (
          <span className="shrink-0">
            <ProfileAvatar profile={profile} size="sm" />
          </span>
        )}
      </button>
    );
  };

  const notes = (day: AgendaDay) =>
    day.notes.length > 0 && (
      <div className="flex flex-wrap gap-1">
        {day.notes.map(({ event, kind }) => (
          <button
            key={event.id}
            type="button"
            data-testid="overview-note"
            data-kind={kind}
            onClick={() => onSelectEvent(event)}
            className={`oh-agenda-note oh-agenda-note--${kind} min-h-[44px] max-w-full rounded-md px-2 text-left text-[11px] text-slate-400`}
          >
            <span className="line-clamp-2 break-words">
              {timeText(event, day.dayKey) ? `${timeText(event, day.dayKey)} · ` : ''}
              {event.title}
            </span>
          </button>
        ))}
      </div>
    );

  const tasks = (day: AgendaDay, cap: number) =>
    day.tasks.length > 0 && (
      <div className="border-t border-dashed border-slate-800 pt-1">
        {day.tasks.slice(0, cap).map((ev) => (
          <button
            key={ev.id}
            type="button"
            data-testid="overview-task-entry"
            onClick={onOpenTasks}
            className="flex min-h-[44px] w-full items-center gap-2 px-2 text-left text-[11px] text-slate-400 hover:text-slate-200"
          >
            <span className="h-2.5 w-2.5 shrink-0 rounded-xs border border-current" aria-hidden />
            <span className="min-w-0 flex-1 py-1">
              <span className="block truncate">{ev.title}</span>
              <TaskAssigneeBadges ids={ev.meta?.task?.assigneeIds ?? []} selfId={selfId} profiles={profiles} lang={lang} />
            </span>
          </button>
        ))}
        {more(day.tasks.length - cap, onOpenTasks, de ? 'Aufgaben' : 'tasks')}
      </div>
    );

  const column = (day: AgendaDay, which: 'today' | 'tomorrow', title: string) => (
    <section data-testid={`overview-agenda-${which}`} data-date={day.dayKey} className="flex min-w-0 flex-col gap-1.5">
      <h4 className={`oh-agenda-head ${which === 'today' ? 'oh-agenda-head--today' : ''}`}>
        <span>{title}</span>
        <span className="tabular-nums">{dayLabel(day.dayKey)}</span>
      </h4>
      {notes(day)}
      {day.appointments.slice(0, caps.day).some((ev) => ev.allDay) && (
        <div className="flex flex-wrap gap-1">
          {day.appointments.slice(0, caps.day).filter((ev) => ev.allDay).map((ev) => card(ev, day.dayKey))}
        </div>
      )}
      {day.appointments.slice(0, caps.day).filter((ev) => !ev.allDay).map((ev) => card(ev, day.dayKey))}
      {more(day.appointments.length - caps.day, onOpenCalendar, de ? 'weitere' : 'more')}
      {day.appointments.length === 0 && day.notes.length === 0 && (
        <p className="px-2 py-2 text-[11px] text-slate-500">{de ? 'Keine Termine' : 'No events'}</p>
      )}
      {tasks(day, caps.tasks)}
    </section>
  );

  // Stacked (S/M) only days with something on them; side by side (L) every day keeps its row
  const outlook = agenda.outlook.filter(
    (d) => size === 'lg' || d.notes.length + d.appointments.length + d.tasks.length > 0
  );

  return (
    <div className={`grid grid-cols-1 gap-3 p-3 ${size === 'lg' ? 'md:grid-cols-3' : ''}`}>
      {column(agenda.today, 'today', de ? 'Heute' : 'Today')}
      {column(agenda.tomorrow, 'tomorrow', de ? 'Morgen' : 'Tomorrow')}
      <section data-testid="overview-agenda-outlook" className="flex min-w-0 flex-col gap-1.5">
        <h4 className="oh-agenda-head">
          <span>{de ? 'Ausblick' : 'Outlook'}</span>
          <span>{de ? '7 Tage' : '7 days'}</span>
        </h4>
        {outlook.length === 0 && agenda.later.length === 0 && (
          <p className="px-2 py-2 text-[11px] text-slate-500">{de ? 'Keine Termine' : 'No events'}</p>
        )}
        {outlook.map((day) => {
          const lines = [...day.appointments, ...day.notes.map((n) => n.event)];
          const rest = lines.length - caps.outlook;
          return (
            <div key={day.dayKey} data-date={day.dayKey} className="flex min-w-0 gap-2 border-b border-slate-800/60 pb-1">
              <span className="w-16 shrink-0 pt-3 text-[11px] text-slate-500 tabular-nums">{dayLabel(day.dayKey)}</span>
              <div className="min-w-0 flex-1">
                {lines.slice(0, caps.outlook).map((ev) => (
                  <button
                    key={ev.id}
                    type="button"
                    onClick={() => onSelectEvent(ev)}
                    className="oh-agenda-line flex min-h-[44px] w-full items-center gap-2 pl-2 text-left text-xs text-slate-200 hover:brightness-95"
                    style={{ borderLeftColor: ev.color }}
                  >
                    {timeText(ev, day.dayKey) && <span className="oh-time-pill">{timeText(ev, day.dayKey)}</span>}
                    <span className="min-w-0 flex-1 truncate">{ev.title}</span>
                  </button>
                ))}
                {more(rest, onOpenCalendar, de ? 'weitere' : 'more')}
                {tasks(day, size === 'lg' ? 1 : caps.tasks)}
              </div>
            </div>
          );
        })}
        {agenda.later.length > 0 && (
          <div data-testid="overview-agenda-later">
            <p className="px-2 pt-1 text-[11px] text-slate-500">{de ? 'Später' : 'Later'}</p>
            {agenda.later.slice(0, caps.later).map((ev) => (
              <button
                key={ev.id}
                type="button"
                onClick={() => onSelectEvent(ev)}
                className="oh-agenda-line flex min-h-[44px] w-full items-center gap-2 pl-2 text-left text-xs text-slate-200"
                style={{ borderLeftColor: ev.color }}
              >
                <span className="shrink-0 text-[11px] text-slate-500 tabular-nums">
                  {dayLabel(dayKeyInZone(ev.start, zone))}
                </span>
                <span className="min-w-0 flex-1 truncate">{ev.title}</span>
              </button>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
