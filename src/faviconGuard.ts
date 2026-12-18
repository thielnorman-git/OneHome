/**
 * Proxied pages share OneHome's origin, so their scripts can reach this document. While one is embedded,
 * the icon and manifest links of OneHome are put back whenever something changes them.
 */
const SELECTOR = 'link[rel~="icon"], link[rel~="apple-touch-icon"], link[rel~="mask-icon"], link[rel~="manifest"]';

export function guardFavicons(head: HTMLHeadElement, Observer = globalThis.MutationObserver): () => void {
  const own = () => Array.from(head.querySelectorAll<HTMLLinkElement>(SELECTOR));
  const saved = own().map((link) => link.cloneNode(true) as HTMLLinkElement);
  const wanted = saved.map((link) => link.outerHTML).join('');

  const restore = () => {
    const current = own();
    if (current.map((link) => link.outerHTML).join('') === wanted) return;
    current.forEach((link) => link.remove());
    saved.forEach((link) => head.appendChild(link.cloneNode(true)));
  };

  const observer = new Observer(restore);
  observer.observe(head, { childList: true, subtree: true, attributes: true, attributeFilter: ['href', 'rel'] });
  return () => {
    observer.disconnect();
    restore();
  };
}
