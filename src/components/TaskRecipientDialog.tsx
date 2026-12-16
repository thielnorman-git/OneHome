import { useState } from 'react';
import { Check } from 'lucide-react';
import type { FamilyProfile, TodoItem } from '@shared/types';
import { useI18n } from '../i18n';
import { Modal } from './Modal';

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

  const button = (p: FamilyProfile) => {
    const active = approving && !withoutPoints && selected === p.id;
    const name = p.displayName || p.name;
    return (
      <button
        key={p.id}
        type="button"
        aria-pressed={approving ? active : undefined}
        onClick={() => choose(p.id)}
        className={`flex min-h-[52px] items-center gap-2.5 rounded-2xl border px-3 text-left text-sm font-semibold transition ${
          active
            ? 'border-emerald-400 bg-emerald-500/20 text-white ring-1 ring-emerald-400'
            : 'border-slate-700 bg-slate-950 text-slate-200 hover:border-cyan-500/60'
        }`}
      >
        <span
          aria-hidden="true"
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-bold text-slate-950"
          style={{ backgroundColor: p.color || '#06b6d4' }}
        >
          {active ? <Check className="h-4 w-4" /> : p.avatar || name.slice(0, 1).toUpperCase()}
        </span>
        <span className="min-w-0 truncate">{name}</span>
      </button>
    );
  };

  const group = (label: string, members: FamilyProfile[]) =>
    members.length > 0 && (
      <div className="space-y-1.5">
        <div className="text-[10px] font-semibold tracking-wider text-slate-400 uppercase">{label}</div>
        <div className="grid grid-cols-2 gap-2">{members.map(button)}</div>
      </div>
    );

  const title = de ? 'Wer hat es erledigt?' : 'Who did it?';
  const canConfirm = withoutPoints || Boolean(selected);

  return (
    <Modal label={title} onClose={onClose}>
      <div className="flex items-start justify-between gap-3 border-b border-slate-800 p-4">
        <div className="min-w-0">
          <h3 className="text-base font-bold text-white">{title}</h3>
          <p className="truncate text-xs text-slate-300">
            {request.item.title}
            {request.shareId ? ` · ${de ? 'Anteil von' : 'share of'} ${nameOf(request.shareId) ?? request.shareId}` : ''}
          </p>
          {approving && (
            <p className="mt-0.5 text-xs text-amber-200">
              {de ? 'Abgehakt von' : 'Ticked off by'}{' '}
              {nameOf(request.submittedBy) ?? request.item.completedByName ?? (de ? 'unbekannt' : 'unknown')}
            </p>
          )}
        </div>
        <span className="shrink-0 rounded-full border border-amber-500/40 bg-amber-500/15 px-2.5 py-1 font-mono text-xs font-bold text-amber-200">
          +{request.item.points} {de ? 'Pkt.' : 'pts'}
        </span>
      </div>

      <div className="space-y-3 overflow-y-auto p-4">
        {group(de ? 'Zugewiesen' : 'Assigned', assigned)}
        {group(assigned.length > 0 ? (de ? 'Weitere' : 'Others') : de ? 'Familie' : 'Family', others)}
        <button
          type="button"
          aria-pressed={approving ? withoutPoints : undefined}
          onClick={() => choose(null)}
          className={`min-h-[44px] w-full rounded-2xl border border-dashed px-3 text-xs font-medium transition ${
            approving && withoutPoints
              ? 'border-emerald-400 bg-emerald-500/20 text-white'
              : 'border-slate-700 text-slate-300 hover:text-white'
          }`}
        >
          {de ? 'Ohne Punkte' : 'Without points'}
        </button>
      </div>

      <div className="flex gap-2 border-t border-slate-800 p-3">
        <button
          type="button"
          onClick={onClose}
          className="min-h-[44px] flex-1 rounded-xl border border-slate-700 text-sm font-medium text-slate-300 hover:bg-slate-800"
        >
          {de ? 'Abbrechen' : 'Cancel'}
        </button>
        {approving && (
          <button
            type="button"
            disabled={!canConfirm}
            onClick={() => onPick(withoutPoints ? null : selected)}
            className="min-h-[44px] flex-1 rounded-xl bg-emerald-500 text-sm font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-45"
          >
            {de ? 'Freigeben' : 'Approve'}
          </button>
        )}
      </div>
    </Modal>
  );
}
