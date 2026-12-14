/** Smart Home actions applied to the live snapshot. */
import { type SmartHomeActionRequest } from '../../shared/types.js';
import { executeSmartHomeAction } from '../integrations.js';
import { computeStats } from './snapshotStats.js';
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

    const res = await executeSmartHomeAction(entity, req, state.settings);
    if (!res.ok) return res;

    state.snapshot = {
      ...state.snapshot,
      smartHome: state.snapshot.smartHome.map((e) => {
        if (e.id !== entity.id) return e;
        const updatedAttrs = { ...e.attributes };
        if (req.action === 'set_color' && req.hexColor) updatedAttrs.hexColor = req.hexColor;
        if (req.action === 'set_color_temp' && typeof req.colorTempK === 'number') {
          updatedAttrs.colorTempK = req.colorTempK;
          updatedAttrs.colorTemp = `${req.colorTempK}K`;
        }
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

  return {
    performEntityActionOnSnapshot,
  };
}
