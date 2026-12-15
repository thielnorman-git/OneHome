import { describe, expect, it } from 'vitest';
import {
  canonicalizeRooms,
  createRoomResolver,
  isRoomless,
  resolveRooms,
  roomKey,
  sameRoom,
  sanitizeRoomlessAssignments,
  systemRooms,
} from '../../shared/roomName.js';

const e = (id: string, room: string, source = 'hue') => ({ id, room, source });

describe('roomKey / sameRoom', () => {
  it('treats Hue and Bosch spellings of one room as the same', () => {
    expect(sameRoom('Kinderzimmer Max & Ben', 'Kinderzimmer Max Ben')).toBe(true);
    expect(sameRoom('Kinderzimmer Max und Ben', 'kinderzimmer  max  ben')).toBe(true);
    expect(sameRoom('Küche', 'Kueche')).toBe(true);
  });

  it('keeps different rooms apart', () => {
    expect(sameRoom('Kinderzimmer Flo', 'Kinderzimmer Max Ben')).toBe(false);
    expect(roomKey('&')).toBe('');
    expect(sameRoom('&', '-')).toBe(false);
  });
});

describe('canonicalizeRooms', () => {
  it('gives every spelling the best-kept display name', () => {
    const canon = canonicalizeRooms(['Kinderzimmer Max Ben', 'Kinderzimmer Max & Ben', 'Bad']);
    expect(canon('Kinderzimmer Max Ben')).toBe('Kinderzimmer Max & Ben');
    expect(canon('Bad')).toBe('Bad');
  });
});

describe('isRoomless', () => {
  it.each(['', 'Philips Hue', 'Bosch Smart Home', 'Unzugeordnet', 'unassigned'])('%j has no room', (room) => {
    expect(isRoomless(room)).toBe(true);
  });
  it('knows real rooms', () => expect(isRoomless('Bad')).toBe(false));
});

describe('createRoomResolver / resolveRooms', () => {
  const entities = [
    e('h1', 'Kinderzimmer Max & Ben'),
    e('b1', 'Kinderzimmer Max Ben', 'bosch'),
    e('h2', 'Spielzimmer'),
    e('h3', 'Philips Hue'),
    e('b2', 'Bosch Smart Home', 'bosch'),
  ];
  const scenes = [{ room: 'Spielzimmer' }, { room: 'Kinderzimmer Max & Ben' }];

  it('merges spellings without any settings', () => {
    const { entities: out } = resolveRooms(entities, scenes);
    expect(out.map((x) => x.room)).toEqual([
      'Kinderzimmer Max & Ben',
      'Kinderzimmer Max & Ben',
      'Spielzimmer',
      'Philips Hue',
      'Bosch Smart Home',
    ]);
  });

  it('applies an alias to entities and scenes, whichever spelling the key has', () => {
    for (const aliases of [{ Spielzimmer: 'Kinderzimmer Max Ben' }, { 'spielzimmer ': 'Kinderzimmer Max Ben' }]) {
      const out = resolveRooms(entities, scenes, { aliases });
      expect(out.entities[2].room).toBe('Kinderzimmer Max & Ben');
      expect(out.scenes[0].room).toBe('Kinderzimmer Max & Ben');
    }
  });

  it('can map a room to a new name and ignores empty or self aliases', () => {
    const out = resolveRooms(entities, scenes, { aliases: { Spielzimmer: 'Kinderzimmer Flo', 'Kinderzimmer Max Ben': '  ' } });
    expect(out.entities[2].room).toBe('Kinderzimmer Flo');
    expect(out.entities[0].room).toBe('Kinderzimmer Max & Ben');
    expect(resolveRooms(entities, scenes, { aliases: { Spielzimmer: 'spielzimmer' } }).entities[2].room).toBe('Spielzimmer');
  });

  it('places roomless devices only', () => {
    const out = resolveRooms(entities, scenes, { roomless: { h3: 'Spielzimmer', b2: 'Bad', h2: 'Bad' } });
    expect(out.entities.map((x) => x.room).slice(2)).toEqual(['Spielzimmer', 'Spielzimmer', 'Bad']);
  });

  it('resolves names for the room lights route the same way', () => {
    const { roomOf } = createRoomResolver(entities, scenes, { aliases: { Spielzimmer: 'Kinderzimmer Max Ben' } });
    expect(roomOf('Spielzimmer')).toBe(roomOf('Kinderzimmer Max Ben'));
  });
});

describe('systemRooms', () => {
  it('lists one row per reported room with sources and counts, without placeholders', () => {
    const rows = systemRooms(
      [e('h1', 'Kinderzimmer Max & Ben'), e('b1', 'Kinderzimmer Max Ben', 'bosch'), e('b2', 'Kinderzimmer Max Ben', 'bosch'), e('h3', 'Philips Hue')],
      [{ room: 'Kinderzimmer Max & Ben' }]
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ name: 'Kinderzimmer Max & Ben', count: 3 });
    expect(rows[0].sources.sort()).toEqual(['bosch', 'hue']);
    expect(rows[0].names.sort()).toEqual(['Kinderzimmer Max & Ben', 'Kinderzimmer Max Ben']);
  });
});

describe('sanitizeRoomlessAssignments', () => {
  it('keeps plausible pairs only', () => {
    expect(sanitizeRoomlessAssignments({ a: ' Bad  ', b: '', c: 3, '': 'x' })).toEqual({ a: 'Bad' });
    expect(sanitizeRoomlessAssignments([1, 2])).toEqual({});
    expect(sanitizeRoomlessAssignments(null)).toEqual({});
  });
});
