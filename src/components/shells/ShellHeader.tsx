import type { CSSProperties } from 'react';
import { CloudSun, Menu, Settings } from 'lucide-react';
import { OneHomeMark } from '../ui/OneHomeLogo';
import { WeatherGlyph, getConditionLabel } from '../weatherUtils';
import type { ShellProps } from './shellTypes';

type HeaderProps = Pick<
  ShellProps,
  | 'title'
  | 'clock'
  | 'weather'
  | 'weatherLabel'
  | 'profileName'
  | 'lang'
  | 'onOpenProfile'
  | 'onOpenUpdateModal'
  | 'updateAvailable'
> &
  Partial<Pick<ShellProps, 'profiles' | 'onSelectProfile'>> & {
    /** Zeigt den Hamburger-Knopf + OneHome-Logo im Header (schmale Viewports). */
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

/** Kompakte Karteikarten-Kopfzeile für Card Board: Uhrzeit, Wetter-Pill, Profiltitel, Avatare & ein zentrales Zahnrad. */
export function CardTabsHeader({
  title,
  clock,
  weather,
  weatherLabel,
  profileName,
  lang,
  onOpenProfile,
  onOpenUpdateModal,
  updateAvailable = false,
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
          <>
            <button
              type="button"
              onClick={onOpenMenu}
              aria-label={lang === 'de' ? 'Menü öffnen' : 'Open navigation menu'}
              data-testid="shell-hamburger"
              className="oh-shell-touch card-icon-btn"
            >
              <Menu className="h-5 w-5" />
            </button>
            <button
              type="button"
              onClick={onOpenUpdateModal}
              aria-label={
                lang === 'de'
                  ? 'OneHome · Version & Update prüfen'
                  : 'OneHome · Check version & updates'
              }
              title={
                lang === 'de'
                  ? 'OneHome · Version & GitHub-Update prüfen'
                  : 'OneHome · Version & GitHub Update Check'
              }
              data-testid="shell-brand-update"
              className="card-rail-brand-btn shrink-0"
            >
              <OneHomeMark className="h-7 w-7" />
              {updateAvailable && (
                <span
                  className="oh-update-dot"
                  data-testid="update-available-badge"
                  aria-label={lang === 'de' ? 'Update verfügbar' : 'Update available'}
                />
              )}
            </button>
          </>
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
          className="oh-shell-touch card-icon-btn card-toolbar-btn"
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
