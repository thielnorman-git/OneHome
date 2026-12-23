import type { ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';

interface OverviewWidgetHeaderProps {
  icon: ReactNode;
  title: string;
  /** Counter next to the title; must not change the header's height. */
  badge?: ReactNode;
  subtitle?: string;
  action?: ReactNode;
}

/** The one head of every overview widget, so that neighbouring cards start their content on the same line. */
export function OverviewWidgetHeader({ icon, title, badge, subtitle, action }: OverviewWidgetHeaderProps) {
  return (
    <div className="oh-widget-head" data-testid="overview-widget-head">
      <div className="oh-widget-head__lead">
        <span className="oh-widget-head__icon" aria-hidden>
          {icon}
        </span>
        <div className="min-w-0">
          <div className="flex min-w-0 items-center gap-2">
            <h2 className="line-clamp-2 text-xs font-medium tracking-wider text-slate-200 uppercase">{title}</h2>
            {badge}
          </div>
          {subtitle && <p className="truncate text-[11px] text-slate-400">{subtitle}</p>}
        </div>
      </div>
      {action && <div className="flex shrink-0 items-center gap-2">{action}</div>}
    </div>
  );
}

export function OverviewHeaderLink({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="oh-widget-link" aria-label={label}>
      <span className="oh-widget-link__label">{label}</span> <ChevronRight className="h-3.5 w-3.5" aria-hidden />
    </button>
  );
}
