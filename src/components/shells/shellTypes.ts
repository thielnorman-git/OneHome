import type { ComponentType, ReactNode } from 'react';
import type { ColorMode, DesignPreset, NavLayout, WeatherForecastData } from '@shared/types';
import type { DeviceClass } from '../../layoutConfig';

/** Familienmitglied in der Kopfzeile. `avatar` rendert die App (Foto/Initialen/Fortschrittsring). */
export interface ShellProfile {
  id: string;
  name: string;
  avatar: ReactNode;
  /** Profilfarbe für den ruhigen Avatar-Ring im Card Board. */
  color?: string;
  /** Offene zugewiesene Aufgaben (Badge entfällt bei 0). */
  openTasks: number;
  active: boolean;
}

export interface ShellNavItem {
  id: string;
  label: string;
  icon: ComponentType<{ className?: string }>;
  badge?: number;
}

/** Gemeinsame Eigenschaften der Card-Board-Shell. Fachansichten kommen unverändert als `children`. */
export interface ShellProps {
  items: ShellNavItem[];
  activeId: string;
  onSelect: (id: string) => void;
  /** Navigations-Position: Seite (links) oder Oben. */
  navLayout: NavLayout;
  /** Aktive Shell/Ansicht auf diesem Gerät. */
  designPreset: DesignPreset;
  /** Ob auf diesem Gerät eine eigene, vom Server-Standard abweichende Auswahl gespeichert ist. */
  hasDeviceOverride?: boolean;
  /** Titel der aktiven Ansicht. */
  title: string;
  clock: string;
  weather?: WeatherForecastData | null;
  weatherLabel?: string;
  profileName: string;
  /** Avatar des aktuell aktiven Profils für die gut sichtbare Profil-Pill im Header. */
  activeProfileAvatar?: ReactNode;
  /** Farbakzent des aktuell aktiven Profils (oder Familienfarbe bei „Alle“-Ansicht). */
  activeProfileColor?: string;
  /** Ob die explizite „Alle“-/Familien-Ansicht aktiv ist. */
  familyAllView?: boolean;
  /** Ob zwischen Einzelprofil und „Alle“-/Familien-Ansicht umgeschaltet werden kann. */
  canToggleFamilyAllView?: boolean;
  /** Aktiviert die explizite „Alle“-/Familien-Ansicht. */
  onToggleFamilyAllView?: () => void;
  /** Hamburger-Drawer statt fester Navigation (schmale Viewports, Hochformat). */
  drawer: boolean;
  deviceClass: DeviceClass;
  lang: 'de' | 'en';
  colorMode: ColorMode;
  onChangeDesignPreset: (preset: DesignPreset) => void;
  onChangeNavLayout: (nav: NavLayout) => void;
  onChangeColorMode: (mode: ColorMode) => void;
  onResetDeviceAppearance?: () => void;
  /** Profilfoto oder Profil-Pille angetippt: öffnet das Profilmenü am Anker. */
  onOpenProfile: (anchor: HTMLElement) => void;
  /** Optionale Schnellsteuerung in der Kopfzeile (z. B. Wanddisplay ein/aus), vor dem Zahnrad. */
  headerExtra?: ReactNode;
  /** Familien-Avatare mit Aufgaben-Badge. */
  profiles?: ShellProfile[];
  /** Klick auf ein anderes Profil; das aktive öffnet onOpenProfile. */
  onSelectProfile?: (id: string) => void;
  onOpenSettings: () => void;
  onOpenUpdateModal: () => void;
  updateAvailable?: boolean;
  onEnterScreensaver: () => void;
  onEnterSleepMode?: () => void;
  sleepPause?: { pausedUntilMs: number | null; onToggle: () => void };
  screensaverPause?: { pausedUntilMs: number | null; onToggle: () => void };
  onOpenRestart?: () => void;
  children: ReactNode;
}
