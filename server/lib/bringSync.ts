/** Bring! session handling and the household list sync. */
import { isBringConnected, saveSettings } from '../configStore.js';
import { logEvent } from '../logger.js';
import { reconcileBringWithShoppingList } from '../recipesBring.js';
import { saveHubData } from '../hubStore.js';
import { bookPurchasesIntoPantry, learnProductsIntoCatalog, saveInventoryStore, saveProductCatalogStore } from '../inventoryStore.js';
import { type IntegrationSettings } from '../../shared/types.js';
import { type HouseholdListResult } from '../routes/shoppingSuggestionsRouter.js';
import { type AppContext } from '../context.js';

export function createBringSync(ctx: AppContext) {
  const { state } = ctx;

  /**
   * Persists rotated/refreshed Bring! tokens immediately — also when the surrounding request failed —
   * so a single-use refresh token is never lost.
   */
  async function persistBringAuthIfChanged(
    auth: { access_token: string; refresh_token?: string; uuid: string } | undefined,
    listUuid?: string
  ): Promise<void> {
    if (!auth?.access_token) return;
    const prev = state.settings.bring;
    const nextRefresh = auth.refresh_token || prev.refreshToken;
    const nextListUuid = listUuid || prev.listUuid;
    if (
      auth.access_token === prev.accessToken &&
      nextRefresh === prev.refreshToken &&
      (auth.uuid || prev.userUuid) === prev.userUuid &&
      nextListUuid === prev.listUuid
    ) {
      return;
    }
    state.settings = await saveSettings({
      ...state.settings,
      bring: {
        ...prev,
        accessToken: auth.access_token,
        refreshToken: nextRefresh,
        userUuid: auth.uuid || prev.userUuid,
        listUuid: nextListUuid,
      },
    });
  }

  let bringSessionQueue: Promise<unknown> = Promise.resolve();

  /**
   * Serializes Bring! calls: they share one session with single-use refresh tokens, so parallel calls
   * could write an already consumed token back to disk. Read `state.settings.bring` inside `task`.
   */
  function withBringSession<T>(task: () => Promise<T>): Promise<T> {
    const run = bringSessionQueue.then(task);
    bringSessionQueue = run.catch(() => undefined);
    return run;
  }

  let lastBringSyncError = '';

  /**
   * Logs Bring! sync failures (deduplicated, never containing tokens) to the in-app log AND stdout,
   * so they show up in `docker logs`. Logs recovery once after a failure streak.
   */
  function reportBringSyncOutcome(context: string, ok: boolean, error?: string): void {
    if (!ok) {
      const msg = error || 'unknown error';
      if (msg === lastBringSyncError) return;
      lastBringSyncError = msg;
      logEvent('warn', 'bring', `Bring! ${context} failed`, msg);
      console.warn(`[bring] ${context} failed: ${msg}`);
      return;
    }
    if (lastBringSyncError) {
      lastBringSyncError = '';
      logEvent('info', 'bring', `Bring! ${context} recovered`);
      console.log(`[bring] ${context} recovered`);
    }
  }

  type BringReconcileOutcome = Awaited<ReturnType<typeof runBringAutoReconcileOnce>>;

  let bringReconcileInFlight: Promise<BringReconcileOutcome> | null = null;

  function isBringConfiguredForAutoSync(): boolean {
    return isBringConnected(state.settings.bring);
  }

  /**
   * Runs a Bring! reconcile. Concurrent callers (60s server timer, UI auto-sync, manual "Laden")
   * share the in-flight run and receive its real result instead of a silent no-op.
   */
  function runBringAutoReconcile(): Promise<BringReconcileOutcome> {
    if (bringReconcileInFlight) return bringReconcileInFlight;
    const run = withBringSession(runBringAutoReconcileOnce).finally(() => {
      bringReconcileInFlight = null;
    });
    bringReconcileInFlight = run;
    return run;
  }

  async function runBringAutoReconcileOnce(): Promise<{
    ok: boolean;
    changed: boolean;
    removedCount: number;
    pulledCount: number;
    pushedCount: number;
    bookedCount: number;
    shoppingList: typeof state.hub.shoppingList;
    inventory: NonNullable<typeof state.hub.inventory>;
    error?: string;
  }> {
    if (!isBringConfiguredForAutoSync()) {
      return {
        ok: false,
        changed: false,
        removedCount: 0,
        pulledCount: 0,
        pushedCount: 0,
        bookedCount: 0,
        shoppingList: state.hub.shoppingList,
        inventory: state.hub.inventory ?? [],
        error: 'Bring! ist nicht verbunden.',
      };
    }

    const result = await reconcileBringWithShoppingList(
      state.settings.bring,
      state.hub.shoppingList ?? [],
      state.hub.inventory ?? []
    );
    // Persist refreshed tokens regardless of the sync outcome (rotated refresh tokens must not be lost)
    await persistBringAuthIfChanged(result.auth, result.ok ? result.listUuid : undefined);
    reportBringSyncOutcome('sync', result.ok, result.error);
    if (result.ok && result.changed) {
      state.hub = await saveHubData({
        ...state.hub,
        shoppingList: result.nextList,
        inventory: result.nextInventory,
      });
      // Auto-learn any new Bring! / OneHome shopping products into `data/productCatalog.json`
      const learned = learnProductsIntoCatalog(
        state.productCatalog,
        result.nextList.map((item) => ({
          name: item.name,
          quantity: item.quantity,
          category: item.category,
          createdByProfileId: item.createdByProfileId,
          createdByName: item.createdByName,
        }))
      );
      if (learned.addedCount > 0) {
        state.productCatalog = await saveProductCatalogStore(learned.nextCatalog);
      }
      // Book newly completed Bring! / OneHome purchases into persistent `data/inventory.json` using catalog master data
      if (result.bookedCount > 0) {
        const newlyBooked = result.nextInventory.slice(0, result.bookedCount);
        const booked = bookPurchasesIntoPantry(
          state.inventory,
          newlyBooked.map((b) => ({
            name: b.name,
            quantity: b.quantity,
            createdByName: b.purchasedByName || (b.source === 'bring' ? 'Bring!' : undefined),
          })),
          state.productCatalog
        );
        state.inventory = await saveInventoryStore(booked.nextItems);
      }
      logEvent(
        'info',
        'bring',
        `Bring! sync reconciled: -${result.removedCount} completed (+${result.bookedCount} stock), +${result.pulledCount} pulled, ^${result.pushedCount} pushed`
      );
    }
    return {
      ok: result.ok,
      changed: result.changed,
      removedCount: result.removedCount,
      pulledCount: result.pulledCount,
      pushedCount: result.pushedCount,
      bookedCount: result.bookedCount,
      shoppingList: state.hub.shoppingList,
      inventory: state.hub.inventory ?? [],
      error: result.error,
    };
  }

  /** Runs one Bring! call against the list in the URL and keeps rotated tokens. */
  async function withBringViewList<T extends { ok: boolean; error?: string; auth?: Parameters<typeof persistBringAuthIfChanged>[0] }>(
    listUuid: string,
    context: string,
    task: (cfg: IntegrationSettings['bring']) => Promise<T>
  ): Promise<T | { ok: false; error: string }> {
    return withBringSession(async () => {
      if (!isBringConnected(state.settings.bring)) return { ok: false, error: 'Bring! ist nicht verbunden.' };
      const result = await task({ ...state.settings.bring, listUuid });
      await persistBringAuthIfChanged(result.auth);
      if (!result.ok) reportBringSyncOutcome(context, false, result.error);
      return result;
    });
  }

  /** Puts an approved suggestion on the household list and syncs it to Bring!. */
  async function addApprovedItemToHouseholdList(
    item: (typeof state.hub.shoppingList)[number]
  ): Promise<HouseholdListResult> {
    // A running reconcile read the list before this item and would overwrite it when it finishes
    while (bringReconcileInFlight) await bringReconcileInFlight.catch(() => undefined);
    const list = state.hub.shoppingList ?? [];
    if (!list.some((i) => !i.checked && i.name.trim().toLowerCase() === item.name.toLowerCase())) {
      // Assigned before the await, so a reconcile starting meanwhile already sees the item
      state.hub = { ...state.hub, shoppingList: [...list, item] };
      await saveHubData(state.hub);
    }
    if (!isBringConfiguredForAutoSync()) return { shoppingList: state.hub.shoppingList };
    try {
      const synced = await runBringAutoReconcile();
      return { shoppingList: state.hub.shoppingList, bring: { ok: synced.ok, error: synced.error } };
    } catch (err) {
      // The item is saved; the 60s server sync retries
      const error = err instanceof Error ? err.message : 'Bring! sync failed';
      reportBringSyncOutcome('suggestion approval', false, error);
      return { shoppingList: state.hub.shoppingList, bring: { ok: false, error } };
    }
  }

  /** First run 15 s after the server listens, then every 60 s — removes completed items & books into inventory. */
  function startBringAutoSyncTimers(): void {
    setTimeout(() => {
      if (isBringConfiguredForAutoSync()) {
        void runBringAutoReconcile();
      }
    }, 15_000);
    setInterval(() => {
      if (isBringConfiguredForAutoSync()) {
        void runBringAutoReconcile();
      }
    }, 60_000);
  }

  return {
    persistBringAuthIfChanged,
    withBringSession,
    reportBringSyncOutcome,
    isBringConfiguredForAutoSync,
    runBringAutoReconcile,
    withBringViewList,
    addApprovedItemToHouseholdList,
    startBringAutoSyncTimers,
  };
}
