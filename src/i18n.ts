import { createContext, useContext } from 'react';
import type { AppLanguage } from '../shared/types';

const translations = {
  en: {
    // Navigation & Shell
    'nav.hub': 'Overview',
    'nav.smarthome': 'Smart Home',
    'nav.calendars': 'Calendars',
    'nav.timetables': 'Timetables',
    'nav.transit': 'Transit',
    'nav.todos': 'Tasks',
    'nav.media': 'Media Player',
    'nav.meals': 'Meals & Recipes',
    'nav.shopping': 'Pantry & Shopping',
    'nav.family': 'Family Profiles',
    'nav.adminUsers': 'Users & Roles',
    'nav.adminIntegrations': 'APIs & Integrations',
    'nav.adminNetwork': 'Network',
    'nav.adminMaintenance': 'Clean up',
    'nav.adminSecurity': 'Security & Access',
    'nav.rewards': 'Rewards & Chests',
    'nav.services': 'Services & Apps',
    'nav.admin': 'Admin',
    'nav.cameras': 'Cameras',
    'nav.devices': 'Network Devices',
    'nav.automations': 'Automations',
    'nav.logs': 'Debug Logs',
    'nav.settings': 'Admin Settings',
    'nav.section.admin': 'Administration',
    'action.kiosk': 'Kiosk',
    'action.scan': 'Scan LAN',
    'action.scanning': 'Scanning…',
    'action.refresh': 'Refresh',
    'action.save': 'Save',
    'action.cancel': 'Cancel',
    'action.edit': 'Edit',
    'action.add': 'Add',
    'action.close': 'Close',
    'action.open': 'Open',
    'action.openAll': 'Open all',

    // Admin Auth Modal
    'admin.auth.title': 'Admin Area Protected',
    'admin.auth.setupTitle': 'Set Admin Password',
    'admin.auth.subtitle': 'Enter the administrator password to access system settings, network diagnostics, and integrations.',
    'admin.auth.setupSubtitle': 'Create an administrator password to protect system settings and integrations.',
    'admin.auth.password': 'Admin Password',
    'admin.auth.confirmPassword': 'Confirm Password',
    'admin.auth.placeholder': 'Enter password…',
    'admin.auth.unlock': 'Unlock Admin',
    'admin.auth.createAndUnlock': 'Save Password & Unlock',
    'admin.auth.mismatch': 'Passwords do not match.',
    'admin.auth.tooShort': 'Password must be at least 4 characters.',

    // Overview / Home Hub
    'hub.quickStats.devices': 'Online Devices',
    'hub.quickStats.lights': 'Lights On',
    'hub.quickStats.events': 'Upcoming Events',
    'hub.quickStats.dashboards': 'Dashboards',
    'hub.rooms.title': 'Rooms',
    'hub.rooms.subtitle': 'Tap a room to open its dedicated device controls',
    'hub.rooms.empty': 'No Smart Home rooms connected yet.',
    'hub.scenes.title': 'Scenes',
    'hub.calendar.title': 'Upcoming Schedule',
    'hub.calendar.empty': 'No upcoming events for the selected calendars.',
    'hub.calendar.tapHint': 'Tap an event for full details',
    'hub.dashboards.title': 'Services & Dashboards',
    'hub.dashboards.empty': 'No dashboards visible. Enable services in Services & Apps.',

    // Smart Home
    'sh.devicesCount': 'devices',
    'sh.activeCount': 'active',

    // Calendars
    'cal.week': 'Week',

    // Weather
    'weather.feelsLike': 'Feels like',
    'weather.today': 'Today',
    'weather.unavailable': 'Weather data unavailable',

    // Kiosk
    'kiosk.exit': 'Exit Kiosk',
    'kiosk.noEvents': 'No upcoming events',

    // Media Player
    'media.title': 'Media Player',
    'media.searchPlaceholder': 'Search radio stations, Spotify tracks, or YouTube videos…',
    'media.search': 'Search',
    'media.searching': 'Searching…',
    'media.presets': 'Saved Presets',
    'media.addPreset': 'Add Stream / Link',
    'media.nowPlaying': 'Now Playing',
    'media.radio': 'Radio',
    'media.spotify': 'Spotify',
    'media.youtube': 'YouTube',

    // Meals & Shopping
    'meals.ingredients': 'Ingredients',
    'meals.chefkoch.title': 'Chefkoch Recipe Search & Import',
    'meals.chefkoch.searchPlaceholder': 'Search Chefkoch.de (e.g. Lasagne, Curry, Pfannkuchen)…',
    'meals.chefkoch.urlPlaceholder': 'Or paste a chefkoch.de/rezepte/… URL',
    'meals.chefkoch.importUrl': 'Import URL',
    'meals.chefkoch.importBtn': 'Add to Meal Plan',
    'meals.shopping.title': 'Shopping List',
    'meals.shopping.qty': 'Qty',
    'meals.shopping.selectAll': 'Select all',
    'meals.shopping.deselectAll': 'Deselect all',
    'meals.shopping.clearChecked': 'Clear Checked',
  },
  de: {
    // Navigation & Shell
    'nav.hub': 'Übersicht',
    'nav.smarthome': 'Smart Home',
    'nav.calendars': 'Kalender',
    'nav.timetables': 'Stundenpläne',
    'nav.transit': 'Nahverkehr',
    'nav.todos': 'Aufgaben',
    'nav.media': 'Media Player',
    'nav.meals': 'Essen & Rezepte',
    'nav.shopping': 'Vorräte & Einkauf',
    'nav.family': 'Familienprofile',
    'nav.adminUsers': 'Benutzer & Rollen',
    'nav.adminIntegrations': 'APIs & Integrationen',
    'nav.adminNetwork': 'Netzwerk',
    'nav.adminMaintenance': 'Aufräumen',
    'nav.adminSecurity': 'Sicherheit & Zugang',
    'nav.rewards': 'Belohnungen & Schätze',
    'nav.services': 'Dienste & Apps',
    'nav.admin': 'Admin',
    'nav.cameras': 'Kameras',
    'nav.devices': 'Netzwerkgeräte',
    'nav.automations': 'Automationen',
    'nav.logs': 'Debug-Logs',
    'nav.settings': 'Admin-Einstellungen',
    'nav.section.admin': 'Administration',
    'action.kiosk': 'Kiosk',
    'action.scan': 'LAN scannen',
    'action.scanning': 'Scanne…',
    'action.refresh': 'Aktualisieren',
    'action.save': 'Speichern',
    'action.cancel': 'Abbrechen',
    'action.edit': 'Bearbeiten',
    'action.add': 'Hinzufügen',
    'action.close': 'Schließen',
    'action.open': 'Öffnen',
    'action.openAll': 'Alle öffnen',

    // Admin Auth Modal
    'admin.auth.title': 'Admin-Bereich geschützt',
    'admin.auth.setupTitle': 'Admin-Passwort festlegen',
    'admin.auth.subtitle': 'Gib das Administrator-Passwort ein, um Systemeinstellungen, Netzwerkdiagnose und Integrationen zu öffnen.',
    'admin.auth.setupSubtitle': 'Lege ein Administrator-Passwort fest, um Einstellungen und Integrationen zu schützen.',
    'admin.auth.password': 'Admin-Passwort',
    'admin.auth.confirmPassword': 'Passwort bestätigen',
    'admin.auth.placeholder': 'Passwort eingeben…',
    'admin.auth.unlock': 'Admin entsperren',
    'admin.auth.createAndUnlock': 'Passwort speichern & entsperren',
    'admin.auth.mismatch': 'Passwörter stimmen nicht überein.',
    'admin.auth.tooShort': 'Passwort muss mindestens 4 Zeichen lang sein.',

    // Overview / Home Hub
    'hub.quickStats.devices': 'Geräte online',
    'hub.quickStats.lights': 'Lichter an',
    'hub.quickStats.events': 'Nächste Termine',
    'hub.quickStats.dashboards': 'Dashboards',
    'hub.rooms.title': 'Räume',
    'hub.rooms.subtitle': 'Tippe auf einen Raum für die dedizierte Gerätesteuerung',
    'hub.rooms.empty': 'Noch keine Smart-Home-Räume verbunden.',
    'hub.scenes.title': 'Szenen',
    'hub.calendar.title': 'Nächste Termine',
    'hub.calendar.empty': 'Keine anstehenden Termine für die gewählten Kalender.',
    'hub.calendar.tapHint': 'Termin antippen für Details',
    'hub.dashboards.title': 'Dienste & Dashboards',
    'hub.dashboards.empty': 'Keine Dashboards sichtbar. Aktiviere Dienste unter Dienste & Apps.',

    // Smart Home
    'sh.devicesCount': 'Geräte',
    'sh.activeCount': 'aktiv',

    // Calendars
    'cal.week': 'Woche',

    // Weather
    'weather.feelsLike': 'Gefühlt',
    'weather.today': 'Heute',
    'weather.unavailable': 'Wetterdaten nicht verfügbar',

    // Kiosk
    'kiosk.exit': 'Kiosk beenden',
    'kiosk.noEvents': 'Keine anstehenden Termine',

    // Media Player
    'media.title': 'Media Player',
    'media.searchPlaceholder': 'Radiosender, Spotify-Titel oder YouTube-Videos suchen…',
    'media.search': 'Suchen',
    'media.searching': 'Suche…',
    'media.presets': 'Gespeicherte Favoriten',
    'media.addPreset': 'Stream / Link hinzufügen',
    'media.nowPlaying': 'Läuft gerade',
    'media.radio': 'Radio',
    'media.spotify': 'Spotify',
    'media.youtube': 'YouTube',

    // Meals & Shopping
    'meals.ingredients': 'Zutaten',
    'meals.chefkoch.title': 'Chefkoch Rezeptsuche & Import',
    'meals.chefkoch.searchPlaceholder': 'Auf Chefkoch.de suchen (z. B. Lasagne, Curry, Pfannkuchen)…',
    'meals.chefkoch.urlPlaceholder': 'Oder eine chefkoch.de/rezepte/… URL einfügen',
    'meals.chefkoch.importUrl': 'URL importieren',
    'meals.chefkoch.importBtn': 'In Essensplan übernehmen',
    'meals.shopping.title': 'Einkaufsliste',
    'meals.shopping.qty': 'Menge',
    'meals.shopping.selectAll': 'Alle auswählen',
    'meals.shopping.deselectAll': 'Auswahl aufheben',
    'meals.shopping.clearChecked': 'Erledigte entfernen',
  },
} as const;

export type TranslationKey = keyof typeof translations.en;

export interface I18nContextValue {
  lang: AppLanguage;
  setLang: (lang: AppLanguage) => void;
  t: (key: TranslationKey, fallback?: string) => string;
  locale: string;
}

export const I18nContext = createContext<I18nContextValue>({
  lang: 'de',
  setLang: () => {},
  t: (key, fallback) => translations.de[key] ?? fallback ?? key,
  locale: 'de-DE',
});

export function translate(lang: AppLanguage, key: TranslationKey, fallback?: string): string {
  return translations[lang]?.[key] ?? translations.en[key] ?? fallback ?? key;
}

export function useI18n(): I18nContextValue {
  return useContext(I18nContext);
}
