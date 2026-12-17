/**
 * Measurement for the scroll standard (CLAUDE.md, "Sub-Views, Scrollverhalten & Touch-Standardisierung"):
 * one vertical scroll container per view, nothing clipped, no sideways page scrolling.
 */
export interface ScrollMeasurement {
  /** Page wider than the viewport, or an element sticking out of it. */
  sideways: string[];
  /** Content cut off by `overflow: hidden|clip`. */
  clipped: string[];
  /** Vertical scroll areas inside the view besides the main scroll container. */
  nested: string[];
}

/** Runs in the page. */
export function measureScroll(): ScrollMeasurement {
  const vw = document.documentElement.clientWidth;
  const out: ScrollMeasurement = { sideways: [], clipped: [], nested: [] };
  const label = (el: Element) => {
    const cls = String(el.getAttribute('class') ?? '').split(/\s+/).slice(0, 4).join('.');
    const id = el.getAttribute('data-testid') ?? el.id;
    const text = (el.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 30);
    return `${el.tagName.toLowerCase()}${id ? `#${id}` : ''}.${cls} "${text}"`;
  };
  const shown = (el: Element) => {
    for (let node: Element | null = el; node; node = node.parentElement) {
      const s = getComputedStyle(node);
      if (s.display === 'none' || s.visibility === 'hidden' || Number(s.opacity) < 0.1) return false;
    }
    const r = el.getBoundingClientRect();
    return r.width > 1 && r.height > 1;
  };
  const insideClipX = (el: Element) => {
    for (let node = el.parentElement; node && node !== document.body; node = node.parentElement) {
      if (/(auto|scroll|hidden|clip)/.test(getComputedStyle(node).overflowX)) return true;
    }
    return false;
  };

  const pageX = document.documentElement.scrollWidth - vw;
  if (pageX > 1) out.sideways.push(`page +${pageX}px`);

  const main = document.getElementById('onehome-main');
  const tooWide: Element[] = [];
  for (const el of Array.from(document.body.querySelectorAll<HTMLElement>('*'))) {
    if (!shown(el) || el.closest('.sr-only, svg')) continue;
    const s = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    // Closed drawers wait outside the viewport
    if (el.closest('.oh-shell-drawer-root, .oh-toolbar-drawer-root, .oh-mobile-drawer-root')) continue;
    if (r.right > vw + 1 && !insideClipX(el) && !tooWide.some((p) => p.contains(el))) {
      tooWide.push(el);
      out.sideways.push(`+${Math.round(r.right - vw)}px ${label(el)}`);
    }
    if (el.matches('input, textarea, select, img, video, canvas, iframe')) continue;
    // Ellipsis and line clamps cut text on purpose
    if (s.textOverflow === 'ellipsis' || /line-clamp/.test(String(el.getAttribute('class') ?? ''))) continue;
    const below = el.scrollHeight - el.clientHeight;
    if (below > 4 && el.clientHeight > 24 && /(hidden|clip)/.test(s.overflowY)) {
      // Decorative layers behind the content may overflow
      const lost = Array.from(el.querySelectorAll<HTMLElement>('button, a[href], input, span, p, h1, h2, h3, h4, li')).some(
        (child) => shown(child) && child.getBoundingClientRect().bottom > r.bottom + 4 && (child.textContent ?? '').trim() !== ''
      );
      if (lost) out.clipped.push(`${below}px ${label(el)}`);
    }
    if (below > 4 && el.clientHeight > 40 && /(auto|scroll)/.test(s.overflowY) && main && main.contains(el) && el !== main) {
      out.nested.push(`${below}px ${label(el)}`);
    }
  }
  return out;
}
