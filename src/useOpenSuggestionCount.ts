import { useEffect, useState } from 'react';
import { fetchShoppingSuggestionsApi, SHOPPING_SUGGESTIONS_CHANGED_EVENT } from './api';

const REFRESH_MS = 30_000;

/**
 * Number of open children's suggestions, for the reviewer badges outside the shopping list.
 * `enabled` must only be true for reviewers: everyone else gets their own suggestions from the server.
 */
export function useOpenSuggestionCount(enabled: boolean, viewerKey: string): number {
  const [loaded, setLoaded] = useState({ viewer: '', count: 0 });

  useEffect(() => {
    if (!enabled) return;
    // Only the newest request counts, and none after the viewer changed
    let latest = 0;
    const load = async () => {
      const request = ++latest;
      const res = await fetchShoppingSuggestionsApi().catch(() => null);
      // Network errors keep the last count, a refusal (session ended) clears it
      if (!res || request !== latest) return;
      setLoaded({ viewer: viewerKey, count: res.ok ? (res.suggestions?.length ?? 0) : 0 });
    };
    const refresh = () => {
      if (document.visibilityState === 'visible') void load();
    };
    void load();
    const timer = window.setInterval(refresh, REFRESH_MS);
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener(SHOPPING_SUGGESTIONS_CHANGED_EVENT, refresh);
    return () => {
      latest += 1;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener(SHOPPING_SUGGESTIONS_CHANGED_EVENT, refresh);
    };
  }, [enabled, viewerKey]);

  // Never show what was counted for the previous user of this screen
  return enabled && loaded.viewer === viewerKey ? loaded.count : 0;
}
