/** Evaluates the automation rules against the live snapshot. */
import { type SmartHomeActionRequest } from '../../shared/types.js';
import { evaluateAutomations } from '../automations.js';
import { type AppContext } from '../context.js';

export function createAutomationRunner(
  ctx: AppContext,
  deps: {
    broadcastSnapshot: () => void;
    performEntityActionOnSnapshot: (
      entityId: string,
      req: SmartHomeActionRequest
    ) => Promise<{ ok: boolean; newState?: string; error?: string }>;
  }
) {
  const { state } = ctx;
  const { broadcastSnapshot, performEntityActionOnSnapshot } = deps;

  async function runAutomationPass(forceRuleId?: string): Promise<void> {
    const { updatedRules, newLogs } = await evaluateAutomations({
      rules: state.settings.automations,
      devices: state.snapshot.devices,
      smartHome: state.snapshot.smartHome,
      calendarEvents: state.snapshot.calendarEvents,
      cooldownMin: state.settings.automationCooldownMin,
      performEntityAction: performEntityActionOnSnapshot,
      forceRuleId,
    });

    state.settings = { ...state.settings, automations: updatedRules };
    if (newLogs.length) {
      state.automationLogs = [...newLogs, ...state.automationLogs].slice(0, 40);
    }
    state.snapshot = {
      ...state.snapshot,
      automations: updatedRules,
      automationLogs: state.automationLogs,
    };
    broadcastSnapshot();
  }

  return {
    runAutomationPass,
  };
}
