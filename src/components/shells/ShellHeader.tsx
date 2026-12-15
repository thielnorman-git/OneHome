import { CloudSun, Menu, Settings } from 'lucide-react';
import type { ShellProps } from './shellTypes';

type HeaderProps = Pick<
  ShellProps,
  'title' | 'clock' | 'weatherLabel' | 'profileName' | 'lang' | 'onOpenProfile' | 'onOpenSettings'
> & {
  /** Zeigt den Hamburger-Knopf, der den Drawer öffnet. */
  showMenuButton: boolean;
  onOpenMenu: () => void;
  /** Zusätzliche Navigation (z. B. Tabs) unter oder neben der Kopfzeile. */
  children?: React.ReactNode;
};

/** Kopfzeile aller Shells: Uhrzeit, Wetter-Pill, Profil, Zahnrad. */
export default function ShellHeader({
  title,
  clock,
  weatherLabel,
  profileName,
  lang,
  onOpenProfile,
  onOpenSettings,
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
          <button
            type="button"
            onClick={onOpenProfile}
            aria-label={lang === 'de' ? `Profil: ${profileName}` : `Profile: ${profileName}`}
            className="oh-shell-touch oh-shell-avatar"
          >
            {initial}
          </button>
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
