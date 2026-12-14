/**
 * Which smart home devices are offline. The integrations decide what "reachable" means; one physical
 * device can deliver several entities and counts once.
 */
import { batteryKeyOf } from './battery.js';
import type { SmartHomeEntity } from './types.js';

const OFFLINE_STATES = ['unavailable', 'offline', 'unreachable', 'unknown'];

export function isUnreachable(entity: SmartHomeEntity): boolean {
  return (
    OFFLINE_STATES.includes(String(entity.state ?? '').toLowerCase()) ||
    entity.attributes.reachable === false ||
    entity.attributes.available === false
  );
}

/** Bosch appends the service to the names of read-only entities, which says nothing about the device. */
function deviceEntityName(entity: SmartHomeEntity): string {
  const service = entity.attributes.service;
  if (entity.source !== 'bosch' || typeof service !== 'string') return entity.name;
  const suffix = ` (${service.replace(/Level$/, '')})`;
  return entity.name.endsWith(suffix) ? entity.name.slice(0, -suffix.length) : entity.name;
}

/** One entry per offline device, represented by its controllable entity if it has one. */
export function unreachableDevices(entities: SmartHomeEntity[]): SmartHomeEntity[] {
  const byDevice = new Map<string, SmartHomeEntity>();
  for (const entity of entities) {
    if (!isUnreachable(entity)) continue;
    const key = batteryKeyOf(entity);
    const current = byDevice.get(key);
    if (!current || (entity.controllable && !current.controllable)) byDevice.set(key, entity);
  }
  return [...byDevice.values()].map((entity) => ({ ...entity, name: deviceEntityName(entity) }));
}
