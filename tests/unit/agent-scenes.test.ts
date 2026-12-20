import { describe, expect, it } from 'vitest';
import { parseAgentIntent } from '../../shared/agent';
import { parseLocalIntent, type IntentContext } from '../../server/lib/agent/intents';
import { buildIntentMessages } from '../../server/lib/agent/prompts';
import { localFailure, restoreIntent } from '../../server/lib/agent/router';
import { createCloudSanitizer } from '../../server/lib/agent/sanitize';

const ctx: IntentContext = {
  rooms: ['Wohnzimmer', 'Küche', 'Kinderzimmer', 'Bad'],
  stations: [],
  stops: [],
  scenes: [
    { name: 'Szene', room: 'Wohnzimmer' },
    { name: 'Gemütlich', room: 'Wohnzimmer' },
    { name: 'Abend im Wald', room: 'Wohnzimmer' },
    { name: 'Nachtlicht', room: 'Kinderzimmer' },
    { name: 'Gemütlich', room: 'Küche' },
    { name: 'Konzentration', room: 'Küche' },
  ],
};

const scene = (room: string, name: string) => ({ ok: true, intent: { type: 'activate_scene', room, scene: name } });

describe('scene command, rule stage', () => {
  it('the target sentence with quotes', () => {
    expect(parseLocalIntent('Aktiviere Szene "Szene" im Raum "Wohnzimmer"', ctx)).toEqual(scene('Wohnzimmer', 'Szene'));
  });

  it('typographic quotes', () => {
    expect(parseLocalIntent('Aktiviere Szene „Szene“ im Raum „Wohnzimmer“', ctx)).toEqual(scene('Wohnzimmer', 'Szene'));
    expect(parseLocalIntent('Aktiviere Szene “Nachtlicht” im Raum “Kinderzimmer”', ctx)).toEqual(scene('Kinderzimmer', 'Nachtlicht'));
  });

  it('without quotes, as speech recognition delivers it', () => {
    expect(parseLocalIntent('Aktiviere Szene Szene im Raum Wohnzimmer', ctx)).toEqual(scene('Wohnzimmer', 'Szene'));
    expect(parseLocalIntent('aktiviere szene nachtlicht im kinderzimmer', ctx)).toEqual(scene('Kinderzimmer', 'Nachtlicht'));
  });

  it('ignores case', () => {
    expect(parseLocalIntent('AKTIVIERE SZENE GEMÜTLICH IM RAUM WOHNZIMMER', ctx)).toEqual(scene('Wohnzimmer', 'Gemütlich'));
    expect(parseLocalIntent('aKtIvIeRe sZeNe "gemütlich" Im Raum "KÜCHE"', ctx)).toEqual(scene('Küche', 'Gemütlich'));
  });

  it('room first: "Schalte im Wohnzimmer auf Szene Gemütlich" and "Mach im Kinderzimmer die Szene Nachtlicht an"', () => {
    expect(parseLocalIntent('Schalte im Wohnzimmer auf Szene Gemütlich', ctx)).toEqual(scene('Wohnzimmer', 'Gemütlich'));
    expect(parseLocalIntent('Mach im Kinderzimmer die Szene Nachtlicht an', ctx)).toEqual(scene('Kinderzimmer', 'Nachtlicht'));
    expect(parseLocalIntent('Schalte in der Küche auf Szene Konzentration', ctx)).toEqual(scene('Küche', 'Konzentration'));
  });

  it('polite and trailing words do not matter', () => {
    expect(parseLocalIntent('Bitte aktiviere die Szene Gemütlich im Wohnzimmer', ctx)).toEqual(scene('Wohnzimmer', 'Gemütlich'));
    expect(parseLocalIntent('Aktiviere Szene Nachtlicht im Raum Kinderzimmer bitte', ctx)).toEqual(scene('Kinderzimmer', 'Nachtlicht'));
  });

  it('a scene name containing a preposition is not cut in half', () => {
    expect(parseLocalIntent('Aktiviere Szene Abend im Wald im Raum Wohnzimmer', ctx)).toEqual(scene('Wohnzimmer', 'Abend im Wald'));
  });

  it('without a room: a unique scene name is enough, its room is filled in', () => {
    expect(parseLocalIntent('Aktiviere Szene Nachtlicht', ctx)).toEqual(scene('Kinderzimmer', 'Nachtlicht'));
  });

  it('without a room: a name that exists in several rooms is asked back, nothing is switched', () => {
    const result = parseLocalIntent('Aktiviere Szene Gemütlich', ctx);
    expect(result).toEqual({ ok: false, code: 'scene_ambiguous', scene: 'Gemütlich', rooms: ['Wohnzimmer', 'Küche'] });
    expect(localFailure(result as Extract<typeof result, { ok: false }>).reply).toContain('In welchem Raum?');
  });

  it('unknown scene: no switching, the answer lists what exists in that room', () => {
    const result = parseLocalIntent('Aktiviere Szene Disco im Raum Wohnzimmer', ctx);
    expect(result).toMatchObject({ ok: false, code: 'scene_unknown', scene: 'disco', room: 'Wohnzimmer' });
    const reply = localFailure(result as Extract<typeof result, { ok: false }>).reply;
    expect(reply).toContain('gibt es im Raum Wohnzimmer nicht');
    expect(reply).toContain('Gemütlich');
  });

  it('a scene of another room is unknown in this one', () => {
    const result = parseLocalIntent('Aktiviere Szene Nachtlicht im Raum Wohnzimmer', ctx);
    expect(result).toMatchObject({ ok: false, code: 'scene_unknown', room: 'Wohnzimmer' });
  });

  it('unknown room', () => {
    const result = parseLocalIntent('Aktiviere Szene Szene im Raum Garage', ctx);
    expect(result).toMatchObject({ ok: false, code: 'scene_room_unknown', room: 'garage' });
    expect(localFailure(result as Extract<typeof result, { ok: false }>).reply).toContain('Garage'.toLowerCase());
  });

  it('a scene called like a light or heating command still wins over the light and heating rules', () => {
    const odd: IntentContext = { ...ctx, scenes: [{ name: 'Licht aus', room: 'Bad' }, { name: 'Heizung 21 Grad', room: 'Bad' }] };
    expect(parseLocalIntent('Aktiviere Szene Licht aus im Bad', odd)).toEqual(scene('Bad', 'Licht aus'));
    expect(parseLocalIntent('Aktiviere Szene Heizung 21 Grad im Bad', odd)).toEqual(scene('Bad', 'Heizung 21 Grad'));
  });

  it('without scenes in the scope the rule stage stays out (a model may look at it)', () => {
    expect(parseLocalIntent('Aktiviere Szene Szene im Raum Wohnzimmer', { ...ctx, scenes: undefined })).toBeNull();
  });

  it('questions and talk about scenes are not commands', () => {
    expect(parseLocalIntent('Welche Szenen gibt es im Wohnzimmer?', ctx)).toBeNull();
    expect(parseLocalIntent('Was ist eine Szene', ctx)).toBeNull();
  });

  it('existing commands are untouched', () => {
    expect(parseLocalIntent('Licht im Wohnzimmer aus', ctx)).toEqual({
      ok: true,
      intent: { type: 'set_light', room: 'Wohnzimmer', on: false },
    });
  });
});

describe('scene intent from a model', () => {
  it('is validated: needs a scene, room optional, lengths bounded', () => {
    expect(parseAgentIntent({ type: 'activate_scene', room: 'Wohnzimmer', scene: ' Szene ' })).toEqual({
      type: 'activate_scene',
      room: 'Wohnzimmer',
      scene: 'Szene',
    });
    expect(parseAgentIntent({ type: 'activate_scene', scene: 'Szene' })).toEqual({ type: 'activate_scene', room: null, scene: 'Szene' });
    expect(parseAgentIntent({ type: 'activate_scene', room: '  ', scene: 'Szene' })).toMatchObject({ room: null });
    expect(parseAgentIntent({ type: 'activate_scene', room: 'Wohnzimmer' })).toBeNull();
    expect(parseAgentIntent({ type: 'activate_scene', room: 'Wohnzimmer', scene: '' })).toBeNull();
    expect(parseAgentIntent({ type: 'activate_scene', room: 5, scene: 'x' })).toBeNull();
    expect(parseAgentIntent({ type: 'activate_scene', room: 'a'.repeat(200), scene: 'b'.repeat(200) })).toMatchObject({
      room: 'a'.repeat(80),
      scene: 'b'.repeat(80),
    });
  });

  it('the prompt carries the tool schema, the few-shot example and the known scenes', () => {
    const messages = buildIntentMessages('Mach es gemütlich', {
      nowLabel: 'x',
      rooms: ['Wohnzimmer'],
      stations: [],
      calendars: [],
      scenes: [{ name: 'Szene', room: 'Wohnzimmer' }],
    });
    const system = messages[0].content;
    expect(system).toContain('activate_scene');
    expect(system).toContain('Aktiviere Szene "Szene" im Raum "Wohnzimmer" -> {"type":"activate_scene","room":"Wohnzimmer","scene":"Szene"}');
    expect(system).toContain('Wohnzimmer: Szene');
  });

  it('Gemini path: placeholders go out, the room and scene come back before the tool runs', () => {
    const sanitizer = createCloudSanitizer({ names: ['Lina'], rooms: ['Wohnzimmer', 'Kinderzimmer'] }, true);
    const cloudText = sanitizer.clean('Aktiviere Szene "Szene" im Raum "Wohnzimmer"');
    expect(cloudText).not.toContain('Wohnzimmer');
    const placeholder = /RAUM_\d+/.exec(cloudText)![0];
    // The cloud answers with the placeholder it was given
    const fromCloud = parseAgentIntent({ type: 'activate_scene', room: placeholder, scene: 'Szene' })!;
    expect(restoreIntent(fromCloud, sanitizer.restore)).toEqual({ type: 'activate_scene', room: 'Wohnzimmer', scene: 'Szene' });
    // Scene names that hold a room or person name are pseudonymised on the way out and restored on the way back
    const hidden = sanitizer.clean('Lina im Kinderzimmer');
    expect(hidden).not.toMatch(/Lina|Kinderzimmer/);
    const back = restoreIntent(
      { type: 'activate_scene', room: /RAUM_\d+/.exec(hidden)![0], scene: /PERSON_\d+/.exec(hidden)![0] },
      sanitizer.restore
    );
    expect(back).toEqual({ type: 'activate_scene', room: 'Kinderzimmer', scene: 'Lina' });
  });
});
