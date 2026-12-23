/**
 * A tiny shared view of the assistant for places that only need its trigger: the shell header and the screensaver.
 * `AgentPanel` owns the one `useAgent()` instance and publishes what the triggers need; a trigger anywhere calls
 * `tapAgent()`. Nothing here talks to the server, and nothing is kept while the agent is off.
 */
import { useSyncExternalStore } from 'react';
import type { AgentPhase } from './useAgent';

export interface AgentUiState {
  /** The agent is on and this device has a session: a trigger may be shown. */
  available: boolean;
  phase: AgentPhase;
  /** The screensaver is open: it has its own trigger, the header's steps aside. */
  screensaver: boolean;
  /** A header trigger is visible right now: the floating one steps aside (exactly one trigger on screen). */
  headerSlot: boolean;
  /** The kiosk view is on screen. */
  kiosk: boolean;
  /** The wake word is on for this device: its place stays reserved (`AgentWakeSlot`). */
  wakeArmed: boolean;
  wakeHearing: boolean;
  /** Diagnosis line of the wake word, `null` while there is nothing to report. */
  wakeDiagnosis: string | null;
}

const INITIAL: AgentUiState = {
  available: false,
  phase: 'idle',
  screensaver: false,
  headerSlot: false,
  kiosk: false,
  wakeArmed: false,
  wakeHearing: false,
  wakeDiagnosis: null,
};

let state: AgentUiState = INITIAL;
let onTap: (() => void) | null = null;
const listeners = new Set<() => void>();

function update(patch: Partial<AgentUiState>): void {
  const next = { ...state, ...patch };
  if ((Object.keys(next) as (keyof AgentUiState)[]).every((key) => next[key] === state[key])) return;
  state = next;
  for (const l of listeners) l();
}

/** Called by `AgentPanel`: what the triggers and the wake-word slot show and what a tap does. */
export function publishAgent(
  next: Omit<AgentUiState, 'headerSlot'>,
  tap: (() => void) | null
): void {
  onTap = tap;
  update(next);
}
/** The header trigger says whether it is on screen (wide enough, agent available). */
export function setAgentHeaderSlot(visible: boolean): void {
  update({ headerSlot: visible });
}

export function tapAgent(): void {
  onTap?.();
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};

export function useAgentUi(): AgentUiState {
  return useSyncExternalStore(subscribe, () => state, () => INITIAL);
}
