import { describe, expect, it } from 'vitest';
import { secureMediaUrl } from '../../src/secureMediaUrl.js';

describe('secureMediaUrl', () => {
  it('upgrades http on an https page only', () => {
    const stream = 'http://dispatcher.rndfnk.com/rbb/fritz/live/mp3/mid';
    expect(secureMediaUrl(stream, 'https:')).toBe('https://dispatcher.rndfnk.com/rbb/fritz/live/mp3/mid');
    expect(secureMediaUrl(stream, 'http:')).toBe(stream);
    expect(secureMediaUrl('data:image/png;base64,AAAA', 'https:')).toBe('data:image/png;base64,AAAA');
  });
});
