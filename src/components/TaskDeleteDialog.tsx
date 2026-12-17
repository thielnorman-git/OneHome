import { useState } from 'react';
import { Trash2 } from 'lucide-react';
import type { TodoItem } from '@shared/types';
import { formatRecurrenceLabel, isRecurringRecurrence } from '@shared/taskRules';
import { useI18n } from '../i18n';
import { Dialog } from './ui/Dialog';

interface TaskDeleteDialogProps {
  item: TodoItem;
  onConfirm: () => Promise<void>;
  onClose: () => void;
}

/** "Really delete?" for one task. A recurring task is one entry, so deleting it ends the whole series. */
export function TaskDeleteDialog({ item, onConfirm, onClose }: TaskDeleteDialogProps) {
  const { lang } = useI18n();
  const de = lang === 'de';
  const [busy, setBusy] = useState(false);
  const title = de ? 'Aufgabe löschen?' : 'Delete task?';
  // Bonus tasks repeat on demand, so they are a series for the person deleting them, too
  const series = isRecurringRecurrence(item.recurrence) || item.recurrence === 'bonus';

  return (
    <Dialog
      role="alertdialog"
      ariaLabel={title}
      onClose={onClose}
      panelClassName="w-full max-w-sm max-h-[calc(100dvh-2rem)] space-y-3 overflow-y-auto rounded-2xl border border-slate-700 bg-slate-900 p-4 shadow-2xl"
    >
      <h3 className="text-base font-bold text-white">{title}</h3>
      <p className="text-sm break-words text-slate-200">{item.title}</p>
      {series && (
        <p className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
          {de
            ? `Wiederkehrende Aufgabe (${formatRecurrenceLabel(item, lang)}): Die ganze Serie wird gelöscht, auch alle künftigen Termine.`
            : `Recurring task (${formatRecurrenceLabel(item, lang)}): the whole series is deleted, including all future dates.`}
        </p>
      )}
      <p className="text-xs text-slate-400">
        {de ? 'Bereits gutgeschriebene Punkte bleiben erhalten.' : 'Points already awarded are kept.'}
      </p>
      <div className="flex gap-2 pt-1">
        <button
          type="button"
          onClick={onClose}
          className="min-h-[44px] flex-1 rounded-lg border border-slate-700 text-sm font-medium text-slate-300 hover:bg-slate-800"
        >
          {de ? 'Abbrechen' : 'Cancel'}
        </button>
        <button
          type="button"
          data-testid="todo-delete-confirm"
          disabled={busy}
          onClick={() => {
            setBusy(true);
            void onConfirm().finally(() => setBusy(false));
          }}
          className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-lg border border-rose-500/50 bg-rose-500/20 text-sm font-semibold text-rose-200 hover:bg-rose-500/30 disabled:opacity-45"
        >
          <Trash2 className="h-4 w-4" />
          {de ? 'Löschen' : 'Delete'}
        </button>
      </div>
    </Dialog>
  );
}
