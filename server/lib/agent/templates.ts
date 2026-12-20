/**
 * Deterministic German answers. They are the stage-1 replies and the fallback when a model times out,
 * fails or is rate limited (HTTP 429): the agent never answers with nothing.
 */

export interface BriefingFacts {
  /** "Sonntag, 20. Dezember" */
  dayLabel: string;
  weather?: { tempNow: number; min: number; max: number; condition: string; precipProb: number; unit: string };
  events: Array<{ time: string; title: string }>;
  tasks: Array<{ title: string }>;
  transit?: { delays: Array<{ line: string; direction: string; delayMinutes: number; cancelled: boolean }>; alertCount: number };
  shopping?: { openCount: number; sample: string[] };
}

const list = (items: string[]): string => {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} und ${items[items.length - 1]}`;
};

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

/** The briefing as plain sentences (no markdown, no links), fully from the facts. */
export function briefingTemplate(f: BriefingFacts): string {
  const parts: string[] = [`Heute ist ${f.dayLabel}.`];

  if (f.weather) {
    const w = f.weather;
    const rain = w.precipProb >= 40 ? `, Regenwahrscheinlichkeit ${Math.round(w.precipProb)} Prozent` : '';
    parts.push(
      `Das Wetter: ${w.condition}, aktuell ${Math.round(w.tempNow)} Grad, heute zwischen ${Math.round(w.min)} und ${Math.round(w.max)} Grad${rain}.`
    );
  }

  if (f.events.length === 0) {
    parts.push('Es stehen keine Termine an.');
  } else {
    const shown = f.events.slice(0, 4).map((e) => (e.time ? `${e.time} ${e.title}` : e.title));
    const more = f.events.length - shown.length;
    parts.push(
      `${f.events.length === 1 ? 'Ein Termin' : `${f.events.length} Termine`}: ${list(shown)}${more > 0 ? ` und ${more} ${plural(more, 'weiterer', 'weitere')}` : ''}.`
    );
  }

  if (f.tasks.length > 0) {
    const shown = f.tasks.slice(0, 3).map((t) => t.title);
    const more = f.tasks.length - shown.length;
    parts.push(`Heute fällig: ${list(shown)}${more > 0 ? ` und ${more} weitere` : ''}.`);
  }

  if (f.transit) {
    const bad = f.transit.delays.slice(0, 2).map((d) =>
      d.cancelled ? `${d.line} nach ${d.direction} fällt aus` : `${d.line} nach ${d.direction} ${d.delayMinutes} Minuten später`
    );
    if (bad.length > 0) parts.push(`Beim Nahverkehr: ${list(bad)}.`);
  }

  if (f.shopping && f.shopping.openCount > 0) {
    parts.push(`Auf der Einkaufsliste ${plural(f.shopping.openCount, 'steht', 'stehen')} ${f.shopping.openCount}: ${list(f.shopping.sample)}.`);
  }
  return parts.join(' ');
}

export interface TransitLine {
  line: string;
  direction: string;
  time: string;
  delayMinutes: number;
  cancelled: boolean;
}

export function transitTemplate(stopName: string, rows: TransitLine[], line: string | null): string {
  if (rows.length === 0) {
    return line ? `Für ${line} habe ich an ${stopName} keine Abfahrten gefunden.` : `An ${stopName} habe ich keine Abfahrten gefunden.`;
  }
  const phrases = rows.slice(0, 3).map((r) => {
    if (r.cancelled) return `${r.line} nach ${r.direction} um ${r.time} fällt aus`;
    if (r.delayMinutes >= 1) return `${r.line} nach ${r.direction} um ${r.time}, ${r.delayMinutes} ${plural(r.delayMinutes, 'Minute', 'Minuten')} später`;
    return `${r.line} nach ${r.direction} um ${r.time}, pünktlich`;
  });
  return `An ${stopName}: ${list(phrases)}.`;
}

export const reply = {
  lightDone: (room: string | null, on: boolean | undefined, brightness: number | undefined, count: number) => {
    const where = room ? ` ${room}` : '';
    if (brightness !== undefined) return `Licht${where} auf ${brightness} Prozent gestellt (${count} ${plural(count, 'Lampe', 'Lampen')}).`;
    return `Licht${where} ${on ? 'an' : 'aus'} (${count} ${plural(count, 'Lampe', 'Lampen')}).`;
  },
  heatingDone: (room: string | null, temperature: number, count: number) =>
    `Heizung${room ? ` ${room}` : ''} auf ${String(temperature).replace('.', ',')} Grad gestellt (${count} ${plural(count, 'Thermostat', 'Thermostate')}).`,
  heatingOutOfRange: (t: number) => `${String(t).replace('.', ',')} Grad stelle ich nicht ein. Erlaubt sind 5 bis 30 Grad.`,
  askRoom: (rooms: string[]) =>
    rooms.length > 0 ? `Für welchen Raum? Zur Auswahl: ${list(rooms.slice(0, 6))}. Oder sag „alle“.` : 'Für welchen Raum?',
  noRoomMatch: (room: string) => `Den Raum „${room}“ kenne ich nicht oder er ist für dich nicht freigegeben.`,
  sceneDone: (scene: string, room: string | null) =>
    room ? `Szene „${scene}“ im Raum ${room} aktiviert.` : `Szene „${scene}“ aktiviert.`,
  sceneUnknown: (scene: string, room: string | null, available: string[]) =>
    (room ? `Die Szene „${scene}“ gibt es im Raum ${room} nicht.` : `Die Szene „${scene}“ kenne ich nicht.`) +
    (available.length > 0 ? ` Zur Auswahl: ${list(available.slice(0, 6))}.` : ''),
  sceneAmbiguous: (scene: string, rooms: string[]) =>
    `Die Szene „${scene}“ gibt es in mehreren Räumen: ${list(rooms.slice(0, 6))}. In welchem Raum?`,
  noScenes: 'Es sind keine Szenen verfügbar, die ich schalten darf.',
  noTargets: (what: string) => `Ich habe keine ${what} gefunden, die ich steuern darf.`,
  noSmartHomeRight: 'Smart Home darfst du mit diesem Profil nicht steuern.',
  noTransitRight: 'Den Nahverkehr kann ich für dieses Profil nicht abfragen.',
  noRadio: 'Es ist kein Radiosender hinterlegt.',
  radioStarted: (title: string) => `Ich spiele ${title}.`,
  calendarNone: 'Mit diesem Profil darfst du keine Termine anlegen.',
  calendarAmbiguous: (names: string[]) => `In welchen Kalender soll der Termin? Zur Auswahl: ${list(names)}.`,
  calendarInvalid: 'Den Termin konnte ich nicht eindeutig verstehen. Sag mir Titel, Tag und Uhrzeit.',
  calendarPropose: (title: string, when: string, calendar: string) => `Soll ich „${title}“ am ${when} in „${calendar}“ eintragen?`,
  busy: 'Ich bin gerade beschäftigt, bitte gleich nochmal.',
  /** Nothing understood and no model helped. */
  fallback:
    'Das habe ich nicht verstanden. Du kannst zum Beispiel sagen: „Licht im Wohnzimmer aus“, „Heizung Bad auf 21 Grad“, „Spiel Radio“, „Wann kommt die S41?“ oder „Tagesbriefing“.',
};
