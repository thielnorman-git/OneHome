import { Check, RotateCcw } from 'lucide-react';
import type { TodoItem, TodoList, TodoReview } from '@shared/types';
import { useI18n } from '../i18n';

const FEEDBACK_DAYS = 7;

/** A parent's answer to this member from the last days; a hand-in still waiting is none. */
export function recentReview(item: TodoItem, profileId: string): TodoReview | null {
  const review = item.reviews?.[profileId];
  if (!review || review.status === 'submitted') return null;
  return Date.now() - Date.parse(review.at) < FEEDBACK_DAYS * 24 * 60 * 60 * 1000 ? review : null;
}

/** "Rückmeldungen" block of a child: which tasks were approved and which have to be redone. */
export function TaskFeedback({ todoLists, profileId }: { todoLists: TodoList[]; profileId: string }) {
  const { lang } = useI18n();
  const de = lang === 'de';
  const entries = todoLists
    .flatMap((list) => list.items)
    .map((item) => ({ item, review: recentReview(item, profileId) }))
    .filter((e): e is { item: TodoItem; review: TodoReview } => e.review !== null)
    .sort((a, b) => b.review.at.localeCompare(a.review.at));
  if (entries.length === 0) return null;

  return (
    <section data-task-feedback className="np-card space-y-2 rounded-3xl border border-slate-800 p-4">
      <h3 className="text-sm font-bold text-white">{de ? 'Rückmeldungen' : 'Feedback'}</h3>
      {entries.map(({ item, review }) => {
        const approved = review.status === 'approved';
        const when = new Date(review.at).toLocaleString(de ? 'de-DE' : 'en-GB', {
          day: '2-digit',
          month: '2-digit',
          hour: '2-digit',
          minute: '2-digit',
        });
        return (
          <div
            key={item.id}
            data-task-review={review.status}
            className={`flex flex-wrap items-center gap-2 rounded-2xl border px-3 py-2 text-xs ${
              approved
                ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-200'
                : 'border-amber-500/40 bg-amber-500/10 text-amber-200'
            }`}
          >
            {approved ? <Check className="h-3.5 w-3.5" /> : <RotateCcw className="h-3.5 w-3.5" />}
            <span className="min-w-0 flex-1 font-medium">{item.title}</span>
            <span className="font-semibold">
              {approved ? (de ? 'Genehmigt' : 'Approved') : de ? 'Bitte nochmal' : 'Please try again'}
            </span>
            <span className="text-[11px] opacity-80">
              {review.byName} · {when}
            </span>
          </div>
        );
      })}
    </section>
  );
}
