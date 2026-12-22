import { afterEach, describe, expect, it } from 'vitest';
import { chatCompletion, LlmError, type LlmRequest } from '../../server/lib/agent/llmClient.js';
import { startMockLlm, type MockLlm } from '../helpers/mockLlm';

const LM_STUDIO_REFUSAL = "'response_format.type' must be 'json_schema' or 'text'";

describe('chat completion against different backends', () => {
  let mock: MockLlm;
  afterEach(() => mock?.stop());

  const call = (extra: Partial<LlmRequest> = {}) =>
    chatCompletion({
      baseUrl: mock.baseUrl,
      model: 'm',
      messages: [{ role: 'user', content: 'hallo' }],
      timeoutMs: 2000,
      json: true,
      ...extra,
    });
  const failure = async (extra: Partial<LlmRequest> = {}) => (await call(extra).catch((e: unknown) => e)) as LlmError;

  it('asks again without response_format when the backend refuses it (LM Studio)', async () => {
    mock = await startMockLlm((r) =>
      r.body.response_format ? { status: 400, errorMessage: LM_STUDIO_REFUSAL } : { content: '{"type":"help"}' }
    );
    let fellBack = false;
    await expect(call({ onJsonFallback: () => (fellBack = true) })).resolves.toBe('{"type":"help"}');
    expect(fellBack).toBe(true);
    expect(mock.requests).toHaveLength(2);
  });

  it('does not repeat other errors and keeps status and body, without the key', async () => {
    mock = await startMockLlm(() => ({ status: 404, errorMessage: 'model not found for key SECRET123' }));
    const error = await failure({ apiKey: 'SECRET123' });
    expect(error).toMatchObject({ kind: 'http', status: 404 });
    expect(error.detail).toContain('model not found for key ***');
    expect(error.detail).not.toContain('SECRET123');
    expect(mock.requests).toHaveLength(1);
  });

  it('tells a timeout from a server that is not there', async () => {
    mock = await startMockLlm(() => ({ delayMs: 500, content: 'x' }));
    await expect(failure({ timeoutMs: 100 })).resolves.toMatchObject({ kind: 'timeout' });
    const baseUrl = mock.baseUrl;
    await mock.stop();
    const gone = await failure({ baseUrl });
    expect(gone.kind).toBe('network');
    expect(gone.detail).toContain('ECONNREFUSED');
  });
});
