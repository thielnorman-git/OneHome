/**
 * Stage 1: deterministic German keyword/regex router. No model, no network, runs in well under a millisecond.
 * It only recognises what it can recognise safely; everything else is `null` and goes on to a model.
 * Rooms, stations and stops are matched against the lists the caller allows, never invented from the text.
 */
import {
  type AgentDayOffset,
  type AgentIntent,
  isValidHeatingTemperature,
  isValidTimerSeconds,
  MAX_HEATING_C,
  MIN_HEATING_C,
} from '../../../shared/agent.js';

export interface IntentContext {
  /** Rooms the session may address, as displayed. */
  rooms: string[];
  /** Radio station titles the session may play. */
  stations: string[];
  /** Stop names (configured departure boards). */
  stops: string[];
  /** Scenes the session may activate, with their room. Optional: without it no scene command is recognised. */
  scenes?: SceneRef[];
}

export interface SceneRef {
  name: string;
  /** Room as displayed (aliases resolved). */
  room: string;
}

export type LocalParse =
  | { ok: true; intent: AgentIntent }
  /** Understood, but not allowed or not resolvable: the answer explains it, nothing is switched. */
  | { ok: false; code: 'heating_out_of_range'; temperature: number }
  | { ok: false; code: 'scene_room_unknown'; room: string }
  | { ok: false; code: 'scene_unknown'; scene: string; room: string | null; available: string[] }
  | { ok: false; code: 'scene_ambiguous'; scene: string; rooms: string[] }
  | { ok: false; code: 'timer_out_of_range'; seconds: number }
  | { ok: false; code: 'timer_duration_missing' };

/** Lower case, no punctuation noise; umlauts stay (rooms and stops are matched with the same function). */
export function normalizeText(text: string): string {
  return text
    .toLowerCase()
    .replace(/ß/g, 'ss')
    .replace(/[„“”"'’‚‘!?;:]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** The longest entry of `candidates` that occurs as whole word(s) in `normalizedText`. */
export function findMention(normalizedText: string, candidates: string[]): string | null {
  const padded = ` ${normalizedText.replace(/[.,&]/g, ' ').replace(/\s+/g, ' ').trim()} `;
  let best: string | null = null;
  for (const candidate of candidates) {
    const n = normalizeText(candidate).replace(/[.,&]/g, ' ').replace(/\s+/g, ' ').trim();
    if (n.length < 2) continue;
    // A German inflection ("im Wohnzimmer", "des Kinderzimmers") may add up to two letters
    const re = new RegExp(`(?<=\\s)${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\p{L}{0,2}(?=\\s)`, 'u');
    if (re.test(padded) && (!best || candidate.length > best.length)) best = candidate;
  }
  return best;
}

/** `\b` is not Unicode-aware in JS ("überall"), so words are delimited by letters/digits explicitly. */
function words(alternatives: string): RegExp {
  return new RegExp(`(?<![\\p{L}\\p{N}])(?:${alternatives})(?![\\p{L}\\p{N}])`, 'u');
}

const BRIEFING = words(
  'tagesbriefing|briefing|tagesübersicht|tagesuebersicht|tageszusammenfassung|zusammenfassung|was (?:steht|liegt|ist) (?:heute )?(?:an|los)|was geht heute|guten morgen'
);
const HEATING_WORD = words('heizung|heizungen|heiz\\p{L}*|thermostat\\p{L}*|temperatur|wärmer|waermer|kälter|kaelter');
const LIGHT_WORD = words('licht|lichter|lampe|lampen|beleuchtung|leuchte|leuchten');
const ON_WORD = words('an|ein|einschalten|anmachen|anschalten|einmachen|anknipsen');
const OFF_WORD = words('aus|ausschalten|ausmachen|abschalten|auslassen');
const ALL_WORD = words('alle|alles|überall|ueberall|gesamte|ganze|ganzen|komplette|komplett');
const RADIO_WORD = words('radio|sender|radiosender');
const PLAY_VERB = words('spiel|spiele|spielen|abspielen|starte|starten|hör|höre|hören|hoer|hoere|hoeren|mach|anmachen|an|einschalten');
const STOP_VERB = words('aus|stopp|stop|pause|beende|beenden|ausschalten|ausmachen');
const TRANSIT_WORD = words(
  'verspätung|verspaetung|verspätungen|verspaetungen|verspätet|verspaetet|abfahrt|abfahrten|fährt|faehrt|fahren|zug|bahn|s-?bahn|u-?bahn|bus|tram|ausfall|ausfällt|ausfaellt'
);
const LINE_RE = words('s\\s?\\d{1,2}|u\\s?\\d{1,2}|m\\d{1,2}|re\\s?\\d{1,2}|rb\\s?\\d{1,2}|tram\\s?\\d{1,2}|bus\\s?\\d{2,3}|\\d{3}');
const LINE_GROUP = new RegExp(`(?<![\\p{L}\\p{N}])(s\\s?\\d{1,2}|u\\s?\\d{1,2}|m\\d{1,2}|re\\s?\\d{1,2}|rb\\s?\\d{1,2}|tram\\s?\\d{1,2}|bus\\s?\\d{2,3}|\\d{3})(?![\\p{L}\\p{N}])`, 'u');
const TRANSIT_ASK = words('wann|verspät\\p{L}*|verspaet\\p{L}*|abfahrt\\p{L}*');
/** "S+U Alexanderplatz Bhf (Berlin)" is said as "Alexanderplatz": also match the name without prefixes and city. */
function stopVariant(name: string): string {
  return name
    .replace(/\([^)]*\)/g, ' ')
    .replace(/(?<![\p{L}\p{N}])(?:s\+u|s|u|bhf|bahnhof|hbf)(?![\p{L}\p{N}])/giu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function findStop(text: string, stops: string[]): string | null {
  const full = findMention(text, stops);
  if (full) return full;
  const short = stops.map((s) => ({ original: s, variant: stopVariant(s) })).filter((s) => s.variant.length >= 3);
  const hit = findMention(text, short.map((s) => s.variant));
  return short.find((s) => s.variant === hit)?.original ?? null;
}

function parseTemperature(text: string): number | null {
  const m = /(\d{1,2}(?:[.,]\d)?)\s*(?:°|grad|c\b)/.exec(text) ?? /\b(?:auf|von)\s+(\d{1,2}(?:[.,]\d)?)\b/.exec(text);
  if (!m) return null;
  const value = Number(m[1].replace(',', '.'));
  return Number.isFinite(value) ? value : null;
}

function parseBrightness(text: string): number | null {
  const m = /(\d{1,3})\s*(?:%|prozent)/.exec(text);
  if (!m) return null;
  const v = Number(m[1]);
  return v >= 0 && v <= 100 ? v : null;
}

const SCENE_WORD = /(?<![\p{L}\p{N}])szenen?(?![\p{L}\p{N}])/u;
const SCENE_VERB = words('aktivier\\p{L}*|start\\p{L}*|schalt\\p{L}*|mach\\p{L}*|stell\\p{L}*|setz\\p{L}*|lad\\p{L}*|wähl\\p{L}*|waehl\\p{L}*|nimm|aktiv|an|ein');
/** "im Wohnzimmer", "in der Küche", "in Raum Bad": the room part always starts with one of these. */
const ROOM_PREP = ['im', 'in der', 'in dem', 'in'] as const;
const SCENE_TAIL = /\s+(?:bitte\s+)?(?:an|ein|aktiv\p{L}*|starten|bitte)$/u;

const clean = (s: string) => s.replace(/[.,]/g, ' ').replace(/\s+/g, ' ').trim();
const stripRoomWord = (s: string) => s.replace(/^(?:dem |den |der |die )?(?:raum )?/u, '').trim();

/** A spoken name against a list: exact (normalised) first, then as whole word(s) with inflection, then a unique containment. */
function resolveName(phrase: string, candidates: string[]): string[] {
  const p = normalizeText(phrase).replace(/[.,&]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!p) return [];
  const norm = (c: string) => normalizeText(c).replace(/[.,&]/g, ' ').replace(/\s+/g, ' ').trim();
  const exact = candidates.filter((c) => norm(c) === p);
  if (exact.length > 0) return exact;
  const mention = findMention(p, candidates);
  if (mention) {
    // The mention must cover the whole phrase (bar a trailing inflection), else "Abend" would swallow "Abend im Wald"
    const m = norm(mention);
    if (p === m || (p.startsWith(m) && p.length - m.length <= 2)) return candidates.filter((c) => norm(c) === m);
  }
  if (p.length >= 3) {
    // Only "the phrase is part of a name" ("Konzentration" for "Konzentration Hausaufgaben"), never the reverse:
    // a phrase that merely contains a name ("Nachtlicht im Raum Wohnzimmer") must not match it.
    const partial = candidates.filter((c) => norm(c).includes(p));
    const names = new Set(partial.map(norm));
    if (names.size === 1) return partial;
  }
  return [];
}

/**
 * "Aktiviere Szene X im Raum Y", "Schalte im Y auf Szene X", "Mach im Y die Szene X an" (quotes and case ignored).
 * Names are resolved against the scenes/rooms the session may use; nothing is guessed: unknown or ambiguous
 * targets come back as a failure with an answer, never as a blind switch.
 */
function parseSceneCommand(input: string, ctx: IntentContext): LocalParse | null {
  const scenes = ctx.scenes;
  if (!scenes || !SCENE_WORD.test(input)) return null;
  // "Szene Abend im Wohnzimmer auf 40 Prozent": the percentage turns the command into a dimming
  const percent = parseBrightness(input);
  const text = percent === null ? input : input.replace(/\s*(?:auf\s+)?\d{1,3}\s*(?:%|prozent)/u, ' ').replace(/\s+/g, ' ').trim();
  if (percent === null && !SCENE_VERB.test(text)) return null;
  const result = resolveSceneCommand(text, ctx, scenes);
  if (percent !== null && result?.ok && result.intent.type === 'activate_scene') {
    const { room, scene } = result.intent;
    return { ok: true, intent: { type: 'set_scene_brightness', room, scene, brightness: Math.max(1, percent) } };
  }
  return result;
}

function resolveSceneCommand(text: string, ctx: IntentContext, scenes: SceneRef[]): LocalParse | null {
  const m = SCENE_WORD.exec(text);
  if (!m) return null;
  const before = clean(text.slice(0, m.index));
  const after = clean(text.slice(m.index + m[0].length)).replace(SCENE_TAIL, '').trim();
  if (!after && !before) return null;

  // Possible (scene, room) readings, in order of likelihood; the first fully resolvable one wins
  const readings: Array<{ scene: string; room: string | null }> = [];
  const beforeRoom = new RegExp(`(?:^|\\s)(?:${ROOM_PREP.join('|')})\\s+(.+?)(?:\\s+(?:auf|die|den|zur))?$`, 'u').exec(before);
  if (beforeRoom && after) readings.push({ scene: after, room: stripRoomWord(beforeRoom[1]) });
  // Room after the scene: every preposition position is a candidate split ("Abend im Wald im Wohnzimmer")
  const tokens = after.split(' ');
  for (let i = tokens.length - 1; i >= 1; i -= 1) {
    for (const prep of ROOM_PREP) {
      const parts = prep.split(' ');
      if (tokens.slice(i, i + parts.length).join(' ') === prep && i + parts.length < tokens.length) {
        readings.push({
          scene: tokens.slice(0, i).join(' '),
          room: stripRoomWord(tokens.slice(i + parts.length).join(' ')),
        });
      }
    }
  }
  if (after) readings.push({ scene: after, room: null });
  if (readings.length === 0) return null;

  const roomNames = [...new Set(scenes.map((s) => s.room))];
  let failure: LocalParse | null = null;
  for (const reading of readings) {
    if (!reading.scene) continue;
    let room: string | null = null;
    if (reading.room) {
      const rooms = resolveName(reading.room, ctx.rooms.length > 0 ? [...new Set([...ctx.rooms, ...roomNames])] : roomNames);
      if (rooms.length === 0) {
        failure ??= { ok: false, code: 'scene_room_unknown', room: reading.room };
        continue;
      }
      room = rooms[0];
    }
    const pool = room ? scenes.filter((s) => normalizeText(s.room) === normalizeText(room!)) : scenes;
    const hits = resolveName(reading.scene, pool.map((s) => s.name));
    if (hits.length === 0) {
      failure ??= {
        ok: false,
        code: 'scene_unknown',
        scene: reading.scene,
        room,
        available: [...new Set(pool.map((s) => s.name))],
      };
      continue;
    }
    const matched = pool.filter((s) => s.name === hits[0]);
    const matchedRooms = [...new Set(matched.map((s) => s.room))];
    if (!room && matchedRooms.length > 1) {
      return { ok: false, code: 'scene_ambiguous', scene: hits[0], rooms: matchedRooms };
    }
    return { ok: true, intent: { type: 'activate_scene', room: room ?? matchedRooms[0], scene: hits[0] } };
  }
  return failure;
}

const WEATHER_WORD = words(
  'wetter|wettervorhersage|vorhersage|regen|regnet|regnen|regnerisch|schnee|schneit|schneien|gewitter|gewittert|sonnig|bewölkt|bewoelkt|schirm|regenschirm'
);
/** "Wie warm wird es", "wie kalt ist es", "wie viel Grad": temperature questions about the weather, not the heating. */
const WEATHER_TEMP_ASK = words('wie (?:warm|kalt|heiß|heiss|heisz|frisch|kühl|kuehl)(?: wird| ist)?(?: es)?|wie viel(?:e)? grad|wieviel(?:e)? grad|wie hoch ist die temperatur');
/** Anything that belongs to the heating, the light or a room command keeps the weather rule out. */
const WEATHER_EXCLUDE = words('heizung|heizungen|heiz\\p{L}*|thermostat\\p{L}*|wärmer|waermer|kälter|kaelter|licht|lichter|lampe|lampen|beleuchtung|szene|szenen');

export interface DayInfo {
  dayOffset: AgentDayOffset;
  /** "diese Woche", "Wochenübersicht". */
  week: boolean;
  /** A day the agent cannot answer (next week, a weekday, "in 5 Tagen"): the rules stay out, a model may try. */
  unsupported: boolean;
  /** The text names a day at all (otherwise today is only the default). */
  explicit: boolean;
}

const NEXT_WEEK = words('nächste woche|naechste woche|nächster woche|nächsten woche|kommende woche|kommenden woche|nächstes wochenende|wochenende');
const WEEKDAY = words('montag|dienstag|mittwoch|donnerstag|freitag|samstag|sonnabend|sonntag|in \\d+ tagen');
const THIS_WEEK = words(
  'diese woche|dieser woche|diese wochen|die woche|der woche|woche|wochenübersicht|wochenuebersicht|nächsten (?:sieben|7) tage\\p{L}*|kommenden tage\\p{L}*|nächsten tage\\p{L}*|naechsten tage\\p{L}*'
);
const DAY_AFTER = words('übermorgen|uebermorgen');
const THIS_MORNING = words('heute (?:morgen|früh|frueh|vormittag)');
const TOMORROW = words('morgen');
const TODAY = words('heute|heut|jetzt|aktuell|gerade|momentan');

/** One place for relative days: heute (0), morgen (1), übermorgen (2), diese Woche. Expects normalised text. */
export function parseDay(text: string): DayInfo {
  // "Guten Morgen" is a greeting, "heute Morgen" is today
  const t = text.replace(/guten morgen/g, ' ').replace(THIS_MORNING, ' heute ');
  if (NEXT_WEEK.test(t) || WEEKDAY.test(t)) return { dayOffset: 0, week: false, unsupported: true, explicit: true };
  if (THIS_WEEK.test(t)) return { dayOffset: 0, week: true, unsupported: false, explicit: true };
  if (DAY_AFTER.test(t)) return { dayOffset: 2, week: false, unsupported: false, explicit: true };
  if (TOMORROW.test(t)) return { dayOffset: 1, week: false, unsupported: false, explicit: true };
  return { dayOffset: 0, week: false, unsupported: false, explicit: TODAY.test(t) };
}

/** Weather question for today, tomorrow or the day after, or null (a model may take the rest). */
function parseWeather(text: string): AgentIntent | null {
  if (WEATHER_EXCLUDE.test(text)) return null;
  const asksTemperature = WEATHER_TEMP_ASK.test(text) || (/temperatur|grad/.test(text) && /draußen|draussen|heute|morgen|aktuell/.test(text) && !/\d/.test(text));
  if (!WEATHER_WORD.test(text) && !asksTemperature) return null;
  const day = parseDay(text);
  if (day.week || day.unsupported) return null;
  return { type: 'weather', dayOffset: day.dayOffset };
}

// ── Appointments ────────────────────────────────────────────────────────────
const EVENT_WORD = words('termin|termine|termins|kalender|kalendereintrag|kalendereinträge|verabredung\\p{L}*|veranstaltung\\p{L}*|geburtstag\\p{L}*');
const EVENT_ASK = words(
  'was (?:steht|liegt) (?:\\p{L}+ ){1,2}an|was ist (?:\\p{L}+ ){1,2}los|(?:hab|habe|haben) (?:ich|wir) (?:\\p{L}+ )?(?:was|etwas) vor|was (?:hab|habe|haben) (?:ich|wir) (?:\\p{L}+ )?vor'
);
const NEXT_EVENT = words('(?:nächste[rnms]?|naechste[rnms]?) (?:\\p{L}+ )?termin\\p{L}*');
/** Creating, changing and deleting stay with the confirm gate (a model) or are not offered. */
const WRITE_VERB = words(
  'trag\\p{L}*|eintrag\\p{L}*|anleg\\p{L}*|leg|lege|erstell\\p{L}*|füg\\p{L}*|fueg\\p{L}*|hinzu\\p{L}*|vereinbar\\p{L}*|neue|neuen|neuer|neues|lösch\\p{L}*|loesch\\p{L}*|absag\\p{L}*|stornier\\p{L}*|verschieb\\p{L}*|änder\\p{L}*|aender\\p{L}*|buch\\p{L}*|erinner\\p{L}*|setz\\p{L}*|abhak\\p{L}*|erledigt|erledige|streich\\p{L}*|entfern\\p{L}*'
);

function parseEvents(text: string, day: DayInfo): AgentIntent | null {
  if (!EVENT_WORD.test(text) && !EVENT_ASK.test(text)) return null;
  if (WRITE_VERB.test(text) || day.unsupported) return null;
  if (NEXT_EVENT.test(text)) return { type: 'list_events', dayOffset: 0, range: 'next' };
  return { type: 'list_events', dayOffset: day.dayOffset, range: day.week ? 'week' : 'day' };
}

// ── To-dos ──────────────────────────────────────────────────────────────────
const TODO_WORD = words('aufgabe|aufgaben|to-?dos?|todos?|hausaufgabe\\p{L}*');
const TODO_ASK = words(
  'was muss ich (?:\\p{L}+ ){0,2}(?:machen|tun|erledigen)|was (?:ist|sind) noch offen|was steht noch aus|was bleibt noch zu tun|was ist noch zu tun'
);
const OPEN_WORD = words('offen\\p{L}*|noch|alle|ausstehend\\p{L}*');

function parseTodos(text: string, day: DayInfo): AgentIntent | null {
  if (!TODO_WORD.test(text) && !TODO_ASK.test(text)) return null;
  if (WRITE_VERB.test(text) || day.unsupported) return null;
  // Without a day ("Offene Aufgaben", "To-dos", "Was muss ich noch machen") everything open counts
  if (day.week || !day.explicit || (OPEN_WORD.test(text) && !day.explicit)) return { type: 'list_todos', dayOffset: 0, range: 'open' };
  return { type: 'list_todos', dayOffset: day.dayOffset, range: 'day' };
}

// ── Shopping list ───────────────────────────────────────────────────────────
const SHOP_LIST = words('einkaufsliste|einkaufslisten|einkaufszettel');
const SHOP_ASK = words(
  'was (?:müssen|muessen) wir (?:noch )?(?:einkaufen|besorgen)|was muss ich (?:noch )?(?:einkaufen|besorgen)|was soll ich (?:noch )?(?:einkaufen|mitbringen|besorgen)|was gibt es einzukaufen|was fehlt noch'
);
const SHOP_REMOVE = words('lösch\\p{L}*|loesch\\p{L}*|entfern\\p{L}*|streich\\p{L}*|abhak\\p{L}*|leer\\p{L}*|haken');
const SHOP_ADD = new RegExp(
  '(?:^|\\s)(?:setz\\p{L}*|schreib\\p{L}*|pack\\p{L}*|tu|tue|leg\\p{L}*|nimm|nehm\\p{L}*|stell\\p{L}*|trag\\p{L}*|füg\\p{L}*|fueg\\p{L}*|notier\\p{L}*|schick\\p{L}*|wir brauchen|ich brauche|brauchen wir)\\s+(.+?)\\s+(?:auf|in|für|fuer|zu|zur|zum|an)\\s+(?:die|der|den|dem|meine|unsere|deine)?\\s*(?:einkaufsliste|einkaufszettel|liste)(?![\\p{L}\\p{N}])',
  'u'
);
const NUMBER_WORDS: Record<string, string> = {
  ein: '1', eine: '1', einen: '1', einmal: '1', zwei: '2', drei: '3', vier: '4', fünf: '5', fuenf: '5', sechs: '6', sieben: '7', acht: '8', neun: '9', zehn: '10', zwölf: '12', zwoelf: '12',
};
const UNIT = 'x|stück|stueck|stk|l|liter|ml|kg|g|gramm|pfund|packung|packungen|pack|flasche|flaschen|dose|dosen|becher|glas|gläser|tüte|tüten|beutel|bund|kasten|kästen|rolle|rollen|netz|schale|schalen|tafel|tafeln';

/** "2 Liter Milch" -> { quantity: "2 Liter", name: "Milch" }; "zwei Packungen Nudeln" likewise; "eine Gurke" -> "Gurke". */
export function parseShoppingItem(phrase: string): { name: string; quantity: string | null } | null {
  let p = phrase.replace(/^(?:noch|bitte|mal|auch|etwas|ein paar|paar)\s+/u, '').trim();
  let quantity: string | null = null;
  const digits = new RegExp(`^(\\d+(?:[.,]\\d+)?)\\s*(${UNIT})?\\s+(.+)$`, 'u').exec(p);
  const spelled = new RegExp(`^(${Object.keys(NUMBER_WORDS).join('|')})\\s+(${UNIT})\\s+(.+)$`, 'u').exec(p);
  const hit: string[] | null = digits ?? (spelled ? [spelled[0], NUMBER_WORDS[spelled[1]], spelled[2], spelled[3]] : null);
  if (hit) {
    const unit = hit[2] ? (hit[2].length > 2 ? hit[2].charAt(0).toUpperCase() + hit[2].slice(1) : hit[2]) : '';
    quantity = `${hit[1]}${unit ? ` ${unit}` : ''}`;
    p = hit[3];
  } else {
    p = p.replace(/^(?:ein|eine|einen|einmal)\s+/u, '');
  }
  const name = p.replace(/\s+(?:bitte|hinzu|dazu|drauf)$/u, '').trim();
  if (!name || name.length > 80) return null;
  return { name: name.charAt(0).toUpperCase() + name.slice(1), quantity };
}

function parseShopping(text: string): AgentIntent | null {
  const add = SHOP_ADD.exec(text);
  if (add) {
    const items = add[1]
      .split(/\s*(?:,|\bund\b|\bsowie\b|\bplus\b)\s*/u)
      .map((s) => parseShoppingItem(s.trim()))
      .filter((i): i is { name: string; quantity: string | null } => i !== null)
      .slice(0, 8);
    return items.length > 0 ? { type: 'add_shopping_item', items } : null;
  }
  if (SHOP_LIST.test(text) && SHOP_REMOVE.test(text)) return null;
  if (SHOP_LIST.test(text) || SHOP_ASK.test(text)) return { type: 'list_shopping' };
  return null;
}

// ── Media and help ──────────────────────────────────────────────────────────
const MEDIA_WORD = words('musik|radio|wiedergabe|medien|spotify|youtube|lied|song|titel|sender');
const MEDIA_PAUSE = words('aus|ausmachen|ausschalten|abschalten|ausstellen|pause|pausier\\p{L}*|stopp\\p{L}*|stop|stoppe|stoppen|anhalten|beende\\p{L}*|aufhören|aufhoeren');
const MEDIA_RESUME = words('weiter|weiterspielen|weitermachen|fortsetzen|fortführen|fortfuehren|resume|play');
const BARE_PAUSE = /^(?:stopp|stop|pause|pausiere|halt|ruhe)(?: bitte)?$/u;
const BARE_RESUME = /^(?:play|weiter|weiterspielen|weitermachen|fortsetzen|resume)(?: bitte)?$/u;
const HELP = words(
  'hilfe|hilf mir|was kannst du(?: alles)?|was kann ich (?:dich )?(?:fragen|sagen|tun)|was kannst du für mich tun|befehle|kommandos|anleitung|wie funktionierst du'
);

function parseMedia(text: string): AgentIntent | null {
  if (BARE_PAUSE.test(text)) return { type: 'pause_media' };
  if (BARE_RESUME.test(text)) return { type: 'resume_media' };
  if (!MEDIA_WORD.test(text)) return null;
  if (MEDIA_RESUME.test(text)) return { type: 'resume_media' };
  if (MEDIA_PAUSE.test(text) && !PLAY_VERB_STRICT.test(text)) return { type: 'pause_media' };
  return null;
}
// ── Kitchen timer ───────────────────────────────────────────────────────────
const TIMER_WORD = words('\\p{L}*timer|eieruhr|kurzzeitwecker|countdown');
const TIMER_STOP = words(
  'stopp\\p{L}*|stop|abbrech\\p{L}*|brech\\p{L}*|brich\\p{L}*|lösch\\p{L}*|loesch\\p{L}*|beend\\p{L}*|abstell\\p{L}*|ausschalt\\p{L}*|ausmach\\p{L}*|aus|aufhör\\p{L}*|aufhoer\\p{L}*|abschalt\\p{L}*|cancel|entfern\\p{L}*|vergiss'
);
const TIMER_STATUS = words('wie lange|wie viel|wieviel|wie viele|restzeit|verbleibend\\p{L}*|übrig|uebrig|wann|läuft|laeuft|noch|steht');
const TIMER_SET_VERB = words('stell\\p{L}*|setz\\p{L}*|start\\p{L}*|mach\\p{L}*|erstell\\p{L}*|leg|aktivier\\p{L}*|lass');

const NUMBER_UNITS: Record<string, number> = {
  ein: 1, eins: 1, eine: 1, einen: 1, einem: 1, einer: 1, zwei: 2, zwo: 2, drei: 3, vier: 4, fünf: 5, fuenf: 5,
  sechs: 6, sieben: 7, acht: 8, neun: 9, zehn: 10, elf: 11, zwölf: 12, zwoelf: 12, dreizehn: 13, vierzehn: 14,
  fünfzehn: 15, fuenfzehn: 15, sechzehn: 16, siebzehn: 17, achtzehn: 18, neunzehn: 19, zwanzig: 20,
  dreissig: 30, vierzig: 40, fünfzig: 50, fuenfzig: 50, sechzig: 60, siebzig: 70, achtzig: 80, neunzig: 90, hundert: 100,
};

/** "fünf" -> 5, "fünfundzwanzig" -> 25; null for anything that is not a number word. */
function numberWord(w: string): number | null {
  if (w in NUMBER_UNITS) return NUMBER_UNITS[w];
  const m = /^(ein|zwei|drei|vier|fünf|fuenf|sechs|sieben|acht|neun)und(zwanzig|dreissig|vierzig|fünfzig|fuenfzig|sechzig|siebzig|achtzig|neunzig)$/u.exec(w);
  return m ? NUMBER_UNITS[m[1]] + NUMBER_UNITS[m[2]] : null;
}

const UNIT_SECONDS = (unit: string): number => (unit.startsWith('st') || unit === 'h' ? 3600 : unit.startsWith('m') ? 60 : 1);

/** The duration in a sentence ("1 Stunde 30 Minuten", "fünf Minuten", "eine halbe Stunde", "45 Sekunden"); null if there is none. */
export function parseTimerSeconds(text: string): number | null {
  let seconds = 0;
  let found = false;
  const rest = text.replace(/(\d)\s*[.,]\s*(\d)/gu, '$1.$2');
  let work = rest;
  // Fixed fractions of an hour
  const fixed: Array<[RegExp, number]> = [
    [/(?<![\p{L}\p{N}])dreiviertel\s*stunde/u, 2700],
    [/(?<![\p{L}\p{N}])(?:eine?\s+)?viertel\s*stunde/u, 900],
    [/(?<![\p{L}\p{N}])(?:eine?\s+)?halbe\s+stunde/u, 1800],
    [/(?<![\p{L}\p{N}])(?:anderthalb|eineinhalb)\s+stunden?/u, 5400],
  ];
  for (const [re, value] of fixed) {
    if (re.test(work)) {
      seconds += value;
      found = true;
      work = work.replace(re, ' ');
    }
  }
  const re = /(?<![\p{L}\p{N}.])(\d+(?:\.\d+)?|\p{L}+)\s*(stunden?|std|h|minuten?|min|sekunden?|sek)(?![\p{L}\p{N}])/gu;
  for (const m of work.matchAll(re)) {
    const n = /^\d/.test(m[1]) ? Number(m[1]) : numberWord(m[1]);
    if (n === null || !Number.isFinite(n)) continue;
    seconds += Math.round(n * UNIT_SECONDS(m[2]));
    found = true;
  }
  // "Timer 5" / "Timer auf zehn": a bare number after the word counts as minutes
  if (!found) {
    const bare = /(?:timer|eieruhr|countdown)\s+(?:auf\s+|für\s+|fuer\s+|von\s+)?(\d+|\p{L}+)\s*$/u.exec(work);
    const n = bare ? (/^\d/.test(bare[1]) ? Number(bare[1]) : numberWord(bare[1])) : null;
    if (n !== null && Number.isFinite(n)) return n * 60;
  }
  return found ? seconds : null;
}

function parseTimer(text: string): LocalParse | null {
  if (!TIMER_WORD.test(text)) return null;
  if (TIMER_STOP.test(text)) return { ok: true, intent: { type: 'stop_timer' } };
  const seconds = parseTimerSeconds(text);
  if (seconds !== null) {
    if (!isValidTimerSeconds(seconds)) return { ok: false, code: 'timer_out_of_range', seconds };
    return { ok: true, intent: { type: 'set_timer', seconds } };
  }
  if (TIMER_STATUS.test(text)) return { ok: true, intent: { type: 'timer_status' } };
  if (TIMER_SET_VERB.test(text) || /^\p{L}*timer$/u.test(text)) return { ok: false, code: 'timer_duration_missing' };
  return null;
}

/** "Spiel Radio aus"-style mixes are not a pause. */
const PLAY_VERB_STRICT = words('spiel|spiele|spielen|abspielen|starte|starten|hör|höre|hören|hoer|hoere|hoeren');

const FOLLOW_UP_DAY = /^(?:(?:und|aber|dann|auch|was ist mit|wie ist es|wie sieht es)\s+)*(heute|morgen|übermorgen|uebermorgen)(?:\s+(?:denn|dann|auch|noch|bitte))*$/u;
const DAY_PHRASES = new RegExp('(?<![\\p{L}\\p{N}])(?:heute morgen|heute|übermorgen|uebermorgen|morgen|diese woche)(?![\\p{L}\\p{N}])', 'gu');

/**
 * "Und übermorgen?" right after a weather, appointment or to-do question: the earlier question of the person is
 * asked again for the new day. Only these three read intents, only a day word alone, and it goes through the same
 * rules and rights as any typed command. Anything else is left to a model (with the short history as context).
 */
export function resolveDayFollowUp(
  rawText: string,
  history: Array<{ role: 'user' | 'assistant'; text: string }>,
  ctx: IntentContext
): AgentIntent | null {
  const m = FOLLOW_UP_DAY.exec(normalizeText(rawText));
  if (!m) return null;
  const day = m[1] === 'uebermorgen' ? 'übermorgen' : m[1];
  const previous = [...history].reverse().find((t) => t.role === 'user');
  if (!previous) return null;
  const base = normalizeText(previous.text).replace(DAY_PHRASES, ' ');
  const parsed = parseLocalIntent(`${base} ${day}`, ctx);
  if (!parsed || !parsed.ok) return null;
  const type = parsed.intent.type;
  return type === 'weather' || type === 'list_events' || type === 'list_todos' ? parsed.intent : null;
}

/** Recognises a command, or returns null when a model should look at it. */
export function parseLocalIntent(rawText: string, ctx: IntentContext): LocalParse | null {
  const text = normalizeText(rawText);
  if (!text) return null;

  if (BRIEFING.test(text)) return { ok: true, intent: { type: 'daily_briefing' } };

  // Before heating/light: a scene may be called "Licht aus" or "Heizung warm"
  const scene = parseSceneCommand(text, ctx);
  if (scene) return scene;

  if (HELP.test(text)) return { ok: true, intent: { type: 'help' } };

  const timer = parseTimer(text);
  if (timer) return timer;

  const day = parseDay(text);
  // Reading rules come before the light/heating/radio rules; each one steps aside for write verbs
  for (const intent of [parseWeather(text), parseEvents(text, day), parseTodos(text, day), parseShopping(text)]) {
    if (intent) return { ok: true, intent };
  }

  const room = findMention(text, ctx.rooms);
  const allRooms = ALL_WORD.test(text);

  // Heating: needs a heating word and a number; "wärmer" without a number is left to a model
  if (HEATING_WORD.test(text)) {
    const temperature = parseTemperature(text);
    if (temperature !== null) {
      if (temperature < MIN_HEATING_C || temperature > MAX_HEATING_C) {
        return { ok: false, code: 'heating_out_of_range', temperature };
      }
      // Half degrees only, as the thermostats take them
      const rounded = Math.round(temperature * 2) / 2;
      if (!isValidHeatingTemperature(rounded)) return null;
      return { ok: true, intent: { type: 'set_heating', room: room ?? (allRooms ? 'ALL' : null), temperature: rounded } };
    }
    return null;
  }

  if (LIGHT_WORD.test(text)) {
    const brightness = parseBrightness(text);
    const off = OFF_WORD.test(text);
    const on = ON_WORD.test(text);
    if (brightness === null && !off && !on) return null;
    if (off && on) return null;
    return {
      ok: true,
      intent: {
        type: 'set_light',
        room: room ?? (allRooms ? 'ALL' : null),
        ...(brightness !== null ? { brightness } : { on: !off }),
      },
    };
  }

  const media = parseMedia(text);
  if (media) return { ok: true, intent: media };

  // Radio: an explicit play verb with the word "radio" or a known station
  const station = findMention(text, ctx.stations);
  if ((RADIO_WORD.test(text) || station) && !STOP_VERB.test(text) && (PLAY_VERB.test(text) || station)) {
    return { ok: true, intent: { type: 'play_radio', station } };
  }

  if (TRANSIT_WORD.test(text) || (LINE_RE.test(text) && TRANSIT_ASK.test(text))) {
    const lineMatch = LINE_GROUP.exec(text);
    const stop = findStop(text, ctx.stops);
    return {
      ok: true,
      intent: {
        type: 'transit_delay',
        line: lineMatch ? lineMatch[1].replace(/\s+/g, '').toUpperCase() : null,
        stop,
      },
    };
  }

  return null;
}
