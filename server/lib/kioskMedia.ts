/** Persistent storage and validation of uploaded kiosk screensaver background images. */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { KioskMediaItem } from '../../shared/types.js';
import { getDataDir } from '../dataDir.js';
import { openDatabase } from '../db/connection.js';
import { getValue, setValue } from '../db/repo.js';
import { detectImageExtension } from './profileMedia.js';

export const KIOSK_MEDIA_KV_KEY = 'kiosk.mediaItems';
export const MAX_KIOSK_IMAGE_BYTES = 10 * 1024 * 1024; // 10 MB
export const MAX_KIOSK_IMAGES = 100;

const SAFE_FILENAME_RE = /^kiosk-[a-zA-Z0-9_-]+\.(jpg|png|webp)$/;
const DATA_URL_RE = /^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=\s]+)$/;

export function getKioskMediaDir(): string {
  return path.resolve(getDataDir(), 'kiosk-media');
}

/** Strips path separators, extensions and control chars; always returns a safe display label. */
export function sanitizeKioskMediaName(raw: unknown, fallback = 'Bild'): string {
  if (typeof raw !== 'string') return fallback;
  const base = raw.replace(/[\\/]/g, ' ').replace(/[\u0000-\u001f\u007f]/g, '').trim();
  const withoutExt = base.replace(/\.(jpe?g|png|webp|heic|heif)$/i, '').trim();
  const collapsed = withoutExt.replace(/\s+/g, ' ').slice(0, 80).trim();
  if (!collapsed || collapsed === '.' || collapsed === '..') return fallback;
  return collapsed;
}

/** Resolves a kiosk media filename strictly inside the kiosk-media directory, or returns null on traversal/invalid name. */
export function resolveSafeKioskMediaPath(filename: string, baseDir = getKioskMediaDir()): string | null {
  if (typeof filename !== 'string' || !SAFE_FILENAME_RE.test(filename)) return null;
  const resolvedBase = path.resolve(baseDir);
  const fullPath = path.resolve(resolvedBase, filename);
  if (!fullPath.startsWith(resolvedBase + path.sep)) return null;
  return fullPath;
}

export function buildKioskMediaUrl(filename: string): string {
  return `/api/kiosk/media/files/${encodeURIComponent(filename)}`;
}

function normalizeStoredItem(raw: unknown, index: number): KioskMediaItem | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const id = typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim() : '';
  const filename = typeof obj.filename === 'string' && SAFE_FILENAME_RE.test(obj.filename) ? obj.filename : '';
  if (!id || !filename) return null;
  return {
    id,
    filename,
    name: sanitizeKioskMediaName(obj.name, `Bild ${index + 1}`),
    frameEnabled: obj.frameEnabled !== false,
    order: typeof obj.order === 'number' && Number.isFinite(obj.order) ? obj.order : index,
    mimeType: typeof obj.mimeType === 'string' && obj.mimeType ? obj.mimeType : 'image/jpeg',
    sizeBytes: typeof obj.sizeBytes === 'number' && Number.isFinite(obj.sizeBytes) ? obj.sizeBytes : 0,
    uploadedAt: typeof obj.uploadedAt === 'string' && obj.uploadedAt ? obj.uploadedAt : new Date(0).toISOString(),
    url: buildKioskMediaUrl(filename),
  };
}

export function listKioskMedia(options?: { activeOnly?: boolean }): KioskMediaItem[] {
  const db = openDatabase();
  const raw = getValue<unknown[]>(db, KIOSK_MEDIA_KV_KEY);
  const list = Array.isArray(raw)
    ? raw
        .map((item, idx) => normalizeStoredItem(item, idx))
        .filter((item): item is KioskMediaItem => item !== null)
        .sort((a, b) => a.order - b.order || a.uploadedAt.localeCompare(b.uploadedAt))
    : [];
  if (options?.activeOnly) {
    return list.filter((item) => item.frameEnabled === true);
  }
  return list;
}

function persistKioskMediaList(items: KioskMediaItem[]): KioskMediaItem[] {
  const indexed = items.map((item, order) => ({
    ...item,
    order,
    url: buildKioskMediaUrl(item.filename),
  }));
  const db = openDatabase();
  setValue(db, KIOSK_MEDIA_KV_KEY, indexed);
  return indexed;
}

export type ParseImageResult =
  | { ok: true; ext: 'jpg' | 'png' | 'webp'; contentType: string; buffer: Buffer }
  | { ok: false; status: number; error: string };

export function parseAndValidateKioskImage(rawDataUrl: unknown): ParseImageResult {
  if (typeof rawDataUrl !== 'string' || !rawDataUrl.trim()) {
    return { ok: false, status: 400, error: 'Bilddaten fehlen.' };
  }
  const match = DATA_URL_RE.exec(rawDataUrl.trim());
  if (!match) {
    return {
      ok: false,
      status: 400,
      error: 'Ungültiges Bildformat. Erlaubt sind nur JPG, JPEG, PNG oder WebP.',
    };
  }
  const mime = match[1].toLowerCase();
  const base64 = match[2].replace(/\s+/g, '');
  const buffer = Buffer.from(base64, 'base64');
  if (!buffer.length) {
    return { ok: false, status: 400, error: 'Die Bilddatei ist leer.' };
  }
  if (buffer.length > MAX_KIOSK_IMAGE_BYTES) {
    return {
      ok: false,
      status: 400,
      error: `Bild ist zu groß (maximal ${Math.round(MAX_KIOSK_IMAGE_BYTES / (1024 * 1024))} MB).`,
    };
  }
  const verified = detectImageExtension(mime, buffer);
  if (!verified) {
    return {
      ok: false,
      status: 400,
      error: 'Bilddatei ist beschädigt oder entspricht nicht dem angegebenen JPG/PNG/WebP-Format.',
    };
  }
  return { ok: true, ext: verified.ext, contentType: verified.contentType, buffer };
}

export async function createKioskMediaItem(input: {
  dataUrl: unknown;
  name?: unknown;
  frameEnabled?: boolean;
}): Promise<{ ok: true; item: KioskMediaItem; items: KioskMediaItem[] } | { ok: false; status: number; error: string }> {
  const existing = listKioskMedia();
  if (existing.length >= MAX_KIOSK_IMAGES) {
    return {
      ok: false,
      status: 400,
      error: `Maximal ${MAX_KIOSK_IMAGES} Kiosk-Bilder erlaubt. Bitte lösche zuerst ein bestehendes Bild.`,
    };
  }

  const parsed = parseAndValidateKioskImage(input.dataUrl);
  if (!parsed.ok) return parsed;

  const id = `km-${Date.now()}-${crypto.randomUUID().slice(0, 8)}`;
  const filename = `kiosk-${Date.now()}-${crypto.randomUUID().slice(0, 12)}.${parsed.ext}`;
  const dir = getKioskMediaDir();
  const fullPath = resolveSafeKioskMediaPath(filename, dir);
  if (!fullPath) {
    return { ok: false, status: 500, error: 'Sicherer Dateiname konnte nicht erzeugt werden.' };
  }

  await fs.promises.mkdir(dir, { recursive: true });
  await fs.promises.writeFile(fullPath, parsed.buffer);

  const item: KioskMediaItem = {
    id,
    filename,
    name: sanitizeKioskMediaName(input.name, `Bild ${existing.length + 1}`),
    frameEnabled: input.frameEnabled !== false,
    order: existing.length,
    mimeType: parsed.contentType,
    sizeBytes: parsed.buffer.length,
    uploadedAt: new Date().toISOString(),
    url: buildKioskMediaUrl(filename),
  };

  const items = persistKioskMediaList([...existing, item]);
  const saved = items.find((entry) => entry.id === id) ?? item;
  return { ok: true, item: saved, items };
}

export function updateKioskMediaItem(
  id: string,
  patch: { name?: unknown; frameEnabled?: unknown }
): { ok: true; item: KioskMediaItem; items: KioskMediaItem[] } | { ok: false; status: number; error: string } {
  const existing = listKioskMedia();
  const target = existing.find((item) => item.id === id);
  if (!target) {
    return { ok: false, status: 404, error: 'Kiosk-Bild nicht gefunden.' };
  }
  if (patch.name === undefined && patch.frameEnabled === undefined) {
    return { ok: false, status: 400, error: 'Keine Änderungen angegeben.' };
  }
  if (patch.frameEnabled !== undefined && typeof patch.frameEnabled !== 'boolean') {
    return { ok: false, status: 400, error: 'frameEnabled muss ein Boolean sein.' };
  }
  const nextName =
    patch.name !== undefined ? sanitizeKioskMediaName(patch.name, target.name) : target.name;
  const nextFrameEnabled =
    patch.frameEnabled !== undefined ? patch.frameEnabled : target.frameEnabled;

  const updated: KioskMediaItem = {
    ...target,
    name: nextName,
    frameEnabled: nextFrameEnabled,
  };
  const items = persistKioskMediaList(existing.map((item) => (item.id === id ? updated : item)));
  const saved = items.find((entry) => entry.id === id) ?? updated;
  return { ok: true, item: saved, items };
}

export function reorderKioskMedia(
  orderedIds: unknown
): { ok: true; items: KioskMediaItem[] } | { ok: false; status: number; error: string } {
  if (!Array.isArray(orderedIds)) {
    return { ok: false, status: 400, error: 'orderedIds array is required.' };
  }
  const existing = listKioskMedia();
  const byId = new Map(existing.map((item) => [item.id, item]));
  const seen = new Set<string>();
  const reordered: KioskMediaItem[] = [];
  for (const rawId of orderedIds) {
    if (typeof rawId !== 'string') continue;
    const item = byId.get(rawId);
    if (item && !seen.has(rawId)) {
      reordered.push(item);
      seen.add(rawId);
    }
  }
  for (const item of existing) {
    if (!seen.has(item.id)) {
      reordered.push(item);
      seen.add(item.id);
    }
  }
  return { ok: true, items: persistKioskMediaList(reordered) };
}

export async function deleteKioskMediaItem(
  id: string
): Promise<{ ok: true; items: KioskMediaItem[] } | { ok: false; status: number; error: string }> {
  const existing = listKioskMedia();
  const target = existing.find((item) => item.id === id);
  if (!target) {
    return { ok: false, status: 404, error: 'Kiosk-Bild nicht gefunden.' };
  }
  const fullPath = resolveSafeKioskMediaPath(target.filename);
  if (fullPath) {
    try {
      await fs.promises.unlink(fullPath);
    } catch {
      // Ignore already-missing file on disk
    }
  }
  const items = persistKioskMediaList(existing.filter((item) => item.id !== id));
  return { ok: true, items };
}
