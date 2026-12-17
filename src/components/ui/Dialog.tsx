import { useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

export interface DialogProps {
  open?: boolean;
  onClose?: () => void;
  role?: 'dialog' | 'alertdialog';
  ariaLabel?: string;
  ariaLabelledBy?: string;
  disableEscape?: boolean;
  /**
   * Opt-in backdrop click dismissal ONLY for non-form overlays (e.g. lightboxes, quick launchers).
   * Form and confirmation modals keep the default `false` per CLAUDE.md dialog-protection rule.
   */
  closeOnBackdrop?: boolean;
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
 * Unified accessible portal modal dialog primitive for OneHome.
 * Renders into document.body via createPortal so overflow:hidden containers and backdrop-filter
 * cards never clip or trap it. Provides role="dialog"|"alertdialog", aria-modal="true", Escape
 * dismissal, focus trapping, focus restoration on unmount, and backdrop click protection by default.
 */
export function Dialog({
  open = true,
  onClose,
  role = 'dialog',
  ariaLabel,
  ariaLabelledBy,
  disableEscape = false,
  closeOnBackdrop = false,
  backdropClassName = 'fixed inset-0 z-[60] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm',
  panelClassName = 'w-full max-w-lg max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-2xl border border-slate-700 bg-slate-900 shadow-2xl',
  children,
}: DialogProps) {
  const backdropRef = useRef<HTMLDivElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  // Callers pass inline callbacks. Held in a ref so a re-render (every keystroke in a form) does not
  // re-run the effect below, which would pull the focus out of the field being typed in.
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;

    // Move focus inside dialog if focus is currently outside (preserves autoFocus inside panel)
    const panel = panelRef.current;
    if (panel && !panel.contains(document.activeElement)) {
      const firstFocusable = panel.querySelector<HTMLElement>(FOCUSABLE_SELECTOR);
      (firstFocusable ?? panel).focus();
    }

    const isTopmostDialog = () => {
      const dialogs = document.querySelectorAll('[role="dialog"][aria-modal="true"], [role="alertdialog"][aria-modal="true"]');
      return dialogs.length === 0 || dialogs[dialogs.length - 1] === backdropRef.current;
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (!isTopmostDialog()) return;
      if (e.key === 'Escape' && !disableEscape && onCloseRef.current) {
        e.preventDefault();
        onCloseRef.current();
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
  }, [open, disableEscape]);

  if (!open) return null;

  const content = (
    <div
      ref={backdropRef}
      className={backdropClassName}
      role={role}
      aria-modal="true"
      aria-label={ariaLabelledBy ? undefined : ariaLabel}
      aria-labelledby={ariaLabelledBy}
      onClick={(e) => {
        if (closeOnBackdrop && onClose && e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div ref={panelRef} tabIndex={-1} className={`${panelClassName} focus:outline-none`}>
        {children}
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(content, document.body) : content;
}
