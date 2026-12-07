import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { MealRecipe, StructuredIngredient } from '../shared/types.js';
import { parseRecipeIngredientLine } from './inventoryStore.js';

const DATA_DIR = path.resolve(process.cwd(), 'data');
export const RECIPES_FILE = path.join(DATA_DIR, 'recipes.json');

interface RecipesDiskFile {
  version: 1;
  updatedAt: string;
  recipes: MealRecipe[];
}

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
 * Loads recipes from `data/recipes.json`.
 * If `data/recipes.json` does not exist yet, migrates existing `hub.savedRecipes` once without data loss.
 */
export async function loadRecipesStore(legacyHubRecipes?: MealRecipe[]): Promise<MealRecipe[]> {
  try {
    const raw = await fs.readFile(RECIPES_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Partial<RecipesDiskFile> | MealRecipe[];
    const list = Array.isArray(parsed)
      ? parsed
      : Array.isArray(parsed.recipes)
        ? parsed.recipes
        : [];
    return list.map(cleanRecipeRecord);
  } catch {
    const migrated = (legacyHubRecipes ?? []).map(cleanRecipeRecord);
    if (migrated.length > 0) {
      await saveRecipesStore(migrated);
    }
    return migrated;
  }
}

export async function saveRecipesStore(recipes: MealRecipe[]): Promise<MealRecipe[]> {
  await fs.mkdir(DATA_DIR, { recursive: true });
  const cleaned = recipes.map(cleanRecipeRecord);
  const payload: RecipesDiskFile = {
    version: 1,
    updatedAt: new Date().toISOString(),
    recipes: cleaned,
  };
  await fs.writeFile(RECIPES_FILE, JSON.stringify(payload, null, 2), 'utf8');
  return cleaned;
}
