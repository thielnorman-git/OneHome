import type { ComponentType, ReactNode } from 'react';
import type { WeatherForecastData } from '@shared/types';
import type { DeviceClass } from '../../layoutConfig';

/** Familienmitglied in der Kopfzeile. `avatar` rendert die App (Foto/Initialen/Fortschrittsring). */
export interface ShellProfile {
  id: string;
  name: string;
  avatar: ReactNode;
  /** Profilfarbe für den ruhigen Avatar-Ring in CardTabsShell. */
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

/** Gemeinsame Eigenschaften aller Shells. Fachansichten kommen unverändert als `children`. */
export interface ShellProps {
  items: ShellNavItem[];
  activeId: string;
  onSelect: (id: string) => void;
  /** Titel der aktiven Ansicht. */
  title: string;
  clock: string;
  weather?: WeatherForecastData | null;
  weatherLabel?: string;
  profileName: string;
  /** Hamburger-Drawer statt fester Navigation (schmale Viewports, Hochformat). */
  drawer: boolean;
  deviceClass: DeviceClass;
  lang: 'de' | 'en';
  onOpenProfile: () => void;
  /** Familien-Avatare mit Aufgaben-Badge (nur CardTabsShell zeigt sie). */
  profiles?: ShellProfile[];
  /** Klick auf ein anderes Profil; das aktive öffnet onOpenProfile. */
  onSelectProfile?: (id: string) => void;
  onOpenSettings: () => void;
  onOpenQuickAction: () => void;
  children: ReactNode;
}
