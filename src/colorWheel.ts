/** Colour wheel maths: pointer position on a hue/saturation disc <-> #RRGGBB. Brightness is a separate slider. */

export interface Hs {
  /** 0..360 */
  h: number;
  /** 0..1 */
  s: number;
}

export function hsvToHex(h: number, s: number, v = 1): string {
  const hue = ((h % 360) + 360) % 360;
  const c = v * s;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = v - c;
  const [r, g, b] =
    hue < 60 ? [c, x, 0] : hue < 120 ? [x, c, 0] : hue < 180 ? [0, c, x] : hue < 240 ? [0, x, c] : hue < 300 ? [x, 0, c] : [c, 0, x];
  const to = (n: number) => Math.round((n + m) * 255).toString(16).padStart(2, '0');
  return `#${to(r)}${to(g)}${to(b)}`;
}

export function hexToHs(hex: string): Hs {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return { h: 0, s: 0 };
  const n = parseInt(m[1], 16);
  const r = ((n >> 16) & 255) / 255;
  const g = ((n >> 8) & 255) / 255;
  const b = (n & 255) / 255;
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  let h = 0;
  if (d !== 0) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return { h: Math.round(h), s: max === 0 ? 0 : d / max };
}

/** Point inside a square of `size` px (the wheel's bounding box) -> hue and saturation, radius clamped to the rim. */
export function pointToHs(x: number, y: number, size: number): Hs {
  const r = size / 2;
  const dx = x - r;
  const dy = y - r;
  const dist = Math.min(1, Math.hypot(dx, dy) / r);
  // 0° at the top, clockwise, as the CSS conic-gradient draws it
  const angle = (Math.atan2(dy, dx) * 180) / Math.PI + 90;
  return { h: Math.round(((angle % 360) + 360) % 360), s: Number(dist.toFixed(3)) };
}

/** Marker position (percent of the box) for a hue/saturation. */
export function hsToPoint({ h, s }: Hs): { left: number; top: number } {
  const rad = ((h - 90) * Math.PI) / 180;
  return { left: 50 + Math.cos(rad) * s * 50, top: 50 + Math.sin(rad) * s * 50 };
}

/** Kelvin -> approximate sRGB for the temperature strip and swatch. */
export function kelvinToHex(kelvin: number): string {
  const t = Math.max(1000, Math.min(40000, kelvin)) / 100;
  const r = t <= 66 ? 255 : 329.698727446 * Math.pow(t - 60, -0.1332047592);
  const g = t <= 66 ? 99.4708025861 * Math.log(t) - 161.1195681661 : 288.1221695283 * Math.pow(t - 60, -0.0755148492);
  const b = t >= 66 ? 255 : t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.0447927307;
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
  return `#${[r, g, b].map((n) => clamp(n).toString(16).padStart(2, '0')).join('')}`;
}
