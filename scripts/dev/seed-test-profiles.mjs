// Realistic family for a test instance (only against an isolated instance, never the productive data):
// parents WITH PIN, smart-home right and released cameras, a parent without rights, a child.
// Usage: node scripts/dev/seed-test-profiles.mjs http://localhost:3101 <admin password>
const [base, password] = process.argv.slice(2);
if (!base || !password) throw new Error('Usage: seed-test-profiles.mjs <baseUrl> <adminPassword>');
if (!/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(base)) throw new Error('Only localhost test instances are allowed.');

let cookie = '';
async function api(method, path, body) {
  const res = await fetch(base + path, {
    method,
    headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const set = res.headers.getSetCookie?.() ?? [];
  const admin = set.map((c) => c.split(';')[0]).find((c) => c.startsWith('oh_admin_session='));
  if (admin) cookie = admin;
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status} ${JSON.stringify(json)}`);
  return json;
}

await api('POST', '/api/admin/auth/unlock', { password });

const existing = (await api('GET', '/api/profiles')).profiles;
const create = async (payload) => {
  const found = existing.find((p) => p.name === payload.name);
  if (found) return found;
  return (await api('POST', '/api/profiles', payload)).profile;
};

const rita = await create({
  name: 'Rita Eltern', displayName: 'Rita Eltern', role: 'parent', pin: '1111', color: '#f97316',
  permissions: { canManageSmartHome: true, canViewCameras: true },
});
const nora = await create({
  name: 'Nora Eltern', displayName: 'Nora Eltern', role: 'parent', pin: '3333', color: '#a855f7',
  permissions: { canManageSmartHome: true, canViewCameras: false },
});
await create({
  name: 'Paul Eltern', displayName: 'Paul Eltern', role: 'parent', pin: '2222', color: '#14b8a6',
  permissions: { canManageSmartHome: false, canViewCameras: false },
});
await create({ name: 'Lina Kind', displayName: 'Lina Kind', role: 'member', pin: '4444', color: '#ec4899' });

// Cameras: one for the whole family, one only for Nora (by name), one admin only. Nothing listens behind the streams.
const camera = (id, name, accessMode, allowedProfileIds = []) => ({
  id, name, room: 'Test', enabled: true, mainStreamUrl: 'rtsp://127.0.0.1:1/main', subStreamUrl: '', defaultQuality: 'sub',
  accessMode, allowedProfileIds, showOnOverview: false, showInKiosk: false, allowRecording: false, segmentSeconds: 600,
});
const settings = (await api('GET', '/api/settings')).settings;
await api('PUT', '/api/settings', {
  ...settings,
  cameras: {
    ...(settings.cameras ?? {}),
    enabled: true,
    cameras: [
      camera('cam-familie', 'Kamera Familie', 'all_family'),
      camera('cam-nora', 'Kamera nur Nora', 'selected_profiles', [nora.id]),
      camera('cam-admin', 'Kamera nur Admin', 'admin_only'),
    ],
  },
});
console.log(JSON.stringify({ rita: rita.id, nora: nora.id }));
