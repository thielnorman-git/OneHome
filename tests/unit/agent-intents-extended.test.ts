import { describe, expect, it } from 'vitest';
import { parseAgentIntent } from '../../shared/agent';
import { parseDay, parseLocalIntent, parseShoppingItem, type IntentContext } from '../../server/lib/agent/intents';
import { reply } from '../../server/lib/agent/templates';

const ctx: IntentContext = {
  rooms: ['Wohnzimmer', 'Kinderzimmer', 'Bad'],
  stations: ['Radio Eins'],
  stops: ['S Wuhletal'],
  scenes: [
    { name: 'Abend', room: 'Wohnzimmer' },
    { name: 'Nacht', room: 'Kinderzimmer' },
  ],
};
const intentOf = (text: string) => {
  const r = parseLocalIntent(text, ctx);
  return r && r.ok ? r.intent : r;
};

describe('relative days (one helper)', () => {
  it('maps heute, morgen, übermorgen and the week', () => {
    expect(parseDay('wie wird das wetter heute')).toMatchObject({ dayOffset: 0, explicit: true });
    expect(parseDay('termine morgen')).toMatchObject({ dayOffset: 1, explicit: true });
    expect(parseDay('wetter übermorgen')).toMatchObject({ dayOffset: 2 });
    expect(parseDay('termine diese woche')).toMatchObject({ week: true });
    expect(parseDay('aufgaben')).toMatchObject({ dayOffset: 0, explicit: false });
  });

  it('reads "heute Morgen" as today and "Guten Morgen" as a greeting', () => {
    expect(parseDay('was ist heute morgen')).toMatchObject({ dayOffset: 0 });
    expect(parseDay('guten morgen')).toMatchObject({ dayOffset: 0, explicit: false });
  });

  it('flags days it cannot answer', () => {
    expect(parseDay('termine nächste woche').unsupported).toBe(true);
    expect(parseDay('wetter am freitag').unsupported).toBe(true);
    expect(parseDay('wetter am wochenende').unsupported).toBe(true);
  });
});

describe('weather', () => {
  it.each([
    ['Wie wird das Wetter morgen?', 1],
    ['Wie ist das Wetter heute?', 0],
    ['Regnet es morgen?', 1],
    ['Wie warm wird es?', 0],
    ['Brauche ich einen Schirm?', 0],
    ['Wetter übermorgen', 2],
  ])('%s', (text, dayOffset) => {
    expect(intentOf(text)).toEqual({ type: 'weather', dayOffset });
  });

  it('leaves the heating alone and the unsupported days to a model', () => {
    expect(intentOf('Heizung im Bad auf 21 Grad')).toMatchObject({ type: 'set_heating' });
    expect(intentOf('Wie wird das Wetter am Freitag?')).toBeNull();
  });
});

describe('appointments', () => {
  it.each([
    ['Welche Termine stehen morgen an?', { dayOffset: 1, range: 'day' }],
    ['Was ist morgen im Kalender?', { dayOffset: 1, range: 'day' }],
    ['Hab ich morgen was vor?', { dayOffset: 1, range: 'day' }],
    ['Was steht morgen an?', { dayOffset: 1, range: 'day' }],
    ['Termine heute', { dayOffset: 0, range: 'day' }],
    ['Termine übermorgen', { dayOffset: 2, range: 'day' }],
    ['Termine diese Woche', { dayOffset: 0, range: 'week' }],
    ['Was steht diese Woche an?', { dayOffset: 0, range: 'week' }],
    ['Nächster Termin?', { dayOffset: 0, range: 'next' }],
    ['Wann ist mein nächster Termin', { dayOffset: 0, range: 'next' }],
  ])('%s', (text, expected) => {
    expect(intentOf(text)).toEqual({ type: 'list_events', ...expected });
  });

  it('keeps writing and deleting away from the read rule', () => {
    expect(intentOf('Trag morgen um 15 Uhr einen Termin ein')).toBeNull();
    expect(intentOf('Lösche den Termin morgen')).toBeNull();
    expect(intentOf('Termine nächste Woche')).toBeNull();
  });

  it('keeps today\'s "Was steht heute an?" as the briefing', () => {
    expect(intentOf('Was steht heute an?')).toEqual({ type: 'daily_briefing' });
  });
});

describe('to-dos', () => {
  it.each([
    ['Welche Aufgaben stehen heute an?', { dayOffset: 0, range: 'day' }],
    ['Welche Aufgaben stehen morgen an?', { dayOffset: 1, range: 'day' }],
    ['Welche Aufgaben sind offen?', { dayOffset: 0, range: 'open' }],
    ['Offene Aufgaben', { dayOffset: 0, range: 'open' }],
    ['To-dos', { dayOffset: 0, range: 'open' }],
    ['Was muss ich noch machen?', { dayOffset: 0, range: 'open' }],
  ])('%s', (text, expected) => {
    expect(intentOf(text)).toEqual({ type: 'list_todos', ...expected });
  });

  it('does not take a command that changes a task', () => {
    expect(intentOf('Füge eine Aufgabe hinzu')).toBeNull();
    expect(intentOf('Aufgabe Zimmer aufräumen erledigt')).toBeNull();
  });
});

describe('shopping list', () => {
  it.each([
    'Was steht auf der Einkaufsliste?',
    'Was müssen wir einkaufen?',
    'Einkaufsliste vorlesen',
    'Einkaufsliste',
  ])('reads: %s', (text) => {
    expect(intentOf(text)).toEqual({ type: 'list_shopping' });
  });

  it('adds one or several items, with quantities', () => {
    expect(intentOf('Setz Milch auf die Einkaufsliste')).toEqual({
      type: 'add_shopping_item',
      items: [{ name: 'Milch', quantity: null }],
    });
    expect(intentOf('Füge 2 Liter Milch und Brot zur Einkaufsliste hinzu')).toEqual({
      type: 'add_shopping_item',
      items: [
        { name: 'Milch', quantity: '2 Liter' },
        { name: 'Brot', quantity: null },
      ],
    });
    expect(intentOf('Schreib zwei Packungen Nudeln auf die Einkaufsliste')).toEqual({
      type: 'add_shopping_item',
      items: [{ name: 'Nudeln', quantity: '2 Packungen' }],
    });
  });

  it('does not delete from the list', () => {
    expect(intentOf('Lösche Milch von der Einkaufsliste')).toBeNull();
  });

  it('cleans a spoken item', () => {
    expect(parseShoppingItem('eine gurke')).toEqual({ name: 'Gurke', quantity: null });
    expect(parseShoppingItem('500 g butter')).toEqual({ name: 'Butter', quantity: '500 g' });
  });
});

describe('media, help and scene brightness', () => {
  it.each(['Musik aus', 'Mach die Musik aus', 'Musik pausieren', 'Radio aus', 'Pause', 'Stopp'])('pauses: %s', (text) => {
    expect(intentOf(text)).toEqual({ type: 'pause_media' });
  });

  it.each(['Musik weiter', 'Weiter', 'Play', 'Musik fortsetzen'])('resumes: %s', (text) => {
    expect(intentOf(text)).toEqual({ type: 'resume_media' });
  });

  it('still starts a station on a play command', () => {
    expect(intentOf('Spiel Radio Eins')).toEqual({ type: 'play_radio', station: 'Radio Eins' });
  });

  it.each(['Was kannst du?', 'Hilfe', 'Was kannst du alles?'])('help: %s', (text) => {
    expect(intentOf(text)).toEqual({ type: 'help' });
  });

  it('dims a scene by percent, in either word order', () => {
    expect(intentOf('Szene Abend im Wohnzimmer auf 40 Prozent')).toEqual({
      type: 'set_scene_brightness',
      room: 'Wohnzimmer',
      scene: 'Abend',
      brightness: 40,
    });
    expect(intentOf('Dimme die Szene Abend im Wohnzimmer auf 25 %')).toMatchObject({
      type: 'set_scene_brightness',
      brightness: 25,
    });
    // Without the word "Szene" a percentage is still a light command
    expect(intentOf('Licht im Bad auf 40 Prozent')).toMatchObject({ type: 'set_light', brightness: 40 });
  });

  it('answers an unknown scene while dimming instead of switching', () => {
    expect(intentOf('Szene Gruselnacht im Wohnzimmer auf 40 Prozent')).toMatchObject({ ok: false, code: 'scene_unknown' });
  });
});

describe('model output for the new intents', () => {
  it('validates days, ranges and items', () => {
    expect(parseAgentIntent({ type: 'weather', dayOffset: 2 })).toEqual({ type: 'weather', dayOffset: 2 });
    expect(parseAgentIntent({ type: 'weather', day: 'morgen' })).toEqual({ type: 'weather', dayOffset: 1 });
    expect(parseAgentIntent({ type: 'weather', dayOffset: 5 })).toBeNull();
    expect(parseAgentIntent({ type: 'list_events', dayOffset: 1, range: 'week' })).toEqual({
      type: 'list_events',
      dayOffset: 1,
      range: 'week',
    });
    expect(parseAgentIntent({ type: 'list_todos', range: 'open' })).toEqual({ type: 'list_todos', dayOffset: 0, range: 'open' });
    expect(parseAgentIntent({ type: 'add_shopping_item', name: 'Milch' })).toEqual({
      type: 'add_shopping_item',
      items: [{ name: 'Milch', quantity: null }],
    });
    expect(parseAgentIntent({ type: 'add_shopping_item', items: [] })).toBeNull();
    expect(parseAgentIntent({ type: 'set_scene_brightness', room: 'Bad', scene: 'Abend', brightness: 500 })).toMatchObject({
      brightness: 100,
    });
    expect(parseAgentIntent({ type: 'pause_media' })).toEqual({ type: 'pause_media' });
    expect(parseAgentIntent({ type: 'help' })).toEqual({ type: 'help' });
  });
});

describe('spoken answers', () => {
  it('weather in one or two sentences', () => {
    expect(reply.weather({ dayOffset: 1, condition: 'Bewölkt', min: 3, max: 7, precipProb: 40 })).toBe(
      'Morgen wird es bewölkt bei 3 bis 7 Grad, Regenwahrscheinlichkeit 40 Prozent.'
    );
    expect(reply.weather({ dayOffset: 0, condition: 'Leichter Regen', min: 2, max: 6, precipProb: 10, tempNow: 4 })).toBe(
      'Heute: Leichter Regen bei 2 bis 6 Grad. Aktuell sind es 4 Grad.'
    );
  });

  it('the fallback and the help name what the assistant can do, without markdown or links', () => {
    expect(reply.fallback).toContain('Terminen, Wetter, Aufgaben, Einkaufsliste, Licht oder Szenen');
    for (const text of [reply.fallback, reply.help]) expect(text).not.toMatch(/[*_`#]|https?:/);
  });

  it('lists appointments and says so when there are none', () => {
    expect(reply.eventsDay({ when: 'morgen' }, [])).toBe('Morgen stehen keine Termine an.');
    expect(
      reply.eventsDay({ when: 'morgen' }, [
        { time: '10:00', title: 'Zahnarzt', dayLabel: 'morgen' },
        { time: 'ganztägig', title: 'Ferien', dayLabel: 'morgen' },
      ])
    ).toBe('Morgen stehen 2 Termine an: 10:00 Zahnarzt und ganztägig Ferien.');
  });
});
