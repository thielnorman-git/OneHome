import { useContext } from 'react';
import { CheckSquare, Clock, Repeat, Square } from 'lucide-react';
import type { CalendarEvent } from '@shared/types';
import { CalendarTaskActionsContext } from './CalendarTaskActions';

/**
 * Box in front of a task entry, so that it never reads like an appointment. Nothing for events.
 * Where the active profile may tick the entry it is a real checkbox (44×44 px target) that does not open the dialog.
 */
export function TaskMarker({ event }: { event: CalendarEvent }) {
  const actions = useContext(CalendarTaskActionsContext);
  const task = event.meta?.task;
  if (!task) return null;
  const Icon = task.perDay
    ? task.done
      ? CheckSquare
      : Square
    : task.projected
      ? Repeat
      : task.done
        ? CheckSquare
        : task.pending
          ? Clock
          : Square;

  if (actions?.canTick(event)) {
    const stop = (e: { stopPropagation: () => void; preventDefault: () => void }) => {
      e.stopPropagation();
      e.preventDefault();
    };
    return (
      <span
        role="checkbox"
        tabIndex={0}
        aria-checked={task.done}
        aria-label={task.done ? 'Aufgabe als offen markieren' : 'Aufgabe abhaken'}
        aria-busy={actions.busyId === event.id}
        data-testid="calendar-task-checkbox"
        data-done={task.done ? 'true' : 'false'}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          stop(e);
          if (actions.busyId !== event.id) actions.tick(event);
        }}
        onKeyDown={(e) => {
          if (e.key === ' ' || e.key === 'Enter') {
            stop(e);
            if (actions.busyId !== event.id) actions.tick(event);
          }
        }}
        className="-my-3 mr-1 inline-flex min-h-[44px] min-w-[44px] shrink-0 cursor-pointer items-center justify-center align-middle"
      >
        <Icon
          className={`h-4 w-4 ${task.done ? 'text-emerald-500' : 'text-slate-500'}`}
          data-testid="calendar-task-marker"
        />
      </span>
    );
  }
  return <Icon className="mr-1 inline-block h-3 w-3 shrink-0 align-[-2px]" data-testid="calendar-task-marker" aria-label="Aufgabe" />;
}

/** Extra classes of a task entry: dashed outline, 44px to tap, struck through once done. */
export function taskEntryClass(event: CalendarEvent): string {
  const task = event.meta?.task;
  if (!task) return '';
  return `min-h-[44px] border border-dashed ${task.done ? 'line-through opacity-60' : ''} ${task.projected && !task.perDay ? 'opacity-70' : ''}`;
}