import { useMemo, useState } from 'react';
import {
  Calendar,
  Check,
  ChefHat,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  List,
  Loader2,
  Plus,
  Search,
  Send,
  ShoppingCart,
  Trash2,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import type {
  BringSettings,
  ChefkochRecipe,
  HubData,
  MealCalendarEntry,
  MealDayPlan,
  ShoppingItem,
} from '@shared/types';
import { importChefkochApi, searchChefkochApi, syncBringItemsApi } from '../api';
import {
  addDays,
  atLocalNoon,
  getIsoWeekNumber,
  getWeekDays,
  startOfIsoWeek,
  toLocalDateKey,
} from './calendar/calendarUtils';
import { useI18n } from '../i18n';

interface MealsShoppingViewProps {
  hub: HubData;
  bring?: BringSettings;
  onSaveHub: (next: Partial<HubData>) => Promise<void>;
}

const CATEGORIES: ShoppingItem['category'][] = ['Produce', 'Dairy', 'Pantry', 'Household', 'Other'];

const EMPTY_MEAL: MealCalendarEntry = {
  breakfast: '',
  lunch: '',
  dinner: '',
  ingredients: [],
};

export function MealsShoppingView({ hub, bring, onSaveHub }: MealsShoppingViewProps) {
  const { t, lang, locale } = useI18n();

  // View mode: Calendar (default) vs Weekly Template List
  const [mealViewMode, setMealViewMode] = useState<'calendar' | 'list'>('calendar');
  const [weekAnchor, setWeekAnchor] = useState<Date>(() => atLocalNoon(new Date()));
  const [editingDateKey, setEditingDateKey] = useState<string | null>(null);
  const [dateDraft, setDateDraft] = useState<MealCalendarEntry | null>(null);

  // Weekly list editing state
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [draft, setDraft] = useState<MealDayPlan | null>(null);
  const [newDayName, setNewDayName] = useState('');
  const [showAddDay, setShowAddDay] = useState(false);

  // Chefkoch search & import dialog state
  const [ckQuery, setCkQuery] = useState('');
  const [ckUrl, setCkUrl] = useState('');
  const [ckLoading, setCkLoading] = useState(false);
  const [ckImportingId, setCkImportingId] = useState<string | null>(null);
  const [ckResults, setCkResults] = useState<ChefkochRecipe[]>([]);
  const [ckError, setCkError] = useState<string | null>(null);
  const [ckTargetDate, setCkTargetDate] = useState<string>(() => toLocalDateKey(new Date()));
  const [ckTargetSlot, setCkTargetSlot] = useState<'breakfast' | 'lunch' | 'dinner'>('dinner');
  const [ckAddIngredientsAlso, setCkAddIngredientsAlso] = useState(true);
  const [pendingChefkochRecipe, setPendingChefkochRecipe] = useState<ChefkochRecipe | null>(null);
  const [ckFeedback, setCkFeedback] = useState<string | null>(null);

  // Shopping list & Bring! sync state
  const [newItemName, setNewItemName] = useState('');
  const [newItemQty, setNewItemQty] = useState('');
  const [newItemCat, setNewItemCat] = useState<ShoppingItem['category']>('Produce');
  const [selectedForBring, setSelectedForBring] = useState<Set<string>>(() => new Set());
  const [bringSyncing, setBringSyncing] = useState(false);
  const [bringStatus, setBringStatus] = useState<{ ok: boolean; text: string } | null>(null);

  const mealCalendar = hub.mealCalendar ?? {};
  const weekStart = useMemo(() => startOfIsoWeek(weekAnchor), [weekAnchor]);
  const weekDays = useMemo(() => getWeekDays(weekStart), [weekStart]);
  const kwNumber = getIsoWeekNumber(weekStart);
  const todayKey = toLocalDateKey(new Date());

  const getMealForDate = (date: Date): MealCalendarEntry => {
    const key = toLocalDateKey(date);
    if (mealCalendar[key]) return mealCalendar[key];
    // Fall back gracefully to matching weekday index in weekly template (Mon=0..Sun=6)
    const jsDay = date.getDay();
    const monIdx = jsDay === 0 ? 6 : jsDay - 1;
    const tpl = hub.mealPlan[monIdx];
    if (tpl) {
      return {
        breakfast: tpl.breakfast,
        lunch: tpl.lunch,
        dinner: tpl.dinner,
        ingredients: tpl.ingredients,
        recipeUrl: tpl.recipeUrl,
      };
    }
    return EMPTY_MEAL;
  };

  const saveMealForDate = async (dateKey: string, entry: MealCalendarEntry) => {
    await onSaveHub({
      mealCalendar: {
        ...mealCalendar,
        [dateKey]: entry,
      },
    });
  };

  const clearCalendarSlot = async (date: Date, slot: 'breakfast' | 'lunch' | 'dinner') => {
    const key = toLocalDateKey(date);
    const current = getMealForDate(date);
    await saveMealForDate(key, { ...current, [slot]: '' });
  };

  const deleteCalendarDay = async (date: Date) => {
    const key = toLocalDateKey(date);
    await saveMealForDate(key, { breakfast: '', lunch: '', dinner: '', ingredients: [], recipeUrl: undefined });
    if (editingDateKey === key) {
      setEditingDateKey(null);
      setDateDraft(null);
    }
  };

  const startEditDate = (date: Date) => {
    const key = toLocalDateKey(date);
    const cur = getMealForDate(date);
    setEditingDateKey(key);
    setDateDraft({ ...cur, ingredients: [...cur.ingredients] });
  };

  const saveDateDraft = async () => {
    if (!editingDateKey || !dateDraft) return;
    await saveMealForDate(editingDateKey, dateDraft);
    setEditingDateKey(null);
    setDateDraft(null);
  };

  // Weekly list helpers
  const startEditDay = (idx: number, plan: MealDayPlan) => {
    setEditingIndex(idx);
    setDraft({ ...plan, ingredients: [...plan.ingredients] });
  };

  const saveDayPlan = async () => {
    if (editingIndex === null || !draft) return;
    const nextMealPlan = hub.mealPlan.map((m, i) => (i === editingIndex ? draft : m));
    await onSaveHub({ mealPlan: nextMealPlan });
    setEditingIndex(null);
    setDraft(null);
  };

  const clearMealSlot = async (idx: number, slot: 'breakfast' | 'lunch' | 'dinner') => {
    const nextMealPlan = hub.mealPlan.map((m, i) => (i === idx ? { ...m, [slot]: '' } : m));
    await onSaveHub({ mealPlan: nextMealPlan });
  };

  const clearEntireDay = async (idx: number) => {
    const nextMealPlan = hub.mealPlan.map((m, i) =>
      i === idx ? { ...m, breakfast: '', lunch: '', dinner: '', ingredients: [], recipeUrl: undefined } : m
    );
    await onSaveHub({ mealPlan: nextMealPlan });
  };

  const deleteDayEntry = async (idx: number) => {
    const nextMealPlan = hub.mealPlan.filter((_, i) => i !== idx);
    await onSaveHub({ mealPlan: nextMealPlan });
    if (editingIndex === idx) {
      setEditingIndex(null);
      setDraft(null);
    }
  };

  const handleAddDay = async () => {
    const label = newDayName.trim();
    if (!label) return;
    const next: MealDayPlan = {
      id: `meal-${Date.now()}`,
      day: label,
      breakfast: '',
      lunch: '',
      dinner: '',
      ingredients: [],
    };
    await onSaveHub({ mealPlan: [...hub.mealPlan, next] });
    setNewDayName('');
    setShowAddDay(false);
  };

  const addIngredientsToList = async (ingredients: string[]) => {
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
    if (!additions.length) return;
    await onSaveHub({ shoppingList: [...hub.shoppingList, ...additions] });
    setSelectedForBring((prev) => {
      const next = new Set(prev);
      for (const a of additions) next.add(a.id);
      return next;
    });
  };

  // Chefkoch Search & Assignment Dialog
  const handleChefkochSearch = async () => {
    if (!ckQuery.trim()) return;
    setCkLoading(true);
    setCkError(null);
    setCkFeedback(null);
    try {
      const res = await searchChefkochApi(ckQuery);
      if (!res.ok) {
        setCkError(res.error || 'Chefkoch search failed');
        setCkResults([]);
      } else {
        setCkResults(res.recipes);
        if (res.recipes.length === 0) {
          setCkError(lang === 'de' ? 'Keine Rezepte gefunden.' : 'No recipes found.');
        }
      }
    } finally {
      setCkLoading(false);
    }
  };

  const applyRecipeToCalendarDate = async (
    recipe: ChefkochRecipe,
    dateKey: string,
    slot: 'breakfast' | 'lunch' | 'dinner',
    alsoAddToShopping: boolean
  ) => {
    const parsedDate = new Date(`${dateKey}T12:00:00`);
    const existing = getMealForDate(parsedDate);
    const mergedIngredients = Array.from(new Set([...existing.ingredients, ...recipe.ingredients]));

    await saveMealForDate(dateKey, {
      ...existing,
      [slot]: recipe.title,
      ingredients: mergedIngredients,
      recipeUrl: recipe.url,
    });

    if (alsoAddToShopping && recipe.ingredients.length > 0) {
      await addIngredientsToList(recipe.ingredients);
    }

    const slotLabel =
      slot === 'breakfast'
        ? lang === 'de'
          ? 'Morgens'
          : 'Morning'
        : slot === 'lunch'
          ? lang === 'de'
            ? 'Mittags'
            : 'Noon'
          : lang === 'de'
            ? 'Abends'
            : 'Evening';
    const dayFmt = parsedDate.toLocaleDateString(locale, { weekday: 'short', day: '2-digit', month: '2-digit' });
    setCkFeedback(
      lang === 'de'
        ? `„${recipe.title}“ am ${dayFmt} (${slotLabel}) im Essenskalender gespeichert (${recipe.ingredients.length} Zutaten).`
        : `Saved "${recipe.title}" on ${dayFmt} (${slotLabel}) in meal calendar (${recipe.ingredients.length} ingredients).`
    );
  };

  const handleImportChefkochResult = async (recipe: ChefkochRecipe) => {
    setCkImportingId(recipe.id);
    setCkError(null);
    try {
      const detailed = await importChefkochApi(recipe.id);
      setPendingChefkochRecipe(detailed.ok && detailed.recipe ? detailed.recipe : recipe);
    } finally {
      setCkImportingId(null);
    }
  };

  const handleImportChefkochUrl = async () => {
    if (!ckUrl.trim()) return;
    setCkLoading(true);
    setCkError(null);
    setCkFeedback(null);
    try {
      const res = await importChefkochApi(ckUrl.trim());
      if (!res.ok || !res.recipe) {
        setCkError(res.error || 'Import failed');
      } else {
        setPendingChefkochRecipe(res.recipe);
        setCkUrl('');
      }
    } finally {
      setCkLoading(false);
    }
  };

  // Shopping list handlers
  const addShoppingItem = async () => {
    if (!newItemName.trim()) return;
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

  const uncheckedCount = hub.shoppingList.filter((i) => !i.checked).length;
  const selectedCount = hub.shoppingList.filter((i) => selectedForBring.has(i.id)).length;
  const bringConfigured = Boolean(bring?.email && bring?.password);

  return (
    <div className="space-y-6">
      {/* Chefkoch Search & Recipe Import Card */}
      <section className="np-card space-y-4 rounded-3xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-2xl bg-emerald-500/15 text-emerald-400">
              <ChefHat className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-white">{t('meals.chefkoch.title')}</h2>
              <p className="text-[11px] text-slate-400">
                {lang === 'de'
                  ? 'Rezepte von chefkoch.de suchen oder URL importieren & per Dialog einem Tag zuweisen'
                  : 'Search chefkoch.de or import a URL and assign it to any calendar date & meal time'}
              </p>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-2.5 lg:grid-cols-12">
          <div className="flex gap-2 lg:col-span-7">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-500" />
              <input
                type="text"
                value={ckQuery}
                onChange={(e) => setCkQuery(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && void handleChefkochSearch()}
                placeholder={t('meals.chefkoch.searchPlaceholder')}
                className="w-full rounded-xl border border-slate-800 bg-slate-950 py-2 pr-3 pl-9 text-xs text-white placeholder-slate-500 focus:border-emerald-500/50 focus:outline-none"
              />
            </div>
            <button
              type="button"
              onClick={() => void handleChefkochSearch()}
              disabled={ckLoading || !ckQuery.trim()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
            >
              {ckLoading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Search className="h-3.5 w-3.5" />}
              <span>{t('media.search')}</span>
            </button>
          </div>

          <div className="flex gap-2 lg:col-span-5">
            <input
              type="text"
              value={ckUrl}
              onChange={(e) => setCkUrl(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && void handleImportChefkochUrl()}
              placeholder={t('meals.chefkoch.urlPlaceholder')}
              className="flex-1 rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-200 placeholder-slate-500"
            />
            <button
              type="button"
              onClick={() => void handleImportChefkochUrl()}
              disabled={ckLoading || !ckUrl.trim()}
              className="rounded-xl border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-50"
            >
              {t('meals.chefkoch.importUrl')}
            </button>
          </div>
        </div>

        {ckError && (
          <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
            {ckError}
          </div>
        )}
        {ckFeedback && (
          <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300">
            {ckFeedback}
          </div>
        )}

        {ckResults.length > 0 && (
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
            {ckResults.map((recipe) => (
              <div
                key={recipe.id}
                className="flex flex-col justify-between rounded-2xl border border-slate-800 bg-slate-950/70 p-3"
              >
                <div>
                  {recipe.imageUrl && (
                    <img
                      src={recipe.imageUrl}
                      alt={recipe.title}
                      className="mb-2.5 h-28 w-full rounded-xl object-cover"
                      loading="lazy"
                    />
                  )}
                  <div className="line-clamp-2 text-xs font-semibold text-white">{recipe.title}</div>
                  <div className="mt-1 flex items-center gap-2 text-[10px] text-slate-400">
                    {recipe.prepTime && <span>{recipe.prepTime}</span>}
                    {recipe.rating && <span>★ {recipe.rating}</span>}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={ckImportingId === recipe.id}
                  onClick={() => void handleImportChefkochResult(recipe)}
                  className="mt-3 inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-emerald-500/15 px-3 py-1.5 text-[11px] font-semibold text-emerald-300 hover:bg-emerald-500/25 disabled:opacity-50"
                >
                  {ckImportingId === recipe.id ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <Plus className="h-3 w-3" />
                  )}
                  <span>{t('meals.chefkoch.importBtn')}</span>
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        {/* Left: Meal Plan Calendar & Weekly List */}
        <section className="np-card space-y-4 rounded-3xl p-5 xl:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <UtensilsCrossed className="h-4 w-4 text-amber-400" />
              <h2 className="text-base font-semibold text-white">
                {mealViewMode === 'calendar'
                  ? lang === 'de'
                    ? `Essenskalender · KW ${kwNumber}`
                    : `Meal Calendar · W${kwNumber}`
                  : t('meals.weeklyPlan')}
              </h2>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {mealViewMode === 'calendar' && (
                <div className="flex items-center rounded-xl border border-slate-800 bg-slate-950 p-0.5">
                  <button
                    type="button"
                    onClick={() => setWeekAnchor((d) => addDays(d, -7))}
                    className="rounded-lg p-1 text-slate-300 hover:bg-slate-800"
                  >
                    <ChevronLeft className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setWeekAnchor(atLocalNoon(new Date()))}
                    className="rounded-lg px-2.5 py-1 text-[11px] font-semibold text-slate-200 hover:bg-slate-800"
                  >
                    {lang === 'de' ? 'Heute' : 'Today'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setWeekAnchor((d) => addDays(d, 7))}
                    className="rounded-lg p-1 text-slate-300 hover:bg-slate-800"
                  >
                    <ChevronRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}

              <div className="flex rounded-xl border border-slate-800 bg-slate-950 p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => setMealViewMode('calendar')}
                  className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 font-medium ${
                    mealViewMode === 'calendar' ? 'bg-cyan-500/20 text-cyan-200' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <Calendar className="h-3 w-3" /> {lang === 'de' ? 'Kalender' : 'Calendar'}
                </button>
                <button
                  type="button"
                  onClick={() => setMealViewMode('list')}
                  className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 font-medium ${
                    mealViewMode === 'list' ? 'bg-cyan-500/20 text-cyan-200' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <List className="h-3 w-3" /> {lang === 'de' ? 'Vorlage' : 'Template'}
                </button>
              </div>

              {mealViewMode === 'list' && (
                <button
                  type="button"
                  onClick={() => setShowAddDay((v) => !v)}
                  className="inline-flex items-center gap-1 rounded-xl border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
                >
                  <Plus className="h-3.5 w-3.5" /> {t('meals.addDay')}
                </button>
              )}
            </div>
          </div>

          {mealViewMode === 'calendar' ? (
            <div className="space-y-3">
              {weekDays.map((date) => {
                const dateKey = toLocalDateKey(date);
                const isToday = dateKey === todayKey;
                const entry = getMealForDate(date);
                const isEditing = editingDateKey === dateKey && dateDraft;
                const dayTitle = date.toLocaleDateString(locale, {
                  weekday: 'long',
                  day: '2-digit',
                  month: '2-digit',
                });

                return (
                  <div
                    key={dateKey}
                    className={`rounded-2xl border p-4 transition ${
                      isToday
                        ? 'border-cyan-500/45 bg-cyan-500/[0.06]'
                        : 'border-slate-800/90 bg-slate-950/60'
                    }`}
                  >
                    <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-bold tracking-wide text-cyan-300 capitalize">
                          {dayTitle}
                        </span>
                        {isToday && (
                          <span className="rounded-md bg-cyan-500/20 px-1.5 py-0.5 text-[10px] font-bold text-cyan-200">
                            {lang === 'de' ? 'HEUTE' : 'TODAY'}
                          </span>
                        )}
                        {entry.recipeUrl && (
                          <span className="inline-flex items-center gap-1 rounded-md bg-emerald-500/10 px-1.5 py-0.5 text-[10px] text-emerald-300">
                            Chefkoch <ExternalLink className="h-2.5 w-2.5" />
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        {entry.ingredients.length > 0 && !isEditing && (
                          <button
                            type="button"
                            onClick={() => void addIngredientsToList(entry.ingredients)}
                            className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2 py-1 text-[11px] text-emerald-300 hover:bg-emerald-500/20"
                          >
                            <ShoppingCart className="h-3 w-3" /> {t('meals.addToShopping')}
                          </button>
                        )}
                        {isEditing ? (
                          <>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingDateKey(null);
                                setDateDraft(null);
                              }}
                              className="rounded-lg border border-slate-700 px-2.5 py-1 text-[11px] text-slate-300"
                            >
                              {t('action.cancel')}
                            </button>
                            <button
                              type="button"
                              onClick={() => void saveDateDraft()}
                              className="rounded-lg bg-cyan-500 px-2.5 py-1 text-[11px] font-semibold text-slate-950"
                            >
                              {t('action.save')}
                            </button>
                          </>
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={() => startEditDate(date)}
                              className="rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1 text-[11px] text-slate-300 hover:border-slate-700"
                            >
                              {t('action.edit')}
                            </button>
                            <button
                              type="button"
                              onClick={() => void deleteCalendarDay(date)}
                              className="rounded-lg border border-slate-800 bg-slate-900 p-1 text-slate-400 hover:border-rose-500/40 hover:text-rose-400"
                              title={t('meals.clearDay')}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </>
                        )}
                      </div>
                    </div>

                    {isEditing ? (
                      <div className="space-y-2">
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                          <input
                            type="text"
                            value={dateDraft.breakfast}
                            onChange={(e) => setDateDraft({ ...dateDraft, breakfast: e.target.value })}
                            placeholder={lang === 'de' ? 'Morgens' : 'Breakfast'}
                            className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white"
                          />
                          <input
                            type="text"
                            value={dateDraft.lunch}
                            onChange={(e) => setDateDraft({ ...dateDraft, lunch: e.target.value })}
                            placeholder={lang === 'de' ? 'Mittags' : 'Lunch'}
                            className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white"
                          />
                          <input
                            type="text"
                            value={dateDraft.dinner}
                            onChange={(e) => setDateDraft({ ...dateDraft, dinner: e.target.value })}
                            placeholder={lang === 'de' ? 'Abends' : 'Dinner'}
                            className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white"
                          />
                        </div>
                        <input
                          type="text"
                          value={dateDraft.ingredients.join(', ')}
                          onChange={(e) =>
                            setDateDraft({
                              ...dateDraft,
                              ingredients: e.target.value
                                .split(',')
                                .map((s) => s.trim())
                                .filter(Boolean),
                            })
                          }
                          placeholder={`${t('meals.ingredients')} (comma-separated)`}
                          className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-200"
                        />
                      </div>
                    ) : (
                      <>
                        <div className="grid grid-cols-1 gap-2 text-xs sm:grid-cols-3">
                          {(
                            [
                              { slot: 'breakfast', label: lang === 'de' ? 'Morgens' : 'Morning' },
                              { slot: 'lunch', label: lang === 'de' ? 'Mittags' : 'Noon' },
                              { slot: 'dinner', label: lang === 'de' ? 'Abends' : 'Evening' },
                            ] as const
                          ).map(({ slot, label }) => (
                            <div
                              key={slot}
                              className="group flex items-start justify-between gap-1 rounded-xl bg-slate-900/60 px-2.5 py-2"
                            >
                              <div className="min-w-0">
                                <span className="text-[10px] text-slate-500 uppercase">{label}</span>
                                <div
                                  className={`truncate font-medium ${
                                    slot === 'dinner' ? 'text-white' : 'text-slate-200'
                                  }`}
                                >
                                  {entry[slot] || '—'}
                                </div>
                              </div>
                              {entry[slot] && (
                                <button
                                  type="button"
                                  onClick={() => void clearCalendarSlot(date, slot)}
                                  className="rounded p-0.5 text-slate-600 opacity-0 transition group-hover:opacity-100 hover:text-rose-400"
                                  title={t('action.delete')}
                                >
                                  <X className="h-3 w-3" />
                                </button>
                              )}
                            </div>
                          ))}
                        </div>
                        {entry.ingredients.length > 0 && (
                          <div className="mt-2.5 flex flex-wrap gap-1">
                            {entry.ingredients.map((ing) => (
                              <span key={ing} className="rounded-md bg-slate-800/80 px-2 py-0.5 text-[10px] text-slate-300">
                                {ing}
                              </span>
                            ))}
                          </div>
                        )}
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
            /* Weekly Template List View */
            <>
              {showAddDay && (
                <div className="flex gap-2 rounded-2xl border border-slate-800 bg-slate-950/70 p-3">
                  <input
                    type="text"
                    value={newDayName}
                    onChange={(e) => setNewDayName(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && void handleAddDay()}
                    placeholder={lang === 'de' ? 'z. B. Montag oder Special' : 'e.g. Monday'}
                    className="flex-1 rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-white"
                  />
                  <button
                    type="button"
                    onClick={() => void handleAddDay()}
                    className="rounded-xl bg-cyan-500 px-3.5 py-1.5 text-xs font-semibold text-slate-950"
                  >
                    {t('action.add')}
                  </button>
                </div>
              )}

              <div className="space-y-3">
                {hub.mealPlan.map((plan, idx) => {
                  const isEditing = editingIndex === idx && draft;
                  return (
                    <div key={`${plan.id ?? plan.day}-${idx}`} className="rounded-2xl border border-slate-800/90 bg-slate-950/60 p-4">
                      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-bold tracking-wider text-cyan-300 uppercase">{plan.day}</span>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {plan.ingredients.length > 0 && !isEditing && (
                            <button
                              type="button"
                              onClick={() => void addIngredientsToList(plan.ingredients)}
                              className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2 py-1 text-[11px] text-emerald-300 hover:bg-emerald-500/20"
                            >
                              <ShoppingCart className="h-3 w-3" /> {t('meals.addToShopping')}
                            </button>
                          )}
                          {isEditing ? (
                            <>
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingIndex(null);
                                  setDraft(null);
                                }}
                                className="rounded-lg border border-slate-700 px-2.5 py-1 text-[11px] text-slate-300"
                              >
                                {t('action.cancel')}
                              </button>
                              <button
                                type="button"
                                onClick={() => void saveDayPlan()}
                                className="rounded-lg bg-cyan-500 px-2.5 py-1 text-[11px] font-semibold text-slate-950"
                              >
                                {t('action.save')}
                              </button>
                            </>
                          ) : (
                            <>
                              <button
                                type="button"
                                onClick={() => startEditDay(idx, plan)}
                                className="rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1 text-[11px] text-slate-300 hover:border-slate-700"
                              >
                                {t('action.edit')}
                              </button>
                              <button
                                type="button"
                                onClick={() => void clearEntireDay(idx)}
                                className="rounded-lg border border-slate-800 bg-slate-900 px-2 py-1 text-[11px] text-amber-300"
                              >
                                {t('meals.clearDay')}
                              </button>
                              <button
                                type="button"
                                onClick={() => void deleteDayEntry(idx)}
                                className="rounded-lg border border-slate-800 bg-slate-900 p-1 text-slate-400 hover:text-rose-400"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </>
                          )}
                        </div>
                      </div>

                      {isEditing ? (
                        <div className="space-y-2.5">
                          <input
                            type="text"
                            value={draft.day}
                            onChange={(e) => setDraft({ ...draft, day: e.target.value })}
                            className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs font-semibold text-cyan-200"
                          />
                          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                            <input
                              type="text"
                              value={draft.breakfast}
                              onChange={(e) => setDraft({ ...draft, breakfast: e.target.value })}
                              placeholder={t('meals.breakfast')}
                              className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white"
                            />
                            <input
                              type="text"
                              value={draft.lunch}
                              onChange={(e) => setDraft({ ...draft, lunch: e.target.value })}
                              placeholder={t('meals.lunch')}
                              className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white"
                            />
                            <input
                              type="text"
                              value={draft.dinner}
                              onChange={(e) => setDraft({ ...draft, dinner: e.target.value })}
                              placeholder={t('meals.dinner')}
                              className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white"
                            />
                          </div>
                          <input
                            type="text"
                            value={draft.ingredients.join(', ')}
                            onChange={(e) =>
                              setDraft({
                                ...draft,
                                ingredients: e.target.value
                                  .split(',')
                                  .map((s) => s.trim())
                                  .filter(Boolean),
                              })
                            }
                            placeholder={`${t('meals.ingredients')} (comma-separated)`}
                            className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-200"
                          />
                        </div>
                      ) : (
                        <div className="grid grid-cols-1 gap-2 text-xs sm:grid-cols-3">
                          {(['breakfast', 'lunch', 'dinner'] as const).map((slot) => (
                            <div key={slot} className="group flex items-start justify-between gap-1 rounded-xl bg-slate-900/60 px-2.5 py-2">
                              <div className="min-w-0">
                                <span className="text-[10px] text-slate-500 uppercase">{t(`meals.${slot}`)}</span>
                                <div className={`truncate font-medium ${slot === 'dinner' ? 'text-white' : 'text-slate-200'}`}>
                                  {plan[slot] || '—'}
                                </div>
                              </div>
                              {plan[slot] && (
                                <button
                                  type="button"
                                  onClick={() => void clearMealSlot(idx, slot)}
                                  className="rounded p-0.5 text-slate-600 opacity-0 transition group-hover:opacity-100 hover:text-rose-400"
                                >
                                  <X className="h-3 w-3" />
                                </button>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </section>

        {/* Right: Selectable Shopping List + Bring! Sync */}
        <section className="np-card space-y-4 rounded-3xl p-5 xl:col-span-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ShoppingCart className="h-4 w-4 text-emerald-400" />
              <h2 className="text-base font-semibold text-white">{t('meals.shopping.title')}</h2>
              <span className="rounded-md bg-slate-800 px-2 py-0.5 font-mono text-[11px] text-cyan-300 tabular-nums">
                {uncheckedCount}
              </span>
            </div>
            <div className="flex items-center gap-2 text-xs">
              <button
                type="button"
                onClick={selectedCount > 0 ? () => setSelectedForBring(new Set()) : selectAllUnchecked}
                className="text-cyan-400 hover:underline"
              >
                {selectedCount > 0 ? t('meals.shopping.deselectAll') : t('meals.shopping.selectAll')}
              </button>
              {hub.shoppingList.some((i) => i.checked) && (
                <button
                  type="button"
                  onClick={() => void clearChecked()}
                  className="text-rose-400 hover:underline"
                >
                  {t('meals.shopping.clearChecked')}
                </button>
              )}
            </div>
          </div>

          <div className="rounded-2xl border border-emerald-500/25 bg-emerald-500/5 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs text-slate-300">
                <strong className="text-emerald-300">Bring!</strong> · {selectedCount} {t('meals.shopping.selected')}
                {bring?.listName ? ` → ${bring.listName}` : ''}
              </div>
              <button
                type="button"
                disabled={selectedCount === 0 || bringSyncing}
                onClick={() => void handleSendToBring()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-40"
              >
                {bringSyncing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
                <span>{bringSyncing ? t('meals.shopping.sendingBring') : t('meals.shopping.sendToBring')}</span>
              </button>
            </div>
            {!bringConfigured && (
              <p className="mt-1.5 text-[11px] text-slate-400">{t('meals.shopping.bringConfigHint')}</p>
            )}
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

          <div className="grid grid-cols-12 gap-2">
            <input
              type="text"
              value={newItemName}
              onChange={(e) => setNewItemName(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && void addShoppingItem()}
              placeholder={t('meals.shopping.addItem')}
              className="col-span-6 rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-xs text-white"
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
              className="col-span-4 rounded-xl border border-slate-800 bg-slate-950 px-2 py-2 text-xs text-slate-200"
            >
              {CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => void addShoppingItem()}
              className="col-span-12 inline-flex items-center justify-center gap-1.5 rounded-xl bg-cyan-500 py-2 text-xs font-semibold text-slate-950 hover:bg-cyan-400"
            >
              <Plus className="h-3.5 w-3.5" /> {t('action.add')}
            </button>
          </div>

          <div className="space-y-3">
            {hub.shoppingList.length === 0 ? (
              <p className="rounded-xl border border-dashed border-slate-800 p-6 text-center text-xs text-slate-500">—</p>
            ) : (
              CATEGORIES.map((cat) => {
                const items = hub.shoppingList.filter((i) => i.category === cat);
                if (items.length === 0) return null;
                return (
                  <div key={cat} className="space-y-1.5">
                    <div className="text-[10px] font-semibold tracking-wider text-slate-500 uppercase">{cat}</div>
                    {items.map((item) => {
                      const isSelected = selectedForBring.has(item.id);
                      return (
                        <div
                          key={item.id}
                          className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 transition ${
                            isSelected
                              ? 'border-emerald-500/40 bg-emerald-500/10'
                              : item.checked
                                ? 'border-slate-800/50 bg-slate-950/30 opacity-60'
                                : 'border-slate-800 bg-slate-950/70'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={isSelected}
                            onChange={() => toggleSelectForBring(item.id)}
                            title="Select for Bring!"
                            className="h-3.5 w-3.5 shrink-0 cursor-pointer accent-emerald-500"
                          />
                          <button
                            type="button"
                            onClick={() => void toggleItemChecked(item.id)}
                            className="flex min-w-0 flex-1 items-center gap-2 text-left"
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
                              className={`truncate text-xs font-medium ${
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
                          <button
                            type="button"
                            onClick={() => void deleteItem(item.id)}
                            className="rounded p-1 text-slate-500 hover:text-rose-400"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                );
              })
            )}
          </div>
        </section>
      </div>

      {/* Chefkoch Calendar Date + Meal Slot Assignment Dialog */}
      {pendingChefkochRecipe && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
          onClick={() => setPendingChefkochRecipe(null)}
        >
          <div
            className="w-full max-w-md rounded-3xl border border-slate-700 bg-slate-900 p-6 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-emerald-500/15 text-emerald-400">
                  <ChefHat className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-white">
                    {lang === 'de' ? 'Rezept im Essenskalender eintragen' : 'Add Recipe to Meal Calendar'}
                  </h3>
                  <p className="line-clamp-1 text-xs text-emerald-300">{pendingChefkochRecipe.title}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPendingChefkochRecipe(null)}
                className="rounded-lg p-1 text-slate-400 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 space-y-4">
              <div>
                <label className="mb-1.5 block text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
                  {lang === 'de' ? 'Datum & Wochentag wählen' : 'Select Date & Weekday'}
                </label>
                <input
                  type="date"
                  value={ckTargetDate}
                  onChange={(e) => setCkTargetDate(e.target.value)}
                  className="mb-2 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
                />
                <div className="grid grid-cols-4 gap-1.5">
                  {weekDays.map((d) => {
                    const key = toLocalDateKey(d);
                    return (
                      <button
                        key={key}
                        type="button"
                        onClick={() => setCkTargetDate(key)}
                        className={`rounded-xl border px-2 py-1.5 text-[11px] font-medium transition ${
                          ckTargetDate === key
                            ? 'border-cyan-500/60 bg-cyan-500/15 text-cyan-200'
                            : 'border-slate-800 bg-slate-950 text-slate-300 hover:border-slate-700'
                        }`}
                      >
                        {d.toLocaleDateString(locale, { weekday: 'short', day: '2-digit' })}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <label className="mb-1.5 block text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
                  {lang === 'de' ? 'Tageszeit wählen' : 'Select Meal Time'}
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      { id: 'breakfast', label: lang === 'de' ? 'Morgens' : 'Morning' },
                      { id: 'lunch', label: lang === 'de' ? 'Mittags' : 'Noon' },
                      { id: 'dinner', label: lang === 'de' ? 'Abends' : 'Evening' },
                    ] as const
                  ).map((slot) => (
                    <button
                      key={slot.id}
                      type="button"
                      onClick={() => setCkTargetSlot(slot.id)}
                      className={`rounded-xl border py-2 text-xs font-semibold transition ${
                        ckTargetSlot === slot.id
                          ? 'border-emerald-500/60 bg-emerald-500/20 text-emerald-200'
                          : 'border-slate-800 bg-slate-950 text-slate-300 hover:border-slate-700'
                      }`}
                    >
                      {slot.label}
                    </button>
                  ))}
                </div>
              </div>

              {pendingChefkochRecipe.ingredients.length > 0 && (
                <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-2 text-xs text-slate-300">
                  <input
                    type="checkbox"
                    checked={ckAddIngredientsAlso}
                    onChange={(e) => setCkAddIngredientsAlso(e.target.checked)}
                    className="accent-emerald-500"
                  />
                  <span>
                    {lang === 'de'
                      ? `${pendingChefkochRecipe.ingredients.length} Zutaten auch zur Einkaufsliste hinzufügen`
                      : `Also add ${pendingChefkochRecipe.ingredients.length} ingredients to shopping list`}
                  </span>
                </label>
              )}
            </div>

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingChefkochRecipe(null)}
                className="rounded-xl border border-slate-700 px-3.5 py-2 text-xs text-slate-300 hover:bg-slate-800"
              >
                {t('action.cancel')}
              </button>
              <button
                type="button"
                onClick={async () => {
                  const chosen = pendingChefkochRecipe;
                  setPendingChefkochRecipe(null);
                  await applyRecipeToCalendarDate(chosen, ckTargetDate, ckTargetSlot, ckAddIngredientsAlso);
                }}
                className="rounded-xl bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
              >
                {t('meals.chefkoch.importBtn')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
