import { findBestPantryMatch, normalizeIngredientKey, parseRecipeIngredient } from '../../shared/ingredientMatching.js';
import { normalizeShoppingIngredient, shoppingDedupeKey } from '../../shared/shoppingIngredient.js';
import type { PantryItem } from '../../shared/types.js';
import { evaluateRecipeAgainstPantry } from '../inventoryStore.js';

export interface RecipeShoppingEntry {
  name: string;
}

/** Vorrat „zur Neige“: leer, oder Menge liegt auf/unter dem Mindestbestand. */
function isPantryLow(item: PantryItem): boolean {
  if (item.trackingMode === 'staple') return !item.inStock;
  if (item.quantity <= 0) return true;
  return typeof item.minQuantity === 'number' && item.minQuantity > 0 && item.quantity <= item.minQuantity;
}

/**
 * Bestimmt, was von einem Rezept auf die Einkaufsliste kommt: nur normalisierte Produktnamen,
 * ohne Nicht-Einkaufsartikel, ohne ausreichend vorrätige Zutaten und ohne Duplikate
 * (innerhalb des Rezepts und gegen bereits offene Listeneinträge, `openNames`).
 */
export function planRecipeShoppingItems(params: {
  ingredients: string[];
  pantry: PantryItem[];
  portionFactor?: number;
  openNames?: Iterable<string>;
}): RecipeShoppingEntry[] {
  const { ingredients, pantry, portionFactor = 1 } = params;
  const seen = new Set<string>();
  for (const n of params.openNames ?? []) seen.add(shoppingDedupeKey(n));

  const lines = ingredients.filter((l) => typeof l === 'string' && l.trim());
  // Zeilen, die dem Vorrat genügen (Menge/Basis), brauchen keinen Eintrag, auch wenn der Vorrat knapp wird.
  const missingKeys = new Set(
    evaluateRecipeAgainstPantry(lines, pantry, portionFactor).missingIngredients.map((m) => m.normalizedKey)
  );

  const result: RecipeShoppingEntry[] = [];
  for (const line of lines) {
    const name = normalizeShoppingIngredient(line);
    if (!name) continue;
    const parsedKey = parseRecipeIngredient(line).normalizedKey;
    if (!parsedKey) continue;

    let needed = false;
    const direct = findBestPantryMatch(pantry, parsedKey);
    if (direct) {
      // Pantry-Treffer: fehlende Menge (evaluate) oder knapper Bestand
      needed = missingKeys.has(direct.item.normalizedKey) || missingKeys.has(parsedKey) || isPantryLow(direct.item);
    } else {
      // Kein Treffer unter dem Rezeptnamen: unter dem Produktnamen versuchen (Meersalz -> Salz)
      const byName = findBestPantryMatch(pantry, normalizeIngredientKey(name));
      needed = !byName || isPantryLow(byName.item);
    }
    if (!needed) continue;

    const dedupe = shoppingDedupeKey(name);
    if (seen.has(dedupe)) continue;
    seen.add(dedupe);
    result.push({ name });
  }
  return result;
}

/** Vom Nutzer gewählte Einträge: nur normalisieren, Nicht-Einkaufsartikel und Duplikate entfernen. */
export function normalizeSelectedShoppingItems(
  selected: Array<{ name: string; quantity?: string }>,
  openNames?: Iterable<string>
): Array<{ name: string; quantity?: string }> {
  const seen = new Set<string>();
  for (const n of openNames ?? []) seen.add(shoppingDedupeKey(n));
  const result: Array<{ name: string; quantity?: string }> = [];
  for (const s of selected) {
    const name = normalizeShoppingIngredient(s.name);
    if (!name) continue;
    const key = shoppingDedupeKey(name);
    if (seen.has(key)) continue;
    seen.add(key);
    result.push({ name, ...(s.quantity ? { quantity: s.quantity } : {}) });
  }
  return result;
}
