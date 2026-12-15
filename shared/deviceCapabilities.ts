/**
 * What a Smart Home device can do, as the integrations report it. Hue stores its own list in
 * `attributes.capabilities`; for Bosch (one entity per service) and others it is derived here, so the
 * admin diagnosis and the server agree.
 */
import type { SmartHomeEntity } from './types.js';

export type DeviceCapability =
  | 'OnOff'
  | 'Dimming'
  | 'Color'
  | 'ColorTemp'
  | 'Effect'
  | 'Thermostat'
  | 'Valve'
  | 'WindowContact'
  | 'Humidity'
  | 'ChildLock'
  | 'PowerMeter'
  | 'Shutter'
  | 'Motion'
  | 'Smoke'
  | 'Temperature'
  | 'Battery';

const has = (v: unknown) => v !== undefined && v !== null && v !== '';

/** Capabilities of one entity; stable order, no duplicates. */
export function deriveCapabilities(entity: Pick<SmartHomeEntity, 'domain' | 'source' | 'attributes' | 'controllable'>): DeviceCapability[] {
  const a = entity.attributes ?? {};
  const out = new Set<DeviceCapability>();

  if (typeof a.capabilities === 'string' && a.capabilities) {
    for (const c of a.capabilities.split(',')) if (c.trim()) out.add(c.trim() as DeviceCapability);
    return [...out];
  }

  switch (entity.domain) {
    case 'light':
      out.add(entity.source === 'bosch' && a.service === 'MultiLevelSwitch' ? 'Dimming' : 'OnOff');
      if (a.supportsColor === true) out.add('Color');
      if (a.supportsColorTemp === true) out.add('ColorTemp');
      break;
    case 'switch':
      out.add('OnOff');
      break;
    case 'climate':
      out.add('Thermostat');
      if (has(a.valvePosition) || has(a.valve)) out.add('Valve');
      if (typeof a.windowOpen === 'boolean') out.add('WindowContact');
      if (has(a.humidity)) out.add('Humidity');
      if (typeof a.childLock === 'boolean') out.add('ChildLock');
      break;
    case 'cover':
      out.add('Shutter');
      break;
    case 'energy':
      out.add('PowerMeter');
      break;
    case 'binary_sensor':
      if (a.service === 'ShutterContact') out.add('WindowContact');
      else if (a.service === 'LatestMotion') out.add('Motion');
      else if (a.service === 'SmokeDetectionSystem' || a.service === 'Alarm') out.add('Smoke');
      break;
    case 'sensor':
      out.add(a.service === 'HumidityLevel' ? 'Humidity' : 'Temperature');
      break;
    default:
      break;
  }
  if (has(a.powerWatts) || has(a.powerW)) out.add('PowerMeter');
  if (has(a.shutterLevel)) out.add('Shutter');
  if (has(a.batteryLevel)) out.add('Battery');
  return [...out];
}

export interface DiagnosedDevice {
  key: string;
  name: string;
  source: SmartHomeEntity['source'];
  room: string;
  capabilities: DeviceCapability[];
  reachable: boolean;
  battery?: number;
  entityIds: string[];
}

/** Physical device behind an entity: Bosch entities of one device (`<device>::<service>`) are one row. */
export function physicalDeviceKey(entity: Pick<SmartHomeEntity, 'id' | 'source' | 'entityId' | 'attributes'>): string {
  if (entity.source === 'bosch' && entity.entityId?.includes('::')) return `bosch:${entity.entityId.split('::')[0]}`;
  return entity.id;
}

/** One row per physical device with the union of its capabilities, for the admin diagnosis list. */
export function diagnoseDevices(entities: SmartHomeEntity[]): DiagnosedDevice[] {
  const rows = new Map<string, DiagnosedDevice>();
  for (const e of entities) {
    if (e.domain === 'hub' || e.domain === 'camera') continue;
    const key = physicalDeviceKey(e);
    const caps = deriveCapabilities(e);
    const battery = typeof e.attributes.batteryLevel === 'number' ? e.attributes.batteryLevel : undefined;
    const reachable = e.attributes.reachable !== false && e.state !== 'unavailable';
    const row = rows.get(key);
    if (!row) {
      rows.set(key, {
        key,
        name: e.name.replace(/\s*\([^)]*\)\s*$/, ''),
        source: e.source,
        room: e.room,
        capabilities: caps,
        reachable,
        battery,
        entityIds: [e.id],
      });
      continue;
    }
    for (const c of caps) if (!row.capabilities.includes(c)) row.capabilities.push(c);
    row.reachable = row.reachable && reachable;
    if (battery !== undefined) row.battery = row.battery === undefined ? battery : Math.min(row.battery, battery);
    row.entityIds.push(e.id);
  }
  return [...rows.values()].sort(
    (a, b) => a.source.localeCompare(b.source) || a.room.localeCompare(b.room, 'de') || a.name.localeCompare(b.name, 'de')
  );
}
