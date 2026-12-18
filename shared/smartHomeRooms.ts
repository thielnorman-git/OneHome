import { isRoomless, resolveRooms, roomKey, sameRoom, type RoomConfig } from './roomName.js';
import type { FamilyProfile } from './types.js';

const MAX_ROOMS = 100;

/** Stored room list of a profile: trimmed, without duplicates. */
export function sanitizeRoomList(input: unknown): string[] {
  if (!Array.isArray(input)) return [];
  const names = input.map((v) => (typeof v === 'string' ? v.trim().slice(0, 80) : '')).filter(Boolean);
  return [...new Set(names)].slice(0, MAX_ROOMS);
}

/**
 * Members (children) only reach the rooms assigned to them; no list means no room. Pass the effective
 * profile: parents without a PIN already count as members.
 */
export function isSmartHomeRoomRestricted(profile: FamilyProfile | null, isAdmin: boolean): boolean {
  return !isAdmin && (!profile || profile.role === 'member');
}

/** Devices and scenes of the rooms this profile may see and switch. Cameras keep their own permission. */
export function filterSmartHomeForProfile<
  E extends { id: string; room: string; domain?: string },
  S extends { room?: string | null },
>(
  entities: E[],
  scenes: S[],
  config: RoomConfig,
  profile: FamilyProfile | null,
  isAdmin: boolean
): { entities: E[]; scenes: S[] } {
  if (!isSmartHomeRoomRestricted(profile, isAdmin)) return { entities, scenes };
  const allowed = sanitizeRoomList(profile?.permissions.allowedSmartHomeRooms);
  const open = (room: string | null | undefined) => !isRoomless(room) && allowed.some((a) => sameRoom(a, room));
  const placed = resolveRooms(entities, scenes, config);
  return {
    entities: entities.filter((e, i) => e.domain === 'camera' || open(placed.entities[i].room)),
    scenes: scenes.filter((_, i) => open(placed.scenes[i].room)),
  };
}

export interface SmartHomeRoomOption {
  name: string;
  sources: string[];
}

/** The rooms that can be assigned, named as the Smart Home view shows them. */
export function smartHomeRoomOptions(
  entities: Array<{ id: string; room: string; domain?: string; source?: string }>,
  scenes: Array<{ room?: string | null }>,
  config: RoomConfig
): SmartHomeRoomOption[] {
  const placed = resolveRooms(entities, scenes, config);
  const rooms = new Map<string, { name: string; sources: Set<string> }>();
  const add = (name: string | null | undefined, source?: string) => {
    const key = roomKey(name);
    if (!name || !key || isRoomless(name)) return;
    const entry = rooms.get(key) ?? { name, sources: new Set<string>() };
    if (source) entry.sources.add(source);
    rooms.set(key, entry);
  };
  for (const e of placed.entities) if (e.domain !== 'camera') add(e.room, e.source);
  for (const s of placed.scenes) add(s.room, 'hue');
  return [...rooms.values()]
    .map((r) => ({ name: r.name, sources: [...r.sources].sort() }))
    .sort((a, b) => a.name.localeCompare(b.name, 'de'));
}
