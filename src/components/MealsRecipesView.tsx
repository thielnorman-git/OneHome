import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRightLeft,
  BookOpen,
  Calendar,
  CalendarDays,
  Check,
  ChefHat,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  Edit3,
  ExternalLink,
  Heart,
  Image as ImageIcon,
  LayoutGrid,
  Loader2,
  Plus,
  Search,
  Send,
  ShoppingCart,
  Timer,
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
  MealRecipe,
  ShoppingItem,
} from '@shared/types';
import { importChefkochApi, previewChefkochApi, searchChefkochApi } from '../api';
import { Dialog } from './ui/Dialog';
import { MealThumbnail } from './ui/MealThumbnail';
import { SurfaceCard } from './ui/Primitives';
import {
  WEEKDAYS_SHORT_DE,
  WEEKDAYS_SHORT_EN,
  addDays,
  addMonths,
  atLocalNoon,
  getIsoWeekNumber,
  getMonthGridDays,
  getWeekDays,
  startOfIsoWeek,
  toLocalDateKey,
} from './calendar/calendarUtils';
import { useI18n } from '../i18n';
import { useKitchenTimers } from '../context/KitchenTimerContext';
import { KitchenTimerPanel } from './KitchenTimerPanel';
import { ToolbarDrawerPortal, useContextualFab, useToolbarDrawer } from '../context/ToolbarDrawerContext';
import { useLayoutConfig } from '../context/LayoutConfigContext';
import { canEditDomain } from '@shared/profilePermissions';
import { evaluateRecipeMatch } from './InventoryView';
import { mergeDuplicateIngredients } from '@shared/ingredientMatching';
import { shoppingItemsFromLines } from '@shared/shoppingIngredient';
import {
  addMissingRecipeIngredientsApi,
  bookInventoryPurchaseApi,
  cookRecipeDeductInventoryApi,
  deleteRecipeApi,
  fetchInventoryApi,
  fetchRecipesApi,
  updateRecipeApi,
} from '../api';
import type { PantryItem } from '@shared/types';

interface MealsRecipesViewProps {
  hub: HubData;
  bring?: BringSettings;
  /** Server-computed Bring! connection status (`configuredSecrets.bringConnected`). */
  bringConnected: boolean;
  /** Verified admin session (from App state). */
  isAdmin: boolean;
  activeProfile?: FamilyProfile | null;
  pantryItems?: PantryItem[];
  initialEditRecipe?: MealRecipe | null;
  onClearInitialEditRecipe?: () => void;
  onSaveHub: (next: Partial<HubData>) => Promise<void>;
  onRecipesHydrated?: (recipes: MealRecipe[]) => void;
  onPantryChanged?: (next: PantryItem[]) => void;
  onOpenShoppingList?: () => void;
  onOpenInApp?: (url: string, title: string) => void;
}

type MealSlotKey = 'breakfast' | 'lunch' | 'dinner';

const EMPTY_MEAL: MealCalendarEntry = {
  breakfast: '',
  lunch: '',
  dinner: '',
  ingredients: [],
};

function hasAnyMeal(entry: MealCalendarEntry | undefined): boolean {
  if (!entry) return false;
  return Boolean(entry.breakfast?.trim() || entry.lunch?.trim() || entry.dinner?.trim());
}

export function MealsRecipesView({
  hub,
  bringConnected,
  isAdmin,
  activeProfile,
  pantryItems = [],
  initialEditRecipe,
  onClearInitialEditRecipe,
  onSaveHub,
  onRecipesHydrated,
  onPantryChanged,
  onOpenShoppingList,
  onOpenInApp,
}: MealsRecipesViewProps) {
  const [recipePortions, setRecipePortions] = useState<Record<string, number>>({});
  const [modalPortions, setModalPortions] = useState<number>(2);
  const [pantryActionMsg, setPantryActionMsg] = useState<string | null>(null);
  const [busyRecipeKey, setBusyRecipeKey] = useState<string | null>(null);
  const [cookedRecipeKeys, setCookedRecipeKeys] = useState<Set<string>>(() => new Set());
  const [newDraftIngredient, setNewDraftIngredient] = useState('');
  const [pendingCookDialog, setPendingCookDialog] = useState<{
    key: string;
    title: string;
    ingredients: string[];
    baseServings: number;
    chosenPortions: number;
    selectedIngredients: Set<string>;
    dateKey?: string;
    slot?: MealSlotKey;
    inModal?: boolean;
  } | null>(null);

  // Open recipe editor immediately when jumped here from Shopping List ("Aus dem Rezeptbuch" / "Aus dem Wochenplan")
  useEffect(() => {
    if (!initialEditRecipe) return;
    openMealRecipeModal({
      mode: 'book',
      dayLabel: lang === 'de' ? 'Rezeptbuch' : 'Recipe Book',
      title: initialEditRecipe.title,
      existingRecipe: initialEditRecipe,
      fallbackIngredients: initialEditRecipe.ingredients ?? [],
      fallbackUrl: initialEditRecipe.url,
      startEditing: true,
    });
    onClearInitialEditRecipe?.();
  }, [initialEditRecipe]);

  // Always reload fresh recipes & pantry stock from backend whenever Meals/Recipes view mounts (no redundant PUT /api/hub)
  useEffect(() => {
    let cancelled = false;
    void Promise.all([fetchRecipesApi(), fetchInventoryApi()]).then(([freshRecipes, freshPantry]) => {
      if (cancelled) return;
      if (freshPantry.length > 0 || pantryItems.length > 0) {
        onPantryChanged?.(freshPantry);
      }
      if (freshRecipes.length > 0) {
        onRecipesHydrated?.(freshRecipes);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);
  const { t, lang, locale } = useI18n();
  const { drawer: layoutDrawer } = useLayoutConfig();
  const toolbarDrawer = useToolbarDrawer();
  const isCardTabs = Boolean(toolbarDrawer?.isCardTabs);
  const isSwiss = true;

  const { activeCount: activeTimerCount, finishedCount: finishedTimerCount } = useKitchenTimers();

  // Sub-tabs: Weekly/Monthly Meal Plan, Recipes/Chefkoch & Kitchen Timers
  const [subTab, setSubTab] = useState<'planner' | 'recipes' | 'timers'>('planner');
  const [calendarView, setCalendarView] = useState<'week' | 'month'>('week');
  const [weekAnchor, setWeekAnchor] = useState<Date>(() => atLocalNoon(new Date()));
  const [selectedDateKey, setSelectedDateKey] = useState<string>(() => toLocalDateKey(new Date()));

  // Inline quick-add slot popover (direct text entry OR recipe book pick)
  const [quickSlot, setQuickSlot] = useState<{ dateKey: string; slot: MealSlotKey } | null>(null);
  const [quickTitle, setQuickTitle] = useState('');

  // Full day inline edit state
  const [editingDateKey, setEditingDateKey] = useState<string | null>(null);
  const [dateDraft, setDateDraft] = useState<MealCalendarEntry | null>(null);
  const [weekBringSending, setWeekBringSending] = useState(false);

  // Own Recipe Book state
  const [recipeSearch, setRecipeSearch] = useState('');
  const [showNewRecipeForm, setShowNewRecipeForm] = useState(false);
  const newRecipeInputRef = useRef<HTMLInputElement | null>(null);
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
  const [ckLoadingMore, setCkLoadingMore] = useState(false);
  const [ckImportingId, setCkImportingId] = useState<string | null>(null);
  const [ckResults, setCkResults] = useState<ChefkochRecipe[]>([]);
  const [ckOffset, setCkOffset] = useState(0);
  const [ckHasMore, setCkHasMore] = useState(false);
  const [ckTotalCount, setCkTotalCount] = useState<number | undefined>(undefined);
  const [ckLastQuery, setCkLastQuery] = useState('');
  const [ckError, setCkError] = useState<string | null>(null);
  const [ckTargetDate, setCkTargetDate] = useState<string>(() => toLocalDateKey(new Date()));
  const [ckTargetSlot, setCkTargetSlot] = useState<MealSlotKey>('dinner');
  const [ckAddIngredientsAlso, setCkAddIngredientsAlso] = useState(true);
  const [ckSaveToBook, setCkSaveToBook] = useState(true);
  const [pendingAssignRecipe, setPendingAssignRecipe] = useState<MealRecipe | null>(null);
  const [previewRecipe, setPreviewRecipe] = useState<{
    recipe: MealRecipe;
    rating?: number;
    subtitle?: string;
    chefkochId?: string;
    isSaved: boolean;
  } | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewSaving, setPreviewSaving] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  // Recipe & Cooking Instructions Modal
  const [activeRecipeModal, setActiveRecipeModal] = useState<{
    mode: 'calendar' | 'book';
    dateKey?: string;
    dayLabel: string;
    slot?: MealSlotKey;
    recipe: MealRecipe;
  } | null>(null);
  const [editingRecipeInModal, setEditingRecipeInModal] = useState(false);
  const [recipeDraft, setRecipeDraft] = useState<MealRecipe | null>(null);
  const [recipeSelectedIngs, setRecipeSelectedIngs] = useState<Set<string>>(() => new Set());
  const [recipeActionMsg, setRecipeActionMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [showMovePanel, setShowMovePanel] = useState(false);
  const [moveTargetDate, setMoveTargetDate] = useState<string>(() => toLocalDateKey(new Date()));
  const [moveTargetSlot, setMoveTargetSlot] = useState<MealSlotKey>('dinner');

  const mealCalendar = hub.mealCalendar ?? {};
  const savedRecipes = hub.savedRecipes ?? [];
  const familyProfiles = hub.familyProfiles ?? [];
  const weekStart = useMemo(() => startOfIsoWeek(weekAnchor), [weekAnchor]);
  const weekDays = useMemo(() => getWeekDays(weekStart), [weekStart]);
  const monthGridDays = useMemo(() => getMonthGridDays(weekAnchor), [weekAnchor]);
  const kwNumber = getIsoWeekNumber(weekStart);
  const todayKey = toLocalDateKey(new Date());
  const selectedDateObj = useMemo(() => new Date(`${selectedDateKey}T12:00:00`), [selectedDateKey]);
  // Same rules as the server guards (guests without profile are read-only)
  const canEditMeals = canEditDomain(activeProfile, isAdmin, 'meals');
  const canEditShopping = canEditDomain(activeProfile, isAdmin, 'shopping');

  const weekdayHeaders = useMemo(
    () => (lang === 'de' ? [...WEEKDAYS_SHORT_DE] : [...WEEKDAYS_SHORT_EN]),
    [lang]
  );

  const mealSlots = useMemo(
    () => [
      {
        slot: 'breakfast' as const,
        label: lang === 'de' ? 'Morgens' : 'Morning',
        dot: 'bg-amber-400',
        accent: 'text-amber-400',
        badge: isSwiss
          ? 'border-amber-400/40 bg-amber-400/10 text-amber-300'
          : 'border-amber-500/35 bg-amber-500/15 text-amber-200',
      },
      {
        slot: 'lunch' as const,
        label: lang === 'de' ? 'Mittags' : 'Noon',
        dot: 'bg-cyan-400',
        accent: 'text-cyan-400',
        badge: isSwiss
          ? 'border-cyan-400/40 bg-cyan-400/10 text-cyan-300'
          : 'border-cyan-500/35 bg-cyan-500/15 text-cyan-200',
      },
      {
        slot: 'dinner' as const,
        label: lang === 'de' ? 'Abends' : 'Evening',
        dot: 'bg-emerald-400',
        accent: 'text-emerald-400',
        badge: isSwiss
          ? 'border-emerald-400/40 bg-emerald-400/10 text-emerald-300'
          : 'border-emerald-500/35 bg-emerald-500/15 text-emerald-200',
      },
    ],
    [lang, isSwiss]
  );

  const navigateCalendar = (dir: -1 | 1) => {
    if (calendarView === 'month') {
      setWeekAnchor((d) => addMonths(d, dir));
    } else {
      setWeekAnchor((d) => addDays(d, dir * 7));
    }
  };

  const jumpToToday = () => {
    const now = atLocalNoon(new Date());
    setWeekAnchor(now);
    setSelectedDateKey(toLocalDateKey(now));
  };

  // Honest calendar lookup — no hidden dummy template fallback!
  const getMealForDate = (date: Date): MealCalendarEntry => {
    const key = toLocalDateKey(date);
    return mealCalendar[key] ?? EMPTY_MEAL;
  };

  const resolveSlotRecipe = (entry: MealCalendarEntry, slot: MealSlotKey): MealRecipe | null => {
    const embedded = entry.recipes?.[slot];
    const title = (embedded?.title || entry[slot] || '').trim();
    const bookMatch = title
      ? savedRecipes.find(
          (r) =>
            (embedded?.id && r.id === embedded.id) ||
            r.title.trim().toLowerCase() === title.toLowerCase()
        )
      : undefined;
    if (!embedded && !bookMatch) return null;
    return {
      id: embedded?.id ?? bookMatch?.id,
      title: embedded?.title || bookMatch?.title || title,
      ingredients:
        embedded?.ingredients && embedded.ingredients.length > 0
          ? embedded.ingredients
          : (bookMatch?.ingredients ?? []),
      instructions: embedded?.instructions || bookMatch?.instructions || '',
      servings: embedded?.servings || bookMatch?.servings,
      prepTime: embedded?.prepTime || bookMatch?.prepTime,
      url: embedded?.url || bookMatch?.url || entry.recipeUrl,
      imageUrl: embedded?.imageUrl || bookMatch?.imageUrl,
      tags: embedded?.tags ?? bookMatch?.tags,
      createdByProfileId: embedded?.createdByProfileId ?? bookMatch?.createdByProfileId,
    };
  };

  // Gleiche Zeilen zweier Gerichte bleiben doppelt, damit die Einkaufsmenge stimmt
  const collectDayIngredients = (entry: MealCalendarEntry): string[] => {
    const lines: string[] = [];
    for (const slot of ['breakfast', 'lunch', 'dinner'] as const) {
      const rec = resolveSlotRecipe(entry, slot);
      for (const ing of rec?.ingredients ?? []) {
        const clean = ing.trim();
        if (clean) lines.push(clean);
      }
    }
    // Eigene Zutaten des Tages, soweit nicht schon aus einem Rezept übernommen
    const fromRecipes = new Set(lines);
    for (const ing of entry.ingredients ?? []) {
      const clean = ing.trim();
      if (clean && !fromRecipes.has(clean)) lines.push(clean);
    }
    return lines;
  };

  // Aggregate weekly summary & ingredients across the active KW
  const weekSummary = useMemo(() => {
    let plannedDays = 0;
    let totalMeals = 0;
    const ingSet = new Set<string>();
    const lines: string[] = [];
    for (const d of weekDays) {
      const entry = mealCalendar[toLocalDateKey(d)];
      if (!entry) continue;
      const slots = [entry.breakfast, entry.lunch, entry.dinner].filter((v) => Boolean(v?.trim()));
      if (slots.length > 0) {
        plannedDays += 1;
        totalMeals += slots.length;
      }
      for (const ing of collectDayIngredients(entry)) {
        ingSet.add(ing);
        lines.push(ing);
      }
    }
    return {
      plannedDays,
      totalMeals,
      ingredients: Array.from(ingSet),
      lines,
    };
  }, [weekDays, mealCalendar, savedRecipes]);

  // Check if previous week has any planned meals (for 1-click "Copy Previous Week")
  const prevWeekPlannedCount = useMemo(() => {
    let count = 0;
    for (const d of weekDays) {
      const prevKey = toLocalDateKey(addDays(d, -7));
      if (hasAnyMeal(mealCalendar[prevKey])) count += 1;
    }
    return count;
  }, [weekDays, mealCalendar]);

  const saveMealForDate = async (dateKey: string, entry: MealCalendarEntry) => {
    const nextCal = { ...mealCalendar };
    if (!hasAnyMeal(entry) && entry.ingredients.length === 0) {
      delete nextCal[dateKey];
    } else {
      nextCal[dateKey] = entry;
    }
    await onSaveHub({ mealCalendar: nextCal });
  };

  const handleCopyPreviousWeek = async () => {
    const nextCal = { ...mealCalendar };
    let copied = 0;
    for (const d of weekDays) {
      const targetKey = toLocalDateKey(d);
      const prevKey = toLocalDateKey(addDays(d, -7));
      const prevEntry = mealCalendar[prevKey];
      if (!hasAnyMeal(prevEntry)) continue;
      if (hasAnyMeal(nextCal[targetKey])) continue; // keep already planned days intact
      nextCal[targetKey] = {
        ...prevEntry,
        ingredients: [...(prevEntry.ingredients ?? [])],
        recipes: prevEntry.recipes ? { ...prevEntry.recipes } : undefined,
      };
      copied += 1;
    }
    if (copied === 0) {
      setFeedback(
        lang === 'de'
          ? 'Keine offenen Tage zum Übernehmen aus der Vorwoche.'
          : 'No open days to copy from previous week.'
      );
      return;
    }
    await onSaveHub({ mealCalendar: nextCal });
    setFeedback(
      lang === 'de'
        ? `${copied} Tag(e) aus der Vorwoche übernommen.`
        : `Copied ${copied} day(s) from previous week.`
    );
  };

  // Der Server normalisiert die Rezeptzeilen und setzt nur auf die Liste, was im Vorrat fehlt
  const addIngredientsToShoppingList = async (ingredients: string[]) => {
    const res = await addMissingRecipeIngredientsApi(ingredients, 1);
    if (!res.ok || !res.shoppingList) return 0;
    await onSaveHub({ shoppingList: res.shoppingList });
    return res.addedCount ?? 0;
  };

  const handleSendWeekToBring = async () => {
    if (!weekSummary.ingredients.length) return;
    setWeekBringSending(true);
    try {
      // Über die Einkaufsliste: der Server gleicht sie danach selbst mit Bring! ab
      const res = await addMissingRecipeIngredientsApi(weekSummary.lines, 1);
      if (res.ok && res.shoppingList) await onSaveHub({ shoppingList: res.shoppingList });
      setFeedback(
        res.ok
          ? lang === 'de'
            ? `${res.addedCount ?? 0} Wochen-Zutaten auf die Liste gesetzt und an Bring! übergeben.`
            : `Added ${res.addedCount ?? 0} weekly ingredients and passed them to Bring!`
          : res.error || 'Bring! sync failed'
      );
    } finally {
      setWeekBringSending(false);
    }
  };

  const saveRecipeToBook = async (recipe: MealRecipe) => {
    const id = recipe.id || `rec-${Date.now()}`;
    const res = await updateRecipeApi(id, {
      ...recipe,
      id,
      createdByProfileId: recipe.createdByProfileId ?? activeProfile?.id,
      createdByName: recipe.createdByName ?? (activeProfile?.displayName || activeProfile?.name),
    });
    if (res.ok && res.recipes) {
      await onSaveHub({
        savedRecipes: res.recipes,
        ...(res.mealCalendar ? { mealCalendar: res.mealCalendar } : {}),
      });
      return;
    }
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
    const res = await deleteRecipeApi(id);
    if (res.ok && res.recipes) {
      await onSaveHub({ savedRecipes: res.recipes });
    } else {
      await onSaveHub({ savedRecipes: savedRecipes.filter((r) => r.id !== id) });
    }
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

  const clearCalendarSlot = async (date: Date, slot: MealSlotKey) => {
    const key = toLocalDateKey(date);
    const current = getMealForDate(date);
    const nextRecipes = { ...(current.recipes ?? {}) };
    delete nextRecipes[slot];
    await saveMealForDate(key, { ...current, [slot]: '', recipes: nextRecipes });
  };

  const deleteCalendarDay = async (date: Date) => {
    const key = toLocalDateKey(date);
    await saveMealForDate(key, EMPTY_MEAL);
    if (editingDateKey === key) {
      setEditingDateKey(null);
      setDateDraft(null);
    }
  };

  /** Verschiebt eine geplante Mahlzeit auf einen anderen Tag/Slot — oder tauscht sie, falls das Ziel bereits belegt ist. */
  const moveOrSwapCalendarSlot = async (
    fromDateKey: string,
    fromSlot: MealSlotKey,
    toDateKey: string,
    toSlot: MealSlotKey
  ) => {
    if (fromDateKey === toDateKey && fromSlot === toSlot) return;
    const nextCal: Record<string, MealCalendarEntry> = { ...mealCalendar };
    const srcBase = nextCal[fromDateKey] ?? EMPTY_MEAL;
    const dstBase = fromDateKey === toDateKey ? srcBase : (nextCal[toDateKey] ?? EMPTY_MEAL);

    const srcTitle = srcBase[fromSlot] ?? '';
    const srcRecipe = srcBase.recipes?.[fromSlot];
    const srcCooked = srcBase.cookedSlots?.[fromSlot];

    const dstTitle = dstBase[toSlot] ?? '';
    const dstRecipe = dstBase.recipes?.[toSlot];
    const dstCooked = dstBase.cookedSlots?.[toSlot];

    const updateEntry = (
      entry: MealCalendarEntry,
      slot: MealSlotKey,
      title: string,
      recipe: MealRecipe | undefined,
      cooked: boolean | undefined
    ): MealCalendarEntry => {
      const nextRecipes = { ...(entry.recipes ?? {}) };
      if (recipe) nextRecipes[slot] = recipe;
      else delete nextRecipes[slot];

      const nextCooked = { ...(entry.cookedSlots ?? {}) };
      if (cooked) nextCooked[slot] = true;
      else delete nextCooked[slot];

      return {
        ...entry,
        [slot]: title,
        ingredients: [...(entry.ingredients ?? [])],
        recipes: Object.keys(nextRecipes).length > 0 ? nextRecipes : undefined,
        cookedSlots: Object.keys(nextCooked).length > 0 ? nextCooked : undefined,
      };
    };

    if (fromDateKey === toDateKey) {
      let updated = updateEntry(srcBase, fromSlot, dstTitle, dstRecipe, dstCooked);
      updated = updateEntry(updated, toSlot, srcTitle, srcRecipe, srcCooked);
      if (!hasAnyMeal(updated) && updated.ingredients.length === 0) delete nextCal[fromDateKey];
      else nextCal[fromDateKey] = updated;
    } else {
      const updatedSrc = updateEntry(srcBase, fromSlot, dstTitle, dstRecipe, dstCooked);
      const updatedDst = updateEntry(dstBase, toSlot, srcTitle, srcRecipe, srcCooked);
      if (!hasAnyMeal(updatedSrc) && updatedSrc.ingredients.length === 0) delete nextCal[fromDateKey];
      else nextCal[fromDateKey] = updatedSrc;
      if (!hasAnyMeal(updatedDst) && updatedDst.ingredients.length === 0) delete nextCal[toDateKey];
      else nextCal[toDateKey] = updatedDst;
    }

    await onSaveHub({ mealCalendar: nextCal });
    const targetDateObj = new Date(`${toDateKey}T12:00:00`);
    const targetDayFmt = targetDateObj.toLocaleDateString(locale, {
      weekday: 'short',
      day: '2-digit',
      month: '2-digit',
    });
    const targetSlotLabel = mealSlots.find((s) => s.slot === toSlot)?.label ?? toSlot;
    setFeedback(
      dstTitle.trim()
        ? lang === 'de'
          ? `„${srcTitle}“ mit „${dstTitle}“ (${targetDayFmt}, ${targetSlotLabel}) getauscht.`
          : `Swapped "${srcTitle}" with "${dstTitle}" (${targetDayFmt}, ${targetSlotLabel}).`
        : lang === 'de'
          ? `„${srcTitle}“ auf ${targetDayFmt} (${targetSlotLabel}) verschoben.`
          : `Moved "${srcTitle}" to ${targetDayFmt} (${targetSlotLabel}).`
    );
  };

  const applyRecipeToCalendarDate = async (
    recipe: MealRecipe,
    dateKey: string,
    slot: MealSlotKey,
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

    const slotLabel = mealSlots.find((s) => s.slot === slot)?.label ?? slot;
    const dayFmt = parsedDate.toLocaleDateString(locale, { weekday: 'short', day: '2-digit', month: '2-digit' });
    setFeedback(
      lang === 'de'
        ? `„${recipe.title}“ am ${dayFmt} (${slotLabel}) eingeplant.`
        : `Scheduled "${recipe.title}" on ${dayFmt} (${slotLabel}).`
    );
  };

  const handleQuickAddTitle = async (dateKey: string, slot: MealSlotKey, rawTitle: string) => {
    const title = rawTitle.trim();
    if (!title) return;
    const bookMatch = savedRecipes.find((r) => r.title.trim().toLowerCase() === title.toLowerCase());
    if (bookMatch) {
      await applyRecipeToCalendarDate(bookMatch, dateKey, slot, false, false);
    } else {
      const parsedDate = new Date(`${dateKey}T12:00:00`);
      const existing = getMealForDate(parsedDate);
      await saveMealForDate(dateKey, {
        ...existing,
        [slot]: title,
        requestedByProfileId: activeProfile?.id ?? existing.requestedByProfileId,
      });
    }
    setQuickSlot(null);
    setQuickTitle('');
  };

  const openMealRecipeModal = (params: {
    mode: 'calendar' | 'book';
    dateKey?: string;
    dayLabel: string;
    slot?: MealSlotKey;
    title: string;
    existingRecipe?: MealRecipe;
    fallbackIngredients: string[];
    fallbackUrl?: string;
    startEditing?: boolean;
  }) => {
    const bookMatch =
      !params.existingRecipe && params.title
        ? savedRecipes.find((r) => r.title.toLowerCase() === params.title.trim().toLowerCase())
        : undefined;
    const base = params.existingRecipe ?? bookMatch;
    const recipe: MealRecipe = base
      ? { ...base, title: base.title || params.title, ingredients: [...base.ingredients] }
      : {
          title: params.title,
          ingredients: [...params.fallbackIngredients],
          instructions: '',
          url: params.fallbackUrl,
        };
    const baseServings = Math.max(1, parseInt(recipe.servings ?? '2', 10) || 2);
    setModalPortions(baseServings);
    setActiveRecipeModal({
      mode: params.mode,
      dateKey: params.dateKey,
      dayLabel: params.dayLabel,
      slot: params.slot,
      recipe,
    });
    setRecipeDraft(recipe);
    setEditingRecipeInModal(Boolean(params.startEditing) || (!recipe.instructions && !recipe.title));
    // Pre-check ONLY missing or partially missing ingredients by default (user can adjust checkboxes freely)
    const evalMatch = evaluateRecipeMatch(recipe.ingredients, pantryItems, 1);
    const defaultChecked = evalMatch.perIngredient
      .filter((x) => x.status !== 'available')
      .map((x) => x.raw);
    setRecipeSelectedIngs(new Set(defaultChecked));
    setRecipeActionMsg(null);
    setShowMovePanel(false);
    setMoveTargetDate(params.dateKey ?? toLocalDateKey(new Date()));
    setMoveTargetSlot(params.slot ?? 'dinner');
  };

  const openCookConfirmDialog = (params: {
    key: string;
    title: string;
    ingredients: string[];
    baseServings: number;
    chosenPortions: number;
    dateKey?: string;
    slot?: MealSlotKey;
    inModal?: boolean;
  }) => {
    const cleanIngs = params.ingredients.map((s) => s.trim()).filter(Boolean);
    setPendingCookDialog({
      ...params,
      ingredients: cleanIngs,
      selectedIngredients: new Set(cleanIngs),
    });
  };

  /**
   * Unified "Gekocht" flow:
   * 1. Deducts counted ingredients proportionally from `data/inventory.json` (staples stay inStock).
   * 2. Updates pantry live + shows clear feedback toast with deducted amounts.
   * 3. If planned in the weekly meal plan (`dateKey` + `slot`), marks slot `cooked: true` without deleting it!
   */
  const handleCookDish = async (params: {
    key: string;
    ingredients: string[];
    baseServings: number;
    chosenPortions: number;
    dateKey?: string;
    slot?: MealSlotKey;
    inModal?: boolean;
  }) => {
    setBusyRecipeKey(params.key);
    try {
      const factor = params.chosenPortions / Math.max(1, params.baseServings);
      const res = await cookRecipeDeductInventoryApi(params.ingredients, factor);
      if (res.ok && res.items) {
        onPantryChanged?.(res.items);
      }

      // Mark weekly plan slot as cooked (keep entry in weekly plan!)
      if (params.dateKey && params.slot) {
        const curEntry = mealCalendar[params.dateKey] ?? EMPTY_MEAL;
        const nextCalendar = {
          ...mealCalendar,
          [params.dateKey]: {
            ...curEntry,
            cookedSlots: {
              ...(curEntry.cookedSlots ?? {}),
              [params.slot]: true,
            },
          },
        };
        await onSaveHub({ mealCalendar: nextCalendar });
      }
      setCookedRecipeKeys((prev) => new Set(prev).add(params.key));

      const detailsText =
        res.deductedDetails && res.deductedDetails.length > 0
          ? res.deductedDetails
              .map((d) => `-${d.deducted} ${d.unit} ${d.name}`)
              .join(', ')
          : lang === 'de'
            ? 'Keine zählbaren Bestandsartikel abgezogen'
            : 'No counted pantry items deducted';
      const msg =
        lang === 'de'
          ? `Erledigt (${params.chosenPortions} Port.): ${detailsText}`
          : `Done (${params.chosenPortions} serv.): ${detailsText}`;

      if (params.inModal) {
        setRecipeActionMsg({ ok: true, text: msg });
      }
      setPantryActionMsg(msg);
      setTimeout(() => setPantryActionMsg(null), 7000);
    } finally {
      setBusyRecipeKey(null);
    }
  };

  const saveActiveRecipeModal = async (nextRecipe: MealRecipe) => {
    if (!activeRecipeModal) return;
    const cleanIngredients = nextRecipe.ingredients.map((s) => s.trim()).filter(Boolean);
    const cleanedRecipe: MealRecipe = {
      ...nextRecipe,
      id: nextRecipe.id || `recipe-${Date.now()}`,
      title: nextRecipe.title.trim() || (lang === 'de' ? 'Rezept' : 'Recipe'),
      ingredients: cleanIngredients,
    };

    if (activeRecipeModal.mode === 'book') {
      const res = await updateRecipeApi(cleanedRecipe.id!, cleanedRecipe);
      if (res.ok && res.recipes) {
        await onSaveHub({
          savedRecipes: res.recipes,
          ...(res.mealCalendar ? { mealCalendar: res.mealCalendar } : {}),
        });
      } else {
        await saveRecipeToBook(cleanedRecipe);
      }
    } else if (activeRecipeModal.mode === 'calendar' && activeRecipeModal.dateKey && activeRecipeModal.slot) {
      // If linked to a saved recipe in the recipe book, persist via PUT /api/recipes/:id too!
      if (cleanedRecipe.id && savedRecipes.some((r) => r.id === cleanedRecipe.id)) {
        const res = await updateRecipeApi(cleanedRecipe.id, cleanedRecipe);
        if (res.ok && res.recipes) {
          await onSaveHub({
            savedRecipes: res.recipes,
            ...(res.mealCalendar ? { mealCalendar: res.mealCalendar } : {}),
          });
        }
      }
      const parsed = new Date(`${activeRecipeModal.dateKey}T12:00:00`);
      const cur = getMealForDate(parsed);
      // Replace ingredients cleanly (NEVER re-merge deleted ingredients!)
      await saveMealForDate(activeRecipeModal.dateKey, {
        ...cur,
        [activeRecipeModal.slot]: cleanedRecipe.title,
        ingredients: cleanIngredients,
        recipeUrl: cleanedRecipe.url || cur.recipeUrl,
        recipes: {
          ...(cur.recipes ?? {}),
          [activeRecipeModal.slot]: cleanedRecipe,
        },
      });
    }

    // Reload fresh pantry stock so availability badges reflect the edited recipe immediately
    const freshPantry = await fetchInventoryApi();
    onPantryChanged?.(freshPantry);

    const evalMatch = evaluateRecipeMatch(cleanedRecipe.ingredients, freshPantry, 1);
    const defaultChecked = evalMatch.perIngredient
      .filter((x) => x.status !== 'available')
      .map((x) => x.raw);

    setActiveRecipeModal({ ...activeRecipeModal, recipe: cleanedRecipe });
    setRecipeDraft(cleanedRecipe);
    setRecipeSelectedIngs(new Set(defaultChecked));
    setNewDraftIngredient('');
    setEditingRecipeInModal(false);
    setRecipeActionMsg({
      ok: true,
      text: lang === 'de' ? 'Rezept gespeichert.' : 'Recipe saved.',
    });
  };

  // Chefkoch Search & Preview / Import
  const CHEFKOCH_PAGE_SIZE = 24;

  const handleChefkochSearch = async (append = false) => {
    const activeQuery = (append ? ckLastQuery || ckQuery : ckQuery).trim();
    if (!activeQuery) return;
    if (append) {
      setCkLoadingMore(true);
    } else {
      setCkLoading(true);
      setCkOffset(0);
      setCkHasMore(false);
      setCkTotalCount(undefined);
    }
    setCkError(null);
    setFeedback(null);
    try {
      const nextOffset = append ? ckOffset : 0;
      const res = await searchChefkochApi(activeQuery, {
        limit: CHEFKOCH_PAGE_SIZE,
        offset: nextOffset,
      });
      if (!res.ok) {
        setCkError(res.error || 'Chefkoch search failed');
        if (!append) setCkResults([]);
        setCkHasMore(false);
      } else {
        setCkLastQuery(activeQuery);
        setCkTotalCount(res.totalCount);
        setCkHasMore(Boolean(res.hasMore));
        if (append) {
          setCkResults((prev) => {
            const seen = new Set(prev.map((r) => r.id));
            const merged = [...prev];
            for (const item of res.recipes) {
              if (!seen.has(item.id)) {
                merged.push(item);
                seen.add(item.id);
              }
            }
            return merged;
          });
          setCkOffset(nextOffset + res.recipes.length);
        } else {
          setCkResults(res.recipes);
          setCkOffset(res.recipes.length);
          if (res.recipes.length === 0) {
            setCkError(lang === 'de' ? 'Keine Rezepte gefunden.' : 'No recipes found.');
          }
        }
      }
    } finally {
      setCkLoading(false);
      setCkLoadingMore(false);
    }
  };

  const handlePickChefkochResult = async (recipe: ChefkochRecipe) => {
    const alreadySaved = savedRecipes.some(
      (r) =>
        (r.sourceUrl && recipe.url && r.sourceUrl.trim() === recipe.url.trim()) ||
        (r.url && recipe.url && r.url.trim() === recipe.url.trim())
    );
    const initialMealRecipe: MealRecipe = {
      id: `ck-${recipe.id}`,
      title: recipe.title,
      sourceType: 'chefkoch',
      sourceUrl: recipe.url,
      ingredients: recipe.ingredients ?? [],
      instructions: recipe.instructions || '',
      servings: recipe.servings,
      prepTime: recipe.prepTime,
      url: recipe.url,
      imageUrl: recipe.imageUrl,
    };
    setPreviewRecipe({
      recipe: initialMealRecipe,
      rating: recipe.rating,
      subtitle: recipe.subtitle,
      chefkochId: recipe.id,
      isSaved: alreadySaved,
    });
    setPreviewError(null);
    setCkImportingId(recipe.id);
    setPreviewLoading(true);
    try {
      const detailed = await previewChefkochApi(recipe.id);
      if (detailed.ok && detailed.recipe) {
        const src = detailed.recipe;
        setPreviewRecipe((prev) =>
          prev && prev.chefkochId === recipe.id
            ? {
                ...prev,
                rating: src.rating ?? prev.rating,
                subtitle: src.subtitle ?? prev.subtitle,
                recipe: {
                  ...prev.recipe,
                  title: src.title || prev.recipe.title,
                  sourceUrl: src.url || prev.recipe.sourceUrl,
                  url: src.url || prev.recipe.url,
                  imageUrl: src.imageUrl || prev.recipe.imageUrl,
                  servings: src.servings || prev.recipe.servings,
                  prepTime: src.prepTime || prev.recipe.prepTime,
                  ingredients: mergeDuplicateIngredients(src.ingredients ?? []),
                  instructions: src.instructions || '',
                },
              }
            : prev
        );
      } else if (!detailed.ok) {
        setPreviewError(
          detailed.error ||
            (lang === 'de'
              ? 'Details konnten nicht geladen werden.'
              : 'Could not load recipe details.')
        );
      }
    } catch (err) {
      setPreviewError(err instanceof Error ? err.message : 'Preview failed');
    } finally {
      setPreviewLoading(false);
      setCkImportingId(null);
    }
  };

  const handleSavePreviewAsOwnRecipe = async () => {
    if (!previewRecipe || previewSaving) return;
    setPreviewSaving(true);
    setPreviewError(null);
    try {
      const rec = previewRecipe.recipe;
      if (previewRecipe.chefkochId && rec.sourceUrl) {
        const res = await importChefkochApi(rec.sourceUrl, true);
        if (res.ok && res.recipes) {
          await onSaveHub({ savedRecipes: res.recipes });
          setPreviewRecipe((prev) =>
            prev
              ? {
                  ...prev,
                  isSaved: true,
                  recipe: res.savedRecipe ?? prev.recipe,
                }
              : prev
          );
          setFeedback(
            lang === 'de'
              ? `„${rec.title}“ im Rezeptbuch gespeichert.`
              : `Saved "${rec.title}" to Recipe Book.`
          );
          return;
        }
      }
      await saveRecipeToBook({
        ...rec,
        id: rec.id || `rec-${Date.now()}`,
        ingredients: mergeDuplicateIngredients(rec.ingredients ?? []),
      });
      setPreviewRecipe((prev) => (prev ? { ...prev, isSaved: true } : prev));
      setFeedback(
        lang === 'de'
          ? `„${rec.title}“ im Rezeptbuch gespeichert.`
          : `Saved "${rec.title}" to Recipe Book.`
      );
    } catch (err) {
      setPreviewError(err instanceof Error ? err.message : 'Save failed');
    } finally {
      setPreviewSaving(false);
    }
  };

  const handleSchedulePreviewRecipe = async () => {
    if (!previewRecipe) return;
    const chosen = previewRecipe.recipe;
    setPreviewRecipe(null);
    await applyRecipeToCalendarDate(
      chosen,
      ckTargetDate,
      ckTargetSlot,
      ckAddIngredientsAlso,
      false
    );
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
        if (res.recipes) {
          await onSaveHub({ savedRecipes: res.recipes });
        }
        setPendingAssignRecipe(
          res.savedRecipe ?? {
            id: `ck-${res.recipe.id}`,
            title: res.recipe.title,
            sourceType: 'chefkoch',
            sourceUrl: res.recipe.url,
            ingredients: res.recipe.ingredients,
            instructions: res.recipe.instructions || '',
            servings: res.recipe.servings,
            prepTime: res.recipe.prepTime,
            url: res.recipe.url,
            imageUrl: res.recipe.imageUrl,
          }
        );
        setCkUrl('');
      }
    } finally {
      setCkLoading(false);
    }
  };

  // Family meal wishes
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

  const quickFilteredRecipes = useMemo(() => {
    const q = quickTitle.trim().toLowerCase();
    if (!q) return savedRecipes.slice(0, 5);
    return savedRecipes.filter((r) => r.title.toLowerCase().includes(q)).slice(0, 5);
  }, [savedRecipes, quickTitle]);

  const headerTitle =
    calendarView === 'month'
      ? weekAnchor.toLocaleDateString(locale, { month: 'long', year: 'numeric' })
      : `${lang === 'de' ? `KW ${kwNumber}` : `W${kwNumber}`} · ${weekDays[0].toLocaleDateString(locale, {
          day: '2-digit',
          month: '2-digit',
        })} – ${weekDays[6].toLocaleDateString(locale, {
          day: '2-digit',
          month: '2-digit',
          year: 'numeric',
        })}`;

  const mealsKwPills = useMemo(() => {
    const baseMonday = startOfIsoWeek(weekAnchor);
    return [0, 1, 2].map((offset) => {
      const d = addDays(baseMonday, offset * 7);
      return { date: d, kw: getIsoWeekNumber(d), active: offset === 0 };
    });
  }, [weekAnchor]);

  const nextWeekStart = addDays(weekDays[0], 7);
  const nextWeekEnd = addDays(weekDays[0], 13);
  const fmtMealShortDate = (d: Date) =>
    `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')}.`;

  const isCardBoardWeek = isCardTabs && !layoutDrawer && subTab === 'planner' && calendarView === 'week';

  useContextualFab(
    canEditMeals
      ? {
          id: 'meals-new-recipe',
          label: lang === 'de' ? 'Rezept hinzufügen' : 'Add recipe',
          onClick: () => {
            toolbarDrawer?.close();
            setSubTab('recipes');
            setShowNewRecipeForm(true);
            window.setTimeout(() => {
              newRecipeInputRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
              newRecipeInputRef.current?.focus();
            }, 60);
          },
        }
      : null
  );

  return (
    <div className={isCardBoardWeek ? 'oh-fill-view' : 'space-y-5'}>
      {/* In Card Board: sekundäre Aktionen, Ansichtswechsel & Essenswünsche im Rechts-Drawer */}
      {isCardTabs && (
        <ToolbarDrawerPortal
          title={lang === 'de' ? 'Essen & Wochenplan' : 'Meals & Planner'}
          badgeCount={allMealWishes.length}
        >
          <div className="oh-toolbar-drawer-section">
            <div className="oh-toolbar-drawer-label">{lang === 'de' ? 'Ansicht' : 'View'}</div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  setSubTab('planner');
                  setCalendarView('week');
                  toolbarDrawer?.close();
                }}
                data-testid="drawer-meals-week"
                className={`min-h-[44px] rounded-xl border px-3 text-xs font-semibold transition ${
                  subTab === 'planner' && calendarView === 'week'
                    ? 'border-cyan-500/60 bg-cyan-500/15 text-cyan-200'
                    : 'border-slate-800 bg-slate-950/60 text-slate-300'
                }`}
              >
                {lang === 'de' ? 'Woche (2×4)' : 'Week (2×4)'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setSubTab('planner');
                  setCalendarView('month');
                  toolbarDrawer?.close();
                }}
                data-testid="drawer-meals-month"
                className={`min-h-[44px] rounded-xl border px-3 text-xs font-semibold transition ${
                  subTab === 'planner' && calendarView === 'month'
                    ? 'border-cyan-500/60 bg-cyan-500/15 text-cyan-200'
                    : 'border-slate-800 bg-slate-950/60 text-slate-300'
                }`}
              >
                {lang === 'de' ? 'Monat' : 'Month'}
              </button>
            </div>
          </div>

          <div className="oh-toolbar-drawer-section">
            <div className="oh-toolbar-drawer-label">{lang === 'de' ? 'Wochen-Aktionen' : 'Weekly Actions'}</div>
            <div className="flex flex-col gap-2">
              {canEditShopping && weekSummary.ingredients.length > 0 && (
                <button
                  type="button"
                  onClick={async () => {
                    const count = await addIngredientsToShoppingList(weekSummary.lines);
                    setFeedback(
                      lang === 'de'
                        ? `${count} neue Zutat(en) dieser Woche auf die Einkaufsliste gesetzt.`
                        : `Added ${count} weekly ingredient(s) to Shopping List.`
                    );
                    toolbarDrawer?.close();
                  }}
                  className="oh-shell-touch inline-flex w-full items-center justify-center gap-2 rounded-xl border border-cyan-400/40 bg-cyan-400/10 px-3 text-xs font-semibold text-cyan-300 transition hover:bg-cyan-400/20"
                >
                  <ShoppingCart className="h-4 w-4" />
                  <span>{lang === 'de' ? 'Woche → Einkaufsliste' : 'Week → Shopping'}</span>
                </button>
              )}
              {canEditShopping && bringConnected && weekSummary.ingredients.length > 0 && (
                <button
                  type="button"
                  disabled={weekBringSending}
                  onClick={() => {
                    void handleSendWeekToBring();
                    toolbarDrawer?.close();
                  }}
                  className="oh-shell-touch inline-flex w-full items-center justify-center gap-2 rounded-xl border border-emerald-400/50 bg-emerald-400/15 px-3 text-xs font-semibold text-emerald-300 transition hover:bg-emerald-400/25 disabled:opacity-50"
                >
                  <Send className="h-4 w-4" />
                  <span>{lang === 'de' ? 'Woche an Bring! senden' : 'Send week to Bring!'}</span>
                </button>
              )}
              {canEditMeals && prevWeekPlannedCount > 0 && weekSummary.plannedDays < 7 && (
                <button
                  type="button"
                  onClick={() => {
                    void handleCopyPreviousWeek();
                    toolbarDrawer?.close();
                  }}
                  className="oh-shell-touch inline-flex w-full items-center justify-center gap-2 rounded-xl border border-slate-800 bg-slate-950 px-3 text-xs font-semibold text-slate-200 transition hover:border-amber-400/50"
                >
                  <Copy className="h-4 w-4" />
                  <span>{lang === 'de' ? 'Vorwoche übernehmen' : 'Copy prev. week'}</span>
                </button>
              )}
              {onOpenShoppingList && (
                <button
                  type="button"
                  onClick={() => {
                    toolbarDrawer?.close();
                    onOpenShoppingList();
                  }}
                  data-testid="drawer-meals-shopping"
                  className="oh-shell-touch inline-flex w-full items-center justify-center gap-2 rounded-xl border border-emerald-400/40 bg-emerald-400/10 px-3 text-xs font-semibold text-emerald-300 transition hover:bg-emerald-400/20"
                >
                  <ShoppingCart className="h-4 w-4" />
                  <span>
                    {t('nav.shopping')}
{hub.shoppingList.filter((i) => !i.checked).length > 0
  ? ` (${hub.shoppingList.filter((i) => !i.checked).length})`
  : ''}
                  </span>
                </button>
              )}
            </div>
          </div>

          {allMealWishes.length > 0 && (
            <div className="oh-toolbar-drawer-section">
              <div className="oh-toolbar-drawer-label">
                {lang === 'de' ? 'Essenswünsche' : 'Meal Wishes'} ({allMealWishes.length})
              </div>
              <div className="flex flex-wrap gap-1.5">
                {allMealWishes.map((w, i) => (
                  <button
                    key={`${w.profileName}-${w.wish}-${i}`}
                    type="button"
                    onClick={() => {
                      const match = savedRecipes.find((r) => r.title.toLowerCase() === w.wish.toLowerCase());
                      setPendingAssignRecipe(match ?? { title: w.wish, ingredients: [], instructions: '' });
                      toolbarDrawer?.close();
                    }}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-800 bg-slate-950 px-2.5 py-1 text-xs text-slate-200 hover:border-amber-400/50"
                  >
                    <span>{w.avatar}</span>
                    <span className="font-medium">{w.wish}</span>
                    <span className="text-[10px] text-slate-400">({w.profileName})</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </ToolbarDrawerPortal>
      )}

      {/* Entschlackte Kopfzeile im Card Board vs. Standard-Kopfzeile */}
      {isCardTabs ? (
        <div
          className="flex shrink-0 flex-wrap items-center justify-between gap-2"
          data-testid="meals-cardboard-bar"
        >
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            {(
              [
                {
                  id: 'planner' as const,
                  icon: CalendarDays,
                  label: `${lang === 'de' ? 'Wochenplan' : 'Planner'} (${weekSummary.plannedDays}/7)`,
                },
                {
                  id: 'recipes' as const,
                  icon: BookOpen,
                  label: `${lang === 'de' ? 'Rezepte' : 'Recipes'} (${savedRecipes.length})`,
                },
                {
                  id: 'timers' as const,
                  icon: Timer,
                  label:
                    activeTimerCount > 0
                      ? `${lang === 'de' ? 'Kochtimer' : 'Timers'} (${activeTimerCount})`
                      : lang === 'de'
                        ? 'Kochtimer'
                        : 'Timers',
                  alert: finishedTimerCount > 0,
                },
              ] as const
            ).map((item) => {
              const { id, icon: Icon, label } = item;
              const alert = 'alert' in item && item.alert;
              const active = subTab === id;
              return (
                <button
                  key={id}
                  type="button"
                  data-testid={`meals-subtab-${id}`}
                  onClick={() => setSubTab(id)}
                  className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-full border px-3.5 text-xs font-semibold transition ${
                    alert
                      ? 'animate-pulse border-amber-400/80 bg-amber-500/20 text-amber-200'
                      : active
                        ? 'border-cyan-500/50 bg-cyan-500/15 text-cyan-200'
                        : 'border-slate-800/60 bg-slate-900/70 text-slate-300 hover:border-slate-700'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span>{label}</span>
                </button>
              );
            })}

            {subTab === 'planner' && (
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => navigateCalendar(-1)}
                  aria-label={lang === 'de' ? 'Zurück' : 'Previous'}
                  className="inline-flex h-[44px] w-[44px] items-center justify-center rounded-full border border-slate-800/60 bg-slate-900/70 text-slate-300 hover:border-cyan-500/40"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={jumpToToday}
                  className="min-h-[44px] rounded-full border border-slate-800/60 bg-slate-900/70 px-3 text-xs font-semibold text-slate-200 hover:border-cyan-500/40"
                >
                  {lang === 'de' ? 'Heute' : 'Today'}
                </button>
                {calendarView === 'week' &&
                  mealsKwPills.map((pill) => (
                    <button
                      key={pill.date.toISOString()}
                      type="button"
                      onClick={() => setWeekAnchor(pill.date)}
                      className={`min-h-[44px] rounded-full px-3 text-xs font-semibold tabular-nums transition ${
                        pill.active
                          ? 'bg-cyan-500/20 text-cyan-200 ring-1 ring-cyan-500/40'
                          : 'text-slate-400 hover:bg-slate-800/40 hover:text-slate-100'
                      }`}
                    >
                      {lang === 'de' ? `KW ${pill.kw}` : `W${pill.kw}`}
                    </button>
                  ))}
                <button
                  type="button"
                  onClick={() => navigateCalendar(1)}
                  aria-label={lang === 'de' ? 'Weiter' : 'Next'}
                  className="inline-flex h-[44px] w-[44px] items-center justify-center rounded-full border border-slate-800/60 bg-slate-900/70 text-slate-300 hover:border-cyan-500/40"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
                <div className="ml-1 hidden items-center rounded-full border border-slate-800/60 bg-slate-900/70 p-0.5 sm:inline-flex">
                  <button
                    type="button"
                    data-testid="meals-view-week"
                    onClick={() => setCalendarView('week')}
                    className={`min-h-[40px] rounded-full px-3 text-xs font-semibold transition ${
                      calendarView === 'week'
                        ? 'bg-cyan-500/20 text-cyan-200 ring-1 ring-cyan-500/40'
                        : 'text-slate-400 hover:text-slate-100'
                    }`}
                  >
                    {lang === 'de' ? 'Woche' : 'Week'}
                  </button>
                  <button
                    type="button"
                    data-testid="meals-view-month"
                    onClick={() => setCalendarView('month')}
                    className={`min-h-[40px] rounded-full px-3 text-xs font-semibold transition ${
                      calendarView === 'month'
                        ? 'bg-cyan-500/20 text-cyan-200 ring-1 ring-cyan-500/40'
                        : 'text-slate-400 hover:text-slate-100'
                    }`}
                  >
                    {lang === 'de' ? 'Monat' : 'Month'}
                  </button>
                </div>
              </div>
            )}
          </div>

          {subTab === 'planner' && (
            <span className="truncate text-xs font-semibold text-slate-400 tabular-nums sm:text-sm">
              {headerTitle}
            </span>
          )}
        </div>
      ) : (
      /* Top Bar: 2 Clean Tabs (Wochenplan | Rezepte & Chefkoch) + Shopping shortcut */
      <SurfaceCard as="div" className="flex flex-wrap items-center justify-between gap-3 p-3.5">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              {
                id: 'planner' as const,
                icon: CalendarDays,
                label: `${lang === 'de' ? 'Wochenplan' : 'Meal Planner'} (${weekSummary.plannedDays}/7)`,
              },
              {
                id: 'recipes' as const,
                icon: BookOpen,
                label: `${lang === 'de' ? 'Rezepte & Chefkoch' : 'Recipes & Chefkoch'} (${savedRecipes.length})`,
              },
              {
                id: 'timers' as const,
                icon: Timer,
                label:
                  activeTimerCount > 0
                    ? `${lang === 'de' ? 'Kochtimer' : 'Timers'} (${activeTimerCount})`
                    : lang === 'de'
                      ? 'Kochtimer'
                      : 'Timers',
                alert: finishedTimerCount > 0,
              },
            ] as const
          ).map((item) => {
            const { id, icon: Icon, label } = item;
            const alert = 'alert' in item && item.alert;
            const active = subTab === id;
            return (
              <button
                key={id}
                type="button"
                data-testid={`meals-subtab-${id}`}
                onClick={() => setSubTab(id)}
                className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border px-3.5 py-2 text-xs font-semibold transition ${
                  alert
                    ? 'animate-pulse border-amber-400/80 bg-amber-500/20 text-amber-200'
                    : active
                      ? 'border-amber-400/60 bg-slate-950 text-amber-400'
                      : 'border-slate-800 bg-slate-950/60 text-slate-400 hover:border-slate-700 hover:text-slate-200'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{label}</span>
              </button>
            );
          })}
        </div>

        {onOpenShoppingList && (
          <button
            type="button"
            onClick={onOpenShoppingList}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold transition rounded-lg border border-emerald-400/40 bg-emerald-400/10 text-emerald-400 hover:bg-emerald-400/20"
          >
            <ShoppingCart className="h-3.5 w-3.5" />
            <span>
              {t('nav.shopping')}
{hub.shoppingList.filter((i) => !i.checked).length > 0
  ? ` (${hub.shoppingList.filter((i) => !i.checked).length})`
  : ''}
            </span>
          </button>
        )}
      </SurfaceCard>
      )}

      {pantryActionMsg && (
        <div
          className="flex items-center justify-between gap-2 border px-4 py-2.5 text-xs rounded-2xl border-emerald-400/40 bg-emerald-400/10 text-emerald-300"
        >
          <span>{pantryActionMsg}</span>
          <button type="button" onClick={() => setPantryActionMsg(null)} className="shrink-0 hover:text-white">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {feedback && (
        <div
          className="flex items-center justify-between border px-4 py-2.5 text-xs rounded-2xl border-emerald-400/40 bg-emerald-400/10 text-emerald-300"
        >
          <span>{feedback}</span>
          <button type="button" onClick={() => setFeedback(null)} className="hover:text-white">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Family Meal Wishes Strip (in Card Board im Rechts-Drawer) */}
      {!isCardTabs && allMealWishes.length > 0 && (
        <SurfaceCard as="div" className="flex flex-wrap items-center gap-2 p-3.5">
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-rose-400">
            <Heart className="h-3.5 w-3.5" />
            {lang === 'de' ? 'Essenswünsche:' : 'Meal Wishes:'}
          </span>
          {allMealWishes.map((w, i) => (
            <button
              key={`${w.profileName}-${w.wish}-${i}`}
              type="button"
              onClick={() => {
                const match = savedRecipes.find((r) => r.title.toLowerCase() === w.wish.toLowerCase());
                setPendingAssignRecipe(match ?? { title: w.wish, ingredients: [], instructions: '' });
              }}
              className="inline-flex items-center gap-1.5 border px-2.5 py-1 text-xs transition rounded-md border-slate-800 bg-slate-950 text-slate-200 hover:border-amber-400/50"
              title={lang === 'de' ? 'Klicken zum Einplanen' : 'Click to schedule'}
            >
              <span>{w.avatar}</span>
              <span className="font-medium">{w.wish}</span>
              <span className="text-[10px] text-slate-500">({w.profileName})</span>
            </button>
          ))}
        </SurfaceCard>
      )}

      {/* ── SUB-TAB 1: WEEKLY & MONTHLY MEAL PLANNER ────────────────────────── */}
      {subTab === 'planner' && isCardTabs && calendarView === 'week' ? (
        /* ── KOMPAKTES 2×4-KARTENRASTER FÜR CARD BOARD (Mo–Do oben, Fr–So + Nächste Woche/Einkauf unten) ── */
        <div
          data-testid="meals-week-cards"
          className="grid flex-[1_0_auto] grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4 lg:auto-rows-fr"
        >
          {weekDays.map((date) => {
            const dateKey = toLocalDateKey(date);
            const isToday = dateKey === todayKey;
            const entry = getMealForDate(date);
            const dayIngs = collectDayIngredients(entry);
            const requester = entry.requestedByProfileId
              ? familyProfiles.find((p) => p.id === entry.requestedByProfileId)
              : null;
            const weekdayShort = date.toLocaleDateString(locale, { weekday: 'short' }).replace(/\.$/, '');
            const dayLabel = `${weekdayShort}, ${date.getDate()}.`;
            const dayTitle = date.toLocaleDateString(locale, {
              weekday: 'long',
              day: '2-digit',
              month: '2-digit',
            });

            return (
              <section
                key={dateKey}
                data-testid={`meal-day-card-${dateKey}`}
                data-today={isToday ? 'true' : 'false'}
                className="np-card flex min-h-[190px] min-w-0 flex-col rounded-2xl p-2"
              >
                <div
                  className="flex min-h-[44px] shrink-0 items-center justify-between gap-1 rounded-xl px-2.5 py-0.5"
                  style={
                    isToday
                      ? { backgroundColor: 'var(--accent-today, #c75320)', color: 'var(--accent-today-fg, #ffffff)' }
                      : { backgroundColor: 'var(--surface-pill, rgba(148,163,184,0.14))' }
                  }
                >
                  <div className="flex min-w-0 items-center gap-1.5">
                    <span className="truncate text-sm font-bold tracking-tight">{dayLabel}</span>
                    {dayIngs.length > 0 && (
                      <span
                        className={`shrink-0 text-[10px] font-semibold tabular-nums ${
                          isToday ? 'text-white/85' : 'text-emerald-400'
                        }`}
                      >
                        · {dayIngs.length} {lang === 'de' ? 'Zut.' : 'ing.'}
                      </span>
                    )}
                    {requester && (
                      <span
                        title={requester.displayName || requester.name}
                        className={`shrink-0 text-xs ${isToday ? 'text-white/90' : 'text-slate-300'}`}
                      >
                        {requester.avatar}
                      </span>
                    )}
                  </div>
                  <div className="-mr-1.5 flex shrink-0 items-center">
                    {canEditShopping && dayIngs.length > 0 && (
                      <button
                        type="button"
                        data-testid={`meal-day-shopping-${dateKey}`}
                        onClick={async () => {
                          const count = await addIngredientsToShoppingList(dayIngs);
                          setFeedback(
                            lang === 'de'
                              ? `${count} neue Zutat(en) auf die Einkaufsliste gesetzt.`
                              : `Added ${count} ingredient(s) to Shopping List.`
                          );
                        }}
                        aria-label={
                          lang === 'de'
                            ? `Zutaten für ${dayLabel} auf Einkaufsliste`
                            : `Add ${dayLabel} ingredients to shopping list`
                        }
                        title={lang === 'de' ? 'Tageszutaten auf Einkaufsliste' : 'Day ingredients to Shopping List'}
                        className={`inline-flex h-[44px] w-[44px] items-center justify-center rounded-xl transition ${
                          isToday
                            ? 'text-white hover:bg-white/15'
                            : 'text-emerald-400 hover:bg-slate-800/30 hover:text-emerald-300'
                        }`}
                      >
                        <ShoppingCart className="h-4 w-4" />
                      </button>
                    )}
                    {canEditMeals && (
                      <button
                        type="button"
                        data-testid={`meal-day-edit-${dateKey}`}
                        onClick={() => {
                          setEditingDateKey(dateKey);
                          setDateDraft({ ...entry, ingredients: [...entry.ingredients] });
                        }}
                        aria-label={lang === 'de' ? `${dayLabel} bearbeiten` : `Edit ${dayLabel}`}
                        title={lang === 'de' ? `${dayLabel} bearbeiten` : `Edit ${dayLabel}`}
                        className={`inline-flex h-[44px] w-[44px] items-center justify-center rounded-xl transition ${
                          isToday
                            ? 'text-white hover:bg-white/15'
                            : 'text-slate-400 hover:bg-slate-800/30 hover:text-slate-100'
                        }`}
                      >
                        <Edit3 className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                </div>

                {/* 3 kompakte Mahlzeiten-Slots mit Bild, Rezept-Metadaten, Erledigt-Status & Schnellaktionen */}
                <div className="mt-1.5 flex flex-1 flex-col justify-between gap-1.5">
                  {mealSlots.map((s) => {
                    const value = (entry[s.slot] ?? '').trim();
                    const rec = resolveSlotRecipe(entry, s.slot);
                    const isCooked = Boolean(entry.cookedSlots?.[s.slot]);
                    const hasMeta = Boolean(
                      rec?.prepTime || rec?.servings || (rec?.ingredients.length ?? 0) > 0 || rec?.instructions
                    );

                    if (!value) {
                      return (
                        <button
                          key={s.slot}
                          type="button"
                          disabled={!canEditMeals}
                          data-testid={`meal-slot-empty-${dateKey}-${s.slot}`}
                          onClick={() => {
                            if (!canEditMeals) return;
                            setQuickSlot({ dateKey, slot: s.slot });
                            setQuickTitle('');
                          }}
                          className="flex min-h-[44px] min-w-0 flex-1 items-center gap-2 rounded-xl border border-dashed border-slate-800/60 bg-transparent px-2.5 py-1 text-left text-slate-400 transition hover:border-slate-600 disabled:cursor-default disabled:opacity-60"
                        >
                          <span className={`h-2 w-2 shrink-0 rounded-full ${s.dot}`} aria-hidden="true" />
                          <div className="min-w-0 flex-1">
                            <div className="text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
                              {s.label}
                            </div>
                            <div className="truncate text-xs text-slate-500">
                              {canEditMeals ? (lang === 'de' ? '+ Planen' : '+ Plan') : '—'}
                            </div>
                          </div>
                        </button>
                      );
                    }

                    return (
                      <div
                        key={s.slot}
                        data-testid={`meal-slot-card-${dateKey}-${s.slot}`}
                        className="group flex min-h-[48px] min-w-0 flex-1 items-center gap-1.5 rounded-xl border border-slate-800/70 bg-slate-950/45 px-1.5 py-1 transition hover:border-cyan-500/40"
                      >
                        <button
                          type="button"
                          onClick={() =>
                            openMealRecipeModal({
                              mode: 'calendar',
                              dateKey,
                              dayLabel: dayTitle,
                              slot: s.slot,
                              title: value,
                              existingRecipe: rec ?? entry.recipes?.[s.slot],
                              fallbackIngredients: entry.ingredients,
                              fallbackUrl: entry.recipeUrl,
                            })
                          }
                          className="flex min-h-[44px] min-w-0 flex-1 items-center gap-2 rounded-lg text-left"
                        >
                          <MealThumbnail
                            src={rec?.imageUrl}
                            alt={value}
                            size="sm"
                            accentClass={s.accent}
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5 text-[10px] font-semibold text-slate-400">
                              <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${s.dot}`} aria-hidden="true" />
                              <span className="shrink-0 tracking-wider uppercase">{s.label}</span>
                              {hasMeta && (
                                <span className="inline-flex min-w-0 items-center gap-1.5 truncate font-mono text-[9.5px] font-normal text-slate-500 tabular-nums">
                                  {rec?.prepTime && (
                                    <span className="inline-flex shrink-0 items-center gap-0.5">
                                      <Clock className="h-2.5 w-2.5 text-cyan-400" aria-hidden="true" />
                                      {rec.prepTime}
                                    </span>
                                  )}
                                  {rec?.servings && (
                                    <span className="inline-flex shrink-0 items-center gap-0.5">
                                      <Users className="h-2.5 w-2.5 text-amber-400" aria-hidden="true" />
                                      {rec.servings}
                                    </span>
                                  )}
                                  {rec && rec.ingredients.length > 0 && (
                                    <span className="shrink-0">{rec.ingredients.length} Zut.</span>
                                  )}
                                  {rec?.instructions && (
                                    <BookOpen className="h-2.5 w-2.5 shrink-0 text-emerald-400" aria-hidden="true" />
                                  )}
                                </span>
                              )}
                            </div>
                            <div className="truncate text-xs font-semibold text-slate-100">{value}</div>
                          </div>
                        </button>

                        <div className="flex shrink-0 items-center">
                          {isCooked ? (
                            <span
                              data-testid={`meal-slot-cooked-${dateKey}-${s.slot}`}
                              title={lang === 'de' ? 'Erledigt / Gekocht' : 'Done / Cooked'}
                              className="inline-flex h-7 items-center rounded-md bg-emerald-500/20 px-1.5 text-[10px] font-bold text-emerald-300 ring-1 ring-emerald-500/40"
                            >
                              ✓
                            </span>
                          ) : (
                            <button
                              type="button"
                              data-testid={`meal-slot-cook-${dateKey}-${s.slot}`}
                              disabled={busyRecipeKey === `${dateKey}-${s.slot}`}
                              onClick={() => {
                                const slotRec = rec ?? entry.recipes?.[s.slot];
                                const ings = slotRec?.ingredients?.length
                                  ? slotRec.ingredients
                                  : entry.ingredients;
                                const baseServ = Math.max(1, parseInt(slotRec?.servings ?? '2', 10) || 2);
                                void openCookConfirmDialog({
                                  key: `${dateKey}-${s.slot}`,
                                  title: value,
                                  ingredients: ings,
                                  baseServings: baseServ,
                                  chosenPortions: baseServ,
                                  dateKey,
                                  slot: s.slot,
                                });
                              }}
                              aria-label={
                                lang === 'de'
                                  ? `${value} als gekocht markieren`
                                  : `Mark ${value} as cooked`
                              }
                              title={
                                lang === 'de'
                                  ? 'Auf Erledigt setzen & Bestand abziehen'
                                  : 'Mark as Done & deduct stock'
                              }
                              className="inline-flex h-[44px] w-[36px] items-center justify-center rounded-lg text-slate-400 transition hover:bg-slate-800/60 hover:text-amber-300 disabled:opacity-50"
                            >
                              <ChefHat className="h-3.5 w-3.5" />
                            </button>
                          )}

                          {canEditMeals && (
                            <button
                              type="button"
                              data-testid={`meal-slot-clear-${dateKey}-${s.slot}`}
                              onClick={() => void clearCalendarSlot(date, s.slot)}
                              aria-label={lang === 'de' ? `${value} entfernen` : `Remove ${value}`}
                              title={lang === 'de' ? 'Entfernen' : 'Remove'}
                              className="inline-flex h-[44px] w-[32px] items-center justify-center rounded-lg text-slate-500 transition hover:bg-slate-800/60 hover:text-rose-400"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            );
          })}

          {/* 8. Karte: Nächste Woche & Einkaufs-Zusammenfassung */}
          <section
            data-testid="meals-next-week-card"
            className="np-card flex min-h-[190px] min-w-0 flex-col justify-between overflow-hidden rounded-2xl p-2 lg:min-h-0"
          >
            <button
              type="button"
              onClick={() => navigateCalendar(1)}
              className="flex min-h-[44px] w-full shrink-0 items-center justify-between gap-2 rounded-xl px-3 py-1 text-left transition hover:brightness-95"
              style={{ backgroundColor: 'var(--surface-pill, rgba(148,163,184,0.14))' }}
            >
              <div className="min-w-0">
                <div className="truncate text-sm font-bold tracking-tight text-slate-100">
                  {lang === 'de' ? 'Nächste Woche' : 'Next Week'}
                </div>
                <div className="text-[10.5px] font-medium text-slate-400 tabular-nums">
                  {fmtMealShortDate(nextWeekStart)} – {fmtMealShortDate(nextWeekEnd)}
                </div>
              </div>
              <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" />
            </button>

            <div className="my-1.5 space-y-1 px-1.5 text-xs text-slate-300 tabular-nums">
              <div className="flex items-center justify-between">
                <span className="text-slate-400">{lang === 'de' ? 'Geplante Tage' : 'Planned days'}</span>
                <span className="font-bold text-slate-100">{weekSummary.plannedDays} / 7</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-400">{lang === 'de' ? 'Mahlzeiten' : 'Meals'}</span>
                <span className="font-bold text-slate-100">{weekSummary.totalMeals}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-400">{lang === 'de' ? 'Zutaten' : 'Ingredients'}</span>
                <span className="font-bold text-emerald-400">{weekSummary.ingredients.length}</span>
              </div>
            </div>

            <div className="flex shrink-0 flex-col gap-1.5">
              {canEditShopping && weekSummary.ingredients.length > 0 ? (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={async () => {
                      const count = await addIngredientsToShoppingList(weekSummary.lines);
                      setFeedback(
                        lang === 'de'
                          ? `${count} neue Zutat(en) dieser Woche auf die Einkaufsliste gesetzt.`
                          : `Added ${count} weekly ingredient(s) to Shopping List.`
                      );
                    }}
                    className="inline-flex min-h-[44px] min-w-0 flex-1 items-center justify-center gap-1.5 rounded-xl border border-cyan-400/40 bg-cyan-400/10 px-2.5 text-xs font-semibold text-cyan-300 transition hover:bg-cyan-400/20"
                  >
                    <ShoppingCart className="h-4 w-4 shrink-0" />
                    <span className="truncate">{lang === 'de' ? 'Woche → Einkauf' : 'Week → Shop'}</span>
                  </button>
                  {bringConnected && (
                    <button
                      type="button"
                      disabled={weekBringSending}
                      onClick={() => void handleSendWeekToBring()}
                      title={lang === 'de' ? 'Woche an Bring! senden' : 'Send week to Bring!'}
                      className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1 rounded-xl border border-emerald-400/50 bg-emerald-400/15 px-2.5 text-xs font-semibold text-emerald-300 transition hover:bg-emerald-400/25 disabled:opacity-50"
                    >
                      {weekBringSending ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Send className="h-3.5 w-3.5" />
                      )}
                      <span>Bring!</span>
                    </button>
                  )}
                </div>
              ) : onOpenShoppingList ? (
                <button
                  type="button"
                  onClick={onOpenShoppingList}
                  className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl border border-emerald-400/40 bg-emerald-400/10 px-3 text-xs font-semibold text-emerald-300 transition hover:bg-emerald-400/20"
                >
                  <ShoppingCart className="h-4 w-4" />
                  <span>
                    {t('nav.shopping')}
{hub.shoppingList.filter((i) => !i.checked).length > 0
  ? ` (${hub.shoppingList.filter((i) => !i.checked).length})`
  : ''}
                  </span>
                </button>
              ) : null}

              {canEditMeals && prevWeekPlannedCount > 0 && weekSummary.plannedDays < 7 && (
                <button
                  type="button"
                  onClick={() => void handleCopyPreviousWeek()}
                  className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl border border-slate-800 bg-slate-950/70 px-2.5 text-xs font-semibold text-slate-200 transition hover:border-amber-400/50"
                >
                  <Copy className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">
                    {lang === 'de' ? 'Vorwoche übernehmen' : 'Copy prev. week'}
                  </span>
                </button>
              )}
            </div>
          </section>

          {/* Portal-Dialog zum Schnell-Einplanen eines Slots im Card Board (Rezeptbuch, Essenswünsche & Chefkoch) */}
          {quickSlot && (
            <Dialog
              open={true}
              onClose={() => {
                setQuickSlot(null);
                setQuickTitle('');
              }}
              ariaLabel={lang === 'de' ? 'Mahlzeit einplanen' : 'Plan meal'}
              panelClassName="np-card max-h-[88vh] w-full max-w-lg overflow-y-auto rounded-2xl p-5 space-y-4"
            >
              {(() => {
                const slotCfg = mealSlots.find((s) => s.slot === quickSlot.slot);
                const parsedDate = new Date(`${quickSlot.dateKey}T12:00:00`);
                const slotDayLabel = parsedDate.toLocaleDateString(locale, {
                  weekday: 'long',
                  day: '2-digit',
                  month: '2-digit',
                });
                const dayEntry = getMealForDate(parsedDate);
                return (
                  <>
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-1.5 text-[11px] font-semibold tracking-wider text-amber-400 uppercase">
                          {slotCfg && <span className={`h-2 w-2 rounded-full ${slotCfg.dot}`} />}
                          <span>{slotCfg?.label ?? quickSlot.slot}</span>
                        </div>
                        <h3 className="text-base font-bold text-white capitalize">{slotDayLabel}</h3>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setQuickSlot(null);
                          setQuickTitle('');
                        }}
                        aria-label={lang === 'de' ? 'Schließen' : 'Close'}
                        className="inline-flex h-[44px] w-[44px] items-center justify-center rounded-xl text-slate-400 hover:bg-slate-800 hover:text-white"
                      >
                        <X className="h-5 w-5" />
                      </button>
                    </div>

                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        autoFocus
                        data-testid="cardboard-quick-add-input"
                        value={quickTitle}
                        onChange={(e) => setQuickTitle(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && quickTitle.trim()) {
                            void handleQuickAddTitle(quickSlot.dateKey, quickSlot.slot, quickTitle);
                          } else if (e.key === 'Escape') {
                            setQuickSlot(null);
                            setQuickTitle('');
                          }
                        }}
                        placeholder={lang === 'de' ? 'Gericht tippen oder Rezept suchen…' : 'Type meal or search recipe…'}
                        className="min-h-[44px] min-w-0 flex-1 rounded-xl border border-slate-700 bg-slate-950 px-3 text-xs text-white focus:border-cyan-500/60 focus:outline-none"
                      />
                      <button
                        type="button"
                        disabled={!quickTitle.trim()}
                        data-testid="cardboard-quick-add-submit"
                        onClick={() => void handleQuickAddTitle(quickSlot.dateKey, quickSlot.slot, quickTitle)}
                        className="min-h-[44px] rounded-xl bg-cyan-500 px-4 text-xs font-bold text-slate-950 hover:bg-cyan-400 disabled:opacity-40"
                      >
                        OK
                      </button>
                    </div>

                    {quickFilteredRecipes.length > 0 && (
                      <div className="space-y-1.5">
                        <div className="text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
                          {lang === 'de' ? 'Aus Rezeptbuch' : 'From Recipe Book'}
                        </div>
                        <div className="space-y-1.5">
                          {quickFilteredRecipes.map((r, idx) => (
                            <button
                              key={r.id ?? `${r.title}-${idx}`}
                              type="button"
                              onClick={async () => {
                                await applyRecipeToCalendarDate(r, quickSlot.dateKey, quickSlot.slot, false, false);
                                setQuickSlot(null);
                                setQuickTitle('');
                              }}
                              className="flex min-h-[44px] w-full items-center gap-2.5 rounded-xl border border-slate-800 bg-slate-950/70 px-2.5 py-1.5 text-left text-xs text-slate-200 transition hover:border-cyan-500/50 hover:text-white"
                            >
                              <MealThumbnail src={r.imageUrl} alt={r.title} size="sm" accentClass="text-cyan-400" />
                              <div className="min-w-0 flex-1">
                                <div className="truncate font-semibold">{r.title}</div>
                                {(r.prepTime || r.servings || r.ingredients.length > 0) && (
                                  <div className="flex flex-wrap items-center gap-2 font-mono text-[10px] text-slate-400 tabular-nums">
                                    {r.prepTime && <span>{r.prepTime}</span>}
                                    {r.servings && <span>{r.servings} Port.</span>}
                                    {r.ingredients.length > 0 && <span>{r.ingredients.length} Zut.</span>}
                                  </div>
                                )}
                              </div>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {allMealWishes.length > 0 && (
                      <div className="space-y-1.5">
                        <div className="text-[10px] font-semibold tracking-wider text-rose-400 uppercase">
                          {lang === 'de' ? 'Essenswünsche' : 'Meal Wishes'}
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {allMealWishes.map((w, idx) => (
                            <button
                              key={`${w.profileName}-${w.wish}-${idx}`}
                              type="button"
                              onClick={() => void handleQuickAddTitle(quickSlot.dateKey, quickSlot.slot, w.wish)}
                              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-800 bg-slate-950 px-3 text-xs text-slate-200 hover:border-amber-400/50"
                            >
                              <span>{w.avatar}</span>
                              <span className="font-medium">{w.wish}</span>
                              <span className="text-[10px] text-slate-400">({w.profileName})</span>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800 pt-3">
                      <button
                        type="button"
                        onClick={() => {
                          setCkTargetDate(quickSlot.dateKey);
                          setCkTargetSlot(quickSlot.slot);
                          setQuickSlot(null);
                          setQuickTitle('');
                          setSubTab('recipes');
                        }}
                        className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl border border-emerald-400/40 bg-emerald-400/10 px-3 text-xs font-semibold text-emerald-300 hover:bg-emerald-400/20"
                      >
                        <ChefHat className="h-4 w-4" />
                        <span>{lang === 'de' ? 'Auf Chefkoch suchen' : 'Search Chefkoch'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const targetKey = quickSlot.dateKey;
                          setQuickSlot(null);
                          setQuickTitle('');
                          setEditingDateKey(targetKey);
                          setDateDraft({ ...dayEntry, ingredients: [...dayEntry.ingredients] });
                        }}
                        className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-slate-700 px-3 text-xs font-semibold text-slate-300 hover:text-white"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                        <span>{lang === 'de' ? 'Ganzen Tag bearbeiten' : 'Edit full day'}</span>
                      </button>
                    </div>
                  </>
                );
              })()}
            </Dialog>
          )}

          {/* Portal-Dialog zum Bearbeiten eines Tages im Card Board (CLAUDE.md: kein Backdrop-Close bei Formularen) */}
          {editingDateKey && dateDraft && (
            <Dialog
              open={true}
              onClose={() => {
                setEditingDateKey(null);
                setDateDraft(null);
              }}
              ariaLabel={lang === 'de' ? 'Tag planen' : 'Edit day meals'}
              panelClassName="np-card max-h-[88vh] w-full max-w-lg overflow-y-auto rounded-2xl p-5 space-y-4"
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-base font-bold text-white">
                  {new Date(`${editingDateKey}T12:00:00`).toLocaleDateString(locale, {
                    weekday: 'long',
                    day: '2-digit',
                    month: '2-digit',
                  })}
                </h3>
                <button
                  type="button"
                  onClick={() => {
                    setEditingDateKey(null);
                    setDateDraft(null);
                  }}
                  aria-label={lang === 'de' ? 'Schließen' : 'Close'}
                  className="inline-flex h-[44px] w-[44px] items-center justify-center rounded-xl text-slate-400 hover:bg-slate-800 hover:text-white"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <div className="space-y-3">
                {mealSlots.map((s) => (
                  <div key={s.slot} className="space-y-1">
                    <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-300">
                      <span className={`h-2 w-2 rounded-full ${s.dot}`} />
                      <span>{s.label}</span>
                    </label>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="text"
                        value={dateDraft[s.slot] ?? ''}
                        onChange={(e) => setDateDraft({ ...dateDraft, [s.slot]: e.target.value })}
                        placeholder={lang === 'de' ? `${s.label} eintragen…` : `Enter ${s.label.toLowerCase()}…`}
                        className="min-h-[44px] min-w-0 flex-1 rounded-xl border border-slate-700 bg-slate-950 px-3 text-xs text-white focus:border-cyan-500/60 focus:outline-none"
                      />
                      {Boolean(dateDraft[s.slot]?.trim()) && (
                        <button
                          type="button"
                          onClick={() => {
                            const nextRecipes = { ...(dateDraft.recipes ?? {}) };
                            delete nextRecipes[s.slot];
                            setDateDraft({ ...dateDraft, [s.slot]: '', recipes: nextRecipes });
                          }}
                          aria-label={lang === 'de' ? `${s.label} leeren` : `Clear ${s.label}`}
                          className="inline-flex h-[44px] w-[44px] shrink-0 items-center justify-center rounded-xl border border-slate-800 bg-slate-950 text-slate-400 hover:text-rose-400"
                        >
                          <X className="h-4 w-4" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}

                <div className="space-y-1">
                  <label className="block text-xs font-semibold text-slate-300">
                    {t('meals.ingredients')} ({lang === 'de' ? 'kommagetrennt' : 'comma-separated'})
                  </label>
                  <input
                    type="text"
                    value={dateDraft.ingredients.join(', ')}
                    onChange={(e) =>
                      setDateDraft({
                        ...dateDraft,
                        ingredients: e.target.value
                          .split(',')
                          .map((x) => x.trim())
                          .filter(Boolean),
                      })
                    }
                    placeholder={`${t('meals.ingredients')} (kommagetrennt)`}
                    className="min-h-[44px] w-full rounded-xl border border-slate-700 bg-slate-950 px-3 text-xs text-slate-200 focus:border-cyan-500/60 focus:outline-none"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                <div>
                  {hasAnyMeal(mealCalendar[editingDateKey]) && (
                    <button
                      type="button"
                      data-testid="cardboard-day-clear-all"
                      onClick={() => void deleteCalendarDay(new Date(`${editingDateKey}T12:00:00`))}
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 text-xs font-semibold text-rose-300 hover:bg-rose-500/20"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      <span>{lang === 'de' ? 'Tag leeren' : 'Clear day'}</span>
                    </button>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setEditingDateKey(null);
                      setDateDraft(null);
                    }}
                    className="min-h-[44px] rounded-xl border border-slate-700 px-4 text-xs font-semibold text-slate-300 hover:text-white"
                  >
                    {lang === 'de' ? 'Abbrechen' : 'Cancel'}
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await saveMealForDate(editingDateKey, dateDraft);
                      setEditingDateKey(null);
                      setDateDraft(null);
                    }}
                    className="min-h-[44px] rounded-xl bg-cyan-500 px-4 text-xs font-bold text-slate-950 hover:bg-cyan-400"
                  >
                    {lang === 'de' ? 'Speichern' : 'Save'}
                  </button>
                </div>
              </div>
            </Dialog>
          )}
        </div>
      ) : subTab === 'planner' && (
        <SurfaceCard className="overflow-hidden">
          {/* Toolbar */}
          <div
            className={`flex flex-wrap items-center justify-between gap-3 border-b p-4 sm:px-5 ${
              isSwiss ? 'border-slate-800' : 'border-slate-800/80'
            }`}
          >
            <div className="flex items-center gap-3">
              <div
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-800 bg-slate-950 text-amber-400"
              >
                <UtensilsCrossed className="h-4 w-4" />
              </div>
              <div>
                <h2 className="text-base font-semibold tracking-tight text-white capitalize">{headerTitle}</h2>
                <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 font-mono text-[11px] text-slate-400 tabular-nums">
                  <span>
                    {weekSummary.plannedDays}/7 {lang === 'de' ? 'Tage geplant' : 'days planned'}
                  </span>
                  <span>·</span>
                  <span>
                    {weekSummary.totalMeals} {lang === 'de' ? 'Mahlzeiten' : 'meals'}
                  </span>
                  {weekSummary.ingredients.length > 0 && (
                    <>
                      <span>·</span>
                      <span className="text-emerald-400">
                        {weekSummary.ingredients.length} {t('meals.ingredients')}
                      </span>
                    </>
                  )}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {/* Weekly Actions */}
              {calendarView === 'week' && canEditShopping && weekSummary.ingredients.length > 0 && (
                <>
                  <button
                    type="button"
                    onClick={async () => {
                      const count = await addIngredientsToShoppingList(weekSummary.lines);
                      setFeedback(
                        lang === 'de'
                          ? `${count} neue Zutat(en) dieser Woche auf die Einkaufsliste gesetzt.`
                          : `Added ${count} weekly ingredient(s) to Shopping List.`
                      );
                    }}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-semibold transition rounded-lg border border-cyan-400/40 bg-cyan-400/10 text-cyan-300 hover:bg-cyan-400/20"
                  >
                    <ShoppingCart className="h-3.5 w-3.5" />
                    <span>{lang === 'de' ? 'Woche → Einkaufsliste' : 'Week → Shopping'}</span>
                  </button>
                  {bringConnected && (
                    <button
                      type="button"
                      disabled={weekBringSending}
                      onClick={() => void handleSendWeekToBring()}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-semibold transition disabled:opacity-50 rounded-lg border border-emerald-400/50 bg-emerald-400/15 text-emerald-300 hover:bg-emerald-400/25"
                    >
                      {weekBringSending ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Send className="h-3.5 w-3.5" />
                      )}
                      <span>Bring!</span>
                    </button>
                  )}
                </>
              )}

              {calendarView === 'week' && canEditMeals && prevWeekPlannedCount > 0 && weekSummary.plannedDays < 7 && (
                <button
                  type="button"
                  onClick={() => void handleCopyPreviousWeek()}
                  title={
                    lang === 'de'
                      ? 'Geplante Tage der Vorwoche in noch leere Tage dieser Woche kopieren'
                      : 'Copy planned days from previous week into empty slots'
                  }
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium transition rounded-lg border border-slate-800 bg-slate-950 text-slate-300 hover:border-amber-400/50 hover:text-amber-300"
                >
                  <Copy className="h-3.5 w-3.5" />
                  <span>{lang === 'de' ? 'Vorwoche übernehmen' : 'Copy prev. week'}</span>
                </button>
              )}

              {/* Week / Month Switch */}
              <div
                className="flex items-center border p-0.5 text-xs rounded-lg border-slate-800 bg-slate-950"
              >
                <button
                  type="button"
                  onClick={() => setCalendarView('week')}
                  className={`inline-flex items-center gap-1.5 px-2.5 rounded-md py-1 font-semibold transition ${
                      calendarView === 'week' ? 'bg-slate-900 text-amber-400' : 'text-slate-400 hover:text-slate-200'
                    }`}
                >
                  <CalendarDays className="h-3.5 w-3.5" />
                  <span>{lang === 'de' ? 'Woche' : 'Week'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setCalendarView('month')}
                  className={`inline-flex items-center gap-1.5 px-2.5 rounded-md py-1 font-semibold transition ${
                      calendarView === 'month' ? 'bg-slate-900 text-amber-400' : 'text-slate-400 hover:text-slate-200'
                    }`}
                >
                  <LayoutGrid className="h-3.5 w-3.5" />
                  <span>{lang === 'de' ? 'Monat' : 'Month'}</span>
                </button>
              </div>

              {/* Prev / Today / Next */}
              <div
                className="flex items-center border p-0.5 rounded-lg border-slate-800 bg-slate-950"
              >
                <button
                  type="button"
                  onClick={() => navigateCalendar(-1)}
                  aria-label={lang === 'de' ? 'Zurück' : 'Previous'}
                  className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-md p-1.5 text-slate-300 hover:text-white"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={jumpToToday}
                  className="min-h-[44px] rounded-md px-2.5 py-1 text-xs font-semibold text-slate-200 hover:text-white"
                >
                  {lang === 'de' ? 'Heute' : 'Today'}
                </button>
                <button
                  type="button"
                  onClick={() => navigateCalendar(1)}
                  aria-label={lang === 'de' ? 'Weiter' : 'Next'}
                  className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-md p-1.5 text-slate-300 hover:text-white"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            </div>
          </div>

          {calendarView === 'week' ? (
            /* ── CLEAN 7-DAY ROW-BASED WEEKLY PLANNER (Mo–So × Morgens/Mittags/Abends) ── */
            <div>
              {/* Column Header Row (desktop) */}
              <div
                className={`hidden border-b px-5 py-2 text-[10px] font-medium tracking-wider uppercase lg:grid lg:grid-cols-12 lg:gap-4 ${
                  isSwiss
                    ? 'border-slate-800 bg-slate-950 text-slate-500'
                    : 'border-slate-800/80 bg-slate-950/60 text-slate-400'
                }`}
              >
                <div className="col-span-2">{lang === 'de' ? 'Tag' : 'Day'}</div>
                {mealSlots.map((s) => (
                  <div key={s.slot} className="col-span-3 flex items-center gap-1.5">
                    <span className={`h-1.5 w-1.5 rounded-full ${s.dot}`} />
                    <span>{s.label}</span>
                  </div>
                ))}
                <div className="col-span-1 text-right">{lang === 'de' ? 'Aktion' : 'Actions'}</div>
              </div>

              <div className={`divide-y ${isSwiss ? 'divide-slate-800' : 'divide-slate-800/80'}`}>
                {weekDays.map((date, dayIdx) => {
                  const dateKey = toLocalDateKey(date);
                  const isToday = dateKey === todayKey;
                  const isWeekend = dayIdx >= 5;
                  const entry = getMealForDate(date);
                  const dayIngs = collectDayIngredients(entry);
                  const isEditing = editingDateKey === dateKey && Boolean(dateDraft);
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
                      className={`grid grid-cols-1 items-start gap-3 px-4 py-3.5 sm:px-5 lg:grid-cols-12 lg:gap-4 ${
                        isToday
                          ? isSwiss
                            ? 'border-l-2 border-l-amber-400 bg-slate-950/80'
                            : 'bg-cyan-500/[0.06]'
                          : isWeekend
                            ? isSwiss
                              ? 'bg-slate-950/35'
                              : 'bg-slate-950/30'
                            : ''
                      }`}
                    >
                      {/* Day Label Column */}
                      <div className="flex items-center justify-between lg:col-span-2 lg:block">
                        <div>
                          <div className="flex items-center gap-2">
                            <span
                              className={`text-sm font-semibold capitalize ${
                                isToday
                                  ? isSwiss
                                    ? 'text-amber-400'
                                    : 'text-cyan-300'
                                  : isWeekend
                                    ? 'text-amber-200/90'
                                    : 'text-slate-100'
                              }`}
                            >
                              {date.toLocaleDateString(locale, { weekday: 'long' })}
                            </span>
                            {isToday && (
                              <span
                                className="px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase rounded-md bg-amber-400 text-slate-950"
                              >
                                {lang === 'de' ? 'Heute' : 'Today'}
                              </span>
                            )}
                          </div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-2 font-mono text-[11px] text-slate-500 tabular-nums">
                            <span>{date.toLocaleDateString(locale, { day: '2-digit', month: '2-digit' })}</span>
                            {dayIngs.length > 0 && (
                              <span className="text-emerald-400/90">
                                · {dayIngs.length} {lang === 'de' ? 'Zut.' : 'ing.'}
                              </span>
                            )}
                            {requester && (
                              <span className="text-[10px] text-slate-400">
                                {requester.avatar} {requester.name}
                              </span>
                            )}
                          </div>
                        </div>

                        {/* Mobile Actions */}
                        <div className="flex items-center gap-1 lg:hidden">
                          {dayIngs.length > 0 && !isEditing && (
                            <button
                              type="button"
                              onClick={async () => {
                                const count = await addIngredientsToShoppingList(dayIngs);
                                setFeedback(
                                  lang === 'de'
                                    ? `${count} neue Zutat(en) auf die Einkaufsliste gesetzt.`
                                    : `Added ${count} ingredient(s) to Shopping List.`
                                );
                              }}
                              title={lang === 'de' ? 'Zutaten auf Einkaufsliste' : 'Add to Shopping List'}
                              className="rounded-lg border border-emerald-500/35 bg-emerald-500/10 p-1.5 text-emerald-400"
                            >
                              <ShoppingCart className="h-3.5 w-3.5" />
                            </button>
                          )}
                          {canEditMeals && !isEditing && (
                            <button
                              type="button"
                              onClick={() => {
                                setEditingDateKey(dateKey);
                                setDateDraft({ ...entry, ingredients: [...entry.ingredients] });
                              }}
                              title={t('action.edit')}
                              className="rounded-lg border border-slate-800 bg-slate-950 p-1.5 text-slate-400 hover:text-white"
                            >
                              <Edit3 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </div>

                      {/* Meal Slots OR Inline Full-Day Editor */}
                      {isEditing && dateDraft ? (
                        <div className="space-y-2.5 lg:col-span-10">
                          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                            {mealSlots.map((s) => (
                              <input
                                key={s.slot}
                                type="text"
                                value={dateDraft[s.slot]}
                                onChange={(e) => setDateDraft({ ...dateDraft, [s.slot]: e.target.value })}
                                placeholder={s.label}
                                className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white focus:border-amber-400 focus:outline-none"
                              />
                            ))}
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            <input
                              type="text"
                              value={dateDraft.ingredients.join(', ')}
                              onChange={(e) =>
                                setDateDraft({
                                  ...dateDraft,
                                  ingredients: e.target.value
                                    .split(',')
                                    .map((x) => x.trim())
                                    .filter(Boolean),
                                })
                              }
                              placeholder={`${t('meals.ingredients')} (kommagetrennt)`}
                              className="min-w-[200px] flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-slate-200 focus:border-amber-400 focus:outline-none"
                            />
                            <button
                              type="button"
                              onClick={() => {
                                setEditingDateKey(null);
                                setDateDraft(null);
                              }}
                              className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-300"
                            >
                              {t('action.cancel')}
                            </button>
                            <button
                              type="button"
                              onClick={async () => {
                                await saveMealForDate(dateKey, dateDraft);
                                setEditingDateKey(null);
                                setDateDraft(null);
                              }}
                              className="rounded-lg bg-amber-400 px-3.5 py-1.5 text-xs font-semibold text-slate-950"
                            >
                              {t('action.save')}
                            </button>
                          </div>
                        </div>
                      ) : (
                        <>
                          {mealSlots.map((s) => {
                            const title = entry[s.slot]?.trim() || '';
                            const rec = resolveSlotRecipe(entry, s.slot);
                            const isQuickOpen = quickSlot?.dateKey === dateKey && quickSlot?.slot === s.slot;

                            return (
                              <div key={s.slot} className="lg:col-span-3">
                                {/* Mobile Slot Label */}
                                <div className="mb-1 flex items-center gap-1.5 text-[10px] font-medium tracking-wider text-slate-500 uppercase lg:hidden">
                                  <span className={`h-1.5 w-1.5 rounded-full ${s.dot}`} />
                                  <span>{s.label}</span>
                                </div>

                                {isQuickOpen ? (
                                  <div
                                    className="space-y-2 border p-2.5 rounded-xl border-amber-400/60 bg-slate-950"
                                  >
                                    <div className="flex items-center gap-1.5">
                                      <input
                                        type="text"
                                        autoFocus
                                        value={quickTitle}
                                        onChange={(e) => setQuickTitle(e.target.value)}
                                        onKeyDown={(e) => {
                                          if (e.key === 'Enter' && quickTitle.trim()) {
                                            void handleQuickAddTitle(dateKey, s.slot, quickTitle);
                                          } else if (e.key === 'Escape') {
                                            setQuickSlot(null);
                                            setQuickTitle('');
                                          }
                                        }}
                                        placeholder={
                                          lang === 'de' ? 'Gericht tippen + Enter…' : 'Type meal + Enter…'
                                        }
                                        className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-white focus:border-amber-400 focus:outline-none"
                                      />
                                      <button
                                        type="button"
                                        disabled={!quickTitle.trim()}
                                        onClick={() => void handleQuickAddTitle(dateKey, s.slot, quickTitle)}
                                        className="rounded-lg bg-amber-400 px-2 py-1 text-[11px] font-semibold text-slate-950 disabled:opacity-40"
                                      >
                                        OK
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setQuickSlot(null);
                                          setQuickTitle('');
                                        }}
                                        className="p-1 text-slate-500 hover:text-white"
                                      >
                                        <X className="h-3.5 w-3.5" />
                                      </button>
                                    </div>

                                    {quickFilteredRecipes.length > 0 && (
                                      <div className="space-y-1">
                                        <div className="text-[9px] font-medium tracking-wider text-slate-500 uppercase">
                                          {lang === 'de' ? 'Aus Rezeptbuch' : 'From Recipe Book'}
                                        </div>
                                        {quickFilteredRecipes.map((r, idx) => (
                                          <button
                                            key={r.id ?? `${r.title}-${idx}`}
                                            type="button"
                                            onClick={async () => {
                                              await applyRecipeToCalendarDate(r, dateKey, s.slot, false, false);
                                              setQuickSlot(null);
                                              setQuickTitle('');
                                            }}
                                            className="flex w-full items-center gap-2 rounded-md border border-slate-800 bg-slate-900 px-2 py-1 text-left text-[11px] text-slate-200 hover:border-amber-400/50 hover:text-white"
                                          >
                                            <MealThumbnail
                                              src={r.imageUrl}
                                              alt={r.title}
                                              size="xs"
                                              accentClass="text-cyan-400"
                                            />
                                            <span className="truncate">{r.title}</span>
                                          </button>
                                        ))}
                                      </div>
                                    )}

                                    <button
                                      type="button"
                                      onClick={() => {
                                        setCkTargetDate(dateKey);
                                        setCkTargetSlot(s.slot);
                                        setQuickSlot(null);
                                        setSubTab('recipes');
                                      }}
                                      className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-emerald-400/30 bg-emerald-400/10 py-1 text-[10px] font-semibold text-emerald-300 hover:bg-emerald-400/20"
                                    >
                                      <ChefHat className="h-3 w-3" />
                                      <span>{lang === 'de' ? 'Auf Chefkoch suchen' : 'Search Chefkoch'}</span>
                                    </button>
                                  </div>
                                ) : title ? (
                                  <div
                                    className="group flex items-center gap-2.5 border p-2 transition rounded-xl border-slate-800 bg-slate-950/75 hover:border-amber-400/50"
                                  >
                                    <button
                                      type="button"
                                      onClick={() =>
                                        openMealRecipeModal({
                                          mode: 'calendar',
                                          dateKey,
                                          dayLabel: dayTitle,
                                          slot: s.slot,
                                          title,
                                          existingRecipe: rec ?? entry.recipes?.[s.slot],
                                          fallbackIngredients: entry.ingredients,
                                          fallbackUrl: entry.recipeUrl,
                                        })
                                      }
                                      className="shrink-0"
                                    >
                                      <MealThumbnail
                                        src={rec?.imageUrl}
                                        alt={title}
                                        size="md"
                                        accentClass={s.accent}
                                      />
                                    </button>

                                    <button
                                      type="button"
                                      onClick={() =>
                                        openMealRecipeModal({
                                          mode: 'calendar',
                                          dateKey,
                                          dayLabel: dayTitle,
                                          slot: s.slot,
                                          title,
                                          existingRecipe: rec ?? entry.recipes?.[s.slot],
                                          fallbackIngredients: entry.ingredients,
                                          fallbackUrl: entry.recipeUrl,
                                        })
                                      }
                                      className="min-w-0 flex-1 text-left"
                                    >
                                      <div className="truncate text-xs font-semibold text-slate-100 group-hover:text-white">
                                        {title}
                                      </div>
                                      {(rec?.prepTime || rec?.servings || (rec?.ingredients.length ?? 0) > 0 || rec?.instructions) && (
                                        <div className="mt-0.5 flex flex-wrap items-center gap-2 font-mono text-[10px] text-slate-500 tabular-nums">
                                          {rec?.prepTime && (
                                            <span className="inline-flex items-center gap-0.5">
                                              <Clock className="h-2.5 w-2.5 text-cyan-400" />
                                              {rec.prepTime}
                                            </span>
                                          )}
                                          {rec?.servings && (
                                            <span className="inline-flex items-center gap-0.5">
                                              <Users className="h-2.5 w-2.5 text-amber-400" />
                                              {rec.servings}
                                            </span>
                                          )}
                                          {rec && rec.ingredients.length > 0 && (
                                            <span>{rec.ingredients.length} Zut.</span>
                                          )}
                                          {rec?.instructions && (
                                            <BookOpen className="h-2.5 w-2.5 text-emerald-400" />
                                          )}
                                        </div>
                                      )}
                                    </button>

                                    {entry.cookedSlots?.[s.slot] ? (
                                      <span className="shrink-0 rounded-md bg-emerald-500/20 px-2 py-0.5 text-[10px] font-bold text-emerald-300 ring-1 ring-emerald-500/40">
                                        ✓ {lang === 'de' ? 'Erledigt' : 'Done'}
                                      </span>
                                    ) : (
                                      <button
                                        type="button"
                                        disabled={busyRecipeKey === `${dateKey}-${s.slot}`}
                                        onClick={() => {
                                          const slotRec = rec ?? entry.recipes?.[s.slot];
                                          const ings = slotRec?.ingredients?.length
                                            ? slotRec.ingredients
                                            : entry.ingredients;
                                          const baseServ = Math.max(
                                            1,
                                            parseInt(slotRec?.servings ?? '2', 10) || 2
                                          );
                                          void openCookConfirmDialog({
                                            key: `${dateKey}-${s.slot}`,
                                            title,
                                            ingredients: ings,
                                            baseServings: baseServ,
                                            chosenPortions: baseServ,
                                            dateKey,
                                            slot: s.slot,
                                          });
                                        }}
                                        title={
                                          lang === 'de'
                                            ? 'Auf Erledigt setzen & Bestand abziehen'
                                            : 'Mark as Done & deduct stock'
                                        }
                                        className="inline-flex shrink-0 items-center gap-1 rounded-md border border-slate-700 bg-slate-900 px-2 py-0.5 text-[10px] font-medium text-slate-200 transition hover:border-amber-400/50 hover:text-white disabled:opacity-50"
                                      >
                                        <ChefHat className="h-3 w-3 text-slate-400" />
                                        <span>{lang === 'de' ? 'Geplant' : 'Planned'}</span>
                                      </button>
                                    )}

                                    {canEditMeals && (
                                      <button
                                        type="button"
                                        onClick={() => void clearCalendarSlot(date, s.slot)}
                                        title={lang === 'de' ? 'Entfernen' : 'Remove'}
                                        className="shrink-0 p-1 text-slate-600 opacity-0 transition group-hover:opacity-100 hover:text-rose-400"
                                      >
                                        <X className="h-3.5 w-3.5" />
                                      </button>
                                    )}
                                  </div>
                                ) : (
                                  <button
                                    type="button"
                                    disabled={!canEditMeals}
                                    onClick={() => {
                                      setQuickSlot({ dateKey, slot: s.slot });
                                      setQuickTitle('');
                                    }}
                                    className="flex w-full items-center gap-1.5 rounded-xl border border-dashed border-slate-800/90 px-2.5 py-2 text-left text-[11px] text-slate-600 transition hover:border-slate-600 hover:bg-slate-950 hover:text-slate-300 disabled:cursor-default disabled:opacity-40"
                                  >
                                    <Plus className="h-3 w-3 shrink-0" />
                                    <span>{lang === 'de' ? 'Planen' : 'Plan'}</span>
                                  </button>
                                )}
                              </div>
                            );
                          })}

                          {/* Desktop Day Actions Column */}
                          <div className="hidden items-center justify-end gap-1 lg:col-span-1 lg:flex">
                            {dayIngs.length > 0 && (
                              <button
                                type="button"
                                onClick={async () => {
                                  const count = await addIngredientsToShoppingList(dayIngs);
                                  setFeedback(
                                    lang === 'de'
                                      ? `${count} neue Zutat(en) auf die Einkaufsliste gesetzt.`
                                      : `Added ${count} ingredient(s) to Shopping List.`
                                  );
                                }}
                                title={lang === 'de' ? 'Tageszutaten auf Einkaufsliste' : 'Day ingredients to Shopping List'}
                                className="rounded-lg border border-emerald-400/30 bg-emerald-400/10 p-1.5 text-emerald-400 hover:bg-emerald-400/20"
                              >
                                <ShoppingCart className="h-3.5 w-3.5" />
                              </button>
                            )}
                            {canEditMeals && (
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingDateKey(dateKey);
                                  setDateDraft({ ...entry, ingredients: [...entry.ingredients] });
                                }}
                                title={t('action.edit')}
                                className="rounded-lg border border-slate-800 bg-slate-950 p-1.5 text-slate-400 hover:border-slate-600 hover:text-white"
                              >
                                <Edit3 className="h-3.5 w-3.5" />
                              </button>
                            )}
                            {canEditMeals && hasAnyMeal(entry) && (
                              <button
                                type="button"
                                onClick={() => void deleteCalendarDay(date)}
                                title={lang === 'de' ? 'Tag leeren' : 'Clear day'}
                                className="rounded-lg border border-slate-800 bg-slate-950 p-1.5 text-slate-500 hover:border-rose-500/40 hover:text-rose-400"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            /* ── CLEAN MONTH OVERVIEW (only real planned meals, zero dummy ghosts) ── */
            <div className="space-y-4 p-4 sm:p-5">
              <div className="grid grid-cols-7 gap-1.5">
                {weekdayHeaders.map((wd, i) => (
                  <div
                    key={wd}
                    className={`py-1 text-center text-[10px] font-semibold tracking-wider uppercase ${
                      i >= 5 ? 'text-amber-400/80' : 'text-slate-500'
                    }`}
                  >
                    {wd}
                  </div>
                ))}
                {monthGridDays.map((date) => {
                  const dateKey = toLocalDateKey(date);
                  const isCurrentMonth = date.getMonth() === weekAnchor.getMonth();
                  const isToday = dateKey === todayKey;
                  const isSelected = dateKey === selectedDateKey;
                  const entry = getMealForDate(date);
                  const planned = hasAnyMeal(entry);
                  return (
                    <button
                      key={dateKey}
                      type="button"
                      onClick={() => {
                        setSelectedDateKey(dateKey);
                        setCkTargetDate(dateKey);
                      }}
                      className={`flex min-h-[86px] flex-col justify-between rounded-xl border p-2 text-left transition ${
                        isSelected
                          ? isSwiss
                            ? 'border-amber-400 bg-slate-950'
                            : 'border-cyan-400 bg-cyan-500/10'
                          : isToday
                            ? 'border-amber-400/50 bg-amber-400/[0.06]'
                            : 'border-slate-800/90 bg-slate-950/60 hover:border-slate-700'
                      } ${!isCurrentMonth ? 'opacity-40' : ''}`}
                    >
                      <div className="flex items-center justify-between">
                        <span
                          className={`font-mono text-xs font-semibold tabular-nums ${
                            isToday ? 'text-amber-400' : 'text-slate-200'
                          }`}
                        >
                          {date.getDate()}
                        </span>
                        {planned && <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />}
                      </div>
                      <div className="mt-1 space-y-0.5">
                        {mealSlots.map((s) => {
                          const title = entry[s.slot]?.trim();
                          if (!title) return null;
                          return (
                            <div key={s.slot} className="flex items-center gap-1 text-[10px]">
                              <span className={`h-1 w-1 shrink-0 rounded-full ${s.dot}`} />
                              <span className="truncate text-slate-200">{title}</span>
                            </div>
                          );
                        })}
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* Selected Day Detail Bar inside Month View */}
              {(() => {
                const selEntry = getMealForDate(selectedDateObj);
                const selLabel = selectedDateObj.toLocaleDateString(locale, {
                  weekday: 'long',
                  day: '2-digit',
                  month: 'long',
                });
                return (
                  <div
                    className="border p-4 rounded-xl border-slate-800 bg-slate-950"
                  >
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-white capitalize">{selLabel}</span>
                      <button
                        type="button"
                        onClick={() => {
                          setWeekAnchor(atLocalNoon(selectedDateObj));
                          setCalendarView('week');
                        }}
                        className="font-mono text-[11px] text-amber-400 hover:underline"
                      >
                        {lang === 'de' ? 'Diese Woche im Wochenplan öffnen →' : 'Open week in planner →'}
                      </button>
                    </div>
                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                      {mealSlots.map((s) => {
                        const title = selEntry[s.slot]?.trim();
                        const rec = resolveSlotRecipe(selEntry, s.slot);
                        return (
                          <button
                            key={s.slot}
                            type="button"
                            onClick={() =>
                              openMealRecipeModal({
                                mode: 'calendar',
                                dateKey: selectedDateKey,
                                dayLabel: selLabel,
                                slot: s.slot,
                                title: title || '',
                                existingRecipe: rec ?? selEntry.recipes?.[s.slot],
                                fallbackIngredients: selEntry.ingredients,
                                fallbackUrl: selEntry.recipeUrl,
                              })
                            }
                            className="flex min-h-[48px] items-center gap-2.5 border p-2 text-left transition rounded-lg border-slate-800 bg-slate-900 hover:border-amber-400/50"
                          >
                            {title ? (
                              <MealThumbnail
                                src={rec?.imageUrl}
                                alt={title}
                                size="sm"
                                accentClass={s.accent}
                              />
                            ) : (
                              <span className={`h-2 w-2 shrink-0 rounded-full ${s.dot}`} />
                            )}
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5 text-[10px] tracking-wider text-slate-500 uppercase">
                                {title && <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${s.dot}`} />}
                                <span>{s.label}</span>
                              </div>
                              <div className={`truncate text-xs font-semibold ${title ? 'text-white' : 'text-slate-500'}`}>
                                {title || (lang === 'de' ? '+ Gericht eintragen' : '+ Add meal')}
                              </div>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })()}
            </div>
          )}
        </SurfaceCard>
      )}

      {/* ── SUB-TAB 2: RECIPES (CHEFKOCH IMPORT + OWN RECIPE BOOK) ──────────── */}
      {subTab === 'timers' && <KitchenTimerPanel />}

      {subTab === 'recipes' && (
        <div className="space-y-5">
          {/* Chefkoch Search & URL Import */}
          <SurfaceCard className="space-y-4 p-5">
            <div className="flex items-center gap-2.5">
              <div
                className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-800 bg-slate-950 text-emerald-400"
              >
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
                    className="w-full rounded-lg border border-slate-800 bg-slate-950 py-2 pr-3 pl-9 text-xs text-white placeholder-slate-500"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => void handleChefkochSearch()}
                  disabled={ckLoading || !ckQuery.trim()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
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
                  className="flex-1 rounded-lg border border-slate-800 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-200 placeholder-slate-500"
                />
                <button
                  type="button"
                  onClick={() => void handleImportChefkochUrl()}
                  disabled={ckLoading || !ckUrl.trim()}
                  className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs font-medium text-slate-200 hover:border-slate-500 disabled:opacity-50"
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
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
                  <span>
                    {typeof ckTotalCount === 'number'
                      ? lang === 'de'
                        ? `${ckResults.length} von ${ckTotalCount.toLocaleString('de-DE')} Rezepten angezeigt`
                        : `Showing ${ckResults.length} of ${ckTotalCount.toLocaleString('en-US')} recipes`
                      : lang === 'de'
                        ? `${ckResults.length} Rezepte angezeigt`
                        : `${ckResults.length} recipes shown`}
                  </span>
                  <span className="text-[10px] text-slate-500">
                    {lang === 'de'
                      ? 'Rezept anklicken für Zutaten & Zubereitung'
                      : 'Click a recipe for ingredients & instructions'}
                  </span>
                </div>
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
                  {ckResults.map((recipe) => (
                    <div
                      key={recipe.id}
                      data-chefkoch-card={recipe.id}
                      className="flex flex-col justify-between border p-3 transition hover:border-emerald-500/50 rounded-xl border-slate-800 bg-slate-950"
                    >
                      <button
                        type="button"
                        onClick={() => void handlePickChefkochResult(recipe)}
                        className="text-left"
                      >
                        {recipe.imageUrl && (
                          <img
                            src={recipe.imageUrl}
                            alt={recipe.title}
                            className="mb-2.5 h-28 w-full rounded-lg object-cover"
                            loading="lazy"
                          />
                        )}
                        <div className="line-clamp-2 text-xs font-semibold text-white">{recipe.title}</div>
                        <div className="mt-1 flex flex-wrap items-center gap-2 font-mono text-[10px] text-slate-400">
                          {recipe.prepTime && <span>{recipe.prepTime}</span>}
                          {recipe.servings && (
                            <span>
                              {recipe.servings} {lang === 'de' ? 'Port.' : 'serv.'}
                            </span>
                          )}
                          {recipe.rating && <span>★ {recipe.rating}</span>}
                        </div>
                      </button>
                      <button
                        type="button"
                        disabled={ckImportingId === recipe.id}
                        onClick={() => void handlePickChefkochResult(recipe)}
                        className="mt-3 inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-emerald-500/15 px-3 py-1.5 text-[11px] font-semibold text-emerald-300 hover:bg-emerald-500/25 disabled:opacity-50"
                      >
                        {ckImportingId === recipe.id ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <BookOpen className="h-3 w-3" />
                        )}
                        <span>{lang === 'de' ? 'Vorschau & Planen' : 'Preview & Plan'}</span>
                      </button>
                    </div>
                  ))}
                </div>
                {ckHasMore && (
                  <div className="flex justify-center pt-1">
                    <button
                      type="button"
                      data-chefkoch-load-more
                      disabled={ckLoadingMore}
                      onClick={() => void handleChefkochSearch(true)}
                      className="inline-flex items-center gap-2 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-4 py-2 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/20 disabled:opacity-50"
                    >
                      {ckLoadingMore ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Plus className="h-3.5 w-3.5" />
                      )}
                      <span>{lang === 'de' ? 'Mehr laden' : 'Load more'}</span>
                    </button>
                  </div>
                )}
              </div>
            )}
          </SurfaceCard>

          {/* Own Saved Recipe Book */}
          <SurfaceCard className="space-y-4 p-5">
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
                  className="rounded-lg border border-slate-800 bg-slate-950 px-3 py-1.5 text-xs text-white"
                />
                {canEditMeals && (
                  <button
                    type="button"
                    onClick={() => setShowNewRecipeForm((v) => !v)}
                    className="inline-flex items-center gap-1 rounded-lg bg-amber-400 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-amber-300"
                  >
                    <Plus className="h-3.5 w-3.5" /> {lang === 'de' ? 'Eigenes Rezept' : 'New Recipe'}
                  </button>
                )}
              </div>
            </div>

            {showNewRecipeForm && (
              <div
                data-testid="new-recipe-form"
                className="space-y-3 rounded-xl border border-amber-400/40 bg-slate-950 p-4"
              >
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  <input
                    ref={newRecipeInputRef}
                    type="text"
                    value={newRecipe.title}
                    onChange={(e) => setNewRecipe({ ...newRecipe, title: e.target.value })}
                    placeholder={lang === 'de' ? 'Rezeptname…' : 'Recipe title…'}
                    className="rounded-lg border border-slate-800 bg-slate-900 px-3 py-2 text-xs text-white"
                  />
                  <input
                    type="text"
                    value={newRecipe.prepTime ?? ''}
                    onChange={(e) => setNewRecipe({ ...newRecipe, prepTime: e.target.value })}
                    placeholder={lang === 'de' ? 'Zeit (z. B. 30 min)' : 'Prep time'}
                    className="rounded-lg border border-slate-800 bg-slate-900 px-3 py-2 text-xs text-white"
                  />
                  <input
                    type="text"
                    value={newRecipe.servings ?? ''}
                    onChange={(e) => setNewRecipe({ ...newRecipe, servings: e.target.value })}
                    placeholder={lang === 'de' ? 'Portionen (z. B. 4)' : 'Servings'}
                    className="rounded-lg border border-slate-800 bg-slate-900 px-3 py-2 text-xs text-white"
                  />
                </div>
                <div className="flex items-center gap-2">
                  <div className="relative flex-1">
                    <ImageIcon className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
                    <input
                      type="url"
                      value={newRecipe.imageUrl ?? ''}
                      onChange={(e) => setNewRecipe({ ...newRecipe, imageUrl: e.target.value.trim() || undefined })}
                      placeholder={lang === 'de' ? 'Bild-URL (optional, z. B. https://…)' : 'Image URL (optional)'}
                      className="w-full rounded-lg border border-slate-800 bg-slate-900 py-2 pr-3 pl-8 text-xs text-white"
                    />
                  </div>
                  {newRecipe.imageUrl && (
                    <img src={newRecipe.imageUrl} alt="" className="h-9 w-12 shrink-0 rounded-lg object-cover" />
                  )}
                </div>
                <textarea
                  rows={3}
                  value={newRecipeIngText}
                  onChange={(e) => setNewRecipeIngText(e.target.value)}
                  placeholder={lang === 'de' ? 'Zutaten (eine pro Zeile oder kommagetrennt)…' : 'Ingredients (one per line)…'}
                  className="w-full rounded-lg border border-slate-800 bg-slate-900 px-3 py-2 text-xs text-white"
                />
                <textarea
                  rows={4}
                  value={newRecipe.instructions}
                  onChange={(e) => setNewRecipe({ ...newRecipe, instructions: e.target.value })}
                  placeholder={lang === 'de' ? 'Kochanleitung / Zubereitung…' : 'Cooking instructions…'}
                  className="w-full rounded-lg border border-slate-800 bg-slate-900 px-3 py-2 text-xs text-white"
                />
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowNewRecipeForm(false)}
                    className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-300"
                  >
                    {t('action.cancel')}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleCreateOwnRecipe()}
                    className="rounded-lg bg-amber-400 px-4 py-1.5 text-xs font-semibold text-slate-950"
                  >
                    {t('action.save')}
                  </button>
                </div>
              </div>
            )}

            {filteredSavedRecipes.length === 0 ? (
              <p className="rounded-xl border border-dashed border-slate-800 p-8 text-center text-xs text-slate-500">
                {lang === 'de' ? 'Noch keine Rezepte im Rezeptbuch.' : 'No recipes in your recipe book yet.'}
              </p>
            ) : (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {filteredSavedRecipes.map((rec, i) => {
                  const recKey = rec.id ?? `${rec.title}-${i}`;
                  const baseServings = Math.max(1, parseInt(rec.servings ?? '2', 10) || 2);
                  const chosenPortions = recipePortions[recKey] ?? baseServings;
                  const factor = chosenPortions / baseServings;
                  const stockMatch = evaluateRecipeMatch(rec.ingredients ?? [], pantryItems, factor);

                  return (
                  <div
                    key={recKey}
                    className="flex flex-col justify-between border p-4 rounded-xl border-slate-800 bg-slate-950"
                  >
                    <div>
                      {rec.imageUrl && (
                        <img
                          src={rec.imageUrl}
                          alt={rec.title}
                          className="mb-3 h-32 w-full rounded-lg object-cover"
                          loading="lazy"
                        />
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
                        className="text-left text-sm font-bold text-white hover:text-amber-400"
                      >
                        <span>{rec.title}</span>
                        {(rec.sourceType === 'chefkoch' || rec.createdByName) && (
                          <span className="ml-1.5 text-[11px] font-normal text-slate-500">
                            · {rec.sourceType === 'chefkoch' ? 'Chefkoch' : rec.createdByName}
                          </span>
                        )}
                      </button>
                      <div className="mt-1 flex flex-wrap items-center gap-2 font-mono text-[10px] text-slate-400">
                        {rec.prepTime && <span>{rec.prepTime}</span>}
                        {rec.servings && <span>{rec.servings}P</span>}
                        <span>
                          {rec.ingredients.length} {t('meals.ingredients')}
                        </span>
                        {pantryItems.length > 0 && (
                          <span
                            className={`rounded-md px-1.5 py-0.5 font-sans text-[10px] font-semibold ${
                              stockMatch.status === 'complete'
                                ? 'bg-emerald-500/20 text-emerald-300'
                                : stockMatch.status === 'partial'
                                  ? 'bg-amber-500/20 text-amber-300'
                                  : 'bg-rose-500/20 text-rose-300'
                            }`}
                          >
                            {stockMatch.status === 'complete'
                              ? lang === 'de'
                                ? 'Komplett da'
                                : 'All in stock'
                              : stockMatch.status === 'partial'
                                ? lang === 'de'
                                  ? `Teilweise da (${stockMatch.matchedCount}/${stockMatch.totalCount})`
                                  : `Partial (${stockMatch.matchedCount}/${stockMatch.totalCount})`
                                : lang === 'de'
                                  ? 'Fehlt'
                                  : 'Missing'}
                          </span>
                        )}
                      </div>

                      {/* Pantry Integration Bar: Portions + Missing to Shopping + Cooked Deduction */}
                      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                        <select
                          value={chosenPortions}
                          onChange={(e) =>
                            setRecipePortions((prev) => ({ ...prev, [recKey]: Number(e.target.value) }))
                          }
                          aria-label={lang === 'de' ? 'Portionen' : 'Portions'}
                          className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-[10px] text-slate-200"
                        >
                          {[1, 2, 3, 4, 6, 8].map((p) => (
                            <option key={p} value={p}>
                              {p} {lang === 'de' ? 'Port.' : 'serv.'}
                            </option>
                          ))}
                        </select>
                        {stockMatch.missing.length > 0 && canEditShopping && (
                          <button
                            type="button"
                            disabled={busyRecipeKey === recKey}
                            onClick={async () => {
                              setBusyRecipeKey(recKey);
                              try {
                                const res = await addMissingRecipeIngredientsApi(rec.ingredients ?? [], factor);
                                if (res.ok && res.shoppingList) {
                                  await onSaveHub({ shoppingList: res.shoppingList });
                                  setPantryActionMsg(
                                    lang === 'de'
                                      ? `${res.addedCount ?? 0} fehlende Zutat(en) auf die Einkaufsliste gesetzt.`
                                      : `Added ${res.addedCount ?? 0} missing ingredient(s) to shopping list.`
                                  );
                                  setTimeout(() => setPantryActionMsg(null), 3000);
                                }
                              } finally {
                                setBusyRecipeKey(null);
                              }
                            }}
                            className="rounded-lg border border-amber-500/35 bg-amber-500/10 px-2 py-1 text-[10px] font-semibold text-amber-200 hover:bg-amber-500/20 disabled:opacity-50"
                          >
                            {lang === 'de'
                              ? `Fehlende (${stockMatch.missing.length}) → Einkauf`
                              : `Missing (${stockMatch.missing.length}) → Shop`}
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={busyRecipeKey === recKey}
                          onClick={() =>
                            openCookConfirmDialog({
                              key: recKey,
                              title: rec.title,
                              ingredients: rec.ingredients ?? [],
                              baseServings,
                              chosenPortions,
                            })
                          }
                          className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[10px] font-semibold transition disabled:opacity-50 ${
                            cookedRecipeKeys.has(recKey)
                              ? 'bg-emerald-500/20 text-emerald-200 ring-1 ring-emerald-500/40 hover:bg-emerald-500/30'
                              : 'border border-slate-700 bg-slate-900 text-slate-200 hover:border-amber-400/50 hover:text-white'
                          }`}
                        >
                          {cookedRecipeKeys.has(recKey) ? (
                            <span>✓ {lang === 'de' ? 'Erledigt' : 'Done'}</span>
                          ) : (
                            <>
                              <ChefHat className="h-3 w-3 text-slate-400" />
                              <span>{lang === 'de' ? 'Geplant' : 'Planned'}</span>
                            </>
                          )}
                        </button>
                      </div>
                    </div>

                    <div className="mt-3 flex items-center justify-between gap-1.5 border-t border-slate-800 pt-3">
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
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-cyan-300 hover:border-slate-600"
                      >
                        <BookOpen className="h-3 w-3" /> {lang === 'de' ? 'Anleitung' : 'Recipe'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setPendingAssignRecipe(rec)}
                        className="inline-flex items-center gap-1 rounded-lg border border-emerald-400/40 bg-emerald-400/10 px-2.5 py-1 text-[11px] font-semibold text-emerald-300 hover:bg-emerald-400/20"
                      >
                        <Calendar className="h-3 w-3" /> {lang === 'de' ? 'Einplanen' : 'Schedule'}
                      </button>
                      {canEditMeals && rec.id && (
                        <div className="flex items-center gap-1">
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
                                startEditing: true,
                              })
                            }
                            title={lang === 'de' ? 'Rezept bearbeiten' : 'Edit recipe'}
                            className="p-1 text-slate-400 hover:text-cyan-300"
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              const ok = window.confirm(
                                lang === 'de'
                                  ? `Rezept „${rec.title}“ wirklich löschen?`
                                  : `Delete recipe "${rec.title}"?`
                              );
                              if (ok) void deleteSavedRecipe(rec.id!);
                            }}
                            title={lang === 'de' ? 'Rezept löschen' : 'Delete recipe'}
                            className="p-1 text-slate-500 hover:text-rose-400"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                  );
                })}
              </div>
            )}
          </SurfaceCard>
        </div>
      )}

      {/* Recipe & Cooking Instructions Modal */}
      {activeRecipeModal && (
        <Dialog
          open={true}
          onClose={() => setActiveRecipeModal(null)}
          ariaLabel={activeRecipeModal.recipe.title || (lang === 'de' ? 'Rezept' : 'Recipe')}
          panelClassName="max-h-[88vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-slate-700 bg-slate-900 p-6"
        >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-slate-800 bg-slate-950 text-emerald-400">
                  <BookOpen className="h-5 w-5" />
                </div>
                <div>
                  <div className="text-[11px] font-semibold tracking-wider text-amber-400 uppercase">
                    {activeRecipeModal.dayLabel}
                    {activeRecipeModal.slot
                      ? ` · ${mealSlots.find((s) => s.slot === activeRecipeModal.slot)?.label ?? ''}`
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
                    onClick={async () => {
                      if (!editingRecipeInModal) {
                        // If recipe is not yet saved in local `data/recipes.json` (e.g. unsaved Chefkoch recipe),
                        // auto-import it into the recipe book immediately before opening the editor!
                        const curRec = activeRecipeModal.recipe;
                        const alreadySaved = Boolean(
                          curRec.id && savedRecipes.some((r) => r.id === curRec.id)
                        );
                        if (!alreadySaved) {
                          const assignedId = curRec.id || `rec-${Date.now()}`;
                          const toPersist: MealRecipe = {
                            ...curRec,
                            id: assignedId,
                            ingredients: mergeDuplicateIngredients(curRec.ingredients ?? []),
                          };
                          await saveRecipeToBook(toPersist);
                          setActiveRecipeModal({ ...activeRecipeModal, recipe: toPersist });
                          setRecipeDraft({
                            ...toPersist,
                            ingredients: [...toPersist.ingredients],
                          });
                        } else {
                          setRecipeDraft({
                            ...curRec,
                            ingredients: [...curRec.ingredients],
                          });
                        }
                        setEditingRecipeInModal(true);
                      } else {
                        setEditingRecipeInModal(false);
                      }
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-slate-200 hover:border-slate-500"
                  >
                    <Edit3 className="h-3.5 w-3.5" />
                    <span>{editingRecipeInModal ? t('action.cancel') : t('action.edit')}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setActiveRecipeModal(null)}
                  className="p-1.5 text-slate-400 hover:text-white"
                >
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
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                />
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="text"
                    value={recipeDraft.prepTime ?? ''}
                    onChange={(e) => setRecipeDraft({ ...recipeDraft, prepTime: e.target.value })}
                    placeholder={lang === 'de' ? 'Zubereitungszeit' : 'Prep time'}
                    className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-200"
                  />
                  <input
                    type="text"
                    value={recipeDraft.servings ?? ''}
                    onChange={(e) => setRecipeDraft({ ...recipeDraft, servings: e.target.value })}
                    placeholder={lang === 'de' ? 'Portionen' : 'Servings'}
                    className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-200"
                  />
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <input
                    type="url"
                    value={recipeDraft.imageUrl ?? ''}
                    onChange={(e) =>
                      setRecipeDraft({ ...recipeDraft, imageUrl: e.target.value.trim() || undefined })
                    }
                    placeholder={lang === 'de' ? 'Rezeptbild-URL (optional)' : 'Recipe image URL (optional)'}
                    className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-200"
                  />
                  <input
                    type="url"
                    value={recipeDraft.url ?? ''}
                    onChange={(e) =>
                      setRecipeDraft({ ...recipeDraft, url: e.target.value.trim() || undefined })
                    }
                    placeholder={lang === 'de' ? 'Rezept-Link / Chefkoch-URL (optional)' : 'Source URL (optional)'}
                    className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-200"
                  />
                </div>
                {/* Row-by-row Editable & Deletable Ingredient List */}
                <div className="space-y-2 rounded-xl border border-slate-800 bg-slate-950 p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold text-slate-400 uppercase">
                      {t('meals.ingredients')} ({recipeDraft.ingredients.length})
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setRecipeDraft({
                          ...recipeDraft,
                          ingredients: mergeDuplicateIngredients(recipeDraft.ingredients),
                        })
                      }
                      className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-0.5 text-[10px] font-medium text-slate-300 hover:border-cyan-500/40 hover:text-cyan-200"
                    >
                      {lang === 'de' ? 'Duplikate zusammenführen' : 'Merge duplicates'}
                    </button>
                  </div>
                  <div className="space-y-1.5">
                    {recipeDraft.ingredients.map((ing, idx) => (
                      <div key={idx} className="flex items-center gap-1.5">
                        <input
                          type="text"
                          value={ing}
                          onChange={(e) => {
                            const next = [...recipeDraft.ingredients];
                            next[idx] = e.target.value;
                            setRecipeDraft({ ...recipeDraft, ingredients: next });
                          }}
                          className="flex-1 rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            setRecipeDraft({
                              ...recipeDraft,
                              ingredients: recipeDraft.ingredients.filter((_, i) => i !== idx),
                            })
                          }
                          title={lang === 'de' ? 'Zutat entfernen' : 'Remove ingredient'}
                          className="rounded-lg p-1.5 text-slate-500 hover:bg-rose-500/15 hover:text-rose-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                  <div className="flex items-center gap-1.5 pt-1">
                    <input
                      type="text"
                      value={newDraftIngredient}
                      onChange={(e) => setNewDraftIngredient(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && newDraftIngredient.trim()) {
                          e.preventDefault();
                          setRecipeDraft({
                            ...recipeDraft,
                            ingredients: [...recipeDraft.ingredients, newDraftIngredient.trim()],
                          });
                          setNewDraftIngredient('');
                        }
                      }}
                      placeholder={lang === 'de' ? 'Neue Zutat (z. B. 500 g Kartoffeln)…' : 'Add ingredient…'}
                      className="flex-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        if (!newDraftIngredient.trim()) return;
                        setRecipeDraft({
                          ...recipeDraft,
                          ingredients: [...recipeDraft.ingredients, newDraftIngredient.trim()],
                        });
                        setNewDraftIngredient('');
                      }}
                      className="inline-flex items-center gap-1 rounded-lg border border-cyan-500/40 bg-cyan-500/15 px-2.5 py-1.5 text-xs font-semibold text-cyan-200 hover:bg-cyan-500/25"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>{lang === 'de' ? 'Zutat' : 'Add'}</span>
                    </button>
                  </div>
                </div>
                <textarea
                  rows={6}
                  value={recipeDraft.instructions}
                  onChange={(e) => setRecipeDraft({ ...recipeDraft, instructions: e.target.value })}
                  placeholder={lang === 'de' ? 'Kochanleitung / Zubereitung…' : 'Cooking instructions…'}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs leading-relaxed text-slate-100"
                />
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setEditingRecipeInModal(false)}
                    className="rounded-lg border border-slate-700 px-3.5 py-2 text-xs text-slate-300"
                  >
                    {t('action.cancel')}
                  </button>
                  <button
                    type="button"
                    onClick={() => void saveActiveRecipeModal(recipeDraft)}
                    className="rounded-lg bg-amber-400 px-4 py-2 text-xs font-semibold text-slate-950"
                  >
                    {t('action.save')}
                  </button>
                </div>
              </div>
            ) : (
              <div className="mt-4 space-y-5">
                {activeRecipeModal.recipe.imageUrl && (
                  <img
                    src={activeRecipeModal.recipe.imageUrl}
                    alt={activeRecipeModal.recipe.title}
                    className="h-48 w-full rounded-xl object-cover"
                  />
                )}

                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-300">
                  {activeRecipeModal.recipe.prepTime && (
                    <span className="inline-flex items-center gap-1 rounded-md border border-slate-800 bg-slate-950 px-2.5 py-1">
                      <Clock className="h-3.5 w-3.5 text-cyan-400" /> {activeRecipeModal.recipe.prepTime}
                    </span>
                  )}
                  {activeRecipeModal.recipe.servings && (
                    <span className="inline-flex items-center gap-1 rounded-md border border-slate-800 bg-slate-950 px-2.5 py-1">
                      <Users className="h-3.5 w-3.5 text-amber-400" /> {activeRecipeModal.recipe.servings}{' '}
                      {lang === 'de' ? 'Portionen' : 'servings'}
                    </span>
                  )}
                  {activeRecipeModal.recipe.url &&
                    (onOpenInApp ? (
                      <button
                        type="button"
                        onClick={() => {
                          const url = activeRecipeModal.recipe.url!;
                          const title = activeRecipeModal.recipe.title;
                          setActiveRecipeModal(null);
                          onOpenInApp(url, title);
                        }}
                        className="inline-flex min-h-[44px] items-center gap-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1 text-xs font-medium text-slate-200 hover:border-cyan-400/50 hover:text-cyan-300"
                      >
                        <ExternalLink className="h-3.5 w-3.5 text-cyan-400" />
                        <span>{lang === 'de' ? 'Originalrezept' : 'Source Recipe'}</span>
                      </button>
                    ) : (
                      <a
                        href={activeRecipeModal.recipe.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex min-h-[44px] items-center gap-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1 text-xs font-medium text-slate-200 hover:border-cyan-400/50 hover:text-cyan-300"
                      >
                        <ExternalLink className="h-3.5 w-3.5 text-cyan-400" />
                        <span>{lang === 'de' ? 'Originalrezept' : 'Source Recipe'}</span>
                      </a>
                    ))}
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
                      className="min-h-[44px] rounded-lg border border-cyan-400/40 bg-cyan-400/10 px-3 py-1 text-xs font-medium text-cyan-300"
                    >
                      + {lang === 'de' ? 'Im Rezeptbuch sichern' : 'Save to Recipe Book'}
                    </button>
                  )}
                  {activeRecipeModal.mode === 'calendar' &&
                    activeRecipeModal.dateKey &&
                    activeRecipeModal.slot &&
                    canEditMeals && (
                      <button
                        type="button"
                        data-testid="meal-modal-move-toggle"
                        onClick={() => setShowMovePanel((v) => !v)}
                        className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1 text-xs font-medium text-slate-200 hover:border-amber-400/50 hover:text-amber-300"
                      >
                        <ArrowRightLeft className="h-3.5 w-3.5 text-amber-400" />
                        <span>{lang === 'de' ? 'Verschieben / Tauschen' : 'Move / Swap'}</span>
                      </button>
                    )}
                </div>

                {showMovePanel &&
                  activeRecipeModal.mode === 'calendar' &&
                  activeRecipeModal.dateKey &&
                  activeRecipeModal.slot &&
                  canEditMeals && (
                    <div
                      data-testid="meal-modal-move-panel"
                      className="flex flex-wrap items-center gap-2 rounded-xl border border-amber-400/35 bg-slate-950 p-3"
                    >
                      <input
                        type="date"
                        value={moveTargetDate}
                        onChange={(e) => setMoveTargetDate(e.target.value)}
                        aria-label={lang === 'de' ? 'Zieldatum' : 'Target date'}
                        className="min-h-[44px] rounded-lg border border-slate-700 bg-slate-900 px-2.5 text-xs text-slate-100"
                      />
                      <select
                        value={moveTargetSlot}
                        onChange={(e) => setMoveTargetSlot(e.target.value as MealSlotKey)}
                        aria-label={lang === 'de' ? 'Ziel-Mahlzeit' : 'Target slot'}
                        className="min-h-[44px] rounded-lg border border-slate-700 bg-slate-900 px-2.5 text-xs text-slate-100"
                      >
                        {mealSlots.map((s) => (
                          <option key={s.slot} value={s.slot}>
                            {s.label}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        data-testid="meal-modal-move-confirm"
                        disabled={
                          moveTargetDate === activeRecipeModal.dateKey &&
                          moveTargetSlot === activeRecipeModal.slot
                        }
                        onClick={async () => {
                          await moveOrSwapCalendarSlot(
                            activeRecipeModal.dateKey!,
                            activeRecipeModal.slot!,
                            moveTargetDate,
                            moveTargetSlot
                          );
                          setShowMovePanel(false);
                          setActiveRecipeModal(null);
                        }}
                        className="min-h-[44px] rounded-lg bg-amber-400 px-3.5 text-xs font-bold text-slate-950 hover:bg-amber-300 disabled:opacity-40"
                      >
                        {mealCalendar[moveTargetDate]?.[moveTargetSlot]?.trim()
                          ? lang === 'de'
                            ? 'Tauschen'
                            : 'Swap'
                          : lang === 'de'
                            ? 'Verschieben'
                            : 'Move'}
                      </button>
                    </div>
                  )}

                {/* Ingredients + Live Pantry Availability + Selective Shopping & Cooked Deduction */}
                {(() => {
                  const baseServ = Math.max(
                    1,
                    parseInt(activeRecipeModal.recipe.servings ?? '2', 10) || 2
                  );
                  const modalFactor = modalPortions / baseServ;
                  const modalMatch = evaluateRecipeMatch(
                    activeRecipeModal.recipe.ingredients,
                    pantryItems,
                    modalFactor
                  );
                  const selectedPayload = modalMatch.perIngredient
                    .filter((x) => x.status !== 'available' && recipeSelectedIngs.has(x.raw))
                    // Ganze Rezeptzeile: der Server bildet daraus Artikel und Einkaufsmenge
                    .map((x) => ({ name: x.raw }));
                  const isSlotCooked = Boolean(
                    activeRecipeModal.mode === 'calendar' &&
                      activeRecipeModal.dateKey &&
                      activeRecipeModal.slot &&
                      mealCalendar[activeRecipeModal.dateKey]?.cookedSlots?.[activeRecipeModal.slot]
                  );

                  return (
                    <div className="space-y-2.5 rounded-xl border border-slate-800 bg-slate-950 p-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <h4 className="text-xs font-bold tracking-wider text-emerald-400 uppercase">
                            {t('meals.ingredients')} ({activeRecipeModal.recipe.ingredients.length})
                          </h4>
                          <select
                            value={modalPortions}
                            onChange={(e) => setModalPortions(Number(e.target.value))}
                            aria-label={lang === 'de' ? 'Portionen' : 'Portions'}
                            className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-0.5 text-[11px] text-slate-200"
                          >
                            {[1, 2, 3, 4, 6, 8].map((p) => (
                              <option key={p} value={p}>
                                {p} {lang === 'de' ? 'Port.' : 'serv.'}
                              </option>
                            ))}
                          </select>
                        </div>

                        {activeRecipeModal.recipe.ingredients.length > 0 && (
                          <div className="flex flex-wrap gap-1.5">
                            {canEditShopping && (
                              <button
                                type="button"
                                onClick={async () => {
                                  const res = await addMissingRecipeIngredientsApi(
                                    activeRecipeModal.recipe.ingredients,
                                    modalFactor,
                                    selectedPayload
                                  );
                                  if (res.ok && res.shoppingList) {
                                    await onSaveHub({ shoppingList: res.shoppingList });
                                    setRecipeActionMsg({
                                      ok: true,
                                      text:
                                        lang === 'de'
                                          ? `${res.addedCount ?? 0} ausgewählte Zutat(en) in die Einkaufsliste übernommen.`
                                          : `Added ${res.addedCount ?? 0} selected ingredient(s) to Shopping List.`,
                                    });
                                  }
                                }}
                                disabled={selectedPayload.length === 0}
                                className="inline-flex items-center gap-1 rounded-lg border border-cyan-400/40 bg-cyan-400/10 px-2.5 py-1 text-[11px] font-semibold text-cyan-300 disabled:opacity-40"
                              >
                                <ShoppingCart className="h-3 w-3" />{' '}
                                {lang === 'de'
                                  ? `Ausgewählte (${selectedPayload.length}) → Einkauf`
                                  : `Selected (${selectedPayload.length}) → Shop`}
                              </button>
                            )}

                            <button
                              type="button"
                              disabled={busyRecipeKey === 'modal-cook'}
                              onClick={() =>
                                openCookConfirmDialog({
                                  key: activeRecipeModal.recipe.id || 'modal-cook',
                                  title: activeRecipeModal.recipe.title,
                                  ingredients: activeRecipeModal.recipe.ingredients,
                                  baseServings: baseServ,
                                  chosenPortions: modalPortions,
                                  dateKey: activeRecipeModal.dateKey,
                                  slot: activeRecipeModal.slot,
                                  inModal: true,
                                })
                              }
                              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1 text-[11px] font-bold transition disabled:opacity-50 ${
                                isSlotCooked || cookedRecipeKeys.has(activeRecipeModal.recipe.id || 'modal-cook')
                                  ? 'bg-emerald-500 text-slate-950 hover:bg-emerald-400'
                                  : 'border border-slate-700 bg-slate-900 text-slate-100 hover:border-amber-400/60'
                              }`}
                            >
                              {isSlotCooked || cookedRecipeKeys.has(activeRecipeModal.recipe.id || 'modal-cook') ? (
                                <span>✓ {lang === 'de' ? 'Erledigt' : 'Done'}</span>
                              ) : (
                                <>
                                  <ChefHat className="h-3.5 w-3.5 text-slate-400" />
                                  <span>{lang === 'de' ? 'Geplant' : 'Planned'}</span>
                                </>
                              )}
                            </button>
                          </div>
                        )}
                      </div>

                      {recipeActionMsg && (
                        <div
                          className={`rounded-lg px-2.5 py-1.5 text-[11px] ${
                            recipeActionMsg.ok
                              ? 'bg-emerald-500/15 text-emerald-300'
                              : 'bg-rose-500/15 text-rose-300'
                          }`}
                        >
                          {recipeActionMsg.text}
                        </div>
                      )}

                      {modalMatch.perIngredient.some((r) => r.status !== 'available') && (
                        <p className="text-[11px] text-slate-500">
                          {lang === 'de'
                            ? 'Checkboxen wählen fehlende Zutaten für die Einkaufsliste aus (Rezept-Änderungen über „Bearbeiten“).'
                            : 'Checkboxes select missing ingredients for the shopping list (edit recipe via "Edit").'}
                        </p>
                      )}

                      {modalMatch.perIngredient.length === 0 ? (
                        <p className="text-xs text-slate-500">—</p>
                      ) : (
                        <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                          {modalMatch.perIngredient.map((row) => {
                            const isAvailable = row.status === 'available';
                            return (
                              <div
                                key={row.raw}
                                className="flex items-center justify-between gap-2 rounded-lg bg-slate-900 px-2.5 py-1.5 text-xs text-slate-200"
                              >
                                <label
                                  title={
                                    isAvailable
                                      ? lang === 'de'
                                        ? 'Im Warenbestand vorhanden'
                                        : 'Available in pantry'
                                      : lang === 'de'
                                        ? 'Für Einkaufsliste auswählen'
                                        : 'Select for shopping list'
                                  }
                                  className={`flex min-w-0 flex-1 items-center gap-2 ${
                                    isAvailable ? 'cursor-default' : 'cursor-pointer'
                                  }`}
                                >
                                  {isAvailable ? (
                                    <Check className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                                  ) : (
                                    <input
                                      type="checkbox"
                                      checked={recipeSelectedIngs.has(row.raw)}
                                      onChange={() =>
                                        setRecipeSelectedIngs((prev) => {
                                          const next = new Set(prev);
                                          if (next.has(row.raw)) next.delete(row.raw);
                                          else next.add(row.raw);
                                          return next;
                                        })
                                      }
                                      className="h-3.5 w-3.5 shrink-0 accent-emerald-500"
                                    />
                                  )}
                                  <span className="truncate">{row.raw}</span>
                                </label>
                                <div className="flex shrink-0 items-center gap-1">
                                  <span
                                    className={`rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${
                                      row.status === 'available'
                                        ? 'bg-emerald-500/20 text-emerald-300'
                                        : row.status === 'partial'
                                          ? 'bg-amber-500/20 text-amber-300'
                                          : 'bg-rose-500/20 text-rose-300'
                                    }`}
                                  >
                                    {row.status === 'available'
                                      ? row.stockLabel
                                        ? `${lang === 'de' ? 'Vorhanden' : 'In Stock'} · ${row.stockLabel}`
                                        : lang === 'de'
                                          ? 'Vorhanden'
                                          : 'In Stock'
                                      : row.status === 'partial'
                                        ? `${lang === 'de' ? 'Rest' : 'Left'} ${row.stockLabel}`
                                        : lang === 'de'
                                          ? 'Fehlt'
                                          : 'Missing'}
                                  </span>
                                  {row.status === 'missing' && (
                                    <button
                                      type="button"
                                      title={
                                        lang === 'de'
                                          ? 'Direkt in den Warenbestand übernehmen'
                                          : 'Add directly to pantry stock'
                                      }
                                      onClick={async () => {
                                        const [wanted] = shoppingItemsFromLines([row.raw], modalFactor);
                                        if (!wanted) return;
                                        const booked = await bookInventoryPurchaseApi([
                                          // Ein vorhandener Vorratsartikel (Bestand 0) behält seinen Namen
                                          { name: row.stockLabel ? row.name : wanted.name, quantity: wanted.quantity },
                                        ]);
                                        if (booked.ok && booked.items) {
                                          onPantryChanged?.(booked.items);
                                          setRecipeSelectedIngs((prev) => {
                                            const next = new Set(prev);
                                            next.delete(row.raw);
                                            return next;
                                          });
                                          setRecipeActionMsg({
                                            ok: true,
                                            text:
                                              lang === 'de'
                                                ? `„${row.name}“ in den Warenbestand übernommen.`
                                                : `Added "${row.name}" to pantry stock.`,
                                          });
                                        }
                                      }}
                                      className="rounded-md border border-emerald-500/35 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-300 hover:bg-emerald-500/20"
                                    >
                                      + {lang === 'de' ? 'Im Bestand' : 'In Stock'}
                                    </button>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })()}

                {/* Cooking Instructions */}
                <div className="space-y-2 rounded-xl border border-slate-800 bg-slate-950 p-4">
                  <h4 className="text-xs font-bold tracking-wider text-amber-400 uppercase">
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
        </Dialog>
      )}

      {/* Recipe & Ingredients Preview Modal (via central Dialog primitive) */}
      {previewRecipe && (
        <Dialog
          open={true}
          onClose={() => setPreviewRecipe(null)}
          ariaLabelledBy="recipe-preview-dialog-title"
          panelClassName="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-2xl border border-slate-700 bg-slate-900 p-6 shadow-2xl"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold tracking-wider text-emerald-400 uppercase">
                <ChefHat className="h-3.5 w-3.5" />
                <span>{lang === 'de' ? 'Rezept-Vorschau' : 'Recipe Preview'}</span>
                {previewRecipe.recipe.prepTime && (
                  <span className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-950 px-1.5 py-0.5 font-mono text-[10px] text-slate-300 normal-case">
                    <Clock className="h-3 w-3 text-amber-400" />
                    {previewRecipe.recipe.prepTime}
                  </span>
                )}
                {previewRecipe.recipe.servings && (
                  <span className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-950 px-1.5 py-0.5 font-mono text-[10px] text-slate-300 normal-case">
                    <Users className="h-3 w-3 text-cyan-400" />
                    {previewRecipe.recipe.servings} {lang === 'de' ? 'Portionen' : 'Servings'}
                  </span>
                )}
                {typeof previewRecipe.rating === 'number' && (
                  <span className="inline-flex items-center gap-1 rounded-md border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 font-mono text-[10px] text-amber-300 normal-case">
                    ★ {previewRecipe.rating}
                  </span>
                )}
              </div>
              <h3
                id="recipe-preview-dialog-title"
                className="mt-1.5 text-lg font-bold text-white"
              >
                {previewRecipe.recipe.title}
              </h3>
              {previewRecipe.subtitle && (
                <p className="mt-0.5 text-xs text-slate-400">{previewRecipe.subtitle}</p>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              {previewRecipe.recipe.url &&
                (onOpenInApp ? (
                  <button
                    type="button"
                    onClick={() => {
                      const url = previewRecipe.recipe.url!;
                      const title = previewRecipe.recipe.title;
                      setPreviewRecipe(null);
                      onOpenInApp(url, title);
                    }}
                    aria-label={lang === 'de' ? 'Auf Chefkoch öffnen' : 'Open on Chefkoch'}
                    title={lang === 'de' ? 'Auf Chefkoch öffnen' : 'Open on Chefkoch'}
                    className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-slate-700 bg-slate-950 text-slate-400 hover:border-slate-500 hover:text-white"
                  >
                    <ExternalLink className="h-4 w-4" />
                  </button>
                ) : (
                  <a
                    href={previewRecipe.recipe.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={lang === 'de' ? 'Auf Chefkoch öffnen' : 'Open on Chefkoch'}
                    title={lang === 'de' ? 'Auf Chefkoch öffnen' : 'Open on Chefkoch'}
                    className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-slate-700 bg-slate-950 text-slate-400 hover:border-slate-500 hover:text-white"
                  >
                    <ExternalLink className="h-4 w-4" />
                  </a>
                ))}
              <button
                type="button"
                aria-label={lang === 'de' ? 'Vorschau schließen' : 'Close preview'}
                onClick={() => setPreviewRecipe(null)}
                className="rounded-lg p-1.5 text-slate-400 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {previewRecipe.recipe.imageUrl && (
            <img
              src={previewRecipe.recipe.imageUrl}
              alt={previewRecipe.recipe.title}
              className="mt-4 max-h-56 w-full rounded-xl border border-slate-800 object-cover"
            />
          )}

          {previewError && (
            <div
              role="alert"
              className="mt-4 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300"
            >
              {previewError}
            </div>
          )}

          {previewLoading ? (
            <div className="mt-5 flex items-center justify-center gap-2 rounded-xl border border-slate-800 bg-slate-950 py-8 text-xs text-slate-300">
              <Loader2 className="h-4 w-4 animate-spin text-emerald-400" />
              <span>
                {lang === 'de'
                  ? 'Lade Zutaten & Zubereitungsschritte…'
                  : 'Loading ingredients & preparation steps…'}
              </span>
            </div>
          ) : (
            <div className="mt-5 grid grid-cols-1 gap-4 md:grid-cols-12">
              <div className="rounded-xl border border-slate-800 bg-slate-950 p-4 md:col-span-5">
                <div className="mb-2 flex items-center justify-between text-xs font-semibold tracking-wider text-emerald-400 uppercase">
                  <span>{lang === 'de' ? 'Zutaten' : 'Ingredients'}</span>
                  <span className="font-mono text-[10px] text-slate-400">
                    {previewRecipe.recipe.ingredients.length}
                  </span>
                </div>
                {previewRecipe.recipe.ingredients.length > 0 ? (
                  <ul className="space-y-1.5 text-xs text-slate-200">
                    {previewRecipe.recipe.ingredients.map((ing, idx) => (
                      <li key={`${ing}-${idx}`} className="flex items-start gap-2">
                        <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-emerald-400" />
                        <span>{ing}</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-xs text-slate-500">
                    {lang === 'de' ? 'Keine Zutaten hinterlegt.' : 'No ingredients available.'}
                  </p>
                )}
              </div>

              <div className="rounded-xl border border-slate-800 bg-slate-950 p-4 md:col-span-7">
                <div className="mb-2 text-xs font-semibold tracking-wider text-amber-400 uppercase">
                  {lang === 'de' ? 'Zubereitung' : 'Instructions'}
                </div>
                {previewRecipe.recipe.instructions?.trim() ? (
                  <p className="whitespace-pre-line text-xs leading-relaxed text-slate-200">
                    {previewRecipe.recipe.instructions}
                  </p>
                ) : (
                  <p className="text-xs text-slate-500">
                    {lang === 'de'
                      ? 'Keine Zubereitungsschritte verfügbar.'
                      : 'No preparation instructions available.'}
                  </p>
                )}
              </div>
            </div>
          )}

          {/* Scheduling controls + Actions */}
          {canEditMeals && (
            <div className="mt-5 space-y-3 border-t border-slate-800 pt-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="preview-target-date"
                    className="mb-1 block text-[11px] font-medium text-slate-400"
                  >
                    {lang === 'de' ? 'Tag für Essensplan' : 'Day for meal plan'}
                  </label>
                  <input
                    id="preview-target-date"
                    type="date"
                    value={ckTargetDate}
                    onChange={(e) => setCkTargetDate(e.target.value)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
                  />
                </div>
                <div>
                  <label
                    htmlFor="preview-target-slot"
                    className="mb-1 block text-[11px] font-medium text-slate-400"
                  >
                    {lang === 'de' ? 'Mahlzeit' : 'Meal slot'}
                  </label>
                  <select
                    id="preview-target-slot"
                    value={ckTargetSlot}
                    onChange={(e) => setCkTargetSlot(e.target.value as MealSlotKey)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
                  >
                    {mealSlots.map((s) => (
                      <option key={s.slot} value={s.slot}>
                        {s.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {previewRecipe.recipe.ingredients.length > 0 && (
                <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-slate-800 bg-slate-950 px-3 py-2 text-xs text-slate-300">
                  <input
                    type="checkbox"
                    checked={ckAddIngredientsAlso}
                    onChange={(e) => setCkAddIngredientsAlso(e.target.checked)}
                    className="accent-emerald-500"
                  />
                  <span>
                    {lang === 'de'
                      ? `${previewRecipe.recipe.ingredients.length} Zutaten direkt auf Einkaufsliste setzen`
                      : `Also add ${previewRecipe.recipe.ingredients.length} ingredients to Shopping List`}
                  </span>
                </label>
              )}

              <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setPreviewRecipe(null)}
                  className="rounded-lg border border-slate-700 px-3.5 py-2 text-xs text-slate-300 hover:border-slate-500"
                >
                  {t('action.cancel')}
                </button>
                <button
                  type="button"
                  disabled={previewSaving || previewLoading || previewRecipe.isSaved}
                  onClick={() => void handleSavePreviewAsOwnRecipe()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-500/40 bg-cyan-500/15 px-3.5 py-2 text-xs font-semibold text-cyan-200 hover:bg-cyan-500/25 disabled:opacity-50"
                >
                  {previewSaving ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : previewRecipe.isSaved ? (
                    <Check className="h-3.5 w-3.5" />
                  ) : (
                    <BookOpen className="h-3.5 w-3.5" />
                  )}
                  <span>
                    {previewRecipe.isSaved
                      ? lang === 'de'
                        ? 'Im Rezeptbuch gespeichert'
                        : 'Saved in Recipe Book'
                      : lang === 'de'
                        ? 'Als eigenes Rezept speichern'
                        : 'Save as own recipe'}
                  </span>
                </button>
                <button
                  type="button"
                  disabled={previewLoading}
                  onClick={() => void handleSchedulePreviewRecipe()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
                >
                  <CalendarDays className="h-3.5 w-3.5" />
                  <span>{lang === 'de' ? 'In Essensplan übernehmen' : 'Add to meal plan'}</span>
                </button>
              </div>
            </div>
          )}
        </Dialog>
      )}

      {/* Schedule Recipe to Calendar Date + Meal Time Dialog */}
      {pendingAssignRecipe && (
        <Dialog
          open={true}
          onClose={() => setPendingAssignRecipe(null)}
          ariaLabel={lang === 'de' ? 'In Wochenplan eintragen' : 'Add to Meal Planner'}
          backdropClassName="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
          panelClassName="w-full max-w-md max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-2xl border border-slate-700 bg-slate-900 p-6"
        >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-slate-800 bg-slate-950 text-emerald-400">
                  <ChefHat className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-white">
                    {lang === 'de' ? 'In Wochenplan eintragen' : 'Add to Meal Planner'}
                  </h3>
                  <p className="line-clamp-1 text-xs text-emerald-400">{pendingAssignRecipe.title}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPendingAssignRecipe(null)}
                className="p-1 text-slate-400 hover:text-white"
              >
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
                  className="mb-2 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
                />
                <div className="grid grid-cols-4 gap-1.5">
                  {weekDays.map((d) => {
                    const key = toLocalDateKey(d);
                    return (
                      <button
                        key={key}
                        type="button"
                        onClick={() => setCkTargetDate(key)}
                        className={`rounded-lg border px-2 py-1.5 text-[11px] font-medium ${
                          ckTargetDate === key
                            ? 'border-amber-400 bg-amber-400/15 text-amber-300'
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
                  {mealSlots.map((slot) => (
                    <button
                      key={slot.slot}
                      type="button"
                      onClick={() => setCkTargetSlot(slot.slot)}
                      className={`rounded-lg border py-2 text-xs font-semibold ${
                        ckTargetSlot === slot.slot
                          ? 'border-emerald-400/60 bg-emerald-400/15 text-emerald-300'
                          : 'border-slate-800 bg-slate-950 text-slate-300'
                      }`}
                    >
                      {slot.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-slate-800 bg-slate-950 px-3 py-2 text-xs text-slate-300">
                  <input
                    type="checkbox"
                    checked={ckSaveToBook}
                    onChange={(e) => setCkSaveToBook(e.target.checked)}
                    className="accent-amber-400"
                  />
                  <span>{lang === 'de' ? 'Auch im Rezeptbuch speichern' : 'Also save to Recipe Book'}</span>
                </label>
                {pendingAssignRecipe.ingredients.length > 0 && (
                  <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-slate-800 bg-slate-950 px-3 py-2 text-xs text-slate-300">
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
                className="rounded-lg border border-slate-700 px-3.5 py-2 text-xs text-slate-300"
              >
                {t('action.cancel')}
              </button>
              <button
                type="button"
                onClick={async () => {
                  const chosen = pendingAssignRecipe;
                  setPendingAssignRecipe(null);
                  await applyRecipeToCalendarDate(
                    chosen,
                    ckTargetDate,
                    ckTargetSlot,
                    ckAddIngredientsAlso,
                    ckSaveToBook
                  );
                }}
                className="rounded-lg bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
              >
                {lang === 'de' ? 'Einplanen' : 'Schedule'}
              </button>
            </div>
        </Dialog>
      )}

      {/* Confirmation Pop-up: "Mahlzeit als erledigt verbuchen" (Backdrop Click-to-Close strictly disabled) */}
      {pendingCookDialog && (
        <Dialog
          open={true}
          onClose={() => setPendingCookDialog(null)}
          ariaLabel={lang === 'de' ? 'Mahlzeit als erledigt verbuchen' : 'Mark Meal as Done'}
          backdropClassName="fixed inset-0 z-[60] flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
          panelClassName="w-full max-w-md max-h-[calc(100dvh-2rem)] overflow-y-auto space-y-4 rounded-2xl border border-slate-800 bg-slate-950 p-5 shadow-2xl"
        >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-white">
                  {lang === 'de' ? 'Mahlzeit als erledigt verbuchen' : 'Mark Meal as Done'}
                </h3>
                <p className="mt-0.5 text-xs text-slate-400">{pendingCookDialog.title}</p>
              </div>
              <button
                type="button"
                onClick={() => setPendingCookDialog(null)}
                className="rounded-lg p-1 text-slate-400 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-900/70 px-3 py-2">
              <span className="text-xs font-medium text-slate-300">
                {lang === 'de' ? 'Portionen:' : 'Servings:'}
              </span>
              <select
                value={pendingCookDialog.chosenPortions}
                onChange={(e) =>
                  setPendingCookDialog({
                    ...pendingCookDialog,
                    chosenPortions: Number(e.target.value),
                  })
                }
                className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1 text-xs font-semibold text-white"
              >
                {[1, 2, 3, 4, 6, 8].map((p) => (
                  <option key={p} value={p}>
                    {p} {lang === 'de' ? 'Portionen' : 'servings'}
                  </option>
                ))}
              </select>
            </div>

            {pendingCookDialog.ingredients.length > 0 && (
              <div className="space-y-2">
                <p className="text-[11px] text-slate-400">
                  {lang === 'de'
                    ? 'Vom Warenbestand abziehen (weggelassene Zutaten einfach abwählen):'
                    : 'Deduct from pantry stock (uncheck any skipped ingredients):'}
                </p>
                <div className="space-y-1.5">
                  {evaluateRecipeMatch(
                    pendingCookDialog.ingredients,
                    pantryItems,
                    pendingCookDialog.chosenPortions / Math.max(1, pendingCookDialog.baseServings)
                  ).perIngredient.map((row) => {
                    const isStaple = row.stockLabel === 'Basis';
                    const checked = pendingCookDialog.selectedIngredients.has(row.raw);
                    return (
                      <label
                        key={row.raw}
                        className="flex cursor-pointer items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-900/60 px-3 py-2 text-xs text-slate-200"
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          <input
                            type="checkbox"
                            disabled={isStaple}
                            checked={!isStaple && checked}
                            onChange={() => {
                              const next = new Set(pendingCookDialog.selectedIngredients);
                              if (next.has(row.raw)) next.delete(row.raw);
                              else next.add(row.raw);
                              setPendingCookDialog({
                                ...pendingCookDialog,
                                selectedIngredients: next,
                              });
                            }}
                            className="h-3.5 w-3.5 shrink-0 accent-emerald-500 disabled:opacity-40"
                          />
                          <span className="truncate">{row.raw}</span>
                        </span>
                        <span className="shrink-0 text-[10px] text-slate-400">
                          {isStaple
                            ? lang === 'de'
                              ? 'Vorhanden · Basis'
                              : 'In Stock · Staple'
                            : row.stockLabel
                              ? `${lang === 'de' ? 'Bestand' : 'Stock'}: ${row.stockLabel}`
                              : lang === 'de'
                                ? 'Nicht im Bestand'
                                : 'Not in stock'}
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setPendingCookDialog(null)}
                className="min-h-[44px] rounded-lg border border-slate-700 bg-slate-900 px-4 py-2 text-xs font-medium text-slate-300 hover:text-white"
              >
                {t('action.cancel')}
              </button>
              <button
                type="button"
                disabled={busyRecipeKey === pendingCookDialog.key}
                onClick={async () => {
                  const dlg = pendingCookDialog;
                  setPendingCookDialog(null);
                  await handleCookDish({
                    key: dlg.key,
                    ingredients: Array.from(dlg.selectedIngredients),
                    baseServings: dlg.baseServings,
                    chosenPortions: dlg.chosenPortions,
                    dateKey: dlg.dateKey,
                    slot: dlg.slot,
                    inModal: dlg.inModal,
                  });
                }}
                className="min-h-[44px] rounded-lg bg-emerald-500 px-4 py-2 text-xs font-bold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
              >
                ✓ {lang === 'de' ? 'Erledigt & Bestand abziehen' : 'Mark Done & Deduct'}
              </button>
            </div>
        </Dialog>
      )}
    </div>
  );
}
