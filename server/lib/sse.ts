/** Connected SSE clients and the session-filtered snapshot push. */
import { restrictPinlessProfile } from '../../shared/profilePermissions.js';
import { filterSnapshotForProfile } from '../profileStore.js';
import { type Response } from 'express';
import { type AppContext } from '../context.js';

export interface SseClientEntry {
  res: Response;
  /** Profile session token of this stream, '' for guests; re-checked on every broadcast. */
  profileToken: string;
  /** Admin session token of this stream, '' for non-admin clients; re-checked on every broadcast. */
  adminToken: string;
  /** Wall display token of this stream, '' if it is not a paired display; re-checked on every broadcast. */
  displayToken: string;
}

export function createSseHub(ctx: AppContext) {
  const { state, profileSessions } = ctx;
  const { isValidAdminToken } = ctx.sessionAuth;

  const sseClients = new Set<SseClientEntry>();

  function broadcastSnapshot(): void {
    if (sseClients.size === 0) return;
    const profiles = state.hub.familyProfiles ?? [];
    for (const client of sseClients) {
      try {
        const profileId = profileSessions.resolve(client.profileToken);
        const stored = profileId ? profiles.find((p) => p.id === profileId) ?? null : null;
        const isAdmin = Boolean(client.adminToken) && isValidAdminToken(client.adminToken);
        const profile = stored && !isAdmin ? restrictPinlessProfile(stored, Boolean(stored.pinHash)) : stored;
        const familyDisplay =
          !profile && !isAdmin && Boolean(client.displayToken) && Boolean(ctx.sessionAuth.isValidDisplayToken?.(client.displayToken));
        const filtered = filterSnapshotForProfile(
          state.snapshot,
          profile,
          isAdmin,
          { aliases: state.settings.dashboardPrefs?.roomNameAliases, roomless: state.settings.roomlessDeviceRooms },
          familyDisplay
        );
        client.res.write(`event: snapshot\ndata: ${JSON.stringify(filtered)}\n\n`);
      } catch {
        sseClients.delete(client);
      }
    }
  }

  /** Tells every client to reload tasks and lists. Carries no data, so it needs no filtering. */
  function broadcastHubChanged(): void {
    for (const client of sseClients) {
      try {
        client.res.write('event: hub-changed\ndata: {}\n\n');
      } catch {
        sseClients.delete(client);
      }
    }
  }

  /** Tells every client to reload the kiosk screensaver image library. */
  function broadcastKioskMediaChanged(): void {
    for (const client of sseClients) {
      try {
        client.res.write('event: kiosk-media-changed\ndata: {}\n\n');
      } catch {
        sseClients.delete(client);
      }
    }
  }

  return {
    sseClients,
    broadcastSnapshot,
    broadcastHubChanged,
    broadcastKioskMediaChanged,
  };
}
