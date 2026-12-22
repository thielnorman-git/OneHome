import { convertIngredientQuantity, findBestPantryMatch, normalizeIngredientKey, parseRecipeIngredient } from '../../shared/ingredientMatching.js';
import {
  collectShoppingNeeds,
  shoppingDedupeKey,
  shoppingQuantityFor,
  type ShoppingNeed,
} from '../../shared/shoppingIngredient.js';
import { lookupPackSize } from '../../shared/packageSizes.js';
import type { PantryItem } from '../../shared/types.js';
import {
  evaluateRecipeAgainstPantry,
  isPackageUnit,
  normalizeInventoryUnit,
  requiredPantryAmount,
} from '../inventoryStore.js';

export interface RecipeShoppingEntry {
  name: string;
  quantity?: string;
}

/** Vorrat „zur Neige“: leer, oder Menge liegt auf/unter dem Mindestbestand. */
function isPantryLow(item: PantryItem): boolean {
  if (item.trackingMode === 'staple') return !item.inStock;
  if (item.quantity <= 0) return true;
  return typeof item.minQuantity === 'number' && item.minQuantity > 0 && item.quantity <= item.minQuantity;
}

function findForNeed(pantry: PantryItem[], need: ShoppingNeed): PantryItem | undefined {
  for (const line of need.lines) {
    const direct = findBestPantryMatch(pantry, parseRecipeIngredient(line).normalizedKey);
    if (direct) return direct.item;
  }
  // Kein Treffer unter dem Rezeptnamen: unter dem Produktnamen versuchen (Toast -> Toastbrot)
  return findBestPantryMatch(pantry, normalizeIngredientKey(need.name))?.item;
}

/**
 * Zieht den Vorrat vom Bedarf ab, soweit die Einheiten zueinander passen. Alle Mengenarten teilen sich
 * denselben Restbestand: 3 Zwiebeln im Vorrat decken nicht zugleich „200 g“ und „3 Stück“.
 */
function subtractStock(need: ShoppingNeed, item: PantryItem): ShoppingNeed {
  const rest = { ...need };
  let left = item.quantity;

  const take = (field: 'grams' | 'millilitres' | 'pieces', unit: 'g' | 'ml' | 'Stk.') => {
    const stock = convertIngredientQuantity(left, item.unit, unit, need.key);
    if (stock === null || stock <= 0 || rest[field] <= 0) return;
    const used = Math.min(rest[field], stock);
    rest[field] -= used;
    left *= 1 - used / stock;
  };
  take('grams', 'g');
  take('millilitres', 'ml');
  take('pieces', 'Stk.');

  if (rest.packs > 0) {
    // Vorrat in Gebinden („1 Dose“) oder in der Inhaltseinheit eines bekannten Gebindes („400 g“)
    const pack = lookupPackSize(need.key);
    let stockPacks = 0;
    if (isPackageUnit(item.unit)) {
      if (!need.packWord || normalizeInventoryUnit(need.packWord) === item.unit) stockPacks = left;
    } else if (pack && pack.base !== 'Stk.') {
      const inBase = convertIngredientQuantity(left, item.unit, pack.base, need.key);
      if (inBase !== null) stockPacks = inBase / pack.amount;
    }
    rest.packs = Math.max(0, rest.packs - stockPacks);
  }
  return rest;
}

/**
 * Bestimmt, was von einem Rezept auf die Einkaufsliste kommt: nur normalisierte Produktnamen
 * (Menge nur bei mehreren Stück/Gebinden), ohne Nicht-Einkaufsartikel, ohne ausreichend vorrätige
 * Zutaten und ohne Duplikate (innerhalb des Rezepts und gegen offene Listeneinträge, `openNames`).
 */
export function planRecipeShoppingItems(params: {
  ingredients: string[];
  pantry: PantryItem[];
  portionFactor?: number;
  openNames?: Iterable<string>;
}): RecipeShoppingEntry[] {
  const { ingredients, pantry, portionFactor = 1 } = params;
  const open = new Set(Array.from(params.openNames ?? [], shoppingDedupeKey));

  const result: RecipeShoppingEntry[] = [];
  for (const need of collectShoppingNeeds(ingredients, portionFactor)) {
    if (open.has(need.dedupeKey)) continue;

    let buy = need;
    const item = findForNeed(pantry, need);
    if (item) {
      const low = isPantryLow(item);
      if (item.trackingMode === 'staple') {
        if (!low) continue;
      } else {
        const required = need.lines.reduce(
          (sum, line) => sum + requiredPantryAmount(line, item, portionFactor),
          0
        );
        const short =
          item.quantity < required - 0.001 ||
          evaluateRecipeAgainstPantry(need.lines, pantry, portionFactor).missingIngredients.length > 0;
        if (!short && !low) continue;
        buy = subtractStock(need, item);
      }
    }

    const quantity = shoppingQuantityFor(buy);
    result.push({ name: need.name, ...(quantity ? { quantity } : {}) });
  }
  return result;
}

/**
 * Vom Nutzer gewählte Zutaten: wie oben normalisiert; der Vorrat mindert nur die Menge, er streicht nichts.
 * `name` darf die ganze Rezeptzeile sein. Eine mitgeschickte `quantity` ist bereits skaliert und ersetzt eine
 * Mengenangabe im Namen; Zeilen ohne `quantity` werden mit dem Portionsfaktor gerechnet.
 */
export function normalizeSelectedShoppingItems(
  selected: Array<{ name: string; quantity?: string }>,
  openNames?: Iterable<string>,
  portionFactor = 1,
  pantry: PantryItem[] = []
): RecipeShoppingEntry[] {
  const open = new Set(Array.from(openNames ?? [], shoppingDedupeKey));
  const lines = selected.map((s) => {
    if (!s.quantity) return s.name;
    const name = /^\s*(\d|[½¼¾⅓⅔])/.test(s.name) ? parseRecipeIngredient(s.name).name : s.name;
    return { line: `${s.quantity} ${name}`, factor: 1 };
  });
  return collectShoppingNeeds(lines, portionFactor)
    .filter((need) => !open.has(need.dedupeKey))
    .map((need) => {
      const item = findForNeed(pantry, need);
      const quantity = shoppingQuantityFor(item && item.trackingMode !== 'staple' ? subtractStock(need, item) : need);
      return { name: need.name, ...(quantity ? { quantity } : {}) };
    });
}
