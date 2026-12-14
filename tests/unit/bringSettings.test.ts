import { describe, it, expect } from 'vitest';
import { applySavedBring, newBringPassword, omitUnchangedBringTokens } from '../../src/bringSettings.js';
import type { IntegrationSettings } from '../../shared/types.js';

const loaded: IntegrationSettings['bring'] = {
  enabled: true,
  email: 'family@example.test',
  password: 'stored',
  accessToken: 'access-1',
  refreshToken: 'refresh-1',
  listUuid: 'a',
  listName: 'A',
};
const settings = (bring: IntegrationSettings['bring']) => ({ bring }) as IntegrationSettings;

describe('Bring! settings form', () => {
  it('sends a password only when it was typed', () => {
    expect(newBringPassword(loaded, loaded)).toBe('');
    expect(newBringPassword({ ...loaded, password: '' }, loaded)).toBe('');
    expect(newBringPassword({ ...loaded, password: '***' }, { ...loaded, password: '' })).toBe('');
    expect(newBringPassword({ ...loaded, password: 'typed' }, { ...loaded, password: '' })).toBe('typed');
  });

  it('never saves back the tokens it merely loaded', () => {
    const saved = omitUnchangedBringTokens(settings(loaded), settings(loaded)).bring;
    expect([saved.accessToken, saved.refreshToken]).toEqual(['', '']);
    const imported = settings({ ...loaded, refreshToken: 'from-import' });
    expect(omitUnchangedBringTokens(imported, settings(loaded)).bring.refreshToken).toBe('from-import');
  });

  it('takes over the server state but keeps unsaved edits', () => {
    const server = { ...loaded, listUuid: 'b', listName: 'B', accessToken: 'access-2' };
    const edited = { ...loaded, enabled: false, password: 'typed' };
    const next = applySavedBring(edited, loaded, server);
    expect(next).toMatchObject({ listUuid: 'b', accessToken: 'access-2', enabled: false, password: 'typed' });
    expect(applySavedBring(edited, loaded, server, ['password']).password).toBe('stored');
  });
});
