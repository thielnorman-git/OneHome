import { describe, expect, it } from 'vitest';
import { createCloudSanitizer, scrubSensitive } from '../../server/lib/agent/sanitize';

describe('cloud sanitizer', () => {
  const sanitizer = createCloudSanitizer(
    { names: ['Norman Admin', 'Lina', 'Max & Ben'], rooms: ['Kinderzimmer', 'Bad'] },
    true
  );

  it('replaces names and rooms with placeholders and maps them back', () => {
    const cleaned = sanitizer.clean('Licht im Kinderzimmer aus, Lina schläft; Norman Admin ist im Bad');
    expect(cleaned).not.toMatch(/Kinderzimmer|Lina|Norman|Bad/);
    expect(cleaned).toMatch(/RAUM_1/);
    expect(cleaned).toMatch(/PERSON_/);
    expect(sanitizer.restore(cleaned)).toBe('Licht im Kinderzimmer aus, Lina schläft; Norman Admin ist im Bad');
  });

  it('restores a placeholder the model returns on its own', () => {
    expect(sanitizer.restore('RAUM_2')).toBe('Bad');
    expect(sanitizer.restore('raum_1')).toBe('Kinderzimmer');
  });

  it('does not touch longer words that merely contain a name', () => {
    expect(sanitizer.clean('Badewanne und Linas Buch')).toBe('Badewanne und Linas Buch');
  });

  it('scrubs e-mail addresses, IPs, links and phone numbers', () => {
    const out = scrubSensitive('Mail an mama@example.com, Router 192.168.178.1, siehe https://x.de/a?b=1 oder 030 123456789');
    expect(out).not.toMatch(/@|192\.168|https|123456789/);
    expect(out).toContain('[E-Mail]');
    expect(out).toContain('[IP]');
    expect(out).toContain('[Link]');
    expect(out).toContain('[Telefon]');
  });

  it('keeps dates and times', () => {
    expect(scrubSensitive('am 2026-12-24 um 18:30')).toBe('am 2026-12-24 um 18:30');
  });

  it('cuts an appointment down to a time and a few words, without name', () => {
    const line = sanitizer.event({ time: '15:00', title: 'Zahnarzt Dr. Müller Behandlung Lina wegen Schmerzen' });
    expect(line).toBe('15:00 Zahnarzt Dr. Müller');
    expect(sanitizer.event({ time: '08:00', title: 'Lina Impfung Kinderarzt' })).toBe('08:00 PERSON_2 Impfung Kinderarzt');
  });

  it('passes everything through when switched off', () => {
    const off = createCloudSanitizer({ names: ['Lina'], rooms: ['Bad'] }, false);
    expect(off.enabled).toBe(false);
    expect(off.clean('Lina im Bad mama@example.com')).toBe('Lina im Bad mama@example.com');
    expect(off.restore('RAUM_1')).toBe('RAUM_1');
  });
});
