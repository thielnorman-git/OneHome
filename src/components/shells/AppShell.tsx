import { useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import type { LayoutShell } from '../../layoutConfig';
import NavDrawer from './NavDrawer';
import ShellHeader from './ShellHeader';
import type { ShellNavItem, ShellProps } from './shellTypes';

function useDrawerState(drawer: boolean) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!drawer) setOpen(false);
  }, [drawer]);
  return [open, setOpen] as const;
}

interface NavListProps {
  items: ShellNavItem[];
  activeId: string;
  onSelect: (id: string) => void;
  variant: 'tabs' | 'bar' | 'list';
}

function NavList({ items, activeId, onSelect, variant }: NavListProps) {
  return (
    <>
      {items.map((item) => {
        const Icon = item.icon;
        const active = item.id === activeId;
        return (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={active}
            data-testid={`shell-nav-${item.id}`}
            onClick={() => onSelect(item.id)}
            className={`oh-shell-navitem oh-shell-touch oh-shell-navitem--${variant}`}
            data-active={active ? 'true' : 'false'}
          >
            <Icon className="h-5 w-5 shrink-0" />
            <span className={variant === 'tabs' ? 'oh-shell-navlabel' : 'truncate'}>{item.label}</span>
            {item.badge ? <span className="oh-shell-badge">{item.badge}</span> : null}
          </button>
        );
      })}
    </>
  );
}

/** Karteikarten-Navigation links; aktiver Tab geht nahtlos in die Hauptfläche über. */
function CardTabsShell(props: ShellProps) {
  const { drawer, items, activeId, onSelect, lang, children, onOpenQuickAction, deviceClass } = props;
  const [open, setOpen] = useDrawerState(drawer);
  return (
    <div className="oh-shell oh-shell--card-tabs" data-shell="card-tabs" data-device-class={deviceClass}>
      {!drawer && (
        <nav
          role="tablist"
          aria-orientation="vertical"
          aria-label={lang === 'de' ? 'Hauptnavigation' : 'Main navigation'}
          className="oh-shell-rail"
          data-testid="shell-rail"
        >
          <NavList items={items} activeId={activeId} onSelect={onSelect} variant="tabs" />
        </nav>
      )}
      <div className="oh-shell-body">
        <ShellHeader {...props} showMenuButton={drawer} onOpenMenu={() => setOpen(true)} />
        <main className="oh-shell-main oh-shell-main--card" data-testid="shell-main">
          {children}
        </main>
      </div>
      <button
        type="button"
        onClick={onOpenQuickAction}
        aria-label={lang === 'de' ? 'Schnellaktion öffnen' : 'Open quick action'}
        data-testid="shell-fab"
        className="oh-shell-fab"
      >
        <Plus className="h-6 w-6" />
      </button>
      {drawer && (
        <NavDrawer open={open} items={items} activeId={activeId} lang={lang} onSelect={onSelect} onClose={() => setOpen(false)} />
      )}
    </div>
  );
}

/** Obere Navigation mit ruhigem Raster für breite Ansichten. */
function BentoTopShell(props: ShellProps) {
  const { drawer, items, activeId, onSelect, lang, children, deviceClass } = props;
  const [open, setOpen] = useDrawerState(drawer);
  return (
    <div className="oh-shell oh-shell--bento-top" data-shell="bento-top" data-device-class={deviceClass}>
      <ShellHeader {...props} profiles={undefined} showMenuButton={drawer} onOpenMenu={() => setOpen(true)}>
        {!drawer && (
          <nav
            role="tablist"
            aria-label={lang === 'de' ? 'Hauptnavigation' : 'Main navigation'}
            className="oh-shell-topbar"
            data-testid="shell-topbar"
          >
            <NavList items={items} activeId={activeId} onSelect={onSelect} variant="bar" />
          </nav>
        )}
      </ShellHeader>
      <main className="oh-shell-main oh-shell-main--bento" data-testid="shell-main">
        <div className="oh-shell-bento">{children}</div>
      </main>
      {drawer && (
        <NavDrawer open={open} items={items} activeId={activeId} lang={lang} onSelect={onSelect} onClose={() => setOpen(false)} />
      )}
    </div>
  );
}

/** Bisherige klassische Navigation (linke Seitenleiste) als wählbare Shell. */
function ClassicSidebarShell(props: ShellProps) {
  const { drawer, items, activeId, onSelect, lang, children, deviceClass } = props;
  const [open, setOpen] = useDrawerState(drawer);
  return (
    <div className="oh-shell oh-shell--sidebar-classic" data-shell="sidebar-classic" data-device-class={deviceClass}>
      <ShellHeader {...props} profiles={undefined} showMenuButton={drawer} onOpenMenu={() => setOpen(true)} />
      <div className="oh-shell-split">
        {!drawer && (
          <nav
            role="tablist"
            aria-orientation="vertical"
            aria-label={lang === 'de' ? 'Hauptnavigation' : 'Main navigation'}
            className="oh-shell-sidebar"
            data-testid="shell-sidebar"
          >
            <NavList items={items} activeId={activeId} onSelect={onSelect} variant="list" />
          </nav>
        )}
        <main className="oh-shell-main" data-testid="shell-main">
          {children}
        </main>
      </div>
      {drawer && (
        <NavDrawer open={open} items={items} activeId={activeId} lang={lang} onSelect={onSelect} onClose={() => setOpen(false)} />
      )}
    </div>
  );
}

const SHELLS: Record<LayoutShell, (props: ShellProps) => React.ReactElement> = {
  'card-tabs': CardTabsShell,
  'bento-top': BentoTopShell,
  'sidebar-classic': ClassicSidebarShell,
};

export default function AppShell({ shell, ...props }: ShellProps & { shell: LayoutShell }) {
  const Shell = SHELLS[shell];
  return <Shell {...props} />;
}

export { CardTabsShell, BentoTopShell, ClassicSidebarShell };
