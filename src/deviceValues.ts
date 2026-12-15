/** Extra readings a device reports (valve, window, humidity, power, shutter …) as short badges. */
import type { SmartHomeEntity } from '@shared/types';

export type BadgeTone = 'neutral' | 'warn' | 'info';

export interface ValueBadge {
  key: string;
  label: string;
  tone: BadgeTone;
}

const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);

export function deviceValueBadges(entity: SmartHomeEntity, lang: 'de' | 'en'): ValueBadge[] {
  const a = entity.attributes ?? {};
  const de = lang === 'de';
  const out: ValueBadge[] = [];

  if (entity.domain === 'climate') {
    const valve = num(a.valvePosition);
    if (valve !== undefined) out.push({ key: 'valve', label: `${de ? 'Ventil' : 'Valve'} ${Math.round(valve)} %`, tone: 'neutral' });
    if (a.windowOpen === true) out.push({ key: 'window', label: de ? 'Fenster offen' : 'Window open', tone: 'warn' });
    const humidity = num(a.humidity);
    if (humidity !== undefined) out.push({ key: 'humidity', label: `${de ? 'Feuchte' : 'Humidity'} ${Math.round(humidity)} %`, tone: 'info' });
    if (a.childLock === true) out.push({ key: 'childLock', label: de ? 'Kindersicherung' : 'Child lock', tone: 'neutral' });
  }

  const watts = num(a.powerWatts) ?? num(a.powerW);
  if (entity.domain !== 'energy' && watts !== undefined) {
    out.push({ key: 'power', label: `${watts.toLocaleString(de ? 'de-DE' : 'en-US', { maximumFractionDigits: 1 })} W`, tone: 'info' });
  }
  const kwh = num(a.energyKwh);
  if (entity.domain !== 'energy' && kwh !== undefined) {
    out.push({ key: 'energy', label: `${kwh.toLocaleString(de ? 'de-DE' : 'en-US', { maximumFractionDigits: 2 })} kWh`, tone: 'neutral' });
  }

  if (entity.domain === 'cover') {
    const level = num(a.shutterLevel) ?? entity.numericValue;
    if (level !== undefined) out.push({ key: 'shutter', label: `${de ? 'Behang' : 'Shutter'} ${Math.round(level)} %`, tone: 'neutral' });
  }

  if (entity.domain === 'binary_sensor') {
    if (a.contact === 'OPEN') out.push({ key: 'contact', label: de ? 'Offen' : 'Open', tone: 'warn' });
    else if (a.contact === 'CLOSED') out.push({ key: 'contact', label: de ? 'Geschlossen' : 'Closed', tone: 'neutral' });
    if (a.motion === true) out.push({ key: 'motion', label: de ? 'Bewegung' : 'Motion', tone: 'warn' });
    const lux = num(a.lux);
    if (lux !== undefined) out.push({ key: 'lux', label: `${lux} lx`, tone: 'info' });
    if (typeof a.alarmState === 'string' && a.alarmState !== 'IDLE_OFF') {
      out.push({ key: 'alarm', label: a.alarmState === 'ALARM' ? (de ? 'Alarm' : 'Alarm') : a.alarmState, tone: a.alarmState === 'ALARM' ? 'warn' : 'neutral' });
    }
  }
  return out;
}
