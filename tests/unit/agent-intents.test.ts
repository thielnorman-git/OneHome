import { describe, expect, it } from 'vitest';
import { parseLocalIntent, type IntentContext } from '../../server/lib/agent/intents';

const ctx: IntentContext = {
  rooms: ['Wohnzimmer', 'Kinderzimmer', 'Bad', 'Max & Ben'],
  stations: ['Radio Eins', 'Antenne Brandenburg'],
  stops: ['S+U Alexanderplatz Bhf (Berlin)', 'S Wuhletal'],
};
const parse = (text: string) => parseLocalIntent(text, ctx);

describe('stage 1: deterministic intents', () => {
  it('switches a light off and on in a named room', () => {
    expect(parse('Schalte das Licht im Wohnzimmer aus')).toEqual({
      ok: true,
      intent: { type: 'set_light', room: 'Wohnzimmer', on: false },
    });
    expect(parse('Mach die Lampe im Kinderzimmer an')).toEqual({
      ok: true,
      intent: { type: 'set_light', room: 'Kinderzimmer', on: true },
    });
  });

  it('takes brightness in percent and "alle" for every room', () => {
    expect(parse('Licht im Bad auf 40 Prozent')).toEqual({
      ok: true,
      intent: { type: 'set_light', room: 'Bad', brightness: 40 },
    });
    expect(parse('Alle Lichter aus')).toEqual({ ok: true, intent: { type: 'set_light', room: 'ALL', on: false } });
  });

  it('leaves the room open when none is named (the answer asks)', () => {
    expect(parse('Licht aus')).toEqual({ ok: true, intent: { type: 'set_light', room: null, on: false } });
  });

  it('does not guess a command with both "an" and "aus"', () => {
    expect(parse('Licht im Bad an und aus')).toBeNull();
  });

  it('matches a room with a German ending and a name with "&"', () => {
    expect(parse('Licht im Kinderzimmers aus')).toMatchObject({ ok: true, intent: { room: 'Kinderzimmer' } });
    // Only the name as configured matches, "und" is not guessed
    expect(parse('Licht bei Max und Ben aus')).toMatchObject({ ok: true, intent: { room: null } });
    expect(parse('Licht in Max & Ben aus')).toMatchObject({ ok: true, intent: { room: 'Max & Ben' } });
  });

  it('sets heating from 5 to 30 degrees in half steps', () => {
    expect(parse('Stell die Heizung im Bad auf 21 Grad')).toEqual({
      ok: true,
      intent: { type: 'set_heating', room: 'Bad', temperature: 21 },
    });
    expect(parse('Heizung Wohnzimmer auf 20,5 Grad')).toMatchObject({ ok: true, intent: { temperature: 20.5 } });
    expect(parse('Heizung Wohnzimmer auf 5 Grad')).toMatchObject({ ok: true, intent: { temperature: 5 } });
    expect(parse('Heizung Wohnzimmer auf 30 Grad')).toMatchObject({ ok: true, intent: { temperature: 30 } });
  });

  it('refuses temperatures outside 5 to 30 instead of passing them on', () => {
    expect(parse('Heizung im Bad auf 4 Grad')).toEqual({ ok: false, code: 'heating_out_of_range', temperature: 4 });
    expect(parse('Heizung im Bad auf 31 Grad')).toEqual({ ok: false, code: 'heating_out_of_range', temperature: 31 });
    expect(parse('Thermostat auf 80 Grad')).toMatchObject({ ok: false });
  });

  it('needs a number for heating', () => {
    expect(parse('Mach die Heizung wärmer')).toBeNull();
  });

  it('plays radio only on a play command', () => {
    expect(parse('Spiel Radio Eins')).toEqual({ ok: true, intent: { type: 'play_radio', station: 'Radio Eins' } });
    expect(parse('Mach das Radio an')).toEqual({ ok: true, intent: { type: 'play_radio', station: null } });
    // "aus" is not a play command: it pauses (see agent-intents-extended)
    expect(parse('Radio aus')).toEqual({ ok: true, intent: { type: 'pause_media' } });
  });

  it('asks for delays of a line and a stop', () => {
    expect(parse('Hat die S41 Verspätung?')).toEqual({
      ok: true,
      intent: { type: 'transit_delay', line: 'S41', stop: null },
    });
    expect(parse('Wann fährt die S 8 ab Wuhletal')).toEqual({
      ok: true,
      intent: { type: 'transit_delay', line: 'S8', stop: 'S Wuhletal' },
    });
  });

  it('recognises the briefing', () => {
    for (const text of ['Tagesbriefing', 'Guten Morgen!', 'Was steht heute an?']) {
      expect(parse(text)).toEqual({ ok: true, intent: { type: 'daily_briefing' } });
    }
  });

  it('hands everything else on to a model', () => {
    expect(parse('Trag morgen um 15 Uhr Zahnarzt ein')).toBeNull();
    expect(parse('')).toBeNull();
    expect(parse('Wie hoch ist der Eiffelturm?')).toBeNull();
  });

  it('is fast (no model, no I/O)', () => {
    const start = performance.now();
    for (let i = 0; i < 500; i += 1) parse('Schalte das Licht im Wohnzimmer aus');
    expect((performance.now() - start) / 500).toBeLessThan(2);
  });
});
