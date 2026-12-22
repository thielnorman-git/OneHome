/** Stage 2: the local model (Ollama, OpenAI-compatible). Strict JSON for intents, never a blind write. */
import type { AgentHistoryTurn, AgentIntent, AgentSettings } from '../../../shared/agent.js';
import { chatCompletion, LlmError } from './llmClient.js';
import { buildBriefingMessages, buildIntentMessages, buildSearchAnswerMessages, cleanBriefingText, requireIntentAnswer, type PromptContext } from './prompts.js';

export function isOllamaConfigured(s: AgentSettings): boolean {
  return Boolean(s.ollamaBaseUrl.trim() && s.ollamaModel.trim());
}

/** Resolves with the intent or `null` ("none"); transport problems and unusable answers throw `LlmError`. */
export async function ollamaClassify(
  s: AgentSettings,
  text: string,
  ctx: PromptContext,
  signal?: AbortSignal,
  history?: AgentHistoryTurn[]
): Promise<AgentIntent | null> {
  const answer = await chatCompletion({
    baseUrl: s.ollamaBaseUrl,
    model: s.ollamaModel,
    timeoutMs: s.ollamaTimeoutMs,
    messages: buildIntentMessages(text, ctx, history),
    json: true,
    maxTokens: 250,
    signal,
  });
  return requireIntentAnswer(answer);
}

/** The answer of a search turn, from the hits only (second call); throws `LlmError`. */
export async function ollamaSearchAnswer(
  s: AgentSettings,
  question: string,
  results: Array<{ title: string; snippet: string; host: string }>,
  signal?: AbortSignal
): Promise<string> {
  return chatCompletion({
    baseUrl: s.ollamaBaseUrl,
    model: s.ollamaModel,
    timeoutMs: s.ollamaTimeoutMs,
    messages: buildSearchAnswerMessages(question, results),
    maxTokens: 220,
    signal,
  });
}

/** Natural briefing from plain facts; throws `LlmError` when the model is unavailable or answers nothing usable. */
export async function ollamaBriefing(s: AgentSettings, facts: string, signal?: AbortSignal): Promise<string> {
  const answer = await chatCompletion({
    baseUrl: s.ollamaBaseUrl,
    model: s.ollamaModel,
    timeoutMs: s.ollamaTimeoutMs,
    messages: buildBriefingMessages(facts),
    maxTokens: 300,
    signal,
  });
  const text = cleanBriefingText(answer);
  if (!text) throw new LlmError('bad_response', 'Leere Antwort.');
  return text;
}
