import express from 'express';
import type { HubData } from '../../shared/types.js';
import { mergeDuplicateIngredients } from '../../shared/ingredientMatching.js';
import { resolveEffectiveProfileModules } from '../../shared/profilePermissions.js';
import type { AppContext } from '../context.js';
import { saveHubData } from '../hubStore.js';
import { evaluateRecipeAgainstPantry } from '../inventoryStore.js';
import { extractRequestSession } from '../profileStore.js';
import { importChefkochRecipe, searchChefkochRecipes } from '../recipesBring.js';
import { cleanRecipeRecord, saveRecipesStore } from '../recipesStore.js';

/** Chefkoch search and import, and the local recipe book (`data/recipes.json`). */
export function createRecipesRouter(ctx: AppContext) {
  const { state, sessionAuth } = ctx;
  const router = express.Router();

  // ── Chefkoch & Bring! Shopping Sync ──────────────────────────────────────────
  router.get('/api/recipes/chefkoch/search', async (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    const limit = req.query.limit !== undefined ? Number(req.query.limit) : undefined;
    const offset = req.query.offset !== undefined ? Number(req.query.offset) : undefined;
    const result = await searchChefkochRecipes(q, {
      limit: Number.isFinite(limit) ? limit : undefined,
      offset: Number.isFinite(offset) ? offset : undefined,
    });
    res.json(result);
  });

  router.get('/api/recipes/chefkoch/preview', async (req, res) => {
    const urlOrId =
      typeof req.query.url === 'string'
        ? req.query.url
        : typeof req.query.id === 'string'
          ? req.query.id
          : '';
    const result = await importChefkochRecipe(urlOrId);
    res.json(result);
  });

  router.post('/api/recipes/chefkoch/import', async (req, res) => {
    const profiles = state.hub.familyProfiles ?? [];
    const session = extractRequestSession(req, profiles, sessionAuth);
    const eff = resolveEffectiveProfileModules(session.profile, session.isAdmin);
    if (!eff.visible.meals || (!session.isAdmin && session.profile && !session.profile.permissions.canEditMeals)) {
      res.status(403).json({ ok: false, error: 'Forbidden: no permission to import recipes.' });
      return;
    }
    const { url, saveToBook = true } = (req.body ?? {}) as { url?: string; saveToBook?: boolean };
    const result = await importChefkochRecipe(url ?? '');
    if (!result.ok || !result.recipe) {
      res.json(result);
      return;
    }

    // Immediately persist imported Chefkoch recipe as a full standalone local record in `data/recipes.json`
    if (saveToBook !== false) {
      const profiles = state.hub.familyProfiles ?? [];
      const session = extractRequestSession(req, profiles, sessionAuth);
      const creatorName =
        session.profile?.displayName || session.profile?.name || (session.isAdmin ? 'Admin' : undefined);

      const importedUrl = (result.recipe.url ?? '').trim();
      const existingMatch = state.recipes.find(
        (r) =>
          (importedUrl && (r.sourceUrl === importedUrl || r.url === importedUrl)) ||
          r.title.trim().toLowerCase() === result.recipe!.title.trim().toLowerCase()
      );

      const savedRecord = cleanRecipeRecord({
        ...(existingMatch ? { id: existingMatch.id, createdAt: existingMatch.createdAt } : {}),
        title: result.recipe.title,
        sourceType: 'chefkoch',
        sourceUrl: importedUrl || undefined,
        url: importedUrl || undefined,
        ingredients: mergeDuplicateIngredients(result.recipe.ingredients ?? []),
        instructions: result.recipe.instructions ?? '',
        servings: result.recipe.servings,
        prepTime: result.recipe.prepTime,
        imageUrl: result.recipe.imageUrl,
        createdByProfileId: existingMatch?.createdByProfileId ?? session.profile?.id,
        createdByName: existingMatch?.createdByName ?? creatorName,
        updatedAt: new Date().toISOString(),
      });

      const nextList = existingMatch
        ? state.recipes.map((r) => (r.id === existingMatch.id ? savedRecord : r))
        : [savedRecord, ...state.recipes];

      state.recipes = await saveRecipesStore(nextList);
      state.hub = await saveHubData({
        ...state.hub,
        savedRecipes: state.recipes,
      });

      res.json({
        ok: true,
        recipe: {
          ...result.recipe,
          id: savedRecord.id,
          ingredients: savedRecord.ingredients,
          structuredIngredients: savedRecord.structuredIngredients,
          instructions: savedRecord.instructions,
          servings: savedRecord.servings,
        },
        savedRecipe: savedRecord,
        recipes: state.recipes,
      });
      return;
    }

    res.json(result);
  });

  // Live recipe list from `data/recipes.json` with automatic Pantry stock evaluation (`complete` | `partial` | `missing`)
  router.get('/api/recipes', (req, res) => {
    const profiles = state.hub.familyProfiles ?? [];
    const session = extractRequestSession(req, profiles, sessionAuth);
    const eff = resolveEffectiveProfileModules(session.profile, session.isAdmin);
    if (!eff.visible.meals) {
      res.status(403).json({ ok: false, error: 'Forbidden.' });
      return;
    }
    const recipes = state.recipes.map((rec) => {
      const match = evaluateRecipeAgainstPantry(rec.ingredients ?? [], state.inventory, 1);
      return {
        ...rec,
        stockStatus: match.stockStatus,
        matchedCount: match.matchedCount,
        totalCount: match.totalCount,
        missingIngredients: match.missingIngredients,
      };
    });
    res.json({ ok: true, recipes });
  });

  // Persistent Recipe Edit (`PUT /api/recipes/:id`) in `data/recipes.json` with normalizedKey recalculation & mealCalendar sync
  router.put('/api/recipes/:id', async (req, res) => {
    const profiles = state.hub.familyProfiles ?? [];
    const session = extractRequestSession(req, profiles, sessionAuth);
    const eff = resolveEffectiveProfileModules(session.profile, session.isAdmin);
    if (!eff.visible.meals || (!session.isAdmin && session.profile && !session.profile.permissions.canEditMeals)) {
      res.status(403).json({ ok: false, error: 'Forbidden.' });
      return;
    }

    const { id } = req.params;
    const body = (req.body ?? {}) as Partial<import('../../shared/types.js').MealRecipe>;
    const title = String(body.title ?? '').trim();
    if (!title) {
      res.status(400).json({ ok: false, error: 'Recipe title is required.' });
      return;
    }

    const prevRecipe = state.recipes.find((r) => r.id === id);
    const creatorName =
      session.profile?.displayName || session.profile?.name || (session.isAdmin ? 'Admin' : undefined);
    const updatedRecipe = cleanRecipeRecord({
      ...(prevRecipe ?? {}),
      ...body,
      id,
      title,
      ingredients: Array.isArray(body.ingredients) ? body.ingredients : (prevRecipe?.ingredients ?? []),
      instructions: body.instructions !== undefined ? body.instructions : (prevRecipe?.instructions ?? ''),
      createdByProfileId: prevRecipe?.createdByProfileId ?? session.profile?.id,
      createdByName: prevRecipe?.createdByName ?? creatorName,
      createdAt: prevRecipe?.createdAt,
      updatedAt: new Date().toISOString(),
    });

    const nextSavedRecipes = prevRecipe
      ? state.recipes.map((r) => (r.id === id ? updatedRecipe : r))
      : [updatedRecipe, ...state.recipes];

    // Also synchronize any embedded copy of this recipe in `mealCalendar` so removed ingredients never reappear
    const nextMealCalendar: NonNullable<HubData['mealCalendar']> = {};
    for (const [dateKey, entry] of Object.entries(state.hub.mealCalendar ?? {})) {
      let slotMatched = false;
      const nextRecipes = entry.recipes ? { ...entry.recipes } : undefined;
      const nextEntry = { ...entry };
      for (const slot of ['breakfast', 'lunch', 'dinner'] as const) {
        const slotRec = nextRecipes?.[slot];
        const matchesById = slotRec?.id === id;
        const matchesByOldTitle =
          prevRecipe &&
          ((slotRec?.title && slotRec.title.toLowerCase() === prevRecipe.title.toLowerCase()) ||
            (entry[slot] && entry[slot].toLowerCase() === prevRecipe.title.toLowerCase()));
        if (matchesById || matchesByOldTitle) {
          slotMatched = true;
          nextEntry[slot] = updatedRecipe.title;
          if (nextRecipes) nextRecipes[slot] = updatedRecipe;
        }
      }
      nextMealCalendar[dateKey] = slotMatched
        ? {
            ...nextEntry,
            ingredients: [...updatedRecipe.ingredients],
            ...(nextRecipes ? { recipes: nextRecipes } : {}),
          }
        : entry;
    }

    state.recipes = await saveRecipesStore(nextSavedRecipes);
    state.hub = await saveHubData({
      ...state.hub,
      savedRecipes: state.recipes,
      mealCalendar: nextMealCalendar,
    });

    res.json({
      ok: true,
      recipe: updatedRecipe,
      recipes: state.recipes,
      mealCalendar: state.hub.mealCalendar,
    });
  });

  // Persistent Recipe Delete (`DELETE /api/recipes/:id`) from `data/recipes.json`
  router.delete('/api/recipes/:id', async (req, res) => {
    const profiles = state.hub.familyProfiles ?? [];
    const session = extractRequestSession(req, profiles, sessionAuth);
    const eff = resolveEffectiveProfileModules(session.profile, session.isAdmin);
    if (!eff.visible.meals || (!session.isAdmin && session.profile && !session.profile.permissions.canEditMeals)) {
      res.status(403).json({ ok: false, error: 'Forbidden.' });
      return;
    }
    const { id } = req.params;
    state.recipes = await saveRecipesStore(state.recipes.filter((r) => r.id !== id));
    state.hub = await saveHubData({
      ...state.hub,
      savedRecipes: state.recipes,
    });
    res.json({ ok: true, recipes: state.recipes });
  });

  return router;
}
