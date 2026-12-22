import type {
  InventoryBaseUnit,
  InventoryLocation,
  InventoryPackageUnit,
  InventoryShelfLifeClass,
  InventoryTrackingMode,
  InventoryUnit,
  PackageVariant,
  PantryItem,
  ProductCatalogEntry,
  ShoppingCategory,
} from '../shared/types.js';

export const BASE_UNITS: InventoryBaseUnit[] = ['g', 'kg', 'ml', 'l', 'Stk.'];
export const PACKAGE_UNITS: InventoryPackageUnit[] = [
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
export const ALL_UNITS: InventoryUnit[] = [...BASE_UNITS, ...PACKAGE_UNITS];

export function isPackageUnit(u?: string): u is InventoryPackageUnit {
  return Boolean(u && (PACKAGE_UNITS as string[]).includes(u));
}

export function normalizeInventoryUnit(raw?: string): InventoryUnit {
  if (!raw) return 'Stk.';
  const s = raw.trim();
  if (s === 'Stück' || /^stk\.?$/i.test(s) || /^stueck$/i.test(s)) return 'Stk.';
  const low = s.toLowerCase();
  if (low === 'g' || low === 'gr' || low.startsWith('gram')) return 'g';
  if (low === 'kg' || low.startsWith('kilo')) return 'kg';
  if (low === 'ml' || low.startsWith('milli')) return 'ml';
  if (low === 'l' || low.startsWith('liter') || low.startsWith('litre')) return 'l';
  if (/^(pack|pck|pkg|pkt|päck|paeck|tüte|tube|becher|würfel|wuerfel)/.test(low)) return 'Packung';
  if (low.startsWith('sack') || low.startsWith('säck')) return 'Sack';
  if (low.startsWith('netz')) return 'Netz';
  if (low.startsWith('beutel')) return 'Beutel';
  if (low.startsWith('dose')) return 'Dose';
  if (low.startsWith('glas') || low.startsWith('gläs')) return 'Glas';
  if (low.startsWith('flasch')) return 'Flasche';
  if (low.startsWith('bund')) return 'Bund';
  if (low.startsWith('kasten') || low.startsWith('kiste')) return 'Kasten';
  return 'Stk.';
}

import {
  convertIngredientQuantity,
  findBestPantryMatch,
  isExactIngredientMatch,
  normalizeIngredientKey,
  parseRecipeIngredient,
  sanitizeCatalogProductName,
  smallMeasureAmount,
  type CulinaryUnitKind,
} from '../shared/ingredientMatching.js';
import { lookupPackSize } from '../shared/packageSizes.js';
import { isIgnoredIngredientLine } from '../shared/shoppingIngredient.js';
import { openDatabase } from './db/connection.js';
import { readCollection, writeCollection } from './db/repo.js';

export function normalizeInventoryKey(name: string): string {
  return normalizeIngredientKey(name);
}

export function parseQuantityAndUnit(raw?: string): {
  quantity: number;
  unit: InventoryUnit;
  explicitContentAmount?: number;
  explicitContentUnit?: InventoryBaseUnit;
} {
  if (!raw || !raw.trim()) return { quantity: 1, unit: 'Stk.' };
  const s = raw.trim().replace(',', '.');

  // Pattern with explicit package content: e.g. "1 Sack (5 kg)" or "2 Packung (18 Stk.)" or "1 Packung à 10 Stk."
  const pkgMatch = s.match(
    /^(\d+(?:\.\d+)?)\s*(packung|packungen|pck\.?|pkg\.?|sack|säcke|netz|netze|beutel|dose|dosen|glas|gläser|flasche|flaschen|bund|kasten)\s*(?:\(|à|a|x)?\s*(\d+(?:\.\d+)?)\s*(kg|g|gr|ml|l|liter|stk\.?|stück)\)?/i
  );
  if (pkgMatch) {
    const qty = Math.max(0.01, parseFloat(pkgMatch[1]));
    const pkgUnit = normalizeInventoryUnit(pkgMatch[2]);
    const contentAmt = Math.max(0.01, parseFloat(pkgMatch[3]));
    const contentUnit = normalizeInventoryUnit(pkgMatch[4]) as InventoryBaseUnit;
    return {
      quantity: qty,
      unit: pkgUnit,
      explicitContentAmount: contentAmt,
      explicitContentUnit: (BASE_UNITS as string[]).includes(contentUnit) ? contentUnit : 'Stk.',
    };
  }

  const m = s.match(/^(\d+(?:\.\d+)?)\s*(.*)$/);
  const qty = m ? Math.max(0.01, parseFloat(m[1])) : 1;
  const uRaw = (m ? m[2] : s).trim();
  return { quantity: qty, unit: normalizeInventoryUnit(uRaw) };
}

interface PantryDefaults {
  trackingMode: InventoryTrackingMode;
  location: InventoryLocation;
  shelfLifeClass: InventoryShelfLifeClass;
  defaultUnit: InventoryUnit;
  packageContentAmount?: number;
  packageContentUnit?: InventoryBaseUnit;
  packageVariants?: PackageVariant[];
}

/** Stichwort-Vorgaben, ergänzt um die gängige Handelsgröße aus `PACK_SIZES`. */
export function inferPantryDefaults(name: string): PantryDefaults {
  const defaults = inferDefaultsByKeyword(name);
  const pack = lookupPackSize(normalizeIngredientKey(name));
  if (!pack) return defaults;
  return { ...defaults, packageContentAmount: pack.amount, packageContentUnit: pack.base };
}

function inferDefaultsByKeyword(name: string): PantryDefaults {
  const n = name.toLowerCase();

  // Stapled spices & pantry basics (no quantity deduction needed)
  if (/(salz|pfeffer|paprikapulver|curry|oregano|basilikum|zimt|muskat|kreuzkümmel|gewürz|olivenöl|sonnenblumenöl|rapsöl|essig|sojasoße|senf|ketchup|brühe|backpulver|hefe|vanillezucker|zucker)/.test(n)) {
    return {
      trackingMode: 'staple',
      location: 'Gewürze & Basics',
      shelfLifeClass: 'stable',
      defaultUnit: 'Packung',
    };
  }

  // Specific well-known package products with sensible variants
  if (/(kartoffel)/.test(n)) {
    return {
      trackingMode: 'quantity',
      location: 'Vorratsschrank',
      shelfLifeClass: 'eggs_28d',
      defaultUnit: 'Sack',
      packageContentAmount: 2.5,
      packageContentUnit: 'kg',
      packageVariants: [
        { packageUnit: 'Sack', packageContentAmount: 2.5, packageContentUnit: 'kg' },
        { packageUnit: 'Sack', packageContentAmount: 5, packageContentUnit: 'kg' },
      ],
    };
  }
  if (/(zwiebel)/.test(n)) {
    return {
      trackingMode: 'quantity',
      location: 'Vorratsschrank',
      shelfLifeClass: 'eggs_28d',
      defaultUnit: 'Netz',
      packageContentAmount: 1,
      packageContentUnit: 'kg',
      packageVariants: [
        { packageUnit: 'Netz', packageContentAmount: 1, packageContentUnit: 'kg' },
        { packageUnit: 'Sack', packageContentAmount: 2.5, packageContentUnit: 'kg' },
      ],
    };
  }
  if (/(^eier$|\beier\b|^ei$)/.test(n)) {
    return {
      trackingMode: 'quantity',
      location: 'Kühlschrank',
      shelfLifeClass: 'eggs_28d',
      defaultUnit: 'Packung',
      packageContentAmount: 10,
      packageContentUnit: 'Stk.',
      packageVariants: [
        { packageUnit: 'Packung', packageContentAmount: 6, packageContentUnit: 'Stk.' },
        { packageUnit: 'Packung', packageContentAmount: 10, packageContentUnit: 'Stk.' },
        { packageUnit: 'Packung', packageContentAmount: 18, packageContentUnit: 'Stk.' },
      ],
    };
  }
  if (/(nudel|pasta|spaghetti|penne|fusilli|mehl|reis)/.test(n)) {
    const isFlour = /mehl/.test(n);
    return {
      trackingMode: 'quantity',
      location: 'Vorratsschrank',
      shelfLifeClass: 'stable',
      defaultUnit: 'Packung',
      packageContentAmount: isFlour ? 1 : 500,
      packageContentUnit: isFlour ? 'kg' : 'g',
      packageVariants: isFlour
        ? [{ packageUnit: 'Packung', packageContentAmount: 1, packageContentUnit: 'kg' }]
        : [
            { packageUnit: 'Packung', packageContentAmount: 500, packageContentUnit: 'g' },
            { packageUnit: 'Packung', packageContentAmount: 1, packageContentUnit: 'kg' },
          ],
    };
  }
  if (/(milch|hafermilch|sojamilch)/.test(n)) {
    return {
      trackingMode: 'quantity',
      location: 'Kühlschrank',
      shelfLifeClass: 'chilled_14d',
      defaultUnit: 'Packung',
      packageContentAmount: 1,
      packageContentUnit: 'l',
      packageVariants: [{ packageUnit: 'Packung', packageContentAmount: 1, packageContentUnit: 'l' }],
    };
  }

  // Fresh 5-day perishables
  if (/(fleisch|hack|hähnchen|huhn|pute|rind|schwein|lachs|fisch|garnele|salat|rucola|spinat|beere|erdbeer|himbeer|heidelbeer|blaubeer|kräuter|frisch)/.test(n)) {
    return {
      trackingMode: 'quantity',
      location: 'Kühlschrank',
      shelfLifeClass: 'fresh_5d',
      defaultUnit: /(salat|kräuter)/.test(n) ? 'Bund' : 'g',
    };
  }

  // Eggs & longer-fresh 28-day class
  if (/(butter|parmesan|hartkäse|emmental|gouda am stück|bergkäse|karotte|möhre|apfel|äpfel|knoblauch)/.test(n)) {
    return {
      trackingMode: 'quantity',
      location: /(knoblauch)/.test(n) ? 'Vorratsschrank' : 'Kühlschrank',
      shelfLifeClass: 'eggs_28d',
      defaultUnit: /(apfel|äpfel|knoblauch)/.test(n) ? 'Stk.' : /(karotte|möhre)/.test(n) ? 'Beutel' : 'g',
      ...(/(butter)/.test(n) ? { packageContentAmount: 250, packageContentUnit: 'g' as InventoryBaseUnit } : {}),
      ...(/(karotte|möhre)/.test(n) ? { packageContentAmount: 1, packageContentUnit: 'kg' as InventoryBaseUnit } : {}),
    };
  }

  // Frozen
  if (/(tiefkühl|\btk\b|pommes|eiscreme|speiseeis|tk-pizza|tiefkühlpizza|erbsen tk)/.test(n)) {
    return {
      trackingMode: 'quantity',
      location: 'Gefrierfach',
      shelfLifeClass: 'stable',
      defaultUnit: 'Packung',
    };
  }

  // Chilled 14-day items (dairy, cold cuts, veggies)
  if (/(joghurt|quark|sahne|frischkäse|mozzarella|käse|schinken|salami|wurst|aufschnitt|tomate|gurke|paprika|brokkoli|zucchini|pilz|champignon|avocado|banane|obst|gemüse|tofu|hummus)/.test(n)) {
    return {
      trackingMode: 'quantity',
      location: 'Kühlschrank',
      shelfLifeClass: 'chilled_14d',
      defaultUnit: /(sahne)/.test(n) ? 'Beutel' : /(joghurt|quark|käse|wurst|schinken|salami)/.test(n) ? 'g' : 'Stk.',
    };
  }

  // Beverages -> Flasche / Kasten
  if (/(wasser|sprudel|saft|cola|limo|bier|wein)/.test(n)) {
    return {
      trackingMode: 'quantity',
      location: 'Vorratsschrank',
      shelfLifeClass: 'stable',
      defaultUnit: 'Flasche',
      packageContentAmount: 1,
      packageContentUnit: 'l',
    };
  }

  // Stable dry pantry goods
  return {
    trackingMode: 'quantity',
    location: 'Vorratsschrank',
    shelfLifeClass: 'stable',
    defaultUnit: /(kaffee|hafer|müsli)/.test(n) ? 'Packung' : 'Packung',
  };
}

/**
 * Converts a quantity between compatible units (`g <-> kg`, `ml <-> l`).
 * Returns null if units are incompatible.
 */
export function convertUnit(
  qty: number,
  from: InventoryUnit,
  to: InventoryUnit,
  normalizedKey?: string
): number | null {
  return convertIngredientQuantity(
    qty,
    normalizeInventoryUnit(from),
    normalizeInventoryUnit(to),
    normalizedKey
  );
}

export function cleanPantryItem(raw: Partial<PantryItem>): PantryItem {
  const name = String(raw.name ?? '').trim() || 'Artikel';
  const defaults = inferPantryDefaults(name);
  const trackingMode: InventoryTrackingMode =
    raw.trackingMode === 'staple' || raw.trackingMode === 'quantity'
      ? raw.trackingMode
      : defaults.trackingMode;
  const location: InventoryLocation =
    raw.location === 'Kühlschrank' ||
    raw.location === 'Gefrierfach' ||
    raw.location === 'Vorratsschrank' ||
    raw.location === 'Gewürze & Basics'
      ? raw.location
      : defaults.location;
  const shelfLifeClass: InventoryShelfLifeClass =
    raw.shelfLifeClass === 'fresh_5d' ||
    raw.shelfLifeClass === 'chilled_14d' ||
    raw.shelfLifeClass === 'eggs_28d' ||
    raw.shelfLifeClass === 'stable'
      ? raw.shelfLifeClass
      : defaults.shelfLifeClass;
  const unit: InventoryUnit = raw.unit ? normalizeInventoryUnit(raw.unit) : defaults.defaultUnit;
  const quantity =
    trackingMode === 'staple'
      ? 0
      : Math.max(0, Number.isFinite(Number(raw.quantity)) ? Number(raw.quantity) : 1);
  const inStock =
    trackingMode === 'staple'
      ? raw.inStock !== false
      : quantity > 0;

  return {
    id: String(raw.id || `pantry-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`),
    name,
    normalizedKey: normalizeInventoryKey(name),
    trackingMode,
    quantity: Math.round(quantity * 100) / 100,
    unit,
    inStock,
    location,
    shelfLifeClass,
    lastPurchasedAt: raw.lastPurchasedAt || new Date().toISOString(),
    ...(raw.minQuantity !== undefined && Number.isFinite(Number(raw.minQuantity))
      ? { minQuantity: Math.max(0, Number(raw.minQuantity)) }
      : {}),
    ...(raw.createdByProfileId ? { createdByProfileId: raw.createdByProfileId } : {}),
    ...(raw.createdByName ? { createdByName: raw.createdByName } : {}),
    updatedAt: raw.updatedAt || new Date().toISOString(),
  };
}

export async function loadInventoryStore(): Promise<PantryItem[]> {
  return readCollection<PantryItem>(openDatabase(), 'pantry_items').map(cleanPantryItem);
}

export async function saveInventoryStore(items: PantryItem[]): Promise<PantryItem[]> {
  const cleaned = items.map(cleanPantryItem);
  writeCollection(openDatabase(), 'pantry_items', cleaned);
  return cleaned;
}

export function cleanCatalogEntry(raw: Partial<ProductCatalogEntry>): ProductCatalogEntry {
  const cleanedName = sanitizeCatalogProductName(String(raw.name ?? ''));
  const name = cleanedName || String(raw.name ?? '').trim() || 'Artikel';
  const defaults = inferPantryDefaults(name);
  const trackingMode: InventoryTrackingMode =
    raw.trackingMode === 'staple' || raw.trackingMode === 'quantity'
      ? raw.trackingMode
      : defaults.trackingMode;
  const defaultLocation: InventoryLocation =
    raw.defaultLocation === 'Kühlschrank' ||
    raw.defaultLocation === 'Gefrierfach' ||
    raw.defaultLocation === 'Vorratsschrank' ||
    raw.defaultLocation === 'Gewürze & Basics'
      ? raw.defaultLocation
      : defaults.location;
  const defaultShelfLifeClass: InventoryShelfLifeClass =
    raw.defaultShelfLifeClass === 'fresh_5d' ||
    raw.defaultShelfLifeClass === 'chilled_14d' ||
    raw.defaultShelfLifeClass === 'eggs_28d' ||
    raw.defaultShelfLifeClass === 'stable'
      ? raw.defaultShelfLifeClass
      : defaults.shelfLifeClass;
  const defaultUnit: InventoryUnit = raw.defaultUnit
    ? normalizeInventoryUnit(raw.defaultUnit)
    : defaults.defaultUnit;

  const packageContentAmount =
    raw.packageContentAmount !== undefined && Number.isFinite(Number(raw.packageContentAmount)) && Number(raw.packageContentAmount) > 0
      ? Number(raw.packageContentAmount)
      : defaults.packageContentAmount;

  const packageContentUnit: InventoryBaseUnit | undefined =
    raw.packageContentUnit && (BASE_UNITS as string[]).includes(normalizeInventoryUnit(raw.packageContentUnit))
      ? (normalizeInventoryUnit(raw.packageContentUnit) as InventoryBaseUnit)
      : defaults.packageContentUnit;

  const packageVariants: PackageVariant[] | undefined = Array.isArray(raw.packageVariants)
    ? raw.packageVariants
        .filter((v) => v && Number.isFinite(Number(v.packageContentAmount)) && Number(v.packageContentAmount) > 0)
        .map((v) => ({
          ...(v.label ? { label: String(v.label).trim() } : {}),
          ...(v.packageUnit && isPackageUnit(v.packageUnit) ? { packageUnit: v.packageUnit } : {}),
          packageContentAmount: Math.round(Number(v.packageContentAmount) * 1000) / 1000,
          packageContentUnit: (BASE_UNITS as string[]).includes(normalizeInventoryUnit(v.packageContentUnit))
            ? (normalizeInventoryUnit(v.packageContentUnit) as InventoryBaseUnit)
            : 'Stk.',
        }))
    : defaults.packageVariants;

  return {
    id: String(raw.id || `cat-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`),
    name,
    normalizedKey: normalizeInventoryKey(name),
    defaultUnit,
    ...(packageContentAmount ? { packageContentAmount } : {}),
    ...(packageContentUnit ? { packageContentUnit } : {}),
    ...(packageVariants && packageVariants.length > 0 ? { packageVariants } : {}),
    defaultLocation,
    defaultShelfLifeClass,
    trackingMode,
    ...(raw.category ? { category: raw.category } : {}),
    ...(raw.createdByProfileId ? { createdByProfileId: raw.createdByProfileId } : {}),
    ...(raw.createdByName ? { createdByName: raw.createdByName } : {}),
    updatedAt: raw.updatedAt || new Date().toISOString(),
  };
}

export async function loadProductCatalogStore(): Promise<ProductCatalogEntry[]> {
  const list = readCollection<ProductCatalogEntry>(openDatabase(), 'catalog_products');
  // Auto-clean legacy quantity/recipe junk entries & deduplicate by normalizedKey
  const seen = new Set<string>();
  const cleaned: ProductCatalogEntry[] = [];
  let modified = false;
  for (const item of list) {
    const cleanName = sanitizeCatalogProductName(String(item.name ?? ''));
    if (!cleanName || cleanName.length < 2) {
      modified = true;
      continue;
    }
    if (cleanName !== item.name) modified = true;
    const entry = cleanCatalogEntry({ ...item, name: cleanName });
    if (!entry.normalizedKey || seen.has(entry.normalizedKey)) {
      modified = true;
      continue;
    }
    seen.add(entry.normalizedKey);
    cleaned.push(entry);
  }
  if (modified) {
    await saveProductCatalogStore(cleaned);
  }
  return cleaned;
}

export async function saveProductCatalogStore(
  entries: ProductCatalogEntry[]
): Promise<ProductCatalogEntry[]> {
  const cleaned = entries.map(cleanCatalogEntry);
  writeCollection(openDatabase(), 'catalog_products', cleaned);
  return cleaned;
}

/**
 * Self-learning catalog: automatically adds any new product (from OneHome shopping list, Bring! sync, or basics)
 * whose `normalizedKey` is not yet in the product catalog, using smart keyword defaults.
 */
export function learnProductsIntoCatalog(
  current: ProductCatalogEntry[],
  candidates: Array<{
    name: string;
    quantity?: string;
    category?: ShoppingCategory;
    trackingMode?: InventoryTrackingMode;
    defaultUnit?: InventoryUnit;
    defaultLocation?: InventoryLocation;
    defaultShelfLifeClass?: InventoryShelfLifeClass;
    createdByProfileId?: string;
    createdByName?: string;
  }>
): { nextCatalog: ProductCatalogEntry[]; addedCount: number } {
  if (!candidates.length) return { nextCatalog: current, addedCount: 0 };
  const existingKeys = new Set(current.map((e) => e.normalizedKey));
  const additions: ProductCatalogEntry[] = [];
  const nowIso = new Date().toISOString();

  for (const c of candidates) {
    const cleanName = sanitizeCatalogProductName(c.name);
    if (!cleanName || cleanName.length < 2) continue;
    const key = normalizeInventoryKey(cleanName);
    if (!key || existingKeys.has(key)) continue;

    const defaults = inferPantryDefaults(cleanName);
    const parsedQty = c.quantity?.trim() ? parseQuantityAndUnit(c.quantity) : null;
    additions.push(
      cleanCatalogEntry({
        name: cleanName,
        // Nur ein Gebinde sagt etwas aus; Rezeptmengen in Gramm oder Stueck nicht
        defaultUnit: c.defaultUnit ?? (parsedQty && isPackageUnit(parsedQty.unit) ? parsedQty.unit : defaults.defaultUnit),
        defaultLocation: c.defaultLocation ?? defaults.location,
        defaultShelfLifeClass: c.defaultShelfLifeClass ?? defaults.shelfLifeClass,
        trackingMode: c.trackingMode ?? defaults.trackingMode,
        category: c.category,
        createdByProfileId: c.createdByProfileId,
        createdByName: c.createdByName,
        updatedAt: nowIso,
      })
    );
    existingKeys.add(key);
  }

  return {
    nextCatalog: additions.length ? [...additions, ...current] : current,
    addedCount: additions.length,
  };
}

/**
 * Books purchased items (from OneHome shopping list or Bring! sync) into the pantry,
 * applying master data (unit, location, shelfLifeClass, trackingMode) from the self-learning Product Catalog.
 */
export function bookPurchasesIntoPantry(
  current: PantryItem[],
  purchases: Array<{ name: string; quantity?: string; createdByProfileId?: string; createdByName?: string }>,
  catalog: ProductCatalogEntry[] = []
): { nextItems: PantryItem[]; bookedCount: number } {
  if (!purchases.length) return { nextItems: current, bookedCount: 0 };
  const next = current.map((i) => ({ ...i }));
  const catalogByKey = new Map<string, ProductCatalogEntry>();
  for (const entry of catalog) {
    catalogByKey.set(entry.normalizedKey, entry);
  }
  const nowIso = new Date().toISOString();
  let bookedCount = 0;

  for (const p of purchases) {
    const trimmedName = p.name.trim();
    if (!trimmedName) continue;
    const key = normalizeInventoryKey(trimmedName);
    // Löffel-, Prisen- und ähnliche Angaben sind keine Kaufmenge: gebucht wird ein Gebinde
    const kitchenMeasure = /(^|\s|\d)(el|tl|prisen?|msp\.?|(ess|tee)?löffel|zehen?|scheiben?|spritzer|schuss|handvoll|zweige?|blatt|blätter)(\s|\.|$)/i;
    const quantityText = p.quantity && !kitchenMeasure.test(p.quantity) ? p.quantity : undefined;
    const parsed = parseQuantityAndUnit(quantityText);
    const catEntry = catalogByKey.get(key);
    const defaults = inferPantryDefaults(trimmedName);
    const pack = lookupPackSize(key);

    // Resolve package / container purchases cleanly into base units (`Stk.`, `g`, `kg`, `ml`, `l`):
    // 1. Explicit package content (e.g. "1 Packung (18 Stk.)" or "1 Sack (5 kg)") -> qty * contentAmount in contentUnit
    // 2. Package unit without explicit size (e.g. "1 Sack" or Bring! item with no specification) -> qty * catalog.packageContentAmount in catalog.packageContentUnit
    // 3. Direct base unit (e.g. "500 g", "12 Stk.") -> keep as-is
    let resolvedQty = parsed.quantity;
    let resolvedUnit: InventoryUnit = parsed.unit;

    if (parsed.explicitContentAmount && parsed.explicitContentUnit) {
      resolvedQty = Math.round(parsed.quantity * parsed.explicitContentAmount * 1000) / 1000;
      resolvedUnit = parsed.explicitContentUnit;
    } else if (!quantityText?.trim() || isPackageUnit(parsed.unit)) {
      const contentAmt = catEntry?.packageContentAmount ?? defaults.packageContentAmount;
      const contentUnit = catEntry?.packageContentUnit ?? defaults.packageContentUnit;
      if (contentAmt && contentUnit) {
        resolvedQty = Math.round(parsed.quantity * contentAmt * 1000) / 1000;
        resolvedUnit = contentUnit;
      } else if (!quantityText?.trim()) {
        resolvedUnit = catEntry?.defaultUnit ?? defaults.defaultUnit;
      }
    } else if (pack) {
      const contentAmt = catEntry?.packageContentAmount ?? pack.amount;
      const contentUnit = catEntry?.packageContentUnit ?? pack.base;
      if (parsed.unit === 'Stk.' && contentUnit !== 'Stk.') {
        // „2“ Butter sind zwei Packungen, „3“ Zwiebeln drei Stück
        if (!pack.countable) {
          resolvedQty = Math.round(parsed.quantity * contentAmt * 1000) / 1000;
          resolvedUnit = contentUnit;
        }
      } else {
        // Weniger als eine Packung („25 g Butter“) kann man nicht kaufen
        const inContent = convertUnit(parsed.quantity, parsed.unit, contentUnit);
        if (inContent !== null && inContent < contentAmt) {
          resolvedQty = contentAmt;
          resolvedUnit = contentUnit;
        }
      }
    }

    const existingIdx = next.findIndex((x) => x.normalizedKey === key);

    if (existingIdx >= 0) {
      const target = next[existingIdx];
      if (target.trackingMode === 'staple') {
        next[existingIdx] = {
          ...target,
          inStock: true,
          lastPurchasedAt: nowIso,
          updatedAt: nowIso,
        };
      } else {
        let converted = convertUnit(resolvedQty, resolvedUnit, target.unit);
        // Vorrat zählt Gebinde („2 Packung“), gebucht wird in Gramm/Liter: in Gebinde umrechnen
        const contentAmt = catEntry?.packageContentAmount ?? defaults.packageContentAmount;
        const contentUnit = catEntry?.packageContentUnit ?? defaults.packageContentUnit;
        if (converted === null && isPackageUnit(target.unit) && contentAmt && contentUnit) {
          const inContent = convertUnit(resolvedQty, resolvedUnit, contentUnit);
          if (inContent !== null) converted = Math.ceil(inContent / contentAmt - 0.001);
        }
        const addAmt = converted !== null ? converted : resolvedQty;
        const nextQty = Math.round((Math.max(0, target.quantity) + addAmt) * 100) / 100;
        next[existingIdx] = {
          ...target,
          quantity: nextQty,
          inStock: nextQty > 0,
          lastPurchasedAt: nowIso,
          updatedAt: nowIso,
        };
      }
      bookedCount += 1;
    } else {
      const trackingMode = catEntry?.trackingMode ?? defaults.trackingMode;
      const location = catEntry?.defaultLocation ?? defaults.location;
      const shelfLifeClass = catEntry?.defaultShelfLifeClass ?? defaults.shelfLifeClass;

      next.unshift(
        cleanPantryItem({
          name: trimmedName,
          trackingMode,
          quantity: trackingMode === 'staple' ? 0 : resolvedQty,
          unit: resolvedUnit,
          inStock: true,
          location,
          shelfLifeClass,
          lastPurchasedAt: nowIso,
          createdByProfileId: p.createdByProfileId,
          createdByName: p.createdByName,
        })
      );
      bookedCount += 1;
    }
  }

  return { nextItems: next, bookedCount };
}

export const KITCHEN_BASICS_PRESET: Array<Partial<PantryItem>> = [
  { name: 'Salz', trackingMode: 'staple', location: 'Gewürze & Basics', shelfLifeClass: 'stable', inStock: true },
  { name: 'Pfeffer', trackingMode: 'staple', location: 'Gewürze & Basics', shelfLifeClass: 'stable', inStock: true },
  { name: 'Olivenöl', trackingMode: 'staple', location: 'Gewürze & Basics', shelfLifeClass: 'stable', inStock: true },
  { name: 'Sonnenblumenöl', trackingMode: 'staple', location: 'Gewürze & Basics', shelfLifeClass: 'stable', inStock: true },
  { name: 'Gemüsebrühe', trackingMode: 'staple', location: 'Gewürze & Basics', shelfLifeClass: 'stable', inStock: true },
  { name: 'Zucker', trackingMode: 'staple', location: 'Gewürze & Basics', shelfLifeClass: 'stable', inStock: true },
  { name: 'Mehl', trackingMode: 'quantity', quantity: 1000, unit: 'g', location: 'Vorratsschrank', shelfLifeClass: 'stable', minQuantity: 250 },
  { name: 'Nudeln', trackingMode: 'quantity', quantity: 500, unit: 'g', location: 'Vorratsschrank', shelfLifeClass: 'stable', minQuantity: 250 },
  { name: 'Reis', trackingMode: 'quantity', quantity: 500, unit: 'g', location: 'Vorratsschrank', shelfLifeClass: 'stable', minQuantity: 250 },
  { name: 'Passierte Tomaten', trackingMode: 'quantity', quantity: 500, unit: 'g', location: 'Vorratsschrank', shelfLifeClass: 'stable', minQuantity: 250 },
  { name: 'Kartoffeln', trackingMode: 'quantity', quantity: 2.5, unit: 'kg', location: 'Vorratsschrank', shelfLifeClass: 'eggs_28d', minQuantity: 0.5 },
  { name: 'Zwiebeln', trackingMode: 'quantity', quantity: 1, unit: 'kg', location: 'Vorratsschrank', shelfLifeClass: 'eggs_28d', minQuantity: 0.25 },
  { name: 'Knoblauch', trackingMode: 'quantity', quantity: 1, unit: 'Stk.', location: 'Vorratsschrank', shelfLifeClass: 'eggs_28d' },
  { name: 'Eier', trackingMode: 'quantity', quantity: 10, unit: 'Stk.', location: 'Kühlschrank', shelfLifeClass: 'eggs_28d', minQuantity: 2 },
  { name: 'Butter', trackingMode: 'quantity', quantity: 250, unit: 'g', location: 'Kühlschrank', shelfLifeClass: 'eggs_28d', minQuantity: 50 },
  { name: 'Milch', trackingMode: 'quantity', quantity: 1, unit: 'l', location: 'Kühlschrank', shelfLifeClass: 'chilled_14d' },
];

export function importKitchenBasicsIntoPantry(
  current: PantryItem[],
  createdByName?: string,
  createdByProfileId?: string
): { nextItems: PantryItem[]; addedCount: number } {
  const existingKeys = new Set(current.map((i) => i.normalizedKey));
  const nowIso = new Date().toISOString();
  const additions: PantryItem[] = [];
  for (const preset of KITCHEN_BASICS_PRESET) {
    const key = normalizeInventoryKey(preset.name ?? '');
    if (!key || existingKeys.has(key)) continue;
    additions.push(
      cleanPantryItem({
        ...preset,
        lastPurchasedAt: nowIso,
        createdByName,
        createdByProfileId,
      })
    );
    existingKeys.add(key);
  }
  return {
    nextItems: [...current, ...additions],
    addedCount: additions.length,
  };
}

/**
 * Parses a recipe ingredient line via the unified shared parser.
 */
export function parseRecipeIngredientLine(line: string): {
  quantity: number | null;
  unit: InventoryUnit | null;
  culinaryUnit?: CulinaryUnitKind;
  isSmallAmount?: boolean;
  name: string;
  normalizedKey: string;
} {
  return parseRecipeIngredient(line);
}

/** Bedarf einer Rezeptzeile in der Einheit des Vorratsartikels. */
export function requiredPantryAmount(line: string, target: PantryItem, portionFactor = 1): number {
  return resolveRequiredAmountInTargetUnit({ parsed: parseRecipeIngredient(line), target, factor: portionFactor });
}

function resolveRequiredAmountInTargetUnit(params: {
  parsed: ReturnType<typeof parseRecipeIngredient>;
  target: PantryItem;
  factor: number;
  catalogEntry?: ProductCatalogEntry;
}): number {
  const { parsed, target, factor, catalogEntry } = params;
  const targetUnit: InventoryUnit = target.unit === 'Stück' ? 'Stk.' : target.unit;
  const isWeight = targetUnit === 'g' || targetUnit === 'kg';
  const isVolume = targetUnit === 'ml' || targetUnit === 'l';

  // 1. Small-amount filler word without explicit number (e.g. "etwas Sahne", "wenig Milch")
  if (parsed.quantity === null && parsed.isSmallAmount) {
    if (targetUnit === 'g' || targetUnit === 'ml') return Math.round(50 * factor * 100) / 100;
    if (targetUnit === 'kg' || targetUnit === 'l') return Math.round(0.05 * factor * 100) / 100;
    return 1;
  }

  // 2. Missing leading number (e.g. "Dönerfleisch TK") -> package default or clean 1 unit
  if (parsed.quantity === null) {
    const defaults = inferPantryDefaults(target.name);
    const contentAmt = catalogEntry?.packageContentAmount ?? defaults.packageContentAmount;
    const contentUnit = catalogEntry?.packageContentUnit ?? defaults.packageContentUnit;
    if ((isWeight || isVolume) && contentAmt && contentUnit) {
      const conv = convertUnit(contentAmt * factor, contentUnit, targetUnit, target.normalizedKey);
      if (conv !== null) return Math.round(conv * 100) / 100;
    }
    return Math.round(1 * factor * 100) / 100;
  }

  const scaledQty = parsed.quantity * factor;

  // 3. Culinary units (EL, TL, Becher, Prise, Scheibe, Zehe, Zweig, Handvoll)
  if (parsed.culinaryUnit) {
    if (parsed.culinaryUnit === 'zehe' || parsed.culinaryUnit === 'zweig' || parsed.culinaryUnit === 'handvoll') {
      return smallMeasureAmount(parsed.culinaryUnit, scaledQty, targetUnit);
    }
    if (parsed.culinaryUnit === 'el') {
      const gramsOrMl = scaledQty * 15;
      if (isWeight) return convertUnit(gramsOrMl, 'g', targetUnit, target.normalizedKey) ?? gramsOrMl;
      if (isVolume) return convertUnit(gramsOrMl, 'ml', targetUnit, target.normalizedKey) ?? gramsOrMl;
      return Math.max(0.1, Math.round(scaledQty * 0.1 * 100) / 100);
    }
    if (parsed.culinaryUnit === 'tl') {
      const gramsOrMl = scaledQty * 5;
      if (isWeight) return convertUnit(gramsOrMl, 'g', targetUnit, target.normalizedKey) ?? gramsOrMl;
      if (isVolume) return convertUnit(gramsOrMl, 'ml', targetUnit, target.normalizedKey) ?? gramsOrMl;
      return Math.max(0.05, Math.round(scaledQty * 0.05 * 100) / 100);
    }
    if (parsed.culinaryUnit === 'becher') {
      const gramsOrMl = scaledQty * 200;
      if (isWeight) return convertUnit(gramsOrMl, 'g', targetUnit, target.normalizedKey) ?? gramsOrMl;
      if (isVolume) return convertUnit(gramsOrMl, 'ml', targetUnit, target.normalizedKey) ?? gramsOrMl;
      return Math.round(scaledQty * 100) / 100;
    }
    if (parsed.culinaryUnit === 'prise') {
      if (targetUnit === 'g') return Math.max(1, Math.round(scaledQty));
      if (targetUnit === 'kg') return 0.001;
      return 0.1;
    }
    if (parsed.culinaryUnit === 'scheibe') {
      if (isWeight) {
        const grams = scaledQty * 25;
        return convertUnit(grams, 'g', targetUnit, target.normalizedKey) ?? grams;
      }
      return Math.round(scaledQty * 100) / 100;
    }
  }

  let reqQty = scaledQty;
  let reqUnit: InventoryUnit = parsed.unit ?? targetUnit;

  // 4. Container/package unit conversion (e.g. "1 Packung Nudeln" -> 500 g)
  if (isPackageUnit(reqUnit) && !isPackageUnit(targetUnit)) {
    const defaults = inferPantryDefaults(target.name);
    const contentAmt = catalogEntry?.packageContentAmount ?? defaults.packageContentAmount;
    const contentUnit = catalogEntry?.packageContentUnit ?? defaults.packageContentUnit;
    if (contentAmt && contentUnit) {
      reqQty = reqQty * contentAmt;
      reqUnit = contentUnit;
    }
  }

  // Reverse conversion: recipe in g/ml, pantry in Packung/Beutel with known packageContentAmount
  if (!isPackageUnit(reqUnit) && isPackageUnit(targetUnit)) {
    const defaults = inferPantryDefaults(target.name);
    const contentAmt = catalogEntry?.packageContentAmount ?? defaults.packageContentAmount;
    const contentUnit = catalogEntry?.packageContentUnit ?? defaults.packageContentUnit;
    if (contentAmt && contentUnit) {
      const inContentUnit = convertUnit(reqQty, reqUnit, contentUnit, target.normalizedKey);
      if (inContentUnit !== null && contentAmt > 0) {
        return Math.round((inContentUnit / contentAmt) * 100) / 100;
      }
    }
  }

  const converted = convertUnit(reqQty, reqUnit, targetUnit, target.normalizedKey);
  return converted !== null ? converted : reqQty;
}

/**
 * Evaluates recipe ingredients against current pantry stock (including 1000 g = 1 kg, 1000 ml = 1 l,
 * and staple `inStock === true`) and returns exact missing difference quantities.
 */
export function evaluateRecipeAgainstPantry(
  ingredients: string[],
  pantry: PantryItem[],
  portionFactor = 1
): {
  stockStatus: 'complete' | 'partial' | 'missing';
  matchedCount: number;
  totalCount: number;
  missingIngredients: Array<{ name: string; quantity?: string; normalizedKey: string }>;
} {
  const factor = Math.max(0.25, Math.min(20, Number.isFinite(portionFactor) ? portionFactor : 1));
  const missingIngredients: Array<{ name: string; quantity?: string; normalizedKey: string }> = [];
  let matchedCount = 0;
  let totalCount = 0;

  for (const rawLine of ingredients) {
    const parsed = parseRecipeIngredientLine(rawLine);
    if (!parsed.normalizedKey) continue;
    totalCount += 1;
    // Wasser, Salz und Pfeffer gelten als vorhanden
    if (isIgnoredIngredientLine(rawLine)) {
      matchedCount += 1;
      continue;
    }

    const matched = findBestPantryMatch(pantry, parsed.normalizedKey);
    const hit = matched?.item;

    if (!hit) {
      missingIngredients.push({
        name: parsed.name,
        normalizedKey: parsed.normalizedKey,
        quantity:
          parsed.quantity && parsed.unit
            ? `${Math.round(parsed.quantity * factor * 10) / 10} ${parsed.unit}`
            : undefined,
      });
      continue;
    }

    if (hit.trackingMode === 'staple') {
      if (hit.inStock) matchedCount += 1;
      else missingIngredients.push({ name: hit.name, normalizedKey: hit.normalizedKey });
      continue;
    }

    const needed = resolveRequiredAmountInTargetUnit({ parsed, target: hit, factor });
    if (hit.quantity >= needed - 0.001) {
      matchedCount += 1;
    } else {
      const diff = Math.max(0.1, Math.round((needed - hit.quantity) * 10) / 10);
      missingIngredients.push({
        name: hit.name,
        normalizedKey: hit.normalizedKey,
        quantity: `${diff} ${hit.unit}`,
      });
    }
  }

  const stockStatus =
    totalCount === 0 || matchedCount === totalCount
      ? 'complete'
      : matchedCount > 0
        ? 'partial'
        : 'missing';

  return { stockStatus, matchedCount, totalCount, missingIngredients };
}

/**
 * Deducts recipe ingredients proportionally from pantry (`quantity` items with stock > 0, min 0; `staple` items stay `inStock: true`).
 * Uses ranked exact matching (`findBestPantryMatch`) to avoid spice/compound collisions (e.g. `Knoblauch` vs `Chili Knoblauch Gewürz`),
 * handles missing quantities, plurals/parentheses, culinary units, and package conversions.
 */
export function deductRecipeIngredientsFromPantry(
  current: PantryItem[],
  ingredients: string[],
  portionFactor: number,
  catalog: ProductCatalogEntry[] = []
): {
  nextItems: PantryItem[];
  deductedCount: number;
  deductedDetails: Array<{ name: string; deducted: number; remaining: number; unit: InventoryUnit }>;
} {
  const factor = Math.max(0.25, Math.min(20, Number.isFinite(portionFactor) ? portionFactor : 1));
  const next = current.map((i) => ({ ...i }));
  const catalogByKey = new Map<string, ProductCatalogEntry>();
  for (const c of catalog) catalogByKey.set(c.normalizedKey, c);
  const nowIso = new Date().toISOString();
  let deductedCount = 0;
  const deductedDetails: Array<{ name: string; deducted: number; remaining: number; unit: InventoryUnit }> = [];

  for (const rawLine of ingredients) {
    const parsed = parseRecipeIngredientLine(rawLine);
    if (!parsed.normalizedKey) continue;

    // Ranked exact match (prevents "Knoblauch" hitting "Chili Knoblauch Gewürz" and prefers stocked quantity items)
    const matched = findBestPantryMatch(next, parsed.normalizedKey);
    if (!matched) continue;

    const idx = matched.index;
    const target = next[idx];
    // Staple items ("Basis") are NOT deducted when completing a meal — they remain `inStock: true`
    if (target.trackingMode === 'staple') continue;

    const prevQty = Math.max(0, target.quantity);
    if (prevQty <= 0) continue;

    const catalogEntry =
      catalogByKey.get(target.normalizedKey) ??
      catalogByKey.get(normalizeIngredientKey(target.name));
    const deductAmt = Math.max(
      0,
      resolveRequiredAmountInTargetUnit({ parsed, target, factor, catalogEntry })
    );
    if (deductAmt <= 0) continue;

    const remaining = Math.max(0, Math.round((prevQty - deductAmt) * 100) / 100);
    const actualDeducted = Math.round((prevQty - remaining) * 100) / 100;
    if (actualDeducted <= 0) continue;

    next[idx] = {
      ...target,
      quantity: remaining,
      inStock: remaining > 0,
      updatedAt: nowIso,
    };
    deductedCount += 1;

    const displayUnit: InventoryUnit = target.unit === 'Stück' ? 'Stk.' : target.unit;
    const existingDetail = deductedDetails.find(
      (d) => d.name === target.name && d.unit === displayUnit
    );
    if (existingDetail) {
      existingDetail.deducted = Math.round((existingDetail.deducted + actualDeducted) * 100) / 100;
      existingDetail.remaining = remaining;
    } else {
      deductedDetails.push({
        name: target.name,
        deducted: actualDeducted,
        remaining,
        unit: displayUnit,
      });
    }
  }

  return { nextItems: next, deductedCount, deductedDetails };
}
