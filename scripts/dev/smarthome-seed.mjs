// Writes realistic Smart Home test data (Hue + Bosch) for isolated test instances.
// Usage: node scripts/dev/smarthome-seed.mjs <target-file.json>
// The server reads it through ONEHOME_SEED_SMARTHOME_FILE (server/lib/seedSmartHome.ts) and simulates
// commands for these devices. Test instances only.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

const target = process.argv[2];
if (!target) {
  console.error('Usage: node scripts/dev/smarthome-seed.mjs <target-file.json>');
  process.exit(1);
}

const now = new Date().toISOString();
const smartHome = [];
const hueScenes = [];
let hueNo = 0;
let sceneNo = 0;

/**
 * A Hue lamp in a room (`room` = the group name Hue reports; 'Philips Hue' = no group).
 * kind: 'dimmer' | 'white' (tunable white) | 'color' (colour + white spectrum) | 'rgb' (colour only)
 */
function lamp(room, name, on = true, brightness = 60, kind = 'dimmer') {
  hueNo += 1;
  const supportsColor = kind === 'color' || kind === 'rgb';
  const supportsColorTemp = kind === 'white' || kind === 'color';
  const capabilities = ['Dimming', ...(supportsColor ? ['Color'] : []), ...(supportsColorTemp ? ['ColorTemp'] : [])].join(',');
  smartHome.push({
    id: `hue-${hueNo}`,
    entityId: String(hueNo),
    name,
    source: 'hue',
    domain: 'light',
    room,
    state: on ? 'on' : 'off',
    numericValue: brightness,
    unit: '%',
    attributes: {
      reachable: true,
      model: kind === 'dimmer' ? 'LWB010' : kind === 'white' ? 'LTW013' : 'LCT015',
      supportsColor,
      supportsColorTemp,
      supportsEffect: supportsColor,
      capabilities,
      gamut: 'C',
      ...(supportsColor ? { hexColor: ['#ff7b3b', '#818cf8', '#34d399'][hueNo % 3], effect: 'none' } : {}),
      ...(supportsColorTemp
        ? { minMirek: 153, maxMirek: 500, minKelvin: 2000, maxKelvin: 6536, colorTempK: 2700, colorTempMirek: 370 }
        : {}),
    },
    controllable: true,
    lastUpdated: now,
  });
  return String(hueNo);
}

function scenes(room, groupId, names, lights) {
  for (const name of names) {
    sceneNo += 1;
    hueScenes.push({ id: `sc-${sceneNo}`, name, room, groupId, lights, type: 'GroupScene' });
  }
}

/** A Bosch room thermostat; Bosch names the virtual device "-RoomClimateControl-". */
function thermostat(id, room, target, current, extra = {}, mode = 'AUTOMATIC', name = '-RoomClimateControl-') {
  smartHome.push({
    id: `bosch-${id}`,
    entityId: `${id}::RoomClimateControl`,
    name,
    source: 'bosch',
    domain: 'climate',
    room,
    state: 'heat',
    numericValue: target,
    unit: '°C',
    attributes: {
      service: 'RoomClimateControl',
      operationMode: mode,
      mode,
      currentTemperature: current,
      temperature: current,
      targetTemperature: target,
      reachable: true,
      batteryLevel: 78,
      batteryKey: `bosch:${id}`,
      ...extra,
    },
    controllable: true,
    lastUpdated: now,
  });
}

function contact(id, room, name, open) {
  smartHome.push({
    id: `bosch-${id}`,
    entityId: `${id}::ShutterContact`,
    name,
    source: 'bosch',
    domain: 'binary_sensor',
    room,
    state: open ? 'open' : 'closed',
    attributes: {
      service: 'ShutterContact',
      contact: open ? 'OPEN' : 'CLOSED',
      windowOpen: open,
      reachable: true,
      batteryLevel: 91,
      batteryKey: `bosch:${id}`,
    },
    controllable: false,
    lastUpdated: now,
  });
}

/** Bosch smart plug with power measurement. */
function plug(id, room, name, on, watts, kwh) {
  smartHome.push({
    id: `bosch-${id}`,
    entityId: `${id}::PowerSwitch`,
    name,
    source: 'bosch',
    domain: 'switch',
    room,
    state: on ? 'on' : 'off',
    attributes: { service: 'PowerSwitch', reachable: true, powerWatts: watts, powerW: watts, energyKwh: kwh },
    controllable: true,
    lastUpdated: now,
  });
}

function shutter(id, room, name, level) {
  smartHome.push({
    id: `bosch-${id}`,
    entityId: `${id}::ShutterControl`,
    name,
    source: 'bosch',
    domain: 'cover',
    room,
    state: level > 0 ? 'open' : 'closed',
    numericValue: level,
    unit: '%',
    attributes: { service: 'ShutterControl', shutterLevel: level, reachable: true },
    controllable: true,
    lastUpdated: now,
  });
}

// Wohnzimmer: tunable white lamps, a colour lamp, a plug with power measurement, a shutter, a contact
const wz = [
  lamp('Wohnzimmer', 'Stehlampe', true, 70, 'white'),
  lamp('Wohnzimmer', 'Deckenlampe', true, 70, 'white'),
  lamp('Wohnzimmer', 'TV-Hintergrund', false, 30, 'color'),
];
scenes('Wohnzimmer', '1', ['Entspannen', 'Lesen', 'Konzentrieren', 'Energie tanken', 'Filmabend'], wz);
thermostat('wz', 'Wohnzimmer', 21, 20.4, { valvePosition: 22, valve: '22%', humidity: 48, windowOpen: false });
contact('wz-fenster', 'Wohnzimmer', 'Fensterkontakt Terrasse', false);
plug('wz-stecker', 'Wohnzimmer', 'Zwischenstecker Fernseher', true, 84.3, 12.4);
shutter('wz-rollo', 'Wohnzimmer', 'Rollladen Terrasse', 60);

// Küche: plain dimmers
const kue = [lamp('Küche', 'Küchenlampe', true, 100), lamp('Küche', 'Arbeitsplatte', false, 80)];
scenes('Küche', '2', ['Hell', 'Kochen', 'Abendessen'], kue);
thermostat('kue', 'Küche', 20, 20.9, { valvePosition: 0, valve: '0%', humidity: 55, windowOpen: false });

// Schlafzimmer
const sz = [lamp('Schlafzimmer', 'Nachttisch links', false, 20, 'white'), lamp('Schlafzimmer', 'Nachttisch rechts', false, 20, 'white')];
scenes('Schlafzimmer', '3', ['Gemütlich', 'Nachtlicht'], sz);
thermostat('sz', 'Schlafzimmer', 18, 18.6, { valvePosition: 5, valve: '5%', windowOpen: false }, 'MANUAL');

// Same room, two spellings: Hue says "Kinderzimmer Max & Ben", Bosch says "Kinderzimmer Max Ben"
const mb = [lamp('Kinderzimmer Max & Ben', 'Deckenlampe Max & Ben', true, 55, 'color'), lamp('Kinderzimmer Max & Ben', 'Schreibtischlampe', false, 40, 'white')];
scenes('Kinderzimmer Max & Ben', '4', ['Spielen', 'Hausaufgaben', 'Nachtlicht'], mb);
thermostat('mb', 'Kinderzimmer Max Ben', 21, 19.8, { valvePosition: 64, valve: '64%', humidity: 52, windowOpen: true, childLock: true });
contact('mb-fenster', 'Kinderzimmer Max Ben', 'Fensterkontakt Max Ben', true);

// Many scenes and RGB lamps: scenes must not grow the card by rows
const flo = [
  lamp('Kinderzimmer Flo', 'Deckenlampe Flo', true, 50, 'color'),
  lamp('Kinderzimmer Flo', 'Lichterkette Flo', true, 35, 'rgb'),
  lamp('Kinderzimmer Flo', 'Leseleuchte Flo', false, 60, 'color'),
];
scenes(
  'Kinderzimmer Flo',
  '5',
  ['Entspannen', 'Lesen', 'Spielen', 'Konzentrieren', 'Nachtlicht', 'Sternenhimmel', 'Regenbogen', 'Sonnenaufgang', 'Sonnenuntergang', 'Disco', 'Gemütlich', 'Hausaufgaben', 'Aufwachen'],
  flo
);
thermostat('flo', 'Kinderzimmer Flo', 21, 20.2, { valvePosition: 31, valve: '31%', humidity: 50, windowOpen: false });

// Bad: heating only
thermostat('bad', 'Bad', 23, 22.1, { valvePosition: 80, valve: '80%', humidity: 71, windowOpen: false });

// Not assigned to any room: the admin center can place them
lamp('Philips Hue', 'Gartenlampe (ohne Raum)', false, 100, 'color');
contact('ohne-raum', 'Bosch Smart Home', 'Fensterkontakt (ohne Raum)', false);
plug('ohne-raum-stecker', 'Bosch Smart Home', 'Zwischenstecker (ohne Raum)', false, 0, 3.1);

mkdirSync(dirname(target), { recursive: true });
writeFileSync(target, JSON.stringify({ smartHome, hueScenes }, null, 2), 'utf8');
console.log(`Seed written: ${target} (${smartHome.length} entities, ${hueScenes.length} scenes)`);
