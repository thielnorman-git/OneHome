import { CheckSquare, Clock, Repeat, Square } from 'lucide-react';
import type { CalendarEvent } from '@shared/types';

/** Box in front of a task entry, so that it never reads like an appointment. Nothing for events. */
export function TaskMarker({ event }: { event: CalendarEvent }) {
  const task = event.meta?.task;
  if (!task) return null;
  const Icon = task.projected ? Repeat : task.done ? CheckSquare : task.pending ? Clock : Square;
  return <Icon className="mr-1 inline-block h-3 w-3 shrink-0 align-[-2px]" data-testid="calendar-task-marker" aria-label="Aufgabe" />;
}

/** Extra classes of a task entry: dashed outline, 44px to tap, struck through once done. */
export function taskEntryClass(event: CalendarEvent): string {
  const task = event.meta?.task;
  if (!task) return '';
  return `min-h-[44px] border border-dashed ${task.done ? 'line-through opacity-60' : ''} ${task.projected ? 'opacity-70' : ''}`;
}
