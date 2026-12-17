import type { SVGProps } from 'react';

interface OneHomeMarkProps extends SVGProps<SVGSVGElement> {
  /**
   * Farbmodus der "1" im Markenzeichen:
   * - `auto` (Standard): folgt `--oh-logo-primary` (im Darkmode hell `#f1f5f9`, im Lightmode Marineblau `#142646`)
   * - `default`: festes Marineblau `#142646` (für helle Flächen)
   * - `dark-surface`: festes Hellgrau `#f1f5f9` (für dunkle Flächen)
   */
  variant?: 'auto' | 'default' | 'dark-surface';
}

/**
 * Offizielles OneHome-Markenzeichen (Haus aus "1" + warmem orangenem Dach-/Hausrahmen).
 */
export function OneHomeMark({ variant = 'auto', className = 'h-7 w-7', ...props }: OneHomeMarkProps) {
  const primary =
    variant === 'default'
      ? '#142646'
      : variant === 'dark-surface'
        ? '#f1f5f9'
        : 'var(--oh-logo-primary, #f1f5f9)';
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
      <path d="M8 29.5L23.5 17.5V56H14.5V34.2L8 39.2V29.5Z" fill={primary} />
      {/* Oberer First-Abschnitt links */}
      <path d="M27.5 14.4L34.5 9L40.6 13.8L27.5 23.9V14.4Z" fill={primary} />
      {/* Rechter Dachschenkel + rechte Hauswand + Bodenlinie in OneHome-Orange */}
      <path
        d="M43.6 16.1L56 25.8V35.5L49.5 30.5V56H27.5V47.5H40.5V24.9L36.8 22L43.6 16.1Z"
        fill={orange}
      />
    </svg>
  );
}

/**
 * Zweifarbiger OneHome-Schriftzug ("One" in Theme-Primärfarbe, "Home" in Orange).
 */
export function OneHomeWordmark({ className = 'text-base font-bold tracking-tight' }: { className?: string }) {
  return (
    <span className={className}>
      <span style={{ color: 'var(--oh-logo-primary, #f1f5f9)' }}>One</span>
      <span style={{ color: '#ff6b35' }}>Home</span>
    </span>
  );
}
