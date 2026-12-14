import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';

/**
 * Dialog layer above the whole app and below the confetti (z-index 70). It never closes on a
 * backdrop click; the content brings its own buttons.
 */
export function Modal({ label, className = 'border-slate-700', children }: { label: string; className?: string; children: ReactNode }) {
  return createPortal(
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm">
      <div
        role="dialog"
        aria-modal="true"
        aria-label={label}
        className={`flex max-h-[calc(100dvh-2rem)] w-full max-w-sm flex-col overflow-hidden rounded-3xl border bg-slate-900 shadow-2xl ${className}`}
      >
        {children}
      </div>
    </div>,
    document.body
  );
}
