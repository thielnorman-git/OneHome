import type { CSSProperties } from 'react';
import { CloudSun, Menu, Settings, SlidersHorizontal } from 'lucide-react';
import { WeatherGlyph, getConditionLabel } from '../weatherUtils';
import type { ShellProps } from './shellTypes';

type HeaderProps = Pick<
  ShellProps,
  'title' | 'clock' | 'weather' | 'weatherLabel' | 'profileName' | 'lang' | 'onOpenProfile' | 'onOpenSettings'
> &
  Partial<Pick<ShellProps, 'profiles' | 'onSelectProfile'>> & {
    /** Zeigt den Hamburger-Knopf, der den Drawer öffnet. */
    showMenuButton: boolean;
    onOpenMenu: () => void;
    /** Öffnet das Wetter-Overlay (in CardTabsShell). */
    onOpenWeather?: () => void;
    /** Öffnet das Rechts-Drawer für Filter & sekundäre Toolbars (in CardTabsShell). */
    onOpenToolbar?: () => void;
    toolbarOpen?: boolean;
    toolbarBadgeCount?: number;
    toolbarHasContent?: boolean;
    /** Zusätzliche Navigation (z. B. Tabs) unter oder neben der Kopfzeile. */
    children?: React.ReactNode;
  };

/** Kompakte Karteikarten-Kopfzeile für CardTabsShell: Uhrzeit, Wetter-Pill, Profiltitel, Familien-Avatare & Zahnrad. */
export function CardTabsHeader({
  title,
  clock,
  weather,
  weatherLabel,
  profileName,
  lang,
  onOpenProfile,
  onOpenSettings,
  onOpenWeather,
  onOpenToolbar,
  toolbarOpen = false,
  toolbarBadgeCount = 0,
  toolbarHasContent = false,
  profiles,
  onSelectProfile,
  showMenuButton,
  onOpenMenu,
}: HeaderProps) {
  const initial = (profileName.trim()[0] ?? '?').toUpperCase();
  const shortCondition = weather ? getConditionLabel(weather.current, lang) : '';
  const roundedTemp = weather ? `${Math.round(weather.current.temp)}°` : weatherLabel;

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

        {weather ? (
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
            className="card-weather-pill"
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
        ) : roundedTemp ? (
          <span className="card-weather-pill card-weather-pill--static" data-testid="shell-weather">
            <CloudSun className="h-4 w-4 shrink-0" />
            <span className="card-weather-temp">{roundedTemp}</span>
          </span>
        ) : null}

        <div className="card-identity">
          <span className="card-profile-title">{profileName}</span>
          <span className="card-view-tag" data-testid="shell-title">
            {title}
          </span>
        </div>
      </div>

      <div className="card-header-right">
        {profiles && profiles.length > 0 ? (
          <div
            role="group"
            aria-label={lang === 'de' ? 'Familie' : 'Family'}
            className="card-profiles"
            data-testid="shell-profiles"
          >
            {profiles.map((p) => (
              <button
                key={p.id}
                type="button"
                data-testid={`shell-profile-${p.id}`}
                data-active={p.active ? 'true' : 'false'}
                aria-pressed={p.active}
                aria-label={
                  lang === 'de'
                    ? `${p.name}${p.openTasks > 0 ? `, ${p.openTasks} offene Aufgaben` : ''}`
                    : `${p.name}${p.openTasks > 0 ? `, ${p.openTasks} open tasks` : ''}`
                }
                title={p.name}
                style={{ '--profile-accent': p.color || '#64748b' } as CSSProperties}
                onClick={() => (p.active ? onOpenProfile() : onSelectProfile?.(p.id))}
                className="oh-shell-touch card-profile-btn"
              >
                <span className="card-profile-ring">{p.avatar}</span>
                {p.openTasks > 0 ? (
                  <span className="card-profile-badge" data-testid={`shell-profile-badge-${p.id}`}>
                    {p.openTasks > 99 ? '99+' : p.openTasks}
                  </span>
                ) : null}
              </button>
            ))}
          </div>
        ) : (
          <button
            type="button"
            onClick={onOpenProfile}
            aria-label={lang === 'de' ? `Profil: ${profileName}` : `Profile: ${profileName}`}
            className="oh-shell-touch oh-shell-avatar"
          >
            {initial}
          </button>
        )}

        {onOpenToolbar && (
          <button
            type="button"
            onClick={onOpenToolbar}
            aria-label={lang === 'de' ? 'Filter & Ansicht öffnen' : 'Open filters & view'}
            aria-haspopup="dialog"
            aria-expanded={toolbarOpen}
            data-testid="shell-toolbar-trigger"
            data-has-controls={toolbarHasContent ? 'true' : 'false'}
            className="oh-shell-touch card-icon-btn card-toolbar-btn"
          >
            <SlidersHorizontal className="h-5 w-5" />
            {toolbarBadgeCount > 0 ? (
              <span className="card-toolbar-badge" data-testid="shell-toolbar-badge">
                {toolbarBadgeCount > 99 ? '99+' : toolbarBadgeCount}
              </span>
            ) : null}
          </button>
        )}

        <button
          type="button"
          onClick={onOpenSettings}
          aria-label={lang === 'de' ? 'Einstellungen' : 'Settings'}
          data-testid="shell-settings"
          className="oh-shell-touch card-icon-btn"
        >
          <Settings className="h-5 w-5" />
        </button>
      </div>
    </header>
  );
}

/** Kopfzeile für bento-top und sidebar-classic: Uhrzeit, Wetter-Pill, Profil, Zahnrad. */
export default function ShellHeader({
  title,
  clock,
  weatherLabel,
  profileName,
  lang,
  onOpenProfile,
  onOpenSettings,
  profiles,
  onSelectProfile,
  showMenuButton,
  onOpenMenu,
  children,
}: HeaderProps) {
  const initial = (profileName.trim()[0] ?? '?').toUpperCase();
  return (
    <header className="oh-shell-header" data-testid="shell-header">
      <div className="oh-shell-header-row">
        {showMenuButton && (
          <button
            type="button"
            onClick={onOpenMenu}
            aria-label={lang === 'de' ? 'Menü öffnen' : 'Open navigation menu'}
            data-testid="shell-hamburger"
            className="oh-shell-touch oh-shell-iconbtn"
          >
            <Menu className="h-5 w-5" />
          </button>
        )}
        <div className="oh-shell-title">
          <span className="oh-shell-brand">OneHome</span>
          <span className="oh-shell-page" data-testid="shell-title">
            {title}
          </span>
        </div>
        <div className="oh-shell-header-right">
          <span className="oh-shell-clock" data-testid="shell-clock">
            {clock}
          </span>
          {weatherLabel ? (
            <span className="oh-shell-pill" data-testid="shell-weather">
              <CloudSun className="h-4 w-4" />
              {weatherLabel}
            </span>
          ) : null}
          {profiles && profiles.length > 0 ? (
            <div
              role="group"
              aria-label={lang === 'de' ? 'Familie' : 'Family'}
              className="oh-shell-profiles"
              data-testid="shell-profiles"
            >
              {profiles.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  data-testid={`shell-profile-${p.id}`}
                  data-active={p.active ? 'true' : 'false'}
                  aria-pressed={p.active}
                  aria-label={
                    lang === 'de'
                      ? `${p.name}${p.openTasks > 0 ? `, ${p.openTasks} offene Aufgaben` : ''}`
                      : `${p.name}${p.openTasks > 0 ? `, ${p.openTasks} open tasks` : ''}`
                  }
                  title={p.name}
                  onClick={() => (p.active ? onOpenProfile() : onSelectProfile?.(p.id))}
                  className="oh-shell-touch oh-shell-profile"
                >
                  {p.avatar}
                  {p.openTasks > 0 ? (
                    <span className="oh-shell-badge oh-shell-profile-badge" data-testid={`shell-profile-badge-${p.id}`}>
                      {p.openTasks > 99 ? '99+' : p.openTasks}
                    </span>
                  ) : null}
                </button>
              ))}
            </div>
          ) : (
            <button
              type="button"
              onClick={onOpenProfile}
              aria-label={lang === 'de' ? `Profil: ${profileName}` : `Profile: ${profileName}`}
              className="oh-shell-touch oh-shell-avatar"
            >
              {initial}
            </button>
          )}
          <button
            type="button"
            onClick={onOpenSettings}
            aria-label={lang === 'de' ? 'Einstellungen' : 'Settings'}
            className="oh-shell-touch oh-shell-iconbtn"
          >
            <Settings className="h-5 w-5" />
          </button>
        </div>
      </div>
      {children}
    </header>
  );
}
