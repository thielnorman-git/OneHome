/** Live Philips Hue sync (CLIP v2 event stream, full resync on every (re)connect, fallback poll). */
import { fetchHueEntities, fetchHueLightsStateOnly } from '../integrations.js';
import { fetchHueV2Resources, resolveHueTls, startHueEventStream, type HueEventStream } from './hueEventStream.js';
import { applyHueEvents, attachSceneUuids, buildHueIndex, createHueIndex, type HueIndex } from './hueEvents.js';
import { computeStats } from './snapshotStats.js';
import { applyStoredBatteryResets } from '../batteryResets.js';
import { logEvent } from '../logger.js';
import { type AppContext } from '../context.js';
import { type SseClientEntry } from './sse.js';

export type HueResyncResult =
  | { ok: true; entities: number; scenes: number }
  | { ok: false; busy?: boolean; error?: string };

export function createHueLiveMonitor(
  ctx: AppContext,
  deps: { sseClients: Set<SseClientEntry>; broadcastSnapshot: () => void }
) {
  const { state } = ctx;
  const { sseClients, broadcastSnapshot } = deps;

  // ── Live Philips Hue Real-Time Sync (CLIP v2 SSE + Lightweight Fallback Poll) ─
  let hueStream: HueEventStream | null = null;
  /** v2 -> v1 lookups the scene events need; rebuilt by every resync. */
  let hueIndex: HueIndex = createHueIndex();
  let resyncInFlight: Promise<HueResyncResult> | null = null;
  let resyncTimer: ReturnType<typeof setTimeout> | null = null;

  let huePollTimer: ReturnType<typeof setInterval> | null = null;

  let hueDebounceTimer: ReturnType<typeof setTimeout> | null = null;

  let hueRefreshInFlight = false;

  let hueRefreshQueued = false;

  let huePollTick = 0;

  /**
   * Full read of lamps, groups and scenes from the bridge (v1 for the values, v2 for the ids the stream uses).
   * One run at a time: a second call while one is going answers `busy` instead of starting another.
   * The bridge stays the source of truth; nothing is persisted, so a restart and every reconnect start here.
   */
  function resyncHue(reason: string): Promise<HueResyncResult> {
    if (resyncInFlight) return Promise.resolve({ ok: false, busy: true });
    const hue = state.settings.hue;
    const bridgeIp = hue.bridgeIp?.trim() ?? '';
    const apiKey = hue.apiKey?.trim() ?? '';
    if (!hue.enabled || !bridgeIp || !apiKey) return Promise.resolve({ ok: false, error: 'Hue ist nicht eingerichtet.' });
    const run = (async (): Promise<HueResyncResult> => {
      try {
        const [fullHue, rooms, zones, lights, v2Scenes] = await Promise.all([
          fetchHueEntities(state.settings),
          fetchHueV2Resources(bridgeIp, apiKey, 'room'),
          fetchHueV2Resources(bridgeIp, apiKey, 'zone'),
          fetchHueV2Resources(bridgeIp, apiKey, 'light'),
          fetchHueV2Resources(bridgeIp, apiKey, 'scene'),
        ]);
        if (fullHue.entities.length === 0) {
          return { ok: false, error: fullHue.warning ?? 'Die Hue Bridge lieferte keine Geräte.' };
        }
        hueIndex = buildHueIndex({ rooms, zones, lights });
        const scenes = fullHue.scenes.length > 0 ? attachSceneUuids(fullHue.scenes, v2Scenes) : state.snapshot.hueScenes;
        const keep = state.snapshot.smartHome.filter((e) => !(e.source === 'hue' && e.domain !== 'hub'));
        const nextBase = {
          ...state.snapshot,
          smartHome: applyStoredBatteryResets([...keep, ...fullHue.entities]),
          hueScenes: scenes,
        };
        state.snapshot = { ...nextBase, stats: computeStats(nextBase) };
        broadcastSnapshot();
        logEvent('info', 'hue', `Hue resync (${reason}): ${fullHue.entities.length} Geräte, ${(scenes ?? []).length} Szenen`);
        return { ok: true, entities: fullHue.entities.length, scenes: (scenes ?? []).length };
      } catch (e) {
        return { ok: false, error: e instanceof Error ? e.message : 'Resync fehlgeschlagen.' };
      } finally {
        resyncInFlight = null;
      }
    })();
    resyncInFlight = run;
    return run;
  }

  function scheduleResync(reason: string, delayMs = 500): void {
    if (resyncTimer) return;
    resyncTimer = setTimeout(() => {
      resyncTimer = null;
      void resyncHue(reason);
    }, delayMs);
  }

  /** Applies a batch of stream events: scenes are patched in place, lamp events go through the live refresh. */
  function handleHueEvents(events: Parameters<typeof applyHueEvents>[1]): void {
    const result = applyHueEvents(state.snapshot.hueScenes ?? [], events, hueIndex);
    if (result.scenesChanged) {
      const nextBase = { ...state.snapshot, hueScenes: result.scenes };
      state.snapshot = { ...nextBase, stats: computeStats(nextBase) };
      broadcastSnapshot();
    }
    if (result.lightsChanged) scheduleHueLiveRefresh(120);
    if (result.needsResync) scheduleResync('unknown object in event');
  }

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
        // A lamp we do not know yet: read everything again (this also refreshes the scene ids of the stream)
        const resynced = await resyncHue('new lamp');
        if (resynced.ok) return true;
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
    if (hueStream) {
      hueStream.stop();
      hueStream = null;
    }
    if (resyncTimer) {
      clearTimeout(resyncTimer);
      resyncTimer = null;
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
    // The one stream client: every (re)connect starts with a full resync, so nothing missed while it was down is lost
    hueStream = startHueEventStream({
      bridgeIp,
      apiKey,
      tls: resolveHueTls(process.env, (m) => logEvent('warn', 'hue', m)),
      onEvents: handleHueEvents,
      onConnected: () => void resyncHue('stream connected'),
      onDisconnected: (reason) => logEvent('warn', 'hue', `Hue EventStream getrennt (${reason}); neuer Versuch mit Backoff`),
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
    resyncHue,
    scheduleHueLiveRefresh,
    stopHueLiveMonitor,
    syncHueLiveMonitor,
  };
}
