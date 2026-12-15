/**
 * Which smart home devices are offline or have a battery. The integrations decide what "reachable" means;
 * one physical device can deliver several entities and counts once.
 */
import { batteryKeyOf, batteryPercent } from './battery.js';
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

/** Keeps one entity per physical device, the one `isBetter` prefers, under the device's name. */
function onePerDevice(
  entities: SmartHomeEntity[],
  isBetter: (candidate: SmartHomeEntity, current: SmartHomeEntity) => boolean
): SmartHomeEntity[] {
  const byDevice = new Map<string, SmartHomeEntity>();
  for (const entity of entities) {
    const key = batteryKeyOf(entity);
    const current = byDevice.get(key);
    if (!current || isBetter(entity, current)) byDevice.set(key, entity);
  }
  return [...byDevice.values()].map((entity) => ({ ...entity, name: deviceEntityName(entity) }));
}

const isMoreControllable = (candidate: SmartHomeEntity, current: SmartHomeEntity) =>
  candidate.controllable && !current.controllable;

/** One entry per offline device, represented by its controllable entity if it has one. */
export function unreachableDevices(entities: SmartHomeEntity[]): SmartHomeEntity[] {
  return onePerDevice(entities.filter(isUnreachable), isMoreControllable);
}

/** One entry per device with a battery, represented by the entity with the lowest level. */
export function deviceBatteries(entities: SmartHomeEntity[]): Array<{ entity: SmartHomeEntity; batteryPct: number }> {
  const level = (entity: SmartHomeEntity) => batteryPercent(entity) as number;
  return onePerDevice(
    entities.filter((entity) => batteryPercent(entity) !== null),
    (candidate, current) =>
      level(candidate) < level(current) ||
      (level(candidate) === level(current) && isMoreControllable(candidate, current))
  ).map((entity) => ({ entity, batteryPct: level(entity) }));
}
