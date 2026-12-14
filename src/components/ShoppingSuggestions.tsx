import { useCallback, useEffect, useState } from 'react';
import { Check, Lightbulb, X } from 'lucide-react';
import type { FamilyProfile, ShoppingItem, ShoppingSuggestion, ShoppingSuggestionDecision } from '@shared/types';
import { canReviewShoppingSuggestions, canSuggestShopping } from '@shared/profilePermissions';
import {
  approveShoppingSuggestionApi,
  createShoppingSuggestionApi,
  deleteShoppingSuggestionApi,
  fetchShoppingSuggestionsApi,
  SHOPPING_SUGGESTIONS_CHANGED_EVENT,
  type ShoppingSuggestionsResponse,
} from '../api';
import { useI18n } from '../i18n';

const REFRESH_MS = 30_000;
const INPUT = 'min-h-[44px] rounded-[2px] border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs text-white';

interface Props {
  activeProfile?: FamilyProfile | null;
  isAdmin: boolean;
  /** The household list after an approval (already saved by the server). */
  onShoppingSynced: (shoppingList: ShoppingItem[]) => void;
}

/** Children suggest items and see their own; parents and admins approve or reject all of them. */
export function ShoppingSuggestions({ activeProfile, isAdmin, onShoppingSynced }: Props) {
  const { lang } = useI18n();
  const de = lang === 'de';
  const reviewer = canReviewShoppingSuggestions(activeProfile, isAdmin);
  const suggester = !reviewer && canSuggestShopping(activeProfile);
  const enabled = reviewer || suggester;
  const viewerKey = `${activeProfile?.id ?? ''}:${isAdmin}`;

  const [loaded, setLoaded] = useState<{
    viewer: string;
    list: ShoppingSuggestion[];
    decisions: ShoppingSuggestionDecision[];
  }>({ viewer: '', list: [], decisions: [] });
  const [drafts, setDrafts] = useState<Record<string, { name: string; quantity: string }>>({});
  const [name, setName] = useState('');
  const [quantity, setQuantity] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  // Never show what was loaded for the previous user of this screen
  const suggestions = loaded.viewer === viewerKey ? loaded.list : [];
  const decisions = suggester && loaded.viewer === viewerKey ? loaded.decisions : [];
  const takeOver = useCallback(
    (res: ShoppingSuggestionsResponse) => {
      if (res.suggestions) {
        setLoaded({ viewer: viewerKey, list: res.suggestions, decisions: res.decisions ?? [] });
      }
    },
    [viewerKey]
  );
  const failureText = de ? 'Vorschläge sind gerade nicht erreichbar.' : 'Suggestions are not reachable right now.';

  /** Runs a request, takes over its list and shows its error. */
  const run = useCallback(
    async (request: () => Promise<ShoppingSuggestionsResponse>) => {
      try {
        const res = await request();
        takeOver(res);
        setError(res.ok ? '' : res.error || failureText);
        return res;
      } catch {
        setError(failureText);
        return null;
      }
    },
    [takeOver, failureText]
  );

  useEffect(() => {
    if (!enabled) return;
    void run(fetchShoppingSuggestionsApi);
    const timer = window.setInterval(() => void run(fetchShoppingSuggestionsApi), REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [enabled, run]);

  // Changes made outside this box (catalog tiles). Takes over the list only, so a shown error stays.
  useEffect(() => {
    if (!enabled) return;
    const reload = async () => {
      const res = await fetchShoppingSuggestionsApi().catch(() => null);
      if (res) takeOver(res);
    };
    const onChanged = () => void reload();
    window.addEventListener(SHOPPING_SUGGESTIONS_CHANGED_EVENT, onChanged);
    return () => window.removeEventListener(SHOPPING_SUGGESTIONS_CHANGED_EVENT, onChanged);
  }, [enabled, takeOver]);

  const act = async (request: () => Promise<ShoppingSuggestionsResponse>) => {
    setBusy(true);
    const res = await run(request);
    // Somebody else may have decided or withdrawn meanwhile
    if (res && !res.ok && !res.suggestions) {
      const current = await fetchShoppingSuggestionsApi().catch(() => null);
      if (current) takeOver(current);
    }
    setBusy(false);
    return res;
  };

  const suggest = async () => {
    if (!name.trim() || busy) return;
    const res = await act(() => createShoppingSuggestionApi(name.trim(), quantity.trim() || undefined));
    if (res?.ok) {
      setName('');
      setQuantity('');
    }
  };

  const approve = async (s: ShoppingSuggestion) => {
    const draft = drafts[s.id] ?? { name: s.name, quantity: s.quantity ?? '' };
    const res = await act(() => approveShoppingSuggestionApi(s.id, draft.name, draft.quantity));
    if (res?.shoppingList) onShoppingSynced(res.shoppingList);
    if (res?.bring && !res.bring.ok) {
      setError(
        de
          ? `Auf der Liste, aber noch nicht in Bring!: ${res.bring.error ?? 'Abgleich fehlgeschlagen'}`
          : `On the list, but not in Bring! yet: ${res.bring.error ?? 'sync failed'}`
      );
    }
  };

  // Parents and admins only see the box when there is something to decide or to report
  if (!enabled || (reviewer && !suggestions.length && !error)) return null;

  return (
    <div data-shopping-suggestions className="space-y-2 rounded-[2px] border border-amber-400/50 bg-amber-400/10 p-3.5">
      <div className="flex items-center gap-2 text-xs font-semibold text-amber-300">
        <Lightbulb className="h-4 w-4" />
        <span>
          {reviewer
            ? `${de ? 'Vorschläge der Kinder' : "Children's suggestions"} (${suggestions.length})`
            : de
              ? 'Deine Vorschläge (Eltern geben sie frei)'
              : 'Your suggestions (parents approve them)'}
        </span>
      </div>

      {suggester && (
        <div className="flex flex-wrap gap-2">
          <input
            type="text"
            value={name}
            maxLength={80}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && void suggest()}
            placeholder={de ? 'Was wünschst du dir?' : 'What would you like?'}
            aria-label={de ? 'Artikel vorschlagen' : 'Suggest an item'}
            className={`${INPUT} min-w-[140px] flex-1`}
          />
          <input
            type="text"
            value={quantity}
            maxLength={40}
            onChange={(e) => setQuantity(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && void suggest()}
            placeholder={de ? 'Menge' : 'Quantity'}
            className={`${INPUT} w-24`}
          />
          <button
            type="button"
            disabled={!name.trim() || busy}
            onClick={() => void suggest()}
            className="min-h-[44px] rounded-[2px] bg-amber-400 px-3.5 text-xs font-semibold text-zinc-950 disabled:opacity-40"
          >
            {de ? 'Vorschlagen' : 'Suggest'}
          </button>
        </div>
      )}

      {suggestions.map((s) => {
        const draft = drafts[s.id] ?? { name: s.name, quantity: s.quantity ?? '' };
        const when = new Date(s.createdAt).toLocaleString(de ? 'de-DE' : 'en-GB', {
          day: '2-digit',
          month: '2-digit',
          hour: '2-digit',
          minute: '2-digit',
        });
        return (
          <div
            key={s.id}
            data-suggestion={s.name}
            className="flex flex-wrap items-center gap-2 rounded-[2px] border border-dashed border-amber-400/40 bg-zinc-950/70 px-3 py-2"
          >
            {reviewer ? (
              <>
                <input
                  type="text"
                  value={draft.name}
                  maxLength={80}
                  onChange={(e) => setDrafts((d) => ({ ...d, [s.id]: { ...draft, name: e.target.value } }))}
                  aria-label={de ? 'Artikel' : 'Item'}
                  className={`${INPUT} min-w-[120px] flex-1`}
                />
                <input
                  type="text"
                  value={draft.quantity}
                  maxLength={40}
                  onChange={(e) => setDrafts((d) => ({ ...d, [s.id]: { ...draft, quantity: e.target.value } }))}
                  aria-label={de ? 'Menge' : 'Quantity'}
                  placeholder={de ? 'Menge' : 'Quantity'}
                  className={`${INPUT} w-24`}
                />
                <span className="text-[11px] text-zinc-400">
                  {s.profileName} · {when}
                </span>
                <div className="ml-auto flex gap-1.5">
                  <button
                    type="button"
                    disabled={busy || !draft.name.trim()}
                    onClick={() => void approve(s)}
                    className="inline-flex min-h-[44px] items-center gap-1 rounded-[2px] bg-emerald-400 px-3 text-xs font-semibold text-zinc-950 disabled:opacity-40"
                  >
                    <Check className="h-3.5 w-3.5" />
                    {de ? 'Freigeben' : 'Approve'}
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void act(() => deleteShoppingSuggestionApi(s.id))}
                    className="inline-flex min-h-[44px] items-center gap-1 rounded-[2px] border border-rose-500/40 px-3 text-xs font-medium text-rose-300 disabled:opacity-40"
                  >
                    <X className="h-3.5 w-3.5" />
                    {de ? 'Ablehnen' : 'Reject'}
                  </button>
                </div>
              </>
            ) : (
              <>
                <span className="rounded-[2px] bg-amber-400/20 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300 uppercase">
                  {de ? 'Vorschlag' : 'Suggestion'}
                </span>
                <span className="min-w-0 flex-1 truncate text-sm text-zinc-100">
                  {s.name}
                  {s.quantity && <span className="ml-1.5 text-xs text-zinc-400">({s.quantity})</span>}
                </span>
                <span className="text-[11px] text-zinc-500">{when}</span>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void act(() => deleteShoppingSuggestionApi(s.id))}
                  aria-label={de ? `Vorschlag „${s.name}“ zurückziehen` : `Withdraw suggestion "${s.name}"`}
                  className="flex min-h-[44px] min-w-[44px] items-center justify-center text-zinc-500 hover:text-rose-400"
                >
                  <X className="h-4 w-4" />
                </button>
              </>
            )}
          </div>
        );
      })}

      {decisions.length > 0 && (
        <div className="space-y-1.5 border-t border-amber-400/30 pt-2">
          <div className="text-[11px] font-semibold text-zinc-300">{de ? 'Entschieden' : 'Decided'}</div>
          {decisions.map((d) => (
            <div
              key={d.id}
              data-decision={d.name}
              className="flex flex-wrap items-center gap-2 rounded-[2px] border border-zinc-800 bg-zinc-950/70 px-3 py-2"
            >
              <span
                className={`rounded-[2px] px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                  d.status === 'approved' ? 'bg-emerald-400/20 text-emerald-300' : 'bg-rose-500/20 text-rose-300'
                }`}
              >
                {d.status === 'approved' ? (de ? 'Genehmigt' : 'Approved') : de ? 'Abgelehnt' : 'Rejected'}
              </span>
              <span className="min-w-0 flex-1 truncate text-sm text-zinc-100">
                {d.name}
                {d.listedAs && <span className="ml-1.5 text-xs text-zinc-400">→ {d.listedAs}</span>}
              </span>
              <span className="text-[11px] text-zinc-500">
                {d.byName} ·{' '}
                {new Date(d.at).toLocaleDateString(de ? 'de-DE' : 'en-GB', { day: '2-digit', month: '2-digit' })}
              </span>
            </div>
          ))}
        </div>
      )}

      {error && (
        <div role="alert" className="rounded-[2px] bg-rose-500/15 px-2.5 py-1.5 text-[11px] text-rose-300">
          {error}
        </div>
      )}
    </div>
  );
}
