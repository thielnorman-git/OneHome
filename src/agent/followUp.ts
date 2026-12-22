/**
 * Follow-up window and short conversation memory of the voice assistant.
 *
 * After a spoken answer the microphone opens again for `FOLLOW_UP_WINDOW_MS`, inside the same media pause: whoever
 * speaks continues the conversation ("Und übermorgen?"), whoever stays quiet closes it and the music comes back once.
 * The memory holds the last three exchanges for the model as context; it lives in the browser only, is dropped when
 * the window closes silently, when the turn is cut, and after `HISTORY_IDLE_MS` without a new turn.
 */
import { AGENT_HISTORY_MAX_MESSAGES, type AgentHistoryTurn } from '@shared/agent';

export const FOLLOW_UP_WINDOW_MS = 5_000;
/** The recognizer starts a moment after the voice ended, so it does not hear the tail of the speech. */
export const FOLLOW_UP_START_DELAY_MS = 300;
export const HISTORY_IDLE_MS = 60_000;

export interface ConversationMemory {
  /** Remembers one exchange (what was said, what was answered). */
  remember: (user: string, assistant: string) => void;
  /** The last turns, oldest first; empty once the memory has been idle for `HISTORY_IDLE_MS`. */
  history: () => AgentHistoryTurn[];
  clear: () => void;
}

export function createConversationMemory(now: () => number = Date.now): ConversationMemory {
  let turns: AgentHistoryTurn[] = [];
  let lastAt = 0;
  const expire = () => {
    if (turns.length > 0 && now() - lastAt > HISTORY_IDLE_MS) turns = [];
  };
  return {
    remember(user, assistant) {
      expire();
      const u = user.trim();
      const a = assistant.trim();
      if (u) turns.push({ role: 'user', text: u });
      if (a) turns.push({ role: 'assistant', text: a });
      turns = turns.slice(-AGENT_HISTORY_MAX_MESSAGES);
      lastAt = now();
    },
    history() {
      expire();
      return turns.map((t) => ({ ...t }));
    },
    clear() {
      turns = [];
    },
  };
}

export interface FollowUpWindowDeps {
  /** Starts the recognizer (the pause of the turn is still held). */
  listen: () => void;
  /** Ends the recognizer after the window ran out. */
  stop: () => void;
  /** Nothing was said: the window is closed, the caller ends the turn and releases the media pause. */
  onSilentClose: () => void;
  windowMs?: number;
}

export interface FollowUpWindow {
  open: () => void;
  /** Speech was recognised: the new turn takes over, the window is done. */
  speech: () => void;
  /** Somebody started to speak: the deadline is off, the recognizer's end or result decides. */
  hold: () => void;
  /** The recognizer ended by itself without speech (`no-speech`, a tap): same as running out. */
  ended: () => void;
  /** Closed from outside (cut turn, switched off): no callback. */
  cancel: () => void;
  isOpen: () => boolean;
}

export function createFollowUpWindow(deps: FollowUpWindowDeps): FollowUpWindow {
  let open = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const clear = () => {
    if (timer) clearTimeout(timer);
    timer = null;
  };
  const closeSilently = (stopRecognizer: boolean) => {
    if (!open) return;
    open = false;
    clear();
    if (stopRecognizer) deps.stop();
    deps.onSilentClose();
  };
  return {
    open() {
      clear();
      open = true;
      timer = setTimeout(() => closeSilently(true), deps.windowMs ?? FOLLOW_UP_WINDOW_MS);
      deps.listen();
    },
    speech() {
      if (!open) return;
      open = false;
      clear();
    },
    hold() {
      if (open) clear();
    },
    ended: () => closeSilently(false),
    cancel() {
      open = false;
      clear();
    },
    isOpen: () => open,
  };
}
