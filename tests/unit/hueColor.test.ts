import { describe, expect, it } from 'vitest';
import {
  hueXyToRgbHex,
  kelvinToMirek,
  mapToGamut,
  mirekToKelvin,
  parseGamut,
  resolveMirek,
  rgbHexToHueXy,
} from '../../server/hueColor.js';

describe('rgbHexToHueXy', () => {
  it('maps white to the white point and invalid input too', () => {
    const [x, y] = rgbHexToHueXy('#ffffff');
    expect(x).toBeCloseTo(0.3227, 3);
    expect(y).toBeCloseTo(0.329, 3);
    expect(rgbHexToHueXy('nonsense')).toEqual([0.3127, 0.329]);
    expect(rgbHexToHueXy('#000000')).toEqual([0.3127, 0.329]);
  });

  it('accepts short hex and no hash', () => {
    expect(rgbHexToHueXy('f00')).toEqual(rgbHexToHueXy('#ff0000'));
    expect(rgbHexToHueXy('00ff00')).toEqual(rgbHexToHueXy('#00ff00'));
  });

  it('keeps colours inside the gamut triangle of the lamp', () => {
    // Pure red: gamut C corner is (0.6915, 0.3083), gamut B corner (0.675, 0.322)
    const c = rgbHexToHueXy('#ff0000', 'C');
    const b = rgbHexToHueXy('#ff0000', 'B');
    expect(c[0]).toBeLessThanOrEqual(0.6916);
    expect(b[0]).toBeLessThanOrEqual(0.6751);
    expect(b).not.toEqual(c);
    // Pure blue lies outside A, B and C and must not exceed the blue corners
    expect(rgbHexToHueXy('#0000ff', 'C')[1]).toBeGreaterThanOrEqual(0.0474);
  });

  it('leaves a colour inside the gamut untouched', () => {
    expect(mapToGamut([0.4, 0.4], 'C')).toEqual([0.4, 0.4]);
  });

  it('round-trips an orange closely enough for a swatch', () => {
    const hex = hueXyToRgbHex(rgbHexToHueXy('#ff7b3b'), 254);
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
    expect(r).toBeGreaterThan(g);
    expect(g).toBeGreaterThan(b);
  });
});

describe('colour temperature', () => {
  it('converts between Kelvin and mirek', () => {
    expect(kelvinToMirek(2700)).toBe(370);
    expect(mirekToKelvin(370)).toBe(2703);
  });

  it('clamps to the range of the lamp and prefers an explicit mirek', () => {
    expect(resolveMirek({ colorTempK: 2700 })).toBe(370);
    expect(resolveMirek({ colorTempK: 10000 })).toBe(153);
    expect(resolveMirek({ colorTempK: 1000 }, { min: 153, max: 454 })).toBe(454);
    expect(resolveMirek({ colorTempK: 2700, colorTempMirek: 200 })).toBe(200);
    expect(resolveMirek({})).toBeUndefined();
    expect(resolveMirek({ colorTempK: Number.NaN })).toBeUndefined();
  });
});

describe('parseGamut', () => {
  it('falls back to C', () => {
    expect([parseGamut('A'), parseGamut('B'), parseGamut('C'), parseGamut('X'), parseGamut(undefined)]).toEqual(['A', 'B', 'C', 'C', 'C']);
  });
});
