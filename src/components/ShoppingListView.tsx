import { useMemo, useState } from 'react';
import {
  BookOpen,
  Calendar,
  Check,
  Edit3,
  Loader2,
  Plus,
  Send,
  ShoppingCart,
  Trash2,
  X,
} from 'lucide-react';
import type { BringSettings, FamilyProfile, HubData, ShoppingItem } from '@shared/types';
import { syncBringItemsApi } from '../api';
import { atLocalNoon, getWeekDays, startOfIsoWeek, toLocalDateKey } from './calendar/calendarUtils';
import { useI18n } from '../i18n';

interface ShoppingListViewProps {
  hub: HubData;
  bring?: BringSettings;
  activeProfile?: FamilyProfile | null;
  onSaveHub: (next: Partial<HubData>) => Promise<void>;
}

const CATEGORIES: ShoppingItem['category'][] = ['Produce', 'Dairy', 'Pantry', 'Household', 'Other'];

const CATEGORY_LABELS_DE: Record<ShoppingItem['category'], string> = {
  Produce: 'Obst & Gemüse',
  Dairy: 'Milchprodukte & Kühlung',
  Pantry: 'Vorrat & Trockenwaren',
  Household: 'Haushalt',
  Other: 'Sonstiges',
};

export function ShoppingListView({ hub, bring, activeProfile, onSaveHub }: ShoppingListViewProps) {
  const { t, lang, locale } = useI18n();
  const [newItemName, setNewItemName] = useState('');
  const [newItemQty, setNewItemQty] = useState('');
  const [newItemCat, setNewItemCat] = useState<ShoppingItem['category']>('Produce');
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editQty, setEditQty] = useState('');
  const [selectedForBring, setSelectedForBring] = useState<Set<string>>(() => new Set());
  const [bringSyncing, setBringSyncing] = useState(false);
  const [bringStatus, setBringStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [importFeedback, setImportFeedback] = useState<string | null>(null);

  const canEdit = !activeProfile || activeProfile.permissions.canEditShopping;
  const savedRecipes = hub.savedRecipes ?? [];
  const mealCalendar = hub.mealCalendar ?? {};

  // Current week planned meals with ingredients for 1-click import
  const weekMealSources = useMemo(() => {
    const days = getWeekDays(startOfIsoWeek(atLocalNoon(new Date())));
    return days
      .map((d) => {
        const key = toLocalDateKey(d);
        const entry = mealCalendar[key];
        const ings = entry?.ingredients ?? [];
        const label = [entry?.breakfast, entry?.lunch, entry?.dinner].filter(Boolean).join(' / ');
        return {
          key,
          dayLabel: d.toLocaleDateString(locale, { weekday: 'short', day: '2-digit', month: '2-digit' }),
          mealLabel: label,
          ingredients: ings,
        };
      })
      .filter((x) => x.ingredients.length > 0);
  }, [mealCalendar, locale]);

  const addIngredientsBatch = async (ingredients: string[], sourceLabel: string) => {
    const existing = new Set(hub.shoppingList.map((i) => i.name.toLowerCase()));
    const additions: ShoppingItem[] = ingredients
      .map((name) => name.trim())
      .filter((name) => name && !existing.has(name.toLowerCase()))
      .map((name, idx) => ({
        id: `shop-${Date.now()}-${idx}`,
        name,
        category: 'Pantry',
        checked: false,
        addedAt: new Date().toISOString(),
      }));
    if (!additions.length) {
      setImportFeedback(
        lang === 'de'
          ? `Alle Zutaten aus „${sourceLabel}“ stehen bereits auf der Liste.`
          : `All ingredients from "${sourceLabel}" are already on the list.`
      );
      return;
    }
    await onSaveHub({ shoppingList: [...hub.shoppingList, ...additions] });
    setSelectedForBring((prev) => {
      const next = new Set(prev);
      for (const a of additions) next.add(a.id);
      return next;
    });
    setImportFeedback(
      lang === 'de'
        ? `${additions.length} Zutat(en) aus „${sourceLabel}“ übernommen & für Bring! markiert.`
        : `Added ${additions.length} ingredient(s) from "${sourceLabel}" & selected for Bring!.`
    );
  };

  const addShoppingItem = async () => {
    if (!newItemName.trim() || !canEdit) return;
    const item: ShoppingItem = {
      id: `shop-${Date.now()}`,
      name: newItemName.trim(),
      quantity: newItemQty.trim() || undefined,
      category: newItemCat,
      checked: false,
      addedAt: new Date().toISOString(),
    };
    await onSaveHub({ shoppingList: [...hub.shoppingList, item] });
    setNewItemName('');
    setNewItemQty('');
  };

  const toggleItemChecked = async (id: string) => {
    await onSaveHub({
      shoppingList: hub.shoppingList.map((i) => (i.id === id ? { ...i, checked: !i.checked } : i)),
    });
  };

  const saveEditItem = async () => {
    if (!editingItemId || !editName.trim()) return;
    await onSaveHub({
      shoppingList: hub.shoppingList.map((i) =>
        i.id === editingItemId
          ? { ...i, name: editName.trim(), quantity: editQty.trim() || undefined }
          : i
      ),
    });
    setEditingItemId(null);
  };

  const deleteItem = async (id: string) => {
    await onSaveHub({ shoppingList: hub.shoppingList.filter((i) => i.id !== id) });
    setSelectedForBring((prev) => {
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
  };

  const clearChecked = async () => {
    await onSaveHub({ shoppingList: hub.shoppingList.filter((i) => !i.checked) });
  };

  const toggleSelectForBring = (id: string) => {
    setSelectedForBring((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selectAllUnchecked = () => {
    setSelectedForBring(new Set(hub.shoppingList.filter((i) => !i.checked).map((i) => i.id)));
  };

  const handleSendToBring = async () => {
    const itemsToSend = hub.shoppingList
      .filter((i) => selectedForBring.has(i.id))
      .map((i) => ({ name: i.name, quantity: i.quantity }));
    if (itemsToSend.length === 0) return;

    setBringSyncing(true);
    setBringStatus(null);
    try {
      const res = await syncBringItemsApi(itemsToSend);
      if (res.ok) {
        setBringStatus({
          ok: true,
          text:
            lang === 'de'
              ? `${res.sentCount} Artikel erfolgreich an Bring! gesendet.`
              : `Sent ${res.sentCount} item(s) to Bring!`,
        });
        setSelectedForBring(new Set());
      } else {
        setBringStatus({ ok: false, text: res.error || 'Bring! sync failed' });
      }
    } finally {
      setBringSyncing(false);
    }
  };

  const uncheckedCount = hub.shoppingList.filter((i) => !i.checked).length;
  const selectedCount = hub.shoppingList.filter((i) => selectedForBring.has(i.id)).length;
  const bringConfigured = Boolean(bring?.email && bring?.password);

  return (
    <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
      {/* Main Shopping List + Bring! Sync */}
      <section className="np-card space-y-4 rounded-3xl p-5 xl:col-span-8">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShoppingCart className="h-5 w-5 text-emerald-400" />
            <h2 className="text-base font-bold text-white">{t('meals.shopping.title')}</h2>
            <span className="rounded-lg bg-slate-800 px-2 py-0.5 font-mono text-xs text-cyan-300 tabular-nums">
              {uncheckedCount} {lang === 'de' ? 'offen' : 'open'}
            </span>
          </div>
          <div className="flex items-center gap-3 text-xs">
            <button
              type="button"
              onClick={selectedCount > 0 ? () => setSelectedForBring(new Set()) : selectAllUnchecked}
              className="text-cyan-400 hover:underline"
            >
              {selectedCount > 0 ? t('meals.shopping.deselectAll') : t('meals.shopping.selectAll')}
            </button>
            {hub.shoppingList.some((i) => i.checked) && canEdit && (
              <button type="button" onClick={() => void clearChecked()} className="text-rose-400 hover:underline">
                {t('meals.shopping.clearChecked')}
              </button>
            )}
          </div>
        </div>

        {/* Bring! Action Bar */}
        <div className="rounded-2xl border border-emerald-500/25 bg-emerald-500/5 p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs text-slate-300">
              <strong className="text-emerald-300">Bring!</strong> · {selectedCount} {t('meals.shopping.selected')}
              {bring?.listName ? ` → ${bring.listName}` : ''}
            </div>
            <button
              type="button"
              disabled={selectedCount === 0 || bringSyncing}
              onClick={() => void handleSendToBring()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-3.5 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-40"
            >
              {bringSyncing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
              <span>{bringSyncing ? t('meals.shopping.sendingBring') : t('meals.shopping.sendToBring')}</span>
            </button>
          </div>
          {!bringConfigured && <p className="mt-1.5 text-[11px] text-slate-400">{t('meals.shopping.bringConfigHint')}</p>}
          {bringStatus && (
            <div
              className={`mt-2 rounded-lg px-2.5 py-1.5 text-[11px] ${
                bringStatus.ok ? 'bg-emerald-500/15 text-emerald-300' : 'bg-rose-500/15 text-rose-300'
              }`}
            >
              {bringStatus.text}
            </div>
          )}
        </div>

        {/* Add Item Row */}
        {canEdit && (
          <div className="grid grid-cols-12 gap-2">
            <input
              type="text"
              value={newItemName}
              onChange={(e) => setNewItemName(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && void addShoppingItem()}
              placeholder={t('meals.shopping.addItem')}
              className="col-span-6 rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-xs text-white sm:col-span-5"
            />
            <input
              type="text"
              value={newItemQty}
              onChange={(e) => setNewItemQty(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && void addShoppingItem()}
              placeholder={t('meals.shopping.qty')}
              className="col-span-2 rounded-xl border border-slate-800 bg-slate-950 px-2 py-2 text-xs text-white"
            />
            <select
              value={newItemCat}
              onChange={(e) => setNewItemCat(e.target.value as ShoppingItem['category'])}
              className="col-span-4 rounded-xl border border-slate-800 bg-slate-950 px-2 py-2 text-xs text-slate-200 sm:col-span-3"
            >
              {CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {lang === 'de' ? CATEGORY_LABELS_DE[c] : c}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => void addShoppingItem()}
              className="col-span-12 inline-flex items-center justify-center gap-1 rounded-xl bg-cyan-500 py-2 text-xs font-semibold text-slate-950 hover:bg-cyan-400 sm:col-span-2"
            >
              <Plus className="h-3.5 w-3.5" /> {t('action.add')}
            </button>
          </div>
        )}

        {/* Categorized Checklist */}
        <div className="space-y-4">
          {hub.shoppingList.length === 0 ? (
            <p className="rounded-2xl border border-dashed border-slate-800 p-8 text-center text-xs text-slate-500">
              {lang === 'de' ? 'Einkaufsliste ist leer.' : 'Shopping list is empty.'}
            </p>
          ) : (
            CATEGORIES.map((cat) => {
              const items = hub.shoppingList.filter((i) => i.category === cat);
              if (items.length === 0) return null;
              return (
                <div key={cat} className="space-y-1.5">
                  <div className="text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
                    {lang === 'de' ? CATEGORY_LABELS_DE[cat] : cat}
                  </div>
                  {items.map((item) => {
                    const isSelected = selectedForBring.has(item.id);
                    const isEditing = editingItemId === item.id;
                    return (
                      <div
                        key={item.id}
                        className={`flex items-center justify-between gap-2 rounded-2xl border px-3.5 py-2.5 transition ${
                          isSelected
                            ? 'border-emerald-500/40 bg-emerald-500/10'
                            : item.checked
                              ? 'border-slate-800/50 bg-slate-950/30 opacity-60'
                              : 'border-slate-800 bg-slate-950/70'
                        }`}
                      >
                        {isEditing ? (
                          <div className="flex w-full items-center gap-2">
                            <input
                              type="text"
                              value={editName}
                              onChange={(e) => setEditName(e.target.value)}
                              onKeyDown={(e) => e.key === 'Enter' && void saveEditItem()}
                              className="flex-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-xs text-white"
                            />
                            <input
                              type="text"
                              value={editQty}
                              onChange={(e) => setEditQty(e.target.value)}
                              placeholder={t('meals.shopping.qty')}
                              className="w-20 rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-white"
                            />
                            <button
                              type="button"
                              onClick={() => void saveEditItem()}
                              className="rounded-lg bg-cyan-500 px-2.5 py-1 text-xs font-semibold text-slate-950"
                            >
                              {t('action.save')}
                            </button>
                            <button type="button" onClick={() => setEditingItemId(null)} className="text-slate-400">
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        ) : (
                          <>
                            <input
                              type="checkbox"
                              checked={isSelected}
                              onChange={() => toggleSelectForBring(item.id)}
                              title="Bring!"
                              className="h-3.5 w-3.5 shrink-0 cursor-pointer accent-emerald-500"
                            />
                            <button
                              type="button"
                              onClick={() => void toggleItemChecked(item.id)}
                              className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                            >
                              <span
                                className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
                                  item.checked
                                    ? 'border-cyan-500 bg-cyan-500 text-slate-950'
                                    : 'border-slate-600'
                                }`}
                              >
                                {item.checked && <Check className="h-2.5 w-2.5" />}
                              </span>
                              <span
                                className={`truncate text-sm font-medium ${
                                  item.checked ? 'text-slate-500 line-through' : 'text-slate-100'
                                }`}
                              >
                                {item.name}
                              </span>
                              {item.quantity && (
                                <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
                                  {item.quantity}
                                </span>
                              )}
                            </button>
                            {canEdit && (
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingItemId(item.id);
                                    setEditName(item.name);
                                    setEditQty(item.quantity ?? '');
                                  }}
                                  className="rounded p-1 text-slate-500 hover:text-cyan-300"
                                >
                                  <Edit3 className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void deleteItem(item.id)}
                                  className="rounded p-1 text-slate-500 hover:text-rose-400"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            )}
                          </>
                        )}
                      </div>
                    );
                  })}
                </div>
              );
            })
          )}
        </div>
      </section>

      {/* Right: Quick Ingredient Import from Meal Plan & Saved Recipes */}
      <aside className="np-card space-y-5 rounded-3xl p-5 xl:col-span-4">
        <div>
          <h3 className="text-sm font-bold text-white">
            {lang === 'de' ? 'Zutaten übernehmen' : 'Import Ingredients'}
          </h3>
          <p className="mt-0.5 text-[11px] text-slate-400">
            {lang === 'de'
              ? '1-Klick-Übernahme aus deinem Essensplan & Rezeptbuch direkt in die Einkaufsliste.'
              : 'One-click import from your meal calendar & recipe book into your shopping list.'}
          </p>
        </div>

        {importFeedback && (
          <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200">
            {importFeedback}
          </div>
        )}

        {/* From Meal Calendar */}
        <div className="space-y-2">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold tracking-wider text-cyan-300 uppercase">
            <Calendar className="h-3.5 w-3.5" />
            <span>{lang === 'de' ? 'Aus aktuellem Essenskalender' : 'From Current Meal Calendar'}</span>
          </div>
          {weekMealSources.length === 0 ? (
            <p className="text-xs text-slate-500">
              {lang === 'de' ? 'Keine Zutaten diese Woche geplant.' : 'No ingredients planned this week.'}
            </p>
          ) : (
            weekMealSources.map((src) => (
              <div key={src.key} className="flex items-center justify-between gap-2 rounded-2xl border border-slate-800 bg-slate-950/70 p-3">
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-white">{src.dayLabel}</div>
                  <div className="truncate text-[11px] text-slate-400">{src.mealLabel || `${src.ingredients.length} Zutaten`}</div>
                </div>
                <button
                  type="button"
                  onClick={() => void addIngredientsBatch(src.ingredients, src.dayLabel)}
                  className="shrink-0 rounded-xl bg-emerald-500/15 px-2.5 py-1.5 text-[11px] font-semibold text-emerald-300 hover:bg-emerald-500/25"
                >
                  + {src.ingredients.length}
                </button>
              </div>
            ))
          )}
        </div>

        {/* From Saved Recipe Book */}
        <div className="space-y-2 border-t border-slate-800 pt-4">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold tracking-wider text-amber-300 uppercase">
            <BookOpen className="h-3.5 w-3.5" />
            <span>{lang === 'de' ? 'Aus dem Rezeptbuch' : 'From Recipe Book'}</span>
          </div>
          {savedRecipes.filter((r) => r.ingredients.length > 0).length === 0 ? (
            <p className="text-xs text-slate-500">—</p>
          ) : (
            savedRecipes
              .filter((r) => r.ingredients.length > 0)
              .slice(0, 8)
              .map((rec, i) => (
                <div key={rec.id ?? i} className="flex items-center justify-between gap-2 rounded-2xl border border-slate-800 bg-slate-950/70 p-3">
                  <div className="min-w-0">
                    <div className="truncate text-xs font-semibold text-white">{rec.title}</div>
                    <div className="text-[10px] text-slate-400">
                      {rec.ingredients.length} {t('meals.ingredients')}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void addIngredientsBatch(rec.ingredients, rec.title)}
                    className="shrink-0 rounded-xl bg-cyan-500/15 px-2.5 py-1.5 text-[11px] font-semibold text-cyan-200 hover:bg-cyan-500/25"
                  >
                    + {rec.ingredients.length}
                  </button>
                </div>
              ))
          )}
        </div>
      </aside>
    </div>
  );
}
