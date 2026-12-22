/**
 * Auf einer https-Seite hebt der Browser Bilder und Audio mit `http:` selbst auf `https:` an und warnt dabei
 * („Mixed Content“). Das nimmt OneHome vorweg; die gespeicherte Adresse bleibt unverändert.
 * Adressen mit IP bleiben (ohne passendes Zertifikat), und der Player fällt bei Fehlern auf das Original zurück.
 */
export function secureMediaUrl(url: string, pageProtocol: string = window.location.protocol): string {
  if (pageProtocol !== 'https:' || /^http:\/\/(\d{1,3}(\.\d{1,3}){3}|\[)/i.test(url)) return url;
  return url.replace(/^http:\/\//i, 'https://');
}
