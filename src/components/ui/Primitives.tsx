import type {
  ButtonHTMLAttributes,
  HTMLAttributes,
  InputHTMLAttributes,
  ReactNode,
  SelectHTMLAttributes,
} from 'react';

/**
 * Shared token-based surface and control classes so sub-views do not maintain local cardShell
 * strings or drift on radii (`--radius-2xl` / `rounded-lg`) and touch heights (`44px` / `48px` kiosk).
 */
export const CARD_SURFACE_CLASS = 'rounded-2xl border border-slate-800 bg-slate-900 shadow-none';

export const INPUT_SURFACE_CLASS =
  'min-h-[44px] rounded-lg border border-slate-800 bg-slate-950 px-3 py-2 text-xs text-white focus:border-amber-400 focus:outline-none';

export const BUTTON_BASE_CLASS =
  'inline-flex items-center justify-center gap-1.5 rounded-lg text-xs font-semibold transition disabled:opacity-50';

export const BUTTON_SIZES = {
  default: 'min-h-[44px] px-3.5 py-2',
  kiosk: 'min-h-[48px] px-4 py-2.5',
  icon: 'h-[44px] w-[44px] p-0',
  kioskIcon: 'h-[48px] w-[48px] p-0',
} as const;

export const BUTTON_VARIANTS = {
  primary: 'bg-amber-400 text-slate-950 hover:bg-amber-300',
  secondary: 'border border-slate-700 bg-slate-900 text-slate-200 hover:border-slate-500 hover:text-white',
  success: 'bg-emerald-400 text-slate-950 hover:bg-emerald-300',
  danger: 'border border-rose-500/40 bg-rose-500/15 text-rose-200 hover:bg-rose-500/25',
  ghost: 'text-slate-300 hover:bg-slate-800 hover:text-white',
} as const;

export interface SurfaceCardProps extends HTMLAttributes<HTMLElement> {
  as?: 'section' | 'div' | 'aside';
  children: ReactNode;
}

export function SurfaceCard({
  as: Tag = 'section',
  className = '',
  children,
  ...rest
}: SurfaceCardProps) {
  return (
    <Tag className={`${CARD_SURFACE_CLASS} ${className}`.trim()} {...rest}>
      {children}
    </Tag>
  );
}

export interface UiInputProps extends InputHTMLAttributes<HTMLInputElement> {
  kiosk?: boolean;
}

export function UiInput({ kiosk = false, className = '', ...rest }: UiInputProps) {
  return (
    <input
      className={`${INPUT_SURFACE_CLASS} ${kiosk ? 'min-h-[48px]' : ''} ${className}`.trim()}
      {...rest}
    />
  );
}

export interface UiSelectProps extends SelectHTMLAttributes<HTMLSelectElement> {
  kiosk?: boolean;
}

export function UiSelect({ kiosk = false, className = '', ...rest }: UiSelectProps) {
  return (
    <select
      className={`${INPUT_SURFACE_CLASS} ${kiosk ? 'min-h-[48px]' : ''} ${className}`.trim()}
      {...rest}
    />
  );
}

export interface UiButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: keyof typeof BUTTON_VARIANTS;
  size?: keyof typeof BUTTON_SIZES;
}

export function UiButton({
  variant = 'secondary',
  size = 'default',
  type = 'button',
  className = '',
  ...rest
}: UiButtonProps) {
  return (
    <button
      type={type}
      className={`${BUTTON_BASE_CLASS} ${BUTTON_SIZES[size]} ${BUTTON_VARIANTS[variant]} ${className}`.trim()}
      {...rest}
    />
  );
}
