/**
 * Deterministic German answers. They are the stage-1 replies and the fallback when a model times out,
 * fails or is rate limited (HTTP 429): the agent never answers with nothing.
 */
import { MAX_TIMER_SECONDS, MIN_TIMER_SECONDS, spokenDuration } from '../../../shared/agent.js';

export interface BriefingFacts {
  /** "Sonntag, 20. Dezember" */
  dayLabel: string;
  weather?: { tempNow: number; min: number; max: number; condition: string; precipProb: number; unit: string };
  events: Array<{ time: string; title: string }>;
  tasks: Array<{ title: string }>;
  transit?: { delays: Array<{ line: string; direction: string; delayMinutes: number; cancelled: boolean }>; alertCount: number };
  shopping?: { openCount: number; sample: string[] };
}

export interface WeatherFacts {
  dayOffset: 0 | 1 | 2;
  /** German condition label ("bewölkt"). */
  condition: string;
  min: number;
  max: number;
  precipProb: number;
  /** Only for "today". */
  tempNow?: number;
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
  timerSet: (seconds: number) => `Okay, Timer auf ${spokenDuration(seconds)} gestellt.`,
  timerOutOfRange: `Einen Timer kann ich von ${spokenDuration(MIN_TIMER_SECONDS)} bis ${spokenDuration(MAX_TIMER_SECONDS)} stellen.`,
  timerDurationMissing: 'Für wie lange soll der Timer laufen? Sag zum Beispiel „Timer 5 Minuten“.',
  /** The browser owns the timers: it answers stop and status from its own list, this is only the fallback text. */
  timerStop: 'Okay, ich stoppe den Timer.',
  timerStatus: 'Ich schaue nach dem Timer.',
  heatingOutOfRange: (t: number) => `${String(t).replace('.', ',')} Grad stelle ich nicht ein. Erlaubt sind 5 bis 30 Grad.`,
  askRoom: (rooms: string[]) =>
    rooms.length > 0 ? `Für welchen Raum? Zur Auswahl: ${list(rooms.slice(0, 6))}. Oder sag „alle“.` : 'Für welchen Raum?',
  noRoomMatch: (room: string) => `Den Raum „${room}“ kenne ich nicht oder er ist für dich nicht freigegeben.`,
  /** One or two spoken sentences: "Morgen wird es bewölkt bei 3 bis 7 Grad, Regenwahrscheinlichkeit 40 Prozent." */
  weather: (w: WeatherFacts) => {
    const rain = w.precipProb >= 20 ? `, Regenwahrscheinlichkeit ${Math.round(w.precipProb)} Prozent` : '';
    const range = `${Math.round(w.min)} bis ${Math.round(w.max)} Grad`;
    // The labels are adjectives ("bewölkt") or nouns ("Leichter Regen"): only adjectives fit "wird es ..."
    const adjective = /(?:klar|bewölkt|bedeckt)$/i.test(w.condition.trim());
    const condition = adjective ? w.condition.toLowerCase() : w.condition;
    if (w.dayOffset === 0) {
      const now = w.tempNow === undefined ? '' : ` Aktuell sind es ${Math.round(w.tempNow)} Grad.`;
      return `${adjective ? `Heute ist es ${condition}` : `Heute: ${condition}`} bei ${range}${rain}.${now}`;
    }
    const day = w.dayOffset === 1 ? 'Morgen' : 'Übermorgen';
    return `${adjective ? `${day} wird es ${condition}` : `${day}: ${condition}`} bei ${range}${rain}.`;
  },
  noWeather: 'Das Wetter ist gerade nicht verfügbar. Ist ein Wetterstandort eingerichtet?',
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
  sceneBrightnessDone: (scene: string, room: string | null, brightness: number) =>
    `Szene „${scene}“${room ? ` im Raum ${room}` : ''} auf ${brightness} Prozent gedimmt.`,
  eventsDay: (day: DayLabel, events: AgendaEntry[]) => {
    if (events.length === 0) return `${cap(day.when)} stehen keine Termine an.`;
    const shown = events.slice(0, 5).map((e) => (e.time ? `${e.time} ${e.title}` : e.title));
    const more = events.length - shown.length;
    const head = events.length === 1 ? `${cap(day.when)} steht ein Termin an` : `${cap(day.when)} stehen ${events.length} Termine an`;
    return `${head}: ${list(shown)}${more > 0 ? ` und ${more} ${plural(more, 'weiterer', 'weitere')}` : ''}.`;
  },
  eventsWeek: (events: AgendaEntry[]) => {
    if (events.length === 0) return 'In den nächsten sieben Tagen stehen keine Termine an.';
    const shown = events.slice(0, 5).map((e) => `${e.dayLabel} ${e.time ? `${e.time} ` : ''}${e.title}`.replace(/\s+/g, ' '));
    const more = events.length - shown.length;
    const head = events.length === 1 ? 'In den nächsten sieben Tagen steht ein Termin an' : `In den nächsten sieben Tagen stehen ${events.length} Termine an`;
    return `${head}: ${list(shown)}${more > 0 ? ` und ${more} ${plural(more, 'weiterer', 'weitere')}` : ''}.`;
  },
  eventNext: (e: AgendaEntry | null) =>
    e ? `Der nächste Termin ist ${e.title}, ${e.dayLabel}${e.time ? ` um ${e.time} Uhr` : ''}.` : 'Es steht kein weiterer Termin an.',
  todosDay: (day: DayLabel, titles: string[]) => {
    if (titles.length === 0) return `${cap(day.when)} sind keine Aufgaben fällig.`;
    const shown = titles.slice(0, 5);
    const more = titles.length - shown.length;
    return `${cap(day.when)} ${plural(titles.length, 'ist eine Aufgabe', `sind ${titles.length} Aufgaben`)} fällig: ${list(shown)}${more > 0 ? ` und ${more} ${plural(more, 'weitere', 'weitere')}` : ''}.`;
  },
  todosOpen: (titles: string[]) => {
    if (titles.length === 0) return 'Es sind keine Aufgaben offen.';
    const shown = titles.slice(0, 5);
    const more = titles.length - shown.length;
    return `${plural(titles.length, 'Offen ist eine Aufgabe', `Offen sind ${titles.length} Aufgaben`)}: ${list(shown)}${more > 0 ? ` und ${more} weitere` : ''}.`;
  },
  shoppingList: (names: string[]) => {
    if (names.length === 0) return 'Die Einkaufsliste ist leer.';
    const shown = names.slice(0, 8);
    const more = names.length - shown.length;
    return `Auf der Einkaufsliste ${plural(names.length, 'steht', 'stehen')} ${names.length}: ${list(shown)}${more > 0 ? ` und ${more} weitere` : ''}.`;
  },
  shoppingAdded: (added: string[], skipped: string[]) => {
    const parts: string[] = [];
    if (added.length > 0) parts.push(`${list(added)} ${plural(added.length, 'steht', 'stehen')} jetzt auf der Einkaufsliste.`);
    if (skipped.length > 0) parts.push(`${list(skipped)} ${plural(skipped.length, 'stand', 'standen')} schon drauf.`);
    return parts.join(' ');
  },
  noShoppingRight: 'Mit diesem Profil kann ich die Einkaufsliste nicht ändern.',
  noShoppingView: 'Die Einkaufsliste kann ich für dieses Profil nicht vorlesen.',
  mediaPaused: 'Wiedergabe pausiert.',
  mediaResumed: 'Es geht weiter.',
  /** "Was kannst du?": three or four examples, short enough to be read aloud. */
  help:
    'Du kannst zum Beispiel fragen: „Welche Termine stehen morgen an?“, „Wie wird das Wetter morgen?“ oder „Was steht auf der Einkaufsliste?“. Steuern kannst du mit „Licht im Wohnzimmer aus“ oder „Aktiviere Szene Abend im Raum Wohnzimmer“. Auch „Timer 5 Minuten“ stelle ich.',
  searchOff: 'Die Websuche ist ausgeschaltet, dazu kann ich gerade nichts nachschlagen.',
  searchPersonal: 'Dazu suche ich nicht im Internet, weil persönliche Angaben darin vorkommen.',
  searchFailed: 'Die Suche hat gerade nicht geklappt. Bitte versuch es später noch einmal.',
  /** The model could not word the answer (timeout, 429): the best hit stands in. */
  searchBestHit: (title: string, host: string) => (host ? `Laut ${host}: ${title}.` : `${title}.`),
  busy: 'Ich bin gerade beschäftigt, bitte gleich nochmal.',
  /** Nothing understood and no model helped. */
  fallback:
    'Das habe ich nicht verstanden. Du kannst zum Beispiel nach Terminen, Wetter, Aufgaben, Einkaufsliste, Licht oder Szenen fragen.',
};

export interface DayLabel {
  /** "heute", "morgen", "übermorgen". */
  when: string;
}

export interface AgendaEntry {
  /** "HH:MM", "ganztägig" or "" */
  time: string;
  title: string;
  /** "heute", "morgen" or the weekday ("Montag"). */
  dayLabel: string;
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
