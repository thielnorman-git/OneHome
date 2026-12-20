/** The agent's on/off switch. `ONEHOME_AGENT_ENABLED=0` (or `false`) always beats `settings.agent.enabled`. */
import type { IntegrationSettings } from '../../../shared/types.js';

/** True when the environment forbids the agent, whatever the settings say. */
export function isAgentHardDisabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const v = env.ONEHOME_AGENT_ENABLED?.trim().toLowerCase();
  return v === '0' || v === 'false';
}

export function isAgentEnabled(settings: IntegrationSettings, env: NodeJS.ProcessEnv = process.env): boolean {
  return !isAgentHardDisabled(env) && settings.agent?.enabled === true;
}
