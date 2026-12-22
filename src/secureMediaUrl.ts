/**
 * Auf einer https-Seite hebt der Browser Bilder und Audio mit `http:` selbst auf `https:` an und warnt dabei
 * („Mixed Content“). Das nimmt OneHome vorweg; die gespeicherte Adresse bleibt unverändert.
 */
export function secureMediaUrl(url: string, pageProtocol: string = window.location.protocol): string {
  return pageProtocol === 'https:' ? url.replace(/^http:\/\//i, 'https://') : url;
}
