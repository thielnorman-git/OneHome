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

interface EventDetailModalProps {
  event: CalendarEvent;
  source?: CalendarSource;
  onClose: () => void;
}

export function EventDetailModalClassic({ event, source, onClose }: EventDetailModalProps) {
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
      ? '#a855f7'
      : isIrregular
        ? '#f59e0b'
        : event.color;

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
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-slate-700/80 bg-slate-900 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top colored accent bar */}
        <div className="h-1.5 w-full" style={{ backgroundColor: accentColor }} />

        <div className="p-6">
          {/* Header badges + close */}
          <div className="mb-3 flex items-start justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11px] font-semibold"
                style={{ backgroundColor: `${accentColor}20`, color: accentColor }}
              >
                <span className="h-2 w-2 rounded-full" style={{ backgroundColor: accentColor }} />
                {event.sourceName}
              </span>

              {event.sourceType === 'webuntis' && (
                <span className="inline-flex items-center gap-1 rounded-lg bg-amber-500/15 px-2 py-1 text-[11px] font-semibold text-amber-300">
                  <GraduationCap className="h-3.5 w-3.5" /> WebUntis
                </span>
              )}

              {isLive && !isCancelled && (
                <span className="inline-flex items-center gap-1 rounded-lg bg-emerald-500/20 px-2 py-1 text-[11px] font-semibold text-emerald-300">
                  <Radio className="h-3 w-3 animate-pulse" /> {lang === 'de' ? 'LÄUFT GERADE' : 'LIVE NOW'}
                </span>
              )}

              {isExam && (
                <span className="inline-flex items-center gap-1 rounded-lg bg-fuchsia-500/20 px-2 py-1 text-[11px] font-semibold text-fuchsia-300">
                  <Award className="h-3 w-3" /> {event.meta?.examType || (lang === 'de' ? 'PRÜFUNG' : 'EXAM')}
                </span>
              )}

              {event.meta?.grade && (
                <span className="rounded-lg bg-emerald-500/20 px-2 py-1 text-[11px] font-bold text-emerald-300">
                  {lang === 'de' ? `Note: ${event.meta.grade}` : `Grade: ${event.meta.grade}`}
                </span>
              )}

              {isCancelled && (
                <span className="rounded-lg bg-rose-500/20 px-2 py-1 text-[11px] font-semibold text-rose-300">
                  {lang === 'de' ? 'ENTFALL' : 'CANCELLED'}
                </span>
              )}

              {isIrregular && (
                <span className="rounded-lg bg-amber-500/20 px-2 py-1 text-[11px] font-semibold text-amber-300">
                  {lang === 'de' ? 'VERTRETUNG / ÄNDERUNG' : 'SUBSTITUTION / CHANGED'}
                </span>
              )}
            </div>

            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-white"
              aria-label="Close details"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Title */}
          <h2
            className={`text-xl font-bold tracking-tight ${
              isCancelled ? 'text-rose-300 line-through' : 'text-white'
            }`}
          >
            {event.title}
          </h2>

          {/* Core schedule metadata */}
          <div className="mt-4 space-y-2.5 rounded-xl border border-slate-800 bg-slate-950/60 p-4 text-sm">
            <div className="flex items-center gap-3 text-slate-200">
              <CalendarIcon className="h-4 w-4 shrink-0 text-cyan-400" />
              <span>{dateLabel}</span>
            </div>

            <div className="flex items-center gap-3 text-slate-200 tabular-nums">
              <Clock className="h-4 w-4 shrink-0 text-cyan-400" />
              <span>{timeLabel}</span>
              {!event.allDay && (
                <span className="rounded-md bg-slate-800 px-2 py-0.5 text-xs text-slate-300">
                  {formatDuration(event.start, event.end)}
                </span>
              )}
              {isUpcoming && (
                <span className="ml-auto text-xs font-medium text-cyan-300">
                  {lang === 'de' ? 'In ' : 'Starts '}
                  {formatRelativeCountdown(start.getTime(), nowMs)}
                </span>
              )}
            </div>

            {event.location && (
              <div className="flex items-center gap-3 text-slate-200">
                <MapPin className="h-4 w-4 shrink-0 text-emerald-400" />
                <span>
                  {event.location}
                  {event.meta?.originalRoom && (
                    <span className="ml-2 text-xs text-amber-300">
                      ({lang === 'de' ? 'statt' : 'was'} {event.meta.originalRoom})
                    </span>
                  )}
                </span>
              </div>
            )}
          </div>

          {/* Structured WebUntis details */}
          {event.meta && (
            <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              {event.meta.subject && (
                <div className="rounded-xl border border-slate-800 bg-slate-950/50 p-2.5">
                  <div className="flex items-center gap-1 text-[10px] font-semibold text-slate-500 uppercase">
                    <BookOpen className="h-3 w-3" /> {lang === 'de' ? 'Fach' : 'Subject'}
                  </div>
                  <div className={`mt-1 truncate text-xs font-semibold ${isCancelled ? 'text-rose-300 line-through' : 'text-white'}`}>
                    {event.meta.subject}
                  </div>
                </div>
              )}
              {event.meta.teacher && (
                <div className="rounded-xl border border-slate-800 bg-slate-950/50 p-2.5">
                  <div className="flex items-center gap-1 text-[10px] font-semibold text-slate-500 uppercase">
                    <Users className="h-3 w-3" /> {lang === 'de' ? 'Lehrkraft' : 'Teacher'}
                  </div>
                  <div className="mt-1 truncate text-xs font-semibold text-white">{event.meta.teacher}</div>
                  {event.meta.originalTeacher && (
                    <div className="truncate text-[10px] text-amber-300 line-through">{event.meta.originalTeacher}</div>
                  )}
                </div>
              )}
              {event.meta.room && (
                <div className="rounded-xl border border-slate-800 bg-slate-950/50 p-2.5">
                  <div className="flex items-center gap-1 text-[10px] font-semibold text-slate-500 uppercase">
                    <MapPin className="h-3 w-3" /> {lang === 'de' ? 'Raum' : 'Room'}
                  </div>
                  <div className="mt-1 truncate text-xs font-semibold text-white">{event.meta.room}</div>
                  {event.meta.originalRoom && (
                    <div className="truncate text-[10px] text-amber-300 line-through">{event.meta.originalRoom}</div>
                  )}
                </div>
              )}
              {event.meta.className && (
                <div className="rounded-xl border border-slate-800 bg-slate-950/50 p-2.5">
                  <div className="text-[10px] font-semibold text-slate-500 uppercase">
                    {lang === 'de' ? 'Klasse' : 'Class'}
                  </div>
                  <div className="mt-1 truncate text-xs font-semibold text-white">{event.meta.className}</div>
                </div>
              )}
            </div>
          )}

          {/* Highlighted Substitution / Info notes */}
          {event.meta?.substText && (
            <div className="mt-3 flex items-start gap-2.5 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-200">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
              <div>
                <div className="font-semibold text-amber-300">
                  {lang === 'de' ? 'Vertretung / Hinweis' : 'Substitution Note'}
                </div>
                <div className="mt-0.5 whitespace-pre-wrap">{event.meta.substText}</div>
              </div>
            </div>
          )}

          {event.meta?.info && (
            <div className="mt-3 flex items-start gap-2.5 rounded-xl border border-cyan-500/35 bg-cyan-500/10 p-3 text-xs text-cyan-100">
              <Info className="mt-0.5 h-4 w-4 shrink-0 text-cyan-400" />
              <div>
                <div className="font-semibold text-cyan-300">
                  {isExam ? (lang === 'de' ? 'Prüfungsthema / Hinweis' : 'Exam Topic / Note') : 'Info'}
                </div>
                <div className="mt-0.5 whitespace-pre-wrap">{event.meta.info}</div>
              </div>
            </div>
          )}

          {/* Description */}
          {event.description && (
            <div className="mt-4 rounded-xl border border-slate-800/80 bg-slate-950/40 p-3.5 text-xs leading-relaxed text-slate-300 whitespace-pre-wrap">
              {event.description}
            </div>
          )}

          {/* Source footer */}
          <div className="mt-5 flex items-center justify-between text-[11px] text-slate-500">
            <span>
              Feed: <strong className="text-slate-300 uppercase">{event.sourceType}</strong>
              {source?.school ? ` · ${lang === 'de' ? 'Schule' : 'School'}: ${source.school}` : ''}
            </span>
            {source?.lastSynced && (
              <span>
                {lang === 'de' ? 'Sync' : 'Synced'} {new Date(source.lastSynced).toLocaleTimeString(locale)}
              </span>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
