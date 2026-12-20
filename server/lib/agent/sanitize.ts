/**
 * Cloud sanitizer: everything that goes to Gemini passes through here first (unless `cloudSanitize` is off).
 * Names and rooms become stable placeholders (`PERSON_1`, `RAUM_1`) that the answer maps back locally, so the
 * cloud can still pick "RAUM_2" without ever learning which room that is. E-mails, IPs, phone numbers and
 * links are scrubbed, appointment details are cut down to a time and a short title.
 */

export interface CloudSanitizerInput {
  /** Profile and calendar names. */
  names: string[];
  rooms: string[];
}

export interface CloudSanitizer {
  /** Text for the cloud. */
  clean(text: string): string;
  /** Maps placeholders in an answer back to the real words. */
  restore(text: string): string;
  /** A short, safe line for one appointment: no location, no description, title cut to a few words. */
  event(e: { title: string; time: string }): string;
  readonly enabled: boolean;
}

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const IPV4 = /\b(?:\d{1,3}\.){3}\d{1,3}\b/g;
const URL_RE = /\b(?:https?:\/\/|www\.)\S+/gi;
// 7+ digits with the usual separators; dates (2026-03-04) and times (08:15) are shorter or use other separators
const PHONE = /(?<![\d:.-])(?!\d{4}-\d{2}-\d{2}(?!\d))\+?\d[\d\s/()-]{6,}\d(?![\d:.-])/g;

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function wordRegex(word: string): RegExp {
  return new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(word)}(?![\\p{L}\\p{N}])`, 'giu');
}

/** Scrubs what is never needed in the cloud, whatever the placeholders do. */
export function scrubSensitive(text: string): string {
  return text
    .replace(EMAIL, '[E-Mail]')
    .replace(URL_RE, '[Link]')
    .replace(IPV4, '[IP]')
    .replace(PHONE, '[Telefon]');
}

function shortTitle(title: string): string {
  const words = title.trim().split(/\s+/).slice(0, 3).join(' ');
  return words.length > 30 ? `${words.slice(0, 29)}…` : words;
}

export function createCloudSanitizer(input: CloudSanitizerInput, enabled: boolean): CloudSanitizer {
  if (!enabled) {
    return {
      enabled: false,
      clean: (t) => t,
      restore: (t) => t,
      event: (e) => `${e.time} ${e.title.trim().slice(0, 80)}`.trim(),
    };
  }

  const entries: Array<{ real: string; token: string }> = [];
  const seen = new Set<string>();
  const add = (list: string[], prefix: string) => {
    let n = 0;
    for (const raw of list) {
      const real = raw.trim();
      const key = real.toLowerCase();
      // Single characters would mangle ordinary words
      if (real.length < 2 || seen.has(key)) continue;
      seen.add(key);
      n += 1;
      entries.push({ real, token: `${prefix}_${n}` });
    }
  };
  add(input.names, 'PERSON');
  add(input.rooms, 'RAUM');
  // Longest first: "Max & Ben" must not be eaten by "Max"
  const byLength = [...entries].sort((a, b) => b.real.length - a.real.length);

  const clean = (text: string): string => {
    let out = scrubSensitive(text);
    for (const { real, token } of byLength) out = out.replace(wordRegex(real), token);
    return out;
  };

  const restore = (text: string): string => {
    let out = text;
    for (const { real, token } of entries) {
      out = out.replace(new RegExp(`(?<![\\p{L}\\p{N}_])${escapeRe(token)}(?![\\p{L}\\p{N}_])`, 'giu'), () => real);
    }
    return out;
  };

  return {
    enabled: true,
    clean,
    restore,
    event: (e) => `${e.time} ${clean(shortTitle(e.title))}`.trim(),
  };
}
