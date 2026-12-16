import type { SVGProps } from 'react';

interface OneHomeMarkProps extends SVGProps<SVGSVGElement> {
  /** Heller Modus auf weißer/heller Markenfläche (Standard) oder inverted für dunkle Flächen ohne Kachel. */
  variant?: 'default' | 'dark-surface';
}

/**
 * Offizielles OneHome-Markenzeichen (Haus aus marineblauer "1" + warmem orangenem Dach-/Hausrahmen).
 */
export function OneHomeMark({ variant = 'default', className = 'h-7 w-7', ...props }: OneHomeMarkProps) {
  const navy = variant === 'dark-surface' ? '#e2e8f0' : '#142646';
  const orange = '#ff6b35';

  return (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className={className}
      {...props}
    >
      {/* Linker "1"-Stamm + linker Dachschenkel */}
      <path d="M8 29.5L23.5 17.5V56H14.5V34.2L8 39.2V29.5Z" fill={navy} />
      {/* Oberer First-Abschnitt links */}
      <path d="M27.5 14.4L34.5 9L40.6 13.8L27.5 23.9V14.4Z" fill={navy} />
      {/* Rechter Dachschenkel + rechte Hauswand + Bodenlinie in OneHome-Orange */}
      <path
        d="M43.6 16.1L56 25.8V35.5L49.5 30.5V56H27.5V47.5H40.5V24.9L36.8 22L43.6 16.1Z"
        fill={orange}
      />
    </svg>
  );
}

/**
 * Zweifarbiger OneHome-Schriftzug ("One" in Navy/Slate, "Home" in Orange).
 */
export function OneHomeWordmark({ className = 'text-base font-bold tracking-tight' }: { className?: string }) {
  return (
    <span className={className}>
      <span className="text-slate-100">One</span>
      <span style={{ color: '#ff6b35' }}>Home</span>
    </span>
  );
}
