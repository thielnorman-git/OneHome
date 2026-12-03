import { useEffect } from 'react';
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
  Users,
  X,
} from 'lucide-react';
import type { CalendarEvent, CalendarSource } from '@shared/types';
import { formatDuration, formatRelativeCountdown, formatTimeShort } from './calendarUtils';
import { useI18n } from '../../i18n';
import { useUiStyle } from '../../uiStyle';
import { EventDetailModalClassic } from './EventDetailModal.classic';

interface EventDetailModalProps {
  event: CalendarEvent;
  source?: CalendarSource;
  onClose: () => void;
}

function EventDetailModalSwiss({ event, source, onClose }: EventDetailModalProps) {
  const { lang, locale } = useI18n();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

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
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
      onClick={onClose}
    >
      <div
        className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-[2px] border border-zinc-700 bg-zinc-900 shadow-none"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top 2px status rule */}
        <div className="h-[2px] w-full" style={{ backgroundColor: accentColor }} />

        <div className="p-6">
          {/* Header badges + close */}
          <div className="mb-4 flex items-start justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10px] font-medium tracking-wider uppercase">
              <span className="inline-flex items-center gap-1.5 rounded-[2px] border border-zinc-700 bg-zinc-950 px-2 py-0.5 text-zinc-200">
                <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: event.color }} />
                {event.sourceName}
              </span>

              {event.sourceType === 'webuntis' && (
                <span className="inline-flex items-center gap-1 rounded-[2px] border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-amber-400">
                  <GraduationCap className="h-3 w-3" /> WebUntis
                </span>
              )}

              {isLive && !isCancelled && (
                <span className="inline-flex items-center gap-1 rounded-[2px] border border-emerald-400/50 bg-emerald-400/10 px-2 py-0.5 text-emerald-400">
                  <Radio className="h-3 w-3 animate-pulse" /> {lang === 'de' ? 'LÄUFT' : 'LIVE'}
                </span>
              )}

              {isExam && (
                <span className="inline-flex items-center gap-1 rounded-[2px] border border-fuchsia-400/50 bg-fuchsia-400/10 px-2 py-0.5 text-fuchsia-300">
                  <Award className="h-3 w-3" /> {event.meta?.examType || (lang === 'de' ? 'PRÜFUNG' : 'EXAM')}
                </span>
              )}

              {event.meta?.grade && (
                <span className="rounded-[2px] border border-emerald-400/50 bg-emerald-400/10 px-2 py-0.5 font-semibold text-emerald-400">
                  {lang === 'de' ? `NOTE ${event.meta.grade}` : `GRADE ${event.meta.grade}`}
                </span>
              )}

              {isCancelled && (
                <span className="rounded-[2px] border border-rose-500/50 bg-rose-500/10 px-2 py-0.5 text-rose-400">
                  {lang === 'de' ? 'ENTFALL' : 'CANCELLED'}
                </span>
              )}

              {isIrregular && (
                <span className="rounded-[2px] border border-amber-500/50 bg-amber-500/10 px-2 py-0.5 text-amber-400">
                  {lang === 'de' ? 'VERTRETUNG' : 'SUBSTITUTION'}
                </span>
              )}
            </div>

            <button
              type="button"
              onClick={onClose}
              className="rounded-[2px] border border-zinc-800 bg-zinc-950 p-1.5 text-zinc-400 transition-colors hover:border-zinc-600 hover:text-zinc-100"
              aria-label="Close details"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Title */}
          <h2
            className={`text-xl font-semibold tracking-tight ${
              isCancelled ? 'text-rose-400 line-through' : 'text-zinc-100'
            }`}
          >
            {event.title}
          </h2>

          {/* Core schedule metadata */}
          <div className="mt-4 divide-y divide-zinc-800 rounded-[2px] border border-zinc-800 bg-zinc-950 text-xs">
            <div className="flex items-center gap-3 px-4 py-2.5 text-zinc-200">
              <CalendarIcon className="h-3.5 w-3.5 shrink-0 text-amber-400" />
              <span>{dateLabel}</span>
            </div>

            <div className="flex items-center gap-3 px-4 py-2.5 font-mono text-zinc-200 tabular-nums">
              <Clock className="h-3.5 w-3.5 shrink-0 text-amber-400" />
              <span>{timeLabel}</span>
              {!event.allDay && (
                <span className="rounded-[2px] border border-zinc-800 bg-zinc-900 px-1.5 py-0.5 text-[10px] text-zinc-400">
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
              <div className="flex items-center gap-3 px-4 py-2.5 text-zinc-200">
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
            <div className="mt-4 grid grid-cols-2 gap-px border border-zinc-800 bg-zinc-800 sm:grid-cols-4">
              {event.meta.subject && (
                <div className="bg-zinc-950 p-3">
                  <div className="flex items-center gap-1 text-[10px] font-medium tracking-wider text-zinc-500 uppercase">
                    <BookOpen className="h-3 w-3" /> {lang === 'de' ? 'Fach' : 'Subject'}
                  </div>
                  <div className={`mt-1 truncate text-xs font-semibold ${isCancelled ? 'text-rose-400 line-through' : 'text-zinc-100'}`}>
                    {event.meta.subject}
                  </div>
                </div>
              )}
              {event.meta.teacher && (
                <div className="bg-zinc-950 p-3">
                  <div className="flex items-center gap-1 text-[10px] font-medium tracking-wider text-zinc-500 uppercase">
                    <Users className="h-3 w-3" /> {lang === 'de' ? 'Lehrkraft' : 'Teacher'}
                  </div>
                  <div className="mt-1 truncate text-xs font-semibold text-zinc-100">{event.meta.teacher}</div>
                  {event.meta.originalTeacher && (
                    <div className="truncate font-mono text-[10px] text-amber-400 line-through">
                      {event.meta.originalTeacher}
                    </div>
                  )}
                </div>
              )}
              {event.meta.room && (
                <div className="bg-zinc-950 p-3">
                  <div className="flex items-center gap-1 text-[10px] font-medium tracking-wider text-zinc-500 uppercase">
                    <MapPin className="h-3 w-3" /> {lang === 'de' ? 'Raum' : 'Room'}
                  </div>
                  <div className="mt-1 truncate font-mono text-xs font-semibold text-zinc-100">{event.meta.room}</div>
                  {event.meta.originalRoom && (
                    <div className="truncate font-mono text-[10px] text-amber-400 line-through">
                      {event.meta.originalRoom}
                    </div>
                  )}
                </div>
              )}
              {event.meta.className && (
                <div className="bg-zinc-950 p-3">
                  <div className="text-[10px] font-medium tracking-wider text-zinc-500 uppercase">
                    {lang === 'de' ? 'Klasse' : 'Class'}
                  </div>
                  <div className="mt-1 truncate font-mono text-xs font-semibold text-zinc-100">
                    {event.meta.className}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Highlighted Substitution / Info notes */}
          {event.meta?.substText && (
            <div className="mt-4 flex items-start gap-2.5 rounded-[2px] border border-zinc-800 border-l-2 border-l-amber-400 bg-zinc-950 p-3 text-xs text-zinc-200">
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
            <div className="mt-3 flex items-start gap-2.5 rounded-[2px] border border-zinc-800 border-l-2 border-l-cyan-400 bg-zinc-950 p-3 text-xs text-zinc-200">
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
            <div className="mt-4 rounded-[2px] border border-zinc-800 bg-zinc-950 p-3.5 font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-zinc-300">
              {event.description}
            </div>
          )}

          {/* Source footer */}
          <div className="mt-5 flex items-center justify-between border-t border-zinc-800 pt-3 font-mono text-[10px] text-zinc-500">
            <span>
              FEED: <strong className="text-zinc-300 uppercase">{event.sourceType}</strong>
              {source?.school ? ` / ${source.school}` : ''}
            </span>
            {source?.lastSynced && (
              <span>
                SYNC {new Date(source.lastSynced).toLocaleTimeString(locale)}
              </span>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export function EventDetailModal(props: EventDetailModalProps) {
  const uiStyle = useUiStyle();
  return uiStyle === 'classic' ? <EventDetailModalClassic {...props} /> : <EventDetailModalSwiss {...props} />;
}
