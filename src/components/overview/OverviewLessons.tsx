import type { CalendarEvent, WidgetSize } from '@shared/types';
import type { LessonRow, LessonsView } from '../../overviewLessons';
import { ProfileAvatar } from '../ProfileSwitcher';

interface OverviewLessonsProps {
  view: LessonsView;
  size: WidgetSize;
  zone: string;
  locale: string;
  lang: string;
  onSelectEvent: (ev: CalendarEvent) => void;
}

function formatDay(dayKey: string, locale: string): string {
  return new Date(`${dayKey}T12:00:00Z`).toLocaleDateString(locale, {
    weekday: 'short',
    day: '2-digit',
    month: '2-digit',
    timeZone: 'UTC',
  });
}

/** Title of the module, according to the distance of the next lesson. */
export function lessonsTitle(view: LessonsView, locale: string, lang: string): string {
  const de = lang === 'de';
  if (view.mode === 'today') return de ? 'Schulstunden · Heute' : 'Lessons · Today';
  if (view.mode === 'next' && view.nextDayKey) {
    return `${de ? 'Nächster Schultag' : 'Next school day'} · ${formatDay(view.nextDayKey, locale)}`;
  }
  if (view.mode === 'break') {
    const school = de ? 'Schule' : 'School';
    return view.holidayTitle ? `${school} · ${view.holidayTitle}` : school;
  }
  return de ? 'Nächste Schulstunden' : 'Upcoming Lessons';
}

export function OverviewLessons({ view, size, zone, locale, lang, onSelectEvent }: OverviewLessonsProps) {
  const de = lang === 'de';
  const nowMs = Date.now();
  const time = (iso: string) =>
    new Date(iso).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', timeZone: zone });

  if (view.mode === 'empty' || !view.nextDayKey) {
    return (
      <p className="p-4 text-center text-xs text-slate-500">
        {de ? 'Keine Schulstunden eingetragen' : 'No lessons entered'}
      </p>
    );
  }

  const soon = (row: LessonRow): string | null => {
    if (view.mode !== 'today' || row.dayKey !== view.todayKey) return null;
    const minutes = Math.ceil((new Date(row.event.start).getTime() - nowMs) / 60_000);
    if (minutes <= 0) return de ? 'läuft' : 'now';
    return minutes <= 60 ? `in ${minutes} Min` : null;
  };

  const cap = size === 'sm' ? 3 : 20;

  return (
    <div>
      {view.mode === 'break' && (
        <p data-testid="overview-lessons-next" className="px-4 pt-2 text-xs font-semibold text-slate-300">
          {de ? 'Weiter' : 'Resumes'}: {formatDay(view.nextDayKey, locale)} (
          {de ? `in ${view.deltaDays} Tagen` : `in ${view.deltaDays} days`})
        </p>
      )}
      <div className={`grid grid-cols-1 gap-2 p-3 ${size !== 'sm' && view.columns.length > 1 ? 'sm:grid-cols-2' : ''}`}>
        {view.columns.map((child) => (
          <section key={child.id} data-testid="overview-lessons-child" className="min-w-0 space-y-1">
            <h4 className="flex items-center gap-2 text-xs font-bold text-slate-100">
              {child.profile ? (
                <ProfileAvatar profile={child.profile} size="sm" />
              ) : (
                <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: child.color }} />
              )}
              <span className="truncate">{child.name}</span>
            </h4>
            {child.rows.slice(0, cap).map((row) => {
              const ev = row.event;
              const cancelled = ev.meta?.code === 'cancelled';
              const changed = ev.meta?.code === 'irregular';
              const hint = soon(row);
              // One day for all: the header names it. Mixed days: the date stands right in front of the time
              const showDay = view.mixedDays;
              const details = [
                ev.meta?.room ? `${de ? 'Raum' : 'Room'} ${ev.meta.room}` : '',
                ev.meta?.teacher ?? '',
              ].filter(Boolean);
              return (
                <button
                  key={ev.id}
                  type="button"
                  data-testid="overview-lesson"
                  onClick={() => onSelectEvent(ev)}
                  className="oh-agenda-card flex min-h-[44px] w-full items-center gap-2 rounded-lg px-2.5 py-1 text-left transition hover:brightness-95"
                  style={{ borderLeftColor: child.color, backgroundColor: `${child.color}1f` }}
                >
                  <span className="oh-time-pill">
                    {showDay ? `${formatDay(row.dayKey, locale)} ` : ''}
                    {time(ev.start)}
                    {row.count > 1 ? `–${time(ev.end)}` : ''}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span
                      className={`block truncate text-xs font-semibold ${
                        cancelled ? 'text-rose-300 line-through' : 'text-slate-100'
                      }`}
                    >
                      {ev.meta?.subject || ev.title}
                      {row.count > 1 ? ` (${row.count} ${de ? 'Std.' : 'periods'})` : ''}
                    </span>
                    {details.length > 0 && (
                      <span className="block truncate text-[11px] text-slate-400">{details.join(' · ')}</span>
                    )}
                  </span>
                  {(cancelled || changed || hint) && (
                    <span
                      className={`shrink-0 text-[10px] font-semibold uppercase ${
                        cancelled ? 'text-rose-300' : changed ? 'text-amber-300' : 'text-emerald-300'
                      }`}
                    >
                      {cancelled ? (de ? 'Entfall' : 'Canc.') : changed ? (de ? 'Änderung' : 'Sub') : hint}
                    </span>
                  )}
                </button>
              );
            })}
            {child.rows.length > cap && (
              <p className="px-2 text-[11px] text-slate-400">
                +{child.rows.length - cap} {de ? 'weitere' : 'more'}
              </p>
            )}
          </section>
        ))}
      </div>
    </div>
  );
}
