import express from 'express';
import { canEditDomain, resolveEffectiveProfileModules } from '../../shared/profilePermissions.js';
import { isBringConnected, saveSettings } from '../configStore.js';
import type { AppContext } from '../context.js';
import { saveHubData } from '../hubStore.js';
import {
  KITCHEN_BASICS_PRESET,
  bookPurchasesIntoPantry,
  cleanCatalogEntry,
  cleanPantryItem,
  deductRecipeIngredientsFromPantry,
  importKitchenBasicsIntoPantry,
  learnProductsIntoCatalog,
  saveInventoryStore,
  saveProductCatalogStore,
} from '../inventoryStore.js';
import type { createBringSync } from '../lib/bringSync.js';
import { normalizeSelectedShoppingItems, planRecipeShoppingItems } from '../lib/recipeShopping.js';
import { redactBringSettings } from '../lib/settingsSanitize.js';
import { logEvent } from '../logger.js';
import type { createSessionGuards } from '../middleware/sessionGuards.js';
import { extractRequestSession } from '../profileStore.js';
import {
  fetchBringListItems,
  inferBringItemCategory,
  listBringLists,
  removeItemsFromBring,
  sendItemsToBring,
} from '../recipesBring.js';
import { shoppingDedupeKey } from '../../shared/shoppingIngredient.js';

type Deps = Pick<
  ReturnType<typeof createBringSync>,
  | 'persistBringAuthIfChanged'
  | 'withBringSession'
  | 'reportBringSyncOutcome'
  | 'isBringConfiguredForAutoSync'
  | 'runBringAutoReconcile'
  | 'withBringViewList'
> &
  Pick<
    ReturnType<typeof createSessionGuards>,
    | 'requireAdminProfile'
    | 'requireShoppingEditor'
    | 'requireBringViewer'
    | 'requireInventoryAccess'
    | 'requireInventoryWrite'
  >;

/** Bring!, household pantry, product catalog and the transfer of recipes to the shopping list. */
export function createShoppingRouter(ctx: AppContext, deps: Deps) {
  const { state, sessionAuth } = ctx;
  const {
    persistBringAuthIfChanged,
    withBringSession,
    reportBringSyncOutcome,
    isBringConfiguredForAutoSync,
    runBringAutoReconcile,
    withBringViewList,
    requireAdminProfile,
    requireShoppingEditor,
    requireBringViewer,
    requireInventoryAccess,
    requireInventoryWrite,
  } = deps;
  const router = express.Router();

  router.post('/api/bring/lists', async (req, res) => {
    // Accepts raw credentials and persists tokens -> admin only
    if (!requireAdminProfile(req, res)) return;
    const { email, password, accessToken, refreshToken, userUuid } = (req.body ?? {}) as {
      email?: string;
      password?: string;
      accessToken?: string;
      refreshToken?: string;
      userUuid?: string;
    };
    // Only persist tokens when the request used the stored credentials (not ad-hoc test credentials)
    const usedStoredCredentials = !email && !password && !accessToken && !refreshToken && !userUuid;
    const result = await withBringSession(async () => {
      const listed = await listBringLists({
        email: email ?? state.settings.bring.email,
        password: password ?? state.settings.bring.password,
        accessToken: accessToken ?? state.settings.bring.accessToken,
        refreshToken: refreshToken ?? state.settings.bring.refreshToken,
        userUuid: userUuid ?? state.settings.bring.userUuid,
      });
      if (usedStoredCredentials) await persistBringAuthIfChanged(listed.auth);
      return listed;
    });
    if (
      !usedStoredCredentials &&
      result.ok &&
      result.auth &&
      (result.auth.access_token !== state.settings.bring.accessToken ||
        (result.auth.refresh_token && result.auth.refresh_token !== state.settings.bring.refreshToken))
    ) {
      state.settings = await saveSettings({
        ...state.settings,
        bring: {
          ...state.settings.bring,
          accessToken: result.auth.access_token,
          refreshToken: result.auth.refresh_token || state.settings.bring.refreshToken,
          userUuid: result.auth.uuid || state.settings.bring.userUuid,
        },
      });
    }
    if (!result.ok) reportBringSyncOutcome('list lookup', false, result.error);
    res.json({ ok: result.ok, lists: result.lists, error: result.error });
  });

  router.post('/api/bring/connect', async (req, res) => {
    if (!requireAdminProfile(req, res)) return;
    const body = (req.body ?? {}) as {
      authProvider?: 'email' | 'apple' | 'google' | 'facebook' | 'token';
      email?: string;
      password?: string;
      accessToken?: string;
      refreshToken?: string;
      userUuid?: string;
      listUuid?: string;
      listName?: string;
    };
    const creds = {
      email: body.email?.trim() || state.settings.bring.email,
      password: body.password ?? (body.accessToken ? '' : state.settings.bring.password),
      accessToken: body.accessToken?.trim() || (body.password ? '' : state.settings.bring.accessToken),
      refreshToken: body.refreshToken?.trim() || (body.password ? '' : state.settings.bring.refreshToken),
      userUuid: body.userUuid?.trim() || (body.password ? '' : state.settings.bring.userUuid),
    };

    const result = await listBringLists(creds);
    if (!result.ok || !result.auth) {
      // Stored credentials may have been refreshed before the failure; a single-use token must not get lost
      if (!body.password && !body.accessToken && !body.refreshToken) {
        await persistBringAuthIfChanged(result.auth);
      }
      res.json({ ok: false, lists: [], error: result.error || 'Bring! Anmeldung fehlgeschlagen.' });
      return;
    }

    const pickedList =
      result.lists.find((l) => l.listUuid === body.listUuid) ??
      result.lists.find((l) => l.listUuid === state.settings.bring.listUuid) ??
      result.lists[0];

    const nextBring = {
      ...state.settings.bring,
      enabled: true,
      authProvider: body.authProvider ?? state.settings.bring.authProvider ?? 'email',
      email: body.email?.trim() || result.auth.email || state.settings.bring.email || '',
      password: body.password !== undefined ? body.password : creds.password || '',
      accessToken: result.auth.access_token,
      refreshToken: result.auth.refresh_token || creds.refreshToken || '',
      userUuid: result.auth.uuid,
      listUuid: pickedList?.listUuid ?? body.listUuid ?? result.auth.bringListUUID ?? '',
      listName: pickedList?.name ?? body.listName ?? '',
    };

    state.settings = await saveSettings({ ...state.settings, bring: nextBring });
    logEvent('info', 'bring', `Connected Bring! (${nextBring.authProvider}) -> list "${nextBring.listName || nextBring.listUuid}"`);
    reportBringSyncOutcome('connect', true);
    res.json({
      ok: true,
      lists: result.lists,
      bring: redactBringSettings(state.settings.bring),
      connected: isBringConnected(state.settings.bring),
    });
  });

  router.post('/api/bring/disconnect', async (req, res) => {
    if (!requireAdminProfile(req, res)) return;
    state.settings = await saveSettings({
      ...state.settings,
      bring: {
        enabled: false,
        email: '',
        password: '',
        authProvider: undefined,
        accessToken: '',
        refreshToken: '',
        userUuid: '',
        listUuid: '',
        listName: '',
      },
    });
    logEvent('info', 'bring', 'Disconnected Bring! account');
    res.json({ ok: true, bring: redactBringSettings(state.settings.bring), connected: false });
  });

  router.post('/api/bring/reconcile', async (req, res) => {
    if (!requireShoppingEditor(req, res)) return;
    // The household list comes from the admin settings only; a `listUuid` in the body is ignored
    const result = await runBringAutoReconcile();
    res.json({ ...result, pantry: state.inventory });
  });

  // ── Admin view of another Bring! list ────────────────────────────────────────
  // Works on Bring! directly: never touches the household shopping list, inventory or `settings.bring.listUuid`.

  router.get('/api/bring/lists', async (req, res) => {
    if (!requireBringViewer(req, res, 'read')) return;
    const result = await withBringSession(async () => {
      if (!isBringConnected(state.settings.bring)) {
        return { ok: false, lists: [], error: 'Bring! ist nicht verbunden.' };
      }
      const listed = await listBringLists(state.settings.bring);
      await persistBringAuthIfChanged(listed.auth);
      if (!listed.ok) reportBringSyncOutcome('list lookup', false, listed.error);
      return listed;
    });
    res.json({ ok: result.ok, lists: result.lists, error: result.error });
  });

  function readBringItemName(body: unknown): string {
    const name = (body as { name?: unknown } | undefined)?.name;
    return typeof name === 'string' ? name.trim() : '';
  }

  router.get('/api/bring/lists/:listUuid/items', async (req, res) => {
    if (!requireBringViewer(req, res, 'read')) return;
    const result = await withBringViewList(req.params.listUuid, 'list view', fetchBringListItems);
    res.json({ ok: result.ok, items: 'purchase' in result ? result.purchase : [], error: result.error });
  });

  router.post('/api/bring/lists/:listUuid/items', async (req, res) => {
    if (!requireBringViewer(req, res, 'write')) return;
    const { items } = (req.body ?? {}) as { items?: Array<{ name?: unknown; quantity?: unknown }> };
    const clean = (Array.isArray(items) ? items : []).flatMap((item) => {
      const name = readBringItemName(item);
      return name ? [{ name, quantity: typeof item.quantity === 'string' ? item.quantity : undefined }] : [];
    });
    const result = await withBringViewList(req.params.listUuid, 'list add', (cfg) => sendItemsToBring(cfg, clean));
    res.json({ ok: result.ok, error: result.error });
  });

  router.post('/api/bring/lists/:listUuid/check', async (req, res) => {
    if (!requireBringViewer(req, res, 'write')) return;
    const name = readBringItemName(req.body);
    if (!name) return void res.status(400).json({ ok: false, error: 'Item name is required.' });
    const result = await withBringViewList(req.params.listUuid, 'list check-off', (cfg) =>
      removeItemsFromBring(cfg, [name], 'recently')
    );
    res.json({ ok: result.ok, error: result.error });
  });

  router.delete('/api/bring/lists/:listUuid/items', async (req, res) => {
    if (!requireBringViewer(req, res, 'write')) return;
    const name = readBringItemName(req.body);
    if (!name) return void res.status(400).json({ ok: false, error: 'Item name is required.' });
    const result = await withBringViewList(req.params.listUuid, 'list delete', (cfg) =>
      removeItemsFromBring(cfg, [name])
    );
    res.json({ ok: result.ok, error: result.error });
  });

  // ── Household Pantry / Inventory API (table `pantry_items`, 3-role protected, Guest denied) ──

  router.get('/api/inventory', (req, res) => {
    const session = requireInventoryAccess(req, res);
    if (!session) return;
    res.json({ ok: true, items: state.inventory });
  });

  router.post('/api/inventory', async (req, res) => {
    const session = requireInventoryWrite(req, res);
    if (!session) return;
    const body = (req.body ?? {}) as Partial<import('../../shared/types.js').PantryItem>;
    const name = String(body.name ?? '').trim();
    if (!name) {
      res.status(400).json({ ok: false, error: 'Item name is required.' });
      return;
    }
    const item = cleanPantryItem({
      ...body,
      name,
      createdByProfileId: session.profile?.id ?? (session.isAdmin ? 'admin' : undefined),
      createdByName:
        session.profile?.displayName || session.profile?.name || (session.isAdmin ? 'Admin' : undefined),
    });
    state.inventory = await saveInventoryStore([item, ...state.inventory]);
    res.status(201).json({ ok: true, item, items: state.inventory });
  });

  router.put('/api/inventory/:id', async (req, res) => {
    const session = requireInventoryWrite(req, res);
    if (!session) return;
    const { id } = req.params;
    const target = state.inventory.find((x) => x.id === id);
    if (!target) {
      res.status(404).json({ ok: false, error: 'Inventory item not found.' });
      return;
    }
    const body = (req.body ?? {}) as Partial<import('../../shared/types.js').PantryItem> & {
      extendDays?: number;
    };
    let nextLastPurchasedAt = body.lastPurchasedAt ?? target.lastPurchasedAt;
    if (typeof body.extendDays === 'number' && body.extendDays > 0) {
      const redDays =
        target.shelfLifeClass === 'fresh_5d'
          ? 5
          : target.shelfLifeClass === 'chilled_14d'
            ? 14
            : target.shelfLifeClass === 'eggs_28d'
              ? 28
              : 0;
      const nowMs = Date.now();
      const curMs = Date.parse(target.lastPurchasedAt) || nowMs;
      const shifted = curMs + body.extendDays * 86_400_000;
      const minFreshMs = redDays > 0 ? nowMs - Math.max(0, redDays - body.extendDays) * 86_400_000 : nowMs;
      nextLastPurchasedAt = new Date(Math.min(nowMs, Math.max(shifted, minFreshMs))).toISOString();
    }

    const updated = cleanPantryItem({
      ...target,
      ...body,
      id: target.id,
      lastPurchasedAt: nextLastPurchasedAt,
      updatedAt: new Date().toISOString(),
    });
    state.inventory = await saveInventoryStore(
      state.inventory.map((x) => (x.id === id ? updated : x))
    );
    res.json({ ok: true, item: updated, items: state.inventory });
  });

  router.delete('/api/inventory/:id', async (req, res) => {
    const session = requireInventoryWrite(req, res);
    if (!session) return;
    const { id } = req.params;
    state.inventory = await saveInventoryStore(state.inventory.filter((x) => x.id !== id));
    res.json({ ok: true, items: state.inventory });
  });

  router.post('/api/inventory/import-basics', async (req, res) => {
    const session = requireInventoryWrite(req, res);
    if (!session) return;
    const creatorName =
      session.profile?.displayName || session.profile?.name || (session.isAdmin ? 'Admin' : undefined);
    const { nextItems, addedCount } = importKitchenBasicsIntoPantry(
      state.inventory,
      creatorName,
      session.profile?.id
    );
    state.inventory = await saveInventoryStore(nextItems);
    // Also populate self-learning Product Catalog with Kitchen Basics
    const learned = learnProductsIntoCatalog(
      state.productCatalog,
      KITCHEN_BASICS_PRESET.map((p) => ({
        name: p.name ?? '',
        defaultUnit: p.unit,
        defaultLocation: p.location,
        defaultShelfLifeClass: p.shelfLifeClass,
        trackingMode: p.trackingMode,
        createdByProfileId: session.profile?.id,
        createdByName: creatorName,
      }))
    );
    if (learned.addedCount > 0) {
      state.productCatalog = await saveProductCatalogStore(learned.nextCatalog);
    }
    res.json({ ok: true, addedCount, items: state.inventory, catalog: state.productCatalog });
  });

  router.post('/api/inventory/book', async (req, res) => {
    // Booking purchases is part of checking off the shopping list -> shopping editors may book too
    const session = requireInventoryWrite(req, res, ['shopping']);
    if (!session) return;
    const body = (req.body ?? {}) as {
      items?: Array<{ name: string; quantity?: string }>;
    };
    const list = Array.isArray(body.items) ? body.items : [];
    const creatorName =
      session.profile?.displayName || session.profile?.name || (session.isAdmin ? 'Admin' : undefined);
    const learned = learnProductsIntoCatalog(
      state.productCatalog,
      list.map((i) => ({
        name: i.name,
        quantity: i.quantity,
        createdByProfileId: session.profile?.id,
        createdByName: creatorName,
      }))
    );
    if (learned.addedCount > 0) {
      state.productCatalog = await saveProductCatalogStore(learned.nextCatalog);
    }
    const { nextItems, bookedCount } = bookPurchasesIntoPantry(
      state.inventory,
      list.map((i) => ({
        name: i.name,
        quantity: i.quantity,
        createdByProfileId: session.profile?.id,
        createdByName: creatorName,
      })),
      state.productCatalog
    );
    state.inventory = await saveInventoryStore(nextItems);
    res.json({ ok: true, bookedCount, items: state.inventory });
  });

  // ── Self-Learning Shopping Product Catalog API (table `catalog_products`) ──

  router.get('/api/catalog', (req, res) => {
    const profiles = state.hub.familyProfiles ?? [];
    const session = extractRequestSession(req, profiles, sessionAuth);
    const eff = resolveEffectiveProfileModules(session.profile, session.isAdmin);
    if (!eff.visible.shopping && !eff.visible.inventory) {
      res.status(403).json({ ok: false, error: 'Forbidden.' });
      return;
    }
    res.json({ ok: true, entries: state.productCatalog });
  });

  router.post('/api/catalog', async (req, res) => {
    const session = requireInventoryWrite(req, res);
    if (!session) return;
    const body = (req.body ?? {}) as Partial<import('../../shared/types.js').ProductCatalogEntry>;
    const rawName = String(body.name ?? '').trim();
    if (!rawName) {
      res.status(400).json({ ok: false, error: 'Product name is required.' });
      return;
    }
    const creatorName =
      session.profile?.displayName || session.profile?.name || (session.isAdmin ? 'Admin' : undefined);
    const created = cleanCatalogEntry({
      ...body,
      name: rawName,
      createdByProfileId: session.profile?.id,
      createdByName: creatorName,
      updatedAt: new Date().toISOString(),
    });
    const exists = state.productCatalog.find((e) => e.normalizedKey === created.normalizedKey);
    const nextList = exists
      ? state.productCatalog.map((e) => (e.id === exists.id ? { ...created, id: exists.id } : e))
      : [created, ...state.productCatalog];
    state.productCatalog = await saveProductCatalogStore(nextList);
    res.status(201).json({ ok: true, entry: created, entries: state.productCatalog });
  });

  router.put('/api/catalog/:id', async (req, res) => {
    const session = requireInventoryWrite(req, res);
    if (!session) return;
    const { id } = req.params;
    const target = state.productCatalog.find((e) => e.id === id);
    if (!target) {
      res.status(404).json({ ok: false, error: 'Catalog entry not found.' });
      return;
    }
    const body = (req.body ?? {}) as Partial<import('../../shared/types.js').ProductCatalogEntry>;
    const updated = cleanCatalogEntry({
      ...target,
      ...body,
      id: target.id,
      updatedAt: new Date().toISOString(),
    });
    state.productCatalog = await saveProductCatalogStore(
      state.productCatalog.map((e) => (e.id === id ? updated : e))
    );
    res.json({ ok: true, entry: updated, entries: state.productCatalog });
  });

  router.delete('/api/catalog/:id', async (req, res) => {
    const session = requireInventoryWrite(req, res);
    if (!session) return;
    const { id } = req.params;
    state.productCatalog = await saveProductCatalogStore(
      state.productCatalog.filter((e) => e.id !== id)
    );
    res.json({ ok: true, entries: state.productCatalog });
  });

  router.post('/api/inventory/consume-recipe', async (req, res) => {
    // Cooking a recipe consumes stock -> meal editors may consume too
    const session = requireInventoryWrite(req, res, ['meals']);
    if (!session) return;
    const body = (req.body ?? {}) as {
      ingredients?: string[];
      portionFactor?: number;
    };
    const ingredients = Array.isArray(body.ingredients) ? body.ingredients : [];
    const portionFactor = Number(body.portionFactor ?? 1);
    const { nextItems, deductedCount, deductedDetails } = deductRecipeIngredientsFromPantry(
      state.inventory,
      ingredients,
      portionFactor,
      state.productCatalog
    );
    state.inventory = await saveInventoryStore(nextItems);
    res.json({ ok: true, deductedCount, deductedDetails, items: state.inventory });
  });

  // Transfer ONLY missing recipe ingredient differences to OneHome shopping list + Product Catalog + Bring!
  router.post('/api/shopping-list/from-recipe', async (req, res) => {
    const profiles = state.hub.familyProfiles ?? [];
    const session = extractRequestSession(req, profiles, sessionAuth);
    const eff = resolveEffectiveProfileModules(session.profile, session.isAdmin);
    if (!eff.visible.shopping || !canEditDomain(session.profile, session.isAdmin, 'shopping')) {
      res.status(403).json({ ok: false, error: 'Forbidden: shopping edit permission required.' });
      return;
    }
    const body = (req.body ?? {}) as {
      ingredients?: string[];
      portionFactor?: number;
      selectedItems?: Array<{ name: string; quantity?: string }>;
    };
    const ingredients = Array.isArray(body.ingredients) ? body.ingredients : [];
    const portionFactor = Number(body.portionFactor ?? 1);
    const openNames = (state.hub.shoppingList ?? []).filter((i) => !i.checked).map((i) => i.name);
    // Nur normalisierte Produktnamen (ohne Mengen/Füllwörter, ohne Wasser u. ä., ohne Duplikate);
    // ohne Auswahl zusätzlich nur, was der Warenbestand nicht abdeckt.
    const targetList: Array<{ name: string; quantity?: string }> = Array.isArray(body.selectedItems)
      ? normalizeSelectedShoppingItems(
          body.selectedItems.map((s) => ({
            name: String(s.name ?? '').trim(),
            quantity: s.quantity ? String(s.quantity).trim() : undefined,
          })),
          openNames,
          portionFactor,
          state.inventory
        )
      : planRecipeShoppingItems({
          ingredients: ingredients.map((i) => String(i ?? '')),
          pantry: state.inventory,
          portionFactor,
          openNames,
        });

    if (targetList.length === 0) {
      res.json({
        ok: true,
        addedCount: 0,
        shoppingList: state.hub.shoppingList,
      });
      return;
    }

    const creatorName =
      session.profile?.displayName || session.profile?.name || (session.isAdmin ? 'Admin' : undefined);
    const existingOpen = new Set(openNames.map(shoppingDedupeKey));
    const nowIso = new Date().toISOString();
    const additions: import('../../shared/types.js').ShoppingItem[] = [];

    for (let idx = 0; idx < targetList.length; idx++) {
      const m = targetList[idx];
      const lower = m.name.trim().toLowerCase();
      const dedupe = shoppingDedupeKey(m.name);
      if (!lower || existingOpen.has(dedupe)) continue;
      existingOpen.add(dedupe);
      additions.push({
        id: `shop-rec-${Date.now()}-${idx}`,
        name: m.name.trim(),
        quantity: m.quantity,
        category: inferBringItemCategory(m.name),
        checked: false,
        addedAt: nowIso,
        syncedWithBring: false,
        bringItemKey: `${lower}${m.quantity ? `::${m.quantity.trim().toLowerCase()}` : ''}`,
        createdByProfileId: session.profile?.id,
        createdByName: creatorName,
      });
    }

    if (additions.length > 0) {
      state.hub = await saveHubData({
        ...state.hub,
        shoppingList: [...(state.hub.shoppingList ?? []), ...additions],
      });
      // Learn unknown products into Product Catalog
      const learned = learnProductsIntoCatalog(
        state.productCatalog,
        additions.map((a) => ({
          name: a.name,
          quantity: a.quantity,
          category: a.category,
          createdByProfileId: a.createdByProfileId,
          createdByName: a.createdByName,
        }))
      );
      if (learned.addedCount > 0) {
        state.productCatalog = await saveProductCatalogStore(learned.nextCatalog);
      }
      // If Bring! is connected, trigger immediate background push/reconcile
      if (isBringConfiguredForAutoSync()) {
        void runBringAutoReconcile();
      }
    }

    res.json({
      ok: true,
      addedCount: additions.length,
      shoppingList: state.hub.shoppingList,
    });
  });

  router.post('/api/bring/sync', async (req, res) => {
    if (!requireShoppingEditor(req, res)) return;
    const { items } = (req.body ?? {}) as {
      items?: Array<{ name: string; quantity?: string }>;
    };
    const result = await withBringSession(async () => {
      const sent = await sendItemsToBring(state.settings.bring, Array.isArray(items) ? items : []);
      // Persist refreshed tokens regardless of the outcome (rotated refresh tokens must not be lost)
      await persistBringAuthIfChanged(sent.auth);
      return sent;
    });
    if (!result.ok) reportBringSyncOutcome('send', false, result.error);
    res.json({
      ok: result.ok,
      sentCount: result.sentCount,
      listUuid: result.listUuid,
      error: result.error,
    });
  });

  return router;
}
