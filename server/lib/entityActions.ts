/** Smart Home actions applied to the live snapshot. */
import { batteryKeyOf, batteryPercent, reportedEntity } from '../../shared/battery.js';
import { applyStoredBatteryResets, setBatteryReset } from '../batteryResets.js';
import { type SmartHomeActionRequest } from '../../shared/types.js';
import { executeSmartHomeAction, setHueSceneBrightness } from '../integrations.js';
import { kelvinToMirek, mirekToKelvin } from '../hueColor.js';
import { computeStats } from './snapshotStats.js';
import { isSeedEntity, isSeedScene, simulateSeedAction } from './seedSmartHome.js';
import { type AppContext } from '../context.js';

export function createEntityActions(
  ctx: AppContext,
  deps: { broadcastSnapshot: () => void; scheduleHueLiveRefresh: (delayMs?: number) => void }
) {
  const { state } = ctx;
  const { broadcastSnapshot, scheduleHueLiveRefresh } = deps;

  async function performEntityActionOnSnapshot(
    entityId: string,
    req: SmartHomeActionRequest
  ): Promise<{ ok: boolean; newState?: string; error?: string }> {
    const entity = state.snapshot.smartHome.find((e) => e.id === entityId || e.entityId === entityId);
    if (!entity) return { ok: false, error: 'Entity not found' };

    // Seeded test devices have no hardware behind them: the command is simulated
    const res = isSeedEntity(entity.id)
      ? simulateSeedAction(entity, req)
      : await executeSmartHomeAction(entity, req, state.settings);
    if (!res.ok) return res;

    state.snapshot = {
      ...state.snapshot,
      smartHome: state.snapshot.smartHome.map((e) => {
        if (e.id !== entity.id) return e;
        const updatedAttrs = { ...e.attributes };
        if (req.action === 'set_color' && req.hexColor) {
          updatedAttrs.hexColor = req.hexColor;
          updatedAttrs.colorHex = req.hexColor;
        }
        if (req.action === 'set_color_temp') {
          const kelvin =
            typeof req.colorTempK === 'number'
              ? req.colorTempK
              : typeof req.colorTempMirek === 'number' && req.colorTempMirek > 0
                ? mirekToKelvin(req.colorTempMirek)
                : undefined;
          if (kelvin !== undefined) {
            updatedAttrs.colorTempK = kelvin;
            updatedAttrs.colorTemp = `${kelvin}K`;
            updatedAttrs.colorTempMirek = kelvinToMirek(kelvin);
          }
        }
        if (req.action === 'set_effect' && req.effect) updatedAttrs.effect = req.effect;
        if (req.action === 'set_mode' && req.mode) {
          updatedAttrs.operationMode = req.mode;
        }
        if (req.action === 'set_calibration' && typeof req.offset === 'number') {
          updatedAttrs.temperatureOffset = req.offset;
        }
        if (req.action === 'set_schedule' && req.schedule) {
          updatedAttrs.activeSchedule = req.schedule;
          updatedAttrs.boostMode = req.schedule === 'BOOST';
          if (req.schedule !== 'BOOST') updatedAttrs.operationMode = 'AUTOMATIC';
        }
        return {
          ...e,
          state: res.newState ?? e.state,
          numericValue: res.newNumericValue ?? e.numericValue,
          attributes: updatedAttrs,
          lastUpdated: new Date().toISOString(),
        };
      }),
    };
    state.snapshot.stats = computeStats(state.snapshot);
    broadcastSnapshot();
    if (entity.source === 'hue') {
      scheduleHueLiveRefresh(250);
    }
    return { ok: true, newState: res.newState };
  }

  /** Brightness for all lamps of a Hue scene, with one snapshot update for the whole group. */
  async function dimHueScene(
    sceneId: string,
    percent: number
  ): Promise<{ ok: boolean; count?: number; status?: number; error?: string }> {
    const scene = state.snapshot.hueScenes?.find((s) => s.id === sceneId);
    if (!scene) return { ok: false, status: 404, error: 'Scene not found' };
    const lightIds = state.snapshot.smartHome
      .filter((e) => e.source === 'hue' && e.domain === 'light' && e.controllable && e.entityId)
      .map((e) => e.entityId as string)
      .filter((id) => scene.lights?.includes(id));
    if (lightIds.length === 0) return { ok: false, status: 400, error: 'Scene has no controllable lamps' };

    const res = isSeedScene(scene.id)
      ? { ok: true, lightIds, error: undefined as string | undefined }
      : await setHueSceneBrightness(scene, lightIds, percent, state.settings);
    if (!res.ok) return { ok: false, status: 400, error: res.error };

    const now = new Date().toISOString();
    state.snapshot = {
      ...state.snapshot,
      smartHome: state.snapshot.smartHome.map((e) =>
        e.source === 'hue' && e.domain === 'light' && e.entityId && res.lightIds.includes(e.entityId)
          ? { ...e, state: 'on', numericValue: percent, lastUpdated: now }
          : e
      ),
    };
    state.snapshot.stats = computeStats(state.snapshot);
    broadcastSnapshot();
    scheduleHueLiveRefresh(250);
    return { ok: true, count: res.lightIds.length };
  }

  /** Marks or unmarks the battery of an entity's device as replaced. */
  function setBatteryReplaced(entityId: string, replaced: boolean): { ok: boolean; status?: number; error?: string } {
    const entity = state.snapshot.smartHome.find((e) => e.id === entityId);
    if (!entity) return { ok: false, status: 404, error: 'Entity not found' };
    const level = batteryPercent(reportedEntity(entity));
    if (level === null) return { ok: false, status: 400, error: 'This device reports no battery.' };
    setBatteryReset(batteryKeyOf(entity), replaced ? { at: new Date().toISOString(), reportedPct: level } : null);
    state.snapshot = { ...state.snapshot, smartHome: applyStoredBatteryResets(state.snapshot.smartHome) };
    broadcastSnapshot();
    return { ok: true };
  }

  return {
    performEntityActionOnSnapshot, setBatteryReplaced,
    dimHueScene,
  };
}
