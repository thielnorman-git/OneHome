import { canManageTasks } from '@shared/profilePermissions';
import { useState } from 'react';
import { Check, Pencil, X } from 'lucide-react';
import type { CalendarEvent, FamilyProfile, TodoItem, TodoList } from '@shared/types';
import { formatRecurrenceLabel } from '@shared/taskRules';
import { completeTodoItemApi } from '../../api';
import { useI18n } from '../../i18n';
import { Dialog } from '../ui/Dialog';
import { TaskRecipientDialog } from '../TaskRecipientDialog';

interface CalendarTaskDialogProps {
  event: CalendarEvent;
  item: TodoItem;
  profiles: FamilyProfile[];
  activeProfile?: FamilyProfile | null;
  isAdmin: boolean;
  onTodoListsChanged: (next: TodoList[]) => void;
  /** Continue in the task view, where the editor and deleting live. */
  onOpenTask: (listId: string, itemId: string) => void;
  onClose: () => void;
}

/** A task tapped in the calendar: what it is, tick it off, or continue in the task view. */
export function CalendarTaskDialog({
  event,
  item,
  profiles,
  activeProfile,
  isAdmin,
  onTodoListsChanged,
  onOpenTask,
  onClose,
}: CalendarTaskDialogProps) {
  const { lang, locale } = useI18n();
  const de = lang === 'de';
  const task = event.meta!.task!;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [askRecipient, setAskRecipient] = useState(false);

  const isManager = Boolean(
    isAdmin || activeProfile?.role === 'admin' || activeProfile?.role === 'parent' || profiles.length === 0
  );
  const individual = task.assigneeIds.length > 1 && item.assignmentMode !== 'first_wins';
  const mine = !activeProfile || task.assigneeIds.length === 0 || task.assigneeIds.includes(activeProfile.id);
  const ownShareOpen =
    !individual || (activeProfile != null && mine && !item.completionsByUser?.[activeProfile.id]);
  // Guests only read; parents tick off single shares of "each on their own" tasks in the task view
  const canComplete =
    !task.projected &&
    !task.done &&
    !task.pending &&
    ownShareOpen &&
    (isManager || (Boolean(activeProfile) && mine));

  const complete = async (awardTo?: string | null) => {
    setBusy(true);
    setError('');
    const res = await completeTodoItemApi(task.listId, task.itemId, activeProfile?.id, awardTo).catch(() => null);
    setBusy(false);
    if (!res?.ok) {
      setError(res?.error || (de ? 'Fehler beim Abhaken.' : 'Could not complete task.'));
      return;
    }
    if (res.todoLists) onTodoListsChanged(res.todoLists);
    onClose();
  };

  const names = task.assigneeIds
    .map((id) => profiles.find((p) => p.id === id))
    .map((p) => p?.displayName || p?.name)
    .filter(Boolean)
    .join(', ');
  const date = new Date(event.start).toLocaleDateString(locale, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  });

  if (askRecipient) {
    return (
      <TaskRecipientDialog
        request={{ kind: 'complete', listId: task.listId, item }}
        profiles={profiles}
        assigneeIds={task.assigneeIds}
        onPick={(awardTo) => {
          setAskRecipient(false);
          void complete(awardTo);
        }}
        onClose={() => setAskRecipient(false)}
      />
    );
  }

  return (
    <Dialog
      ariaLabel={de ? 'Aufgabe im Kalender' : 'Task in calendar'}
      onClose={onClose}
      panelClassName="w-full max-w-sm max-h-[calc(100dvh-2rem)] space-y-3 overflow-y-auto rounded-2xl border border-slate-700 bg-slate-900 p-4 shadow-2xl"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-base font-bold break-words text-white">{event.title}</h3>
          <p className="text-xs text-slate-300">
            {date} · {event.sourceName}
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label={de ? 'Schließen' : 'Close'}
          className="inline-flex h-[44px] w-[44px] shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-800 hover:text-white"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
      <ul className="space-y-0.5 text-xs text-slate-300">
        <li>{names || (de ? 'Alle' : 'Everyone')}</li>
        {item.recurrence && item.recurrence !== 'once' && <li>{formatRecurrenceLabel(item, lang)}</li>}
        {(item.points ?? 0) > 0 && <li className="font-mono text-amber-300">+{item.points} Pkt.</li>}
        {task.done && <li className="text-emerald-300">{de ? 'Erledigt' : 'Done'}</li>}
        {task.pending && <li className="text-amber-200">{de ? 'Wartet auf Freigabe' : 'Awaiting approval'}</li>}
        {task.projected && <li>{de ? 'Vorschau einer späteren Wiederholung' : 'Preview of a later repetition'}</li>}
      </ul>
      {error && <p className="text-xs text-rose-200">{error}</p>}
      <div className="flex gap-2">
        <button
          type="button"
          data-testid="calendar-task-open"
          onClick={() => onOpenTask(task.listId, task.itemId)}
          className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-lg border border-slate-700 text-sm font-medium text-slate-200 hover:bg-slate-800"
        >
          <Pencil className="h-4 w-4" />
          {canManageTasks(activeProfile, isAdmin) ? (de ? 'Bearbeiten' : 'Edit') : de ? 'In Aufgaben öffnen' : 'Open in tasks'}
        </button>
        {canComplete && (
          <button
            type="button"
            data-testid="calendar-task-complete"
            disabled={busy}
            onClick={() => {
              if (isManager && profiles.length > 0 && (item.points ?? 0) > 0) setAskRecipient(true);
              else void complete();
            }}
            className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-lg bg-emerald-500 text-sm font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-45"
          >
            <Check className="h-4 w-4" />
            {de ? 'Abhaken' : 'Complete'}
          </button>
        )}
      </div>
    </Dialog>
  );
}
