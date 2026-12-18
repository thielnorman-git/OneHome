import { describe, expect, it } from 'vitest';
import { filterSmartHomeForProfile, sanitizeRoomList, smartHomeRoomOptions } from '../../shared/smartHomeRooms.js';
import type { FamilyProfile } from '../../shared/types.js';

const profile = (role: FamilyProfile['role'], rooms?: string[]) =>
  ({ id: role, role, permissions: { allowedSmartHomeRooms: rooms } }) as unknown as FamilyProfile;

const entities = [
  { id: 'a', room: 'Kinderzimmer Max & Ben', domain: 'light', source: 'hue' },
  { id: 'b', room: 'Kinderzimmer Max Ben', domain: 'climate', source: 'bosch' },
  { id: 'c', room: 'Büro', domain: 'light', source: 'hue' },
  { id: 'd', room: 'Philips Hue', domain: 'light', source: 'hue' },
  { id: 'e', room: 'Flur', domain: 'camera', source: 'bosch' },
];
const scenes = [{ room: 'Büro' }, { room: 'Kinderzimmer Max & Ben' }, { room: undefined }];
const ids = (list: Array<{ id: string }>) => list.map((e) => e.id);

describe('smart home rooms of a profile', () => {
  it('limits members to their rooms across spellings; cameras keep their own permission', () => {
    const out = filterSmartHomeForProfile(entities, scenes, {}, profile('member', ['Kinderzimmer Max Ben']), false);
    expect(ids(out.entities)).toEqual(['a', 'b', 'e']);
    expect(out.scenes).toEqual([scenes[1]]);
  });

  it('gives a member without a list no room and leaves parents and admins unlimited', () => {
    expect(ids(filterSmartHomeForProfile(entities, scenes, {}, profile('member'), false).entities)).toEqual(['e']);
    expect(filterSmartHomeForProfile(entities, scenes, {}, profile('parent'), false).entities).toBe(entities);
    expect(filterSmartHomeForProfile(entities, scenes, {}, profile('member'), true).entities).toBe(entities);
  });

  it('follows room aliases and offers the shown names', () => {
    const config = { aliases: { 'Büro': 'Arbeitszimmer' }, roomless: { d: 'Arbeitszimmer' } };
    const out = filterSmartHomeForProfile(entities, scenes, config, profile('member', ['Arbeitszimmer']), false);
    expect(ids(out.entities)).toEqual(['c', 'd', 'e']);
    expect(smartHomeRoomOptions(entities, scenes, config)).toEqual([
      { name: 'Arbeitszimmer', sources: ['hue'] },
      { name: 'Kinderzimmer Max & Ben', sources: ['bosch', 'hue'] },
    ]);
  });

  it('cleans stored lists', () => {
    expect(sanitizeRoomList([' Flur ', 'Flur', '', 5])).toEqual(['Flur']);
    expect(sanitizeRoomList('Flur')).toEqual([]);
  });
});
