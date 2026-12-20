import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import type { FamilyPermissions, FamilyProfile, FamilyProfilePayload } from '../../shared/types.js';
import {
  canManageTargetProfile,
  canProfileViewCamera,
  clampUserPreferences,
  delegationViolations,
  needsPinForElevatedRights,
  normalizeProfileCalendarView,
  normalizeProfileTodoView,
  normalizeProfileWebUntisView,
  preserveHiddenRights,
} from '../../shared/profilePermissions.js';
import { saveSettings } from '../configStore.js';
import type { AppContext } from '../context.js';
import {
  deriveInitials,
  hashProfilePin,
  normalizeProfile,
  sanitizeProfileForClient,
  saveHubData,
} from '../hubStore.js';
import {
  MAX_PROFILE_BG_BYTES,
  PROFILE_AVATAR_DIR,
  PROFILE_BG_DIR,
  detectImageExtension,
  removeProfileAvatarFiles,
  removeProfileBackgroundFiles,
  safeProfileAvatarKey,
  safeProfileBgKey,
} from '../lib/profileMedia.js';
import type { createProfilePin } from '../lib/profilePin.js';
import { applyProfileTaskAssignments, sameStringList } from '../lib/todoRules.js';
import { profileSecurityChanged } from '../lib/profileSecurity.js';
import { logEvent } from '../logger.js';
import { isStrictAdminSession, type createSessionGuards } from '../middleware/sessionGuards.js';
import { extractRequestSession, saveProfilesStore } from '../profileStore.js';

type Deps = ReturnType<typeof createProfilePin> &
  Pick<ReturnType<typeof createSessionGuards>, 'requireAdminProfile' | 'requireStepUp'>;

/** Family profiles: CRUD, self-service settings, photos and PIN check. */
export function createProfilesRouter(
  ctx: AppContext,
  { requireAdminProfile, requireStepUp, endSessionsAfterPinChange, checkProfilePin }: Deps
) {
  const { state, sessionAuth, profileSessions, pinGuard } = ctx;
  const router = express.Router();

  const sanitizeAdminUserPreferences = (
    raw?: FamilyProfile['userPreferences']
  ): FamilyProfile['userPreferences'] | undefined => {
    if (!raw) return undefined;
    const validCalendarView = normalizeProfileCalendarView(raw.defaultCalendarView);
    const validWebUntisView = normalizeProfileWebUntisView(raw.defaultWebUntisView);
    const validTodoView = normalizeProfileTodoView(raw.defaultTodoView);
    return {
      ...(Array.isArray(raw.hiddenModules) ? { hiddenModules: raw.hiddenModules } : { hiddenModules: [] }),
      ...(validCalendarView ? { defaultCalendarView: validCalendarView } : {}),
      ...(validWebUntisView ? { defaultWebUntisView: validWebUntisView } : {}),
      ...(validTodoView ? { defaultTodoView: validTodoView } : {}),
    };
  };

  // ── Family Profiles CRUD & 4-Digit PIN Auth ──────────────────────────────────
  router.get('/api/profiles', (_req, res) => {
    res.json({
      ok: true,
      profiles: (state.hub.familyProfiles ?? []).map(sanitizeProfileForClient),
    });
  });

  router.post('/api/profiles', async (req, res) => {
    const existing = state.hub.familyProfiles ?? [];
    if (existing.length > 0 && (!requireAdminProfile(req, res) || !requireStepUp(req, res))) return;
    const payload = (req.body ?? {}) as Partial<FamilyProfilePayload>;
    const name = String(payload.name ?? '').trim();
    const displayName = String(payload.displayName ?? '').trim() || name;
    if (!name) {
      res.status(400).json({ ok: false, error: 'Profile name is required.' });
      return;
    }
    const session = extractRequestSession(req, existing, sessionAuth);
    const wantsTaskAssignment = Boolean(
      payload.syncTodoAssignments ||
        (Array.isArray(payload.assignedTaskIds) && payload.assignedTaskIds.length > 0) ||
        (Array.isArray(payload.assignedTodoListIds) && payload.assignedTodoListIds.length > 0)
    );
    if (wantsTaskAssignment && existing.length > 0 && !isStrictAdminSession(session)) {
      res.status(403).json({
        ok: false,
        error: 'Forbidden: Nur Administratoren dürfen Aufgaben oder Aufgabenlisten zuweisen.',
      });
      return;
    }
    const normName = name.toLowerCase();
    if (existing.some((p) => p.name.trim().toLowerCase() === normName)) {
      res.status(409).json({ ok: false, error: `A profile named "${name}" already exists.` });
      return;
    }

    let pinHash: string | undefined;
    if (typeof payload.pin === 'string' && payload.pin.trim() !== '') {
      if (!/^\d{4}$/.test(payload.pin.trim())) {
        res.status(400).json({ ok: false, error: 'PIN must be exactly 4 digits (0-9).' });
        return;
      }
      pinHash = hashProfilePin(payload.pin.trim());
    }

    const created: FamilyProfile = normalizeProfile({
      id: `profile-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name,
      displayName,
      avatar: payload.avatar ?? '',
      initials: payload.initials || deriveInitials(displayName),
      color: payload.color || '#06b6d4',
      role: payload.role ?? 'member',
      pinHash,
      permissions: payload.permissions,
      assignedCalendarIds: payload.assignedCalendarIds ?? [],
      assignedTimetableIds: payload.assignedTimetableIds ?? [],
      assignedTodoListIds: payload.assignedTodoListIds ?? [],
      mealWishes: payload.mealWishes ?? [],
      personalSettings: payload.personalSettings,
      ...(payload.userPreferences ? { userPreferences: sanitizeAdminUserPreferences(payload.userPreferences) } : {}),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    const nextTodoLists =
      payload.syncTodoAssignments && Array.isArray(payload.assignedTaskIds)
        ? applyProfileTaskAssignments(state.hub.todoLists, created.id, payload.assignedTaskIds)
        : state.hub.todoLists;

    const persistedProfiles = await saveProfilesStore([...existing, created]);
    state.hub = await saveHubData({
      ...state.hub,
      familyProfiles: persistedProfiles,
      todoLists: nextTodoLists,
    });
    logEvent('info', 'profiles', `Created family profile "${created.displayName}" (${created.role})`);
    res.status(201).json({
      ok: true,
      profile: sanitizeProfileForClient(created),
      profiles: (state.hub.familyProfiles ?? []).map(sanitizeProfileForClient),
      todoLists: state.hub.todoLists,
    });
  });

  router.put('/api/profiles/reorder', async (req, res) => {
    if (!requireAdminProfile(req, res)) return;
    const body = (req.body ?? {}) as { orderedIds?: unknown };
    if (!Array.isArray(body.orderedIds)) {
      res.status(400).json({ ok: false, error: 'orderedIds array is required.' });
      return;
    }
    const existing = state.hub.familyProfiles ?? [];
    const byId = new Map(existing.map((p) => [p.id, p]));
    const seen = new Set<string>();
    const reordered: FamilyProfile[] = [];
    for (const rawId of body.orderedIds) {
      if (typeof rawId !== 'string') continue;
      const prof = byId.get(rawId);
      if (prof && !seen.has(rawId)) {
        reordered.push(prof);
        seen.add(rawId);
      }
    }
    for (const prof of existing) {
      if (!seen.has(prof.id)) {
        reordered.push(prof);
        seen.add(prof.id);
      }
    }
    const persistedProfiles = await saveProfilesStore(reordered);
    state.hub = {
      ...state.hub,
      familyProfiles: persistedProfiles,
    };
    logEvent('info', 'profiles', `Reordered ${persistedProfiles.length} family profiles`);
    res.json({
      ok: true,
      profiles: persistedProfiles.map(sanitizeProfileForClient),
    });
  });

  router.put('/api/profiles/:id', async (req, res) => {
    const { id } = req.params;
    const payload = (req.body ?? {}) as Partial<FamilyProfilePayload>;
    const existing = state.hub.familyProfiles ?? [];
    const target = existing.find((p) => p.id === id);
    if (!target) {
      res.status(404).json({ ok: false, error: 'Profile not found.' });
      return;
    }

    const session = extractRequestSession(req, existing, sessionAuth);
    const actorIsStrictAdmin = isStrictAdminSession(session);
    const actorIsGodAdmin = session.isAdmin;

    if (!canManageTargetProfile(session.profile, actorIsGodAdmin, target)) {
      res.status(403).json({ ok: false, error: 'Forbidden: insufficient permissions to edit this profile.' });
      return;
    }

    // Managing someone else's profile (e.g. "Kinderprofile verwalten") always needs a fresh confirmation
    if (session.profile?.id !== target.id && !requireStepUp(req, res)) return;

    // Strictly enforce Admin-only control over task list & individual task assignments
    const todoListIdsChanged =
      Array.isArray(payload.assignedTodoListIds) &&
      !sameStringList(payload.assignedTodoListIds, target.assignedTodoListIds ?? []);
    const wantsTaskSync = Boolean(payload.syncTodoAssignments || Array.isArray(payload.assignedTaskIds));
    if ((todoListIdsChanged || wantsTaskSync) && !actorIsStrictAdmin) {
      res.status(403).json({
        ok: false,
        error: 'Forbidden: Nur Administratoren dürfen Aufgabenlisten oder Aufgaben in Profilen zuweisen.',
      });
      return;
    }

    const name = String(payload.name ?? target.name).trim();
    const displayName = String(payload.displayName ?? target.displayName).trim() || name;
    if (!name) {
      res.status(400).json({ ok: false, error: 'Profile name is required.' });
      return;
    }
    const normName = name.toLowerCase();
    if (existing.some((p) => p.id !== id && p.name.trim().toLowerCase() === normName)) {
      res.status(409).json({ ok: false, error: `A profile named "${name}" already exists.` });
      return;
    }

    // Only Admin (God Mode) may change roles — and NEVER alter role when omitted from partial update payload
    const nextRole =
      actorIsGodAdmin && payload.role !== undefined ? payload.role : target.role;
    const adminCountAfter = existing.filter((p) => (p.id === id ? nextRole === 'admin' : p.role === 'admin')).length;
    if (adminCountAfter < 1) {
      res.status(400).json({ ok: false, error: 'Cannot downgrade the last Admin profile.' });
      return;
    }

    let nextPinHash = target.pinHash;
    if (payload.pin !== undefined) {
      const trimmedPin = String(payload.pin).trim();
      // Changing someone's PIN without the old one is an admin act: fresh password/PIN needed
      if (actorIsGodAdmin && (trimmedPin === '' ? Boolean(target.pinHash) : true) && !requireStepUp(req, res)) return;
      if (trimmedPin === '') {
        nextPinHash = undefined;
      } else if (!/^\d{4}$/.test(trimmedPin)) {
        res.status(400).json({ ok: false, error: 'PIN must be exactly 4 digits (0-9).' });
        return;
      } else {
        nextPinHash = hashProfilePin(trimmedPin);
      }
    }

    // Delegation is a strict subset: a parent hands out only rights, rooms and cameras it holds itself
    // (admin locks on the child win). Without the right the request is refused, nothing is written.
    if (!actorIsGodAdmin && session.profile) {
      const cameraConfig = state.settings.cameras;
      const viewableCameraIds = (cameraConfig?.enabled ? cameraConfig.cameras ?? [] : [])
        .filter((camera) => canProfileViewCamera(camera, session.profile as FamilyProfile))
        .map((camera) => camera.id);
      const violations = delegationViolations(
        session.profile,
        target,
        { permissions: payload.permissions, parentOverrides: payload.parentOverrides },
        viewableCameraIds
      );
      if (violations.length > 0) {
        res.status(403).json({
          ok: false,
          code: 'delegation_exceeds_rights',
          error: 'Forbidden: Rechte, Module, Räume oder Kameras lassen sich nur vergeben, wenn das eigene Profil sie selbst hat.',
          violations,
        });
        return;
      }
    }

    // Admin (God Mode) has full control; Parent editing a member can NEVER modify Admin-exclusive permissions or adminOverrides.
    // Cameras are delegated only within the parent's own camera right (checked above).
    // Rights the parent does not hold stay untouched (no silent overwrite of what it cannot see).
    const preserved =
      !actorIsGodAdmin && session.profile
        ? preserveHiddenRights(session.profile, target, {
            permissions: payload.permissions as FamilyPermissions | undefined,
            parentOverrides: payload.parentOverrides,
          })
        : null;
    const mergedPermissions = actorIsGodAdmin
      ? (payload.permissions ?? target.permissions)
      : {
          ...(preserved?.permissions ?? payload.permissions ?? target.permissions),
          canAccessAdmin: target.permissions.canAccessAdmin,
          canManageProfiles: target.permissions.canManageProfiles,
          canManageSettings: target.permissions.canManageSettings,
          canViewServices: target.permissions.canViewServices,
          canManageMembers: target.permissions.canManageMembers,
        };

    // Cameras hang under Sicherheit: newly released cameras open the category (never the other way round)
    if (mergedPermissions.canViewCameras === true && target.permissions.canViewCameras !== true) {
      mergedPermissions.canViewSecurity = true;
    }

    const enforcedAdminCals = target.adminOverrides?.enforcedCalendarIds ?? [];
    const enforcedAdminTodos = target.adminOverrides?.enforcedTodoListIds ?? [];
    const nextCals = actorIsGodAdmin
      ? (payload.assignedCalendarIds ?? target.assignedCalendarIds)
      : Array.from(new Set([...(payload.assignedCalendarIds ?? target.assignedCalendarIds), ...enforcedAdminCals]));
    const nextTodos = actorIsGodAdmin
      ? (payload.assignedTodoListIds ?? target.assignedTodoListIds)
      : Array.from(new Set([...(payload.assignedTodoListIds ?? target.assignedTodoListIds), ...enforcedAdminTodos]));

    const updated = normalizeProfile({
      ...target,
      name,
      displayName,
      avatar: payload.avatar !== undefined ? payload.avatar : target.avatar,
      initials: payload.initials !== undefined ? payload.initials : deriveInitials(displayName),
      color: payload.color ?? target.color,
      avatarImageUrl:
        payload.avatarImageUrl !== undefined ? payload.avatarImageUrl : target.avatarImageUrl,
      backgroundImageUrl:
        payload.backgroundImageUrl !== undefined ? payload.backgroundImageUrl : target.backgroundImageUrl,
      role: nextRole,
      pinHash: nextPinHash,
      permissions: mergedPermissions,
      assignedCalendarIds: nextCals,
      assignedTimetableIds: payload.assignedTimetableIds ?? target.assignedTimetableIds,
      assignedTodoListIds: nextTodos,
      mealWishes: payload.mealWishes ?? target.mealWishes,
      personalSettings:
        payload.personalSettings !== undefined ? payload.personalSettings : target.personalSettings,
      adminOverrides: actorIsGodAdmin
        ? (payload.adminOverrides !== undefined ? payload.adminOverrides : target.adminOverrides)
        : target.adminOverrides,
      parentOverrides: preserved
        ? preserved.parentOverrides
        : payload.parentOverrides !== undefined
          ? payload.parentOverrides
          : target.parentOverrides,
      userPreferences:
        payload.userPreferences !== undefined
          ? sanitizeAdminUserPreferences(payload.userPreferences)
          : target.userPreferences,
      createdAt: target.createdAt,
      updatedAt: new Date().toISOString(),
    });

    // Roles, rights and overrides of a profile only change after a fresh password/PIN confirmation
    if (profileSecurityChanged(normalizeProfile(target), updated) && !requireStepUp(req, res)) return;

    const nextTodoLists =
      actorIsStrictAdmin && payload.syncTodoAssignments && Array.isArray(payload.assignedTaskIds)
        ? applyProfileTaskAssignments(state.hub.todoLists, id, payload.assignedTaskIds)
        : state.hub.todoLists;

    const persistedProfiles = await saveProfilesStore(
      existing.map((p) => (p.id === id ? updated : p))
    );
    state.hub = await saveHubData({
      ...state.hub,
      familyProfiles: persistedProfiles,
      todoLists: nextTodoLists,
    });
    if (nextPinHash !== target.pinHash) await endSessionsAfterPinChange(req, id);
    logEvent('info', 'profiles', `Updated family profile "${updated.displayName}" (${updated.role})`);
    res.json({
      ok: true,
      profile: sanitizeProfileForClient(updated),
      profiles: (state.hub.familyProfiles ?? []).map(sanitizeProfileForClient),
      todoLists: state.hub.todoLists,
    });
  });

  // Self-service personal settings update (Spotify, YouTube, start transit stop, meal wishes, to-do lists, userPreferences)
  // Strictly enforces Admin precedence: cannot modify permissions, adminOverrides, or disable Admin-enforced modules/lists.
  router.patch('/api/profiles/:id/personal', async (req, res) => {
    const { id } = req.params;
    const existingForAuth = state.hub.familyProfiles ?? [];
    const personalSession = extractRequestSession(req, existingForAuth, sessionAuth);
    const canEditPersonal =
      personalSession.isAdmin ||
      Boolean(personalSession.profile && personalSession.profile.id === id);
    if (!canEditPersonal) {
      res.status(403).json({ ok: false, error: 'Forbidden: cannot modify another profile.' });
      return;
    }
    const body = (req.body ?? {}) as {
      personalSettings?: FamilyProfile['personalSettings'];
      mealWishes?: string[];
      assignedTodoListIds?: string[];
      userPreferences?: FamilyProfile['userPreferences'];
      pin?: string;
    };
    const existing = state.hub.familyProfiles ?? [];
    const target = existing.find((p) => p.id === id);
    if (!target) {
      res.status(404).json({ ok: false, error: 'Profile not found.' });
      return;
    }

    const session = extractRequestSession(req, existing, sessionAuth);

    // PINs only change through POST /api/profiles/:id/pin (initial PIN freely, later changes need the old PIN)
    if (body.pin !== undefined) {
      res.status(400).json({ ok: false, code: 'use_pin_route', error: 'Use POST /api/profiles/:id/pin to change a PIN.' });
      return;
    }
    const nextPinHash = target.pinHash;

    // Non-admins may NOT manipulate their assigned task lists via self-service PATCH, with one exception: lists the
    // profile created itself (recorded by the server) can be added to or removed from its own assignment.
    // Assigning any other list would change which lists the profile may manage.
    const ownListIds = new Set(
      state.hub.todoLists.filter((l) => l.createdByProfileId && l.createdByProfileId === target.id).map((l) => l.id)
    );
    const assignmentDiff = Array.isArray(body.assignedTodoListIds)
      ? (() => {
          const before = new Set(target.assignedTodoListIds ?? []);
          const after = new Set(body.assignedTodoListIds);
          return [...before, ...after].filter((x) => before.has(x) !== after.has(x));
        })()
      : [];
    const onlyOwnListsChanged =
      session.profile?.id === target.id && assignmentDiff.every((x) => ownListIds.has(x));
    if (
      Array.isArray(body.assignedTodoListIds) &&
      !isStrictAdminSession(session) &&
      !onlyOwnListsChanged &&
      !sameStringList(body.assignedTodoListIds, target.assignedTodoListIds ?? [])
    ) {
      res.status(403).json({
        ok: false,
        error: 'Forbidden: Nur Administratoren dürfen zugewiesene Aufgabenlisten ändern.',
      });
      return;
    }

    // Always preserve Admin & Parent enforced to-do lists
    const enforcedTodos = [
      ...(target.adminOverrides?.enforcedTodoListIds ?? []),
      ...(target.role === 'member' ? (target.parentOverrides?.enforcedTodoListIds ?? []) : []),
    ];
    const nextTodoIds =
      Array.isArray(body.assignedTodoListIds) && (isStrictAdminSession(session) || onlyOwnListsChanged)
        ? Array.from(new Set([...body.assignedTodoListIds, ...enforcedTodos].filter(Boolean)))
        : target.assignedTodoListIds;

    // Clamp userPreferences strictly within Admin & Parent allowed, non-enforced modules
    const nextUserPreferences =
      body.userPreferences !== undefined
        ? clampUserPreferences(target, body.userPreferences)
        : target.userPreferences;

    const existingPersonal = target.personalSettings ?? {};
    const incomingPersonal = body.personalSettings;
    const mergedPersonalSettings =
      incomingPersonal !== undefined
        ? {
            ...existingPersonal,
            ...incomingPersonal,
            // Preserve server-side secrets & OAuth tokens unless explicitly supplied
            spotifyClientSecret:
              typeof incomingPersonal.spotifyClientSecret === 'string' &&
              incomingPersonal.spotifyClientSecret.trim().length > 0
                ? incomingPersonal.spotifyClientSecret.trim()
                : existingPersonal.spotifyClientSecret,
            spotifyAccessToken:
              typeof incomingPersonal.spotifyAccessToken === 'string' &&
              incomingPersonal.spotifyAccessToken.trim().length > 0
                ? incomingPersonal.spotifyAccessToken.trim()
                : existingPersonal.spotifyAccessToken,
            spotifyRefreshToken:
              typeof incomingPersonal.spotifyRefreshToken === 'string' &&
              incomingPersonal.spotifyRefreshToken.trim().length > 0
                ? incomingPersonal.spotifyRefreshToken.trim()
                : existingPersonal.spotifyRefreshToken,
            spotifyTokenExpiry:
              typeof incomingPersonal.spotifyTokenExpiry === 'number'
                ? incomingPersonal.spotifyTokenExpiry
                : existingPersonal.spotifyTokenExpiry,
            spotifyDisplayName:
              typeof incomingPersonal.spotifyDisplayName === 'string' &&
              incomingPersonal.spotifyDisplayName.trim().length > 0
                ? incomingPersonal.spotifyDisplayName.trim()
                : existingPersonal.spotifyDisplayName,
          }
        : target.personalSettings;

    const updated = normalizeProfile({
      ...target,
      pinHash: nextPinHash,
      mealWishes: Array.isArray(body.mealWishes) ? body.mealWishes : target.mealWishes,
      assignedTodoListIds: nextTodoIds,
      personalSettings: mergedPersonalSettings,
      adminOverrides: target.adminOverrides,
      parentOverrides: target.parentOverrides,
      userPreferences: nextUserPreferences,
      createdAt: target.createdAt,
      updatedAt: new Date().toISOString(),
    });

    const persistedProfiles = await saveProfilesStore(
      existing.map((p) => (p.id === id ? updated : p))
    );
    state.hub = await saveHubData({
      ...state.hub,
      familyProfiles: persistedProfiles,
    });
    if (nextPinHash !== target.pinHash) await endSessionsAfterPinChange(req, id);
    logEvent('info', 'profiles', `Updated personal settings for "${updated.displayName}"`);
    res.json({
      ok: true,
      profile: sanitizeProfileForClient(updated),
      profiles: (state.hub.familyProfiles ?? []).map(sanitizeProfileForClient),
    });
  });

  router.delete('/api/profiles/:id', async (req, res) => {
    if (!requireAdminProfile(req, res) || !requireStepUp(req, res)) return;
    const { id } = req.params;
    const existing = state.hub.familyProfiles ?? [];
    const target = existing.find((p) => p.id === id);
    if (!target) {
      res.status(404).json({ ok: false, error: 'Profile not found.' });
      return;
    }
    const remaining = existing.filter((p) => p.id !== id);
    if (!remaining.some((p) => p.role === 'admin')) {
      res.status(400).json({ ok: false, error: 'Cannot delete the last Admin/Parent profile.' });
      return;
    }

    const persistedRemaining = await saveProfilesStore(remaining);
    state.hub = await saveHubData({
      ...state.hub,
      familyProfiles: persistedRemaining,
      // Otherwise points of these tasks would be credited to an account nobody owns
      todoLists: applyProfileTaskAssignments(state.hub.todoLists, id, []),
    });
    await removeProfileBackgroundFiles(id);
    await removeProfileAvatarFiles(id);
    await profileSessions.revokeProfile(id);
    if (state.settings.dashboardPrefs?.activeProfileId === id) {
      state.settings = await saveSettings({
        ...state.settings,
        dashboardPrefs: {
          ...state.settings.dashboardPrefs,
          activeProfileId: undefined,
        },
      });
    }
    logEvent('info', 'profiles', `Deleted family profile "${target.displayName}"`);
    res.json({
      ok: true,
      profiles: (state.hub.familyProfiles ?? []).map(sanitizeProfileForClient),
    });
  });

  // ── Per-Profile Background Photo Storage & RBAC Endpoints ───────────────────
  router.get('/api/profile-backgrounds/:filename', async (req, res) => {
    const filename = String(req.params.filename ?? '');
    if (!/^bg-[a-zA-Z0-9_-]+\.(jpg|png|webp)$/.test(filename)) {
      res.status(400).json({ ok: false, error: 'Invalid filename.' });
      return;
    }
    const fullPath = path.resolve(PROFILE_BG_DIR, filename);
    if (!fullPath.startsWith(PROFILE_BG_DIR + path.sep)) {
      res.status(403).json({ ok: false, error: 'Forbidden.' });
      return;
    }
    try {
      await fs.promises.access(fullPath, fs.constants.R_OK);
      const ext = path.extname(filename).toLowerCase();
      const contentType =
        ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
      res.setHeader('Content-Type', contentType);
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.sendFile(fullPath);
    } catch {
      res.status(404).json({ ok: false, error: 'Background photo not found.' });
    }
  });

  router.post('/api/profiles/:id/background', express.json({ limit: '5mb' }), async (req, res) => {
    const { id } = req.params;
    const existing = state.hub.familyProfiles ?? [];
    const target = existing.find((p) => p.id === id);
    if (!target) {
      res.status(404).json({ ok: false, error: 'Profile not found.' });
      return;
    }

    const session = extractRequestSession(req, existing, sessionAuth);
    const actorIsGodAdmin = session.isAdmin;
    const actorIsSelf = Boolean(session.profile && session.profile.id === target.id);
    if (!actorIsGodAdmin && !actorIsSelf) {
      res.status(403).json({
        ok: false,
        error: 'Forbidden: Nur Admins oder das eigene Profil dürfen das Hintergrundfoto ändern.',
      });
      return;
    }

    const rawDataUrl = typeof req.body?.dataUrl === 'string' ? req.body.dataUrl.trim() : '';
    const match = /^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(rawDataUrl);
    if (!match) {
      res.status(400).json({ ok: false, error: 'Ungültiges Bildformat. Erlaubt sind JPG, PNG oder WebP.' });
      return;
    }

    const mime = match[1].toLowerCase();
    const buf = Buffer.from(match[2], 'base64');
    if (!buf.length || buf.length > MAX_PROFILE_BG_BYTES) {
      res.status(400).json({ ok: false, error: 'Bild ist zu groß (maximal 3 MB).' });
      return;
    }

    const verified = detectImageExtension(mime, buf);
    if (!verified) {
      res.status(400).json({ ok: false, error: 'Bilddatei ist beschädigt oder entspricht nicht JPG/PNG/WebP.' });
      return;
    }

    await fs.promises.mkdir(PROFILE_BG_DIR, { recursive: true });
    await removeProfileBackgroundFiles(id);
    const filename = `${safeProfileBgKey(id)}.${verified.ext}`;
    const fullPath = path.join(PROFILE_BG_DIR, filename);
    await fs.promises.writeFile(fullPath, buf);

    const backgroundImageUrl = `/api/profile-backgrounds/${filename}?v=${Date.now()}`;
    const updated = normalizeProfile({
      ...target,
      backgroundImageUrl,
      updatedAt: new Date().toISOString(),
    });
    const persistedProfiles = await saveProfilesStore(
      existing.map((p) => (p.id === id ? updated : p))
    );
    state.hub = await saveHubData({
      ...state.hub,
      familyProfiles: persistedProfiles,
    });

    logEvent('info', 'profiles', `Updated background photo for profile "${updated.displayName}"`);
    res.json({
      ok: true,
      profile: sanitizeProfileForClient(updated),
      profiles: (state.hub.familyProfiles ?? []).map(sanitizeProfileForClient),
    });
  });

  router.delete('/api/profiles/:id/background', async (req, res) => {
    const { id } = req.params;
    const existing = state.hub.familyProfiles ?? [];
    const target = existing.find((p) => p.id === id);
    if (!target) {
      res.status(404).json({ ok: false, error: 'Profile not found.' });
      return;
    }

    const session = extractRequestSession(req, existing, sessionAuth);
    const actorIsGodAdmin = session.isAdmin;
    const actorIsSelf = Boolean(session.profile && session.profile.id === target.id);
    if (!actorIsGodAdmin && !actorIsSelf) {
      res.status(403).json({
        ok: false,
        error: 'Forbidden: Nur Admins oder das eigene Profil dürfen das Hintergrundfoto entfernen.',
      });
      return;
    }

    await removeProfileBackgroundFiles(id);
    const updated = normalizeProfile({
      ...target,
      backgroundImageUrl: undefined,
      updatedAt: new Date().toISOString(),
    });
    const persistedProfiles = await saveProfilesStore(
      existing.map((p) => (p.id === id ? updated : p))
    );
    state.hub = await saveHubData({
      ...state.hub,
      familyProfiles: persistedProfiles,
    });

    logEvent('info', 'profiles', `Removed background photo for profile "${updated.displayName}"`);
    res.json({
      ok: true,
      profile: sanitizeProfileForClient(updated),
      profiles: (state.hub.familyProfiles ?? []).map(sanitizeProfileForClient),
    });
  });

  // ── Per-Profile Circular Avatar Photo Storage & RBAC Endpoints ──────────────
  router.get('/api/profile-avatars/:filename', async (req, res) => {
    const filename = String(req.params.filename ?? '');
    if (!/^avatar-[a-zA-Z0-9_-]+\.(jpg|png|webp)$/.test(filename)) {
      res.status(400).json({ ok: false, error: 'Invalid filename.' });
      return;
    }
    const fullPath = path.resolve(PROFILE_AVATAR_DIR, filename);
    if (!fullPath.startsWith(PROFILE_AVATAR_DIR + path.sep)) {
      res.status(403).json({ ok: false, error: 'Forbidden.' });
      return;
    }
    try {
      await fs.promises.access(fullPath, fs.constants.R_OK);
      const ext = path.extname(filename).toLowerCase();
      const contentType =
        ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
      res.setHeader('Content-Type', contentType);
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.sendFile(fullPath);
    } catch {
      res.status(404).json({ ok: false, error: 'Profile avatar photo not found.' });
    }
  });

  router.post('/api/profiles/:id/avatar', express.json({ limit: '5mb' }), async (req, res) => {
    const { id } = req.params;
    const existing = state.hub.familyProfiles ?? [];
    const target = existing.find((p) => p.id === id);
    if (!target) {
      res.status(404).json({ ok: false, error: 'Profile not found.' });
      return;
    }

    const session = extractRequestSession(req, existing, sessionAuth);
    const actorIsGodAdmin = session.isAdmin;
    const actorIsSelf = Boolean(session.profile && session.profile.id === target.id);
    if (!actorIsGodAdmin && !actorIsSelf) {
      res.status(403).json({
        ok: false,
        error: 'Forbidden: Nur Admins oder das eigene Profil dürfen das Profilfoto ändern.',
      });
      return;
    }

    const rawDataUrl = typeof req.body?.dataUrl === 'string' ? req.body.dataUrl.trim() : '';
    const match = /^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(rawDataUrl);
    if (!match) {
      res.status(400).json({ ok: false, error: 'Ungültiges Bildformat. Erlaubt sind JPG, PNG oder WebP.' });
      return;
    }

    const mime = match[1].toLowerCase();
    const buf = Buffer.from(match[2], 'base64');
    if (!buf.length || buf.length > MAX_PROFILE_BG_BYTES) {
      res.status(400).json({ ok: false, error: 'Bild ist zu groß (maximal 3 MB).' });
      return;
    }

    const verified = detectImageExtension(mime, buf);
    if (!verified) {
      res.status(400).json({ ok: false, error: 'Bilddatei ist beschädigt oder entspricht nicht JPG/PNG/WebP.' });
      return;
    }

    await fs.promises.mkdir(PROFILE_AVATAR_DIR, { recursive: true });
    await removeProfileAvatarFiles(id);
    const filename = `${safeProfileAvatarKey(id)}.${verified.ext}`;
    const fullPath = path.join(PROFILE_AVATAR_DIR, filename);
    await fs.promises.writeFile(fullPath, buf);

    const avatarImageUrl = `/api/profile-avatars/${filename}?v=${Date.now()}`;
    const updated = normalizeProfile({
      ...target,
      avatarImageUrl,
      updatedAt: new Date().toISOString(),
    });
    const persistedProfiles = await saveProfilesStore(
      existing.map((p) => (p.id === id ? updated : p))
    );
    state.hub = await saveHubData({
      ...state.hub,
      familyProfiles: persistedProfiles,
    });

    logEvent('info', 'profiles', `Updated circular avatar photo for profile "${updated.displayName}"`);
    res.json({
      ok: true,
      profile: sanitizeProfileForClient(updated),
      profiles: (state.hub.familyProfiles ?? []).map(sanitizeProfileForClient),
    });
  });

  router.delete('/api/profiles/:id/avatar', async (req, res) => {
    const { id } = req.params;
    const existing = state.hub.familyProfiles ?? [];
    const target = existing.find((p) => p.id === id);
    if (!target) {
      res.status(404).json({ ok: false, error: 'Profile not found.' });
      return;
    }

    const session = extractRequestSession(req, existing, sessionAuth);
    const actorIsGodAdmin = session.isAdmin;
    const actorIsSelf = Boolean(session.profile && session.profile.id === target.id);
    if (!actorIsGodAdmin && !actorIsSelf) {
      res.status(403).json({
        ok: false,
        error: 'Forbidden: Nur Admins oder das eigene Profil dürfen das Profilfoto entfernen.',
      });
      return;
    }

    await removeProfileAvatarFiles(id);
    const updated = normalizeProfile({
      ...target,
      avatarImageUrl: undefined,
      updatedAt: new Date().toISOString(),
    });
    const persistedProfiles = await saveProfilesStore(
      existing.map((p) => (p.id === id ? updated : p))
    );
    state.hub = await saveHubData({
      ...state.hub,
      familyProfiles: persistedProfiles,
    });

    logEvent('info', 'profiles', `Removed circular avatar photo for profile "${updated.displayName}"`);
    res.json({
      ok: true,
      profile: sanitizeProfileForClient(updated),
      profiles: (state.hub.familyProfiles ?? []).map(sanitizeProfileForClient),
    });
  });

  /**
   * Own PIN. No PIN yet: a signed-in member (child) sets the first one freely (no step-up); for parent/admin
 * profiles only an admin session may set it (403 first_pin_by_admin). With a PIN: changing or
   * removing needs the current PIN (wrong PINs count towards the lock). An admin session (fresh step-up) may set,
   * overwrite or remove any PIN without the old one. The route never touches rights, locks or overrides.
   */
  router.post('/api/profiles/:id/pin', async (req, res) => {
    const { id } = req.params;
    const body = (req.body ?? {}) as { currentPin?: unknown; newPin?: unknown };
    const existing = state.hub.familyProfiles ?? [];
    const target = existing.find((p) => p.id === id);
    if (!target) {
      res.status(404).json({ ok: false, error: 'Profile not found.' });
      return;
    }
    const session = extractRequestSession(req, existing, sessionAuth);
    const isOwner = Boolean(session.profile && session.profile.id === id);
    if (!session.isAdmin && !isOwner) {
      res.status(403).json({ ok: false, error: 'Forbidden: only the profile owner or an admin can change this PIN.' });
      return;
    }
    const newPin = typeof body.newPin === 'string' ? body.newPin.trim() : '';
    if (newPin !== '' && !/^\d{4}$/.test(newPin)) {
      res.status(400).json({ ok: false, error: 'PIN must be exactly 4 digits (0-9).' });
      return;
    }
    if (newPin === '' && !target.pinHash) {
      res.json({ ok: true, profile: sanitizeProfileForClient(target), profiles: existing.map(sanitizeProfileForClient) });
      return;
    }

    if (session.isAdmin) {
      if (!requireStepUp(req, res)) return;
    } else if (!target.pinHash && needsPinForElevatedRights(target.role, false)) {
      // Anyone can pick a profile without a PIN: the first PIN of a parent/admin profile (it lifts the member
      // restriction) is an admin act. Children (member) set their first PIN themselves.
      res.status(403).json({ ok: false, code: 'first_pin_by_admin', error: 'The first PIN of this profile is set in the admin center.' });
      return;
    } else if (target.pinHash) {
      const currentPin = typeof body.currentPin === 'string' ? body.currentPin.trim() : '';
      if (!currentPin) {
        res.status(403).json({ ok: false, code: 'current_pin_required', error: 'The current PIN is required.' });
        return;
      }
      const locked = pinGuard.retryAfterSeconds(id);
      if (locked > 0) {
        res.setHeader('Retry-After', String(locked));
        res.status(429).json({ ok: false, code: 'pin_locked', error: 'Too many wrong PINs. Try again later.' });
        return;
      }
      if (!(await checkProfilePin(id, currentPin))) {
        res.status(403).json({ ok: false, code: 'current_pin_invalid', error: 'The current PIN is wrong.' });
        return;
      }
    }

    // Re-read: checkProfilePin may have upgraded a legacy hash in the meantime
    const latest = state.hub.familyProfiles ?? [];
    const current = latest.find((p) => p.id === id) ?? target;
    const updated = normalizeProfile({
      ...current,
      pinHash: newPin === '' ? undefined : hashProfilePin(newPin),
      updatedAt: new Date().toISOString(),
    });
    const persistedProfiles = await saveProfilesStore(latest.map((p) => (p.id === id ? updated : p)));
    state.hub = await saveHubData({ ...state.hub, familyProfiles: persistedProfiles });
    await endSessionsAfterPinChange(req, id);
    logEvent('info', 'profiles', `PIN ${newPin === '' ? 'removed' : target.pinHash ? 'changed' : 'set'} for profile "${updated.displayName}"`);
    res.json({
      ok: true,
      profile: sanitizeProfileForClient(updated),
      profiles: (state.hub.familyProfiles ?? []).map(sanitizeProfileForClient),
    });
  });

  router.post('/api/profiles/:id/verify-pin', async (req, res) => {
    const { id } = req.params;
    const { pin } = (req.body ?? {}) as { pin?: string };
    const target = (state.hub.familyProfiles ?? []).find((p) => p.id === id);
    if (!target) {
      res.status(404).json({ ok: false, error: 'Profile not found.' });
      return;
    }
    if (!target.pinHash) {
      res.json({ ok: true });
      return;
    }
    const locked = pinGuard.retryAfterSeconds(id);
    if (locked > 0) {
      res.setHeader('Retry-After', String(locked));
      res.status(429).json({ ok: false, code: 'pin_locked', error: 'Too many wrong PINs. Try again later.' });
      return;
    }
    if (!(await checkProfilePin(id, String(pin ?? '').trim()))) {
      res.status(401).json({ ok: false, error: 'Invalid 4-digit PIN.' });
      return;
    }
    res.json({ ok: true });
  });

  return router;
}
