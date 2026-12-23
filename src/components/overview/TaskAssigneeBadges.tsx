import type { TaskAssignee } from '../../overviewTasks';

/** Profile colour and short name per assignee; without one the task is for everyone. */
export function TaskAssigneeBadges({ assignees, lang }: { assignees: TaskAssignee[]; lang: string }) {
  const shown = assignees.length > 0 ? assignees : [{ id: '', name: lang === 'de' ? 'Alle' : 'Everyone', color: '' }];
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5" data-testid="overview-task-who">
      {shown.map((a) => (
        <span key={a.id} className="inline-flex min-w-0 items-center gap-1 text-[11px] text-slate-300">
          <span
            className={`h-2 w-2 shrink-0 rounded-full ${a.color ? '' : 'border border-slate-500'}`}
            style={a.color ? { backgroundColor: a.color } : undefined}
            aria-hidden
          />
          <span className="truncate">{a.name}</span>
        </span>
      ))}
    </span>
  );
}
