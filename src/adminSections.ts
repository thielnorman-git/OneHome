/**
 * Admincenter: fünf Hauptbereiche. System und Rechte gehören hierher, alles Persönliche in „Mein Profil“.
 * Die früheren Bereichs-IDs bleiben als Sprungziele gültig (Menü, Befehlspalette, Links aus anderen
 * Ansichten) und werden hier auf die neuen Ziele abgebildet.
 */

/** Die fünf Hauptbereiche des Admincenters. */
export type AdminTab = 'users' | 'integrations' | 'network' | 'maintenance' | 'security';

/** Einklappbare Karten innerhalb der Bereiche Integrationen, Netzwerk, Aufräumen und Sicherheit. */
export type SystemGroup =
  // Integrationen
  | 'smarthome'
  | 'calendars'
  | 'media'
  | 'transit'
  | 'weather'
  | 'cameras'
  | 'kiosk'
  | 'agent'
  // Netzwerk
  | 'discovery'
  | 'devices'
  | 'services'
  | 'automations'
  // Aufräumen
  | 'cleanup'
  | 'data'
  | 'logs'
  // Sicherheit
  | 'security';

/** Frühere Bereichs-IDs, nur noch als Sprungziel. */
export type LegacyAdminSection =
  | 'dashboard'
  | 'family'
  | 'rewards'
  | 'profiles'
  | 'system'
  | 'settings';

export type AdminSection = AdminTab | LegacyAdminSection | SystemGroup;

/** Welche Karten welcher Bereich zeigt (in dieser Reihenfolge). */
export const ADMIN_TAB_GROUPS: Record<Exclude<AdminTab, 'users'>, readonly SystemGroup[]> = {
  integrations: ['smarthome', 'calendars', 'media', 'transit', 'kiosk', 'agent', 'cameras', 'weather'],
  network: ['discovery', 'devices', 'services', 'automations'],
  maintenance: ['cleanup', 'data', 'logs'],
  security: ['security'],
};

export const ADMIN_TABS: readonly AdminTab[] = ['users', 'integrations', 'network', 'maintenance', 'security'];

export const SYSTEM_GROUPS: readonly SystemGroup[] = Object.values(ADMIN_TAB_GROUPS).flat();

const GROUP_TAB = new Map<SystemGroup, Exclude<AdminTab, 'users'>>(
  (Object.entries(ADMIN_TAB_GROUPS) as Array<[Exclude<AdminTab, 'users'>, readonly SystemGroup[]]>).flatMap(
    ([tab, groups]) => groups.map((g) => [g, tab] as const)
  )
);

/** Löst ein Sprungziel (neu oder alt) in Hauptbereich und gegebenenfalls zu öffnende Karte auf. */
export function resolveAdminTarget(section: AdminSection): { tab: AdminTab; group?: SystemGroup } {
  switch (section) {
    case 'users':
    case 'profiles':
    case 'family':
    case 'rewards':
    case 'dashboard':
      return { tab: 'users' };
    case 'integrations':
    case 'system':
    case 'settings':
      return { tab: 'integrations' };
    case 'network':
    case 'maintenance':
      return { tab: section };
    case 'security':
      return { tab: 'security', group: 'security' };
    default: {
      const tab = GROUP_TAB.get(section as SystemGroup);
      return tab ? { tab, group: section as SystemGroup } : { tab: 'users' };
    }
  }
}
