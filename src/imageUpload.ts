import { classifyKioskUploadFile, type KioskUploadKind } from '@shared/kioskMedia';

/**
 * Gemeinsame Aufbereitung für alle Bild-Uploads (Profilfoto, Profil-Banner, Kiosk-Bilder).
 *
 * iOS/Safari-Besonderheiten, die hier abgefangen werden:
 * - iPhone-Fotos kommen als HEIC/HEIF oder mit leerem `File.type` (Dateien/iCloud): Safari kann sie
 *   dekodieren, der Server nimmt nur JPG/PNG/WebP. Sie werden im Browser in JPEG umgewandelt.
 * - Fotos sind oft 5 bis 12 MB groß: sie werden auf die Längsseite `maxDimension` verkleinert und
 *   so komprimiert, dass sie unter `maxBytes` bleiben (der Server lehnt sonst ab).
 * - EXIF-Ausrichtung: Beim Neuzeichnen über Canvas wird die Drehung fest eingerechnet.
 *   Unveränderte JPEGs behalten ihre EXIF-Angabe; Browser zeigen sie richtig gedreht an.
 */

/** `image/*` lässt iOS die Fotomediathek und Dateien anbieten; HEIC/HEIF stehen zur Sicherheit dabei. */
export const IMAGE_INPUT_ACCEPT = 'image/*,image/heic,image/heif';

/** Größere Originale werden gar nicht erst in den Speicher geladen. */
export const MAX_IMAGE_INPUT_BYTES = 40 * 1024 * 1024;

export type ImagePrepareCode =
  | 'empty'
  | 'unsupported'
  | 'input_too_large'
  | 'decode_failed'
  | 'too_large_after_compress'
  | 'read_failed';

export class ImagePrepareError extends Error {
  readonly code: ImagePrepareCode;
  readonly kind: KioskUploadKind;
  constructor(code: ImagePrepareCode, kind: KioskUploadKind) {
    super(code);
    this.code = code;
    this.kind = kind;
  }
}

export interface PrepareImageOptions {
  /** Höchstgröße des fertigen Bildes in Bytes (Serverlimit). */
  maxBytes: number;
  /** Längste Seite nach dem Verkleinern in Pixeln. */
  maxDimension: number;
}

const DIRECT_DATA_URL_RE = /^data:image\/(?:jpeg|jpg|png|webp);base64,/i;
const QUALITIES = [0.9, 0.82, 0.72, 0.6];
const SCALES = [1, 0.75, 0.5];

function readAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => reject(new ImagePrepareError('read_failed', 'supported'));
    reader.readAsDataURL(file);
  });
}

export function estimateBase64Bytes(dataUrl: string): number {
  const comma = dataUrl.indexOf(',');
  if (comma < 0) return 0;
  return Math.floor(((dataUrl.length - comma - 1) * 3) / 4);
}

/** Dekodiert im Browser (Safari liest auch HEIC) und kodiert als JPEG unter `maxBytes` neu. */
async function convertToJpegDataUrl(file: File, kind: KioskUploadKind, opts: PrepareImageOptions): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new ImagePrepareError('decode_failed', kind));
      el.src = url;
    });
    const srcW = img.naturalWidth || img.width;
    const srcH = img.naturalHeight || img.height;
    if (!srcW || !srcH) throw new ImagePrepareError('decode_failed', kind);

    const fit = Math.min(1, opts.maxDimension / Math.max(srcW, srcH));
    for (const extra of SCALES) {
      const w = Math.max(1, Math.round(srcW * fit * extra));
      const h = Math.max(1, Math.round(srcH * fit * extra));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new ImagePrepareError('decode_failed', kind);
      // JPEG kennt keine Transparenz: sonst würden PNG-Ränder schwarz
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
      for (const quality of QUALITIES) {
        const candidate = canvas.toDataURL('image/jpeg', quality);
        if (candidate.startsWith('data:image/jpeg;base64,') && estimateBase64Bytes(candidate) <= opts.maxBytes) {
          return candidate;
        }
      }
    }
    throw new ImagePrepareError('too_large_after_compress', kind);
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Macht aus der gewählten Datei einen Data-URL, den der Server annimmt (JPG/PNG/WebP, höchstens
 * `maxBytes`). Passende Dateien gehen unverändert durch (PNG behält Transparenz), alles andere
 * wird umgewandelt. Wirft `ImagePrepareError`.
 */
export async function prepareImageDataUrl(file: File, opts: PrepareImageOptions): Promise<string> {
  if (!file || file.size === 0) throw new ImagePrepareError('empty', 'unsupported');
  const { kind, mime } = classifyKioskUploadFile(file);
  if (kind === 'unsupported') throw new ImagePrepareError('unsupported', kind);
  if (file.size > MAX_IMAGE_INPUT_BYTES) throw new ImagePrepareError('input_too_large', kind);

  if (kind === 'supported' && file.size <= opts.maxBytes) {
    const raw = await readAsDataUrl(file);
    if (!raw) throw new ImagePrepareError('read_failed', kind);
    if (DIRECT_DATA_URL_RE.test(raw)) return raw;
    // iOS Dateien/iCloud: leerer Typ ergibt data:application/octet-stream
    const comma = raw.indexOf(',');
    if (comma > 0 && mime) return `data:${mime};base64,${raw.slice(comma + 1)}`;
    return raw;
  }
  return convertToJpegDataUrl(file, kind, opts);
}

/** Verständliche Fehlermeldung für die Oberfläche. */
export function describeImageError(
  err: unknown,
  opts: { maxBytes: number; lang: 'de' | 'en' }
): string {
  const de = opts.lang === 'de';
  const mb = Math.round(opts.maxBytes / (1024 * 1024));
  const code = err instanceof ImagePrepareError ? err.code : 'read_failed';
  const kind = err instanceof ImagePrepareError ? err.kind : 'supported';
  switch (code) {
    case 'empty':
      return de ? 'Die Datei ist leer.' : 'The file is empty.';
    case 'unsupported':
      return de
        ? 'Dieses Format wird nicht unterstützt (erlaubt: JPG, PNG, WebP, iPhone-Fotos).'
        : 'This format is not supported (allowed: JPG, PNG, WebP, iPhone photos).';
    case 'input_too_large':
      return de
        ? `Das Bild ist zu groß (über ${Math.round(MAX_IMAGE_INPUT_BYTES / (1024 * 1024))} MB).`
        : `The image is too large (over ${Math.round(MAX_IMAGE_INPUT_BYTES / (1024 * 1024))} MB).`;
    case 'too_large_after_compress':
      return de
        ? `Das Bild ist auch nach dem Verkleinern größer als ${mb} MB.`
        : `The image is still larger than ${mb} MB after resizing.`;
    case 'decode_failed':
      return kind === 'heic'
        ? de
          ? 'HEIC/HEIF konnte in diesem Browser nicht umgewandelt werden. Bitte ein JPG/PNG/WebP wählen oder das Foto über die iPhone-Fotomediathek auswählen.'
          : 'HEIC/HEIF could not be converted in this browser. Please pick a JPG/PNG/WebP or choose the photo from the iPhone Photo Library.'
        : de
          ? 'Das Bild konnte nicht gelesen werden.'
          : 'The image could not be read.';
    default:
      return de ? 'Das Bild konnte nicht gelesen werden.' : 'The image could not be read.';
  }
}
