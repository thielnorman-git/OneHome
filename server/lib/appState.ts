/** Loads the persisted stores into `AppState` and runs the startup migrations. */
import type { NetworkSnapshot, ScanProgress } from '../../shared/types.js';
import type { AppState } from '../context.js';
import { loadSettings, saveSettings } from '../configStore.js';
import { runAutoImport } from '../db/autoImport.js';
import { loadHistory } from '../historyStore.js';
import { loadHubData, saveHubData } from '../hubStore.js';
import { loadInventoryStore, loadProductCatalogStore } from '../inventoryStore.js';
import { logEvent } from '../logger.js';
import { loadProfilesStore } from '../profileStore.js';
import { loadRecipesStore } from '../recipesStore.js';
import { loadRewardsStore, resetRecurringTasksForToday, seedDefaultFamilyTasksIfNeeded } from '../rewardsStore.js';
import { loadCachedWebUntisData } from '../webuntis.js';

export async function loadAppState(): Promise<AppState> {
  // First of all: import JSON files into onehome.db once. A defective file aborts the start here,
  // before any start-up write.
  runAutoImport();
  let settings = await loadSettings();
  let hub = await loadHubData();
  // Single Source of Truth for profiles: the profile store
  hub = {
    ...hub,
    familyProfiles: await loadProfilesStore(hub.familyProfiles),
  };
  const inventory = await loadInventoryStore();
  const productCatalog = await loadProductCatalogStore();
  const recipes = await loadRecipesStore(hub.savedRecipes);
  const rewards = await loadRewardsStore();
  if (recipes.length > 0 && (hub.savedRecipes ?? []).length === 0) {
    hub = { ...hub, savedRecipes: recipes };
  }
  // Seed everyday family tasks once (without removing existing user tasks) & reset recurring tasks for today
  {
    const seeded = seedDefaultFamilyTasksIfNeeded(hub.todoLists);
    const reset = resetRecurringTasksForToday(seeded.lists);
    if (seeded.changed || reset.changed) {
      hub = await saveHubData({ ...hub, todoLists: reset.lists });
    }
  }

  // One-time privacy migration: assign any legacy untagged Spotify favorites to the primary Spotify-linked/admin profile
  {
    const profiles = hub.familyProfiles ?? [];
    const legacyOwner =
      profiles.find((p) => p.personalSettings?.spotifyConnected || p.personalSettings?.spotifyAccessToken) ??
      profiles.find((p) => p.role === 'admin');
    if (legacyOwner && hub.mediaPresets.some((p) => p.kind === 'spotify' && !p.profileId)) {
      const migratedPresets = hub.mediaPresets.map((p) =>
        p.kind === 'spotify' && !p.profileId ? { ...p, profileId: legacyOwner.id } : p
      );
      hub = await saveHubData({
        ...hub,
        mediaPresets: migratedPresets,
      });
    }
  }

  // One-time migration: promote any per-profile Spotify App Client ID/Secret (e.g. from "Papa") into central system settings
  {
    const missingCentralCreds =
      !settings.spotify.clientId?.trim() || !settings.spotify.clientSecret?.trim();
    if (missingCentralCreds) {
      const donor = (hub.familyProfiles ?? []).find(
        (p) =>
          p.personalSettings?.spotifyClientId?.trim() &&
          p.personalSettings?.spotifyClientSecret?.trim()
      );
      if (donor?.personalSettings?.spotifyClientId && donor?.personalSettings?.spotifyClientSecret) {
        settings = await saveSettings({
          ...settings,
          spotify: {
            ...settings.spotify,
            enabled: true,
            clientId: donor.personalSettings.spotifyClientId.trim(),
            clientSecret: donor.personalSettings.spotifyClientSecret.trim(),
          },
        });
        logEvent(
          'info',
          'spotify',
          `Migrated Spotify Client ID/Secret from profile "${donor.displayName}" to central system settings`
        );
      }
    }
  }
  const liveHistory = await loadHistory();

  const scanProgress: ScanProgress = {
    running: false,
    phase: 'Idle',
    percent: 0,
    warnings: [],
  };
  const initialUntisCache = await loadCachedWebUntisData(settings.calendars);
  const snapshot: NetworkSnapshot = {
    mode: 'live',
    scan: scanProgress,
    devices: [],
    smartHome: [],
    services: [],
    calendarEvents: initialUntisCache.events,
    calendarSources: settings.calendars,
    webUntisData: initialUntisCache.extras,
    automations: settings.automations,
    automationLogs: [],
    history: [],
    stats: {
      totalDevices: 0,
      onlineDevices: 0,
      untrustedDevices: 0,
      smartHomeCount: 0,
      activeLights: 0,
      powerDrawW: 0,
      solarGenW: 0,
      dashboardsCount: 0,
      webServicesCount: 0,
      upcomingEventsCount: 0,
      avgLatencyMs: 0,
    },
  };

  return {
    settings,
    hub,
    inventory,
    productCatalog,
    recipes,
    rewards,
    liveHistory,
    automationLogs: [],
    scanProgress,
    snapshot,
  };
}
