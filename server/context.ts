/** Types only: the shared server context that `server/index.ts` hands to its modules. */
import type {
  AutomationLogEntry,
  HubData,
  IntegrationSettings,
  MealRecipe,
  NetworkSnapshot,
  PantryItem,
  ProductCatalogEntry,
  RewardsStoreData,
  ScanProgress,
  TelemetryPoint,
} from '../shared/types.js';
import type { AdminSessionStore } from './adminSessions.js';
import type { DisplayDeviceStore } from './lib/displayDevice.js';
import type { PinGuard } from './pinGuard.js';
import type { ProfileSessionStore } from './profileSessions.js';
import type { SessionAuth } from './profileStore.js';
import type { StepUpStore } from './stepUp.js';

/**
 * Mutable in-memory state. Modules always read and assign through this object (`state.hub = …`),
 * so every part of the server sees the latest value.
 */
export interface AppState {
  settings: IntegrationSettings;
  hub: HubData;
  inventory: PantryItem[];
  productCatalog: ProductCatalogEntry[];
  recipes: MealRecipe[];
  rewards: RewardsStoreData;
  liveHistory: TelemetryPoint[];
  automationLogs: AutomationLogEntry[];
  scanProgress: ScanProgress;
  snapshot: NetworkSnapshot;
}

export interface AppContext {
  state: AppState;
  httpsEnabled: boolean;
  adminSessions: AdminSessionStore;
  profileSessions: ProfileSessionStore;
  pinGuard: PinGuard;
  stepUp: StepUpStore;
  /** Paired wall displays: the read-only "Familie" view without sign-in. */
  displayDevices: DisplayDeviceStore;
  sessionAuth: SessionAuth;
}
