import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { KioskMediaItem } from '../../shared/types.js';
import {
  DEFAULT_KIOSK_MOTIFS,
  buildKioskRotationPool,
  classifyKioskUploadFile,
  inferKioskMimeFromFilename,
  normalizeKioskDisplayMode,
  normalizeKioskRotationInterval,
} from '../../shared/kioskMedia.js';
import { resolveSafeKioskMediaPath, sanitizeKioskMediaName } from '../../server/lib/kioskMedia.js';

function makeItem(overrides: Partial<KioskMediaItem> & { id: string }): KioskMediaItem {
  return {
    filename: `kiosk-${overrides.id}.jpg`,
    name: `Foto ${overrides.id}`,
    frameEnabled: true,
    order: 0,
    mimeType: 'image/jpeg',
    sizeBytes: 1024,
    uploadedAt: '2026-01-01T00:00:00.000Z',
    url: `/api/kiosk/media/files/kiosk-${overrides.id}.jpg`,
    ...overrides,
  };
}

describe('kioskMedia shared helpers', () => {
  it('filters strictly to frameEnabled === true ("Rahmen an") and sorts by order', () => {
    const items = [
      makeItem({ id: 'b', order: 2, frameEnabled: true }),
      makeItem({ id: 'hidden', order: 1, frameEnabled: false }),
      makeItem({ id: 'a', order: 0, frameEnabled: true }),
    ];
    const pool = buildKioskRotationPool(items, 'custom');
    expect(pool.map((s) => s.id)).toEqual(['img:a', 'img:b']);
  });

  it('uses fallbackUrl in custom mode only when no active custom images exist', () => {
    const hiddenOnly = [makeItem({ id: 'h', frameEnabled: false })];
    expect(buildKioskRotationPool(hiddenOnly, 'custom', '/api/bg.jpg').map((s) => s.url)).toEqual(['/api/bg.jpg']);

    const withActive = [makeItem({ id: 'a', frameEnabled: true })];
    expect(buildKioskRotationPool(withActive, 'custom', '/api/bg.jpg').map((s) => s.id)).toEqual(['img:a']);
  });

  it('returns only default motifs in default mode', () => {
    const items = [makeItem({ id: 'a', frameEnabled: true })];
    const pool = buildKioskRotationPool(items, 'default', '/api/bg.jpg');
    expect(pool).toHaveLength(DEFAULT_KIOSK_MOTIFS.length);
    expect(pool.every((s) => s.kind === 'motif')).toBe(true);
  });

  it('interleaves active custom images and default motifs in mixed mode', () => {
    const items = [
      makeItem({ id: 'a', order: 0, frameEnabled: true }),
      makeItem({ id: 'off', order: 1, frameEnabled: false }),
      makeItem({ id: 'b', order: 2, frameEnabled: true }),
    ];
    const pool = buildKioskRotationPool(items, 'mixed');
    expect(pool[0].id).toBe('img:a');
    expect(pool[1].kind).toBe('motif');
    expect(pool[2].id).toBe('img:b');
    expect(pool[3].kind).toBe('motif');
    expect(pool.some((s) => s.id === 'img:off')).toBe(false);
  });

  it('clamps rotation interval and normalizes display mode', () => {
    expect(normalizeKioskRotationInterval(undefined)).toBe(30);
    expect(normalizeKioskRotationInterval(1)).toBe(5);
    expect(normalizeKioskRotationInterval(9999)).toBe(3600);
    expect(normalizeKioskDisplayMode('custom')).toBe('custom');
    expect(normalizeKioskDisplayMode('invalid')).toBe('mixed');
  });
});

describe('kioskMedia server path & name sanitization', () => {
  const baseDir = path.resolve('/tmp/onehome-kiosk-test');

  it('allows only strictly generated kiosk filenames inside baseDir', () => {
    const ok = resolveSafeKioskMediaPath('kiosk-1700000000-abc123.webp', baseDir);
    expect(ok).toBe(path.join(baseDir, 'kiosk-1700000000-abc123.webp'));
  });

  it('rejects path traversal and unexpected filenames', () => {
    const bad = [
      '../onehome.db',
      '..\\onehome.db',
      'kiosk-1/../../etc/passwd',
      'kiosk-1.svg',
      'kiosk-1.jpg.exe',
      'kiosk-1.jpg\0.png',
      'other.jpg',
      '.env',
      '',
    ];
    for (const name of bad) {
      expect(resolveSafeKioskMediaPath(name, baseDir)).toBeNull();
    }
  });

  it('sanitizes display names safely', () => {
    expect(sanitizeKioskMediaName('Urlaub_2026.JPG')).toBe('Urlaub_2026');
    expect(sanitizeKioskMediaName('IMG_1234.HEIC')).toBe('IMG_1234');
    expect(sanitizeKioskMediaName('photo.heif')).toBe('photo');
    expect(sanitizeKioskMediaName('../../secret.png')).toBe('.. .. secret');
    expect(sanitizeKioskMediaName('   ', 'Fallback')).toBe('Fallback');
    expect(sanitizeKioskMediaName('..', 'Fallback')).toBe('Fallback');
    expect(sanitizeKioskMediaName('a'.repeat(120)).length).toBe(80);
  });

  it('classifies upload files across desktop and iOS Safari edge cases', () => {
    expect(classifyKioskUploadFile({ name: 'a.jpg', type: 'image/jpeg' })).toEqual({
      kind: 'supported',
      mime: 'image/jpeg',
    });
    expect(classifyKioskUploadFile({ name: 'a.jpg', type: 'image/jpg' })).toEqual({
      kind: 'supported',
      mime: 'image/jpeg',
    });
    expect(classifyKioskUploadFile({ name: 'a.png', type: 'image/png' })).toEqual({
      kind: 'supported',
      mime: 'image/png',
    });
    expect(classifyKioskUploadFile({ name: 'a.webp', type: 'image/webp' })).toEqual({
      kind: 'supported',
      mime: 'image/webp',
    });
    // iOS Files/iCloud often omits File.type or uses application/octet-stream
    expect(classifyKioskUploadFile({ name: 'IMG_0001.JPG', type: '' })).toEqual({
      kind: 'supported',
      mime: 'image/jpeg',
    });
    expect(classifyKioskUploadFile({ name: 'scan.png', type: 'application/octet-stream' })).toEqual({
      kind: 'supported',
      mime: 'image/png',
    });
    // HEIC / HEIF from iPhone camera
    expect(classifyKioskUploadFile({ name: 'IMG_0002.HEIC', type: 'image/heic' })).toEqual({
      kind: 'heic',
      mime: 'image/heic',
    });
    expect(classifyKioskUploadFile({ name: 'IMG_0003.HEIF', type: '' })).toEqual({
      kind: 'heic',
      mime: 'image/heif',
    });
    // Convertible raster
    expect(classifyKioskUploadFile({ name: 'anim.gif', type: 'image/gif' })).toEqual({
      kind: 'convertible',
      mime: 'image/gif',
    });
    // Rejected formats
    expect(classifyKioskUploadFile({ name: 'vector.svg', type: 'image/svg+xml' }).kind).toBe('unsupported');
    expect(classifyKioskUploadFile({ name: 'vector.svg', type: '' }).kind).toBe('unsupported');
    expect(classifyKioskUploadFile({ name: 'notes.txt', type: 'text/plain' }).kind).toBe('unsupported');
    expect(classifyKioskUploadFile({ name: 'unknown', type: '' }).kind).toBe('unsupported');
    expect(inferKioskMimeFromFilename('PHOTO.JPEG')).toBe('image/jpeg');
  });
});
