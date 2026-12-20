/** On which days a task appears in the week, month and main calendar (logic lives in `shared/todoSchedule.ts`). */
import { toLocalDateKey } from './components/calendar/calendarUtils';
import { scheduleTaskOccurrences as scheduleShared, type ScheduledOccurrence } from '@shared/todoSchedule';
import type { TodoItem } from '@shared/types';

export { hasOwnSchedule, type ScheduledOccurrence } from '@shared/todoSchedule';

/** An empty result for the whole range of a task without due date and schedule means "any day". */
export function scheduleTaskOccurrences(
  item: TodoItem,
  startIso: string,
  endIso: string,
  todayIso: string
): ScheduledOccurrence[] {
  return scheduleShared(item, startIso, endIso, todayIso, toLocalDateKey);
}
