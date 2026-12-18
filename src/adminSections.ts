/**
 * Admincenter: zwei Hauptbereiche. Die früheren Bereichs-IDs bleiben als Sprungziele gültig
 * (Menü, Befehlspalette, Links aus anderen Ansichten) und werden hier auf die neuen Ziele abgebildet.
 */

/** Die beiden Hauptbereiche des Admincenters. */
export type AdminTab = 'profiles' | 'system';

/** Einklappbare Karten im Bereich „System“. */
export type SystemGroup =
  | 'smarthome'
  | 'calendars'
  | 'media'
  | 'transit'
  | 'kiosk'
  | 'cameras'
  | 'devices'
  | 'services'
  | 'automations'
  | 'system'
  | 'logs';

/** Frühere Bereichs-IDs, nur noch als Sprungziel. */
export type LegacyAdminSection =
  | 'dashboard'
  | 'family'
  | 'rewards'
  | 'cameras'
  | 'settings'
  | 'devices'
  | 'services'
  | 'automations'
  | 'logs';

export type AdminSection = AdminTab | LegacyAdminSection | SystemGroup;

export const SYSTEM_GROUPS: readonly SystemGroup[] = [
  'smarthome',
  'calendars',
  'media',
  'transit',
  'kiosk',
  'cameras',
  'devices',
  'services',
  'automations',
  'system',
  'logs',
];

/** Löst ein Sprungziel (neu oder alt) in Hauptbereich und gegebenenfalls zu öffnende Karte auf. */
export function resolveAdminTarget(section: AdminSection): { tab: AdminTab; group?: SystemGroup } {
  switch (section) {
    case 'profiles':
    case 'family':
    case 'rewards':
    case 'dashboard':
      return { tab: 'profiles' };
    case 'system':
    case 'settings':
      return { tab: 'system' };
    case 'cameras':
    case 'devices':
    case 'services':
    case 'automations':
    case 'logs':
    case 'smarthome':
    case 'calendars':
    case 'media':
    case 'transit':
    case 'kiosk':
      return { tab: 'system', group: section };
    default:
      return { tab: 'profiles' };
  }
}
