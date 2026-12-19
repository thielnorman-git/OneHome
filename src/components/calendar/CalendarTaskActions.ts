import { createContext } from 'react';
import type { CalendarEvent } from '@shared/types';

/**
 * What a tap on the checkbox of a task entry does. Provided by `CalendarsView`; views without it
 * (and entries the person may not tick) show the plain, inert marker.
 */
export interface CalendarTaskActions {
  /** Whether this entry can be ticked right now by the active profile. */
  canTick: (event: CalendarEvent) => boolean;
  /** Ticks the entry: exactly this day for repeating tasks, otherwise the task. */
  tick: (event: CalendarEvent) => void;
  /** Entry currently being saved. */
  busyId: string | null;
}

export const CalendarTaskActionsContext = createContext<CalendarTaskActions | null>(null);