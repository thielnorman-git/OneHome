import { useState } from 'react';
import type { FamilyProfile, TodoItem } from '@shared/types';
import { useI18n } from '../i18n';

export interface RecipientRequest {
  /** `complete`: a parent ticks the task off. `approve`: a member's hand-in is released. */
  kind: 'complete' | 'approve';
  listId: string;
  item: TodoItem;
  /** Whose share of a multi-member task, when a member was picked on the task itself. */
  shareId?: string;
  /** Who handed in a task that waits for approval. */
  submittedBy?: string;
}

interface TaskRecipientDialogProps {
  request: RecipientRequest;
  profiles: FamilyProfile[];
  assigneeIds: string[];
  /** `null` finishes the task without points. */
  onPick: (profileId: string | null) => void;
  onClose: () => void;
}

/**
 * "Who did it?". Ticking off pays on the first tap; releasing a hand-in shows who handed it in and
 * pays only after the confirm button.
 */
export function TaskRecipientDialog({ request, profiles, assigneeIds, onPick, onClose }: TaskRecipientDialogProps) {
  const { lang } = useI18n();
  const de = lang === 'de';
  const approving = request.kind === 'approve';
  const [selected, setSelected] = useState<string | null>(request.submittedBy ?? null);
  const [withoutPoints, setWithoutPoints] = useState(false);
  const nameOf = (id?: string) => {
    const profile = profiles.find((p) => p.id === id);
    return profile?.displayName || profile?.name;
  };
  const assigned = profiles.filter((p) => assigneeIds.includes(p.id));
  const others = profiles.filter((p) => !assigneeIds.includes(p.id));

  const choose = (id: string | null) => {
    if (!approving) {
      onPick(id);
      return;
    }
    setSelected(id);
    setWithoutPoints(id === null);
  };

  const button = (p: FamilyProfile, highlighted: boolean) => {
    const active = approving && !withoutPoints && selected === p.id;
    return (
      <button
        key={p.id}
        type="button"
        aria-pressed={approving ? active : undefined}
        onClick={() => choose(p.id)}
        className={`inline-flex min-h-[44px] items-center gap-2 rounded-xl border px-3 py-2 text-xs font-semibold transition ${
          active
            ? 'border-emerald-400 bg-emerald-500/25 text-emerald-100 ring-1 ring-emerald-400'
            : highlighted
              ? 'border-cyan-500/60 bg-cyan-500/15 text-cyan-100 hover:bg-cyan-500/25'
              : 'border-slate-800 bg-slate-950 text-slate-300 hover:border-slate-600'
        }`}
      >
        <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: p.color || '#06b6d4' }} />
        <span className="truncate">{p.displayName || p.name}</span>
      </button>
    );
  };

  const title = de ? 'Wer hat es erledigt?' : 'Who did it?';
  const canConfirm = withoutPoints || Boolean(selected);

  return (
    // Modals do not close on a backdrop click
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="max-h-[90vh] w-full max-w-sm space-y-3 overflow-y-auto rounded-3xl border border-slate-700 bg-slate-900 p-5 shadow-2xl"
      >
        <div>
          <h3 className="text-sm font-bold text-white">{title}</h3>
          <p className="text-xs text-slate-400">
            {request.item.title} · +{request.item.points} {de ? 'Pkt.' : 'pts'}
            {request.shareId ? ` · ${de ? 'Anteil von' : 'share of'} ${nameOf(request.shareId) ?? request.shareId}` : ''}
          </p>
          {approving && (
            <p className="mt-1 text-xs text-amber-200">
              {de ? 'Abgehakt von' : 'Ticked off by'}{' '}
              {nameOf(request.submittedBy) ?? request.item.completedByName ?? (de ? 'unbekannt' : 'unknown')}
            </p>
          )}
        </div>

        {assigned.length > 0 && <div className="grid grid-cols-2 gap-2">{assigned.map((p) => button(p, true))}</div>}
        {others.length > 0 && <div className="grid grid-cols-2 gap-2">{others.map((p) => button(p, false))}</div>}
        <button
          type="button"
          aria-pressed={approving ? withoutPoints : undefined}
          onClick={() => choose(null)}
          className={`min-h-[44px] w-full rounded-xl border px-3 py-2 text-xs font-medium transition ${
            approving && withoutPoints
              ? 'border-emerald-400 bg-emerald-500/25 text-emerald-100 ring-1 ring-emerald-400'
              : 'border-slate-800 bg-slate-950 text-slate-400 hover:text-white'
          }`}
        >
          {de ? 'Ohne Punkte' : 'Without points'}
        </button>

        <div className="flex justify-end gap-2 border-t border-slate-800 pt-3">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] rounded-xl border border-slate-700 px-3.5 py-2 text-xs font-medium text-slate-300 hover:bg-slate-800"
          >
            {de ? 'Abbrechen' : 'Cancel'}
          </button>
          {approving && (
            <button
              type="button"
              disabled={!canConfirm}
              onClick={() => onPick(withoutPoints ? null : selected)}
              className="min-h-[44px] rounded-xl bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-45"
            >
              {de ? 'Freigeben' : 'Approve'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
