import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChefHat,
  Clock,
  Minus,
  Package,
  Plus,
  Search,
  ShoppingCart,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type {
  InventoryBaseUnit,
  InventoryLocation,
  InventoryShelfLifeClass,
  InventoryTrackingMode,
  InventoryUnit,
  MealRecipe,
  PantryItem,
  ProductCatalogEntry,
} from '@shared/types';
import {
  cookRecipeDeductInventoryApi,
  createInventoryItemApi,
  deleteInventoryItemApi,
  deleteProductCatalogEntryApi,
  fetchProductCatalogApi,
  importKitchenBasicsApi,
  updateInventoryItemApi,
  updateProductCatalogEntryApi,
} from '../api';
import { useI18n } from '../i18n';

interface InventoryViewProps {
  items: PantryItem[];
  savedRecipes?: MealRecipe[];
  onItemsChanged: (next: PantryItem[]) => void;
  onAddMissingToShopping?: (items: Array<{ name: string; quantity?: string }>) => Promise<void>;
}

const LOCATIONS: InventoryLocation[] = [
  'Kühlschrank',
  'Gefrierfach',
  'Vorratsschrank',
  'Gewürze & Basics',
];

const BASE_UNITS: InventoryBaseUnit[] = ['g', 'kg', 'ml', 'l', 'Stk.'];
const PACKAGE_UNITS: InventoryUnit[] = [
  'Packung',
  'Sack',
  'Netz',
  'Beutel',
  'Dose',
  'Glas',
  'Flasche',
  'Bund',
  'Kasten',
];
const UNITS: InventoryUnit[] = [...BASE_UNITS, ...PACKAGE_UNITS];

function isPkgUnit(u?: string): boolean {
  return Boolean(u && (PACKAGE_UNITS as string[]).includes(u));
}

const SHELF_CLASSES: Array<{
  id: InventoryShelfLifeClass;
  de: string;
  en: string;
  yellowDays: number;
  redDays: number;
}> = [
  { id: 'fresh_5d', de: 'Frischware (5 Tage)', en: 'Fresh (5 days)', yellowDays: 3, redDays: 5 },
  { id: 'chilled_14d', de: 'Kühlware (14 Tage)', en: 'Chilled (14 days)', yellowDays: 10, redDays: 14 },
  { id: 'eggs_28d', de: 'Eier & Länger-Frisch (28 Tage)', en: 'Eggs & Long-Fresh (28 days)', yellowDays: 21, redDays: 28 },
  { id: 'stable', de: 'Haltbar & Tiefkühl (kein Timer)', en: 'Shelf-stable / Frozen', yellowDays: 0, redDays: 0 },
];

export type FreshnessStatus = 'none' | 'green' | 'yellow' | 'red';

export function computeFreshness(item: PantryItem): { status: FreshnessStatus; ageDays: number } {
  const hasStock = item.trackingMode === 'staple' ? item.inStock : item.quantity > 0;
  if (!hasStock || item.shelfLifeClass === 'stable') return { status: 'none', ageDays: 0 };
  const cls = SHELF_CLASSES.find((c) => c.id === item.shelfLifeClass);
  if (!cls || cls.redDays <= 0) return { status: 'none', ageDays: 0 };
  const ms = Date.now() - (Date.parse(item.lastPurchasedAt) || Date.now());
  const ageDays = Math.max(0, Math.floor(ms / 86_400_000));
  if (ageDays >= cls.redDays) return { status: 'red', ageDays };
  if (ageDays >= cls.yellowDays) return { status: 'yellow', ageDays };
  return { status: 'green', ageDays };
}

function normalizeKey(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[ä]/g, 'ae')
    .replace(/[ö]/g, 'oe')
    .replace(/[ü]/g, 'ue')
    .replace(/[ß]/g, 'ss')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function normUnit(u: InventoryUnit): InventoryUnit {
  return u === 'Stück' ? 'Stk.' : u;
}

function convertUnits(qty: number, from: InventoryUnit, to: InventoryUnit): number | null {
  const f = normUnit(from);
  const t = normUnit(to);
  if (f === t) return qty;
  if (f === 'g' && t === 'kg') return qty / 1000;
  if (f === 'kg' && t === 'g') return qty * 1000;
  if (f === 'ml' && t === 'l') return qty / 1000;
  if (f === 'l' && t === 'ml') return qty * 1000;
  return null;
}

function parseIngredient(line: string): {
  qty: number | null;
  unit: InventoryUnit | null;
  name: string;
  key: string;
} {
  const cleaned = line.trim().replace(/\s+/g, ' ');
  const m = cleaned.match(
    /^(\d+(?:[.,]\d+)?)\s*(kg|g|gr|ml|l|liter|stück|stk\.?|packung|packungen|pck\.?|pkg\.?|sack|säcke|netz|netze|beutel|dose|dosen|glas|gläser|flasche|flaschen|bund|kasten|becher|el|tl|prise|prisen)?\s+(.+)$/i
  );
  if (!m) return { qty: null, unit: null, name: cleaned, key: normalizeKey(cleaned) };
  const qty = parseFloat(m[1].replace(',', '.'));
  const uRaw = (m[2] ?? '').toLowerCase();
  const rest = m[3].trim();
  let unit: InventoryUnit | null = 'Stk.';
  if (uRaw === 'kg') unit = 'kg';
  else if (uRaw === 'g' || uRaw === 'gr') unit = 'g';
  else if (uRaw === 'ml') unit = 'ml';
  else if (uRaw === 'l' || uRaw === 'liter') unit = 'l';
  else if (/^(pack|pck|pkg|becher)/.test(uRaw)) unit = 'Packung';
  else if (/^sack|säck/.test(uRaw)) unit = 'Sack';
  else if (/^netz/.test(uRaw)) unit = 'Netz';
  else if (/^beutel/.test(uRaw)) unit = 'Beutel';
  else if (/^dose/.test(uRaw)) unit = 'Dose';
  else if (/^glas|gläs/.test(uRaw)) unit = 'Glas';
  else if (/^flasch/.test(uRaw)) unit = 'Flasche';
  else if (/^bund/.test(uRaw)) unit = 'Bund';
  else if (/^kasten/.test(uRaw)) unit = 'Kasten';
  else if (/^(el|tl|prise)/.test(uRaw)) unit = null;
  return { qty: Number.isFinite(qty) ? qty : null, unit, name: rest, key: normalizeKey(rest) };
}

export function evaluateRecipeMatch(
  ingredients: string[],
  pantry: PantryItem[],
  portionFactor: number
): {
  status: 'complete' | 'partial' | 'missing';
  matchedCount: number;
  totalCount: number;
  missing: Array<{ name: string; quantity?: string }>;
} {
  const missing: Array<{ name: string; quantity?: string }> = [];
  let matchedCount = 0;

  for (const raw of ingredients) {
    const parsed = parseIngredient(raw);
    if (!parsed.key) continue;
    const hit = pantry.find(
      (p) =>
        p.normalizedKey === parsed.key ||
        parsed.key.includes(p.normalizedKey) ||
        p.normalizedKey.includes(parsed.key)
    );
    if (!hit) {
      missing.push({
        name: parsed.name,
        quantity: parsed.qty && parsed.unit ? `${Math.round(parsed.qty * portionFactor * 10) / 10} ${parsed.unit}` : undefined,
      });
      continue;
    }
    if (hit.trackingMode === 'staple') {
      if (hit.inStock) matchedCount += 1;
      else missing.push({ name: parsed.name });
      continue;
    }
    const needQty = (parsed.qty ?? 1) * portionFactor;
    const needUnit = parsed.unit ?? hit.unit;
    const conv = convertUnits(needQty, needUnit, hit.unit);
    const required = conv !== null ? conv : needQty;
    if (hit.quantity >= required - 0.001) {
      matchedCount += 1;
    } else {
      const diff = Math.max(0.1, Math.round((required - hit.quantity) * 10) / 10);
      missing.push({ name: hit.name, quantity: `${diff} ${hit.unit}` });
    }
  }

  const totalCount = ingredients.filter((i) => i.trim()).length;
  const status =
    totalCount === 0 || matchedCount === totalCount
      ? 'complete'
      : matchedCount > 0
        ? 'partial'
        : 'missing';
  return { status, matchedCount, totalCount, missing };
}

export function InventoryView({
  items,
  savedRecipes = [],
  onItemsChanged,
  onAddMissingToShopping,
}: InventoryViewProps) {
  const { lang } = useI18n();
  const [filter, setFilter] = useState<string>('all');
  const [query, setQuery] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [importingBasics, setImportingBasics] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  // Add / Edit modal state
  const [editorOpen, setEditorOpen] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [trackingMode, setTrackingMode] = useState<InventoryTrackingMode>('quantity');
  const [quantity, setQuantity] = useState('1');
  const [unit, setUnit] = useState<InventoryUnit>('Stk.');
  const [inStock, setInStock] = useState(true);
  const [location, setLocation] = useState<InventoryLocation>('Kühlschrank');
  const [shelfLifeClass, setShelfLifeClass] = useState<InventoryShelfLifeClass>('chilled_14d');
  const [minQuantity, setMinQuantity] = useState('');

  // Recipe cooking state
  const [recipePortions, setRecipePortions] = useState<Record<string, number>>({});
  const [cookingId, setCookingId] = useState<string | null>(null);

  // Self-learning Product Catalog state (calm collapsible section)
  const [catalogEntries, setCatalogEntries] = useState<ProductCatalogEntry[]>([]);
  const [showCatalog, setShowCatalog] = useState(false);

  useEffect(() => {
    void fetchProductCatalogApi().then(setCatalogEntries);
  }, [items.length]);

  const enriched = useMemo(
    () => items.map((item) => ({ item, freshness: computeFreshness(item) })),
    [items]
  );

  const redCount = useMemo(
    () => enriched.filter((x) => x.freshness.status === 'red').length,
    [enriched]
  );
  const yellowCount = useMemo(
    () => enriched.filter((x) => x.freshness.status === 'yellow').length,
    [enriched]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return enriched
      .filter(({ item, freshness }) => {
        if (q && !item.name.toLowerCase().includes(q)) return false;
        if (filter === 'red') return freshness.status === 'red';
        if (filter === 'warn') return freshness.status === 'red' || freshness.status === 'yellow';
        if (filter === 'empty') {
          return item.trackingMode === 'staple' ? !item.inStock : item.quantity <= 0;
        }
        if (LOCATIONS.includes(filter as InventoryLocation)) {
          return item.location === filter;
        }
        return true;
      })
      .sort((a, b) => {
        const rank = (s: FreshnessStatus) => (s === 'red' ? 0 : s === 'yellow' ? 1 : s === 'green' ? 2 : 3);
        const diff = rank(a.freshness.status) - rank(b.freshness.status);
        if (diff !== 0) return diff;
        return a.item.name.localeCompare(b.item.name);
      });
  }, [enriched, filter, query]);

  const showToast = (msg: string) => {
    setFeedback(msg);
    setTimeout(() => setFeedback(null), 2800);
  };

  const openCreate = () => {
    setEditId(null);
    setName('');
    setTrackingMode('quantity');
    setQuantity('1');
    setUnit('Stk.');
    setInStock(true);
    setLocation('Kühlschrank');
    setShelfLifeClass('chilled_14d');
    setMinQuantity('');
    setEditorOpen(true);
  };

  const openEdit = (item: PantryItem) => {
    setEditId(item.id);
    setName(item.name);
    setTrackingMode(item.trackingMode);
    setQuantity(String(item.quantity));
    setUnit(item.unit);
    setInStock(item.inStock);
    setLocation(item.location);
    setShelfLifeClass(item.shelfLifeClass);
    setMinQuantity(item.minQuantity !== undefined ? String(item.minQuantity) : '');
    setEditorOpen(true);
  };

  const handleSaveForm = async () => {
    const trimmed = name.trim();
    if (!trimmed) return;
    const payload: Partial<PantryItem> = {
      name: trimmed,
      trackingMode,
      quantity: trackingMode === 'staple' ? 0 : Math.max(0, parseFloat(quantity.replace(',', '.')) || 0),
      unit,
      inStock: trackingMode === 'staple' ? inStock : (parseFloat(quantity.replace(',', '.')) || 0) > 0,
      location,
      shelfLifeClass,
      ...(minQuantity.trim() !== '' ? { minQuantity: Math.max(0, parseFloat(minQuantity.replace(',', '.')) || 0) } : {}),
    };
    const res = editId
      ? await updateInventoryItemApi(editId, payload)
      : await createInventoryItemApi(payload);
    if (res.ok && res.items) {
      onItemsChanged(res.items);
      setEditorOpen(false);
    }
  };

  const stepForUnit = (u: InventoryUnit) => (u === 'g' || u === 'ml' ? 50 : u === 'kg' || u === 'l' ? 0.5 : 1);

  const adjustQuantity = async (item: PantryItem, delta: number) => {
    setBusyId(item.id);
    try {
      const nextQty = Math.max(0, Math.round((item.quantity + delta) * 100) / 100);
      const res = await updateInventoryItemApi(item.id, { quantity: nextQty, inStock: nextQty > 0 });
      if (res.ok && res.items) onItemsChanged(res.items);
    } finally {
      setBusyId(null);
    }
  };

  const toggleStapleStock = async (item: PantryItem) => {
    setBusyId(item.id);
    try {
      const next = !item.inStock;
      const res = await updateInventoryItemApi(item.id, {
        inStock: next,
        ...(next ? { lastPurchasedAt: new Date().toISOString() } : {}),
      });
      if (res.ok && res.items) onItemsChanged(res.items);
    } finally {
      setBusyId(null);
    }
  };

  const handleExtend7Days = async (item: PantryItem) => {
    setBusyId(item.id);
    try {
      const res = await updateInventoryItemApi(item.id, { extendDays: 7 });
      if (res.ok && res.items) {
        onItemsChanged(res.items);
        showToast(lang === 'de' ? `„${item.name}“ um 7 Tage verlängert.` : `Extended "${item.name}" by 7 days.`);
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleMarkEmpty = async (item: PantryItem) => {
    setBusyId(item.id);
    try {
      const res = await updateInventoryItemApi(item.id, { quantity: 0, inStock: false });
      if (res.ok && res.items) onItemsChanged(res.items);
    } finally {
      setBusyId(null);
    }
  };

  const handleImportBasics = async () => {
    setImportingBasics(true);
    try {
      const res = await importKitchenBasicsApi();
      if (res.ok && res.items) {
        onItemsChanged(res.items);
        showToast(
          lang === 'de'
            ? `${res.addedCount ?? 0} Küchen-Basics importiert.`
            : `Imported ${res.addedCount ?? 0} kitchen basics.`
        );
      }
    } finally {
      setImportingBasics(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Calm Header Bar with Compact Dropdown Filter */}
      <section className="np-card flex flex-wrap items-center justify-between gap-3 rounded-3xl p-4 sm:p-5">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-emerald-500/15 text-emerald-400">
            <Package className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-base font-bold text-white">
              {lang === 'de' ? 'Warenbestand & Vorrat' : 'Pantry & Household Stock'}
            </h2>
            <p className="text-xs text-slate-400">
              {items.length} {lang === 'de' ? 'Artikel' : 'items'}
              {redCount > 0 && (
                <span className="ml-2 text-rose-400">
                  · {redCount} {lang === 'de' ? 'bald verbrauchen' : 'use soon'}
                </span>
              )}
              {yellowCount > 0 && (
                <span className="ml-2 text-amber-300">
                  · {yellowCount} {lang === 'de' ? 'prüfen' : 'check'}
                </span>
              )}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Calm Location / Status Dropdown (no chip clouds) */}
          <select
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            aria-label={lang === 'de' ? 'Filter' : 'Filter'}
            className="min-h-[40px] rounded-xl border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs font-medium text-slate-200 focus:border-cyan-500 focus:outline-none"
          >
            <option value="all">{lang === 'de' ? 'Alle Lagerorte' : 'All locations'}</option>
            <option value="red">
              {lang === 'de' ? `Bald verbrauchen / Rot (${redCount})` : `Use soon / Red (${redCount})`}
            </option>
            <option value="warn">
              {lang === 'de' ? `Ampel Gelb & Rot (${redCount + yellowCount})` : `Yellow & Red (${redCount + yellowCount})`}
            </option>
            <option value="empty">{lang === 'de' ? 'Leer / Aufgebraucht' : 'Empty / Out of stock'}</option>
            {LOCATIONS.map((loc) => (
              <option key={loc} value={loc}>
                {loc}
              </option>
            ))}
          </select>

          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={lang === 'de' ? 'Suchen…' : 'Search…'}
              className="min-h-[40px] w-36 rounded-xl border border-slate-700 bg-slate-950 pl-8 pr-3 text-xs text-white focus:border-cyan-500 focus:outline-none sm:w-44"
            />
          </div>

          <button
            type="button"
            disabled={importingBasics}
            onClick={() => void handleImportBasics()}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-3 py-1.5 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/20 disabled:opacity-50"
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span>{lang === 'de' ? 'Küchen-Basics importieren' : 'Import Kitchen Basics'}</span>
          </button>

          <button
            type="button"
            onClick={openCreate}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-cyan-500 px-3.5 py-1.5 text-xs font-bold text-slate-950 hover:bg-cyan-400"
          >
            <Plus className="h-4 w-4" />
            <span>{lang === 'de' ? 'Artikel' : 'Add Item'}</span>
          </button>
        </div>
      </section>

      {feedback && (
        <div className="rounded-2xl border border-emerald-500/35 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-200">
          {feedback}
        </div>
      )}

      {/* Empty State with 1-Click Basics Import */}
      {items.length === 0 ? (
        <div className="np-card flex flex-col items-center justify-center gap-3 rounded-3xl border border-dashed border-slate-700 p-10 text-center">
          <Package className="h-9 w-9 text-slate-500" />
          <p className="text-sm font-semibold text-white">
            {lang === 'de' ? 'Dein Warenbestand ist noch leer.' : 'Your pantry stock is empty.'}
          </p>
          <p className="max-w-md text-xs text-slate-400">
            {lang === 'de'
              ? 'Importiere mit einem Klick typische Küchen-Basics (Salz, Pfeffer, Öl, Mehl, Nudeln, Eier, Milch…) oder hake Artikel auf der Einkaufsliste / in Bring! ab.'
              : 'Import typical kitchen basics with one click or check off items on your shopping list / Bring!.'}
          </p>
          <button
            type="button"
            disabled={importingBasics}
            onClick={() => void handleImportBasics()}
            className="mt-1 inline-flex min-h-[44px] items-center gap-2 rounded-2xl bg-emerald-500 px-5 py-2.5 text-xs font-bold text-slate-950 hover:bg-emerald-400"
          >
            <Sparkles className="h-4 w-4" />
            <span>{lang === 'de' ? 'Küchen-Basics importieren' : 'Import Kitchen Basics'}</span>
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
          {filtered.map(({ item, freshness }) => {
            const isEmpty = item.trackingMode === 'staple' ? !item.inStock : item.quantity <= 0;
            const isBusy = busyId === item.id;
            return (
              <div
                key={item.id}
                className={`np-card flex flex-col justify-between gap-2.5 rounded-2xl border p-3.5 transition ${
                  freshness.status === 'red'
                    ? 'border-rose-500/45 bg-rose-500/5'
                    : freshness.status === 'yellow'
                      ? 'border-amber-500/35 bg-amber-500/5'
                      : isEmpty
                        ? 'border-slate-800/70 opacity-65'
                        : 'border-slate-800'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => openEdit(item)}
                    className="min-w-0 flex-1 text-left"
                  >
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="truncate text-sm font-semibold text-white">{item.name}</span>
                      {item.createdByName && (
                        <span className="text-[11px] text-slate-500">· {item.createdByName}</span>
                      )}
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-slate-400">
                      <span>{item.location}</span>
                      {freshness.status !== 'none' && (
                        <span
                          className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${
                            freshness.status === 'red'
                              ? 'bg-rose-500/20 text-rose-300'
                              : freshness.status === 'yellow'
                                ? 'bg-amber-500/20 text-amber-300'
                                : 'bg-emerald-500/15 text-emerald-300'
                          }`}
                        >
                          <Clock className="h-2.5 w-2.5" />
                          {freshness.ageDays}d
                        </span>
                      )}
                    </div>
                  </button>

                  {/* Right Controls: +/- for Quantity OR Da/Leer for Staple */}
                  <div className="flex shrink-0 items-center gap-1.5">
                    {item.trackingMode === 'staple' ? (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void toggleStapleStock(item)}
                        className={`min-h-[36px] rounded-xl border px-3 py-1 text-xs font-semibold transition ${
                          item.inStock
                            ? 'border-emerald-500/45 bg-emerald-500/15 text-emerald-200'
                            : 'border-slate-700 bg-slate-900 text-slate-400'
                        }`}
                      >
                        {item.inStock
                          ? lang === 'de'
                            ? 'Da'
                            : 'In Stock'
                          : lang === 'de'
                            ? 'Leer'
                            : 'Empty'}
                      </button>
                    ) : (
                      <div className="inline-flex items-center gap-1 rounded-xl border border-slate-800 bg-slate-950 p-0.5">
                        <button
                          type="button"
                          disabled={isBusy || item.quantity <= 0}
                          onClick={() => void adjustQuantity(item, -stepForUnit(item.unit))}
                          className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-300 hover:bg-slate-800 disabled:opacity-40"
                          aria-label="-"
                        >
                          <Minus className="h-3.5 w-3.5" />
                        </button>
                        <span className="min-w-[60px] text-center font-mono text-xs font-semibold text-white tabular-nums">
                          {item.quantity} {item.unit}
                        </span>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void adjustQuantity(item, stepForUnit(item.unit))}
                          className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-300 hover:bg-slate-800"
                          aria-label="+"
                        >
                          <Plus className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    )}
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={async () => {
                        const res = await deleteInventoryItemApi(item.id);
                        if (res.ok && res.items) onItemsChanged(res.items);
                      }}
                      className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-rose-500/10 hover:text-rose-400"
                      aria-label={lang === 'de' ? 'Löschen' : 'Delete'}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                {/* 1-Click Freshness Recovery Actions on Red Items */}
                {freshness.status === 'red' && (
                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-rose-500/20 pt-2">
                    <span className="inline-flex items-center gap-1 text-[11px] font-medium text-rose-300">
                      <AlertTriangle className="h-3.5 w-3.5" />
                      {lang === 'de' ? 'Bald verbrauchen / prüfen' : 'Use soon / check'}
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleMarkEmpty(item)}
                        className="rounded-lg border border-rose-500/40 bg-rose-500/15 px-2.5 py-1 text-[11px] font-semibold text-rose-200 hover:bg-rose-500/25"
                      >
                        {lang === 'de' ? 'Aufgebraucht (0)' : 'Used up (0)'}
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleExtend7Days(item)}
                        className="rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1 text-[11px] font-semibold text-emerald-200 hover:bg-emerald-500/25"
                      >
                        {lang === 'de' ? 'Noch gut (+7 Tage)' : 'Still good (+7d)'}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Recipe Match & Proportional Cooking Deduction */}
      {savedRecipes.length > 0 && (
        <section className="np-card space-y-3 rounded-3xl p-4 sm:p-5">
          <div className="flex items-center gap-2">
            <ChefHat className="h-4 w-4 text-cyan-400" />
            <h3 className="text-sm font-bold text-white">
              {lang === 'de' ? 'Rezept-Abgleich & Kochen' : 'Recipe Check & Cooking'}
            </h3>
          </div>
          <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
            {savedRecipes.map((rec, idx) => {
              const recKey = rec.id || `rec-${idx}`;
              const baseServings = Math.max(1, parseInt(rec.servings ?? '2', 10) || 2);
              const chosenPortions = recipePortions[recKey] ?? baseServings;
              const factor = chosenPortions / baseServings;
              const match = evaluateRecipeMatch(rec.ingredients ?? [], items, factor);

              return (
                <div
                  key={recKey}
                  className="flex flex-col justify-between gap-2.5 rounded-2xl border border-slate-800 bg-slate-950/60 p-3.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="truncate text-sm font-semibold text-white">{rec.title}</div>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5">
                        <span
                          className={`rounded-md px-2 py-0.5 text-[10px] font-semibold ${
                            match.status === 'complete'
                              ? 'bg-emerald-500/20 text-emerald-300'
                              : match.status === 'partial'
                                ? 'bg-amber-500/20 text-amber-300'
                                : 'bg-rose-500/20 text-rose-300'
                          }`}
                        >
                          {match.status === 'complete'
                            ? lang === 'de'
                              ? 'Komplett da'
                              : 'All in stock'
                            : match.status === 'partial'
                              ? lang === 'de'
                                ? `Teilweise da (${match.matchedCount}/${match.totalCount})`
                                : `Partial (${match.matchedCount}/${match.totalCount})`
                              : lang === 'de'
                                ? 'Fehlt'
                                : 'Missing'}
                        </span>
                      </div>
                    </div>

                    <select
                      value={chosenPortions}
                      onChange={(e) =>
                        setRecipePortions((prev) => ({ ...prev, [recKey]: Number(e.target.value) }))
                      }
                      aria-label={lang === 'de' ? 'Portionen' : 'Portions'}
                      className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-slate-200"
                    >
                      {[1, 2, 3, 4, 6, 8].map((p) => (
                        <option key={p} value={p}>
                          {p} {lang === 'de' ? 'Port.' : 'serv.'}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="flex flex-wrap items-center justify-end gap-2">
                    {match.missing.length > 0 && onAddMissingToShopping && (
                      <button
                        type="button"
                        onClick={async () => {
                          await onAddMissingToShopping(match.missing);
                          showToast(
                            lang === 'de'
                              ? `${match.missing.length} fehlende Zutat(en) auf die Einkaufsliste gesetzt.`
                              : `Added ${match.missing.length} missing ingredient(s) to shopping list.`
                          );
                        }}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-amber-500/35 bg-amber-500/10 px-2.5 py-1.5 text-[11px] font-semibold text-amber-200 hover:bg-amber-500/20"
                      >
                        <ShoppingCart className="h-3.5 w-3.5" />
                        <span>
                          {lang === 'de'
                            ? `Fehlende (${match.missing.length}) auf Liste`
                            : `Add missing (${match.missing.length})`}
                        </span>
                      </button>
                    )}

                    <button
                      type="button"
                      disabled={cookingId === recKey}
                      onClick={async () => {
                        setCookingId(recKey);
                        try {
                          const res = await cookRecipeDeductInventoryApi(rec.ingredients ?? [], factor);
                          if (res.ok && res.items) {
                            onItemsChanged(res.items);
                            showToast(
                              lang === 'de'
                                ? `Gekocht (${chosenPortions} Port.): ${res.deductedCount ?? 0} Zutat(en) abgezogen.`
                                : `Cooked (${chosenPortions} serv.): deducted ${res.deductedCount ?? 0} item(s).`
                            );
                          }
                        } finally {
                          setCookingId(null);
                        }
                      }}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-3 py-1.5 text-[11px] font-bold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
                    >
                      <Check className="h-3.5 w-3.5" />
                      <span>{lang === 'de' ? 'Gekocht' : 'Cooked'}</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Calm Collapsible Self-Learning Product Catalog (Stammdaten) */}
      <section className="np-card rounded-3xl p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-white">
              {lang === 'de'
                ? `Selbstlernender Produktkatalog (${catalogEntries.length})`
                : `Self-Learning Product Catalog (${catalogEntries.length})`}
            </h3>
            <p className="text-xs text-slate-400">
              {lang === 'de'
                ? 'Neue Produkte aus Einkaufsliste & Bring! werden automatisch gelernt und beim Abhaken mit diesen Stammdaten in den Bestand gebucht.'
                : 'New products from shopping list & Bring! are learned automatically and booked with these defaults.'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowCatalog((v) => !v)}
            className="rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:bg-slate-800"
          >
            {showCatalog
              ? lang === 'de'
                ? 'Ausblenden'
                : 'Hide'
              : lang === 'de'
                ? 'Stammdaten bearbeiten'
                : 'Edit Defaults'}
          </button>
        </div>

        {showCatalog && (
          <div className="mt-3 space-y-2">
            {catalogEntries.length === 0 ? (
              <p className="text-xs text-slate-500">
                {lang === 'de'
                  ? 'Noch keine gelernten Produkte vorhanden.'
                  : 'No learned products yet.'}
              </p>
            ) : (
              catalogEntries.map((entry) => (
                <div
                  key={entry.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-800 bg-slate-950/70 px-3 py-2"
                >
                  <div className="min-w-0">
                    <span className="text-xs font-semibold text-white">{entry.name}</span>
                    {entry.createdByName && (
                      <span className="ml-1.5 text-[11px] text-slate-500">· {entry.createdByName}</span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <select
                      value={entry.trackingMode}
                      onChange={async (e) => {
                        const res = await updateProductCatalogEntryApi(entry.id, {
                          trackingMode: e.target.value as InventoryTrackingMode,
                        });
                        if (res.ok && res.entries) setCatalogEntries(res.entries);
                      }}
                      className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-slate-200"
                    >
                      <option value="quantity">{lang === 'de' ? 'Menge' : 'Qty'}</option>
                      <option value="staple">{lang === 'de' ? 'Basis' : 'Staple'}</option>
                    </select>
                    <select
                      value={entry.defaultUnit === 'Stück' ? 'Stk.' : entry.defaultUnit}
                      onChange={async (e) => {
                        const res = await updateProductCatalogEntryApi(entry.id, {
                          defaultUnit: e.target.value as InventoryUnit,
                        });
                        if (res.ok && res.entries) setCatalogEntries(res.entries);
                      }}
                      className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-slate-200"
                    >
                      {UNITS.map((u) => (
                        <option key={u} value={u}>
                          {u}
                        </option>
                      ))}
                    </select>
                    {isPkgUnit(entry.defaultUnit) && (
                      <>
                        <input
                          type="number"
                          step="any"
                          min="0.01"
                          defaultValue={entry.packageContentAmount ?? ''}
                          placeholder={lang === 'de' ? 'Inhalt' : 'Size'}
                          title={lang === 'de' ? 'Standard-Packungsinhalt' : 'Default package content'}
                          onBlur={async (e) => {
                            const val = parseFloat(e.target.value.replace(',', '.'));
                            if (!Number.isFinite(val) || val <= 0) return;
                            const res = await updateProductCatalogEntryApi(entry.id, {
                              packageContentAmount: val,
                              packageContentUnit: entry.packageContentUnit ?? 'Stk.',
                            });
                            if (res.ok && res.entries) setCatalogEntries(res.entries);
                          }}
                          className="w-16 rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-slate-200"
                        />
                        <select
                          value={entry.packageContentUnit ?? 'Stk.'}
                          onChange={async (e) => {
                            const nextBase = e.target.value as InventoryBaseUnit;
                            const res = await updateProductCatalogEntryApi(entry.id, {
                              packageContentUnit: nextBase,
                              ...(entry.packageVariants?.length
                                ? {
                                    packageVariants: entry.packageVariants.map((v) => ({
                                      ...v,
                                      packageContentUnit: nextBase,
                                    })),
                                  }
                                : {}),
                            });
                            if (res.ok && res.entries) setCatalogEntries(res.entries);
                          }}
                          className="rounded-lg border border-slate-700 bg-slate-900 px-1.5 py-1 text-[11px] text-slate-200"
                        >
                          {BASE_UNITS.map((bu) => (
                            <option key={bu} value={bu}>
                              {bu}
                            </option>
                          ))}
                        </select>
                        <input
                          type="text"
                          defaultValue={(entry.packageVariants ?? [])
                            .map((v) => v.packageContentAmount)
                            .join(', ')}
                          placeholder={lang === 'de' ? 'Varianten (z.B. 10, 18)' : 'Variants (e.g. 10, 18)'}
                          title={
                            lang === 'de'
                              ? 'Frei editierbare Packungsgrößen-Varianten (kommagetrennt)'
                              : 'Freely editable package size variants (comma-separated)'
                          }
                          onBlur={async (e) => {
                            const nums = e.target.value
                              .split(/[,;]+/)
                              .map((x) => parseFloat(x.trim().replace(',', '.')))
                              .filter((n) => Number.isFinite(n) && n > 0);
                            const baseUnit = entry.packageContentUnit ?? 'Stk.';
                            const res = await updateProductCatalogEntryApi(entry.id, {
                              packageVariants: nums.map((n) => ({
                                packageContentAmount: n,
                                packageContentUnit: baseUnit,
                              })),
                            });
                            if (res.ok && res.entries) setCatalogEntries(res.entries);
                          }}
                          className="w-28 rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-slate-200"
                        />
                      </>
                    )}
                    <select
                      value={entry.defaultLocation}
                      onChange={async (e) => {
                        const res = await updateProductCatalogEntryApi(entry.id, {
                          defaultLocation: e.target.value as InventoryLocation,
                        });
                        if (res.ok && res.entries) setCatalogEntries(res.entries);
                      }}
                      className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-slate-200"
                    >
                      {LOCATIONS.map((loc) => (
                        <option key={loc} value={loc}>
                          {loc}
                        </option>
                      ))}
                    </select>
                    <select
                      value={entry.defaultShelfLifeClass}
                      onChange={async (e) => {
                        const res = await updateProductCatalogEntryApi(entry.id, {
                          defaultShelfLifeClass: e.target.value as InventoryShelfLifeClass,
                        });
                        if (res.ok && res.entries) setCatalogEntries(res.entries);
                      }}
                      className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-slate-200"
                    >
                      {SHELF_CLASSES.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c[lang]}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={async () => {
                        const res = await deleteProductCatalogEntryApi(entry.id);
                        if (res.ok && res.entries) setCatalogEntries(res.entries);
                      }}
                      className="rounded-lg p-1 text-slate-500 hover:bg-rose-500/10 hover:text-rose-400"
                      aria-label={lang === 'de' ? 'Entfernen' : 'Delete'}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        )}
      </section>

      {/* Add / Edit Pantry Item Modal */}
      {editorOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          onClick={() => setEditorOpen(false)}
        >
          <div
            className="w-full max-w-md space-y-4 rounded-3xl border border-slate-800 bg-slate-950 p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-white">
                {editId
                  ? lang === 'de'
                    ? 'Artikel bearbeiten'
                    : 'Edit Item'
                  : lang === 'de'
                    ? 'Neuer Bestandsartikel'
                    : 'New Pantry Item'}
              </h3>
              <button
                type="button"
                onClick={() => setEditorOpen(false)}
                className="rounded-lg p-1 text-slate-400 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-3">
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={lang === 'de' ? 'Artikelname (z. B. Eier, Milch, Salz)' : 'Item name'}
                className="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-white"
              />

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setTrackingMode('quantity')}
                  className={`rounded-xl border px-3 py-2 text-xs font-semibold ${
                    trackingMode === 'quantity'
                      ? 'border-cyan-500/60 bg-cyan-500/15 text-cyan-200'
                      : 'border-slate-800 bg-slate-900 text-slate-400'
                  }`}
                >
                  {lang === 'de' ? 'Zählware (Menge)' : 'Quantity'}
                </button>
                <button
                  type="button"
                  onClick={() => setTrackingMode('staple')}
                  className={`rounded-xl border px-3 py-2 text-xs font-semibold ${
                    trackingMode === 'staple'
                      ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-200'
                      : 'border-slate-800 bg-slate-900 text-slate-400'
                  }`}
                >
                  {lang === 'de' ? 'Basisvorrat (Da/Leer)' : 'Staple (In Stock)'}
                </button>
              </div>

              {trackingMode === 'quantity' ? (
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="number"
                    step="any"
                    min="0"
                    value={quantity}
                    onChange={(e) => setQuantity(e.target.value)}
                    placeholder={lang === 'de' ? 'Menge' : 'Quantity'}
                    className="rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-white"
                  />
                  <select
                    value={unit}
                    onChange={(e) => setUnit(e.target.value as InventoryUnit)}
                    className="rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-white"
                  >
                    {UNITS.map((u) => (
                      <option key={u} value={u}>
                        {u}
                      </option>
                    ))}
                  </select>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setInStock((v) => !v)}
                  className={`w-full rounded-xl border px-3 py-2 text-xs font-semibold ${
                    inStock
                      ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-200'
                      : 'border-slate-700 bg-slate-900 text-slate-400'
                  }`}
                >
                  {inStock
                    ? lang === 'de'
                      ? 'Status: Vorhanden (Da)'
                      : 'Status: In Stock'
                    : lang === 'de'
                      ? 'Status: Leer'
                      : 'Status: Empty'}
                </button>
              )}

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <select
                  value={location}
                  onChange={(e) => setLocation(e.target.value as InventoryLocation)}
                  className="rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-white"
                >
                  {LOCATIONS.map((loc) => (
                    <option key={loc} value={loc}>
                      {loc}
                    </option>
                  ))}
                </select>
                <select
                  value={shelfLifeClass}
                  onChange={(e) => setShelfLifeClass(e.target.value as InventoryShelfLifeClass)}
                  className="rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-white"
                >
                  {SHELF_CLASSES.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c[lang]}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditorOpen(false)}
                className="rounded-xl border border-slate-800 bg-slate-900 px-4 py-2 text-xs text-slate-300"
              >
                {lang === 'de' ? 'Abbrechen' : 'Cancel'}
              </button>
              <button
                type="button"
                onClick={() => void handleSaveForm()}
                className="rounded-xl bg-cyan-500 px-4 py-2 text-xs font-bold text-slate-950 hover:bg-cyan-400"
              >
                {lang === 'de' ? 'Speichern' : 'Save'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
