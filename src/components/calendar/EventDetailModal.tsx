import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Award,
  BookOpen,
  Calendar as CalendarIcon,
  Clock,
  GraduationCap,
  Info,
  MapPin,
  Radio,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import type { CalendarEvent, CalendarSource } from '@shared/types';
import { formatDuration, formatRelativeCountdown, formatTimeShort } from './calendarUtils';
import { useI18n } from '../../i18n';
import { calendarDisplayName } from '@shared/calendarDisplayName';
import { Dialog } from '../ui/Dialog';

export type EventDeleteScope = 'single' | 'series';

interface EventDetailModalProps {
  event: CalendarEvent;
  source?: CalendarSource;
  onClose: () => void;
  /** Set only when the server lets this session write to the event's calendar; shows the delete button. */
  onDelete?: (scope: EventDeleteScope) => Promise<string | null>;
}

/** Confirmation before a Google event is deleted; a series offers "this event only" (default) or "whole series". */
function EventDeleteDialog({
  event,
  onCancel,
  onConfirm,
}: {
  event: CalendarEvent;
  onCancel: () => void;
  onConfirm: (scope: EventDeleteScope) => Promise<string | null>;
}) {
  const { lang } = useI18n();
  const de = lang === 'de';
  const isSeries = Boolean(event.meta?.recurringEventId);
  const [scope, setScope] = useState<EventDeleteScope>('single');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const confirm = async () => {
    setBusy(true);
    setError('');
    const err = await onConfirm(isSeries ? scope : 'single');
    if (err) {
      setError(err);
      setBusy(false);
    }
  };

  const option = (value: EventDeleteScope, label: string, hint: string) => (
    <button
      type="button"
      role="radio"
      aria-checked={scope === value}
      data-testid={`delete-scope-${value}`}
      onClick={() => setScope(value)}
      className={`flex min-h-[44px] w-full flex-col items-start rounded-lg border px-3 py-2 text-left ${
        scope === value
          ? 'border-rose-400 bg-rose-500/15 text-slate-100'
          : 'border-slate-700 bg-slate-950 text-slate-300 hover:border-slate-500'
      }`}
    >
      <span className="text-sm font-semibold">{label}</span>
      <span className="text-xs text-slate-400">{hint}</span>
    </button>
  );

  return (
    <Dialog
      onClose={busy ? () => {} : onCancel}
      ariaLabel={de ? 'Termin löschen' : 'Delete event'}
      panelClassName="w-full max-w-sm rounded-2xl border border-slate-700 bg-slate-900 p-5 shadow-none"
    >
      <h3 className="text-base font-semibold text-slate-100">
        {isSeries ? (de ? 'Serientermin löschen' : 'Delete recurring event') : de ? 'Termin wirklich löschen?' : 'Really delete this event?'}
      </h3>
      <p className="mt-1 text-sm text-slate-300">
        „{event.title}“{calendarDisplayName(event.sourceName) ? ` · ${calendarDisplayName(event.sourceName)}` : ''}
      </p>
      {isSeries && (
        <div role="radiogroup" className="mt-3 space-y-2">
          {option('single', de ? 'Nur diesen Termin' : 'This event only', de ? 'Die Serie bleibt bestehen.' : 'The series stays.')}
          {option('series', de ? 'Gesamte Serie' : 'Entire series', de ? 'Alle Wiederholungen werden gelöscht.' : 'All repetitions are deleted.')}
        </div>
      )}
      {error && (
        <p role="alert" className="mt-3 text-sm text-rose-300">
          {error}
        </p>
      )}
      <div className="mt-4 flex justify-end gap-2">
        <button
          type="button"
          autoFocus
          disabled={busy}
          onClick={onCancel}
          data-testid="delete-cancel"
          className="min-h-[44px] min-w-[44px] rounded-lg border border-slate-600 px-4 text-sm font-medium text-slate-200 hover:border-slate-400 disabled:opacity-50"
        >
          {de ? 'Abbrechen' : 'Cancel'}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => void confirm()}
          data-testid="delete-confirm"
          className="min-h-[44px] min-w-[44px] rounded-lg border border-rose-500 bg-rose-600 px-4 text-sm font-semibold text-white hover:bg-rose-500 disabled:opacity-50"
        >
          {busy ? (de ? 'Löscht …' : 'Deleting …') : de ? 'Löschen' : 'Delete'}
        </button>
      </div>
    </Dialog>
  );
}

function EventDetailModalSwiss({ event, source, onClose, onDelete }: EventDetailModalProps) {
  const { lang, locale } = useI18n();
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !confirmingDelete) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, confirmingDelete]);

  const start = new Date(event.start);
  const end = new Date(event.end);
  const nowMs = Date.now();
  const isLive = nowMs >= start.getTime() && nowMs <= end.getTime();
  const isUpcoming = start.getTime() > nowMs;
  const isCancelled = event.meta?.code === 'cancelled';
  const isExam = event.meta?.entryType === 'exam';
  const isIrregular = !isCancelled && event.meta?.code === 'irregular';

  const accentColor = isCancelled
    ? '#f43f5e'
    : isExam
      ? '#d946ef'
      : isIrregular
        ? '#f59e0b'
        : '#f59e0b';

  const dateLabel = start.toLocaleDateString(locale, {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  });

  const timeLabel = event.allDay
    ? lang === 'de'
      ? 'Ganztägig'
      : 'All day'
    : `${formatTimeShort(start)} – ${formatTimeShort(end)}`;

  return (
    <Dialog
      onClose={onClose}
      ariaLabel={event.title}
      backdropClassName="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
      panelClassName="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-slate-700 bg-slate-900 shadow-none"
    >
        {/* Top 2px status rule */}
        <div className="h-[2px] w-full" style={{ backgroundColor: accentColor }} />

        <div className="p-6">
          {/* Header badges + close */}
          <div className="mb-4 flex items-start justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10px] font-medium tracking-wider uppercase">
              {calendarDisplayName(event.sourceName) && (
                <span className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-950 px-2 py-0.5 text-slate-200">
                  <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: event.color }} />
                  {calendarDisplayName(event.sourceName)}
                </span>
              )}

              {event.sourceType === 'webuntis' && (
                <span className="inline-flex items-center gap-1 rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-amber-400">
                  <GraduationCap className="h-3 w-3" /> WebUntis
                </span>
              )}

              {isLive && !isCancelled && (
                <span className="inline-flex items-center gap-1 rounded-md border border-emerald-400/50 bg-emerald-400/10 px-2 py-0.5 text-emerald-400">
                  <Radio className="h-3 w-3 animate-pulse" /> {lang === 'de' ? 'LÄUFT' : 'LIVE'}
                </span>
              )}

              {isExam && (
                <span className="inline-flex items-center gap-1 rounded-md border border-fuchsia-400/50 bg-fuchsia-400/10 px-2 py-0.5 text-fuchsia-300">
                  <Award className="h-3 w-3" /> {event.meta?.examType || (lang === 'de' ? 'PRÜFUNG' : 'EXAM')}
                </span>
              )}

              {event.meta?.grade && (
                <span className="rounded-md border border-emerald-400/50 bg-emerald-400/10 px-2 py-0.5 font-semibold text-emerald-400">
                  {lang === 'de' ? `NOTE ${event.meta.grade}` : `GRADE ${event.meta.grade}`}
                </span>
              )}

              {isCancelled && (
                <span className="rounded-md border border-rose-500/50 bg-rose-500/10 px-2 py-0.5 text-rose-400">
                  {lang === 'de' ? 'ENTFALL' : 'CANCELLED'}
                </span>
              )}

              {isIrregular && (
                <span className="rounded-md border border-amber-500/50 bg-amber-500/10 px-2 py-0.5 text-amber-400">
                  {lang === 'de' ? 'VERTRETUNG' : 'SUBSTITUTION'}
                </span>
              )}
            </div>

            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-800 bg-slate-950 p-1.5 text-slate-400 transition-colors hover:border-slate-600 hover:text-slate-100"
              aria-label="Close details"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Title */}
          <h2
            className={`text-xl font-semibold tracking-tight ${
              isCancelled ? 'text-rose-400 line-through' : 'text-slate-100'
            }`}
          >
            {event.title}
          </h2>

          {/* Core schedule metadata */}
          <div className="mt-4 divide-y divide-slate-800 rounded-xl border border-slate-800 bg-slate-950 text-xs">
            <div className="flex items-center gap-3 px-4 py-2.5 text-slate-200">
              <CalendarIcon className="h-3.5 w-3.5 shrink-0 text-amber-400" />
              <span>{dateLabel}</span>
            </div>

            <div className="flex items-center gap-3 px-4 py-2.5 font-mono text-slate-200 tabular-nums">
              <Clock className="h-3.5 w-3.5 shrink-0 text-amber-400" />
              <span>{timeLabel}</span>
              {!event.allDay && (
                <span className="rounded-md border border-slate-800 bg-slate-900 px-1.5 py-0.5 text-[10px] text-slate-400">
                  {formatDuration(event.start, event.end)}
                </span>
              )}
              {isUpcoming && (
                <span className="ml-auto text-[11px] font-medium text-cyan-400">
                  {lang === 'de' ? 'IN ' : 'IN '}
                  {formatRelativeCountdown(start.getTime(), nowMs)}
                </span>
              )}
            </div>

            {event.location && (
              <div className="flex items-center gap-3 px-4 py-2.5 text-slate-200">
                <MapPin className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                <span className="font-mono">
                  {event.location}
                  {event.meta?.originalRoom && (
                    <span className="ml-2 text-[11px] text-amber-400">
                      ({lang === 'de' ? 'statt' : 'was'} {event.meta.originalRoom})
                    </span>
                  )}
                </span>
              </div>
            )}
          </div>

          {/* Structured WebUntis metadata matrix */}
          {event.meta && (
            <div className="mt-4 grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-slate-800 bg-slate-800 sm:grid-cols-4">
              {event.meta.subject && (
                <div className="bg-slate-950 p-3">
                  <div className="flex items-center gap-1 text-[10px] font-medium tracking-wider text-slate-500 uppercase">
                    <BookOpen className="h-3 w-3" /> {lang === 'de' ? 'Fach' : 'Subject'}
                  </div>
                  <div className={`mt-1 truncate text-xs font-semibold ${isCancelled ? 'text-rose-400 line-through' : 'text-slate-100'}`}>
                    {event.meta.subject}
                  </div>
                </div>
              )}
              {event.meta.teacher && (
                <div className="bg-slate-950 p-3">
                  <div className="flex items-center gap-1 text-[10px] font-medium tracking-wider text-slate-500 uppercase">
                    <Users className="h-3 w-3" /> {lang === 'de' ? 'Lehrkraft' : 'Teacher'}
                  </div>
                  <div className="mt-1 truncate text-xs font-semibold text-slate-100">{event.meta.teacher}</div>
                  {event.meta.originalTeacher && (
                    <div className="truncate font-mono text-[10px] text-amber-400 line-through">
                      {event.meta.originalTeacher}
                    </div>
                  )}
                </div>
              )}
              {event.meta.room && (
                <div className="bg-slate-950 p-3">
                  <div className="flex items-center gap-1 text-[10px] font-medium tracking-wider text-slate-500 uppercase">
                    <MapPin className="h-3 w-3" /> {lang === 'de' ? 'Raum' : 'Room'}
                  </div>
                  <div className="mt-1 truncate font-mono text-xs font-semibold text-slate-100">{event.meta.room}</div>
                  {event.meta.originalRoom && (
                    <div className="truncate font-mono text-[10px] text-amber-400 line-through">
                      {event.meta.originalRoom}
                    </div>
                  )}
                </div>
              )}
              {event.meta.className && (
                <div className="bg-slate-950 p-3">
                  <div className="text-[10px] font-medium tracking-wider text-slate-500 uppercase">
                    {lang === 'de' ? 'Klasse' : 'Class'}
                  </div>
                  <div className="mt-1 truncate font-mono text-xs font-semibold text-slate-100">
                    {event.meta.className}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Highlighted Substitution / Info notes */}
          {event.meta?.substText && (
            <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-slate-800 border-l-2 border-l-amber-400 bg-slate-950 p-3 text-xs text-slate-200">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
              <div>
                <div className="text-[10px] font-medium tracking-wider text-amber-400 uppercase">
                  {lang === 'de' ? 'Vertretung / Hinweis' : 'Substitution Note'}
                </div>
                <div className="mt-1 whitespace-pre-wrap">{event.meta.substText}</div>
              </div>
            </div>
          )}

          {event.meta?.info && (
            <div className="mt-3 flex items-start gap-2.5 rounded-xl border border-slate-800 border-l-2 border-l-cyan-400 bg-slate-950 p-3 text-xs text-slate-200">
              <Info className="mt-0.5 h-4 w-4 shrink-0 text-cyan-400" />
              <div>
                <div className="text-[10px] font-medium tracking-wider text-cyan-400 uppercase">
                  {isExam ? (lang === 'de' ? 'Prüfungsthema / Hinweis' : 'Exam Topic') : 'Info'}
                </div>
                <div className="mt-1 whitespace-pre-wrap">{event.meta.info}</div>
              </div>
            </div>
          )}

          {/* Description */}
          {event.description && (
            <div className="mt-4 rounded-xl border border-slate-800 bg-slate-950 p-3.5 font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-slate-300">
              {event.description}
            </div>
          )}

          {onDelete && (
            <div className="mt-5 flex justify-end">
              <button
                type="button"
                data-testid="event-delete"
                onClick={() => setConfirmingDelete(true)}
                className="inline-flex min-h-[44px] min-w-[44px] items-center gap-2 rounded-lg border border-rose-500/60 px-4 text-sm font-semibold text-rose-300 hover:bg-rose-500/10"
              >
                <Trash2 className="h-4 w-4" aria-hidden="true" />
                {lang === 'de' ? 'Löschen' : 'Delete'}
              </button>
            </div>
          )}
          {confirmingDelete && onDelete && (
            <EventDeleteDialog
              event={event}
              onCancel={() => setConfirmingDelete(false)}
              onConfirm={onDelete}
            />
          )}

          {/* Source footer */}
          <div className="mt-5 flex items-center justify-between border-t border-slate-800 pt-3 font-mono text-[10px] text-slate-500">
            <span>
              FEED: <strong className="text-slate-300 uppercase">{event.sourceType}</strong>
              {source?.school ? ` / ${source.school}` : ''}
            </span>
            {source?.lastSynced && (
              <span>
                SYNC {new Date(source.lastSynced).toLocaleTimeString(locale)}
              </span>
            )}
          </div>
        </div>
    </Dialog>
  );
}

export function EventDetailModal(props: EventDetailModalProps) {
  return <EventDetailModalSwiss {...props} />;
}
