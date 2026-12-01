import { useMemo, useState } from 'react';
import {
  BookOpen,
  Calendar,
  ChefHat,
  ChevronLeft,
  ChevronRight,
  Clock,
  Edit3,
  Heart,
  List,
  Loader2,
  Plus,
  Search,
  Send,
  ShoppingCart,
  Trash2,
  Users,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import type {
  BringSettings,
  ChefkochRecipe,
  FamilyProfile,
  HubData,
  MealCalendarEntry,
  MealDayPlan,
  MealRecipe,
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

interface MealsRecipesViewProps {
  hub: HubData;
  bring?: BringSettings;
  activeProfile?: FamilyProfile | null;
  onSaveHub: (next: Partial<HubData>) => Promise<void>;
  onOpenShoppingList?: () => void;
}

const EMPTY_MEAL: MealCalendarEntry = {
  breakfast: '',
  lunch: '',
  dinner: '',
  ingredients: [],
};

export function MealsRecipesView({
  hub,
  activeProfile,
  onSaveHub,
  onOpenShoppingList,
}: MealsRecipesViewProps) {
  const { t, lang, locale } = useI18n();

  // Top sub-tabs inside "Essen & Rezepte": Calendar / Recipes (Own + Chefkoch) / Weekly Template
  const [subTab, setSubTab] = useState<'calendar' | 'recipes' | 'template'>('calendar');
  const [weekAnchor, setWeekAnchor] = useState<Date>(() => atLocalNoon(new Date()));
  const [editingDateKey, setEditingDateKey] = useState<string | null>(null);
  const [dateDraft, setDateDraft] = useState<MealCalendarEntry | null>(null);

  // Weekly template editing
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [draft, setDraft] = useState<MealDayPlan | null>(null);
  const [newDayName, setNewDayName] = useState('');
  const [showAddDay, setShowAddDay] = useState(false);

  // Own Recipe Book state
  const [recipeSearch, setRecipeSearch] = useState('');
  const [showNewRecipeForm, setShowNewRecipeForm] = useState(false);
  const [newRecipe, setNewRecipe] = useState<MealRecipe>({
    title: '',
    ingredients: [],
    instructions: '',
    servings: '4',
    prepTime: '30 min',
  });
  const [newRecipeIngText, setNewRecipeIngText] = useState('');

  // Chefkoch search & assignment dialog
  const [ckQuery, setCkQuery] = useState('');
  const [ckUrl, setCkUrl] = useState('');
  const [ckLoading, setCkLoading] = useState(false);
  const [ckImportingId, setCkImportingId] = useState<string | null>(null);
  const [ckResults, setCkResults] = useState<ChefkochRecipe[]>([]);
  const [ckError, setCkError] = useState<string | null>(null);
  const [ckTargetDate, setCkTargetDate] = useState<string>(() => toLocalDateKey(new Date()));
  const [ckTargetSlot, setCkTargetSlot] = useState<'breakfast' | 'lunch' | 'dinner'>('dinner');
  const [ckAddIngredientsAlso, setCkAddIngredientsAlso] = useState(true);
  const [ckSaveToBook, setCkSaveToBook] = useState(true);
  const [pendingAssignRecipe, setPendingAssignRecipe] = useState<MealRecipe | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  // Recipe & Cooking Instructions Modal
  const [activeRecipeModal, setActiveRecipeModal] = useState<{
    mode: 'calendar' | 'template' | 'book';
    dateKey?: string;
    dayIndex?: number;
    dayLabel: string;
    slot?: 'breakfast' | 'lunch' | 'dinner';
    recipe: MealRecipe;
  } | null>(null);
  const [editingRecipeInModal, setEditingRecipeInModal] = useState(false);
  const [recipeDraft, setRecipeDraft] = useState<MealRecipe | null>(null);
  const [recipeSelectedIngs, setRecipeSelectedIngs] = useState<Set<string>>(() => new Set());
  const [recipeActionMsg, setRecipeActionMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [recipeBringSending, setRecipeBringSending] = useState(false);

  const mealCalendar = hub.mealCalendar ?? {};
  const savedRecipes = hub.savedRecipes ?? [];
  const familyProfiles = hub.familyProfiles ?? [];
  const weekStart = useMemo(() => startOfIsoWeek(weekAnchor), [weekAnchor]);
  const weekDays = useMemo(() => getWeekDays(weekStart), [weekStart]);
  const kwNumber = getIsoWeekNumber(weekStart);
  const todayKey = toLocalDateKey(new Date());

  const canEditMeals = !activeProfile || activeProfile.permissions.canEditMeals;

  const getMealForDate = (date: Date): MealCalendarEntry => {
    const key = toLocalDateKey(date);
    if (mealCalendar[key]) return mealCalendar[key];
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
        recipes: tpl.recipes,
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

  const addIngredientsToShoppingList = async (ingredients: string[]) => {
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
      return 0;
    }
    await onSaveHub({ shoppingList: [...hub.shoppingList, ...additions] });
    return additions.length;
  };

  const saveRecipeToBook = async (recipe: MealRecipe) => {
    const id = recipe.id || `rec-${Date.now()}`;
    const exists = savedRecipes.some(
      (r) => r.id === id || r.title.toLowerCase() === recipe.title.trim().toLowerCase()
    );
    const next = exists
      ? savedRecipes.map((r) =>
          r.id === id || r.title.toLowerCase() === recipe.title.trim().toLowerCase()
            ? { ...recipe, id: r.id || id }
            : r
        )
      : [{ ...recipe, id, createdByProfileId: activeProfile?.id }, ...savedRecipes];
    await onSaveHub({ savedRecipes: next });
  };

  const deleteSavedRecipe = async (id: string) => {
    await onSaveHub({ savedRecipes: savedRecipes.filter((r) => r.id !== id) });
    if (activeRecipeModal?.mode === 'book' && activeRecipeModal.recipe.id === id) {
      setActiveRecipeModal(null);
    }
  };

  const handleCreateOwnRecipe = async () => {
    if (!newRecipe.title.trim()) return;
    const ings = newRecipeIngText
      .split(/\r?\n|,/)
      .map((s) => s.trim())
      .filter(Boolean);
    const created: MealRecipe = {
      ...newRecipe,
      id: `rec-${Date.now()}`,
      title: newRecipe.title.trim(),
      ingredients: ings,
      createdByProfileId: activeProfile?.id,
    };
    await onSaveHub({ savedRecipes: [created, ...savedRecipes] });
    setNewRecipe({ title: '', ingredients: [], instructions: '', servings: '4', prepTime: '30 min' });
    setNewRecipeIngText('');
    setShowNewRecipeForm(false);
    setFeedback(
      lang === 'de'
        ? `Eigenes Rezept „${created.title}“ gespeichert.`
        : `Saved custom recipe "${created.title}".`
    );
  };

  const clearCalendarSlot = async (date: Date, slot: 'breakfast' | 'lunch' | 'dinner') => {
    const key = toLocalDateKey(date);
    const current = getMealForDate(date);
    const nextRecipes = { ...(current.recipes ?? {}) };
    delete nextRecipes[slot];
    await saveMealForDate(key, { ...current, [slot]: '', recipes: nextRecipes });
  };

  const deleteCalendarDay = async (date: Date) => {
    const key = toLocalDateKey(date);
    await saveMealForDate(key, {
      breakfast: '',
      lunch: '',
      dinner: '',
      ingredients: [],
      recipeUrl: undefined,
      recipes: {},
    });
    if (editingDateKey === key) {
      setEditingDateKey(null);
      setDateDraft(null);
    }
  };

  const openMealRecipeModal = (params: {
    mode: 'calendar' | 'template' | 'book';
    dateKey?: string;
    dayIndex?: number;
    dayLabel: string;
    slot?: 'breakfast' | 'lunch' | 'dinner';
    title: string;
    existingRecipe?: MealRecipe;
    fallbackIngredients: string[];
    fallbackUrl?: string;
  }) => {
    // Also match saved recipe book by title if slot doesn't have an embedded recipe yet
    const bookMatch =
      !params.existingRecipe && params.title
        ? savedRecipes.find((r) => r.title.toLowerCase() === params.title.trim().toLowerCase())
        : undefined;

    const base = params.existingRecipe ?? bookMatch;
    const recipe: MealRecipe = base
      ? {
          ...base,
          title: base.title || params.title,
          ingredients: [...base.ingredients],
        }
      : {
          title: params.title,
          ingredients: [...params.fallbackIngredients],
          instructions: '',
          url: params.fallbackUrl,
        };

    setActiveRecipeModal({
      mode: params.mode,
      dateKey: params.dateKey,
      dayIndex: params.dayIndex,
      dayLabel: params.dayLabel,
      slot: params.slot,
      recipe,
    });
    setRecipeDraft(recipe);
    setEditingRecipeInModal(!recipe.instructions && !recipe.title);
    setRecipeSelectedIngs(new Set(recipe.ingredients));
    setRecipeActionMsg(null);
  };

  const saveActiveRecipeModal = async (nextRecipe: MealRecipe) => {
    if (!activeRecipeModal) return;
    if (activeRecipeModal.mode === 'book') {
      await saveRecipeToBook(nextRecipe);
    } else if (activeRecipeModal.mode === 'calendar' && activeRecipeModal.dateKey && activeRecipeModal.slot) {
      const parsed = new Date(`${activeRecipeModal.dateKey}T12:00:00`);
      const cur = getMealForDate(parsed);
      const mergedIngs = Array.from(new Set([...cur.ingredients, ...nextRecipe.ingredients]));
      await saveMealForDate(activeRecipeModal.dateKey, {
        ...cur,
        [activeRecipeModal.slot]: nextRecipe.title,
        ingredients: mergedIngs,
        recipeUrl: nextRecipe.url || cur.recipeUrl,
        recipes: {
          ...(cur.recipes ?? {}),
          [activeRecipeModal.slot]: nextRecipe,
        },
      });
    } else if (activeRecipeModal.mode === 'template' && activeRecipeModal.dayIndex !== undefined && activeRecipeModal.slot) {
      const nextPlan = hub.mealPlan.map((m, i) => {
        if (i !== activeRecipeModal.dayIndex) return m;
        return {
          ...m,
          [activeRecipeModal.slot!]: nextRecipe.title,
          ingredients: Array.from(new Set([...m.ingredients, ...nextRecipe.ingredients])),
          recipeUrl: nextRecipe.url || m.recipeUrl,
          recipes: {
            ...(m.recipes ?? {}),
            [activeRecipeModal.slot!]: nextRecipe,
          },
        };
      });
      await onSaveHub({ mealPlan: nextPlan });
    }
    setActiveRecipeModal({ ...activeRecipeModal, recipe: nextRecipe });
    setRecipeDraft(nextRecipe);
    setRecipeSelectedIngs(new Set(nextRecipe.ingredients));
    setEditingRecipeInModal(false);
  };

  const handleSendRecipeIngredientsToBring = async () => {
    const items = Array.from(recipeSelectedIngs)
      .map((s) => s.trim())
      .filter(Boolean)
      .map((name) => ({ name }));
    if (!items.length) return;
    setRecipeBringSending(true);
    setRecipeActionMsg(null);
    try {
      const res = await syncBringItemsApi(items);
      setRecipeActionMsg({
        ok: res.ok,
        text: res.ok
          ? lang === 'de'
            ? `${res.sentCount} Zutaten direkt an Bring! gesendet.`
            : `Sent ${res.sentCount} ingredients to Bring!`
          : res.error || 'Bring! sync failed',
      });
    } finally {
      setRecipeBringSending(false);
    }
  };

  // Chefkoch Search & Import
  const handleChefkochSearch = async () => {
    if (!ckQuery.trim()) return;
    setCkLoading(true);
    setCkError(null);
    setFeedback(null);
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
    recipe: MealRecipe,
    dateKey: string,
    slot: 'breakfast' | 'lunch' | 'dinner',
    alsoAddToShopping: boolean,
    alsoSaveToBook: boolean
  ) => {
    const parsedDate = new Date(`${dateKey}T12:00:00`);
    const existing = getMealForDate(parsedDate);
    const mergedIngredients = Array.from(new Set([...existing.ingredients, ...recipe.ingredients]));

    await saveMealForDate(dateKey, {
      ...existing,
      [slot]: recipe.title,
      ingredients: mergedIngredients,
      recipeUrl: recipe.url || existing.recipeUrl,
      requestedByProfileId: activeProfile?.id ?? existing.requestedByProfileId,
      recipes: {
        ...(existing.recipes ?? {}),
        [slot]: recipe,
      },
    });

    if (alsoSaveToBook) {
      await saveRecipeToBook(recipe);
    }
    if (alsoAddToShopping && recipe.ingredients.length > 0) {
      await addIngredientsToShoppingList(recipe.ingredients);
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
    setFeedback(
      lang === 'de'
        ? `„${recipe.title}“ am ${dayFmt} (${slotLabel}) im Essenskalender eingetragen.`
        : `Added "${recipe.title}" on ${dayFmt} (${slotLabel}) to meal calendar.`
    );
  };

  const handlePickChefkochResult = async (recipe: ChefkochRecipe) => {
    setCkImportingId(recipe.id);
    setCkError(null);
    try {
      const detailed = await importChefkochApi(recipe.id);
      const src = detailed.ok && detailed.recipe ? detailed.recipe : recipe;
      setPendingAssignRecipe({
        id: `ck-${src.id}`,
        title: src.title,
        ingredients: src.ingredients,
        instructions: src.instructions || '',
        servings: src.servings,
        prepTime: src.prepTime,
        url: src.url,
        imageUrl: src.imageUrl,
      });
    } finally {
      setCkImportingId(null);
    }
  };

  const handleImportChefkochUrl = async () => {
    if (!ckUrl.trim()) return;
    setCkLoading(true);
    setCkError(null);
    try {
      const res = await importChefkochApi(ckUrl.trim());
      if (!res.ok || !res.recipe) {
        setCkError(res.error || 'Import failed');
      } else {
        setPendingAssignRecipe({
          id: `ck-${res.recipe.id}`,
          title: res.recipe.title,
          ingredients: res.recipe.ingredients,
          instructions: res.recipe.instructions || '',
          servings: res.recipe.servings,
          prepTime: res.recipe.prepTime,
          url: res.recipe.url,
          imageUrl: res.recipe.imageUrl,
        });
        setCkUrl('');
      }
    } finally {
      setCkLoading(false);
    }
  };

  // Profile meal wishes across family
  const allMealWishes = useMemo(() => {
    const relevant = activeProfile ? [activeProfile] : familyProfiles;
    return relevant.flatMap((p) =>
      (p.mealWishes ?? []).map((wish) => ({
        wish,
        profileName: p.displayName || p.name,
        avatar: p.avatar || p.initials || (p.displayName || p.name).slice(0, 2).toUpperCase(),
        color: p.color,
      }))
    );
  }, [activeProfile, familyProfiles]);

  const filteredSavedRecipes = useMemo(() => {
    const q = recipeSearch.trim().toLowerCase();
    if (!q) return savedRecipes;
    return savedRecipes.filter((r) =>
      `${r.title} ${r.ingredients.join(' ')} ${r.instructions}`.toLowerCase().includes(q)
    );
  }, [savedRecipes, recipeSearch]);

  return (
    <div className="space-y-5">
      {/* Top Sub-Navigation Bar for "Essen & Rezepte" */}
      <div className="np-card flex flex-wrap items-center justify-between gap-3 rounded-3xl p-3.5">
        <div className="flex flex-wrap gap-1.5">
          {(
            [
              { id: 'calendar', icon: Calendar, label: lang === 'de' ? 'Essenskalender' : 'Meal Calendar' },
              { id: 'recipes', icon: BookOpen, label: `${lang === 'de' ? 'Rezepte & Chefkoch' : 'Recipes & Chefkoch'} (${savedRecipes.length})` },
              { id: 'template', icon: List, label: lang === 'de' ? 'Wochenvorlage' : 'Weekly Template' },
            ] as const
          ).map(({ id, icon: Icon, label }) => (
            <button
              key={id}
              type="button"
              onClick={() => setSubTab(id)}
              className={`inline-flex items-center gap-1.5 rounded-2xl px-3.5 py-2 text-xs font-semibold transition ${
                subTab === id
                  ? 'bg-cyan-500/15 text-cyan-200 ring-1 ring-cyan-500/40'
                  : 'text-slate-300 hover:bg-slate-800/80'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{label}</span>
            </button>
          ))}
        </div>

        {onOpenShoppingList && (
          <button
            type="button"
            onClick={onOpenShoppingList}
            className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-3 py-1.5 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/20"
          >
            <ShoppingCart className="h-3.5 w-3.5" />
            <span>
              {t('nav.shopping')} ({hub.shoppingList.filter((i) => !i.checked).length})
            </span>
          </button>
        )}
      </div>

      {feedback && (
        <div className="flex items-center justify-between rounded-2xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-200">
          <span>{feedback}</span>
          <button type="button" onClick={() => setFeedback(null)} className="text-emerald-300 hover:text-white">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Family Meal Wishes Strip (linked to Family Profiles) */}
      {allMealWishes.length > 0 && (
        <div className="np-card flex flex-wrap items-center gap-2 rounded-3xl p-3.5">
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-rose-300">
            <Heart className="h-3.5 w-3.5" />
            {lang === 'de' ? 'Essenswünsche:' : 'Meal Wishes:'}
          </span>
          {allMealWishes.map((w, i) => (
            <button
              key={`${w.profileName}-${w.wish}-${i}`}
              type="button"
              onClick={() => {
                const match = savedRecipes.find((r) => r.title.toLowerCase() === w.wish.toLowerCase());
                setPendingAssignRecipe(
                  match ?? {
                    title: w.wish,
                    ingredients: [],
                    instructions: '',
                  }
                );
              }}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-800 bg-slate-950/70 px-2.5 py-1 text-xs text-slate-200 transition hover:border-cyan-500/40"
              title={lang === 'de' ? 'Klicken zum Einplanen' : 'Click to schedule'}
            >
              <span>{w.avatar}</span>
              <span className="font-medium">{w.wish}</span>
              <span className="text-[10px] text-slate-500">({w.profileName})</span>
            </button>
          ))}
        </div>
      )}

      {/* ── SUB-TAB 1: MEAL CALENDAR ────────────────────────────────────────── */}
      {subTab === 'calendar' && (
        <section className="np-card space-y-4 rounded-3xl p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <UtensilsCrossed className="h-4 w-4 text-amber-400" />
              <h2 className="text-base font-semibold text-white">
                {lang === 'de' ? `Essenskalender · KW ${kwNumber}` : `Meal Calendar · W${kwNumber}`}
              </h2>
              <span className="text-[11px] text-slate-400">
                ({lang === 'de' ? 'Klick auf Mahlzeit öffnet Kochanleitung' : 'Click any meal for recipe & instructions'})
              </span>
            </div>

            <div className="flex items-center rounded-xl border border-slate-800 bg-slate-950 p-0.5">
              <button
                type="button"
                onClick={() => setWeekAnchor((d) => addDays(d, -7))}
                className="rounded-lg p-1.5 text-slate-300 hover:bg-slate-800"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => setWeekAnchor(atLocalNoon(new Date()))}
                className="rounded-lg px-3 py-1 text-xs font-semibold text-slate-200 hover:bg-slate-800"
              >
                {lang === 'de' ? 'Heute' : 'Today'}
              </button>
              <button
                type="button"
                onClick={() => setWeekAnchor((d) => addDays(d, 7))}
                className="rounded-lg p-1.5 text-slate-300 hover:bg-slate-800"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
            {weekDays.map((date) => {
              const dateKey = toLocalDateKey(date);
              const isToday = dateKey === todayKey;
              const entry = getMealForDate(date);
              const isEditing = editingDateKey === dateKey && dateDraft;
              const requester = entry.requestedByProfileId
                ? familyProfiles.find((p) => p.id === entry.requestedByProfileId)
                : null;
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
                      <span className="text-xs font-bold tracking-wide text-cyan-300 capitalize">{dayTitle}</span>
                      {isToday && (
                        <span className="rounded-md bg-cyan-500/20 px-1.5 py-0.5 text-[10px] font-bold text-cyan-200">
                          {lang === 'de' ? 'HEUTE' : 'TODAY'}
                        </span>
                      )}
                      {requester && (
                        <span className="rounded-md bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300">
                          {requester.avatar} {requester.name}
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      {entry.ingredients.length > 0 && !isEditing && (
                        <button
                          type="button"
                          onClick={async () => {
                            const count = await addIngredientsToShoppingList(entry.ingredients);
                            setFeedback(
                              lang === 'de'
                                ? `${count} neue Zutat(en) auf die Einkaufsliste gesetzt.`
                                : `Added ${count} new ingredient(s) to Shopping List.`
                            );
                          }}
                          className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2 py-1 text-[11px] text-emerald-300 hover:bg-emerald-500/20"
                        >
                          <ShoppingCart className="h-3 w-3" /> + {lang === 'de' ? 'Einkaufsliste' : 'Shopping'}
                        </button>
                      )}
                      {canEditMeals &&
                        (isEditing ? (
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
                              onClick={async () => {
                                if (!editingDateKey || !dateDraft) return;
                                await saveMealForDate(editingDateKey, dateDraft);
                                setEditingDateKey(null);
                                setDateDraft(null);
                              }}
                              className="rounded-lg bg-cyan-500 px-2.5 py-1 text-[11px] font-semibold text-slate-950"
                            >
                              {t('action.save')}
                            </button>
                          </>
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingDateKey(dateKey);
                                setDateDraft({ ...entry, ingredients: [...entry.ingredients] });
                              }}
                              className="rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1 text-[11px] text-slate-300 hover:border-slate-700"
                            >
                              {t('action.edit')}
                            </button>
                            <button
                              type="button"
                              onClick={() => void deleteCalendarDay(date)}
                              className="rounded-lg border border-slate-800 bg-slate-900 p-1 text-slate-400 hover:border-rose-500/40 hover:text-rose-400"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </>
                        ))}
                    </div>
                  </div>

                  {isEditing ? (
                    <div className="space-y-2">
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                        <input
                          type="text"
                          value={dateDraft.breakfast}
                          onChange={(e) => setDateDraft({ ...dateDraft, breakfast: e.target.value })}
                          placeholder={lang === 'de' ? 'Morgens' : 'Morning'}
                          className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white"
                        />
                        <input
                          type="text"
                          value={dateDraft.lunch}
                          onChange={(e) => setDateDraft({ ...dateDraft, lunch: e.target.value })}
                          placeholder={lang === 'de' ? 'Mittags' : 'Noon'}
                          className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white"
                        />
                        <input
                          type="text"
                          value={dateDraft.dinner}
                          onChange={(e) => setDateDraft({ ...dateDraft, dinner: e.target.value })}
                          placeholder={lang === 'de' ? 'Abends' : 'Evening'}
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
                          className="group flex items-start justify-between gap-1 rounded-xl border border-transparent bg-slate-900/60 px-2.5 py-2 transition hover:border-emerald-500/40"
                        >
                          <button
                            type="button"
                            onClick={() =>
                              openMealRecipeModal({
                                mode: 'calendar',
                                dateKey,
                                dayLabel: dayTitle,
                                slot,
                                title: entry[slot] || '',
                                existingRecipe: entry.recipes?.[slot],
                                fallbackIngredients: entry.ingredients,
                                fallbackUrl: entry.recipeUrl,
                              })
                            }
                            className="min-w-0 flex-1 text-left"
                          >
                            <div className="flex items-center gap-1">
                              <span className="text-[10px] text-slate-500 uppercase">{label}</span>
                              {entry.recipes?.[slot]?.instructions && (
                                <BookOpen className="h-2.5 w-2.5 text-emerald-400" />
                              )}
                            </div>
                            <div className={`truncate font-medium ${slot === 'dinner' ? 'text-white' : 'text-slate-200'}`}>
                              {entry[slot] || '—'}
                            </div>
                          </button>
                          {canEditMeals && entry[slot] && (
                            <button
                              type="button"
                              onClick={() => void clearCalendarSlot(date, slot)}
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
        </section>
      )}

      {/* ── SUB-TAB 2: RECIPES (CHEFKOCH IMPORT + OWN RECIPE BOOK) ──────────── */}
      {subTab === 'recipes' && (
        <div className="space-y-6">
          {/* Chefkoch Search & URL Import */}
          <section className="np-card space-y-4 rounded-3xl p-5">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-2xl bg-emerald-500/15 text-emerald-400">
                <ChefHat className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-sm font-semibold text-white">{t('meals.chefkoch.title')}</h2>
                <p className="text-[11px] text-slate-400">
                  {lang === 'de'
                    ? 'Chefkoch.de durchsuchen oder URL importieren (inkl. Zutaten & Kochanleitung)'
                    : 'Search chefkoch.de or import URL (incl. ingredients & cooking instructions)'}
                </p>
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
                    className="w-full rounded-xl border border-slate-800 bg-slate-950 py-2 pr-3 pl-9 text-xs text-white placeholder-slate-500"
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

            {ckResults.length > 0 && (
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
                {ckResults.map((recipe) => (
                  <div key={recipe.id} className="flex flex-col justify-between rounded-2xl border border-slate-800 bg-slate-950/70 p-3">
                    <div>
                      {recipe.imageUrl && (
                        <img src={recipe.imageUrl} alt={recipe.title} className="mb-2.5 h-28 w-full rounded-xl object-cover" loading="lazy" />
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
                      onClick={() => void handlePickChefkochResult(recipe)}
                      className="mt-3 inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-emerald-500/15 px-3 py-1.5 text-[11px] font-semibold text-emerald-300 hover:bg-emerald-500/25 disabled:opacity-50"
                    >
                      {ckImportingId === recipe.id ? <Loader2 className="h-3 w-3 animate-spin" /> : <Plus className="h-3 w-3" />}
                      <span>{t('meals.chefkoch.importBtn')}</span>
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Own Saved Recipe Book */}
          <section className="np-card space-y-4 rounded-3xl p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <BookOpen className="h-4 w-4 text-cyan-400" />
                <h2 className="text-base font-semibold text-white">
                  {lang === 'de' ? 'Rezeptbuch (Eigene & importierte Rezepte)' : 'Recipe Book (Custom & Imported)'}
                </h2>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={recipeSearch}
                  onChange={(e) => setRecipeSearch(e.target.value)}
                  placeholder={lang === 'de' ? 'Rezepte filtern…' : 'Filter recipes…'}
                  className="rounded-xl border border-slate-800 bg-slate-950 px-3 py-1.5 text-xs text-white"
                />
                {canEditMeals && (
                  <button
                    type="button"
                    onClick={() => setShowNewRecipeForm((v) => !v)}
                    className="inline-flex items-center gap-1 rounded-xl bg-cyan-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-cyan-400"
                  >
                    <Plus className="h-3.5 w-3.5" /> {lang === 'de' ? 'Eigenes Rezept' : 'New Recipe'}
                  </button>
                )}
              </div>
            </div>

            {showNewRecipeForm && (
              <div className="space-y-3 rounded-2xl border border-cyan-500/35 bg-slate-950/80 p-4">
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  <input
                    type="text"
                    value={newRecipe.title}
                    onChange={(e) => setNewRecipe({ ...newRecipe, title: e.target.value })}
                    placeholder={lang === 'de' ? 'Rezeptname…' : 'Recipe title…'}
                    className="rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-white"
                  />
                  <input
                    type="text"
                    value={newRecipe.prepTime ?? ''}
                    onChange={(e) => setNewRecipe({ ...newRecipe, prepTime: e.target.value })}
                    placeholder={lang === 'de' ? 'Zeit (z. B. 30 min)' : 'Prep time'}
                    className="rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-white"
                  />
                  <input
                    type="text"
                    value={newRecipe.servings ?? ''}
                    onChange={(e) => setNewRecipe({ ...newRecipe, servings: e.target.value })}
                    placeholder={lang === 'de' ? 'Portionen (z. B. 4)' : 'Servings'}
                    className="rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-white"
                  />
                </div>
                <textarea
                  rows={3}
                  value={newRecipeIngText}
                  onChange={(e) => setNewRecipeIngText(e.target.value)}
                  placeholder={lang === 'de' ? 'Zutaten (eine pro Zeile oder kommagetrennt)…' : 'Ingredients (one per line)…'}
                  className="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-white"
                />
                <textarea
                  rows={4}
                  value={newRecipe.instructions}
                  onChange={(e) => setNewRecipe({ ...newRecipe, instructions: e.target.value })}
                  placeholder={lang === 'de' ? 'Kochanleitung / Zubereitung…' : 'Cooking instructions…'}
                  className="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-white"
                />
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowNewRecipeForm(false)}
                    className="rounded-xl border border-slate-700 px-3 py-1.5 text-xs text-slate-300"
                  >
                    {t('action.cancel')}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleCreateOwnRecipe()}
                    className="rounded-xl bg-cyan-500 px-4 py-1.5 text-xs font-semibold text-slate-950"
                  >
                    {t('action.save')}
                  </button>
                </div>
              </div>
            )}

            {filteredSavedRecipes.length === 0 ? (
              <p className="rounded-2xl border border-dashed border-slate-800 p-8 text-center text-xs text-slate-500">
                {lang === 'de' ? 'Noch keine Rezepte im Rezeptbuch.' : 'No recipes in your recipe book yet.'}
              </p>
            ) : (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {filteredSavedRecipes.map((rec, i) => (
                  <div
                    key={rec.id ?? `${rec.title}-${i}`}
                    className="flex flex-col justify-between rounded-2xl border border-slate-800 bg-slate-950/70 p-4"
                  >
                    <div>
                      {rec.imageUrl && (
                        <img src={rec.imageUrl} alt={rec.title} className="mb-3 h-32 w-full rounded-xl object-cover" loading="lazy" />
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          openMealRecipeModal({
                            mode: 'book',
                            dayLabel: lang === 'de' ? 'Rezeptbuch' : 'Recipe Book',
                            title: rec.title,
                            existingRecipe: rec,
                            fallbackIngredients: rec.ingredients,
                            fallbackUrl: rec.url,
                          })
                        }
                        className="text-left text-sm font-bold text-white hover:text-cyan-300"
                      >
                        {rec.title}
                      </button>
                      <div className="mt-1 flex flex-wrap gap-2 text-[10px] text-slate-400">
                        {rec.prepTime && <span>⏱ {rec.prepTime}</span>}
                        {rec.servings && <span>👥 {rec.servings}</span>}
                        <span>🥕 {rec.ingredients.length} {t('meals.ingredients')}</span>
                      </div>
                    </div>

                    <div className="mt-3 flex items-center justify-between gap-1.5 border-t border-slate-800/80 pt-3">
                      <button
                        type="button"
                        onClick={() =>
                          openMealRecipeModal({
                            mode: 'book',
                            dayLabel: lang === 'de' ? 'Rezeptbuch' : 'Recipe Book',
                            title: rec.title,
                            existingRecipe: rec,
                            fallbackIngredients: rec.ingredients,
                            fallbackUrl: rec.url,
                          })
                        }
                        className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-2.5 py-1 text-[11px] font-medium text-cyan-300 hover:bg-slate-700"
                      >
                        <BookOpen className="h-3 w-3" /> {lang === 'de' ? 'Anleitung' : 'Recipe'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setPendingAssignRecipe(rec)}
                        className="inline-flex items-center gap-1 rounded-lg bg-emerald-500/15 px-2.5 py-1 text-[11px] font-semibold text-emerald-300 hover:bg-emerald-500/25"
                      >
                        <Calendar className="h-3 w-3" /> {lang === 'de' ? 'Einplanen' : 'Schedule'}
                      </button>
                      {canEditMeals && rec.id && (
                        <button
                          type="button"
                          onClick={() => void deleteSavedRecipe(rec.id!)}
                          className="rounded-lg p-1 text-slate-500 hover:text-rose-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* ── SUB-TAB 3: WEEKLY TEMPLATE ──────────────────────────────────────── */}
      {subTab === 'template' && (
        <section className="np-card space-y-4 rounded-3xl p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-white">{t('meals.weeklyPlan')}</h2>
            {canEditMeals && (
              <button
                type="button"
                onClick={() => setShowAddDay((v) => !v)}
                className="inline-flex items-center gap-1 rounded-xl border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
              >
                <Plus className="h-3.5 w-3.5" /> {t('meals.addDay')}
              </button>
            )}
          </div>

          {showAddDay && (
            <div className="flex gap-2 rounded-2xl border border-slate-800 bg-slate-950/70 p-3">
              <input
                type="text"
                value={newDayName}
                onChange={(e) => setNewDayName(e.target.value)}
                onKeyDown={async (e) => {
                  if (e.key === 'Enter' && newDayName.trim()) {
                    await onSaveHub({
                      mealPlan: [
                        ...hub.mealPlan,
                        { id: `meal-${Date.now()}`, day: newDayName.trim(), breakfast: '', lunch: '', dinner: '', ingredients: [] },
                      ],
                    });
                    setNewDayName('');
                    setShowAddDay(false);
                  }
                }}
                placeholder="z. B. Montag"
                className="flex-1 rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-white"
              />
              <button
                type="button"
                onClick={async () => {
                  if (!newDayName.trim()) return;
                  await onSaveHub({
                    mealPlan: [
                      ...hub.mealPlan,
                      { id: `meal-${Date.now()}`, day: newDayName.trim(), breakfast: '', lunch: '', dinner: '', ingredients: [] },
                    ],
                  });
                  setNewDayName('');
                  setShowAddDay(false);
                }}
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
                  <div className="mb-2.5 flex items-center justify-between gap-2">
                    <span className="text-xs font-bold tracking-wider text-cyan-300 uppercase">{plan.day}</span>
                    {canEditMeals && (
                      <div className="flex items-center gap-1.5">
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
                              onClick={async () => {
                                if (!draft) return;
                                await onSaveHub({
                                  mealPlan: hub.mealPlan.map((m, i) => (i === idx ? draft : m)),
                                });
                                setEditingIndex(null);
                                setDraft(null);
                              }}
                              className="rounded-lg bg-cyan-500 px-2.5 py-1 text-[11px] font-semibold text-slate-950"
                            >
                              {t('action.save')}
                            </button>
                          </>
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingIndex(idx);
                                setDraft({ ...plan, ingredients: [...plan.ingredients] });
                              }}
                              className="rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1 text-[11px] text-slate-300"
                            >
                              {t('action.edit')}
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                void onSaveHub({ mealPlan: hub.mealPlan.filter((_, i) => i !== idx) })
                              }
                              className="rounded-lg border border-slate-800 bg-slate-900 p-1 text-slate-400 hover:text-rose-400"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </>
                        )}
                      </div>
                    )}
                  </div>

                  {isEditing ? (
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
                  ) : (
                    <div className="grid grid-cols-1 gap-2 text-xs sm:grid-cols-3">
                      {(['breakfast', 'lunch', 'dinner'] as const).map((slot) => (
                        <button
                          key={slot}
                          type="button"
                          onClick={() =>
                            openMealRecipeModal({
                              mode: 'template',
                              dayIndex: idx,
                              dayLabel: plan.day,
                              slot,
                              title: plan[slot] || '',
                              existingRecipe: plan.recipes?.[slot],
                              fallbackIngredients: plan.ingredients,
                              fallbackUrl: plan.recipeUrl,
                            })
                          }
                          className="rounded-xl border border-transparent bg-slate-900/60 px-2.5 py-2 text-left hover:border-emerald-500/40"
                        >
                          <span className="text-[10px] text-slate-500 uppercase">{t(`meals.${slot}`)}</span>
                          <div className="truncate font-medium text-slate-200">{plan[slot] || '—'}</div>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Recipe & Cooking Instructions Modal */}
      {activeRecipeModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          onClick={() => setActiveRecipeModal(null)}
        >
          <div
            className="max-h-[88vh] w-full max-w-2xl overflow-y-auto rounded-3xl border border-slate-700 bg-slate-900 p-6 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-emerald-500/15 text-emerald-400">
                  <BookOpen className="h-5 w-5" />
                </div>
                <div>
                  <div className="text-[11px] font-semibold tracking-wider text-cyan-300 uppercase">
                    {activeRecipeModal.dayLabel}
                    {activeRecipeModal.slot
                      ? ` · ${
                          activeRecipeModal.slot === 'breakfast'
                            ? lang === 'de'
                              ? 'Morgens'
                              : 'Morning'
                            : activeRecipeModal.slot === 'lunch'
                              ? lang === 'de'
                                ? 'Mittags'
                                : 'Noon'
                              : lang === 'de'
                                ? 'Abends'
                                : 'Evening'
                        }`
                      : ''}
                  </div>
                  <h3 className="text-lg font-bold text-white">
                    {activeRecipeModal.recipe.title || (lang === 'de' ? 'Neues Rezept' : 'New Recipe')}
                  </h3>
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                {canEditMeals && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingRecipeInModal((v) => !v);
                      setRecipeDraft({
                        ...activeRecipeModal.recipe,
                        ingredients: [...activeRecipeModal.recipe.ingredients],
                      });
                    }}
                    className="inline-flex items-center gap-1 rounded-xl border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-700"
                  >
                    <Edit3 className="h-3.5 w-3.5" />
                    <span>{editingRecipeInModal ? t('action.cancel') : t('action.edit')}</span>
                  </button>
                )}
                <button type="button" onClick={() => setActiveRecipeModal(null)} className="rounded-lg p-1.5 text-slate-400 hover:text-white">
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            {editingRecipeInModal && recipeDraft ? (
              <div className="mt-4 space-y-3">
                <input
                  type="text"
                  value={recipeDraft.title}
                  onChange={(e) => setRecipeDraft({ ...recipeDraft, title: e.target.value })}
                  placeholder={lang === 'de' ? 'Rezeptname' : 'Recipe Title'}
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                />
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="text"
                    value={recipeDraft.prepTime ?? ''}
                    onChange={(e) => setRecipeDraft({ ...recipeDraft, prepTime: e.target.value })}
                    placeholder={lang === 'de' ? 'Zubereitungszeit' : 'Prep time'}
                    className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-200"
                  />
                  <input
                    type="text"
                    value={recipeDraft.servings ?? ''}
                    onChange={(e) => setRecipeDraft({ ...recipeDraft, servings: e.target.value })}
                    placeholder={lang === 'de' ? 'Portionen' : 'Servings'}
                    className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-200"
                  />
                </div>
                <textarea
                  rows={4}
                  value={recipeDraft.ingredients.join('\n')}
                  onChange={(e) =>
                    setRecipeDraft({
                      ...recipeDraft,
                      ingredients: e.target.value
                        .split(/\r?\n|,/)
                        .map((s) => s.trim())
                        .filter(Boolean),
                    })
                  }
                  placeholder={lang === 'de' ? 'Zutaten (eine pro Zeile)…' : 'Ingredients…'}
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100"
                />
                <textarea
                  rows={7}
                  value={recipeDraft.instructions}
                  onChange={(e) => setRecipeDraft({ ...recipeDraft, instructions: e.target.value })}
                  placeholder={lang === 'de' ? 'Kochanleitung / Zubereitung…' : 'Cooking instructions…'}
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs leading-relaxed text-slate-100"
                />
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setEditingRecipeInModal(false)}
                    className="rounded-xl border border-slate-700 px-3.5 py-2 text-xs text-slate-300"
                  >
                    {t('action.cancel')}
                  </button>
                  <button
                    type="button"
                    onClick={() => void saveActiveRecipeModal(recipeDraft)}
                    className="rounded-xl bg-cyan-500 px-4 py-2 text-xs font-semibold text-slate-950"
                  >
                    {t('action.save')}
                  </button>
                </div>
              </div>
            ) : (
              <div className="mt-4 space-y-5">
                {activeRecipeModal.recipe.imageUrl && (
                  <img src={activeRecipeModal.recipe.imageUrl} alt={activeRecipeModal.recipe.title} className="h-48 w-full rounded-2xl object-cover" />
                )}

                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-300">
                  {activeRecipeModal.recipe.prepTime && (
                    <span className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-2.5 py-1">
                      <Clock className="h-3.5 w-3.5 text-cyan-400" /> {activeRecipeModal.recipe.prepTime}
                    </span>
                  )}
                  {activeRecipeModal.recipe.servings && (
                    <span className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-2.5 py-1">
                      <Users className="h-3.5 w-3.5 text-amber-400" /> {activeRecipeModal.recipe.servings}{' '}
                      {lang === 'de' ? 'Portionen' : 'servings'}
                    </span>
                  )}
                  {activeRecipeModal.mode !== 'book' && (
                    <button
                      type="button"
                      onClick={async () => {
                        await saveRecipeToBook(activeRecipeModal.recipe);
                        setRecipeActionMsg({
                          ok: true,
                          text: lang === 'de' ? 'Im Rezeptbuch gespeichert.' : 'Saved to Recipe Book.',
                        });
                      }}
                      className="rounded-lg border border-cyan-500/40 bg-cyan-500/10 px-2.5 py-1 text-[11px] font-medium text-cyan-300"
                    >
                      + {lang === 'de' ? 'Im Rezeptbuch sichern' : 'Save to Recipe Book'}
                    </button>
                  )}
                </div>

                {/* Ingredients + Direct Shopping List & Bring! Actions */}
                <div className="space-y-2.5 rounded-2xl border border-slate-800 bg-slate-950/70 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="text-xs font-bold tracking-wider text-emerald-300 uppercase">
                      {t('meals.ingredients')} ({activeRecipeModal.recipe.ingredients.length})
                    </h4>
                    {activeRecipeModal.recipe.ingredients.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          onClick={async () => {
                            const added = await addIngredientsToShoppingList(Array.from(recipeSelectedIngs));
                            setRecipeActionMsg({
                              ok: true,
                              text:
                                lang === 'de'
                                  ? `${added} neue Zutat(en) in die Einkaufsliste übernommen.`
                                  : `Added ${added} ingredient(s) to Shopping List.`,
                            });
                          }}
                          disabled={recipeSelectedIngs.size === 0}
                          className="inline-flex items-center gap-1 rounded-lg border border-cyan-500/40 bg-cyan-500/15 px-2.5 py-1 text-[11px] font-semibold text-cyan-200 disabled:opacity-40"
                        >
                          <ShoppingCart className="h-3 w-3" /> {lang === 'de' ? 'In Einkaufsliste' : 'To Shopping List'}
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleSendRecipeIngredientsToBring()}
                          disabled={recipeSelectedIngs.size === 0 || recipeBringSending}
                          className="inline-flex items-center gap-1 rounded-lg bg-emerald-500 px-2.5 py-1 text-[11px] font-semibold text-slate-950 disabled:opacity-40"
                        >
                          {recipeBringSending ? <Loader2 className="h-3 w-3 animate-spin" /> : <Send className="h-3 w-3" />}
                          <span>{lang === 'de' ? 'An Bring!' : 'To Bring!'}</span>
                        </button>
                      </div>
                    )}
                  </div>

                  {recipeActionMsg && (
                    <div
                      className={`rounded-lg px-2.5 py-1.5 text-[11px] ${
                        recipeActionMsg.ok ? 'bg-emerald-500/15 text-emerald-300' : 'bg-rose-500/15 text-rose-300'
                      }`}
                    >
                      {recipeActionMsg.text}
                    </div>
                  )}

                  {activeRecipeModal.recipe.ingredients.length === 0 ? (
                    <p className="text-xs text-slate-500">—</p>
                  ) : (
                    <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                      {activeRecipeModal.recipe.ingredients.map((ing) => (
                        <label key={ing} className="flex cursor-pointer items-center gap-2 rounded-xl bg-slate-900/70 px-2.5 py-1.5 text-xs text-slate-200">
                          <input
                            type="checkbox"
                            checked={recipeSelectedIngs.has(ing)}
                            onChange={() =>
                              setRecipeSelectedIngs((prev) => {
                                const next = new Set(prev);
                                if (next.has(ing)) next.delete(ing);
                                else next.add(ing);
                                return next;
                              })
                            }
                            className="accent-emerald-500"
                          />
                          <span>{ing}</span>
                        </label>
                      ))}
                    </div>
                  )}
                </div>

                {/* Cooking Instructions */}
                <div className="space-y-2 rounded-2xl border border-slate-800 bg-slate-950/70 p-4">
                  <h4 className="text-xs font-bold tracking-wider text-amber-300 uppercase">
                    {lang === 'de' ? 'Kochanleitung / Zubereitung' : 'Cooking Instructions'}
                  </h4>
                  {activeRecipeModal.recipe.instructions ? (
                    <div className="whitespace-pre-line text-sm leading-relaxed text-slate-200">
                      {activeRecipeModal.recipe.instructions}
                    </div>
                  ) : (
                    <p className="text-xs text-slate-400">
                      {lang === 'de'
                        ? 'Noch keine Kochanleitung gespeichert. Klicke oben auf „Bearbeiten“.'
                        : 'No cooking instructions stored yet. Click Edit above.'}
                    </p>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Schedule Recipe to Calendar Date + Meal Time Dialog */}
      {pendingAssignRecipe && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
          onClick={() => setPendingAssignRecipe(null)}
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
                    {lang === 'de' ? 'In Essenskalender einplanen' : 'Schedule in Meal Calendar'}
                  </h3>
                  <p className="line-clamp-1 text-xs text-emerald-300">{pendingAssignRecipe.title}</p>
                </div>
              </div>
              <button type="button" onClick={() => setPendingAssignRecipe(null)} className="rounded-lg p-1 text-slate-400 hover:text-white">
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 space-y-4">
              <div>
                <label className="mb-1.5 block text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
                  {lang === 'de' ? 'Datum & Wochentag' : 'Date & Weekday'}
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
                        className={`rounded-xl border px-2 py-1.5 text-[11px] font-medium ${
                          ckTargetDate === key
                            ? 'border-cyan-500/60 bg-cyan-500/15 text-cyan-200'
                            : 'border-slate-800 bg-slate-950 text-slate-300'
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
                  {lang === 'de' ? 'Tageszeit' : 'Meal Time'}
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
                      className={`rounded-xl border py-2 text-xs font-semibold ${
                        ckTargetSlot === slot.id
                          ? 'border-emerald-500/60 bg-emerald-500/20 text-emerald-200'
                          : 'border-slate-800 bg-slate-950 text-slate-300'
                      }`}
                    >
                      {slot.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-2 text-xs text-slate-300">
                  <input type="checkbox" checked={ckSaveToBook} onChange={(e) => setCkSaveToBook(e.target.checked)} className="accent-cyan-500" />
                  <span>{lang === 'de' ? 'Auch im Rezeptbuch speichern' : 'Also save to Recipe Book'}</span>
                </label>
                {pendingAssignRecipe.ingredients.length > 0 && (
                  <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-2 text-xs text-slate-300">
                    <input
                      type="checkbox"
                      checked={ckAddIngredientsAlso}
                      onChange={(e) => setCkAddIngredientsAlso(e.target.checked)}
                      className="accent-emerald-500"
                    />
                    <span>
                      {lang === 'de'
                        ? `${pendingAssignRecipe.ingredients.length} Zutaten direkt auf Einkaufsliste setzen`
                        : `Also add ${pendingAssignRecipe.ingredients.length} ingredients to Shopping List`}
                    </span>
                  </label>
                )}
              </div>
            </div>

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingAssignRecipe(null)}
                className="rounded-xl border border-slate-700 px-3.5 py-2 text-xs text-slate-300"
              >
                {t('action.cancel')}
              </button>
              <button
                type="button"
                onClick={async () => {
                  const chosen = pendingAssignRecipe;
                  setPendingAssignRecipe(null);
                  await applyRecipeToCalendarDate(chosen, ckTargetDate, ckTargetSlot, ckAddIngredientsAlso, ckSaveToBook);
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
