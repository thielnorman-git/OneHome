import { useEffect, useRef, type ReactNode } from 'react';

export interface DialogProps {
  open?: boolean;
  onClose?: () => void;
  ariaLabel?: string;
  ariaLabelledBy?: string;
  disableEscape?: boolean;
  backdropClassName?: string;
  panelClassName?: string;
  children: ReactNode;
}

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

/**
 * Reusable accessible modal dialog primitive for OneHome.
 * Provides role="dialog", aria-modal="true", Escape dismissal, focus trapping,
 * focus restoration on unmount, and responsive scroll protection.
 * Intentionally does NOT close on backdrop click per OneHome UX convention.
 */
export function Dialog({
  open = true,
  onClose,
  ariaLabel,
  ariaLabelledBy,
  disableEscape = false,
  backdropClassName = 'fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm',
  panelClassName = 'w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-2xl border border-slate-700 bg-slate-900 shadow-2xl',
  children,
}: DialogProps) {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) return;
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;

    // Move focus inside dialog if focus is currently outside
    const panel = panelRef.current;
    if (panel && !panel.contains(document.activeElement)) {
      const firstFocusable = panel.querySelector<HTMLElement>(FOCUSABLE_SELECTOR);
      (firstFocusable ?? panel).focus();
    }

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !disableEscape && onClose) {
        e.preventDefault();
        onClose();
        return;
      }
      if (e.key === 'Tab' && panelRef.current) {
        const focusables = Array.from(
          panelRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)
        ).filter((el) => el.offsetParent !== null || el === document.activeElement);
        if (focusables.length === 0) {
          e.preventDefault();
          panelRef.current.focus();
          return;
        }
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      if (previousFocusRef.current && document.contains(previousFocusRef.current)) {
        previousFocusRef.current.focus();
      }
    };
  }, [open, onClose, disableEscape]);

  if (!open) return null;

  return (
    <div
      className={backdropClassName}
      role="dialog"
      aria-modal="true"
      aria-label={ariaLabelledBy ? undefined : ariaLabel}
      aria-labelledby={ariaLabelledBy}
    >
      <div ref={panelRef} tabIndex={-1} className={`${panelClassName} focus:outline-none`}>
        {children}
      </div>
    </div>
  );
}
