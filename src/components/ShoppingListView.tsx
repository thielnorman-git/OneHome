import { useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  Calendar,
  Check,
  CheckCircle2,
  ClipboardCopy,
  Download,
  Edit3,
  ExternalLink,
  KeyRound,
  Link2,
  Loader2,
  LogOut,
  Plus,
  Search,
  Send,
  ShoppingBag,
  ShoppingCart,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type {
  BringAuthProvider,
  BringSettings,
  FamilyProfile,
  HubData,
  ShoppingCategory,
  ShoppingItem,
} from '@shared/types';
import {
  bookInventoryPurchaseApi,
  connectBringApi,
  createShoppingSuggestionApi,
  deleteProductCatalogEntryApi,
  disconnectBringApi,
  fetchProductCatalogApi,
  reconcileBringApi,
  syncBringItemsApi,
} from '../api';
import { useBringViewList } from '../useBringViewList';
import { ShoppingSuggestions } from './ShoppingSuggestions';
import { atLocalNoon, getWeekDays, startOfIsoWeek, toLocalDateKey } from './calendar/calendarUtils';
import { useI18n } from '../i18n';
import { canEditDomain, canSuggestShopping, canViewOtherBringLists } from '@shared/profilePermissions';
import {
  FOOD_CATALOG,
  SHOPPING_CATEGORIES,
  findCatalogMatch,
  inferCategoryFromName,
  type FoodCatalogItem,
} from '../data/foodCatalog';

interface ShoppingListViewProps {
  hub: HubData;
  bring?: BringSettings;
  /**
   * Server-computed Bring! connection status. Must NOT be derived from `bring.*` secrets:
   * those are redacted for non-admin sessions, which previously hid the sync buttons.
   */
  bringConnected: boolean;
  /** Verified admin session (Bring! account connect/disconnect is admin-only server-side). */
  isAdmin: boolean;
  /** `canEditDomain(..., 'inventory')` — controls product-catalog maintenance (delete learned items). */
  canEditInventory: boolean;
  activeProfile?: FamilyProfile | null;
  onSaveHub: (next: Partial<HubData>) => Promise<void>;
  /** Applies server-side Bring! sync results to local state (server already persisted them). */
  onShoppingSynced: (patch: Pick<HubData, 'shoppingList'> & Partial<Pick<HubData, 'inventory'>>) => void;
  onBringSettingsChanged?: (nextBring: BringSettings, connected: boolean) => void;
  onPantryChanged?: (next: import('@shared/types').PantryItem[]) => void;
  onOpenEditRecipe?: (recipe: import('@shared/types').MealRecipe) => void;
}

const PROVIDER_LABELS: Record<BringAuthProvider, string> = {
  apple: 'Apple ID',
  google: 'Google',
  facebook: 'Facebook',
  email: 'E-Mail',
  token: 'Web-Session',
};

const WEB_SESSION_SNIPPET =
  `copy(JSON.stringify(Object.entries(localStorage).reduce((a,[k,v])=>{try{const p=JSON.parse(v);if(p?.access_token||p?.accessToken)return p}catch{}if(/token|auth|user/i.test(k))a[k]=v;return a},{})))`;

/** Parse either a raw JWT string or a pasted JSON blob from web.getbring.com localStorage. */
function parseBringSessionPaste(raw: string): {
  accessToken?: string;
  refreshToken?: string;
  userUuid?: string;
  email?: string;
} {
  const trimmed = raw.trim();
  if (!trimmed) return {};
  try {
    const parsed = JSON.parse(trimmed) as Record<string, unknown>;
    const pickStr = (...keys: string[]): string | undefined => {
      for (const k of keys) {
        const v = parsed[k];
        if (typeof v === 'string' && v.trim()) return v.trim();
      }
      return undefined;
    };
    const directAccess = pickStr('access_token', 'accessToken', 'token', 'bearer');
    const directRefresh = pickStr('refresh_token', 'refreshToken');
    const directUuid = pickStr('uuid', 'userUuid', 'user_uuid', 'sub');
    const directEmail = pickStr('email');
    if (directAccess || directRefresh) {
      return {
        accessToken: directAccess,
        refreshToken: directRefresh,
        userUuid: directUuid,
        email: directEmail,
      };
    }
    // Search one level deeper (if user pasted an entire localStorage map)
    for (const val of Object.values(parsed)) {
      if (typeof val === 'string' && val.startsWith('{')) {
        const nested = parseBringSessionPaste(val);
        if (nested.accessToken || nested.refreshToken) return nested;
      } else if (val && typeof val === 'object') {
        const nested = parseBringSessionPaste(JSON.stringify(val));
        if (nested.accessToken || nested.refreshToken) return nested;
      }
    }
  } catch {
    // Raw JWT token pasted directly
    const clean = trimmed.replace(/^Bearer\s+/i, '').trim();
    if (clean.split('.').length === 3) {
      return { accessToken: clean };
    }
  }
  return {};
}

export function ShoppingListView({
  hub,
  bring,
  bringConnected,
  isAdmin,
  canEditInventory,
  activeProfile,
  onSaveHub,
  onShoppingSynced,
  onBringSettingsChanged,
  onPantryChanged,
  onOpenEditRecipe,
}: ShoppingListViewProps) {
  const { t, lang, locale } = useI18n();
  const isSwiss = true;

  // Quick-add input + autocomplete
  const [newItemName, setNewItemName] = useState('');
  const [newItemQty, setNewItemQty] = useState('');
  const [newItemCat, setNewItemCat] = useState<ShoppingCategory | 'AUTO'>('AUTO');
  const [showSuggestions, setShowSuggestions] = useState(false);

  // Inline item edit
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editQty, setEditQty] = useState('');
  const [editCat, setEditCat] = useState<ShoppingCategory>('Pantry');

  // Right sidebar tab: Food Catalog vs. Weekly Meals & Recipes
  const [sideTab, setSideTab] = useState<'catalog' | 'sources'>('catalog');
  const [catalogCategory, setCatalogCategory] = useState<'POPULAR' | 'ALL' | ShoppingCategory>('POPULAR');
  const [catalogSearch, setCatalogSearch] = useState('');

  // Bring! Sync & Auth Modal state
  const [selectedForBring, setSelectedForBring] = useState<Set<string>>(() => new Set());
  const [bringSyncing, setBringSyncing] = useState(false);
  const [bringPulling, setBringPulling] = useState(false);
  const [bringStatus, setBringStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [importFeedback, setImportFeedback] = useState<string | null>(null);

  const [showBringModal, setShowBringModal] = useState(false);
  const [authTab, setAuthTab] = useState<BringAuthProvider>(bring?.authProvider ?? 'email');
  const [showExpertSession, setShowExpertSession] = useState(false);
  const [loginEmail, setLoginEmail] = useState(bring?.email ?? '');
  const [loginPassword, setLoginPassword] = useState(bring?.password ?? '');
  const [sessionPaste, setSessionPaste] = useState('');
  const [manualUuid, setManualUuid] = useState(bring?.userUuid ?? '');
  const [bringConnecting, setBringConnecting] = useState(false);
  const [bringModalMsg, setBringModalMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [copiedSnippet, setCopiedSnippet] = useState(false);

  // Same rule as the server guards (guests without profile are read-only)
  const canEdit = canEditDomain(activeProfile, isAdmin, 'shopping');
  // Children with access to the shopping module suggest catalog items instead of adding them
  const canSuggest = !canEdit && canSuggestShopping(activeProfile);
  const [suggestNote, setSuggestNote] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    if (!suggestNote) return;
    const timer = window.setTimeout(() => setSuggestNote(null), 3500);
    return () => window.clearTimeout(timer);
  }, [suggestNote]);

  const savedRecipes = hub.savedRecipes ?? [];
  const mealCalendar = hub.mealCalendar ?? {};

  // Admins may look at another Bring! list; everyone else always sees the household list
  const canPickList = bringConnected && canViewOtherBringLists(activeProfile, isAdmin);
  const viewList = useBringViewList({
    enabled: canPickList,
    ownerKey: activeProfile?.id ?? 'admin',
    familyListUuid: bring?.listUuid,
    lang,
  });
  const otherListUuid = viewList.listUuid;
  const shownList = otherListUuid ? viewList.items : hub.shoppingList;

  const activeNamesLower = useMemo(
    () => new Set(shownList.filter((i) => !i.checked).map((i) => i.name.trim().toLowerCase())),
    [shownList]
  );

  const [learnedCatalog, setLearnedCatalog] = useState<import('@shared/types').ProductCatalogEntry[]>([]);

  // Load self-learning product catalog (auto-updated whenever new products are added in OneHome or Bring!)
  useEffect(() => {
    void fetchProductCatalogApi().then(setLearnedCatalog);
  }, [hub.shoppingList.length]);

  const mergedFoodCatalog = useMemo<FoodCatalogItem[]>(() => {
    const existingLower = new Set(
      FOOD_CATALOG.flatMap((c) => [c.nameDe.toLowerCase(), c.nameEn.toLowerCase()])
    );
    const dynamicItems: FoodCatalogItem[] = [];
    for (const entry of learnedCatalog) {
      const lower = entry.name.trim().toLowerCase();
      if (!lower || existingLower.has(lower)) continue;
      existingLower.add(lower);
      const defaultQty =
        entry.trackingMode === 'staple'
          ? undefined
          : entry.packageContentAmount && entry.packageContentUnit
            ? `1 ${entry.defaultUnit} (${entry.packageContentAmount} ${entry.packageContentUnit})`
            : `1 ${entry.defaultUnit === 'Stück' ? 'Stk.' : entry.defaultUnit}`;
      dynamicItems.push({
        id: `learned-${entry.id}`,
        nameDe: entry.name,
        nameEn: entry.name,
        category: entry.category ?? inferCategoryFromName(entry.name),
        icon: '🏷️',
        defaultQty,
        popular: true,
      });
    }
    return [...dynamicItems, ...FOOD_CATALOG];
  }, [learnedCatalog]);

  // Active product's package size variants (from self-learning catalog) for quick selection
  const matchedCatalogForInput = useMemo(() => {
    const q = newItemName.trim().toLowerCase();
    if (!q) return null;
    return (
      learnedCatalog.find(
        (e) => e.name.trim().toLowerCase() === q || e.normalizedKey === q
      ) ?? null
    );
  }, [newItemName, learnedCatalog]);

  const activePackageVariantOptions = useMemo(() => {
    if (!matchedCatalogForInput) return [];
    const unit = matchedCatalogForInput.defaultUnit;
    const opts: string[] = [];
    if (matchedCatalogForInput.packageContentAmount && matchedCatalogForInput.packageContentUnit) {
      opts.push(
        `1 ${unit} (${matchedCatalogForInput.packageContentAmount} ${matchedCatalogForInput.packageContentUnit})`
      );
    }
    for (const v of matchedCatalogForInput.packageVariants ?? []) {
      const pu = v.packageUnit ?? unit;
      const label = `1 ${pu} (${v.packageContentAmount} ${v.packageContentUnit})`;
      if (!opts.includes(label)) opts.push(label);
    }
    return opts;
  }, [matchedCatalogForInput]);

  // Live Autocomplete Suggestions from Static + Self-Learning Catalog
  const autocompleteMatches = useMemo(() => {
    const q = newItemName.trim().toLowerCase();
    if (q.length < 1) return [];
    return mergedFoodCatalog.filter((item) => {
      const hay = `${item.nameDe} ${item.nameEn} ${(item.aliases ?? []).join(' ')}`.toLowerCase();
      return hay.includes(q);
    }).slice(0, 6);
  }, [newItemName, mergedFoodCatalog]);

  // Filtered Food Catalog for right-hand browser (includes self-learned products!)
  const filteredCatalog = useMemo(() => {
    const q = catalogSearch.trim().toLowerCase();
    return mergedFoodCatalog.filter((item) => {
      if (q) {
        const hay = `${item.nameDe} ${item.nameEn} ${(item.aliases ?? []).join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      } else if (catalogCategory === 'POPULAR') {
        if (!item.popular) return false;
      } else if (catalogCategory !== 'ALL') {
        if (item.category !== catalogCategory) return false;
      }
      return true;
    });
  }, [catalogCategory, catalogSearch, mergedFoodCatalog]);

  // Current week planned UNCOOKED meals from today onwards, listed individually per slot
  const weekMealSources = useMemo(() => {
    const todayKey = toLocalDateKey(new Date());
    const days = getWeekDays(startOfIsoWeek(atLocalNoon(new Date())));
    const rows: Array<{
      key: string;
      dayLabel: string;
      mealLabel: string;
      ingredients: string[];
      recipe?: import('@shared/types').MealRecipe;
    }> = [];

    for (const d of days) {
      const dateKey = toLocalDateKey(d);
      if (dateKey < todayKey) continue;
      const entry = mealCalendar[dateKey];
      if (!entry) continue;
      const dayLabel = d.toLocaleDateString(locale, {
        weekday: 'short',
        day: '2-digit',
        month: '2-digit',
      });

      for (const slot of ['breakfast', 'lunch', 'dinner'] as const) {
        const title = (entry[slot] ?? '').trim();
        if (!title) continue;
        // Hide meals already marked cooked (`cookedSlots[slot] === true`)
        if (entry.cookedSlots?.[slot]) continue;

        const slotRecRaw = entry.recipes?.[slot];
        const matchedSaved = savedRecipes.find(
          (r) =>
            (slotRecRaw?.id && r.id === slotRecRaw.id) ||
            r.title.trim().toLowerCase() === title.toLowerCase()
        );
        const slotRecipe = matchedSaved ?? (slotRecRaw?.id || (slotRecRaw?.ingredients?.length ?? 0) > 0 ? slotRecRaw : undefined);
        // Only show weekly plan entries linked to a real recipe (hide plain text entries like "Frühstück" without a recipe)
        if (!slotRecipe || !slotRecipe.ingredients || slotRecipe.ingredients.length === 0) continue;

        rows.push({
          key: `${dateKey}-${slot}`,
          dayLabel,
          mealLabel: slotRecipe.title || title,
          ingredients: slotRecipe.ingredients,
          recipe: slotRecipe,
        });
      }
    }
    return rows;
  }, [mealCalendar, savedRecipes, locale]);

  const addIngredientsBatch = async (
    ingredients: Array<string | { name: string; quantity?: string }>,
    sourceLabel: string
  ) => {
    if (!canEdit) return;
    const existing = new Set(shownList.filter((i) => !i.checked).map((i) => i.name.trim().toLowerCase()));
    const additions: ShoppingItem[] = [];
    ingredients.forEach((raw, idx) => {
      const name = (typeof raw === 'string' ? raw : raw.name).trim();
      const quantity = typeof raw === 'string' ? undefined : raw.quantity?.trim() || undefined;
      if (!name || existing.has(name.toLowerCase())) return;
      existing.add(name.toLowerCase());
      additions.push({
        id: `shop-${Date.now()}-${idx}`,
        name,
        quantity,
        category: inferCategoryFromName(name),
        checked: false,
        addedAt: new Date().toISOString(),
        syncedWithBring: false,
        bringItemKey: `${name.trim().toLowerCase()}${quantity ? `::${quantity.trim().toLowerCase()}` : ''}`,
        createdByProfileId: activeProfile?.id,
        createdByName: activeProfile?.displayName || activeProfile?.name,
      });
    });

    if (!additions.length) {
      setImportFeedback(
        lang === 'de'
          ? `Alle Artikel aus „${sourceLabel}“ stehen bereits auf der Liste.`
          : `All items from "${sourceLabel}" are already on the list.`
      );
      return;
    }
    if (otherListUuid) {
      if (!(await viewList.add(additions))) return;
    } else {
      await onSaveHub({ shoppingList: [...hub.shoppingList, ...additions] });
      setSelectedForBring((prev) => {
        const next = new Set(prev);
        for (const a of additions) next.add(a.id);
        return next;
      });
    }
    setImportFeedback(
      lang === 'de'
        ? `${additions.length} Artikel aus „${sourceLabel}“ übernommen.`
        : `Added ${additions.length} item(s) from "${sourceLabel}".`
    );
  };

  const suggestCatalogItem = async (catItem: FoodCatalogItem) => {
    const de = lang === 'de';
    const label = de ? catItem.nameDe : catItem.nameEn;
    if (activeNamesLower.has(label.toLowerCase())) {
      setSuggestNote({ ok: true, text: de ? `„${label}“ steht schon auf der Liste.` : `"${label}" is already on the list.` });
      return;
    }
    const res = await createShoppingSuggestionApi(label, catItem.defaultQty, catItem.category).catch(() => null);
    setSuggestNote(
      res?.ok
        ? { ok: true, text: de ? `„${label}“ als Vorschlag eingereicht` : `"${label}" sent as a suggestion` }
        : {
            ok: false,
            text: res?.error || (de ? 'Vorschlag konnte nicht gesendet werden.' : 'Could not send the suggestion.'),
          }
    );
  };

  const addCatalogItemToggle = async (catItem: FoodCatalogItem) => {
    if (!canEdit) return;
    const label = lang === 'de' ? catItem.nameDe : catItem.nameEn;
    const lower = label.toLowerCase();
    const existingOpen = shownList.find((i) => !i.checked && i.name.trim().toLowerCase() === lower);
    if (otherListUuid) {
      if (existingOpen) await viewList.remove(existingOpen.name);
      else await viewList.add([{ name: label, quantity: catItem.defaultQty }]);
      return;
    }
    if (existingOpen) {
      await onSaveHub({ shoppingList: hub.shoppingList.filter((i) => i.id !== existingOpen.id) });
      setSelectedForBring((prev) => {
        const next = new Set(prev);
        next.delete(existingOpen.id);
        return next;
      });
      return;
    }
    const item: ShoppingItem = {
      id: `shop-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: label,
      quantity: catItem.defaultQty,
      category: catItem.category,
      checked: false,
      addedAt: new Date().toISOString(),
      syncedWithBring: false,
      bringItemKey: `${label.trim().toLowerCase()}${catItem.defaultQty ? `::${catItem.defaultQty.trim().toLowerCase()}` : ''}`,
      createdByProfileId: activeProfile?.id,
      createdByName: activeProfile?.displayName || activeProfile?.name,
    };
    await onSaveHub({ shoppingList: [...hub.shoppingList, item] });
  };

  const addShoppingItem = async (override?: FoodCatalogItem) => {
    if (!canEdit) return;
    const name = override ? (lang === 'de' ? override.nameDe : override.nameEn) : newItemName.trim();
    if (!name) return;
    const cat: ShoppingCategory = override
      ? override.category
      : newItemCat === 'AUTO'
        ? inferCategoryFromName(name)
        : newItemCat;
    const qty = override ? newItemQty.trim() || override.defaultQty : newItemQty.trim() || undefined;

    if (otherListUuid) {
      if (!(await viewList.add([{ name, quantity: qty }]))) return;
      setNewItemName('');
      setNewItemQty('');
      setShowSuggestions(false);
      return;
    }

    const item: ShoppingItem = {
      id: `shop-${Date.now()}`,
      name,
      quantity: qty,
      category: cat,
      checked: false,
      addedAt: new Date().toISOString(),
      syncedWithBring: false,
      bringItemKey: `${name.trim().toLowerCase()}${qty ? `::${qty.trim().toLowerCase()}` : ''}`,
      createdByProfileId: activeProfile?.id,
      createdByName: activeProfile?.displayName || activeProfile?.name,
    };
    await onSaveHub({ shoppingList: [...hub.shoppingList, item] });
    setNewItemName('');
    setNewItemQty('');
    setShowSuggestions(false);
  };

  const toggleItemChecked = async (id: string) => {
    if (!canEdit) return;
    if (otherListUuid) {
      // Checking off only moves the item to "recently" in Bring! - no household inventory booking
      const viewed = shownList.find((i) => i.id === id);
      if (viewed) await viewList.checkOff(viewed.name);
      return;
    }
    const target = hub.shoppingList.find((i) => i.id === id);
    const becomingChecked = target ? !target.checked : false;
    await onSaveHub({
      shoppingList: hub.shoppingList.map((i) => (i.id === id ? { ...i, checked: !i.checked } : i)),
    });
    if (becomingChecked && target) {
      if (bringConnected) {
        const res = await reconcileBringApi();
        if (res.ok && res.shoppingList) {
          onShoppingSynced({
            shoppingList: res.shoppingList,
            ...(res.inventory ? { inventory: res.inventory } : {}),
          });
          if (res.pantry) onPantryChanged?.(res.pantry);
        } else if (!res.ok) {
          setBringStatus({ ok: false, text: res.error || 'Bring! Abgleich fehlgeschlagen.' });
        }
      } else {
        // Offline / without Bring!: book directly into persistent `data/inventory.json`
        const booked = await bookInventoryPurchaseApi([
          { name: target.name, quantity: target.quantity },
        ]);
        if (booked.ok && booked.items) onPantryChanged?.(booked.items);
      }
    }
  };

  const saveEditItem = async () => {
    if (!editingItemId || !editName.trim()) return;
    await onSaveHub({
      shoppingList: hub.shoppingList.map((i) =>
        i.id === editingItemId
          ? { ...i, name: editName.trim(), quantity: editQty.trim() || undefined, category: editCat }
          : i
      ),
    });
    setEditingItemId(null);
  };

  const deleteItem = async (id: string) => {
    if (otherListUuid) {
      const viewed = shownList.find((i) => i.id === id);
      if (viewed) await viewList.remove(viewed.name);
      return;
    }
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

  const openBringAuthModal = () => {
    setShowBringModal(true);
    setBringModalMsg(null);
    setLoginEmail(bring?.email ?? '');
    setLoginPassword(bring?.password ?? '');
    if (bring?.authProvider) setAuthTab(bring.authProvider);
    if (canPickList) void viewList.reloadLists();
  };

  const handleConnectBring = async () => {
    setBringConnecting(true);
    setBringModalMsg(null);
    try {
      const useSession =
        authTab === 'token' ||
        ((authTab === 'apple' || authTab === 'google' || authTab === 'facebook') && showExpertSession);

      let payload: Parameters<typeof connectBringApi>[0];
      if (useSession) {
        const parsed = parseBringSessionPaste(sessionPaste);
        if (!parsed.accessToken && !parsed.refreshToken) {
          setBringModalMsg({
            ok: false,
            text:
              lang === 'de'
                ? 'Kein gültiger Bring!-Token erkannt. Bitte JSON-Block oder Bearer-Token aus web.getbring.com einfügen.'
                : 'No valid Bring! token detected. Paste the JSON block or Bearer token from web.getbring.com.',
          });
          return;
        }
        payload = {
          authProvider: authTab,
          email: parsed.email || loginEmail.trim() || undefined,
          accessToken: parsed.accessToken,
          refreshToken: parsed.refreshToken,
          userUuid: parsed.userUuid || manualUuid.trim() || undefined,
        };
      } else {
        if (!loginEmail.trim() || !loginPassword.trim()) {
          setBringModalMsg({
            ok: false,
            text:
              lang === 'de'
                ? 'Bitte E-Mail-Adresse und Passwort eingeben.'
                : 'Please enter both email and password.',
          });
          return;
        }
        payload = {
          authProvider: authTab,
          email: loginEmail.trim(),
          password: loginPassword,
        };
      }

      const res = await connectBringApi(payload);
      if (!res.ok) {
        setBringModalMsg({ ok: false, text: res.error || 'Bring! Anmeldung fehlgeschlagen.' });
        return;
      }

      if (res.bring) {
        onBringSettingsChanged?.(res.bring, res.connected ?? true);
      }
      void viewList.reloadLists();
      setBringModalMsg({
        ok: true,
        text:
          lang === 'de'
            ? `Verbunden! ${res.lists.length} Bring!-Liste(n) gefunden${res.bring?.listName ? ` · Aktiv: „${res.bring.listName}“` : ''}.`
            : `Connected! Found ${res.lists.length} Bring! list(s).`,
      });
    } finally {
      setBringConnecting(false);
    }
  };

  const handleDisconnectBring = async () => {
    const res = await disconnectBringApi();
    if (res.ok && res.bring) {
      onBringSettingsChanged?.(res.bring, false);
      setLoginPassword('');
      setSessionPaste('');
      setBringModalMsg({
        ok: true,
        text: lang === 'de' ? 'Bring!-Verbindung getrennt.' : 'Disconnected from Bring!.',
      });
    }
  };

  // Automatic periodic bidirectional Bring! reconciliation while Shopping view is open (every 60s).
  // Always applies the server's list (the server may have synced on its own 60s timer in between)
  // and surfaces sync errors instead of silently swallowing them.
  useEffect(() => {
    if (!bringConnected || !canEdit) return;
    let cancelled = false;
    const runSync = async () => {
      try {
        const res = await reconcileBringApi();
        if (cancelled) return;
        if (res.ok && res.shoppingList) {
          onShoppingSynced({
            shoppingList: res.shoppingList,
            ...(res.inventory ? { inventory: res.inventory } : {}),
          });
          if (res.changed && res.pantry) onPantryChanged?.(res.pantry);
          setBringStatus((prev) => (prev && !prev.ok ? null : prev));
        } else if (!res.ok) {
          setBringStatus({ ok: false, text: res.error || 'Bring! Abgleich fehlgeschlagen.' });
        }
      } catch {
        // ignore transient network errors
      }
    };
    void runSync();
    const timer = window.setInterval(() => {
      void runSync();
    }, 60_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [bringConnected, canEdit]);

  const handlePullFromBring = async () => {
    if (!bringConnected) {
      openBringAuthModal();
      return;
    }
    setBringPulling(true);
    setBringStatus(null);
    try {
      if (otherListUuid) {
        await viewList.reload();
        return;
      }
      const res = await reconcileBringApi();
      if (!res.ok) {
        setBringStatus({ ok: false, text: res.error || 'Bring! Abgleich fehlgeschlagen.' });
        return;
      }
      if (res.shoppingList) {
        onShoppingSynced({
          shoppingList: res.shoppingList,
          ...(res.inventory ? { inventory: res.inventory } : {}),
        });
      }
      if (res.pantry) onPantryChanged?.(res.pantry);
      setBringStatus({
        ok: true,
        text:
          lang === 'de'
            ? `Bring! abgeglichen: ${res.removedCount} erledigt (${res.bookedCount} im Bestand), ${res.pulledCount} geladen, ${res.pushedCount} gesendet.`
            : `Bring! synced: ${res.removedCount} completed (${res.bookedCount} to stock), ${res.pulledCount} pulled, ${res.pushedCount} pushed.`,
      });
    } finally {
      setBringPulling(false);
    }
  };

  const handleSendToBring = async () => {
    if (!bringConnected) {
      openBringAuthModal();
      return;
    }
    const itemsToSend = (
      selectedForBring.size > 0
        ? hub.shoppingList.filter((i) => selectedForBring.has(i.id))
        : hub.shoppingList.filter((i) => !i.checked)
    ).map((i) => ({ name: i.name, quantity: i.quantity }));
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

  const openItems = shownList.filter((i) => !i.checked);
  const checkedItems = shownList.filter((i) => i.checked);
  const familyListName = bring?.listName || (lang === 'de' ? 'Familienliste' : 'Household list');
  const otherListName = viewList.lists.find((l) => l.listUuid === otherListUuid)?.name ?? '';
  const listSelect = (
    <select
      value={otherListUuid}
      onChange={(e) => {
        setEditingItemId(null);
        setImportFeedback(null);
        viewList.select(e.target.value);
      }}
      aria-label={lang === 'de' ? 'Angezeigte Bring!-Liste' : 'Displayed Bring! list'}
      className="min-h-[44px] max-w-full rounded-[2px] border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs text-white"
    >
      <option value="">
        {familyListName} ({lang === 'de' ? 'Familie' : 'household'})
      </option>
      {viewList.lists
        .filter((l) => l.listUuid !== bring?.listUuid)
        .map((l) => (
          <option key={l.listUuid} value={l.listUuid}>
            {l.name}
          </option>
        ))}
    </select>
  );
  const selectedCount = hub.shoppingList.filter((i) => selectedForBring.has(i.id)).length;
  const cardShell = isSwiss
    ? 'rounded-[2px] border border-zinc-800 bg-zinc-900 shadow-none'
    : 'np-card rounded-3xl';

  return (
    <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
      {/* ── LEFT (7 COLS): ACTIVE SHOPPING LIST + BRING! 2-WAY SYNC ────────── */}
      <section className={`${cardShell} space-y-4 p-5 xl:col-span-7`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <ShoppingCart className="h-5 w-5 text-emerald-400" />
            <h2 className="text-base font-semibold tracking-tight text-white">{t('meals.shopping.title')}</h2>
            <span
              className={`px-2 py-0.5 font-mono text-xs tabular-nums ${
                isSwiss
                  ? 'rounded-[2px] border border-zinc-800 bg-zinc-950 text-amber-400'
                  : 'rounded-lg bg-slate-800 text-cyan-300'
              }`}
            >
              {openItems.length} {lang === 'de' ? 'offen' : 'open'}
            </span>
          </div>
          <div className="flex items-center gap-3 text-xs">
            {openItems.length > 0 && canEdit && bringConnected && !otherListUuid && (
              <button
                type="button"
                onClick={selectedCount > 0 ? () => setSelectedForBring(new Set()) : selectAllUnchecked}
                className="text-cyan-400 hover:underline"
              >
                {selectedCount > 0 ? t('meals.shopping.deselectAll') : t('meals.shopping.selectAll')}
              </button>
            )}
            {checkedItems.length > 0 && canEdit && (
              <button type="button" onClick={() => void clearChecked()} className="text-rose-400 hover:underline">
                {t('meals.shopping.clearChecked')} ({checkedItems.length})
              </button>
            )}
          </div>
        </div>

        <ShoppingSuggestions
          activeProfile={activeProfile}
          isAdmin={isAdmin}
          onShoppingSynced={(shoppingList) => onShoppingSynced({ shoppingList })}
        />

        {/* Bring! 2-Way Sync Bar */}
        <div
          className={`border p-3.5 ${
            isSwiss
              ? 'rounded-[2px] border-emerald-400/30 bg-zinc-950'
              : 'rounded-2xl border-emerald-500/25 bg-emerald-500/5'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex min-w-0 items-center gap-2 text-xs">
              <span
                className={`h-2 w-2 shrink-0 rounded-full ${
                  bringConnected ? 'bg-emerald-400' : 'bg-zinc-600'
                }`}
              />
              <strong className="text-emerald-400">Bring!</strong>
              {bringConnected ? (
                <span className="truncate text-zinc-300">
                  {bring?.authProvider ? `${PROVIDER_LABELS[bring.authProvider]} · ` : ''}
                  {otherListName || bring?.listName || (lang === 'de' ? 'Verbunden' : 'Connected')}
                </span>
              ) : (
                <span className="text-zinc-400">
                  {lang === 'de' ? 'Apple ID, Google, Facebook oder E-Mail' : 'Apple ID, Google, Facebook or Email'}
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {/* Account management needs the admin session; an admin profile only gets the list choice */}
              {(isAdmin || canPickList) && (
                <button
                  type="button"
                  onClick={openBringAuthModal}
                  className={`inline-flex items-center gap-1.5 border px-2.5 py-1.5 text-[11px] font-semibold transition ${
                    isSwiss
                      ? 'rounded-[2px] border-zinc-700 bg-zinc-900 text-zinc-200 hover:border-amber-400 hover:text-amber-300'
                      : 'rounded-xl border-slate-700 bg-slate-900 text-slate-200 hover:text-white'
                  }`}
                >
                  <Link2 className="h-3.5 w-3.5 text-amber-400" />
                  <span>
                    {!isAdmin
                      ? lang === 'de'
                        ? 'Liste'
                        : 'List'
                      : bringConnected
                      ? lang === 'de'
                        ? 'Konto & Liste'
                        : 'Account'
                      : lang === 'de'
                        ? 'Mit Bring! anmelden'
                        : 'Sign in to Bring!'}
                  </span>
                </button>
              )}

              {bringConnected && canEdit && (
                <>
                  <button
                    type="button"
                    disabled={bringPulling}
                    onClick={() => void handlePullFromBring()}
                    className={`inline-flex items-center gap-1 border px-2.5 py-1.5 text-[11px] font-semibold transition disabled:opacity-40 ${
                      isSwiss
                        ? 'rounded-[2px] border-cyan-400/40 bg-cyan-400/10 text-cyan-300 hover:bg-cyan-400/20'
                        : 'rounded-xl border-cyan-500/35 bg-cyan-500/10 text-cyan-200 hover:bg-cyan-500/20'
                    }`}
                  >
                    {bringPulling ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Download className="h-3.5 w-3.5" />
                    )}
                    <span>{lang === 'de' ? 'Laden' : 'Pull'}</span>
                  </button>

                  {!otherListUuid && (
                  <button
                    type="button"
                    disabled={(selectedCount === 0 && openItems.length === 0) || bringSyncing}
                    onClick={() => void handleSendToBring()}
                    className={`inline-flex items-center gap-1 px-3 py-1.5 text-[11px] font-semibold transition disabled:opacity-40 ${
                      isSwiss
                        ? 'rounded-[2px] bg-emerald-400 text-zinc-950 hover:bg-emerald-300'
                        : 'rounded-xl bg-emerald-500 text-slate-950 hover:bg-emerald-400'
                    }`}
                  >
                    {bringSyncing ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Send className="h-3.5 w-3.5" />
                    )}
                    <span>
                      {selectedCount > 0
                        ? `${lang === 'de' ? 'Senden' : 'Send'} (${selectedCount})`
                        : `${lang === 'de' ? 'Alle senden' : 'Send all'} (${openItems.length})`}
                    </span>
                  </button>
                  )}
                </>
              )}
            </div>
          </div>

          {canPickList && (
            <div className="mt-2.5 flex flex-wrap items-center gap-2">
              {listSelect}
              {otherListUuid && (
                <span className="text-[11px] text-amber-300">
                  {lang === 'de'
                    ? 'Nur deine Ansicht. Abhaken bucht nichts in den Bestand.'
                    : 'Only your view. Checking off does not book into stock.'}
                </span>
              )}
            </div>
          )}

          {canPickList && viewList.error && (
            <div role="alert" className="mt-2 rounded-[2px] bg-rose-500/15 px-2.5 py-1.5 text-[11px] text-rose-300">
              {viewList.error}
            </div>
          )}

          {bringStatus && (
            <div
              className={`mt-2 rounded-[2px] px-2.5 py-1.5 text-[11px] ${
                bringStatus.ok ? 'bg-emerald-500/15 text-emerald-300' : 'bg-rose-500/15 text-rose-300'
              }`}
            >
              {bringStatus.text}
            </div>
          )}
        </div>

        {/* Smart Add Item Input with Live Catalog Autocomplete */}
        {canEdit && (
          <div className="relative">
            <div className="grid grid-cols-12 gap-2">
              <div className="relative col-span-12 sm:col-span-5">
                <input
                  type="text"
                  value={newItemName}
                  onFocus={() => setShowSuggestions(true)}
                  onBlur={() => setTimeout(() => setShowSuggestions(false), 160)}
                  onChange={(e) => {
                    setNewItemName(e.target.value);
                    setShowSuggestions(true);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void addShoppingItem();
                    }
                  }}
                  placeholder={
                    lang === 'de' ? 'Artikel tippen (z. B. Tomaten, Milch…)' : 'Type item (e.g. Tomatoes, Milk…)'
                  }
                  className={`w-full border px-3 py-2 text-xs text-white focus:outline-none ${
                    isSwiss
                      ? 'rounded-[2px] border-zinc-800 bg-zinc-950 focus:border-amber-400'
                      : 'rounded-xl border-slate-800 bg-slate-950 focus:border-cyan-500'
                  }`}
                />
              </div>
              <input
                type="text"
                value={newItemQty}
                onChange={(e) => setNewItemQty(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && void addShoppingItem()}
                placeholder={t('meals.shopping.qty')}
                className={`col-span-4 border px-2.5 py-2 text-xs text-white sm:col-span-2 ${
                  isSwiss ? 'rounded-[2px] border-zinc-800 bg-zinc-950' : 'rounded-xl border-slate-800 bg-slate-950'
                }`}
              />
              <select
                value={newItemCat}
                onChange={(e) => setNewItemCat(e.target.value as ShoppingCategory | 'AUTO')}
                className={`col-span-5 border px-2 py-2 text-xs text-zinc-200 sm:col-span-3 ${
                  isSwiss ? 'rounded-[2px] border-zinc-800 bg-zinc-950' : 'rounded-xl border-slate-800 bg-slate-950'
                }`}
              >
                <option value="AUTO">{lang === 'de' ? '✨ Auto-Gang' : '✨ Auto aisle'}</option>
                {SHOPPING_CATEGORIES.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.icon} {lang === 'de' ? c.labelDe : c.labelEn}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => void addShoppingItem()}
                className={`col-span-3 inline-flex items-center justify-center gap-1 py-2 text-xs font-semibold sm:col-span-2 ${
                  isSwiss
                    ? 'rounded-[2px] bg-amber-400 text-zinc-950 hover:bg-amber-300'
                    : 'rounded-xl bg-cyan-500 text-slate-950 hover:bg-cyan-400'
                }`}
              >
                <Plus className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">{t('action.add')}</span>
              </button>
            </div>

            {/* Compact Package Size Variant Selector (shown only when matching a container product in catalog) */}
            {activePackageVariantOptions.length > 0 && (
              <div className="mt-1.5 flex items-center gap-2">
                <span className="text-[10px] font-medium text-zinc-400">
                  {lang === 'de' ? 'Packungsgröße:' : 'Package size:'}
                </span>
                <select
                  value={activePackageVariantOptions.includes(newItemQty) ? newItemQty : ''}
                  onChange={(e) => {
                    if (e.target.value) setNewItemQty(e.target.value);
                  }}
                  className="rounded-lg border border-zinc-700 bg-zinc-950 px-2 py-1 text-[11px] text-zinc-200"
                >
                  <option value="">
                    {lang === 'de' ? 'Variante wählen oder frei eingeben…' : 'Pick variant or type freely…'}
                  </option>
                  {activePackageVariantOptions.map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {/* Autocomplete Dropdown */}
            {showSuggestions && autocompleteMatches.length > 0 && (
              <div
                className={`absolute right-0 left-0 z-20 mt-1 border p-1.5 shadow-xl ${
                  isSwiss
                    ? 'rounded-[2px] border-zinc-700 bg-zinc-950'
                    : 'rounded-2xl border-slate-700 bg-slate-950'
                }`}
              >
                <div className="px-2 py-1 text-[10px] font-medium tracking-wider text-zinc-500 uppercase">
                  {lang === 'de' ? 'Katalog-Vorschläge' : 'Catalog Suggestions'}
                </div>
                {autocompleteMatches.map((item) => {
                  const catInfo = SHOPPING_CATEGORIES.find((c) => c.id === item.category);
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onMouseDown={(e) => {
                        e.preventDefault();
                        void addShoppingItem(item);
                      }}
                      className="flex w-full items-center justify-between gap-2 rounded-[2px] px-2.5 py-1.5 text-left text-xs text-zinc-200 hover:bg-zinc-900 hover:text-white"
                    >
                      <span className="flex items-center gap-2">
                        <span>{item.icon}</span>
                        <span className="font-medium">{lang === 'de' ? item.nameDe : item.nameEn}</span>
                        {item.defaultQty && (
                          <span className="font-mono text-[10px] text-zinc-500">({item.defaultQty})</span>
                        )}
                      </span>
                      <span className="text-[10px] text-zinc-500">
                        {catInfo ? (lang === 'de' ? catInfo.labelDe : catInfo.labelEn) : item.category}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {importFeedback && (
          <div className="flex items-center justify-between rounded-[2px] border border-cyan-400/35 bg-cyan-400/10 px-3 py-2 text-xs text-cyan-300">
            <span>{importFeedback}</span>
            <button type="button" onClick={() => setImportFeedback(null)}>
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* Active Items Grouped by Supermarket Aisle */}
        <div className="space-y-4">
          {shownList.length === 0 ? (
            <div className="rounded-[2px] border border-dashed border-zinc-800 p-8 text-center text-xs text-zinc-500">
              {viewList.loading
                ? lang === 'de'
                  ? 'Bring!-Liste wird geladen…'
                  : 'Loading Bring! list…'
                : lang === 'de'
                  ? 'Deine Einkaufsliste ist leer – tippe Artikel ein oder wähle rechts aus dem Lebensmittelkatalog.'
                  : 'Your shopping list is empty — type items above or pick from the food catalog on the right.'}
            </div>
          ) : (
            <>
              {SHOPPING_CATEGORIES.map((cat) => {
                const items = openItems.filter((i) => i.category === cat.id);
                if (items.length === 0) return null;
                return (
                  <div key={cat.id} className="space-y-1.5">
                    <div className="flex items-center justify-between border-b border-zinc-800/80 pb-1">
                      <span className={`text-[11px] font-semibold tracking-wider uppercase ${cat.accent}`}>
                        {cat.icon} {lang === 'de' ? cat.labelDe : cat.labelEn}
                      </span>
                      <span className="font-mono text-[10px] text-zinc-500 tabular-nums">{items.length}</span>
                    </div>
                    <div className="space-y-1">
                      {items.map((item) => {
                        const isSelected = selectedForBring.has(item.id);
                        const isEditing = editingItemId === item.id;
                        const match = findCatalogMatch(item.name);
                        return (
                          <div
                            key={item.id}
                            className={`flex items-center justify-between gap-2 border px-3 py-2 transition ${
                              isSwiss ? 'rounded-[2px]' : 'rounded-2xl'
                            } ${
                              isSelected
                                ? 'border-emerald-400/45 bg-emerald-400/10'
                                : isSwiss
                                  ? 'border-zinc-800 bg-zinc-950/70'
                                  : 'border-slate-800 bg-slate-950/70'
                            }`}
                          >
                            {isEditing ? (
                              <div className="flex w-full flex-wrap items-center gap-1.5">
                                <input
                                  type="text"
                                  value={editName}
                                  onChange={(e) => setEditName(e.target.value)}
                                  onKeyDown={(e) => e.key === 'Enter' && void saveEditItem()}
                                  className="min-w-[120px] flex-1 rounded-[2px] border border-zinc-700 bg-zinc-900 px-2 py-1 text-xs text-white"
                                />
                                <input
                                  type="text"
                                  value={editQty}
                                  onChange={(e) => setEditQty(e.target.value)}
                                  placeholder={t('meals.shopping.qty')}
                                  className="w-20 rounded-[2px] border border-zinc-700 bg-zinc-900 px-2 py-1 text-xs text-white"
                                />
                                <select
                                  value={editCat}
                                  onChange={(e) => setEditCat(e.target.value as ShoppingCategory)}
                                  className="rounded-[2px] border border-zinc-700 bg-zinc-900 px-2 py-1 text-xs text-zinc-200"
                                >
                                  {SHOPPING_CATEGORIES.map((c) => (
                                    <option key={c.id} value={c.id}>
                                      {lang === 'de' ? c.labelDe : c.labelEn}
                                    </option>
                                  ))}
                                </select>
                                <button
                                  type="button"
                                  onClick={() => void saveEditItem()}
                                  className="rounded-[2px] bg-amber-400 px-2.5 py-1 text-xs font-semibold text-zinc-950"
                                >
                                  {t('action.save')}
                                </button>
                                <button type="button" onClick={() => setEditingItemId(null)} className="text-zinc-400">
                                  <X className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            ) : (
                              <>
                                {canEdit && bringConnected && !otherListUuid && (
                                  <input
                                    type="checkbox"
                                    checked={isSelected}
                                    onChange={() => toggleSelectForBring(item.id)}
                                    title={lang === 'de' ? 'Für Bring! auswählen' : 'Select for Bring!'}
                                    className="h-3.5 w-3.5 shrink-0 cursor-pointer accent-emerald-400"
                                  />
                                )}
                                <button
                                  type="button"
                                  disabled={!canEdit}
                                  data-shopping-item={item.id}
                                  onClick={() => void toggleItemChecked(item.id)}
                                  className="flex min-w-0 flex-1 items-center gap-2 text-left disabled:cursor-default"
                                >
                                  <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full border border-zinc-600" />
                                  {match && <span className="text-sm">{match.icon}</span>}
                                  <span className="truncate text-sm font-medium text-zinc-100">{item.name}</span>
                                  {item.createdByName && (
                                    <span className="shrink-0 text-[11px] text-zinc-500">
                                      · {item.createdByName}
                                    </span>
                                  )}
                                  {item.quantity && (
                                    <span className="rounded-[2px] border border-zinc-800 bg-zinc-900 px-1.5 py-0.5 font-mono text-[10px] text-zinc-400">
                                      {item.quantity}
                                    </span>
                                  )}
                                </button>
                                {canEdit && (
                                  <div className="flex items-center gap-1">
                                    {!otherListUuid && (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setEditingItemId(item.id);
                                          setEditName(item.name);
                                          setEditQty(item.quantity ?? '');
                                          setEditCat(item.category);
                                        }}
                                        className="p-1 text-zinc-500 hover:text-amber-400"
                                      >
                                        <Edit3 className="h-3.5 w-3.5" />
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      onClick={() => void deleteItem(item.id)}
                                      className="p-1 text-zinc-500 hover:text-rose-400"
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
                  </div>
                );
              })}

              {/* Checked / Completed Items */}
              {checkedItems.length > 0 && (
                <div className="space-y-1.5 pt-2">
                  <div className="flex items-center justify-between border-b border-zinc-800/80 pb-1">
                    <span className="text-[11px] font-semibold tracking-wider text-zinc-500 uppercase">
                      ✓ {lang === 'de' ? 'Im Einkaufswagen / Erledigt' : 'Checked Off'} ({checkedItems.length})
                    </span>
                  </div>
                  <div className="space-y-1">
                    {checkedItems.map((item) => (
                      <div
                        key={item.id}
                        className="flex items-center justify-between gap-2 rounded-[2px] border border-zinc-800/60 bg-zinc-950/35 px-3 py-1.5 opacity-60"
                      >
                        <button
                          type="button"
                          disabled={!canEdit}
                          onClick={() => void toggleItemChecked(item.id)}
                          className="flex min-w-0 flex-1 items-center gap-2 text-left disabled:cursor-default"
                        >
                          <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full border border-emerald-400 bg-emerald-400 text-zinc-950">
                            <Check className="h-2.5 w-2.5" />
                          </span>
                          <span className="truncate text-xs text-zinc-400 line-through">{item.name}</span>
                          {item.quantity && (
                            <span className="font-mono text-[10px] text-zinc-500">{item.quantity}</span>
                          )}
                        </button>
                        {canEdit && (
                          <button
                            type="button"
                            onClick={() => void deleteItem(item.id)}
                            className="p-1 text-zinc-600 hover:text-rose-400"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
              {/* Purchased / Household Stock (Inventory booked from Bring! & OneHome check-offs) */}
              {!otherListUuid && (hub.inventory ?? []).length > 0 && (
                <div className="space-y-1.5 pt-3">
                  <div className="flex items-center justify-between border-b border-emerald-500/25 pb-1">
                    <span className="text-[11px] font-semibold tracking-wider text-emerald-400 uppercase">
                      {lang === 'de' ? 'Eingekauft / Bestand' : 'Purchased / Stock'} ({(hub.inventory ?? []).length})
                    </span>
                    {canEdit && (
                      <button
                        type="button"
                        onClick={() => void onSaveHub({ inventory: [] })}
                        className="text-[10px] text-zinc-500 hover:text-rose-400"
                      >
                        {lang === 'de' ? 'Leeren' : 'Clear'}
                      </button>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {(hub.inventory ?? []).slice(0, 24).map((inv) => (
                      <span
                        key={inv.id}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/25 bg-emerald-500/10 px-2.5 py-1 text-[11px] text-emerald-200"
                      >
                        <span>{inv.name}</span>
                        {inv.quantity && (
                          <span className="font-mono text-[10px] text-emerald-300/70">{inv.quantity}</span>
                        )}
                        {inv.purchasedByName && (
                          <span className="text-[10px] text-emerald-300/60">· {inv.purchasedByName}</span>
                        )}
                        {canEdit && (
                          <button
                            type="button"
                            onClick={() =>
                              void onSaveHub({
                                inventory: (hub.inventory ?? []).filter((x) => x.id !== inv.id),
                              })
                            }
                            className="ml-0.5 text-emerald-400/60 hover:text-rose-300"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        )}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </section>

      {/* ── RIGHT (5 COLS): INTERACTIVE FOOD CATALOG + MEAL/RECIPE IMPORT ──── */}
      <aside className={`${cardShell} flex flex-col overflow-hidden xl:col-span-5`}>
        {/* Sidebar Switcher */}
        <div className="flex items-center border-b border-zinc-800 bg-zinc-950">
          <button
            type="button"
            onClick={() => setSideTab('catalog')}
            className={`flex flex-1 items-center justify-center gap-1.5 border-r border-zinc-800 px-3 py-3 text-xs font-semibold transition ${
              sideTab === 'catalog'
                ? 'border-b-2 border-b-amber-400 bg-zinc-900 text-amber-400'
                : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <ShoppingBag className="h-3.5 w-3.5" />
            <span>{lang === 'de' ? 'Lebensmittelkatalog' : 'Food Catalog'}</span>
          </button>
          <button
            type="button"
            onClick={() => setSideTab('sources')}
            className={`flex flex-1 items-center justify-center gap-1.5 px-3 py-3 text-xs font-semibold transition ${
              sideTab === 'sources'
                ? 'border-b-2 border-b-amber-400 bg-zinc-900 text-amber-400'
                : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <BookOpen className="h-3.5 w-3.5" />
            <span>
              {lang === 'de' ? 'Wochenplan & Rezepte' : 'Meals & Recipes'} ({weekMealSources.length + savedRecipes.length})
            </span>
          </button>
        </div>

        {sideTab === 'catalog' ? (
          <div className="flex flex-1 flex-col gap-3 p-4">
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
              <input
                type="text"
                value={catalogSearch}
                onChange={(e) => setCatalogSearch(e.target.value)}
                placeholder={lang === 'de' ? 'Katalog durchsuchen (z. B. Käse, Obst, Zewa)…' : 'Search catalog…'}
                className={`w-full border py-2 pr-8 pl-8 text-xs text-white focus:outline-none ${
                  isSwiss
                    ? 'rounded-[2px] border-zinc-800 bg-zinc-950 focus:border-amber-400'
                    : 'rounded-xl border-slate-800 bg-slate-950 focus:border-cyan-500'
                }`}
              />
              {catalogSearch && (
                <button
                  type="button"
                  onClick={() => setCatalogSearch('')}
                  className="absolute top-1/2 right-2.5 -translate-y-1/2 text-zinc-500 hover:text-white"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            {/* Category Filter Chips */}
            {!catalogSearch && (
              <div className="flex flex-wrap gap-1">
                <button
                  type="button"
                  onClick={() => setCatalogCategory('POPULAR')}
                  className={`inline-flex items-center gap-1 border px-2 py-1 text-[10px] font-semibold transition ${
                    isSwiss ? 'rounded-[2px]' : 'rounded-lg'
                  } ${
                    catalogCategory === 'POPULAR'
                      ? 'border-amber-400/60 bg-amber-400/15 text-amber-300'
                      : 'border-zinc-800 bg-zinc-950 text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  <Sparkles className="h-2.5 w-2.5" />
                  {lang === 'de' ? 'Beliebt' : 'Popular'}
                </button>
                <button
                  type="button"
                  onClick={() => setCatalogCategory('ALL')}
                  className={`border px-2 py-1 text-[10px] font-semibold transition ${
                    isSwiss ? 'rounded-[2px]' : 'rounded-lg'
                  } ${
                    catalogCategory === 'ALL'
                      ? 'border-amber-400/60 bg-amber-400/15 text-amber-300'
                      : 'border-zinc-800 bg-zinc-950 text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {lang === 'de' ? 'Alle' : 'All'}
                </button>
                {SHOPPING_CATEGORIES.filter((c) => c.id !== 'Other').map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setCatalogCategory(c.id)}
                    className={`border px-2 py-1 text-[10px] font-medium transition ${
                      isSwiss ? 'rounded-[2px]' : 'rounded-lg'
                    } ${
                      catalogCategory === c.id
                        ? 'border-amber-400/60 bg-amber-400/15 text-amber-300'
                        : 'border-zinc-800 bg-zinc-950 text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    {c.icon} {lang === 'de' ? c.labelDe.split(' ')[0] : c.labelEn.split(' ')[0]}
                  </button>
                ))}
              </div>
            )}

            {canSuggest && (
              <p className="text-[11px] text-amber-300">
                {lang === 'de'
                  ? 'Tippe auf einen Artikel, um ihn deinen Eltern vorzuschlagen.'
                  : 'Tap an item to suggest it to your parents.'}
              </p>
            )}

            {/* Bring!-Style 1-Click Tile Grid */}
            <div className="grid max-h-[540px] grid-cols-2 gap-1.5 overflow-y-auto pr-1 sm:grid-cols-3">
              {filteredCatalog.map((item) => {
                const label = lang === 'de' ? item.nameDe : item.nameEn;
                const onList = activeNamesLower.has(label.toLowerCase());
                const learnedId = item.id.startsWith('learned-') ? item.id.slice('learned-'.length) : null;
                return (
                  <div
                    key={item.id}
                    data-catalog-tile={item.id}
                    aria-disabled={(!canEdit && !canSuggest) || undefined}
                    className={`group relative flex flex-col items-start justify-between border p-2.5 text-left transition ${
                      isSwiss ? 'rounded-[2px]' : 'rounded-2xl'
                    } ${
                      onList
                        ? 'border-emerald-400/60 bg-emerald-400/15 text-emerald-200'
                        : !canEdit && !canSuggest
                          ? isSwiss
                            ? 'border-zinc-800 bg-zinc-950/80 text-zinc-400'
                            : 'border-slate-800 bg-slate-950/70 text-slate-400'
                          : isSwiss
                            ? 'border-zinc-800 bg-zinc-950/80 text-zinc-200 hover:border-amber-400/50 hover:bg-zinc-950'
                            : 'border-slate-800 bg-slate-950/70 text-slate-200 hover:border-cyan-500/40'
                    }`}
                  >
                    <button
                      type="button"
                      disabled={!canEdit && !canSuggest}
                      onClick={() => void (canSuggest ? suggestCatalogItem(item) : addCatalogItemToggle(item))}
                      aria-label={
                        canSuggest ? (lang === 'de' ? `„${label}“ vorschlagen` : `Suggest "${label}"`) : undefined
                      }
                      className="flex w-full flex-col items-start text-left disabled:cursor-default"
                    >
                      <div className="flex w-full items-center justify-between">
                        <span className="text-lg leading-none">{item.icon}</span>
                        {onList ? (
                          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                        ) : canEdit ? (
                          <Plus className="h-3 w-3 text-zinc-600 group-hover:text-amber-400" />
                        ) : canSuggest ? (
                          <Plus className="h-3.5 w-3.5 text-amber-400" />
                        ) : null}
                      </div>
                      <div className="mt-2 w-full pr-4">
                        <div className="truncate text-xs font-semibold">{label}</div>
                      </div>
                    </button>
                    {learnedId && canEditInventory && (
                      <button
                        type="button"
                        title={lang === 'de' ? 'Aus Katalog löschen' : 'Delete from catalog'}
                        onClick={async (e) => {
                          e.stopPropagation();
                          const res = await deleteProductCatalogEntryApi(learnedId);
                          if (res.ok && res.entries) setLearnedCatalog(res.entries);
                        }}
                        className="absolute right-1.5 bottom-1.5 rounded p-1 text-zinc-500 opacity-75 transition hover:bg-rose-500/15 hover:text-rose-400 hover:opacity-100"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>

            {filteredCatalog.length === 0 && (
              <div className="py-8 text-center text-xs text-zinc-500">
                {lang === 'de' ? 'Kein passender Artikel im Katalog.' : 'No matching item in catalog.'}
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-4 p-4">
            {/* From This Week's Meal Planner */}
            <div className="space-y-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-white">
                <Calendar className="h-3.5 w-3.5 text-amber-400" />
                <span>{lang === 'de' ? 'Aus dem Wochenplan' : 'From Weekly Meal Plan'}</span>
              </div>
              {weekMealSources.length === 0 ? (
                <p className="text-xs text-zinc-500">
                  {lang === 'de'
                    ? 'Diese Woche sind noch keine Gerichte mit Zutaten geplant.'
                    : 'No meals with ingredients planned this week.'}
                </p>
              ) : (
                <div className="space-y-1.5">
                  {weekMealSources.map((day) => (
                    <div
                      key={day.key}
                      className="flex items-center justify-between gap-2 rounded-[2px] border border-zinc-800 bg-zinc-950 px-3 py-2"
                    >
                      <button
                        type="button"
                        onClick={() => day.recipe && onOpenEditRecipe?.(day.recipe)}
                        disabled={!day.recipe || !onOpenEditRecipe}
                        className="min-w-0 flex-1 text-left disabled:cursor-default"
                      >
                        <div className="text-[11px] font-semibold text-amber-400">{day.dayLabel}</div>
                        <div className="truncate text-xs text-zinc-200 hover:text-cyan-300">
                          {day.mealLabel}
                        </div>
                        <div className="font-mono text-[10px] text-zinc-500">
                          {day.ingredients.length} {t('meals.ingredients')}
                        </div>
                      </button>
                      <div className="flex shrink-0 items-center gap-1">
                        {day.recipe && onOpenEditRecipe && (
                          <button
                            type="button"
                            onClick={() => onOpenEditRecipe(day.recipe!)}
                            title={lang === 'de' ? 'Rezept bearbeiten' : 'Edit recipe'}
                            className="rounded-[2px] border border-zinc-800 bg-zinc-900 p-1.5 text-zinc-400 hover:border-cyan-500/40 hover:text-cyan-300"
                          >
                            <Edit3 className="h-3 w-3" />
                          </button>
                        )}
                        {canEdit && (
                          <button
                            type="button"
                            onClick={() => void addIngredientsBatch(day.ingredients, day.mealLabel)}
                            className="rounded-[2px] border border-emerald-400/40 bg-emerald-400/10 px-2.5 py-1 text-[11px] font-semibold text-emerald-300 hover:bg-emerald-400/20"
                          >
                            + {lang === 'de' ? 'Übernehmen' : 'Add'}
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* From Saved Recipe Book */}
            <div className="space-y-2 border-t border-zinc-800 pt-3">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-white">
                <BookOpen className="h-3.5 w-3.5 text-cyan-400" />
                <span>{lang === 'de' ? 'Aus dem Rezeptbuch' : 'From Recipe Book'}</span>
              </div>
              {savedRecipes.filter((r) => r.ingredients.length > 0).length === 0 ? (
                <p className="text-xs text-zinc-500">
                  {lang === 'de' ? 'Noch keine gespeicherten Rezepte mit Zutaten.' : 'No saved recipes with ingredients.'}
                </p>
              ) : (
                <div className="max-h-72 space-y-1.5 overflow-y-auto pr-1">
                  {savedRecipes
                    .filter((r) => r.ingredients.length > 0)
                    .map((rec, i) => (
                      <div
                        key={rec.id ?? `${rec.title}-${i}`}
                        className="flex items-center justify-between gap-2 rounded-[2px] border border-zinc-800 bg-zinc-950 px-3 py-2"
                      >
                        <button
                          type="button"
                          onClick={() => onOpenEditRecipe?.(rec)}
                          disabled={!onOpenEditRecipe}
                          className="min-w-0 flex-1 text-left disabled:cursor-default"
                        >
                          <div className="truncate text-xs font-semibold text-zinc-100 hover:text-cyan-300">
                            {rec.title}
                          </div>
                          <div className="font-mono text-[10px] text-zinc-500">
                            {rec.ingredients.length} {t('meals.ingredients')}
                          </div>
                        </button>
                        <div className="flex shrink-0 items-center gap-1">
                          {onOpenEditRecipe && (
                            <button
                              type="button"
                              onClick={() => onOpenEditRecipe(rec)}
                              title={lang === 'de' ? 'Rezept bearbeiten' : 'Edit recipe'}
                              className="rounded-[2px] border border-zinc-800 bg-zinc-900 p-1.5 text-zinc-400 hover:border-cyan-500/40 hover:text-cyan-300"
                            >
                              <Edit3 className="h-3 w-3" />
                            </button>
                          )}
                          {canEdit && (
                            <button
                              type="button"
                              onClick={() => void addIngredientsBatch(rec.ingredients, rec.title)}
                              className="rounded-[2px] border border-cyan-400/40 bg-cyan-400/10 px-2.5 py-1 text-[11px] font-semibold text-cyan-300 hover:bg-cyan-400/20"
                            >
                              + {lang === 'de' ? 'Zutaten' : 'Add'}
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                </div>
              )}
            </div>
          </div>
        )}
      </aside>

      {suggestNote && (
        <div
          role={suggestNote.ok ? 'status' : 'alert'}
          className={`pointer-events-none fixed inset-x-3 bottom-24 z-50 mx-auto max-w-sm rounded-[2px] px-4 py-3 text-center text-sm font-semibold text-zinc-950 shadow-2xl ${
            suggestNote.ok ? 'bg-amber-400' : 'bg-rose-400'
          }`}
        >
          {suggestNote.text}
        </div>
      )}

      {/* ── BRING! AUTH & LIST MODAL (Apple ID / Google / Facebook / Email) ── */}
      {showBringModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
        >
          <div
            className={`max-h-[90vh] w-full max-w-xl overflow-y-auto border p-6 ${
              isSwiss
                ? 'rounded-[2px] border-zinc-700 bg-zinc-900'
                : 'rounded-3xl border-slate-700 bg-slate-900 shadow-2xl'
            }`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="text-[10px] font-semibold tracking-wider text-emerald-400 uppercase">
                  Bring! Integration
                </div>
                <h3 className="mt-0.5 text-lg font-bold text-white">
                  {!isAdmin
                    ? lang === 'de'
                      ? 'Bring!-Liste wählen'
                      : 'Choose Bring! list'
                    : lang === 'de'
                      ? 'Mit Bring! anmelden & verbinden'
                      : 'Sign in & Connect Bring!'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowBringModal(false)}
                className="p-1 text-zinc-400 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Provider Selector Buttons */}
            {isAdmin && (
            <div className="mt-4 grid grid-cols-2 gap-1.5 sm:grid-cols-4">
              {(
                [
                  { id: 'apple' as const, label: 'Apple ID', badge: '' },
                  { id: 'google' as const, label: 'Google', badge: 'G' },
                  { id: 'facebook' as const, label: 'Facebook', badge: 'f' },
                  { id: 'email' as const, label: 'E-Mail', badge: '@' },
                ] as const
              ).map((p) => {
                const active = authTab === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => {
                      setAuthTab(p.id);
                      setBringModalMsg(null);
                    }}
                    className={`flex items-center justify-center gap-1.5 border px-3 py-2 text-xs font-semibold transition ${
                      isSwiss ? 'rounded-[2px]' : 'rounded-xl'
                    } ${
                      active
                        ? 'border-emerald-400 bg-emerald-400/15 text-emerald-300'
                        : 'border-zinc-800 bg-zinc-950 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200'
                    }`}
                  >
                    <span className="font-mono text-sm">{p.badge}</span>
                    <span>{p.label}</span>
                  </button>
                );
              })}
            </div>
            )}

            {/* Social Login Guidance (Google / Apple / Facebook) + Collapsible Expert Web-Session Fallback */}
            {isAdmin && (authTab === 'apple' || authTab === 'google' || authTab === 'facebook') && (
              <div className="mt-4 space-y-3 rounded-xl border border-zinc-800 bg-zinc-950 p-4">
                <div className="space-y-2.5 text-xs leading-relaxed text-zinc-300">
                  <p>
                    {lang === 'de'
                      ? 'Für Social-Logins (Google / Apple / Facebook) vergib einmalig in der Bring!-App oder auf web.getbring.com unter „Passwort vergessen / Passwort ändern“ ein eigenes Bring!-Passwort für deine E-Mail-Adresse und melde dich anschließend hier direkt im Tab „@ E-Mail“ an.'
                      : 'For social logins (Google / Apple / Facebook), set a Bring! password once for your email address in the Bring! app or on web.getbring.com under "Forgot password / Change password", then sign in directly here in the "@ E-Mail" tab.'}
                  </p>

                  {authTab === 'apple' && (
                    <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-300">
                      {lang === 'de'
                        ? 'Hinweis bei Apple ID: Nutze die im Bring!-Profil angezeigte E-Mail (bei „E-Mail verbergen“ ist das deine @privaterelay.appleid.com Adresse).'
                        : 'Apple ID note: Use the email shown in your Bring! profile (may be a @privaterelay.appleid.com address).'}
                    </p>
                  )}

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        setAuthTab('email');
                        setShowExpertSession(false);
                        setBringModalMsg(null);
                      }}
                      className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-emerald-400 px-3.5 py-2 text-xs font-semibold text-zinc-950 transition hover:bg-emerald-300"
                    >
                      <span>{lang === 'de' ? 'Zum Tab „@ E-Mail“ wechseln →' : 'Switch to "@ E-Mail" tab →'}</span>
                    </button>
                    <a
                      href="https://web.getbring.com"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs font-medium text-zinc-200 transition hover:border-zinc-500 hover:text-white"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      <span>web.getbring.com</span>
                    </a>
                  </div>
                </div>

                {/* Collapsible Expert Fallback: Web-Session Import */}
                <div className="border-t border-zinc-800/80 pt-3">
                  <button
                    type="button"
                    onClick={() => setShowExpertSession((v) => !v)}
                    className="flex w-full items-center justify-between text-left text-[11px] font-semibold text-zinc-400 transition hover:text-zinc-200"
                  >
                    <span>
                      {lang === 'de'
                        ? 'Experten-Fallback: Web-Session Import (JSON / Bearer-Token)'
                        : 'Expert fallback: Web Session Import (JSON / Bearer token)'}
                    </span>
                    <span className="font-mono text-xs">{showExpertSession ? '−' : '+'}</span>
                  </button>

                  {showExpertSession && (
                    <div className="mt-3 space-y-2.5 text-[11px] leading-relaxed text-zinc-400">
                      <p>
                        {lang === 'de'
                          ? `Direkt mit ${PROVIDER_LABELS[authTab]} auf web.getbring.com anmelden und das Session-JSON (inkl. refresh_token für automatische Erneuerung) einfügen:`
                          : `Sign in directly with ${PROVIDER_LABELS[authTab]} on web.getbring.com and paste the session JSON (incl. refresh_token for auto-refresh):`}
                      </p>
                      <div className="flex flex-wrap items-center gap-2">
                        <a
                          href="https://web.getbring.com"
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-emerald-400/50 bg-emerald-400/15 px-3 py-1.5 text-xs font-semibold text-emerald-300 hover:bg-emerald-400/25"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                          <span>
                            {lang === 'de'
                              ? `web.getbring.com mit ${PROVIDER_LABELS[authTab]} öffnen`
                              : `Open web.getbring.com with ${PROVIDER_LABELS[authTab]}`}
                          </span>
                        </a>
                        <button
                          type="button"
                          onClick={() => {
                            void navigator.clipboard?.writeText(WEB_SESSION_SNIPPET);
                            setCopiedSnippet(true);
                            setTimeout(() => setCopiedSnippet(false), 2000);
                          }}
                          className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 text-[11px] text-zinc-300 hover:text-white"
                        >
                          <ClipboardCopy className="h-3 w-3" />
                          <span>
                            {copiedSnippet
                              ? lang === 'de'
                                ? 'Konsole-Befehl kopiert!'
                                : 'Snippet copied!'
                              : lang === 'de'
                                ? 'DevTools-Snippet kopieren'
                                : 'Copy DevTools snippet'}
                          </span>
                        </button>
                      </div>
                      <p className="text-[10px] text-zinc-500">
                        {lang === 'de'
                          ? 'Nach dem Login auf web.getbring.com: F12 → Konsole → Befehl einfügen & Enter → das kopierte JSON unten einfügen.'
                          : 'After signing in on web.getbring.com: F12 → Console → paste snippet & Enter → paste copied JSON below.'}
                      </p>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Credentials Form OR Session Paste Form */}
            <div className="mt-4 space-y-3">
              {!isAdmin ? null : authTab === 'email' ? (
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-[10px] font-medium tracking-wider text-zinc-400 uppercase">
                      Bring! E-Mail
                    </label>
                    <input
                      type="email"
                      value={loginEmail}
                      onChange={(e) => setLoginEmail(e.target.value)}
                      placeholder="name@example.com"
                      className="min-h-[42px] w-full rounded-[2px] border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs text-white focus:border-emerald-400 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[10px] font-medium tracking-wider text-zinc-400 uppercase">
                      {lang === 'de' ? 'Bring! Passwort' : 'Bring! Password'}
                    </label>
                    <input
                      type="password"
                      value={loginPassword}
                      onChange={(e) => setLoginPassword(e.target.value)}
                      onKeyDown={(e) => e.key === 'Enter' && void handleConnectBring()}
                      placeholder="••••••••••••"
                      className="min-h-[42px] w-full rounded-[2px] border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs text-white focus:border-emerald-400 focus:outline-none"
                    />
                  </div>
                </div>
              ) : (authTab === 'token' || showExpertSession) ? (
                <div className="space-y-2">
                  <label className="block text-[10px] font-medium tracking-wider text-zinc-400 uppercase">
                    {lang === 'de' ? 'Bring! Session JSON oder Bearer-Token' : 'Bring! Session JSON or Bearer Token'}
                  </label>
                  <textarea
                    rows={3}
                    value={sessionPaste}
                    onChange={(e) => setSessionPaste(e.target.value)}
                    placeholder='{"access_token":"eyJ...","refresh_token":"...","uuid":"..."}'
                    className="w-full rounded-[2px] border border-zinc-700 bg-zinc-950 px-3 py-2 font-mono text-[11px] text-zinc-100 focus:border-emerald-400 focus:outline-none"
                  />
                  <input
                    type="text"
                    value={manualUuid}
                    onChange={(e) => setManualUuid(e.target.value)}
                    placeholder={lang === 'de' ? 'User-UUID (optional, wird aus JWT erkannt)' : 'User UUID (optional)'}
                    className="w-full rounded-[2px] border border-zinc-800 bg-zinc-950 px-3 py-1.5 font-mono text-[11px] text-zinc-300"
                  />
                </div>
              ) : null}

              {canPickList && (
                <div>
                  <div className="mb-1 text-[10px] font-medium tracking-wider text-zinc-400 uppercase">
                    {lang === 'de' ? 'Angezeigte Liste (nur für dich)' : 'Displayed list (only for you)'}
                  </div>
                  {listSelect}
                  <p className="mt-1 text-[11px] text-zinc-500">
                    {lang === 'de'
                      ? 'Die Familienliste für alle legst du in den Admin-Einstellungen fest.'
                      : 'Set the household list for everyone in the admin settings.'}
                  </p>
                  {viewList.error && <p className="mt-1 text-[11px] text-rose-300">{viewList.error}</p>}
                </div>
              )}

              {bringModalMsg && (
                <div
                  className={`rounded-[2px] px-3 py-2 text-xs ${
                    bringModalMsg.ok ? 'bg-emerald-500/15 text-emerald-300' : 'bg-rose-500/15 text-rose-300'
                  }`}
                >
                  {bringModalMsg.text}
                </div>
              )}
            </div>

            <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-zinc-800 pt-4">
              {bringConnected && isAdmin ? (
                <button
                  type="button"
                  onClick={() => void handleDisconnectBring()}
                  className="inline-flex items-center gap-1.5 rounded-[2px] border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs font-medium text-rose-300 hover:bg-rose-500/20"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  <span>{lang === 'de' ? 'Trennen' : 'Disconnect'}</span>
                </button>
              ) : (
                <span />
              )}

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowBringModal(false)}
                  className="rounded-[2px] border border-zinc-700 px-3.5 py-2 text-xs text-zinc-300"
                >
                  {lang === 'de' ? 'Schließen' : 'Close'}
                </button>
                {isAdmin && (
                <button
                  type="button"
                  disabled={bringConnecting}
                  onClick={() => void handleConnectBring()}
                  className="inline-flex items-center gap-1.5 rounded-[2px] bg-emerald-400 px-4 py-2 text-xs font-semibold text-zinc-950 hover:bg-emerald-300 disabled:opacity-50"
                >
                  {bringConnecting ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <KeyRound className="h-3.5 w-3.5" />
                  )}
                  <span>{lang === 'de' ? 'Verbinden & Listen laden' : 'Connect & Load Lists'}</span>
                </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
