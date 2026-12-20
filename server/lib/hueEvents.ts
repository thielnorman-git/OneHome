/**
 * What CLIP v2 EventStream events mean for OneHome's Hue data.
 *
 * Scenes are kept as `HueScene` with their v1 id (what `activateHueScene` and the API use) plus the v2 `uuid` the
 * stream talks about. `add` upserts, `update` patches only the fields the delta carries (a v2 update names just what
 * changed), `delete` removes. Anything this module cannot resolve on its own (a scene in a room it has never heard
 * of) is reported as `needsResync`, never guessed. All functions are pure.
 */
import type { HueScene } from '../../shared/types.js';
import type { HueEventContainer, HueResource } from './hueEventStream.js';

/** Resource types whose events change lamp state: they trigger the existing light refresh. */
export const HUE_LIGHT_EVENT_TYPES = new Set(['light', 'grouped_light', 'zigbee_connectivity', 'device_power', 'motion', 'temperature', 'light_level']);

export interface HueGroupInfo {
  /** v1 group id (`/groups/7` -> `7`), when the bridge has one. */
  v1Id?: string;
  name: string;
}

/** The v2 -> v1 lookups the scene events need. Mutated by `applyHueEvents`, rebuilt by every resync. */
export interface HueIndex {
  groups: Map<string, HueGroupInfo>;
  lights: Map<string, string>;
}

export function createHueIndex(): HueIndex {
  return { groups: new Map(), lights: new Map() };
}

/** `/scenes/abc` -> `abc`; anything else (no v1 twin) -> undefined. */
export function v1IdOf(resource: { id_v1?: string }, kind: 'scenes' | 'groups' | 'lights'): string | undefined {
  const m = new RegExp(`^/${kind}/(.+)$`).exec(resource.id_v1 ?? '');
  return m?.[1];
}

export function buildHueIndex(input: { rooms?: HueResource[]; zones?: HueResource[]; lights?: HueResource[] }): HueIndex {
  const index = createHueIndex();
  for (const g of [...(input.rooms ?? []), ...(input.zones ?? [])]) {
    if (g.id && g.metadata?.name) index.groups.set(g.id, { v1Id: v1IdOf(g, 'groups'), name: g.metadata.name });
  }
  for (const l of input.lights ?? []) {
    const v1 = v1IdOf(l, 'lights');
    if (l.id && v1) index.lights.set(l.id, v1);
  }
  return index;
}

/** Gives every v1 scene its v2 `uuid` (matched through the scene's `id_v1`). */
export function attachSceneUuids(scenes: HueScene[], v2Scenes: HueResource[]): HueScene[] {
  const byV1 = new Map<string, string>();
  for (const s of v2Scenes) {
    const v1 = v1IdOf(s, 'scenes');
    if (v1 && s.id) byV1.set(v1, s.id);
  }
  return scenes.map((s) => {
    const uuid = byV1.get(s.id);
    return uuid ? { ...s, uuid } : s;
  });
}

export interface HueEventResult {
  scenes: HueScene[];
  /** The scene list changed (add, rename, regroup, delete). */
  scenesChanged: boolean;
  /** A lamp, group, sensor or connectivity event: the existing light refresh should run. */
  lightsChanged: boolean;
  /** Something referred to an object this module has no record of: do a full resync instead of guessing. */
  needsResync: boolean;
}

const sceneLights = (r: HueResource, index: HueIndex): string[] | undefined => {
  if (!Array.isArray(r.actions)) return undefined;
  const out: string[] = [];
  for (const a of r.actions) {
    const rid = a.target?.rtype === 'light' ? a.target.rid : undefined;
    const v1 = rid ? index.lights.get(rid) : undefined;
    if (v1 && !out.includes(v1)) out.push(v1);
  }
  return out;
};

function findIndex(scenes: HueScene[], r: HueResource): number {
  const v1 = v1IdOf(r, 'scenes');
  return scenes.findIndex((s) => (r.id && s.uuid === r.id) || (v1 !== undefined && s.id === v1));
}

/**
 * Applies one batch of stream events to the scene list. Rooms and zones (names, deletions) update the index and
 * the room name of their scenes; lamp-like events only raise `lightsChanged`.
 */
export function applyHueEvents(current: HueScene[], events: HueEventContainer[], index: HueIndex): HueEventResult {
  let scenes = current;
  let scenesChanged = false;
  let lightsChanged = false;
  let needsResync = false;

  for (const container of events) {
    if (container.type !== 'add' && container.type !== 'update' && container.type !== 'delete') continue;
    for (const r of container.data ?? []) {
      if (!r || typeof r.type !== 'string') continue;

      if (HUE_LIGHT_EVENT_TYPES.has(r.type)) {
        lightsChanged = true;
        if (r.type === 'light' && r.id) {
          const v1 = v1IdOf(r, 'lights');
          if (container.type === 'delete') index.lights.delete(r.id);
          else if (v1) index.lights.set(r.id, v1);
        }
        continue;
      }

      if (r.type === 'room' || r.type === 'zone') {
        if (container.type === 'delete') {
          index.groups.delete(r.id);
          continue;
        }
        const known = index.groups.get(r.id);
        const name = r.metadata?.name ?? known?.name;
        if (!name) {
          needsResync = true;
          continue;
        }
        const v1Id = v1IdOf(r, 'groups') ?? known?.v1Id;
        index.groups.set(r.id, { v1Id, name });
        if (known && known.name !== name && v1Id) {
          const next = scenes.map((s) => (s.groupId === v1Id && s.room !== name ? { ...s, room: name } : s));
          if (next.some((s, i) => s !== scenes[i])) {
            scenes = next;
            scenesChanged = true;
          }
        }
        continue;
      }

      if (r.type !== 'scene') continue;
      const at = findIndex(scenes, r);

      if (container.type === 'delete') {
        if (at !== -1) {
          scenes = scenes.filter((_, i) => i !== at);
          scenesChanged = true;
        }
        continue;
      }

      // add, or an update for a scene we have not seen: build from what the event carries
      if (at === -1) {
        const v1 = v1IdOf(r, 'scenes');
        // A scene that exists only in v2 cannot be activated through the v1 API OneHome uses: nothing to show
        if (!v1 || !r.metadata?.name) {
          if (container.type === 'update' && v1) needsResync = true;
          continue;
        }
        let group: HueGroupInfo | undefined;
        if (r.group?.rid) {
          group = index.groups.get(r.group.rid);
          if (!group) {
            needsResync = true;
            continue;
          }
        }
        const lights = sceneLights(r, index);
        scenes = [
          ...scenes,
          {
            id: v1,
            uuid: r.id,
            name: r.metadata.name,
            ...(group?.v1Id ? { groupId: group.v1Id } : {}),
            ...(group ? { room: group.name } : {}),
            ...(lights ? { lights } : {}),
            type: group ? 'GroupScene' : 'LightScene',
          },
        ];
        scenesChanged = true;
        continue;
      }

      // update: merge the delta into the scene we hold, keep everything it does not mention
      const prev = scenes[at];
      const patch: Partial<HueScene> = {};
      if (r.id && prev.uuid !== r.id) patch.uuid = r.id;
      if (r.metadata?.name && r.metadata.name !== prev.name) patch.name = r.metadata.name;
      if (r.group?.rid) {
        const group = index.groups.get(r.group.rid);
        if (!group) {
          needsResync = true;
        } else {
          if (group.v1Id !== undefined && group.v1Id !== prev.groupId) patch.groupId = group.v1Id;
          if (group.name !== prev.room) patch.room = group.name;
        }
      }
      if (Array.isArray(r.actions)) {
        const lights = sceneLights(r, index);
        if (lights && lights.length > 0 && lights.join(',') !== (prev.lights ?? []).join(',')) patch.lights = lights;
      }
      if (Object.keys(patch).length > 0) {
        scenes = scenes.map((s, i) => (i === at ? { ...s, ...patch } : s));
        scenesChanged = true;
      }
    }
  }

  return { scenes, scenesChanged, lightsChanged, needsResync };
}
