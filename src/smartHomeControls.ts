/**
 * Optimistic state for Smart Home controls. A change shows at once, is sent after a short pause (or on
 * release), and then stays on screen for a moment so an older snapshot cannot make the control jump
 * back.
 *
 * - `slot` names one control. Only its latest value is ever sent.
 * - `lane` names the device behind it. A lane has at most one request under way; further changes wait,
 *   so requests neither pile up nor overtake each other.
 */
import type { SmartHomeActionRequest, SmartHomeEntity } from '@shared/types';

export const DEBOUNCE_MS = 200;
export const HOLD_MS = 3000;

export interface EntityPatch {
  id: string;
  state?: string;
  numericValue?: number;
  attributes?: SmartHomeEntity['attributes'];
}

export interface ControlChange {
  slot: string;
  lane: string;
  patches: EntityPatch[];
  /** Resolves to false if the change was rejected; the control then shows the server value again. */
  send: () => Promise<boolean | void>;
  /** For taps (power, mode): do not wait for more input. */
  immediate?: boolean;
}

interface Entry {
  change: ControlChange;
  /** Order of the latest change, so that the newest patch wins. */
  seq: number;
  /** Position in the lane's queue, unset while nothing waits to be sent. */
  queued?: number;
  dirty: boolean;
  sending: boolean;
  debounce?: ReturnType<typeof setTimeout>;
  hold?: ReturnType<typeof setTimeout>;
}

export function createControlStore({ debounceMs = DEBOUNCE_MS, holdMs = HOLD_MS } = {}) {
  const entries = new Map<string, Entry>();
  const busy = new Set<string>();
  const listeners = new Set<() => void>();
  let version = 0;
  let sequence = 0;

  function notify() {
    version += 1;
    for (const listener of listeners) listener();
  }

  function remove(slot: string) {
    const entry = entries.get(slot);
    if (!entry) return;
    clearTimeout(entry.debounce);
    clearTimeout(entry.hold);
    entries.delete(slot);
    notify();
  }

  async function pump(lane: string): Promise<void> {
    if (busy.has(lane)) return;
    const next = [...entries.values()]
      .filter((e) => e.change.lane === lane && e.queued !== undefined)
      .sort((a, b) => a.queued! - b.queued!)[0];
    if (!next) return;

    busy.add(lane);
    next.queued = undefined;
    next.dirty = false;
    next.sending = true;
    let accepted = false;
    try {
      accepted = (await next.change.send()) !== false;
    } catch {
      accepted = false;
    }
    next.sending = false;
    busy.delete(lane);

    // A newer value is on its way: it decides what is shown
    if (!next.dirty && entries.get(next.change.slot) === next) {
      if (accepted) next.hold = setTimeout(() => remove(next.change.slot), holdMs);
      else remove(next.change.slot);
    }
    void pump(lane);
  }

  function ready(entry: Entry) {
    clearTimeout(entry.debounce);
    if (!entry.dirty) return;
    entry.queued ??= ++sequence;
    void pump(entry.change.lane);
  }

  return {
    change(change: ControlChange) {
      const entry: Entry = entries.get(change.slot) ?? { change, seq: 0, dirty: false, sending: false };
      clearTimeout(entry.debounce);
      clearTimeout(entry.hold);
      entry.change = change;
      entry.seq = ++sequence;
      entry.dirty = true;
      entry.queued = undefined;
      entries.set(change.slot, entry);
      if (change.immediate) {
        // A tap must not overtake a value that still waits for its pause
        for (const other of entries.values()) {
          if (other !== entry && other.change.lane === change.lane) ready(other);
        }
        ready(entry);
      } else {
        entry.debounce = setTimeout(() => ready(entry), debounceMs);
      }
      notify();
    },

    /** The control was released: send now instead of waiting for the pause. */
    commit(slot: string) {
      const entry = entries.get(slot);
      if (entry) ready(entry);
    },

    commitAll() {
      for (const entry of entries.values()) ready(entry);
    },

    /** Gives up what is only being held for these devices, e.g. when a scene sets them anew. */
    release(ids: string[]) {
      for (const [slot, entry] of entries) {
        if (entry.dirty || entry.sending) continue;
        if (entry.change.patches.some((p) => ids.includes(p.id))) remove(slot);
      }
    },

    apply(entities: SmartHomeEntity[]): SmartHomeEntity[] {
      if (entries.size === 0) return entities;
      const patches = new Map<string, EntityPatch>();
      for (const entry of [...entries.values()].sort((a, b) => a.seq - b.seq)) {
        for (const patch of entry.change.patches) {
          const previous = patches.get(patch.id);
          patches.set(patch.id, {
            ...previous,
            ...patch,
            attributes: { ...previous?.attributes, ...patch.attributes },
          });
        }
      }
      return entities.map((entity) => {
        const patch = patches.get(entity.id);
        return patch ? { ...entity, ...patch, attributes: { ...entity.attributes, ...patch.attributes } } : entity;
      });
    },

    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    getVersion: () => version,
  };
}

export type ControlStore = ReturnType<typeof createControlStore>;

/** Actions that come in streams while a finger moves; everything else is a tap. */
export const CONTINUOUS_ACTIONS: ReadonlySet<SmartHomeActionRequest['action']> = new Set([
  'set_brightness',
  'set_color',
  'set_color_temp',
  'set_temperature',
  'set_position',
  'set_calibration',
]);

/** What a device will look like once the action arrived. */
export function patchFor(entity: SmartHomeEntity, req: SmartHomeActionRequest): EntityPatch {
  const id = entity.id;
  switch (req.action) {
    case 'turn_on':
      return { id, state: 'on' };
    case 'turn_off':
      return { id, state: 'off' };
    case 'set_brightness':
      return { id, numericValue: req.value, state: (req.value ?? 0) > 0 ? 'on' : 'off' };
    case 'set_position':
      return { id, numericValue: req.value, state: (req.value ?? 0) > 0 ? 'open' : 'closed' };
    case 'set_temperature':
      return { id, numericValue: req.value, state: 'heat' };
    case 'set_mode':
      return req.mode
        ? { id, state: 'heat', attributes: { operationMode: req.mode } }
        : { id };
    case 'set_schedule':
      return req.schedule
        ? {
            id,
            state: 'heat',
            attributes: {
              activeSchedule: req.schedule,
              boostMode: req.schedule === 'BOOST',
              ...(req.schedule === 'BOOST' ? {} : { operationMode: 'AUTOMATIC' }),
            },
          }
        : { id };
    case 'set_calibration':
      return { id, attributes: req.offset === undefined ? {} : { temperatureOffset: req.offset } };
    case 'set_color':
      return { id, state: 'on', attributes: req.hexColor ? { hexColor: req.hexColor } : {} };
    case 'set_color_temp':
      return { id, state: 'on', attributes: req.colorTempK === undefined ? {} : { colorTempK: req.colorTempK } };
    default:
      return { id };
  }
}

/** Brightness shown for a group of lights: the average of those that are on. */
export function groupBrightness(lights: SmartHomeEntity[]): number {
  const on = lights.filter((l) => l.state === 'on');
  if (on.length === 0) return 0;
  return Math.round(on.reduce((sum, l) => sum + (typeof l.numericValue === 'number' ? l.numericValue : 100), 0) / on.length);
}

/** The lamps a Hue scene sets. */
export function sceneLights(entities: SmartHomeEntity[], lightIds: string[] | undefined): SmartHomeEntity[] {
  return entities.filter(
    (e) => e.source === 'hue' && e.domain === 'light' && e.entityId !== undefined && lightIds?.includes(e.entityId)
  );
}
