import type { ShoppingSuggestion, ShoppingSuggestionDecision } from '../shared/types.js';
import { openDatabase } from './db/connection.js';
import { readSuggestions, writeSuggestions } from './db/repo.js';

const DECISION_DAYS = 14;
const DECISIONS_PER_PROFILE = 20;

interface SuggestionsData {
  suggestions: ShoppingSuggestion[];
  decisions: ShoppingSuggestionDecision[];
}

let cache: Promise<SuggestionsData> | null = null;

function load(): Promise<SuggestionsData> {
  cache ??= Promise.resolve()
    .then(() => readSuggestions(openDatabase()))
    .catch((err) => {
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
  const data = await load();
  writeSuggestions(openDatabase(), data);
}
