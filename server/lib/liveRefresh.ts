/** Full LAN / Smart Home / calendar refresh and its timer. */
import { type IntegrationSettings, type NetworkDevice, type SmartHomeEntity } from '../../shared/types.js';
import { saveSettings } from '../configStore.js';
import { runLanDiscovery } from '../discovery.js';
import { fetchHomeAssistantEntities, fetchHueEntities, isHomeAssistantConfigured, probeConfiguredServices } from '../integrations.js';
import { fetchBoschEntities } from '../boschSmartHome.js';
import { syncAllCalendars } from '../calendars.js';
import { logEvent } from '../logger.js';
import { computeStats, mergeServices } from './snapshotStats.js';
import { applyStoredBatteryResets } from '../batteryResets.js';
import { appendHistoryPoint } from '../historyStore.js';
import { loadSmartHomeSeed } from './seedSmartHome.js';
import { type AppContext } from '../context.js';

export function createLiveRefresh(
  ctx: AppContext,
  deps: {
    broadcastSnapshot: () => void;
    runAutomationPass: (forceRuleId?: string) => Promise<void>;
    syncHomeworkTasks: () => void;
    mergeAndTrackDevices: (discovered: NetworkDevice[], activeSubnetCidr?: string) => Promise<NetworkDevice[]>;
  }
) {
  const { state } = ctx;
  const { broadcastSnapshot, runAutomationPass, mergeAndTrackDevices, syncHomeworkTasks } = deps;

  let autoScanTimer: ReturnType<typeof setInterval> | null = null;

  function rescheduleAutoScan(): void {
    if (autoScanTimer) {
      clearInterval(autoScanTimer);
      autoScanTimer = null;
    }
    const sec = state.settings.autoScanIntervalSec;
    if (sec > 0) {
      autoScanTimer = setInterval(() => {
        void performFullRefresh();
      }, sec * 1000);
    }
  }

  let scanGeneration = 0;

  async function persistRefreshedCalendarTokens(
    updatedSources: IntegrationSettings['calendars']
  ): Promise<void> {
    const byId = new Map(updatedSources.map((s) => [s.id, s]));
    let changed = false;
    const nextCalendars = state.settings.calendars.map((orig) => {
      const upd = byId.get(orig.id);
      if (!upd || orig.type !== 'google_oauth') return orig;
      if (
        (upd.accessToken && upd.accessToken !== orig.accessToken) ||
        (upd.tokenExpiry && upd.tokenExpiry !== orig.tokenExpiry)
      ) {
        changed = true;
        return {
          ...orig,
          accessToken: upd.accessToken ?? orig.accessToken,
          tokenExpiry: upd.tokenExpiry ?? orig.tokenExpiry,
        };
      }
      return orig;
    });
    if (changed) {
      state.settings = await saveSettings({
        ...state.settings,
        calendars: nextCalendars,
      });
    }
  }

  async function performFullRefresh(force = false): Promise<void> {
    if (state.scanProgress.running && !force) return;
    const myGen = ++scanGeneration;

    state.scanProgress = {
      running: true,
      phase: 'Starting LAN discovery',
      percent: 5,
      startedAt: new Date().toISOString(),
      warnings: [],
    };
    state.snapshot = { ...state.snapshot, mode: 'live', scan: state.scanProgress };
    broadcastSnapshot();

    try {
      const [lan, ha, hue, bosch, cfgServices, cal] = await Promise.all([
        runLanDiscovery(state.settings, (partial) => {
          if (myGen !== scanGeneration) return;
          state.scanProgress = { ...state.scanProgress, ...partial };
          state.snapshot = { ...state.snapshot, scan: state.scanProgress };
          broadcastSnapshot();
        }),
        fetchHomeAssistantEntities(state.settings),
        fetchHueEntities(state.settings),
        fetchBoschEntities(state.settings),
        probeConfiguredServices(state.settings),
        syncAllCalendars(state.settings.calendars),
      ]);

      if (myGen !== scanGeneration) return;

      const warnings = [...lan.warnings];
      if (ha.warning) {
        warnings.push(ha.warning);
        logEvent('warn', 'home_assistant', ha.warning);
      }
      if (hue.warning) {
        warnings.push(hue.warning);
        logEvent('warn', 'hue', hue.warning);
      }
      if (bosch.warning) {
        warnings.push(bosch.warning);
        logEvent('warn', 'bosch', bosch.warning);
      }
      logEvent('info', 'discovery', `Scan complete: ${lan.devices.length} devices, ${ha.entities.length + hue.entities.length + bosch.entities.length + lan.smartHomeFromLan.length} entities, ${cal.events.length} calendar events`);

      const haConfigured = isHomeAssistantConfigured(state.settings);
      const smartHomeFromLan = haConfigured
        ? lan.smartHomeFromLan
        : lan.smartHomeFromLan.filter((e) => e.source !== 'home_assistant');
      const smartHome: SmartHomeEntity[] = [
        ...(haConfigured ? ha.entities : []),
        ...hue.entities,
        ...bosch.entities,
        ...smartHomeFromLan,
        // Test instances only (ONEHOME_SEED_SMARTHOME_FILE); empty otherwise
        ...(loadSmartHomeSeed()?.smartHome ?? []),
      ];

      // Ensure every configured / active Smart Home controller (Hue Bridge, Bosch SHC, Home Assistant) is listed under Bridges / Hubs
      const nowIso = new Date().toISOString();
      const hasHubFor = (source: SmartHomeEntity['source'], ipOrHost?: string) =>
        smartHome.some(
          (e) =>
            e.domain === 'hub' &&
            e.source === source &&
            (!ipOrHost || !e.deviceIp || e.deviceIp === ipOrHost)
        );

      if (state.settings.hue.enabled || state.settings.hue.bridgeIp || hue.entities.length > 0) {
        const hueIp = state.settings.hue.bridgeIp?.trim() || undefined;
        const existing = smartHome.find((e) => e.domain === 'hub' && e.source === 'hue');
        if (existing) {
          existing.attributes = {
            ...existing.attributes,
            managedDevices: hue.entities.length,
            paired: Boolean(state.settings.hue.apiKey),
          };
        } else if (!hasHubFor('hue', hueIp)) {
          smartHome.push({
            id: `hub-configured-hue-${hueIp || 'default'}`,
            name: hueIp ? `Philips Hue Bridge (${hueIp})` : 'Philips Hue Bridge',
            source: 'hue',
            domain: 'hub',
            room: 'Bridges & Hubs',
            state: hue.warning ? 'offline' : 'online',
            attributes: {
              ip: hueIp ?? '',
              managedDevices: hue.entities.length,
              paired: Boolean(state.settings.hue.apiKey),
            },
            deviceIp: hueIp,
            controllable: false,
            lastUpdated: nowIso,
          });
        }
      }

      if (
        state.settings.boschSmartHome.enabled ||
        state.settings.boschSmartHome.controllerIp ||
        bosch.entities.length > 0
      ) {
        const boschIp = state.settings.boschSmartHome.controllerIp?.trim() || undefined;
        const existing = smartHome.find((e) => e.domain === 'hub' && e.source === 'bosch');
        if (existing) {
          existing.attributes = {
            ...existing.attributes,
            managedDevices: bosch.entities.length,
            paired: Boolean(state.settings.boschSmartHome.clientCertPem),
          };
        } else if (!hasHubFor('bosch', boschIp)) {
          smartHome.push({
            id: `hub-configured-bosch-${boschIp || 'default'}`,
            name: boschIp ? `Bosch Smart Home Controller (${boschIp})` : 'Bosch Smart Home Controller',
            source: 'bosch',
            domain: 'hub',
            room: 'Bridges & Hubs',
            state: bosch.warning ? 'offline' : 'online',
            attributes: {
              ip: boschIp ?? '',
              managedDevices: bosch.entities.length,
              paired: Boolean(state.settings.boschSmartHome.clientCertPem),
            },
            deviceIp: boschIp,
            controllable: false,
            lastUpdated: nowIso,
          });
        }
      }

      if (haConfigured) {
        let haHost: string | undefined;
        try {
          if (state.settings.homeAssistant.url) {
            haHost = new URL(state.settings.homeAssistant.url).hostname;
          }
        } catch {
          haHost = state.settings.homeAssistant.url || undefined;
        }
        const existing = smartHome.find((e) => e.domain === 'hub' && e.source === 'home_assistant');
        if (existing) {
          existing.attributes = {
            ...existing.attributes,
            managedDevices: ha.entities.length,
            url: state.settings.homeAssistant.url ?? '',
          };
        } else if (!hasHubFor('home_assistant', haHost)) {
          smartHome.push({
            id: `hub-configured-ha-${haHost || 'default'}`,
            name: haHost ? `Home Assistant (${haHost})` : 'Home Assistant',
            source: 'home_assistant',
            domain: 'hub',
            room: 'Bridges & Hubs',
            state: ha.warning ? 'offline' : 'online',
            attributes: {
              ip: haHost ?? '',
              url: state.settings.homeAssistant.url ?? '',
              managedDevices: ha.entities.length,
            },
            deviceIp: haHost,
            controllable: false,
            lastUpdated: nowIso,
          });
        }
      }

      const services = mergeServices(lan.services, cfgServices, state.settings);
      const devices = await mergeAndTrackDevices(lan.devices, lan.subnet);
      await persistRefreshedCalendarTokens(cal.updatedSources);

      state.scanProgress = {
        running: false,
        phase: 'Discovery complete',
        percent: 100,
        startedAt: state.scanProgress.startedAt,
        completedAt: new Date().toISOString(),
        subnet: lan.subnet,
        localIp: lan.localIp,
        gatewayIp: lan.gatewayIp,
        warnings,
      };

      const tempBase = {
        mode: 'live' as const,
        scan: state.scanProgress,
        devices,
        smartHome: applyStoredBatteryResets(smartHome),
        hueScenes: [...hue.scenes, ...(loadSmartHomeSeed()?.hueScenes ?? [])],
        services,
        calendarEvents: cal.events,
        calendarSources: cal.updatedSources,
        webUntisData: cal.webUntisData,
        automations: state.settings.automations,
        automationLogs: state.automationLogs,
        history: state.liveHistory,
      };
      const stats = computeStats(tempBase);
      const tempEntity = smartHome.find((e) => e.unit === '°C' && typeof e.numericValue === 'number');
      const co2Entity = smartHome.find((e) => e.unit === 'ppm' && typeof e.numericValue === 'number');

      state.liveHistory = await appendHistoryPoint(state.liveHistory, {
        ts: new Date().toISOString(),
        onlineDevices: stats.onlineDevices,
        avgLatencyMs: stats.avgLatencyMs,
        powerDrawW: stats.powerDrawW,
        solarGenW: stats.solarGenW,
        indoorTempC: tempEntity?.numericValue,
        co2Ppm: co2Entity?.numericValue,
      });

      state.snapshot = { ...tempBase, history: state.liveHistory, stats };
      broadcastSnapshot();
      syncHomeworkTasks();
      await runAutomationPass();
    } catch (err) {
      if (myGen !== scanGeneration) return;
      state.scanProgress = {
        ...state.scanProgress,
        running: false,
        phase: 'Scan failed',
        percent: 0,
        warnings: [err instanceof Error ? err.message : 'Discovery failed'],
      };
      state.snapshot = { ...state.snapshot, scan: state.scanProgress };
      broadcastSnapshot();
    }
  }

  return {
    rescheduleAutoScan,
    persistRefreshedCalendarTokens,
    performFullRefresh,
  };
}
