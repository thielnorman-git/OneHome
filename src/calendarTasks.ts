/** To-do tasks as calendar entries, built in the browser from the already rights-filtered lists. */
import type { CalendarEvent, TodoItem, TodoList } from '@shared/types';
import { isRecurringRecurrence, needsApproval } from '@shared/taskRules';
import { scheduleTaskOccurrences } from './todoSchedule';
import { toLocalDateKey } from './components/calendar/calendarUtils';

export const TASK_SOURCE_ID = 'onehome-tasks';
const TASK_COLOR = '#8b5cf6';

export function taskAssigneeIds(item: TodoItem): string[] {
  if (Array.isArray(item.assignedUserIds) && item.assignedUserIds.length > 0) {
    return Array.from(new Set(item.assignedUserIds.filter(Boolean)));
  }
  return item.assignedToProfileId ? [item.assignedToProfileId] : [];
}

/**
 * All due and repeating tasks within `[startIso, endIso]` as all-day entries, on the same days as in the
 * week and month view of the task module (`scheduleTaskOccurrences`).
 */
export function buildTaskEvents(
  todoLists: TodoList[],
  startIso: string,
  endIso: string,
  todayIso = toLocalDateKey(new Date())
): CalendarEvent[] {
  return todoLists.flatMap((list) =>
    list.items.flatMap((item) => {
      const done = item.done || item.status === 'done';
      // Repeating without points and approval: every day is ticked off on its own (occurrenceDone)
      const perDay = isRecurringRecurrence(item.recurrence) && (item.points ?? 0) <= 0 && !needsApproval(item);
      return scheduleTaskOccurrences(item, startIso, endIso, todayIso).map((occurrence): CalendarEvent => {
        const projected = occurrence.isProjected;
        const finished =
          Boolean(item.occurrenceDone?.[occurrence.date]) ||
          (!projected && (done || Boolean(occurrence.isPastCompletion)));
        return {
          id: `task:${list.id}:${item.id}:${occurrence.date}`,
          sourceId: TASK_SOURCE_ID,
          sourceName: list.name,
          // Not a feed; `meta.entryType` marks these entries
          sourceType: 'caldav',
          title: item.title,
          start: `${occurrence.date}T00:00:00`,
          end: `${occurrence.date}T23:59:00`,
          allDay: true,
          color: TASK_COLOR,
          meta: {
            entryType: 'task',
            task: {
              listId: list.id,
              itemId: item.id,
              done: finished,
              pending: item.status === 'pending_approval' && !projected,
              projected,
              assigneeIds: taskAssigneeIds(item),
              date: occurrence.date,
              perDay,
              recurring: isRecurringRecurrence(item.recurrence),
            },
          },
        };
      });
    })
  );
}

/**
 * A single selected profile sees only the tasks assigned to it (ssignedUserIds / ssignedToProfileId);
 * tasks without any assignee (general family tasks) only show in the view "All" (profileId empty).
 */
export function filterTaskEventsForProfile(events: CalendarEvent[], profileId: string | null | undefined): CalendarEvent[] {
  if (!profileId) return events;
  return events.filter((ev) => (ev.meta?.task?.assigneeIds ?? []).includes(profileId));
}

const prefKey = (profileId: string) => `onehome_calendar_tasks:${profileId || 'device'}`;

/** "Show tasks" in the calendar, remembered per device and profile. On until switched off. */
export function loadShowCalendarTasks(profileId: string): boolean {
  try {
    return localStorage.getItem(prefKey(profileId)) !== '0';
  } catch {
    return true;
  }
}

export function saveShowCalendarTasks(profileId: string, show: boolean): void {
  try {
    localStorage.setItem(prefKey(profileId), show ? '1' : '0');
  } catch {
    // Private mode: the choice then lasts until the reload
  }
}
