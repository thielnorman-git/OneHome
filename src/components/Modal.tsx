import type { ReactNode } from 'react';
import { Dialog } from './ui/Dialog';

interface ModalProps {
  label: string;
  className?: string;
  onClose?: () => void;
  disableEscape?: boolean;
  children: ReactNode;
}

/**
 * Compact dialog wrapper built on the shared portal Dialog primitive.
 * Renders above the app and below confetti (z-[60]); never closes on backdrop click.
 */
export function Modal({
  label,
  className = 'border-slate-700',
  onClose,
  disableEscape,
  children,
}: ModalProps) {
  return (
    <Dialog
      open={true}
      onClose={onClose}
      ariaLabel={label}
      disableEscape={disableEscape ?? !onClose}
      backdropClassName="fixed inset-0 z-[60] flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
      panelClassName={`flex max-h-[calc(100dvh-2rem)] w-full max-w-sm flex-col overflow-hidden rounded-2xl border bg-slate-900 shadow-2xl ${className}`}
    >
      {children}
    </Dialog>
  );
}
