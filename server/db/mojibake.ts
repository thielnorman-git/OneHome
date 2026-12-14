/**
 * Undoes UTF-8 text that was read as Windows-1252 and saved again ("heiÃŸ" instead of "heiß"),
 * however many times that happened.
 *
 * It works sequence by sequence, so clean umlauts next to broken ones stay as they are. A sequence is
 * only decoded if its bytes are valid UTF-8 and the result is a character that can plausibly have been
 * typed. Without that limit, correct text like `Spaß“` would turn into a letter of another script.
 */

/** Layers to undo at most. */
const MAX_LAYERS = 10;

/** Windows-1252 characters of the bytes 0x80..0x9F; the five unassigned bytes keep their code point. */
const CP1252_HIGH = '€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008dŽ\u008f\u0090‘’“”•–—˜™š›œ\u009džŸ';

/** Leftovers of a broken encoding. A text that still matches this is not considered repaired. */
const SUSPICIOUS = /Ã[\u0080-ÿŒ-™]|Â[\u0080-¿]|â€|Æ’|ðŸ|�/;

const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/g;

const decoder = new TextDecoder('utf-8', { fatal: true });

/** The byte a character stands for in Windows-1252 (or Latin-1), if there is one. */
function toByte(char: string): number | undefined {
  const code = char.codePointAt(0)!;
  if (code <= 0xff) return code;
  const index = CP1252_HIGH.indexOf(char);
  return index >= 0 ? 0x80 + index : undefined;
}

function isPlausible(char: string): boolean {
  const code = char.codePointAt(0)!;
  return (
    (code >= 0x80 && code <= 0xff) ||
    CP1252_HIGH.includes(char) ||
    (code >= 0x2000 && code <= 0x206f) || // punctuation, zero width joiner
    (code >= 0x20a0 && code <= 0x2bff) || // currency, symbols, arrows
    code === 0xfe0f || // emoji presentation
    (code >= 0x1f000 && code <= 0x1faff) // emoji
  );
}

/** Undoes one layer: every Windows-1252 reading of a UTF-8 sequence becomes its character again. */
function undoLayer(text: string): string {
  const chars = [...text];
  let result = '';
  for (let i = 0; i < chars.length; i++) {
    const lead = toByte(chars[i]) ?? 0;
    const length = lead >= 0xc2 && lead <= 0xdf ? 2 : lead >= 0xe0 && lead <= 0xef ? 3 : lead >= 0xf0 && lead <= 0xf4 ? 4 : 0;
    if (length && i + length <= chars.length) {
      const bytes = [lead];
      for (let k = 1; k < length; k++) {
        const byte = toByte(chars[i + k]);
        if (byte === undefined || byte < 0x80 || byte > 0xbf) break;
        bytes.push(byte);
      }
      if (bytes.length === length) {
        try {
          const decoded = decoder.decode(Uint8Array.from(bytes));
          if (isPlausible(decoded)) {
            result += decoded;
            i += length - 1;
            continue;
          }
        } catch {
          // Overlong or surrogate sequence: not a broken character
        }
      }
    }
    result += chars[i];
  }
  return result;
}

export function looksBroken(text: string): boolean {
  return SUSPICIOUS.test(text);
}

/**
 * The repaired text and the number of layers removed. `layers` is 0 if the text is left alone, which
 * includes every case where it could only be repaired in part.
 */
export function repairMojibake(text: string): { text: string; layers: number } {
  const exact = repairExact(text);
  if (exact.layers || !looksBroken(text) || !text.includes(' ')) return exact;
  // Cleaning up whitespace turns the non-breaking space, which is part of some sequences, into a
  // plain one (learned catalogue entries). Only tried on a text that is broken and cannot be read else.
  const lost = repairExact(text.replace(/ /g, ' '));
  return lost.layers ? { text: lost.text.replace(/ /g, ' '), layers: lost.layers } : exact;
}

function repairExact(text: string): { text: string; layers: number } {
  let current = text;
  let layers = 0;
  while (layers < MAX_LAYERS) {
    const next = undoLayer(current);
    if (next === current) break;
    current = next;
    layers += 1;
  }
  const controls = (value: string) => (value.match(CONTROL) ?? []).length;
  if (layers === 0 || looksBroken(current) || controls(current) > controls(text)) return { text, layers: 0 };
  return { text: current, layers };
}
