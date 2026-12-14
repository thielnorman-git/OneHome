/** A profile session in use is extended (server and cookie), so the wall display stays signed in. */
import type { RequestHandler } from 'express';
import type { AppContext } from '../context.js';
import { getProfileSessionToken, setProfileSessionCookie } from '../profileStore.js';

export function createProfileSessionRenewal(ctx: AppContext): RequestHandler {
  const { profileSessions, httpsEnabled } = ctx;
  return (req, res, next) => {
    const token = getProfileSessionToken(req);
    if (token && profileSessions.renew(token)) {
      setProfileSessionCookie(res, token, httpsEnabled || req.secure);
    }
    next();
  };
}
