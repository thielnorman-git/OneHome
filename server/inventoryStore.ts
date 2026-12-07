import fs from 'node:fs/promises';
import path from 'node:path';
import type {
  InventoryLocation,
  InventoryShelfLifeClass,
  InventoryTrackingMode,
  InventoryUnit,
  PantryItem,
  ProductCatalogEntry,
  ShoppingCategory,
} from '../shared/types.js';

const DATA_DIR = path.resolve(process.cwd(), 'data');
export const INVENTORY_FILE = path.join(DATA_DIR, 'inventory.json');
export const PRODUCT_CATALOG_FILE = path.join(DATA_DIR, 'productCatalog.json');

interface InventoryDiskFile {
  version: 1;
  updatedAt: string;
  items: PantryItem[];
}

interface ProductCatalogDiskFile {
  version: 1;
  updatedAt: string;
  entries: ProductCatalogEntry[];
}

export function normalizeInventoryKey(name: string): string {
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

export function parseQuantityAndUnit(raw?: string): { quantity: number; unit: InventoryUnit } {
  if (!raw || !raw.trim()) return { quantity: 1, unit: 'Stück' };
  const s = raw.trim().replace(',', '.');
  const m = s.match(/^(\d+(?:\.\d+)?)\s*(.*)$/);
  const qty = m ? Math.max(0.01, parseFloat(m[1])) : 1;
  const uRaw = (m ? m[2] : s).trim().toLowerCase();

  if (uRaw === 'kg' || uRaw.startsWith('kilo')) return { quantity: qty, unit: 'kg' };
  if (uRaw === 'g' || uRaw === 'gr' || uRaw.startsWith('gram')) return { quantity: qty, unit: 'g' };
  if (uRaw === 'ml' || uRaw.startsWith('milli')) return { quantity: qty, unit: 'ml' };
  if (uRaw === 'l' || uRaw.startsWith('liter') || uRaw.startsWith('litre')) return { quantity: qty, unit: 'l' };
  if (uRaw.startsWith('pack') || uRaw.startsWith('pkg') || uRaw.startsWith('pck') || uRaw.startsWith('dose') || uRaw.startsWith('glas') || uRaw.startsWith('becher')) {
    return { quantity: qty, unit: 'Packung' };
  }
  return { quantity: qty, unit: 'Stück' };
}

export function inferPantryDefaults(name: string): {
  trackingMode: InventoryTrackingMode;
  location: InventoryLocation;
  shelfLifeClass: InventoryShelfLifeClass;
  defaultUnit: InventoryUnit;
} {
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

  // Fresh 5-day perishables
  if (/(fleisch|hack|hähnchen|huhn|pute|rind|schwein|lachs|fisch|garnele|salat|rucola|spinat|beere|erdbeer|himbeer|heidelbeer|blaubeer|kräuter|frisch)/.test(n)) {
    return {
      trackingMode: 'quantity',
      location: 'Kühlschrank',
      shelfLifeClass: 'fresh_5d',
      defaultUnit: 'g',
    };
  }

  // Eggs & longer-fresh 28-day class
  if (/(^eier$|\beier\b|^ei$|butter|parmesan|hartkäse|emmental|gouda am stück|bergkäse|karotte|möhre|apfel|äpfel|kartoffel|zwiebel|knoblauch)/.test(n)) {
    return {
      trackingMode: 'quantity',
      location: /(kartoffel|zwiebel|knoblauch)/.test(n) ? 'Vorratsschrank' : 'Kühlschrank',
      shelfLifeClass: 'eggs_28d',
      defaultUnit: /(eier|apfel|äpfel|zwiebel|knoblauch)/.test(n) ? 'Stück' : 'g',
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
  if (/(milch|joghurt|quark|sahne|frischkäse|mozzarella|käse|schinken|salami|wurst|aufschnitt|tomate|gurke|paprika|brokkoli|zucchini|pilz|champignon|avocado|banane|obst|gemüse|tofu|hummus)/.test(n)) {
    return {
      trackingMode: 'quantity',
      location: 'Kühlschrank',
      shelfLifeClass: 'chilled_14d',
      defaultUnit: /(milch|sahne)/.test(n) ? 'l' : /(joghurt|quark|käse|wurst|schinken|salami)/.test(n) ? 'g' : 'Stück',
    };
  }

  // Stable dry pantry goods
  return {
    trackingMode: 'quantity',
    location: 'Vorratsschrank',
    shelfLifeClass: 'stable',
    defaultUnit: /(mehl|nudel|pasta|spaghetti|reis|hafer|müsli|kaffee)/.test(n) ? 'g' : 'Packung',
  };
}

/**
 * Converts a quantity between compatible units (`g <-> kg`, `ml <-> l`).
 * Returns null if units are incompatible.
 */
export function convertUnit(qty: number, from: InventoryUnit, to: InventoryUnit): number | null {
  if (from === to) return qty;
  if (from === 'g' && to === 'kg') return qty / 1000;
  if (from === 'kg' && to === 'g') return qty * 1000;
  if (from === 'ml' && to === 'l') return qty / 1000;
  if (from === 'l' && to === 'ml') return qty * 1000;
  return null;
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
  const unit: InventoryUnit =
    raw.unit === 'g' ||
    raw.unit === 'kg' ||
    raw.unit === 'ml' ||
    raw.unit === 'l' ||
    raw.unit === 'Stück' ||
    raw.unit === 'Packung'
      ? raw.unit
      : defaults.defaultUnit;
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
  try {
    const raw = await fs.readFile(INVENTORY_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Partial<InventoryDiskFile> | PantryItem[];
    const list = Array.isArray(parsed)
      ? parsed
      : Array.isArray(parsed.items)
        ? parsed.items
        : [];
    return list.map(cleanPantryItem);
  } catch {
    return [];
  }
}

export async function saveInventoryStore(items: PantryItem[]): Promise<PantryItem[]> {
  await fs.mkdir(DATA_DIR, { recursive: true });
  const cleaned = items.map(cleanPantryItem);
  const payload: InventoryDiskFile = {
    version: 1,
    updatedAt: new Date().toISOString(),
    items: cleaned,
  };
  await fs.writeFile(INVENTORY_FILE, JSON.stringify(payload, null, 2), 'utf8');
  return cleaned;
}

export function cleanCatalogEntry(raw: Partial<ProductCatalogEntry>): ProductCatalogEntry {
  const name = String(raw.name ?? '').trim() || 'Artikel';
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
  const defaultUnit: InventoryUnit =
    raw.defaultUnit === 'g' ||
    raw.defaultUnit === 'kg' ||
    raw.defaultUnit === 'ml' ||
    raw.defaultUnit === 'l' ||
    raw.defaultUnit === 'Stück' ||
    raw.defaultUnit === 'Packung'
      ? raw.defaultUnit
      : defaults.defaultUnit;

  return {
    id: String(raw.id || `cat-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`),
    name,
    normalizedKey: normalizeInventoryKey(name),
    defaultUnit,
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
  try {
    const raw = await fs.readFile(PRODUCT_CATALOG_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Partial<ProductCatalogDiskFile> | ProductCatalogEntry[];
    const list = Array.isArray(parsed)
      ? parsed
      : Array.isArray(parsed.entries)
        ? parsed.entries
        : [];
    return list.map(cleanCatalogEntry);
  } catch {
    return [];
  }
}

export async function saveProductCatalogStore(
  entries: ProductCatalogEntry[]
): Promise<ProductCatalogEntry[]> {
  await fs.mkdir(DATA_DIR, { recursive: true });
  const cleaned = entries.map(cleanCatalogEntry);
  const payload: ProductCatalogDiskFile = {
    version: 1,
    updatedAt: new Date().toISOString(),
    entries: cleaned,
  };
  await fs.writeFile(PRODUCT_CATALOG_FILE, JSON.stringify(payload, null, 2), 'utf8');
  return cleaned;
}

/**
 * Self-learning catalog: automatically adds any new product (from OneHome shopping list, Bring! sync, or basics)
 * whose `normalizedKey` is not yet in `data/productCatalog.json`, using smart keyword defaults.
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
    const trimmed = c.name.trim();
    if (!trimmed) continue;
    const key = normalizeInventoryKey(trimmed);
    if (!key || existingKeys.has(key)) continue;

    const defaults = inferPantryDefaults(trimmed);
    const parsedQty = c.quantity?.trim() ? parseQuantityAndUnit(c.quantity) : null;
    additions.push(
      cleanCatalogEntry({
        name: trimmed,
        defaultUnit: c.defaultUnit ?? (parsedQty ? parsedQty.unit : defaults.defaultUnit),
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
 * Books purchased items (from OneHome shopping list or Bring! sync) into `data/inventory.json`,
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
    const parsed = parseQuantityAndUnit(p.quantity);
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
        const converted = convertUnit(parsed.quantity, parsed.unit, target.unit);
        const addAmt = converted !== null ? converted : parsed.quantity;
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
      const catEntry = catalogByKey.get(key);
      const defaults = inferPantryDefaults(trimmedName);
      const trackingMode = catEntry?.trackingMode ?? defaults.trackingMode;
      const location = catEntry?.defaultLocation ?? defaults.location;
      const shelfLifeClass = catEntry?.defaultShelfLifeClass ?? defaults.shelfLifeClass;
      const useParsedUnit = Boolean(p.quantity?.trim());
      const unit = useParsedUnit ? parsed.unit : (catEntry?.defaultUnit ?? defaults.defaultUnit);

      next.unshift(
        cleanPantryItem({
          name: trimmedName,
          trackingMode,
          quantity: trackingMode === 'staple' ? 0 : parsed.quantity,
          unit,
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
  { name: 'Passierte Tomaten', trackingMode: 'quantity', quantity: 2, unit: 'Packung', location: 'Vorratsschrank', shelfLifeClass: 'stable', minQuantity: 1 },
  { name: 'Zwiebeln', trackingMode: 'quantity', quantity: 4, unit: 'Stück', location: 'Vorratsschrank', shelfLifeClass: 'eggs_28d', minQuantity: 1 },
  { name: 'Knoblauch', trackingMode: 'quantity', quantity: 1, unit: 'Stück', location: 'Vorratsschrank', shelfLifeClass: 'eggs_28d' },
  { name: 'Eier', trackingMode: 'quantity', quantity: 6, unit: 'Stück', location: 'Kühlschrank', shelfLifeClass: 'eggs_28d', minQuantity: 2 },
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
 * Parses a recipe ingredient line like "500 g Spaghetti", "2 Eier", "1,5 l Milch", or "Salz".
 */
export function parseRecipeIngredientLine(line: string): {
  quantity: number | null;
  unit: InventoryUnit | null;
  name: string;
  normalizedKey: string;
} {
  const cleaned = line.trim().replace(/\s+/g, ' ');
  const m = cleaned.match(
    /^(\d+(?:[.,]\d+)?)\s*(kg|g|gr|ml|l|liter|stück|stk\.?|packung|packungen|pck\.?|pkg\.?|dose|dosen|glas|becher|el|tl|prise|prisen)?\s+(.+)$/i
  );
  if (!m) {
    return {
      quantity: null,
      unit: null,
      name: cleaned,
      normalizedKey: normalizeInventoryKey(cleaned),
    };
  }
  const qty = parseFloat(m[1].replace(',', '.'));
  const uRaw = (m[2] ?? '').toLowerCase();
  const restName = m[3].trim();
  let unit: InventoryUnit | null = 'Stück';
  if (uRaw === 'kg') unit = 'kg';
  else if (uRaw === 'g' || uRaw === 'gr') unit = 'g';
  else if (uRaw === 'ml') unit = 'ml';
  else if (uRaw === 'l' || uRaw === 'liter') unit = 'l';
  else if (/^(pack|pck|pkg|dose|glas|becher)/.test(uRaw)) unit = 'Packung';
  else if (/^(el|tl|prise)/.test(uRaw)) unit = null; // spice/staple pinch

  return {
    quantity: Number.isFinite(qty) ? qty : null,
    unit,
    name: restName,
    normalizedKey: normalizeInventoryKey(restName),
  };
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

    const hit = pantry.find(
      (item) =>
        item.normalizedKey === parsed.normalizedKey ||
        parsed.normalizedKey.includes(item.normalizedKey) ||
        item.normalizedKey.includes(parsed.normalizedKey)
    );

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

    const reqQty = (parsed.quantity ?? 1) * factor;
    const reqUnit = parsed.unit ?? hit.unit;
    const conv = convertUnit(reqQty, reqUnit, hit.unit);
    const needed = conv !== null ? conv : reqQty;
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
 * Deducts recipe ingredients proportionally from pantry (`quantity` items only, min 0; `staple` items stay `inStock: true`).
 */
export function deductRecipeIngredientsFromPantry(
  current: PantryItem[],
  ingredients: string[],
  portionFactor: number
): { nextItems: PantryItem[]; deductedCount: number } {
  const factor = Math.max(0.25, Math.min(20, Number.isFinite(portionFactor) ? portionFactor : 1));
  const next = current.map((i) => ({ ...i }));
  const nowIso = new Date().toISOString();
  let deductedCount = 0;

  for (const rawLine of ingredients) {
    const parsed = parseRecipeIngredientLine(rawLine);
    if (!parsed.normalizedKey) continue;

    // Find matching pantry item (exact key or substring match)
    const idx = next.findIndex(
      (item) =>
        item.normalizedKey === parsed.normalizedKey ||
        parsed.normalizedKey.includes(item.normalizedKey) ||
        item.normalizedKey.includes(parsed.normalizedKey)
    );
    if (idx < 0) continue;

    const target = next[idx];
    // Staple items are NOT deducted when cooking — they remain `inStock: true`
    if (target.trackingMode === 'staple') continue;

    const reqQty = (parsed.quantity ?? 1) * factor;
    const reqUnit = parsed.unit ?? target.unit;
    const converted = convertUnit(reqQty, reqUnit, target.unit);
    const deductAmt = converted !== null ? converted : reqQty;
    const remaining = Math.max(0, Math.round((target.quantity - deductAmt) * 100) / 100);

    next[idx] = {
      ...target,
      quantity: remaining,
      inStock: remaining > 0,
      updatedAt: nowIso,
    };
    deductedCount += 1;
  }

  return { nextItems: next, deductedCount };
}
