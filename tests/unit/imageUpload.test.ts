import { describe, expect, it } from 'vitest';
import {
  IMAGE_INPUT_ACCEPT,
  ImagePrepareError,
  MAX_IMAGE_INPUT_BYTES,
  describeImageError,
  prepareImageDataUrl,
} from '../../src/imageUpload';

const opts = { maxBytes: 3 * 1024 * 1024, maxDimension: 1024 };

describe('image upload preparation (iOS/Safari)', () => {
  it('accepts every image type so iOS offers photo library and files, HEIC included', () => {
    expect(IMAGE_INPUT_ACCEPT).toContain('image/*');
    expect(IMAGE_INPUT_ACCEPT).toContain('image/heic');
    expect(IMAGE_INPUT_ACCEPT).toContain('image/heif');
  });

  it('refuses empty files and unsupported formats with a code', async () => {
    await expect(prepareImageDataUrl(new File([], 'leer.jpg', { type: 'image/jpeg' }), opts)).rejects.toMatchObject({
      code: 'empty',
    });
    await expect(
      prepareImageDataUrl(new File(['<svg/>'], 'logo.svg', { type: 'image/svg+xml' }), opts)
    ).rejects.toMatchObject({ code: 'unsupported' });
    await expect(
      prepareImageDataUrl(new File(['x'], 'dokument.pdf', { type: 'application/pdf' }), opts)
    ).rejects.toBeInstanceOf(ImagePrepareError);
  });

  it('recognizes a HEIC with empty type (iOS Files) by its extension and refuses oversized originals', async () => {
    const huge = new File([new Uint8Array(1)], 'IMG_1.HEIC', { type: '' });
    Object.defineProperty(huge, 'size', { value: MAX_IMAGE_INPUT_BYTES + 1 });
    await expect(prepareImageDataUrl(huge, opts)).rejects.toMatchObject({ code: 'input_too_large', kind: 'heic' });
  });

  it('explains errors in plain words, HEIC with a way out', () => {
    const heic = new ImagePrepareError('decode_failed', 'heic');
    expect(describeImageError(heic, { ...opts, lang: 'de' })).toMatch(/HEIC\/HEIF konnte in diesem Browser nicht umgewandelt/);
    expect(describeImageError(heic, { ...opts, lang: 'en' })).toMatch(/could not be converted/);
    expect(describeImageError(new ImagePrepareError('too_large_after_compress', 'supported'), { ...opts, lang: 'de' })).toContain('3 MB');
    expect(describeImageError(new Error('boom'), { ...opts, lang: 'de' })).toMatch(/nicht gelesen/);
  });
});
