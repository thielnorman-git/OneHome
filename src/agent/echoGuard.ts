/**
 * The recognizer sits next to the loudspeaker: right after (or, with Fully's estimated speech length, still during)
 * an answer it can hear the assistant itself and treat its own sentences as the next command. This guard remembers
 * what was spoken lately and recognizes such a transcript: at least four words, most of whose word pairs occur
 * in a recent answer. A short real command that merely reuses words ("Licht aus") never matches.
 */
export const OWN_SPEECH_MIN_WORDS = 4;
export const OWN_SPEECH_OVERLAP = 0.6;
export const OWN_SPEECH_WINDOW_MS = 20_000;
const REMEMBERED_LINES = 3;

function words(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);
}

function pairs(list: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i + 1 < list.length; i++) out.push(`${list[i]} ${list[i + 1]}`);
  return out;
}

export interface OwnSpeechGuard {
  remember(spoken: string): void;
  isOwnSpeech(transcript: string): boolean;
  clear(): void;
}

export function createOwnSpeechGuard(now: () => number = () => Date.now()): OwnSpeechGuard {
  let lines: Array<{ at: number; pairs: Set<string> }> = [];
  return {
    remember(spoken) {
      const p = pairs(words(spoken));
      if (!p.length) return;
      const unique = new Set(p);
      const key = [...unique].join('|');
      // The same line again (end of the speech) only moves its time: it must not push out other lines
      lines = lines.filter((l) => [...l.pairs].join('|') !== key);
      lines.push({ at: now(), pairs: unique });
      if (lines.length > REMEMBERED_LINES) lines = lines.slice(-REMEMBERED_LINES);
    },
    isOwnSpeech(transcript) {
      const heard = words(transcript);
      if (heard.length < OWN_SPEECH_MIN_WORDS) return false;
      const t = now();
      const recent = lines.filter((l) => t - l.at <= OWN_SPEECH_WINDOW_MS);
      if (!recent.length) return false;
      const heardPairs = pairs(heard);
      return recent.some((l) => heardPairs.filter((p) => l.pairs.has(p)).length / heardPairs.length >= OWN_SPEECH_OVERLAP);
    },
    clear() {
      lines = [];
    },
  };
}
