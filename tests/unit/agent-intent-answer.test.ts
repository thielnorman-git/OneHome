import { describe, expect, it } from 'vitest';
import { requireIntentAnswer } from '../../server/lib/agent/prompts.js';

describe('classification answer of a model', () => {
  it('keeps an intent and stays silent about an honest "none"', () => {
    expect(requireIntentAnswer('```json\n{"type":"help"}\n```')).toEqual({ type: 'help' });
    expect(requireIntentAnswer('{"type":"none"}')).toBeNull();
    expect(requireIntentAnswer('{"intent":{"type":"none"}}')).toBeNull();
  });

  it('reports an answer without a valid command, without quoting it', () => {
    for (const answer of ['Gern! Das Wetter wird schön.', '{"type":"open_door"}', '{"type":']) {
      expect(() => requireIntentAnswer(answer)).toThrow(expect.objectContaining({ kind: 'bad_response' }));
      expect(() => requireIntentAnswer(answer)).not.toThrow(/Wetter|open_door/);
    }
  });
});
