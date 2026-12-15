/**
 * Colour maths for Philips Hue (CLIP v1): sRGB hex <-> CIE xy with gamut mapping, and Kelvin <-> mirek.
 * Hue lamps only show colours inside their gamut triangle (A: older Living Colors/Bloom, B: first Hue bulbs,
 * C: current lamps); an xy point outside it is moved to the closest point on the triangle.
 */

export type HueGamut = 'A' | 'B' | 'C';
type Point = [number, number];

const GAMUTS: Record<HueGamut, [Point, Point, Point]> = {
  A: [[0.704, 0.296], [0.2151, 0.7106], [0.138, 0.08]],
  B: [[0.675, 0.322], [0.409, 0.518], [0.167, 0.04]],
  C: [[0.6915, 0.3083], [0.17, 0.7], [0.1532, 0.0475]],
};

export const DEFAULT_MIN_MIREK = 153;
export const DEFAULT_MAX_MIREK = 500;
const WHITE_POINT: Point = [0.3127, 0.329];

export function parseGamut(value: unknown): HueGamut {
  return value === 'A' || value === 'B' || value === 'C' ? value : 'C';
}

const cross = (a: Point, b: Point) => a[0] * b[1] - a[1] * b[0];
const sub = (a: Point, b: Point): Point => [a[0] - b[0], a[1] - b[1]];

function inGamut(p: Point, [r, g, b]: [Point, Point, Point]): boolean {
  const v1 = sub(g, r);
  const v2 = sub(b, r);
  const q = sub(p, r);
  const s = cross(q, v2) / cross(v1, v2);
  const t = cross(v1, q) / cross(v1, v2);
  return s >= 0 && t >= 0 && s + t <= 1;
}

function closestOnSegment(p: Point, a: Point, b: Point): Point {
  const ab = sub(b, a);
  const len2 = ab[0] * ab[0] + ab[1] * ab[1];
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * ab[0] + (p[1] - a[1]) * ab[1]) / len2));
  return [a[0] + ab[0] * t, a[1] + ab[1] * t];
}

/** Moves an xy point into the gamut triangle (unchanged when it is already inside). */
export function mapToGamut(p: Point, gamut: HueGamut = 'C'): Point {
  const tri = GAMUTS[gamut];
  if (inGamut(p, tri)) return p;
  let best: Point = tri[0];
  let bestDist = Infinity;
  for (const [a, b] of [[tri[0], tri[1]], [tri[1], tri[2]], [tri[2], tri[0]]] as Array<[Point, Point]>) {
    const c = closestOnSegment(p, a, b);
    const d = (c[0] - p[0]) ** 2 + (c[1] - p[1]) ** 2;
    if (d < bestDist) {
      bestDist = d;
      best = c;
    }
  }
  return best;
}

const round4 = (n: number) => Number(n.toFixed(4));

/** #RRGGBB (or #RGB) -> Hue CIE xy inside the lamp's gamut; invalid input gives the white point. */
export function rgbHexToHueXy(hex: string, gamut: HueGamut = 'C'): Point {
  let clean = hex.trim().replace('#', '');
  if (clean.length === 3) clean = clean.split('').map((c) => c + c).join('');
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return WHITE_POINT;
  const toLinear = (c: number) => (c > 0.04045 ? Math.pow((c + 0.055) / 1.055, 2.4) : c / 12.92);
  const r = toLinear(parseInt(clean.slice(0, 2), 16) / 255);
  const g = toLinear(parseInt(clean.slice(2, 4), 16) / 255);
  const b = toLinear(parseInt(clean.slice(4, 6), 16) / 255);

  // Wide RGB D65 conversion from the Hue developer documentation
  const X = r * 0.664511 + g * 0.154324 + b * 0.162028;
  const Y = r * 0.283881 + g * 0.668433 + b * 0.047685;
  const Z = r * 0.000088 + g * 0.07231 + b * 0.986039;
  const sum = X + Y + Z;
  if (sum === 0) return WHITE_POINT;
  const [x, y] = mapToGamut([X / sum, Y / sum], gamut);
  return [round4(x), round4(y)];
}

/** Hue CIE xy (+ brightness 1..254) -> approximate #RRGGBB for swatches. */
export function hueXyToRgbHex(xy: Point, bri = 254): string {
  const [x, y] = xy;
  if (!y || y <= 0) return '#ffffff';
  const z = 1 - x - y;
  const Y = Math.max(0.15, bri / 254);
  const X = (Y / y) * x;
  const Z = (Y / y) * z;

  let r = X * 1.656492 - Y * 0.354851 - Z * 0.255038;
  let g = -X * 0.707196 + Y * 1.655397 + Z * 0.036152;
  let b = X * 0.051713 - Y * 0.121364 + Z * 1.01153;

  const invGamma = (c: number) => {
    const clamped = Math.max(0, c);
    return clamped <= 0.0031308 ? 12.92 * clamped : 1.055 * Math.pow(clamped, 1 / 2.4) - 0.055;
  };
  r = invGamma(r);
  g = invGamma(g);
  b = invGamma(b);

  const max = Math.max(r, g, b, 1);
  const toHex = (v: number) =>
    Math.min(255, Math.max(0, Math.round((v / max) * 255)))
      .toString(16)
      .padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

export const kelvinToMirek = (kelvin: number) => Math.round(1_000_000 / kelvin);
export const mirekToKelvin = (mirek: number) => Math.round(1_000_000 / mirek);

/** Mirek the bridge accepts for a lamp: from Kelvin or mirek, inside the lamp's own range. */
export function resolveMirek(
  req: { colorTempK?: number; colorTempMirek?: number },
  range: { min?: number; max?: number } = {}
): number | undefined {
  const min = range.min ?? DEFAULT_MIN_MIREK;
  const max = range.max ?? DEFAULT_MAX_MIREK;
  let mirek: number | undefined;
  if (typeof req.colorTempMirek === 'number' && Number.isFinite(req.colorTempMirek)) mirek = Math.round(req.colorTempMirek);
  else if (typeof req.colorTempK === 'number' && Number.isFinite(req.colorTempK) && req.colorTempK > 0) {
    mirek = kelvinToMirek(req.colorTempK);
  }
  return mirek === undefined ? undefined : Math.max(min, Math.min(max, mirek));
}

export const HUE_EFFECTS = ['none', 'colorloop'] as const;
export type HueEffect = (typeof HUE_EFFECTS)[number];
