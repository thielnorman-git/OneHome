import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Clock,
  Edit3,
  Minus,
  Package,
  Plus,
  Search,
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
  PantryItem,
  ProductCatalogEntry,
} from '@shared/types';
import {
  createInventoryItemApi,
  createProductCatalogEntryApi,
  deleteInventoryItemApi,
  deleteProductCatalogEntryApi,
  fetchProductCatalogApi,
  importKitchenBasicsApi,
  updateInventoryItemApi,
  updateProductCatalogEntryApi,
} from '../api';
import { useI18n } from '../i18n';
import { useContextualFab } from '../context/ToolbarDrawerContext';
import { Dialog } from './ui/Dialog';
import {
  convertIngredientQuantity,
  findBestPantryMatch,
  parseRecipeIngredient,
  smallMeasureAmount,
} from '@shared/ingredientMatching';
import { isIgnoredIngredientLine } from '@shared/shoppingIngredient';

interface InventoryViewProps {
  items: PantryItem[];
  /** `canEditDomain(..., 'inventory')`. Without it the pantry & catalog are strictly read-only. */
  canEdit: boolean;
  onItemsChanged: (next: PantryItem[]) => void;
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

function convertUnits(
  qty: number,
  from: InventoryUnit,
  to: InventoryUnit,
  normalizedKey?: string
): number | null {
  return convertIngredientQuantity(qty, from, to, normalizedKey);
}

export interface EvaluatedIngredient {
  raw: string;
  name: string;
  status: 'available' | 'partial' | 'missing';
  stockLabel?: string;
  missingQty?: string;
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
  perIngredient: EvaluatedIngredient[];
} {
  const missing: Array<{ name: string; quantity?: string }> = [];
  const perIngredient: EvaluatedIngredient[] = [];
  let matchedCount = 0;

  for (const raw of ingredients) {
    const parsed = parseRecipeIngredient(raw);
    if (!parsed.normalizedKey) continue;
    // Wasser, Salz und Pfeffer gelten als vorhanden
    if (isIgnoredIngredientLine(raw)) {
      matchedCount += 1;
      perIngredient.push({ raw, name: parsed.name, status: 'available' });
      continue;
    }
    const matched = findBestPantryMatch(pantry, parsed.normalizedKey);
    const hit = matched?.item;
    if (!hit) {
      const mQty =
        parsed.quantity && parsed.unit
          ? `${Math.round(parsed.quantity * portionFactor * 10) / 10} ${parsed.unit}`
          : undefined;
      missing.push({ name: parsed.name, quantity: mQty });
      perIngredient.push({ raw, name: parsed.name, status: 'missing', missingQty: mQty });
      continue;
    }
    if (hit.trackingMode === 'staple') {
      if (hit.inStock) {
        matchedCount += 1;
        perIngredient.push({ raw, name: hit.name, status: 'available', stockLabel: 'Basis' });
      } else {
        missing.push({ name: hit.name });
        perIngredient.push({ raw, name: hit.name, status: 'missing' });
      }
      continue;
    }
    const displayUnit = hit.unit === 'Stück' ? 'Stk.' : hit.unit;
    const isWeight = displayUnit === 'g' || displayUnit === 'kg';
    const isVolume = displayUnit === 'ml' || displayUnit === 'l';
    let required: number;
    if (parsed.quantity === null && parsed.isSmallAmount) {
      required =
        displayUnit === 'g' || displayUnit === 'ml'
          ? Math.round(50 * portionFactor * 100) / 100
          : displayUnit === 'kg' || displayUnit === 'l'
            ? Math.round(0.05 * portionFactor * 100) / 100
            : 1;
    } else if (parsed.quantity === null) {
      required = Math.round(1 * portionFactor * 100) / 100;
    } else if (parsed.culinaryUnit === 'zehe' || parsed.culinaryUnit === 'zweig' || parsed.culinaryUnit === 'handvoll') {
      required = smallMeasureAmount(parsed.culinaryUnit, parsed.quantity * portionFactor, displayUnit);
    } else if (parsed.culinaryUnit === 'el') {
      const base = parsed.quantity * portionFactor * 15;
      required = isWeight
        ? convertUnits(base, 'g', displayUnit, hit.normalizedKey) ?? base
        : isVolume
          ? convertUnits(base, 'ml', displayUnit, hit.normalizedKey) ?? base
          : Math.max(0.1, Math.round(parsed.quantity * portionFactor * 0.1 * 100) / 100);
    } else if (parsed.culinaryUnit === 'tl') {
      const base = parsed.quantity * portionFactor * 5;
      required = isWeight
        ? convertUnits(base, 'g', displayUnit, hit.normalizedKey) ?? base
        : isVolume
          ? convertUnits(base, 'ml', displayUnit, hit.normalizedKey) ?? base
          : Math.max(0.05, Math.round(parsed.quantity * portionFactor * 0.05 * 100) / 100);
    } else if (parsed.culinaryUnit === 'becher') {
      const base = parsed.quantity * portionFactor * 200;
      required = isWeight
        ? convertUnits(base, 'g', displayUnit, hit.normalizedKey) ?? base
        : isVolume
          ? convertUnits(base, 'ml', displayUnit, hit.normalizedKey) ?? base
          : Math.round(parsed.quantity * portionFactor * 100) / 100;
    } else if (parsed.culinaryUnit === 'prise') {
      required = displayUnit === 'g' ? Math.max(1, Math.round(parsed.quantity * portionFactor)) : displayUnit === 'kg' ? 0.001 : 0.1;
    } else if (parsed.culinaryUnit === 'scheibe' && isWeight) {
      const base = parsed.quantity * portionFactor * 25;
      required = convertUnits(base, 'g', displayUnit, hit.normalizedKey) ?? base;
    } else {
      const needQty = parsed.quantity * portionFactor;
      const needUnit = parsed.unit ?? displayUnit;
      const conv = convertUnits(needQty, needUnit, displayUnit, hit.normalizedKey);
      required = conv !== null ? conv : needQty;
    }
    if (hit.quantity >= required - 0.001) {
      matchedCount += 1;
      perIngredient.push({
        raw,
        name: hit.name,
        status: 'available',
        stockLabel: `${hit.quantity} ${displayUnit}`,
      });
    } else if (hit.quantity > 0) {
      const diff = Math.max(0.1, Math.round((required - hit.quantity) * 10) / 10);
      const mQty = `${diff} ${displayUnit}`;
      missing.push({ name: hit.name, quantity: mQty });
      perIngredient.push({
        raw,
        name: hit.name,
        status: 'partial',
        stockLabel: `${hit.quantity} ${displayUnit}`,
        missingQty: mQty,
      });
    } else {
      const mQty = `${Math.max(0.1, Math.round(required * 10) / 10)} ${displayUnit}`;
      missing.push({ name: hit.name, quantity: mQty });
      perIngredient.push({
        raw,
        name: hit.name,
        status: 'missing',
        stockLabel: `0 ${displayUnit}`,
        missingQty: mQty,
      });
    }
  }

  const totalCount = ingredients.filter((i) => i.trim()).length;
  const status =
    totalCount === 0 || matchedCount === totalCount
      ? 'complete'
      : matchedCount > 0
        ? 'partial'
        : 'missing';
  return { status, matchedCount, totalCount, missing, perIngredient };
}

export function InventoryView({
  items,
  canEdit,
  onItemsChanged,
}: InventoryViewProps) {
  const { lang } = useI18n();
  const [filter, setFilter] = useState<string>('all');
  const [query, setQuery] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [qtyDrafts, setQtyDrafts] = useState<Record<string, string>>({});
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

  // Self-learning Product Catalog state (calm collapsible section + explicit Save/Cancel modal)
  const [catalogEntries, setCatalogEntries] = useState<ProductCatalogEntry[]>([]);
  const [showCatalog, setShowCatalog] = useState(false);
  const [catalogSearch, setCatalogSearch] = useState('');
  const [catalogCategory, setCatalogCategory] = useState<string>('all');
  const [catModalOpen, setCatModalOpen] = useState(false);
  const [catEditId, setCatEditId] = useState<string | null>(null);
  const [catName, setCatName] = useState('');
  const [catTrackingMode, setCatTrackingMode] = useState<InventoryTrackingMode>('quantity');
  const [catUnit, setCatUnit] = useState<InventoryUnit>('Stk.');
  const [catContentAmount, setCatContentAmount] = useState('');
  const [catContentUnit, setCatContentUnit] = useState<InventoryBaseUnit>('Stk.');
  const [catVariantsText, setCatVariantsText] = useState('');
  const [catLocation, setCatLocation] = useState<InventoryLocation>('Vorratsschrank');
  const [catShelfLife, setCatShelfLife] = useState<InventoryShelfLifeClass>('stable');
  const [catSaving, setCatSaving] = useState(false);

  useEffect(() => {
    void fetchProductCatalogApi().then(setCatalogEntries);
  }, [items.length]);

  const openCatalogCreate = () => {
    setCatEditId(null);
    setCatName('');
    setCatTrackingMode('quantity');
    setCatUnit('Packung');
    setCatContentAmount('');
    setCatContentUnit('Stk.');
    setCatVariantsText('');
    setCatLocation('Vorratsschrank');
    setCatShelfLife('stable');
    setCatModalOpen(true);
  };

  const openCatalogEdit = (entry: ProductCatalogEntry) => {
    setCatEditId(entry.id);
    setCatName(entry.name);
    setCatTrackingMode(entry.trackingMode);
    setCatUnit(entry.defaultUnit === 'Stück' ? 'Stk.' : entry.defaultUnit);
    setCatContentAmount(entry.packageContentAmount !== undefined ? String(entry.packageContentAmount) : '');
    setCatContentUnit(entry.packageContentUnit ?? 'Stk.');
    setCatVariantsText(
      (entry.packageVariants ?? []).map((v) => v.packageContentAmount).join(', ')
    );
    setCatLocation(entry.defaultLocation);
    setCatShelfLife(entry.defaultShelfLifeClass);
    setCatModalOpen(true);
  };

  const handleSaveCatalogModal = async () => {
    const trimmed = catName.trim();
    if (!trimmed) return;
    setCatSaving(true);
    try {
      const parsedContent = parseFloat(catContentAmount.replace(',', '.'));
      const parsedVariants = catVariantsText
        .split(/[,;]+/)
        .map((x) => parseFloat(x.trim().replace(',', '.')))
        .filter((n) => Number.isFinite(n) && n > 0)
        .map((n) => ({
          packageContentAmount: n,
          packageContentUnit: catContentUnit,
        }));

      const payload: Partial<ProductCatalogEntry> = {
        name: trimmed,
        trackingMode: catTrackingMode,
        defaultUnit: catUnit,
        defaultLocation: catLocation,
        defaultShelfLifeClass: catShelfLife,
        ...(isPkgUnit(catUnit)
          ? {
              packageContentAmount: Number.isFinite(parsedContent) && parsedContent > 0 ? parsedContent : undefined,
              packageContentUnit: catContentUnit,
              packageVariants: parsedVariants,
            }
          : {
              packageContentAmount: undefined,
              packageContentUnit: undefined,
              packageVariants: [],
            }),
      };

      const res = catEditId
        ? await updateProductCatalogEntryApi(catEditId, payload)
        : await createProductCatalogEntryApi(payload);
      if (res.ok) {
        const fresh = await fetchProductCatalogApi();
        setCatalogEntries(fresh);
        setCatModalOpen(false);
        showToast(lang === 'de' ? 'Gespeichert.' : 'Saved.');
      }
    } finally {
      setCatSaving(false);
    }
  };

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

  const catalogCategories = useMemo(() => {
    const map = new Map<string, number>();
    for (const entry of catalogEntries) {
      const cat = entry.category || entry.defaultLocation;
      map.set(cat, (map.get(cat) ?? 0) + 1);
    }
    return Array.from(map.entries()).sort((a, b) => a[0].localeCompare(b[0], lang === 'de' ? 'de' : 'en'));
  }, [catalogEntries, lang]);

  const filteredCatalogEntries = useMemo(() => {
    const q = catalogSearch.trim().toLowerCase();
    return catalogEntries.filter((entry) => {
      const cat = entry.category || entry.defaultLocation;
      if (catalogCategory !== 'all' && cat !== catalogCategory) return false;
      if (!q) return true;
      const shelfLabel =
        SHELF_CLASSES.find((c) => c.id === entry.defaultShelfLifeClass)?.[lang] ??
        entry.defaultShelfLifeClass;
      return `${entry.name} ${entry.defaultLocation} ${entry.category ?? ''} ${shelfLabel} ${entry.defaultUnit} ${entry.createdByName ?? ''}`
        .toLowerCase()
        .includes(q);
    });
  }, [catalogEntries, catalogSearch, catalogCategory, lang]);

  useContextualFab(
    canEdit
      ? showCatalog
        ? {
            id: 'catalog-add-product',
            label: lang === 'de' ? 'Produkt hinzufügen' : 'Add product',
            onClick: () => openCatalogCreate(),
          }
        : {
            id: 'inventory-add-item',
            label: lang === 'de' ? 'Zutat hinzufügen' : 'Add ingredient',
            onClick: () => openCreate(),
          }
      : null
  );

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
      showToast(lang === 'de' ? 'Gespeichert.' : 'Saved.');
    }
  };

  const stepForUnit = (u: InventoryUnit) => (u === 'g' || u === 'ml' ? 50 : u === 'kg' || u === 'l' ? 0.5 : 1);

  const adjustQuantity = async (item: PantryItem, delta: number) => {
    setBusyId(item.id);
    try {
      const nextQty = Math.max(0, Math.round((item.quantity + delta) * 100) / 100);
      setQtyDrafts((prev) => {
        const next = { ...prev };
        delete next[item.id];
        return next;
      });
      const res = await updateInventoryItemApi(item.id, { quantity: nextQty, inStock: nextQty > 0 });
      if (res.ok && res.items) onItemsChanged(res.items);
    } finally {
      setBusyId(null);
    }
  };

  const commitQuantityDraft = async (item: PantryItem) => {
    const raw = qtyDrafts[item.id];
    setQtyDrafts((prev) => {
      const next = { ...prev };
      delete next[item.id];
      return next;
    });
    if (raw === undefined) return;
    const trimmed = raw.trim();
    if (!trimmed) return;
    const parsed = parseFloat(trimmed.replace(',', '.'));
    if (!Number.isFinite(parsed)) return;
    const nextQty = Math.max(0, Math.round(parsed * 100) / 100);
    if (nextQty === item.quantity) return;
    setBusyId(item.id);
    try {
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
            className="min-h-[44px] rounded-xl border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs font-medium text-slate-200 focus:border-cyan-500 focus:outline-none"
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
              className="min-h-[44px] w-36 rounded-xl border border-slate-700 bg-slate-950 pl-8 pr-3 text-xs text-white focus:border-cyan-500 focus:outline-none sm:w-44"
            />
          </div>

          {canEdit && (
            <>
              <button
                type="button"
                disabled={importingBasics}
                onClick={() => void handleImportBasics()}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-3 py-1.5 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/20 disabled:opacity-50"
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span>{lang === 'de' ? 'Küchen-Basics importieren' : 'Import Kitchen Basics'}</span>
              </button>

              <button
                type="button"
                data-inventory-add
                onClick={openCreate}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-cyan-500 px-3.5 py-1.5 text-xs font-bold text-slate-950 hover:bg-cyan-400"
              >
                <Plus className="h-4 w-4" />
                <span>{lang === 'de' ? 'Artikel' : 'Add Item'}</span>
              </button>
            </>
          )}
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
          {canEdit && (
            <button
              type="button"
              disabled={importingBasics}
              onClick={() => void handleImportBasics()}
              className="mt-1 inline-flex min-h-[44px] items-center gap-2 rounded-2xl bg-emerald-500 px-5 py-2.5 text-xs font-bold text-slate-950 hover:bg-emerald-400"
            >
              <Sparkles className="h-4 w-4" />
              <span>{lang === 'de' ? 'Küchen-Basics importieren' : 'Import Kitchen Basics'}</span>
            </button>
          )}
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
                    disabled={!canEdit}
                    onClick={() => openEdit(item)}
                    className="min-w-0 flex-1 text-left disabled:cursor-default"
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
                    {!canEdit ? (
                      // Read-only status for profiles without `canEditInventory`
                      <span className="rounded-xl border border-slate-800 bg-slate-950 px-3 py-1 font-mono text-xs text-slate-300 tabular-nums">
                        {item.trackingMode === 'staple'
                          ? item.inStock
                            ? lang === 'de'
                              ? 'Vorhanden'
                              : 'In Stock'
                            : lang === 'de'
                              ? 'Leer'
                              : 'Empty'
                          : `${String(item.quantity).replace('.', lang === 'de' ? ',' : '.')} ${
                              item.unit === 'Stück' ? 'Stk.' : item.unit
                            }`}
                      </span>
                    ) : item.trackingMode === 'staple' ? (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void toggleStapleStock(item)}
                        className={`min-h-[44px] min-w-[92px] whitespace-nowrap rounded-xl border px-3 py-1 text-center text-xs font-semibold transition ${
                          item.inStock
                            ? 'border-emerald-500/45 bg-emerald-500/15 text-emerald-200'
                            : 'border-slate-700 bg-slate-900 text-slate-400'
                        }`}
                      >
                        {item.inStock
                          ? lang === 'de'
                            ? 'Vorhanden'
                            : 'In Stock'
                          : lang === 'de'
                            ? 'Leer'
                            : 'Empty'}
                      </button>
                    ) : (
                      <div className="inline-flex items-center gap-0.5 rounded-xl border border-slate-800 bg-slate-950 p-0.5">
                        <button
                          type="button"
                          disabled={isBusy || item.quantity <= 0}
                          onClick={() => void adjustQuantity(item, -stepForUnit(item.unit))}
                          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-300 hover:bg-slate-800 disabled:opacity-40"
                          aria-label="-"
                        >
                          <Minus className="h-3.5 w-3.5" />
                        </button>
                        <input
                          type="text"
                          inputMode="decimal"
                          disabled={isBusy}
                          aria-label={lang === 'de' ? `Menge für ${item.name}` : `Quantity for ${item.name}`}
                          value={
                            qtyDrafts[item.id] !== undefined
                              ? qtyDrafts[item.id]
                              : String(item.quantity).replace('.', lang === 'de' ? ',' : '.')
                          }
                          onFocus={(e) => {
                            if (qtyDrafts[item.id] === undefined) {
                              setQtyDrafts((prev) => ({
                                ...prev,
                                [item.id]: String(item.quantity).replace('.', lang === 'de' ? ',' : '.'),
                              }));
                            }
                            e.currentTarget.select();
                          }}
                          onChange={(e) => {
                            const val = e.target.value.replace(/[^0-9.,]/g, '');
                            setQtyDrafts((prev) => ({ ...prev, [item.id]: val }));
                          }}
                          onBlur={() => void commitQuantityDraft(item)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.currentTarget.blur();
                            } else if (e.key === 'Escape') {
                              setQtyDrafts((prev) => {
                                const next = { ...prev };
                                delete next[item.id];
                                return next;
                              });
                              e.currentTarget.blur();
                            }
                          }}
                          className="h-7 w-14 rounded-md bg-transparent px-1 text-center font-mono text-xs font-semibold text-white tabular-nums focus:bg-slate-900 focus:ring-1 focus:ring-cyan-500/60 focus:outline-none"
                        />
                        <span className="shrink-0 pr-1 font-mono text-[11px] text-slate-400">
                          {item.unit === 'Stück' ? 'Stk.' : item.unit}
                        </span>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void adjustQuantity(item, stepForUnit(item.unit))}
                          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-300 hover:bg-slate-800"
                          aria-label="+"
                        >
                          <Plus className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    )}
                    {canEdit && (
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
                    )}
                  </div>
                </div>

                {/* 1-Click Freshness Recovery Actions on Red Items */}
                {freshness.status === 'red' && canEdit && (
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
          <div className="flex items-center gap-2">
            {showCatalog && canEdit && (
              <button
                type="button"
                onClick={openCatalogCreate}
                className="inline-flex min-h-[44px] items-center gap-1 rounded-xl bg-cyan-500 px-3 py-1.5 text-xs font-bold text-slate-950 hover:bg-cyan-400"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>{lang === 'de' ? 'Produkt' : 'Product'}</span>
              </button>
            )}
            <button
              type="button"
              data-testid="catalog-toggle-btn"
              onClick={() => setShowCatalog((v) => !v)}
              className="min-h-[44px] rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:bg-slate-800"
            >
              {showCatalog
                ? lang === 'de'
                  ? 'Ausblenden'
                  : 'Hide'
                : canEdit
                  ? lang === 'de'
                    ? 'Stammdaten bearbeiten'
                    : 'Edit Defaults'
                  : lang === 'de'
                    ? 'Stammdaten anzeigen'
                    : 'Show Defaults'}
            </button>
          </div>
        </div>

        {showCatalog && (
          <div className="mt-3 space-y-3">
            {catalogEntries.length > 0 && (
              <div className="space-y-2">
                <div className="relative">
                  <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-500" />
                  <input
                    type="text"
                    data-testid="catalog-search-input"
                    value={catalogSearch}
                    onChange={(e) => setCatalogSearch(e.target.value)}
                    placeholder={
                      lang === 'de'
                        ? 'Produktkatalog durchsuchen (Name, Lagerort, Kategorie)…'
                        : 'Search product catalog (name, location, category)…'
                    }
                    className="min-h-[44px] w-full rounded-xl border border-slate-800 bg-slate-950 py-2 pr-10 pl-9 text-xs text-slate-100 placeholder-slate-500 focus:border-cyan-500/60 focus:outline-none"
                  />
                  {catalogSearch && (
                    <button
                      type="button"
                      data-testid="catalog-search-clear"
                      aria-label={lang === 'de' ? 'Suche leeren' : 'Clear search'}
                      onClick={() => setCatalogSearch('')}
                      className="absolute top-1/2 right-1 inline-flex h-[40px] w-[40px] -translate-y-1/2 items-center justify-center rounded-lg text-slate-400 hover:text-white"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  )}
                </div>

                {catalogCategories.length > 1 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      data-testid="catalog-category-all"
                      onClick={() => setCatalogCategory('all')}
                      className={`inline-flex min-h-[36px] items-center gap-1 rounded-full border px-3 py-1 text-[11px] font-semibold transition ${
                        catalogCategory === 'all'
                          ? 'border-cyan-500/60 bg-cyan-500/15 text-cyan-200'
                          : 'border-slate-800 bg-slate-950 text-slate-400 hover:text-slate-100'
                      }`}
                    >
                      <span>{lang === 'de' ? 'Alle' : 'All'}</span>
                      <span className="font-mono text-[10px] opacity-80 tabular-nums">
                        {catalogEntries.length}
                      </span>
                    </button>
                    {catalogCategories.map(([cat, count]) => (
                      <button
                        key={cat}
                        type="button"
                        data-testid={`catalog-category-${cat}`}
                        onClick={() => setCatalogCategory(cat)}
                        className={`inline-flex min-h-[36px] items-center gap-1 rounded-full border px-3 py-1 text-[11px] font-semibold capitalize transition ${
                          catalogCategory === cat
                            ? 'border-cyan-500/60 bg-cyan-500/15 text-cyan-200'
                            : 'border-slate-800 bg-slate-950 text-slate-400 hover:text-slate-100'
                        }`}
                      >
                        <span>{cat}</span>
                        <span className="font-mono text-[10px] opacity-80 tabular-nums">{count}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {catalogEntries.length === 0 ? (
              <p className="text-xs text-slate-500">
                {lang === 'de'
                  ? 'Noch keine gelernten Produkte vorhanden.'
                  : 'No learned products yet.'}
              </p>
            ) : filteredCatalogEntries.length === 0 ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-800 bg-slate-950/60 px-4 py-3 text-xs text-slate-400">
                <span>
                  {lang === 'de'
                    ? 'Keine Produkte für diesen Filter gefunden.'
                    : 'No products match this filter.'}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setCatalogSearch('');
                    setCatalogCategory('all');
                  }}
                  className="min-h-[36px] rounded-lg border border-slate-700 px-3 text-[11px] font-semibold text-slate-200 hover:text-white"
                >
                  {lang === 'de' ? 'Filter zurücksetzen' : 'Reset filters'}
                </button>
              </div>
            ) : (
              filteredCatalogEntries.map((entry) => {
                const shelfLabel =
                  SHELF_CLASSES.find((c) => c.id === entry.defaultShelfLifeClass)?.[lang] ??
                  entry.defaultShelfLifeClass;
                const pkgSummary =
                  isPkgUnit(entry.defaultUnit) && entry.packageContentAmount && entry.packageContentUnit
                    ? `${entry.defaultUnit} (${entry.packageContentAmount} ${entry.packageContentUnit}${
                        entry.packageVariants && entry.packageVariants.length > 1
                          ? ` · ${entry.packageVariants.map((v) => v.packageContentAmount).join('/')}`
                          : ''
                      })`
                    : entry.defaultUnit === 'Stück'
                      ? 'Stk.'
                      : entry.defaultUnit;
                return (
                  <div
                    key={entry.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-800 bg-slate-950/70 px-3.5 py-2.5"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-xs font-semibold text-white">{entry.name}</span>
                        {entry.createdByName && (
                          <span className="text-[11px] text-slate-500">· {entry.createdByName}</span>
                        )}
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-slate-400">
                        <span>
                          {entry.trackingMode === 'staple'
                            ? lang === 'de'
                              ? 'Basisvorrat'
                              : 'Staple'
                            : pkgSummary}
                        </span>
                        <span>· {entry.defaultLocation}</span>
                        <span>· {shelfLabel}</span>
                      </div>
                    </div>
                    {canEdit && (
                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          onClick={() => openCatalogEdit(entry)}
                          title={lang === 'de' ? 'Bearbeiten' : 'Edit'}
                          className="rounded-lg border border-slate-800 bg-slate-900 p-1.5 text-slate-300 hover:border-cyan-500/40 hover:text-cyan-200"
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            const ok = window.confirm(
                              lang === 'de'
                                ? `„${entry.name}“ dauerhaft aus dem Produktkatalog löschen?`
                                : `Delete "${entry.name}" from product catalog?`
                            );
                            if (!ok) return;
                            const res = await deleteProductCatalogEntryApi(entry.id);
                            if (res.ok) {
                              const fresh = await fetchProductCatalogApi();
                              setCatalogEntries(fresh);
                              showToast(lang === 'de' ? 'Aus Katalog gelöscht.' : 'Deleted from catalog.');
                            }
                          }}
                          title={lang === 'de' ? 'Löschen' : 'Delete'}
                          className="rounded-lg p-1.5 text-slate-500 hover:bg-rose-500/10 hover:text-rose-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        )}
      </section>

      {/* Explicit Save / Cancel Product Catalog Modal */}
      {catModalOpen && (
        <Dialog
          open={true}
          onClose={() => setCatModalOpen(false)}
          ariaLabel={
            catEditId
              ? lang === 'de'
                ? 'Produkt-Stammdaten bearbeiten'
                : 'Edit Product Defaults'
              : lang === 'de'
                ? 'Neues Produkt im Katalog'
                : 'New Catalog Product'
          }
          panelClassName="w-full max-w-md max-h-[calc(100dvh-2rem)] overflow-y-auto space-y-4 rounded-2xl border border-slate-800 bg-slate-950 p-5 shadow-2xl"
        >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-white">
                {catEditId
                  ? lang === 'de'
                    ? 'Produkt-Stammdaten bearbeiten'
                    : 'Edit Product Defaults'
                  : lang === 'de'
                    ? 'Neues Produkt im Katalog'
                    : 'New Catalog Product'}
              </h3>
              <button
                type="button"
                onClick={() => setCatModalOpen(false)}
                className="rounded-lg p-1 text-slate-400 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-3">
              <input
                type="text"
                value={catName}
                onChange={(e) => setCatName(e.target.value)}
                placeholder={lang === 'de' ? 'Produktname (z. B. Eier, Kartoffeln)' : 'Product name'}
                className="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-white"
              />

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setCatTrackingMode('quantity')}
                  className={`rounded-xl border px-3 py-2 text-xs font-semibold ${
                    catTrackingMode === 'quantity'
                      ? 'border-cyan-500/60 bg-cyan-500/15 text-cyan-200'
                      : 'border-slate-800 bg-slate-900 text-slate-400'
                  }`}
                >
                  {lang === 'de' ? 'Zählware (Menge)' : 'Quantity'}
                </button>
                <button
                  type="button"
                  onClick={() => setCatTrackingMode('staple')}
                  className={`rounded-xl border px-3 py-2 text-xs font-semibold ${
                    catTrackingMode === 'staple'
                      ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-200'
                      : 'border-slate-800 bg-slate-900 text-slate-400'
                  }`}
                >
                  {lang === 'de' ? 'Basisvorrat (Vorhanden/Leer)' : 'Staple (In Stock/Empty)'}
                </button>
              </div>

              {catTrackingMode === 'quantity' && (
                <>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-slate-400">
                      {lang === 'de' ? 'Standard-Einheit / Gebinde' : 'Default Unit / Package'}
                    </label>
                    <select
                      value={catUnit}
                      onChange={(e) => setCatUnit(e.target.value as InventoryUnit)}
                      className="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-white"
                    >
                      {UNITS.map((u) => (
                        <option key={u} value={u}>
                          {u}
                        </option>
                      ))}
                    </select>
                  </div>

                  {isPkgUnit(catUnit) && (
                    <div className="space-y-2 rounded-2xl border border-slate-800 bg-slate-900/60 p-3">
                      <div className="text-[11px] font-semibold text-slate-300">
                        {lang === 'de'
                          ? 'Packungsgröße & Varianten (für Basiseinheiten-Buchung)'
                          : 'Package Size & Variants (for base-unit booking)'}
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <input
                          type="number"
                          step="any"
                          min="0.01"
                          value={catContentAmount}
                          onChange={(e) => setCatContentAmount(e.target.value)}
                          placeholder={lang === 'de' ? 'Standard-Inhalt (z.B. 10)' : 'Default content'}
                          className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
                        />
                        <select
                          value={catContentUnit}
                          onChange={(e) => setCatContentUnit(e.target.value as InventoryBaseUnit)}
                          className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
                        >
                          {BASE_UNITS.map((bu) => (
                            <option key={bu} value={bu}>
                              {bu}
                            </option>
                          ))}
                        </select>
                      </div>
                      <input
                        type="text"
                        value={catVariantsText}
                        onChange={(e) => setCatVariantsText(e.target.value)}
                        placeholder={
                          lang === 'de'
                            ? 'Weitere Varianten kommagetrennt (z.B. 6, 10, 18 oder 2.5, 5)'
                            : 'Variants comma-separated (e.g. 6, 10, 18)'
                        }
                        className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
                      />
                    </div>
                  )}
                </>
              )}

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <select
                  value={catLocation}
                  onChange={(e) => setCatLocation(e.target.value as InventoryLocation)}
                  className="rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-white"
                >
                  {LOCATIONS.map((loc) => (
                    <option key={loc} value={loc}>
                      {loc}
                    </option>
                  ))}
                </select>
                <select
                  value={catShelfLife}
                  onChange={(e) => setCatShelfLife(e.target.value as InventoryShelfLifeClass)}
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
                onClick={() => setCatModalOpen(false)}
                className="min-h-[44px] rounded-xl border border-slate-800 bg-slate-900 px-4 py-2 text-xs font-medium text-slate-300 hover:text-white"
              >
                {lang === 'de' ? 'Abbrechen' : 'Cancel'}
              </button>
              <button
                type="button"
                disabled={catSaving || !catName.trim()}
                onClick={() => void handleSaveCatalogModal()}
                className="min-h-[44px] rounded-xl bg-cyan-500 px-4 py-2 text-xs font-bold text-slate-950 hover:bg-cyan-400 disabled:opacity-50"
              >
                {lang === 'de' ? 'Speichern' : 'Save'}
              </button>
            </div>
        </Dialog>
      )}

      {/* Add / Edit Pantry Item Modal */}
      {editorOpen && (
        <Dialog
          open={true}
          onClose={() => setEditorOpen(false)}
          ariaLabel={
            editId
              ? lang === 'de'
                ? 'Artikel bearbeiten'
                : 'Edit Item'
              : lang === 'de'
                ? 'Neuer Bestandsartikel'
                : 'New Pantry Item'
          }
          panelClassName="w-full max-w-md max-h-[calc(100dvh-2rem)] overflow-y-auto space-y-4 rounded-2xl border border-slate-800 bg-slate-950 p-5 shadow-2xl"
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
                  {lang === 'de' ? 'Basisvorrat (Vorhanden/Leer)' : 'Staple (In Stock/Empty)'}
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
                      ? 'Status: Vorhanden'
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
        </Dialog>
      )}
    </div>
  );
}
