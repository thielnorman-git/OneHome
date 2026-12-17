import type { KioskMediaDisplayMode, KioskMediaItem } from './types.js';

export interface KioskDefaultMotif {
  id: string;
  nameDe: string;
  nameEn: string;
  backgroundCss: string;
}

export interface KioskRotationSlide {
  id: string;
  kind: 'image' | 'motif';
  label: string;
  url?: string;
  backgroundCss?: string;
}

/** Curated offline-safe ambient motifs for the screensaver kiosk when using "default" or "mixed" mode. */
export const DEFAULT_KIOSK_MOTIFS: KioskDefaultMotif[] = [
  {
    id: 'motif-amber-dusk',
    nameDe: 'Abendlicht',
    nameEn: 'Amber Dusk',
    backgroundCss:
      'radial-gradient(ellipse 75% 55% at 62% 38%, rgba(217, 119, 6, 0.36), transparent 62%), radial-gradient(ellipse 65% 50% at 24% 72%, rgba(30, 58, 138, 0.44), transparent 65%), linear-gradient(155deg, #0d1322 0%, #1c1b29 48%, #0c1220 100%)',
  },
  {
    id: 'motif-nordic-fjord',
    nameDe: 'Nordischer Fjord',
    nameEn: 'Nordic Fjord',
    backgroundCss:
      'radial-gradient(ellipse 70% 55% at 32% 30%, rgba(14, 165, 233, 0.28), transparent 60%), radial-gradient(ellipse 65% 50% at 75% 68%, rgba(16, 185, 129, 0.22), transparent 64%), linear-gradient(160deg, #07111e 0%, #0f1f30 52%, #08121d 100%)',
  },
  {
    id: 'motif-alpine-slate',
    nameDe: 'Alpen-Schiefer',
    nameEn: 'Alpine Slate',
    backgroundCss:
      'radial-gradient(ellipse 80% 50% at 50% 24%, rgba(148, 163, 184, 0.24), transparent 58%), radial-gradient(ellipse 60% 50% at 20% 78%, rgba(56, 189, 248, 0.18), transparent 62%), linear-gradient(165deg, #0b1120 0%, #1e293b 54%, #090e1a 100%)',
  },
  {
    id: 'motif-aurora-calm',
    nameDe: 'Polarlicht',
    nameEn: 'Calm Aurora',
    backgroundCss:
      'radial-gradient(ellipse 72% 48% at 68% 26%, rgba(45, 212, 191, 0.26), transparent 60%), radial-gradient(ellipse 64% 52% at 26% 64%, rgba(99, 102, 241, 0.28), transparent 64%), linear-gradient(150deg, #060b17 0%, #111c33 50%, #08101e 100%)',
  },
];

export const DEFAULT_KIOSK_ROTATION_SEC = 30;
export const MIN_KIOSK_ROTATION_SEC = 5;
export const MAX_KIOSK_ROTATION_SEC = 3600;
export const MAX_KIOSK_IMAGE_BYTES = 10 * 1024 * 1024; // 10 MB

export type KioskUploadKind = 'supported' | 'heic' | 'convertible' | 'unsupported';

const DIRECT_MIME = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp']);
const HEIC_MIME = new Set(['image/heic', 'image/heif', 'image/heic-sequence', 'image/heif-sequence']);
const CONVERTIBLE_MIME = new Set(['image/gif', 'image/bmp', 'image/avif', 'image/tiff', 'image/x-ms-bmp']);

/** Infers an image MIME type from the filename extension when the browser omits `File.type` (common on iOS). */
export function inferKioskMimeFromFilename(name?: string): string {
  const lower = String(name ?? '').trim().toLowerCase();
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.heic')) return 'image/heic';
  if (lower.endsWith('.heif')) return 'image/heif';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.bmp')) return 'image/bmp';
  if (lower.endsWith('.avif')) return 'image/avif';
  if (lower.endsWith('.tif') || lower.endsWith('.tiff')) return 'image/tiff';
  if (lower.endsWith('.svg')) return 'image/svg+xml';
  return '';
}

/**
 * Classifies a selected file for kiosk wallpaper upload.
 * Handles missing `File.type` and `application/octet-stream` from iOS Files/iCloud, as well as HEIC/HEIF.
 */
export function classifyKioskUploadFile(file: { name?: string; type?: string }): {
  kind: KioskUploadKind;
  mime: string;
} {
  const rawType = String(file.type ?? '').trim().toLowerCase().split(';')[0].trim();
  const inferred = inferKioskMimeFromFilename(file.name);
  const mime = !rawType || rawType === 'application/octet-stream' ? inferred : rawType;

  if (!mime || mime === 'image/svg+xml') {
    return { kind: 'unsupported', mime };
  }
  if (DIRECT_MIME.has(mime)) {
    return { kind: 'supported', mime: mime === 'image/jpg' ? 'image/jpeg' : mime };
  }
  if (HEIC_MIME.has(mime)) {
    return { kind: 'heic', mime };
  }
  if (CONVERTIBLE_MIME.has(mime)) {
    return { kind: 'convertible', mime };
  }
  return { kind: 'unsupported', mime };
}

export function normalizeKioskRotationInterval(raw?: number): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return DEFAULT_KIOSK_ROTATION_SEC;
  return Math.max(MIN_KIOSK_ROTATION_SEC, Math.min(MAX_KIOSK_ROTATION_SEC, Math.round(raw)));
}

export function normalizeKioskDisplayMode(raw?: string): KioskMediaDisplayMode {
  if (raw === 'custom' || raw === 'default' || raw === 'mixed') return raw;
  return 'mixed';
}

/**
 * Returns the ordered list of slides for the screensaver kiosk.
 * Only uploaded images with `frameEnabled === true` ("Rahmen an") enter the active pool.
 */
export function buildKioskRotationPool(
  items: KioskMediaItem[],
  mode: KioskMediaDisplayMode,
  fallbackUrl?: string,
  lang: 'de' | 'en' = 'de'
): KioskRotationSlide[] {
  const activeCustom: KioskRotationSlide[] = [...items]
    .filter((item) => item.frameEnabled === true && Boolean(item.url?.trim()))
    .sort((a, b) => a.order - b.order || a.uploadedAt.localeCompare(b.uploadedAt))
    .map((item) => ({
      id: `img:${item.id}`,
      kind: 'image',
      label: item.name,
      url: item.url,
    }));

  const trimmedFallback = fallbackUrl?.trim() ?? '';
  const fallbackSlide: KioskRotationSlide | null = trimmedFallback
    ? {
        id: `fallback:${trimmedFallback}`,
        kind: 'image',
        label: lang === 'de' ? 'Hintergrundbild' : 'Wallpaper',
        url: trimmedFallback,
      }
    : null;

  const motifSlides: KioskRotationSlide[] = DEFAULT_KIOSK_MOTIFS.map((m) => ({
    id: `motif:${m.id}`,
    kind: 'motif',
    label: lang === 'de' ? m.nameDe : m.nameEn,
    backgroundCss: m.backgroundCss,
  }));

  if (mode === 'default') {
    return motifSlides;
  }

  if (mode === 'custom') {
    if (activeCustom.length > 0) return activeCustom;
    return fallbackSlide ? [fallbackSlide] : [];
  }

  // 'mixed': interleave custom images (or fallback URL if no custom images) with default motifs
  const customPool = activeCustom.length > 0 ? activeCustom : fallbackSlide ? [fallbackSlide] : [];
  if (customPool.length === 0) return motifSlides;

  const result: KioskRotationSlide[] = [];
  const maxLen = Math.max(customPool.length, motifSlides.length);
  for (let i = 0; i < maxLen; i++) {
    if (i < customPool.length) result.push(customPool[i]);
    if (i < motifSlides.length) result.push(motifSlides[i]);
  }
  return result;
}
