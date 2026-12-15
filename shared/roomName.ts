/**
 * Hue and Bosch name the same room differently ("Kinderzimmer Max & Ben" vs "Kinderzimmer Max Ben").
 * `roomKey` maps such spellings to one canonical key; `canonicalizeRooms` gives every spelling of a key
 * the same, best-kept display name. Placeholder rooms ("Philips Hue", "Bosch Smart Home") stay separate
 * rooms because their keys differ.
 */

const CONNECTOR_WORDS = new Set(['und', 'and', 'u']);

/** Canonical comparison key of a room name; '' when the name carries no letters or digits. */
export function roomKey(name: string | null | undefined): string {
  if (!name) return '';
  const folded = name
    .normalize('NFC')
    .toLowerCase()
    .replace(/ß/g, 'ss')
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    // Other accents (é, ñ …) lose their mark; German umlauts are already spelled out above
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    // Connectors and punctuation separate words, they are not part of them
    .replace(/[&+,.;:/\\|\-–—_()[\]'"`´]+/g, ' ');
  return folded
    .split(/\s+/)
    .filter((word) => word && !CONNECTOR_WORDS.has(word))
    .join(' ');
}

/** True when both names denote the same room; names without a key only match on exact equality. */
export function sameRoom(a: string | null | undefined, b: string | null | undefined): boolean {
  const ka = roomKey(a);
  const kb = roomKey(b);
  if (ka && kb) return ka === kb;
  return (a ?? '') === (b ?? '');
}

export const MAX_ROOM_NAME_LENGTH = 80;
const MAX_ROOM_ENTRIES = 500;

function cleanRoomName(value: unknown): string {
  return typeof value === 'string' ? value.trim().replace(/\s+/g, ' ').slice(0, MAX_ROOM_NAME_LENGTH) : '';
}

/** Devices without a room: entity id -> room an admin picked. Empty rooms are dropped. */
export function sanitizeRoomlessAssignments(input: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!input || typeof input !== 'object' || Array.isArray(input)) return out;
  for (const [id, value] of Object.entries(input as Record<string, unknown>)) {
    if (Object.keys(out).length >= MAX_ROOM_ENTRIES * 4) break;
    const room = cleanRoomName(value);
    if (id && id.length <= 200 && room) out[id] = room;
  }
  return out;
}

/** Rooms the integrations report for devices that have none (Hue / Bosch placeholders, empty, "Unassigned"). */
const ROOMLESS_KEYS = new Set(['', 'philips hue', 'bosch smart home', 'unzugeordnet', 'unassigned', 'ohne raum']);

export function isRoomless(room: string | null | undefined): boolean {
  return ROOMLESS_KEYS.has(roomKey(room));
}

export interface RoomConfig {
  aliases?: Record<string, string>;
  roomless?: Record<string, string>;
}

/**
 * One resolver for every place that shows or addresses rooms: applies the admin aliases, then merges
 * spellings of the same room (Hue "Max & Ben" / Bosch "Max Ben"). Alias targets win over spellings.
 */
export function createRoomResolver(
  entities: Array<{ id: string; room: string }>,
  scenes: Array<{ room?: string | null }> = [],
  config: RoomConfig = {}
): { roomOf: (name: string | null | undefined) => string; entityRoom: (e: { id: string; room: string }) => string } {
  // Aliases are stored under the raw room names (the dashboard reads them too); look them up by `roomKey`
  const aliasByKey = new Map<string, string>();
  for (const [raw, target] of Object.entries(config.aliases ?? {})) {
    const key = roomKey(raw);
    const value = typeof target === 'string' ? target.trim() : '';
    if (key && value && roomKey(value) !== key) aliasByKey.set(key, value);
  }
  const roomless = config.roomless ?? {};
  const aliased = (name: string | null | undefined): string => {
    if (!name) return '';
    return aliasByKey.get(roomKey(name)) ?? name;
  };
  const entityBase = (e: { id: string; room: string }): string => {
    if (isRoomless(e.room) && roomless[e.id]) return aliased(roomless[e.id]);
    return aliased(e.room);
  };
  const canon = canonicalizeRooms([...entities.map(entityBase), ...scenes.map((s) => aliased(s.room))]);
  return {
    roomOf: (name) => canon(aliased(name)),
    entityRoom: (e) => canon(entityBase(e)),
  };
}

/** Entities and scenes with their rooms resolved. */
export function resolveRooms<E extends { id: string; room: string }, S extends { room?: string | null }>(
  entities: E[],
  scenes: S[],
  config: RoomConfig = {}
): { entities: E[]; scenes: S[] } {
  const { roomOf, entityRoom } = createRoomResolver(entities, scenes, config);
  return {
    entities: entities.map((e) => {
      const room = entityRoom(e);
      return room !== e.room ? { ...e, room } : e;
    }),
    scenes: scenes.map((s) => {
      const room = s.room ? roomOf(s.room) : s.room;
      return room !== s.room ? { ...s, room } : s;
    }),
  };
}

/** Distinct rooms as reported (before aliases), one entry per normalised key, for the admin table. */
export function systemRooms(
  entities: Array<{ id: string; room: string; source?: string }>,
  scenes: Array<{ room?: string | null }> = []
): Array<{ key: string; name: string; names: string[]; count: number; sources: string[] }> {
  const groups = new Map<string, { names: string[]; count: number; sources: Set<string> }>();
  const add = (room: string | null | undefined, source?: string, count = 0) => {
    const key = roomKey(room);
    if (!key || isRoomless(room)) return;
    const g = groups.get(key) ?? { names: [], count: 0, sources: new Set<string>() };
    if (room && !g.names.includes(room)) g.names.push(room);
    g.count += count;
    if (source) g.sources.add(source);
    groups.set(key, g);
  };
  for (const e of entities) add(e.room, e.source, 1);
  for (const s of scenes) add(s.room, 'hue');
  return [...groups.entries()]
    .map(([key, g]) => ({ key, name: pickRoomDisplayName(g.names), names: g.names, count: g.count, sources: [...g.sources] }))
    .sort((a, b) => a.name.localeCompare(b.name, 'de'));
}

/** Higher = better kept spelling: connector present, proper umlauts, capitalised, then more complete. */
function spellingScore(name: string): number {
  let score = 0;
  if (/[&+]/.test(name)) score += 8;
  if (/[äöüß]/i.test(name)) score += 4;
  if (/[A-ZÄÖÜ]/.test(name)) score += 2;
  if (name === name.trim() && !/\s{2,}/.test(name)) score += 1;
  return score;
}

/** Picks the display name among spellings of one room, deterministically. */
export function pickRoomDisplayName(variants: string[]): string {
  const cleaned = variants.map((v) => v.trim().replace(/\s+/g, ' ')).filter(Boolean);
  if (cleaned.length === 0) return '';
  return [...cleaned].sort(
    (a, b) => spellingScore(b) - spellingScore(a) || b.length - a.length || a.localeCompare(b)
  )[0];
}

/**
 * Maps every room name in `names` to the display name of its group. Names without a key (empty,
 * punctuation only) map to themselves so unassigned devices stay separate.
 */
export function canonicalizeRooms(names: Array<string | null | undefined>): (name: string | null | undefined) => string {
  const groups = new Map<string, string[]>();
  for (const n of names) {
    const key = roomKey(n);
    if (!key || !n) continue;
    const list = groups.get(key) ?? [];
    list.push(n);
    groups.set(key, list);
  }
  const display = new Map<string, string>();
  for (const [key, list] of groups) display.set(key, pickRoomDisplayName(list));
  return (name) => {
    if (!name) return name ?? '';
    return display.get(roomKey(name)) ?? name;
  };
}
