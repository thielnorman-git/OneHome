import type { IntegrationSettings } from '@shared/types';

type BringSettings = IntegrationSettings['bring'];

const PLACEHOLDERS = new Set(['***', '••••••••', '__REDACTED__']);

/**
 * The password the user typed into the form, or '' if it is still the loaded one
 * (or empty / a redaction placeholder). Only a typed password may be sent to the server.
 */
export function newBringPassword(current: BringSettings, loaded: BringSettings): string {
  const value = current.password ?? '';
  if (!value.trim() || PLACEHOLDERS.has(value) || value === loaded.password) return '';
  return value;
}

/**
 * Blanks Bring! tokens the form did not change. The server rotates them while the form is open,
 * and saving the loaded copy would put a used refresh token back. Blank values are kept as stored.
 */
export function omitUnchangedBringTokens(
  next: IntegrationSettings,
  loaded: IntegrationSettings | null
): IntegrationSettings {
  if (!loaded) return next;
  const bring = { ...next.bring };
  if (bring.accessToken === loaded.bring.accessToken) bring.accessToken = '';
  if (bring.refreshToken === loaded.bring.refreshToken) bring.refreshToken = '';
  return { ...next, bring };
}

/**
 * Takes over the Bring! block the server has just saved. Unsaved edits of `enabled`, `email` and
 * `password` survive unless the request itself `sent` them.
 */
export function applySavedBring(
  current: BringSettings,
  loaded: BringSettings,
  saved: BringSettings,
  sent: Array<'email' | 'password'> = []
): BringSettings {
  const next: BringSettings = { ...saved };
  if (current.enabled !== loaded.enabled) next.enabled = current.enabled;
  if (!sent.includes('email') && current.email !== loaded.email) next.email = current.email;
  if (!sent.includes('password') && current.password !== loaded.password) next.password = current.password;
  return next;
}
