import { useState } from 'react';
import { UtensilsCrossed } from 'lucide-react';

export interface MealThumbnailProps {
  src?: string | null;
  alt: string;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  accentClass?: string;
  className?: string;
}

const SIZE_CLASSES: Record<NonNullable<MealThumbnailProps['size']>, string> = {
  xs: 'h-6 w-6 rounded-md',
  sm: 'h-9 w-9 rounded-lg',
  md: 'h-10 w-10 rounded-lg',
  lg: 'h-12 w-12 rounded-xl',
};

const ICON_SIZES: Record<NonNullable<MealThumbnailProps['size']>, string> = {
  xs: 'h-3 w-3',
  sm: 'h-4 w-4',
  md: 'h-4 w-4',
  lg: 'h-5 w-5',
};

/**
 * Einheitliche Vorschaubild-Komponente für geplante Mahlzeiten und Rezepte.
 * Nutzt Lazy Loading, festes 1:1-Seitenverhältnis und fängt fehlende oder
 * fehlerhafte Bild-URLs sauber über einen themenkonsistenten Platzhalter ab.
 */
export function MealThumbnail({
  src,
  alt,
  size = 'md',
  accentClass = 'text-slate-400',
  className = '',
}: MealThumbnailProps) {
  const cleanSrc = typeof src === 'string' ? src.trim() : '';
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const showImage = Boolean(cleanSrc) && failedSrc !== cleanSrc;

  return (
    <span
      className={`relative inline-flex aspect-square shrink-0 items-center justify-center overflow-hidden border border-slate-800/70 bg-slate-900/75 ${SIZE_CLASSES[size]} ${className}`}
    >
      {showImage ? (
        <img
          src={cleanSrc}
          alt={alt}
          loading="lazy"
          decoding="async"
          data-testid="meal-thumbnail-img"
          onError={() => setFailedSrc(cleanSrc)}
          className="h-full w-full object-cover"
        />
      ) : (
        <UtensilsCrossed
          className={`${ICON_SIZES[size]} ${accentClass}`}
          aria-hidden="true"
          data-testid="meal-thumbnail-fallback"
        />
      )}
    </span>
  );
}
