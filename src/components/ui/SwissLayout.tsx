import type { ReactNode } from 'react';
import { CARD_SURFACE_CLASS } from './Primitives';

interface SwissSectionProps {
  title?: string;
  subtitle?: string;
  icon?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
  noPadding?: boolean;
  /** Replaces the built-in head (the overview brings its own). */
  header?: ReactNode;
}

/**
 * Architectural Swiss Grid Section:
 * Sharp 1px slate-800 border, flat slate-900 surface, hairline header divider, zero drop-shadow.
 */
export function SwissSection({
  title,
  subtitle,
  icon,
  action,
  children,
  className = '',
  bodyClassName = '',
  noPadding = false,
  header,
}: SwissSectionProps) {
  return (
    <section className={`${CARD_SURFACE_CLASS} ${className}`}>
      {header}
      {!header && (title || action) && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 px-5 py-3">
          <div className="flex min-w-0 items-center gap-2.5">
            {icon && <span className="shrink-0 text-amber-400">{icon}</span>}
            <div className="min-w-0">
              {title && (
                <h2 className="text-xs font-medium tracking-wider text-slate-200 uppercase">
                  {title}
                </h2>
              )}
              {subtitle && <p className="mt-0.5 text-[11px] text-slate-400">{subtitle}</p>}
            </div>
          </div>
          {action && <div className="flex shrink-0 items-center gap-2">{action}</div>}
        </div>
      )}
      {/* Only the body clips, so header popovers (calendar filter) are not cut off. */}
      <div className={`overflow-hidden rounded-b-2xl ${noPadding ? '' : 'p-5'} ${bodyClassName}`}>{children}</div>
    </section>
  );
}

interface SwissBadgeProps {
  children: ReactNode;
  tone?: 'neutral' | 'gold' | 'neon' | 'emerald' | 'danger' | 'exam';
  className?: string;
}

const BADGE_TONES: Record<NonNullable<SwissBadgeProps['tone']>, string> = {
  neutral: 'border-slate-700 bg-slate-950 text-slate-300',
  gold: 'border-amber-500/50 bg-amber-500/10 text-amber-400',
  neon: 'border-cyan-400/50 bg-cyan-400/10 text-cyan-400',
  emerald: 'border-emerald-400/50 bg-emerald-400/10 text-emerald-400',
  danger: 'border-rose-500/50 bg-rose-500/10 text-rose-400',
  exam: 'border-fuchsia-400/50 bg-fuchsia-400/10 text-fuchsia-300',
};

export function SwissBadge({ children, tone = 'neutral', className = '' }: SwissBadgeProps) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 font-mono text-[10px] font-medium tracking-wider uppercase tabular-nums ${BADGE_TONES[tone]} ${className}`}
    >
      {children}
    </span>
  );
}

interface SwissMetricProps {
  label: string;
  value: ReactNode;
  meta?: ReactNode;
  accent?: 'default' | 'gold' | 'neon' | 'emerald' | 'danger';
  icon?: ReactNode;
  onClick?: () => void;
}

const METRIC_VALUE_TONE: Record<NonNullable<SwissMetricProps['accent']>, string> = {
  default: 'text-slate-100',
  gold: 'text-amber-400',
  neon: 'text-cyan-400',
  emerald: 'text-emerald-400',
  danger: 'text-rose-400',
};

export function SwissMetricCell({
  label,
  value,
  meta,
  accent = 'default',
  icon,
  onClick,
}: SwissMetricProps) {
  const inner = (
    <>
      <div className="flex items-center justify-between gap-2">
        <span className="text-[10px] font-medium tracking-wider text-slate-400 uppercase">{label}</span>
        {icon && <span className="text-slate-500">{icon}</span>}
      </div>
      <div className={`mt-2.5 font-mono text-2xl font-semibold tracking-tight tabular-nums ${METRIC_VALUE_TONE[accent]}`}>
        {value}
      </div>
      {meta && <div className="mt-1 font-mono text-[11px] text-slate-400 tabular-nums">{meta}</div>}
    </>
  );

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        className="flex flex-col justify-between bg-slate-900 p-4 text-left transition-colors hover:bg-slate-950 focus:outline-none focus-visible:-outline-offset-2 focus-visible:ring-1 focus-visible:ring-amber-400 focus-visible:ring-inset"
      >
        {inner}
      </button>
    );
  }

  return <div className="flex flex-col justify-between bg-slate-900 p-4">{inner}</div>;
}
