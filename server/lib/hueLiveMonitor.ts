/** Live Philips Hue sync (event stream plus fallback poll). */
import { fetchHueEntities, fetchHueLightsStateOnly, startHueEventStream } from '../integrations.js';
import { computeStats } from './snapshotStats.js';
import { applyStoredBatteryResets } from '../batteryResets.js';
import { logEvent } from '../logger.js';
import { type AppContext } from '../context.js';
import { type SseClientEntry } from './sse.js';

export function createHueLiveMonitor(
  ctx: AppContext,
  deps: { sseClients: Set<SseClientEntry>; broadcastSnapshot: () => void }
) {
  const { state } = ctx;
  const { sseClients, broadcastSnapshot } = deps;

  // ── Live Philips Hue Real-Time Sync (CLIP v2 SSE + Lightweight Fallback Poll) ─
  let stopHueEventStreamFn: (() => void) | null = null;

  let huePollTimer: ReturnType<typeof setInterval> | null = null;

  let hueDebounceTimer: ReturnType<typeof setTimeout> | null = null;

  let hueRefreshInFlight = false;

  let hueRefreshQueued = false;

  let huePollTick = 0;

  async function refreshHueLightsLive(): Promise<boolean> {
    if (!state.settings.hue.enabled || !state.settings.hue.bridgeIp?.trim() || !state.settings.hue.apiKey?.trim()) {
      return false;
    }
    if (hueRefreshInFlight) {
      hueRefreshQueued = true;
      return false;
    }
    hueRefreshInFlight = true;
    try {
      const liveMap = await fetchHueLightsStateOnly(state.settings);
      if (!liveMap) return false;

      const existingHueLightIds = new Set(
        state.snapshot.smartHome
          .filter((e) => e.source === 'hue' && e.domain === 'light' && e.entityId)
          .map((e) => e.entityId as string)
      );
      const hasMissingLight = Array.from(liveMap.keys()).some((id) => !existingHueLightIds.has(id));

      if (hasMissingLight) {
        const fullHue = await fetchHueEntities(state.settings);
        if (fullHue.entities.length > 0) {
          const nonHueLights = state.snapshot.smartHome.filter((e) => !(e.source === 'hue' && e.domain !== 'hub'));
          const nextBase = {
            ...state.snapshot,
            smartHome: applyStoredBatteryResets([...nonHueLights, ...fullHue.entities]),
            hueScenes: fullHue.scenes.length > 0 ? fullHue.scenes : state.snapshot.hueScenes,
          };
          state.snapshot = { ...nextBase, stats: computeStats(nextBase) };
          broadcastSnapshot();
          return true;
        }
      }

      const nowIso = new Date().toISOString();
      let changed = false;
      const updatedSmartHome = state.snapshot.smartHome.map((e) => {
        if (e.source !== 'hue' || e.domain !== 'light' || !e.entityId) return e;
        const live = liveMap.get(e.entityId);
        if (!live) return e;

        const nextState = live.on ? 'on' : 'off';
        const nextBrightness = live.brightness ?? e.numericValue;
        const prevReachable = e.attributes.reachable !== false;
        const prevHex = typeof e.attributes.hexColor === 'string' ? e.attributes.hexColor : undefined;
        const prevCtK = typeof e.attributes.colorTempK === 'number' ? e.attributes.colorTempK : undefined;

        const entityChanged =
          nextState !== e.state ||
          nextBrightness !== e.numericValue ||
          live.reachable !== prevReachable ||
          (live.hexColor !== undefined && live.hexColor !== prevHex) ||
          (live.colorTempK !== undefined && live.colorTempK !== prevCtK) ||
          (live.effect !== undefined && live.effect !== e.attributes.effect);

        if (!entityChanged) return e;
        changed = true;
        return {
          ...e,
          state: nextState,
          numericValue: nextBrightness,
          attributes: {
            ...e.attributes,
            reachable: live.reachable,
            ...(live.hexColor ? { hexColor: live.hexColor, colorHex: live.hexColor } : {}),
            ...(live.colorTempK
              ? { colorTempK: live.colorTempK, colorTemp: `${live.colorTempK}K`, colorTempMirek: live.colorTempMirek ?? null }
              : {}),
            ...(live.effect !== undefined ? { effect: live.effect } : {}),
          },
          lastUpdated: nowIso,
        };
      });

      if (changed) {
        const nextBase = { ...state.snapshot, smartHome: updatedSmartHome };
        state.snapshot = { ...nextBase, stats: computeStats(nextBase) };
        broadcastSnapshot();
      }
      return changed;
    } finally {
      hueRefreshInFlight = false;
      if (hueRefreshQueued) {
        hueRefreshQueued = false;
        scheduleHueLiveRefresh(150);
      }
    }
  }

  function scheduleHueLiveRefresh(delayMs = 150): void {
    if (hueDebounceTimer) {
      clearTimeout(hueDebounceTimer);
    }
    hueDebounceTimer = setTimeout(() => {
      hueDebounceTimer = null;
      void refreshHueLightsLive();
    }, delayMs);
  }

  function stopHueLiveMonitor(): void {
    if (stopHueEventStreamFn) {
      stopHueEventStreamFn();
      stopHueEventStreamFn = null;
    }
    if (huePollTimer) {
      clearInterval(huePollTimer);
      huePollTimer = null;
    }
    if (hueDebounceTimer) {
      clearTimeout(hueDebounceTimer);
      hueDebounceTimer = null;
    }
  }

  function syncHueLiveMonitor(): void {
    stopHueLiveMonitor();
    const bridgeIp = state.settings.hue.bridgeIp?.trim() ?? '';
    const apiKey = state.settings.hue.apiKey?.trim() ?? '';
    if (!state.settings.hue.enabled || !bridgeIp || !apiKey) return;

    // 1. Sub-second real-time push via Hue Bridge CLIP v2 EventStream
    stopHueEventStreamFn = startHueEventStream(bridgeIp, apiKey, () => {
      scheduleHueLiveRefresh(120);
    });

    // 2. Lightweight fallback poller (3s when UI clients are open, 15s when idle)
    huePollTick = 0;
    huePollTimer = setInterval(() => {
      huePollTick += 1;
      if (sseClients.size === 0 && huePollTick % 5 !== 0) return;
      void refreshHueLightsLive();
    }, 3000);

    logEvent('info', 'hue', `Live Hue state monitor active for bridge ${bridgeIp} (CLIP v2 SSE + 3s poll)`);
  }

  return {
    refreshHueLightsLive,
    scheduleHueLiveRefresh,
    stopHueLiveMonitor,
    syncHueLiveMonitor,
  };
}
