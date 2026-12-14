import fs from 'node:fs/promises';
import path from 'node:path';
import type { ShoppingSuggestion, ShoppingSuggestionDecision } from '../shared/types.js';
import { getDataDir } from './dataDir.js';
import { writeJsonAtomic } from './atomicFile.js';

const SUGGESTIONS_FILE = path.join(getDataDir(), 'shopping-suggestions.json');

const DECISION_DAYS = 14;
const DECISIONS_PER_PROFILE = 20;

interface SuggestionsData {
  suggestions: ShoppingSuggestion[];
  /** Missing in files written before children got feedback. */
  decisions: ShoppingSuggestionDecision[];
}

let cache: Promise<SuggestionsData> | null = null;

async function readFromDisk(): Promise<SuggestionsData> {
  try {
    const parsed = JSON.parse(await fs.readFile(SUGGESTIONS_FILE, 'utf8')) as Partial<SuggestionsData>;
    return {
      suggestions: Array.isArray(parsed.suggestions) ? parsed.suggestions : [],
      decisions: Array.isArray(parsed.decisions) ? parsed.decisions : [],
    };
  } catch (err) {
    // A broken file must not be overwritten with an empty list: only "not there yet" starts empty
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return { suggestions: [], decisions: [] };
    throw err;
  }
}

function load(): Promise<SuggestionsData> {
  cache ??= readFromDisk().catch((err) => {
    cache = null;
    throw err;
  });
  return cache;
}

/** Open suggestions, oldest first. The returned array is the live list. */
export async function loadShoppingSuggestions(): Promise<ShoppingSuggestion[]> {
  return (await load()).suggestions;
}

const isRecent = (decision: ShoppingSuggestionDecision) =>
  Date.now() - Date.parse(decision.at) < DECISION_DAYS * 24 * 60 * 60 * 1000;

/** Decisions on one child's suggestions, newest first. */
export async function loadShoppingDecisions(profileId: string): Promise<ShoppingSuggestionDecision[]> {
  return (await load()).decisions.filter((d) => d.profileId === profileId && isRecent(d));
}

/** Adds a decision and drops outdated ones; persisted by the next save. */
export async function addShoppingDecision(decision: ShoppingSuggestionDecision): Promise<void> {
  const data = await load();
  const perProfile = new Map<string, number>();
  data.decisions = [decision, ...data.decisions].filter((d) => {
    const count = (perProfile.get(d.profileId) ?? 0) + 1;
    perProfile.set(d.profileId, count);
    return count <= DECISIONS_PER_PROFILE && isRecent(d);
  });
}

/** Persists the live data after a synchronous change to it. */
export async function saveShoppingSuggestions(): Promise<void> {
  await writeJsonAtomic(SUGGESTIONS_FILE, await load());
}
