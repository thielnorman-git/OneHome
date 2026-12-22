/** Stage 3: Gemini through its OpenAI-compatible endpoint. Only used when a key is set; input is sanitized by the caller. */
import type { AgentHistoryTurn, AgentIntent, AgentSettings } from '../../../shared/agent.js';
import { chatCompletion, LlmError } from './llmClient.js';
import { buildBriefingMessages, buildIntentMessages, buildSearchAnswerMessages, cleanBriefingText, requireIntentAnswer, type PromptContext } from './prompts.js';

export function isGeminiConfigured(s: AgentSettings): boolean {
  return Boolean(s.geminiApiKey.trim() && s.geminiBaseUrl.trim() && s.geminiModel.trim());
}

export async function geminiClassify(
  s: AgentSettings,
  text: string,
  ctx: PromptContext,
  signal?: AbortSignal,
  history?: AgentHistoryTurn[]
): Promise<AgentIntent | null> {
  const answer = await chatCompletion({
    baseUrl: s.geminiBaseUrl,
    model: s.geminiModel,
    apiKey: s.geminiApiKey,
    timeoutMs: s.geminiTimeoutMs,
    messages: buildIntentMessages(text, ctx, history),
    json: true,
    maxTokens: 250,
    signal,
  });
  return requireIntentAnswer(answer);
}

/** The answer of a search turn from public hits only (nothing of the household in it); throws `LlmError`. */
export async function geminiSearchAnswer(
  s: AgentSettings,
  question: string,
  results: Array<{ title: string; snippet: string; host: string }>,
  signal?: AbortSignal
): Promise<string> {
  return chatCompletion({
    baseUrl: s.geminiBaseUrl,
    model: s.geminiModel,
    apiKey: s.geminiApiKey,
    timeoutMs: s.geminiTimeoutMs,
    messages: buildSearchAnswerMessages(question, results),
    maxTokens: 220,
    signal,
  });
}

/** A briefing in three or four short sentences, without markdown or links. */
export async function geminiBriefing(s: AgentSettings, facts: string, signal?: AbortSignal): Promise<string> {
  const answer = await chatCompletion({
    baseUrl: s.geminiBaseUrl,
    model: s.geminiModel,
    apiKey: s.geminiApiKey,
    timeoutMs: s.geminiTimeoutMs,
    messages: buildBriefingMessages(facts),
    maxTokens: 300,
    signal,
  });
  const text = cleanBriefingText(answer);
  if (!text) throw new LlmError('bad_response', 'Leere Antwort.');
  return text;
}
