import https from 'node:https';
import type {
  HueScene,
  IntegrationSettings,
  SmartHomeActionRequest,
  SmartHomeDomain,
  SmartHomeEntity,
  WebService,
} from '../shared/types.js';
import { executeBoschAction } from './boschSmartHome.js';
import {
  DEFAULT_MAX_MIREK,
  DEFAULT_MIN_MIREK,
  HUE_EFFECTS,
  hueXyToRgbHex,
  mirekToKelvin,
  parseGamut,
  resolveMirek,
  rgbHexToHueXy,
  type HueGamut,
} from './hueColor.js';


interface HaState {
  entity_id: string;
  state: string;
  last_updated?: string;
  attributes?: Record<string, unknown>;
}

function mapHaDomain(entityId: string): SmartHomeDomain {
  const prefix = entityId.split('.')[0];
  switch (prefix) {
    case 'light':
      return 'light';
    case 'switch':
    case 'input_boolean':
      return 'switch';
    case 'climate':
      return 'climate';
    case 'media_player':
      return 'media_player';
    case 'cover':
      return 'cover';
    case 'lock':
      return 'lock';
    case 'camera':
      return 'camera';
    case 'binary_sensor':
      return 'binary_sensor';
    case 'sensor':
      return 'sensor';
    default:
      return 'sensor';
  }
}

export function isHomeAssistantConfigured(settings: IntegrationSettings): boolean {
  if (!settings.homeAssistant?.enabled) return false;
  const rawUrl = settings.homeAssistant.url?.trim() ?? '';
  const token = settings.homeAssistant.token?.trim() ?? '';
  if (!rawUrl || !token) return false;
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export async function fetchHomeAssistantEntities(settings: IntegrationSettings): Promise<{
  entities: SmartHomeEntity[];
  warning?: string;
}> {
  if (!isHomeAssistantConfigured(settings)) {
    return { entities: [] };
  }

  const baseUrl = settings.homeAssistant.url.trim().replace(/\/+$/, '');
  const token = settings.homeAssistant.token.trim();
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    const res = await fetch(`${baseUrl}/api/states`, {
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (!res.ok) {
      return { entities: [], warning: `Home Assistant returned HTTP ${res.status}` };
    }

    const states = (await res.json()) as HaState[];
    const allowedPrefixes = new Set(['light', 'switch', 'sensor', 'binary_sensor', 'climate', 'media_player', 'cover', 'lock']);
    const entities: SmartHomeEntity[] = [];

    for (const item of states) {
      const prefix = item.entity_id.split('.')[0];
      if (!allowedPrefixes.has(prefix)) continue;

      const attrs = item.attributes ?? {};
      const unit = typeof attrs.unit_of_measurement === 'string' ? attrs.unit_of_measurement : undefined;
      const numeric = Number(item.state);
      const isPowerOrEnergy =
        attrs.device_class === 'power' || attrs.device_class === 'energy' || unit === 'W' || unit === 'kWh';
      const domain: SmartHomeDomain = isPowerOrEnergy && prefix === 'sensor' ? 'energy' : mapHaDomain(item.entity_id);
      const controllable = ['light', 'switch', 'climate', 'cover', 'lock', 'media_player'].includes(prefix);

      const cleanAttrs: Record<string, string | number | boolean | null> = {};
      for (const [k, v] of Object.entries(attrs)) {
        if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean' || v === null) {
          cleanAttrs[k] = v;
        }
      }

      entities.push({
        id: `ha-${item.entity_id}`,
        entityId: item.entity_id,
        name: typeof attrs.friendly_name === 'string' ? attrs.friendly_name : item.entity_id,
        source: 'home_assistant',
        domain,
        room: typeof attrs.area_id === 'string' ? attrs.area_id : 'Home Assistant',
        state: item.state,
        unit,
        numericValue: Number.isFinite(numeric) ? numeric : undefined,
        attributes: cleanAttrs,
        controllable,
        lastUpdated: item.last_updated ?? new Date().toISOString(),
      });
    }

    return { entities: entities.slice(0, 120) };
  } catch (err) {
    return {
      entities: [],
      warning: `Home Assistant unreachable: ${err instanceof Error ? err.message : 'unknown error'}`,
    };
  }
}

export async function fetchHueEntities(settings: IntegrationSettings): Promise<{
  entities: SmartHomeEntity[];
  scenes: HueScene[];
  warning?: string;
}> {
  if (!settings.hue.enabled || !settings.hue.bridgeIp || !settings.hue.apiKey) {
    return { entities: [], scenes: [] };
  }

  const base = `http://${settings.hue.bridgeIp.trim()}/api/${settings.hue.apiKey.trim()}`;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);
    const [lightsRes, groupsRes, scenesRes, sensorsRes] = await Promise.all([
      fetch(`${base}/lights`, { signal: controller.signal }),
      fetch(`${base}/groups`, { signal: controller.signal }).catch(() => null),
      fetch(`${base}/scenes`, { signal: controller.signal }).catch(() => null),
      fetch(`${base}/sensors`, { signal: controller.signal }).catch(() => null),
    ]);
    clearTimeout(timer);
    if (!lightsRes.ok) {
      return { entities: [], scenes: [], warning: `Philips Hue returned HTTP ${lightsRes.status}` };
    }
    const data = (await lightsRes.json()) as
      | Record<
          string,
          {
            name: string;
            type?: string;
            modelid?: string;
            state?: {
              on?: boolean;
              bri?: number;
              hue?: number;
              sat?: number;
              xy?: [number, number];
              ct?: number;
              colormode?: string;
              effect?: string;
              reachable?: boolean;
            };
            capabilities?: {
              control?: {
                colorgamuttype?: string;
                ct?: { min?: number; max?: number };
              };
            };
          }
        >
      | Array<{ error?: { description?: string } }>;

    if (Array.isArray(data)) {
      const msg = data[0]?.error?.description || 'Hue Bridge authorization error';
      return { entities: [], scenes: [], warning: `Philips Hue: ${msg}` };
    }

    const lightRoomMap = new Map<string, string>();
    const groupNames = new Map<string, string>();
    if (groupsRes?.ok) {
      const groups = (await groupsRes.json()) as Record<
        string,
        { name?: string; type?: string; lights?: string[] }
      >;
      if (groups && !Array.isArray(groups)) {
        for (const [gid, grp] of Object.entries(groups)) {
          if (grp.name) groupNames.set(gid, grp.name);
          if ((grp.type === 'Room' || grp.type === 'Zone') && grp.name && Array.isArray(grp.lights)) {
            for (const lid of grp.lights) {
              if (!lightRoomMap.has(lid)) lightRoomMap.set(lid, grp.name);
            }
          }
        }
      }
    }

    const scenes: HueScene[] = [];
    if (scenesRes?.ok) {
      const rawScenes = (await scenesRes.json()) as Record<
        string,
        { name?: string; type?: string; group?: string; lights?: string[] }
      >;
      if (rawScenes && !Array.isArray(rawScenes)) {
        for (const [sid, sc] of Object.entries(rawScenes)) {
          if (!sc.name) continue;
          scenes.push({
            id: sid,
            name: sc.name,
            groupId: sc.group,
            room: sc.group ? groupNames.get(sc.group) : undefined,
            lights: sc.lights,
            type: sc.type,
          });
        }
      }
    }

    const now = new Date().toISOString();
    const entities: SmartHomeEntity[] = Object.entries(data).map(([lightId, light]) => {
      const tLower = (light.type ?? '').toLowerCase();
      // "Color temperature light" is a white-spectrum lamp, only "Color light" / "Extended color light" show colours
      const supportsColor =
        Boolean(light.state?.xy) || tLower === 'color light' || tLower.includes('extended color');
      const supportsColorTemp =
        typeof light.state?.ct === 'number' ||
        tLower.includes('temperature') ||
        tLower.includes('ambiance') ||
        tLower.includes('extended');
      const colorTempK =
        typeof light.state?.ct === 'number' && light.state.ct > 0
          ? Math.round(1_000_000 / light.state.ct)
          : undefined;
      const hexColor = Array.isArray(light.state?.xy)
        ? hueXyToRgbHex(light.state.xy, light.state.bri ?? 254)
        : undefined;
      const ctRange = light.capabilities?.control?.ct;
      const minMirek = typeof ctRange?.min === 'number' && ctRange.min > 0 ? ctRange.min : DEFAULT_MIN_MIREK;
      const maxMirek = typeof ctRange?.max === 'number' && ctRange.max > minMirek ? ctRange.max : DEFAULT_MAX_MIREK;
      const supportsEffect = typeof light.state?.effect === 'string';
      const capabilities = [
        typeof light.state?.bri === 'number' ? 'Dimming' : 'OnOff',
        ...(supportsColor ? ['Color'] : []),
        ...(supportsColorTemp ? ['ColorTemp'] : []),
        ...(supportsEffect ? ['Effect'] : []),
      ].join(',');

      return {
        id: `hue-${lightId}`,
        entityId: lightId,
        name: light.name,
        source: 'hue',
        domain: 'light',
        room: lightRoomMap.get(lightId) || 'Philips Hue',
        state: light.state?.on ? 'on' : 'off',
        numericValue:
          typeof light.state?.bri === 'number'
            ? Math.max(light.state?.on ? 1 : 0, Math.round((light.state.bri / 254) * 100))
            : undefined,
        unit: typeof light.state?.bri === 'number' ? '%' : undefined,
        attributes: {
          model: light.modelid ?? null,
          type: light.type ?? null,
          reachable: light.state?.reachable ?? true,
          supportsColor,
          supportsColorTemp,
          supportsEffect,
          capabilities,
          gamut: parseGamut(light.capabilities?.control?.colorgamuttype),
          ...(hexColor ? { hexColor, colorHex: hexColor } : {}),
          ...(supportsColorTemp
            ? {
                minMirek,
                maxMirek,
                minKelvin: mirekToKelvin(maxMirek),
                maxKelvin: mirekToKelvin(minMirek),
              }
            : {}),
          ...(colorTempK && typeof light.state?.ct === 'number'
            ? { colorTempK, colorTemp: `${colorTempK}K`, colorTempMirek: light.state.ct }
            : {}),
          ...(supportsEffect ? { effect: light.state?.effect ?? 'none' } : {}),
        },
        deviceIp: settings.hue.bridgeIp.trim(),
        controllable: true,
        lastUpdated: now,
      };
    });

    // Also include battery-powered Hue switches & sensors for Maintenance / Battery tracking
    if (sensorsRes?.ok) {
      const rawSensors = (await sensorsRes.json()) as Record<
        string,
        {
          name?: string;
          type?: string;
          modelid?: string;
          uniqueid?: string;
          config?: { battery?: number; reachable?: boolean; on?: boolean };
        }
      >;
      const seenUniquePrefix = new Set<string>();
      for (const [sid, sensor] of Object.entries(rawSensors ?? {})) {
        if (!sensor?.name || typeof sensor.config?.battery !== 'number') continue;
        const macPrefix = sensor.uniqueid ? sensor.uniqueid.split('-')[0] : sid;
        if (seenUniquePrefix.has(macPrefix)) continue;
        seenUniquePrefix.add(macPrefix);
        entities.push({
          id: `hue-sensor-${sid}`,
          entityId: `sensor-${sid}`,
          name: sensor.name,
          source: 'hue',
          domain: 'sensor',
          room: 'Philips Hue',
          state: sensor.config.reachable === false ? 'unavailable' : `${sensor.config.battery}%`,
          numericValue: sensor.config.battery,
          unit: '%',
          attributes: {
            model: sensor.modelid ?? null,
            type: sensor.type ?? 'Hue Sensor',
            batteryLevel: sensor.config.battery,
            batteryKey: `hue:${macPrefix}`,
            reachable: sensor.config.reachable ?? true,
          },
          deviceIp: settings.hue.bridgeIp.trim(),
          controllable: false,
          lastUpdated: now,
        });
      }
    }

    return { entities, scenes: scenes.slice(0, 40) };
  } catch (err) {
    return {
      entities: [],
      scenes: [],
      warning: `Philips Hue unreachable: ${err instanceof Error ? err.message : 'unknown error'}`,
    };
  }
}

export interface HueLightLiveState {
  on: boolean;
  brightness?: number;
  hexColor?: string;
  colorTempK?: number;
  colorTempMirek?: number;
  effect?: string;
  reachable: boolean;
}

/**
 * Lightweight single-request live state fetch for all Philips Hue lights (~15ms on LAN).
 * Used by both the CLIP v2 EventStream trigger and the fast background state poller.
 */
export async function fetchHueLightsStateOnly(
  settings: IntegrationSettings
): Promise<Map<string, HueLightLiveState> | null> {
  if (!settings.hue.enabled || !settings.hue.bridgeIp?.trim() || !settings.hue.apiKey?.trim()) {
    return null;
  }
  const url = `http://${settings.hue.bridgeIp.trim()}/api/${settings.hue.apiKey.trim()}/lights`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2500);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) return null;
    const data = (await res.json()) as
      | Record<
          string,
          {
            state?: {
              on?: boolean;
              bri?: number;
              xy?: [number, number];
              ct?: number;
              effect?: string;
              reachable?: boolean;
            };
          }
        >
      | Array<{ error?: { description?: string } }>;
    if (!data || Array.isArray(data)) return null;

    const map = new Map<string, HueLightLiveState>();
    for (const [lightId, light] of Object.entries(data)) {
      const st = light.state;
      if (!st) continue;
      const on = Boolean(st.on);
      const brightness =
        typeof st.bri === 'number'
          ? Math.max(on ? 1 : 0, Math.round((st.bri / 254) * 100))
          : undefined;
      const colorTempK =
        typeof st.ct === 'number' && st.ct > 0 ? Math.round(1_000_000 / st.ct) : undefined;
      const hexColor = Array.isArray(st.xy) ? hueXyToRgbHex(st.xy, st.bri ?? 254) : undefined;
      map.set(lightId, {
        on,
        brightness,
        hexColor,
        colorTempK,
        colorTempMirek: typeof st.ct === 'number' && st.ct > 0 ? st.ct : undefined,
        effect: typeof st.effect === 'string' ? st.effect : undefined,
        reachable: st.reachable ?? true,
      });
    }
    return map;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Subscribe to the Philips Hue Bridge CLIP v2 real-time SSE EventStream
 * (https://<bridgeIp>/eventstream/clip/v2) so wall switches, Hue app toggles,
 * scenes, and motion sensors propagate to OneHome in < 200ms.
 */
export function startHueEventStream(
  bridgeIp: string,
  apiKey: string,
  onLightEvent: () => void
): () => void {
  let stopped = false;
  let activeReq: ReturnType<typeof https.request> | null = null;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let backoffMs = 5000;

  const scheduleReconnect = () => {
    if (stopped || reconnectTimer) return;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      connect();
    }, backoffMs);
    backoffMs = Math.min(30000, Math.round(backoffMs * 1.5));
  };

  const connect = () => {
    if (stopped) return;
    try {
      const req = https.request(
        {
          hostname: bridgeIp.trim(),
          port: 443,
          path: '/eventstream/clip/v2',
          method: 'GET',
          rejectUnauthorized: false,
          headers: {
            'hue-application-key': apiKey.trim(),
            Accept: 'text/event-stream',
            'Cache-Control': 'no-cache',
            Connection: 'keep-alive',
          },
        },
        (res) => {
          if (res.statusCode !== 200) {
            res.resume();
            scheduleReconnect();
            return;
          }
          backoffMs = 5000;
          let buf = '';
          res.setEncoding('utf8');
          res.on('data', (chunk: string) => {
            if (stopped) return;
            buf += chunk.replace(/\r\n/g, '\n');
            if (buf.length > 262_144) buf = buf.slice(-65_536);
            const parts = buf.split('\n\n');
            buf = parts.pop() ?? '';
            for (const part of parts) {
              if (
                part.includes('"light"') ||
                part.includes('"grouped_light"') ||
                part.includes('"zigbee_connectivity"') ||
                part.includes('"on"') ||
                part.includes('"dimming"')
              ) {
                onLightEvent();
              }
            }
          });
          res.on('end', scheduleReconnect);
          res.on('error', scheduleReconnect);
        }
      );
      req.on('error', scheduleReconnect);
      req.end();
      activeReq = req;
    } catch {
      scheduleReconnect();
    }
  };

  connect();

  return () => {
    stopped = true;
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    if (activeReq) {
      try {
        activeReq.destroy();
      } catch {
        // ignore
      }
      activeReq = null;
    }
  };
}

export async function activateHueScene(
  sceneId: string,
  groupId: string | undefined,
  settings: IntegrationSettings
): Promise<{ ok: boolean; error?: string }> {
  if (!settings.hue.bridgeIp || !settings.hue.apiKey) {
    return { ok: false, error: 'Philips Hue is not paired.' };
  }
  const gid = groupId || '0';
  try {
    const res = await fetch(
      `http://${settings.hue.bridgeIp.trim()}/api/${settings.hue.apiKey.trim()}/groups/${encodeURIComponent(gid)}/action`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scene: sceneId }),
      }
    );
    if (!res.ok) return { ok: false, error: `Hue Bridge returned HTTP ${res.status}` };
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Failed to activate Hue scene' };
  }
}

export async function probeConfiguredServices(settings: IntegrationSettings): Promise<WebService[]> {
  const candidates: Array<{ id: string; name: string; url: string; kind: WebService['kind']; tags: string[] }> = [
    ...settings.customServices,
  ];

  if (isHomeAssistantConfigured(settings)) {
    candidates.push({
      id: 'cfg-ha',
      name: 'Home Assistant',
      url: settings.homeAssistant.url.trim(),
      kind: 'dashboard',
      tags: ['smarthome', 'configured'],
    });
  }
  if (settings.fritzBox.enabled && settings.fritzBox.url) {
    candidates.push({
      id: 'cfg-fritz',
      name: 'FRITZ!Box Router',
      url: settings.fritzBox.url,
      kind: 'router',
      tags: ['router', 'configured'],
    });
  }
  if (settings.zigbee2mqtt.enabled && settings.zigbee2mqtt.url) {
    candidates.push({
      id: 'cfg-z2m',
      name: 'Zigbee2MQTT',
      url: settings.zigbee2mqtt.url,
      kind: 'smarthome',
      tags: ['zigbee', 'mqtt', 'configured'],
    });
  }

  const now = new Date().toISOString();
  const out: WebService[] = [];

  await Promise.all(
    candidates.map(async (item) => {
      try {
        const parsed = new URL(item.url);
        const start = performance.now();
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 1600);
        let status: WebService['status'] = 'down';
        let httpStatus: number | undefined;
        let responseTimeMs: number | undefined;
        try {
          const res = await fetch(item.url, { signal: controller.signal });
          httpStatus = res.status;
          responseTimeMs = Math.max(1, Math.round(performance.now() - start));
          status = res.status === 401 || res.status === 403 ? 'auth_required' : 'up';
        } catch {
          status = 'down';
        } finally {
          clearTimeout(timer);
        }

        out.push({
          id: item.id,
          name: item.name,
          url: item.url,
          ip: parsed.hostname,
          port: parsed.port ? Number(parsed.port) : parsed.protocol === 'https:' ? 443 : 80,
          protocol: parsed.protocol === 'https:' ? 'https' : 'http',
          kind: item.kind,
          appSignature: item.name,
          status,
          httpStatus,
          responseTimeMs,
          tags: item.tags,
          lastChecked: now,
        });
      } catch {
        // ignore invalid URLs
      }
    })
  );

  return out;
}

/** How many single lamp commands go to the bridge at once. */
const HUE_PARALLEL_LIGHT_COMMANDS = 4;

/**
 * Dim all lamps of a scene. A GroupScene covers exactly its room or zone, so one group command does it;
 * other scenes name their lamps one by one.
 */
export async function setHueSceneBrightness(
  scene: HueScene,
  lightIds: string[],
  percent: number,
  settings: IntegrationSettings
): Promise<{ ok: boolean; lightIds: string[]; error?: string }> {
  const bridgeIp = settings.hue.bridgeIp?.trim();
  const apiKey = settings.hue.apiKey?.trim();
  if (!settings.hue.enabled || !bridgeIp || !apiKey) {
    return { ok: false, lightIds: [], error: 'Philips Hue is not configured' };
  }

  const base = `http://${bridgeIp}/api/${apiKey}`;
  const body = JSON.stringify({ on: true, bri: Math.max(1, Math.min(254, Math.round((percent / 100) * 254))) });
  const put = async (path: string): Promise<string | null> => {
    try {
      const res = await fetch(`${base}${path}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body,
        signal: AbortSignal.timeout(3000),
      });
      if (!res.ok) return `Hue bridge returned HTTP ${res.status}`;
      const json = (await res.json().catch(() => null)) as Array<{ error?: { description?: string } }> | null;
      if (Array.isArray(json) && json.length > 0 && json.every((entry) => Boolean(entry.error))) {
        return json[0].error?.description || 'Hue command rejected';
      }
      return null;
    } catch (err) {
      return err instanceof Error ? err.message : 'Request failed';
    }
  };

  if (scene.type === 'GroupScene' && scene.groupId) {
    const error = await put(`/groups/${encodeURIComponent(scene.groupId)}/action`);
    return error ? { ok: false, lightIds: [], error } : { ok: true, lightIds };
  }

  const reached: string[] = [];
  let firstError = '';
  for (let i = 0; i < lightIds.length; i += HUE_PARALLEL_LIGHT_COMMANDS) {
    await Promise.all(
      lightIds.slice(i, i + HUE_PARALLEL_LIGHT_COMMANDS).map(async (lightId) => {
        const error = await put(`/lights/${encodeURIComponent(lightId)}/state`);
        if (error) firstError ||= error;
        else reached.push(lightId);
      })
    );
  }
  return reached.length > 0
    ? { ok: true, lightIds: reached }
    : { ok: false, lightIds: [], error: firstError || 'No lamp reached' };
}

export async function executeSmartHomeAction(
  entity: SmartHomeEntity,
  req: SmartHomeActionRequest,
  settings: IntegrationSettings
): Promise<{ ok: boolean; newState?: string; newNumericValue?: number; error?: string }> {
  const isTurnOn = req.action === 'turn_on' || (req.action === 'toggle' && entity.state !== 'on');
  const nextState =
    req.action === 'set_brightness'
      ? (req.value ?? 0) > 0
        ? 'on'
        : 'off'
      : req.action === 'set_position'
        ? (req.value ?? 0) > 0
          ? 'open'
          : 'closed'
        : req.action === 'set_temperature'
          ? 'heat'
          : isTurnOn
            ? 'on'
            : 'off';

  if (entity.source === 'home_assistant' && entity.entityId && settings.homeAssistant.url && settings.homeAssistant.token) {
    const domain = entity.entityId.split('.')[0];
    const baseUrl = settings.homeAssistant.url.replace(/\/+$/, '');
    let service = 'toggle';
    const payload: Record<string, unknown> = { entity_id: entity.entityId };

    if (req.action === 'turn_on') service = 'turn_on';
    else if (req.action === 'turn_off') service = 'turn_off';
    else if (req.action === 'set_brightness' && typeof req.value === 'number') {
      service = req.value > 0 ? 'turn_on' : 'turn_off';
      if (req.value > 0) payload.brightness_pct = req.value;
    } else if (req.action === 'set_temperature' && typeof req.value === 'number') {
      service = 'set_temperature';
      payload.temperature = req.value;
    } else if (req.action === 'set_position' && typeof req.value === 'number') {
      service = 'set_cover_position';
      payload.position = req.value;
    }

    try {
      const res = await fetch(`${baseUrl}/api/services/${domain}/${service}`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${settings.homeAssistant.token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      });
      if (!res.ok) return { ok: false, error: `Home Assistant returned HTTP ${res.status}` };
      return { ok: true, newState: nextState, newNumericValue: req.value };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Request failed' };
    }
  }

  if (entity.source === 'hue' && entity.entityId && settings.hue.bridgeIp && settings.hue.apiKey) {
    const body: Record<string, unknown> = {};
    let resolvedState = entity.state;
    if (req.action === 'set_color' && req.hexColor) {
      body.on = true;
      body.xy = rgbHexToHueXy(req.hexColor, parseGamut(entity.attributes.gamut) as HueGamut);
      resolvedState = 'on';
    } else if (
      req.action === 'set_color_temp' &&
      (typeof req.colorTempK === 'number' || typeof req.colorTempMirek === 'number')
    ) {
      const attrNum = (v: unknown) => (typeof v === 'number' ? v : undefined);
      const mirek = resolveMirek(req, {
        min: attrNum(entity.attributes.minMirek),
        max: attrNum(entity.attributes.maxMirek),
      });
      if (mirek === undefined) return { ok: false, error: 'Invalid colour temperature' };
      body.on = true;
      body.ct = mirek;
      resolvedState = 'on';
    } else if (req.action === 'set_effect' && req.effect) {
      if (!(HUE_EFFECTS as readonly string[]).includes(req.effect)) {
        return { ok: false, error: 'Unsupported Hue effect' };
      }
      body.on = true;
      body.effect = req.effect;
      resolvedState = 'on';
    } else if (req.action === 'activate_scene' && req.sceneId) {
      const scRes = await activateHueScene(req.sceneId, undefined, settings);
      return scRes.ok ? { ok: true, newState: 'on' } : scRes;
    } else if (req.action === 'set_brightness' && typeof req.value === 'number') {
      body.on = req.value > 0;
      if (req.value > 0) {
        body.bri = Math.max(1, Math.min(254, Math.round((req.value / 100) * 254)));
      }
      resolvedState = req.value > 0 ? 'on' : 'off';
    } else {
      body.on = nextState === 'on';
      resolvedState = nextState;
    }

    try {
      const res = await fetch(
        `http://${settings.hue.bridgeIp.trim()}/api/${settings.hue.apiKey.trim()}/lights/${entity.entityId}/state`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        }
      );
      if (!res.ok) return { ok: false, error: `Hue bridge returned HTTP ${res.status}` };
      try {
        const json = (await res.json()) as Array<{ error?: { description?: string } }>;
        if (Array.isArray(json) && json.length > 0 && json.every((entry) => Boolean(entry.error))) {
          return { ok: false, error: json[0].error?.description || 'Hue command rejected' };
        }
      } catch {
        // ignore JSON parse issues on empty body
      }
      return { ok: true, newState: resolvedState, newNumericValue: req.value };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Request failed' };
    }
  }

  if (entity.source === 'shelly' && entity.deviceIp) {
    try {
      const cmdGen2 = req.action === 'turn_on' ? 'Switch.Set?id=0&on=true' : req.action === 'turn_off' ? 'Switch.Set?id=0&on=false' : 'Switch.Toggle?id=0';
      const gen2 = await fetch(`http://${entity.deviceIp}/rpc/${cmdGen2}`);
      if (gen2.ok) return { ok: true, newState: nextState };
      const cmdGen1 = req.action === 'turn_on' ? 'on' : req.action === 'turn_off' ? 'off' : 'toggle';
      const gen1 = await fetch(`http://${entity.deviceIp}/relay/0?turn=${cmdGen1}`);
      if (gen1.ok) return { ok: true, newState: nextState };
      return { ok: false, error: 'Shelly endpoint rejected request' };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Request failed' };
    }
  }

  if (entity.source === 'bosch') {
    return executeBoschAction(entity, req, settings);
  }

  if (entity.source === 'tasmota' && entity.deviceIp) {
    try {
      const cmnd = req.action === 'turn_on' ? 'Power%20ON' : req.action === 'turn_off' ? 'Power%20OFF' : 'Power%20TOGGLE';
      const res = await fetch(`http://${entity.deviceIp}/cm?cmnd=${cmnd}`);
      if (!res.ok) return { ok: false, error: `Tasmota returned HTTP ${res.status}` };
      return { ok: true, newState: nextState };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Request failed' };
    }
  }

  return { ok: false, error: 'Live control not configured for this entity type' };
}
