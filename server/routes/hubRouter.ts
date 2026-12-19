import express from 'express';
import type { HubData } from '../../shared/types.js';
import { canEditDomain, type EditDomain } from '../../shared/profilePermissions.js';
import type { AppContext } from '../context.js';
import { normalizeProfile, sanitizeHubForClient, saveHubData } from '../hubStore.js';
import { learnProductsIntoCatalog, saveProductCatalogStore } from '../inventoryStore.js';
import { profileListSecurityChanged } from '../lib/profileSecurity.js';
import { findUnknownAssignee, validateTodoListsWrite } from '../lib/todoRules.js';
import { extractRequestSession, filterHubForProfile, saveProfilesStore } from '../profileStore.js';
import { resetRecurringTasksForToday } from '../rewardsStore.js';

interface Deps {
  broadcastHubChanged: () => void;
  syncHomeworkTasks: () => void;
  /** Answers 403 step_up_required and returns false unless the session confirmed recently. */
  requireStepUp: (req: express.Request, res: express.Response) => boolean;
}

/** The shared household document: `GET`/`PUT /api/hub` with field-level write rights. */
export function createHubRouter(ctx: AppContext, { broadcastHubChanged, syncHomeworkTasks, requireStepUp }: Deps) {
  const { state, sessionAuth } = ctx;
  const router = express.Router();

  router.get('/api/hub', async (req, res) => {
    const session = extractRequestSession(req, state.hub.familyProfiles ?? [], sessionAuth);
    const reset = resetRecurringTasksForToday(state.hub.todoLists);
    if (reset.changed) {
      state.hub = await saveHubData({ ...state.hub, todoLists: reset.lists });
    }
    syncHomeworkTasks();
    res.json(
      sanitizeHubForClient(filterHubForProfile(state.hub, session.profile, session.isAdmin, session.familyDisplay))
    );
  });

  router.put('/api/hub', async (req, res) => {
    const profiles = state.hub.familyProfiles ?? [];
    const session = extractRequestSession(req, profiles, sessionAuth);
    if (!session.isAdmin && !session.profile) {
      res.status(403).json({ ok: false, error: 'Forbidden: guest mode is read-only.' });
      return;
    }
    const body = req.body as Partial<HubData>;

    // Field-level write guard BEFORE any write (incl. catalog learning). A field only counts as a
    // change when it is sent AND differs from the stored value, so unchanged partial payloads pass.
    const HUB_FIELD_RULES: Array<[keyof HubData, EditDomain | 'admin']> = [
      ['shoppingList', 'shopping'],
      ['inventory', 'shopping'],
      ['mealPlan', 'meals'],
      ['mealCalendar', 'meals'],
      ['savedRecipes', 'meals'],
      ['knownDevices', 'admin'],
      ['manualDevices', 'admin'],
      ['deletedDeviceIds', 'admin'],
      ['ignoredDeviceIds', 'admin'],
    ];
    for (const [field, rule] of HUB_FIELD_RULES) {
      if (body[field] === undefined) continue;
      if (JSON.stringify(body[field]) === JSON.stringify(state.hub[field])) continue;
      const allowed = rule === 'admin' ? session.isAdmin : canEditDomain(session.profile, session.isAdmin, rule);
      if (!allowed) {
        res.status(403).json({
          ok: false,
          ...(rule === 'admin' ? { code: 'admin_required' } : {}),
          error: `Forbidden: no permission to modify "${field}".`,
        });
        return;
      }
    }

    // Auto-learn any new products added to OneHome's shoppingList into `data/productCatalog.json`
    if (Array.isArray(body.shoppingList) && body.shoppingList.length > 0) {
      const learned = learnProductsIntoCatalog(
        state.productCatalog,
        body.shoppingList.map((item) => ({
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
    }
    let nextProfiles = state.hub.familyProfiles ?? [];
    if (Array.isArray(body.familyProfiles) && session.isAdmin) {
      const existingById = new Map((state.hub.familyProfiles ?? []).map((p) => [p.id, p]));
      const candidate = body.familyProfiles.map((p) => {
        const prev = existingById.get(p.id);
        return normalizeProfile({
          ...p,
          pinHash: prev?.pinHash,
          createdAt: prev?.createdAt ?? p.createdAt,
          updatedAt: new Date().toISOString(),
        });
      });
      // Changing roles or rights of profiles needs a fresh password/PIN confirmation
      if (profileListSecurityChanged(state.hub.familyProfiles ?? [], candidate) && !requireStepUp(req, res)) return;
      if (!candidate.some((p) => p.role === 'admin')) {
        res.status(400).json({ ok: false, error: 'At least one Admin/Parent profile must remain.' });
        return;
      }
      nextProfiles = await saveProfilesStore(candidate);
    }

    let nextTodoLists = state.hub.todoLists;
    const storedTodos = JSON.stringify(state.hub.todoLists);
    if (Array.isArray(body.todoLists)) {
      const validated = validateTodoListsWrite(state.hub.todoLists, body.todoLists, session);
      if (!validated.ok) {
        res.status(403).json({ ok: false, error: validated.error });
        return;
      }
      const unknown = findUnknownAssignee(
        state.hub.todoLists,
        validated.todoLists,
        nextProfiles.map((p) => p.id)
      );
      if (unknown) {
        res.status(400).json({ ok: false, error: `Unbekanntes Profil in der Zuweisung: ${unknown}` });
        return;
      }
      nextTodoLists = validated.todoLists;
    }

    let nextMediaPresets = state.hub.mediaPresets;
    if (Array.isArray(body.mediaPresets)) {
      const activeProfileId = session.profile?.id;
      // Preserve all presets owned by OTHER profiles (and any Spotify presets not belonging to active profile)
      const untouchedOtherPresets = state.hub.mediaPresets.filter((p) => {
        if (p.kind === 'spotify') {
          return !activeProfileId || p.profileId !== activeProfileId;
        }
        return Boolean(p.profileId && p.profileId !== activeProfileId);
      });
      // Strictly tag all incoming Spotify presets with the active profileId (never allow shared/untagged Spotify presets!)
      const sanitizedIncoming: HubData['mediaPresets'] = [];
      for (const raw of body.mediaPresets) {
        if (!raw || !raw.url) continue;
        if (raw.kind === 'spotify') {
          if (!activeProfileId) continue;
          // Ignore any Spotify preset belonging to a different profile
          if (raw.profileId && raw.profileId !== activeProfileId) continue;
          sanitizedIncoming.push({
            ...raw,
            profileId: activeProfileId,
          });
        } else {
          if (raw.profileId && raw.profileId !== activeProfileId) continue;
          sanitizedIncoming.push(raw);
        }
      }
      const seenIds = new Set<string>();
      nextMediaPresets = [...untouchedOtherPresets, ...sanitizedIncoming].filter((p) => {
        if (seenIds.has(p.id)) return false;
        seenIds.add(p.id);
        return true;
      });
    }

    const incomingKnownDevices =
      body.knownDevices && typeof body.knownDevices === 'object' && !Array.isArray(body.knownDevices)
        ? body.knownDevices
        : state.hub.knownDevices;
    const incomingManualDevices = Array.isArray(body.manualDevices)
      ? body.manualDevices
      : state.hub.manualDevices;
    const incomingDeletedDeviceIds = Array.isArray(body.deletedDeviceIds)
      ? body.deletedDeviceIds
      : state.hub.deletedDeviceIds;
    const incomingIgnoredDeviceIds = Array.isArray(body.ignoredDeviceIds)
      ? body.ignoredDeviceIds
      : state.hub.ignoredDeviceIds;
    const incomingInventory = Array.isArray(body.inventory)
      ? body.inventory
      : state.hub.inventory;

    state.hub = await saveHubData({
      mealPlan: Array.isArray(body.mealPlan) ? body.mealPlan : state.hub.mealPlan,
      mealCalendar:
        body.mealCalendar && typeof body.mealCalendar === 'object'
          ? body.mealCalendar
          : state.hub.mealCalendar ?? {},
      savedRecipes: Array.isArray(body.savedRecipes) ? body.savedRecipes : state.hub.savedRecipes ?? [],
      shoppingList: Array.isArray(body.shoppingList) ? body.shoppingList : state.hub.shoppingList,
      mediaPresets: nextMediaPresets,
      todoLists: nextTodoLists,
      familyProfiles: nextProfiles,
      ...(incomingKnownDevices ? { knownDevices: incomingKnownDevices } : {}),
      ...(incomingManualDevices ? { manualDevices: incomingManualDevices } : {}),
      ...(incomingDeletedDeviceIds ? { deletedDeviceIds: incomingDeletedDeviceIds } : {}),
      ...(incomingIgnoredDeviceIds ? { ignoredDeviceIds: incomingIgnoredDeviceIds } : {}),
      ...(incomingInventory ? { inventory: incomingInventory } : {}),
    });
    // The recipe book and `hub.savedRecipes` are one list: keep the copy of the recipe routes current
    if (Array.isArray(body.savedRecipes)) state.recipes = state.hub.savedRecipes ?? [];
    if (JSON.stringify(state.hub.todoLists) !== storedTodos) broadcastHubChanged();
    res.json({
      ok: true,
      hub: sanitizeHubForClient(filterHubForProfile(state.hub, session.profile, session.isAdmin)),
    });
  });

  return router;
}
