import { useEffect } from 'react';
import {
  BookOpen,
  Calendar as CalendarIcon,
  Clock,
  GraduationCap,
  MapPin,
  Radio,
  Users,
  X,
} from 'lucide-react';
import type { CalendarEvent, CalendarSource } from '@shared/types';
import { formatDuration, formatRelativeCountdown, formatTimeShort } from './calendarUtils';

interface EventDetailModalProps {
  event: CalendarEvent;
  source?: CalendarSource;
  onClose: () => void;
}

export function EventDetailModal({ event, source, onClose }: EventDetailModalProps) {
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
  const isIrregular = event.meta?.code === 'irregular';

  const dateLabel = start.toLocaleDateString(undefined, {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  });

  const timeLabel = event.allDay
    ? 'All day'
    : `${formatTimeShort(start)} – ${formatTimeShort(end)}`;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg overflow-hidden rounded-2xl border border-slate-700/80 bg-slate-900 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top colored accent bar */}
        <div className="h-1.5 w-full" style={{ backgroundColor: isCancelled ? '#f43f5e' : event.color }} />

        <div className="p-6">
          {/* Header badges + close */}
          <div className="mb-3 flex items-start justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11px] font-semibold"
                style={{ backgroundColor: `${event.color}20`, color: event.color }}
              >
                <span className="h-2 w-2 rounded-full" style={{ backgroundColor: event.color }} />
                {event.sourceName}
              </span>

              {event.sourceType === 'webuntis' && (
                <span className="inline-flex items-center gap-1 rounded-lg bg-amber-500/15 px-2 py-1 text-[11px] font-semibold text-amber-300">
                  <GraduationCap className="h-3.5 w-3.5" /> WebUntis
                </span>
              )}

              {isLive && !isCancelled && (
                <span className="inline-flex items-center gap-1 rounded-lg bg-emerald-500/20 px-2 py-1 text-[11px] font-semibold text-emerald-300">
                  <Radio className="h-3 w-3 animate-pulse" /> LIVE NOW
                </span>
              )}

              {isCancelled && (
                <span className="rounded-lg bg-rose-500/20 px-2 py-1 text-[11px] font-semibold text-rose-300">
                  CANCELLED
                </span>
              )}

              {isIrregular && (
                <span className="rounded-lg bg-purple-500/20 px-2 py-1 text-[11px] font-semibold text-purple-300">
                  ROOM / TIME CHANGED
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
                  Starts {formatRelativeCountdown(start.getTime(), nowMs)}
                </span>
              )}
            </div>

            {event.location && (
              <div className="flex items-center gap-3 text-slate-200">
                <MapPin className="h-4 w-4 shrink-0 text-emerald-400" />
                <span>{event.location}</span>
              </div>
            )}
          </div>

          {/* Structured WebUntis details */}
          {event.meta && (
            <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              {event.meta.subject && (
                <div className="rounded-xl border border-slate-800 bg-slate-950/50 p-2.5">
                  <div className="flex items-center gap-1 text-[10px] font-semibold text-slate-500 uppercase">
                    <BookOpen className="h-3 w-3" /> Subject
                  </div>
                  <div className="mt-1 truncate text-xs font-semibold text-white">{event.meta.subject}</div>
                </div>
              )}
              {event.meta.teacher && (
                <div className="rounded-xl border border-slate-800 bg-slate-950/50 p-2.5">
                  <div className="flex items-center gap-1 text-[10px] font-semibold text-slate-500 uppercase">
                    <Users className="h-3 w-3" /> Teacher
                  </div>
                  <div className="mt-1 truncate text-xs font-semibold text-white">{event.meta.teacher}</div>
                </div>
              )}
              {event.meta.room && (
                <div className="rounded-xl border border-slate-800 bg-slate-950/50 p-2.5">
                  <div className="flex items-center gap-1 text-[10px] font-semibold text-slate-500 uppercase">
                    <MapPin className="h-3 w-3" /> Room
                  </div>
                  <div className="mt-1 truncate text-xs font-semibold text-white">{event.meta.room}</div>
                </div>
              )}
              {event.meta.className && (
                <div className="rounded-xl border border-slate-800 bg-slate-950/50 p-2.5">
                  <div className="text-[10px] font-semibold text-slate-500 uppercase">Class</div>
                  <div className="mt-1 truncate text-xs font-semibold text-white">{event.meta.className}</div>
                </div>
              )}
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
              Feed type: <strong className="text-slate-300 uppercase">{event.sourceType}</strong>
              {source?.school ? ` · School: ${source.school}` : ''}
            </span>
            {source?.lastSynced && (
              <span>Synced {new Date(source.lastSynced).toLocaleTimeString()}</span>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
