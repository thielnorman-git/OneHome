import type { CSSProperties } from 'react';
import { CloudSun, Menu, Settings, Users } from 'lucide-react';
import type { WeatherForecastData } from '@shared/types';
import { WeatherGlyph, getConditionLabel } from '../weatherUtils';
import { AgentHeaderTrigger } from '../AgentTrigger';
import { AgentWakeSlot } from '../AgentWakeSlot';
import type { ShellProps } from './shellTypes';

export interface HeaderWeatherPillProps {
  weather?: WeatherForecastData | null;
  weatherLabel?: string;
  lang: 'de' | 'en';
  onOpenWeather?: () => void;
  className?: string;
}

/**
 * Einheitliche Wetter-Status-Pill (Vorlage: Card Board).
 * Wird identisch in Card Board, OneHome Klassisch und Swiss Grid gerendert.
 */
export function HeaderWeatherPill({
  weather,
  weatherLabel,
  lang,
  onOpenWeather,
  className = '',
}: HeaderWeatherPillProps) {
  const shortCondition = weather ? getConditionLabel(weather.current, lang) : '';
  const roundedTemp = weather ? `${Math.round(weather.current.temp)}°` : weatherLabel;

  if (weather) {
    return (
      <button
        type="button"
        onClick={onOpenWeather}
        aria-haspopup="dialog"
        aria-label={
          lang === 'de'
            ? `Wetter: ${roundedTemp} ${shortCondition} – Vorhersage öffnen`
            : `Weather: ${roundedTemp} ${shortCondition} – open forecast`
        }
        data-testid="shell-weather"
        className={`card-weather-pill ${className}`.trim()}
      >
        <WeatherGlyph
          icon={weather.current.icon}
          isDay={weather.current.isDay ?? true}
          className="h-4 w-4 shrink-0"
          tone="classic"
        />
        <span className="card-weather-temp">{roundedTemp}</span>
        {shortCondition ? <span className="card-weather-status">{shortCondition}</span> : null}
      </button>
    );
  }
  if (roundedTemp) {
    return (
      <span
        className={`card-weather-pill card-weather-pill--static ${className}`.trim()}
        data-testid="shell-weather"
      >
        <CloudSun className="h-4 w-4 shrink-0" />
        <span className="card-weather-temp">{roundedTemp}</span>
      </span>
    );
  }
  return null;
}

type HeaderProps = Pick<
  ShellProps,
  | 'title'
  | 'clock'
  | 'weather'
  | 'weatherLabel'
  | 'profileName'
  | 'activeProfileAvatar'
  | 'activeProfileColor'
  | 'familyAllView'
  | 'canToggleFamilyAllView'
  | 'onToggleFamilyAllView'
  | 'lang'
  | 'onOpenProfile'
> &
  Partial<Pick<ShellProps, 'profiles' | 'onSelectProfile' | 'headerExtra'>> & {
    /** Zeigt den Hamburger-Knopf im Header (schmale Viewports); das Logo erscheint dort nur im NavDrawer. */
    showMenuButton: boolean;
    onOpenMenu: () => void;
    /** Öffnet das Wetter-Overlay. */
    onOpenWeather?: () => void;
    /** Öffnet das Rechts-Drawer (Filter, Schnellaktionen & Einstellungen). */
    onOpenToolbar: () => void;
    toolbarOpen?: boolean;
    toolbarBadgeCount?: number;
    toolbarHasContent?: boolean;
  };

/** Kompakte Karteikarten-Kopfzeile für Card Board: Uhrzeit, Wetter-Pill, klare Profil-Pill, „Alle“ + Avatare & zentrales Zahnrad. */
export function CardTabsHeader({
  title,
  clock,
  weather,
  weatherLabel,
  profileName,
  activeProfileAvatar,
  activeProfileColor,
  familyAllView = false,
  canToggleFamilyAllView = false,
  onToggleFamilyAllView,
  lang,
  onOpenProfile,
  onOpenWeather,
  onOpenToolbar,
  toolbarOpen = false,
  toolbarBadgeCount = 0,
  toolbarHasContent = false,
  profiles,
  onSelectProfile,
  headerExtra,
  showMenuButton,
  onOpenMenu,
}: HeaderProps) {
  const initial = (profileName.trim()[0] ?? '?').toUpperCase();
  const allLabel = lang === 'de' ? 'Alle' : 'All';
  const activeAccent = familyAllView ? '#0ea5e9' : activeProfileColor || '#64748b';
  const activeDisplayName = familyAllView
    ? lang === 'de'
      ? 'Alle · Familie'
      : 'All · Family'
    : profileName;

  return (
    <header className="card-header" data-testid="shell-header">
      <div className="card-header-left">
        {showMenuButton && (
          <button
            type="button"
            onClick={onOpenMenu}
            aria-label={lang === 'de' ? 'Menü öffnen' : 'Open navigation menu'}
            data-testid="shell-hamburger"
            className="oh-shell-touch card-icon-btn"
          >
            <Menu className="h-5 w-5" />
          </button>
        )}

        <span className="card-clock" data-testid="shell-clock">
          {clock}
        </span>

        <HeaderWeatherPill
          weather={weather}
          weatherLabel={weatherLabel}
          lang={lang}
          onOpenWeather={onOpenWeather}
        />

        <div className="card-identity">
          <button
            type="button"
            onClick={(e) => onOpenProfile(e.currentTarget)}
            data-testid="shell-active-profile-pill"
            data-family-all={familyAllView ? 'true' : 'false'}
            aria-label={
              familyAllView
                ? lang === 'de'
                  ? `Aktive Ansicht: ${activeDisplayName} (angemeldet: ${profileName})`
                  : `Active view: ${activeDisplayName} (signed in: ${profileName})`
                : lang === 'de'
                  ? `Aktives Profil: ${profileName}`
                  : `Active profile: ${profileName}`
            }
            style={{ '--active-profile-accent': activeAccent } as CSSProperties}
            className="oh-shell-touch card-active-profile-pill"
          >
            {familyAllView ? (
              <span className="card-active-profile-icon" aria-hidden="true">
                <Users className="h-4 w-4" />
              </span>
            ) : activeProfileAvatar ? (
              <span className="card-active-profile-avatar" aria-hidden="true">
                {activeProfileAvatar}
              </span>
            ) : (
              <span className="card-active-profile-icon" aria-hidden="true">
                {initial}
              </span>
            )}
            <span className="card-active-profile-dot" aria-hidden="true" />
            <span className="card-active-profile-name">{activeDisplayName}</span>
          </button>
          <span className="card-view-tag" data-testid="shell-title">
            {title}
          </span>
        </div>
      </div>

      <div className="card-header-right">
        {/* Assistent: links neben „Alle“, ab 768 px; darunter bleibt der eine schwebende Trigger */}
        <AgentWakeSlot place="header" />
        <AgentHeaderTrigger />
        {profiles && profiles.length > 0 ? (
          <div
            role="group"
            aria-label={lang === 'de' ? 'Familie' : 'Family'}
            className="card-profiles"
            data-testid="shell-profiles"
          >
            {canToggleFamilyAllView && onToggleFamilyAllView && (
              <button
                type="button"
                data-testid="shell-profile-all"
                data-active={familyAllView ? 'true' : 'false'}
                aria-pressed={familyAllView}
                aria-label={lang === 'de' ? 'Alle · Familien-Ansicht' : 'All · Family view'}
                title={lang === 'de' ? 'Alle · Familien-Ansicht' : 'All · Family view'}
                style={{ '--profile-accent': '#0ea5e9' } as CSSProperties}
                onClick={onToggleFamilyAllView}
                className="oh-shell-touch card-profile-btn card-profile-btn--all shrink-0"
              >
                <span className="card-profile-all-pill">
                  <Users className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span className="card-profile-all-label">{allLabel}</span>
                </span>
              </button>
            )}
            {profiles.map((p) => (
              <button
                key={p.id}
                type="button"
                data-testid={`shell-profile-${p.id}`}
                data-active={p.active ? 'true' : 'false'}
                aria-pressed={p.active}
                aria-label={
                  lang === 'de'
                    ? `${p.name}${p.openTasks > 0 ? `, ${p.openTasks} ${p.openTasks === 1 ? 'offene Aufgabe' : 'offene Aufgaben'}` : ''}`
                    : `${p.name}${p.openTasks > 0 ? `, ${p.openTasks} ${p.openTasks === 1 ? 'open task' : 'open tasks'}` : ''}`
                }
                title={
                  lang === 'de'
                    ? `${p.name}${p.openTasks > 0 ? ` · ${p.openTasks} ${p.openTasks === 1 ? 'offene Aufgabe' : 'offene Aufgaben'}` : ''}`
                    : `${p.name}${p.openTasks > 0 ? ` · ${p.openTasks} ${p.openTasks === 1 ? 'open task' : 'open tasks'}` : ''}`
                }
                style={{ '--profile-accent': p.color || '#64748b' } as CSSProperties}
                onClick={(e) => (p.active ? onOpenProfile(e.currentTarget) : onSelectProfile?.(p.id))}
                className="oh-shell-touch card-profile-btn shrink-0"
              >
                <span className="card-profile-ring">{p.avatar}</span>
                {p.openTasks > 0 ? (
                  <span
                    className="card-profile-badge"
                    data-testid={`shell-profile-badge-${p.id}`}
                    data-open-tasks={p.openTasks}
                    aria-hidden="true"
                  />
                ) : null}
              </button>
            ))}
          </div>
        ) : (
          <button
            type="button"
            onClick={(e) => onOpenProfile(e.currentTarget)}
            aria-label={lang === 'de' ? `Profil: ${profileName}` : `Profile: ${profileName}`}
            className="oh-shell-touch oh-shell-avatar"
          >
            {initial}
          </button>
        )}

        {headerExtra}

        {/* Ein zentraler Zahnrad-Button öffnet das Rechts-Drawer (Filter, Schnellaktionen & Einstellungen). */}
        <button
          type="button"
          onClick={onOpenToolbar}
          aria-label={
            lang === 'de'
              ? 'Menü, Filter & Einstellungen öffnen'
              : 'Open menu, filters & settings'
          }
          aria-haspopup="dialog"
          aria-expanded={toolbarOpen}
          data-testid="shell-toolbar-trigger"
          data-has-controls={toolbarHasContent ? 'true' : 'false'}
          className="oh-shell-touch card-icon-btn card-toolbar-btn shrink-0"
        >
          <Settings className="h-5 w-5" />
          {toolbarBadgeCount > 0 ? (
            <span className="card-toolbar-badge" data-testid="shell-toolbar-badge">
              {toolbarBadgeCount > 99 ? '99+' : toolbarBadgeCount}
            </span>
          ) : null}
        </button>
      </div>
    </header>
  );
}
