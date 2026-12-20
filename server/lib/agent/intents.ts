/**
 * Stage 1: deterministic German keyword/regex router. No model, no network, runs in well under a millisecond.
 * It only recognises what it can recognise safely; everything else is `null` and goes on to a model.
 * Rooms, stations and stops are matched against the lists the caller allows, never invented from the text.
 */
import {
  type AgentIntent,
  isValidHeatingTemperature,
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
  | { ok: false; code: 'scene_ambiguous'; scene: string; rooms: string[] };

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
function parseSceneCommand(text: string, ctx: IntentContext): LocalParse | null {
  const scenes = ctx.scenes;
  if (!scenes || !SCENE_WORD.test(text) || !SCENE_VERB.test(text)) return null;
  const m = SCENE_WORD.exec(text)!;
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

/** Recognises a command, or returns null when a model should look at it. */
export function parseLocalIntent(rawText: string, ctx: IntentContext): LocalParse | null {
  const text = normalizeText(rawText);
  if (!text) return null;

  if (BRIEFING.test(text)) return { ok: true, intent: { type: 'daily_briefing' } };

  // Before heating/light: a scene may be called "Licht aus" or "Heizung warm"
  const scene = parseSceneCommand(text, ctx);
  if (scene) return scene;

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

  // Radio: an explicit play verb with the word "radio" or a known station; "radio aus" is not a play command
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
