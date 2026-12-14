import crypto from 'node:crypto';
import type { MealRecipe, StructuredIngredient } from '../shared/types.js';
import { openDatabase } from './db/connection.js';
import { collectionUpdatedAt, readCollection, writeCollection } from './db/repo.js';
import { parseRecipeIngredientLine } from './inventoryStore.js';
export function buildStructuredIngredients(ingredients: string[]): StructuredIngredient[] {
  return ingredients
    .map((s) => String(s ?? '').trim())
    .filter(Boolean)
    .map((raw) => {
      const p = parseRecipeIngredientLine(raw);
      return {
        raw,
        rawText: raw,
        name: p.name,
        normalizedKey: p.normalizedKey,
        amount: p.quantity,
        unit: p.unit,
      };
    });
}

export function cleanRecipeRecord(raw: Partial<MealRecipe>): MealRecipe {
  const title = String(raw.title ?? '').trim() || 'Rezept';
  const ingredients = Array.isArray(raw.ingredients)
    ? raw.ingredients.map((s) => String(s ?? '').trim()).filter(Boolean)
    : [];
  const structuredIngredients = buildStructuredIngredients(ingredients);
  const sourceUrl = String(raw.sourceUrl ?? raw.url ?? '').trim() || undefined;
  const sourceType: 'local' | 'chefkoch' =
    raw.sourceType === 'chefkoch' || (sourceUrl && /chefkoch\.de/i.test(sourceUrl))
      ? 'chefkoch'
      : 'local';

  // Normalize servings cleanly (keep numeric base servings string like "4")
  let servings: string | undefined;
  if (raw.servings !== undefined && String(raw.servings).trim()) {
    const m = String(raw.servings).match(/\d+/);
    servings = m ? m[0] : String(raw.servings).trim();
  }

  const nowIso = new Date().toISOString();
  return {
    id: String(raw.id || `rec-${crypto.randomUUID()}`),
    title,
    sourceType,
    ...(sourceUrl ? { sourceUrl, url: sourceUrl } : {}),
    ingredients,
    structuredIngredients,
    instructions: String(raw.instructions ?? '').trim(),
    ...(servings ? { servings } : {}),
    ...(raw.prepTime ? { prepTime: String(raw.prepTime).trim() } : {}),
    ...(raw.imageUrl ? { imageUrl: String(raw.imageUrl).trim() } : {}),
    ...(Array.isArray(raw.tags) && raw.tags.length > 0 ? { tags: raw.tags.map(String).filter(Boolean) } : {}),
    ...(raw.createdByProfileId ? { createdByProfileId: raw.createdByProfileId } : {}),
    ...(raw.createdByName ? { createdByName: raw.createdByName } : {}),
    createdAt: raw.createdAt || nowIso,
    updatedAt: raw.updatedAt || nowIso,
  };
}

/**
 * Loads the recipe book (table `recipes`). The first start imports `recipes.json` and
 * `hub.savedRecipes` (see `db/autoImport.ts`); only a never written table takes the given ones.
 */
export async function loadRecipesStore(legacyHubRecipes?: MealRecipe[]): Promise<MealRecipe[]> {
  const db = openDatabase();
  if (collectionUpdatedAt(db, 'recipes') === undefined && legacyHubRecipes?.length) {
    return saveRecipesStore(legacyHubRecipes);
  }
  return readCollection<MealRecipe>(db, 'recipes').map(cleanRecipeRecord);
}

export async function saveRecipesStore(recipes: MealRecipe[]): Promise<MealRecipe[]> {
  const cleaned = recipes.map(cleanRecipeRecord);
  writeCollection(openDatabase(), 'recipes', cleaned);
  return cleaned;
}
