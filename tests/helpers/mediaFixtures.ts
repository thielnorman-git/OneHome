/** Fixtures for the profile photo, manual network device and shared camera tests. */
import { createParentShoppingProfile, createTestProfilesFixture } from './fixtures.js';

export const TEST_SUBNET = '192.168.50.0/24';

/** A buffer the server accepts as JPEG (magic bytes only), `size` bytes long. */
export function fakeJpeg(size: number): Buffer {
  const buf = Buffer.alloc(size, 0x20);
  buf.set([0xff, 0xd8, 0xff, 0xe0]);
  return buf;
}

const camera = (id: string, name: string, accessMode: string, allowedProfileIds: string[] = []) => ({
  id,
  name,
  room: 'Test',
  enabled: true,
  // Nothing listens here: tests never start a real stream
  mainStreamUrl: 'rtsp://127.0.0.1:1/main',
  subStreamUrl: '',
  defaultQuality: 'sub',
  accessMode,
  allowedProfileIds,
  showOnOverview: false,
  showInKiosk: false,
  allowRecording: true,
  segmentSeconds: 600,
});

export function createTestCameraSettings() {
  return {
    enabled: true,
    ffmpegPath: '',
    cameras: [
      camera('cam-shared', 'Kamera Kinderzimmer', 'selected_profiles', [
        'profile-kid',
        'profile-kid-parentlock',
        'profile-kid-adminlock',
      ]),
      camera('cam-parents', 'Kamera Eltern', 'selected_profiles', ['profile-parent']),
      camera('cam-family', 'Kamera Familie', 'all_family'),
      camera('cam-admin', 'Kamera Verwaltung', 'admin_only'),
    ],
  };
}

/** Kid, parent (both without the camera permission) and two kids locked by parent / admin. PIN 1234. */
export function createCameraProfiles() {
  const profiles = createTestProfilesFixture();
  const list = profiles.profiles as Array<Record<string, unknown>>;
  const kid = list.find((p) => p.id === 'profile-kid')!;
  list.push(
    createParentShoppingProfile(),
    {
      ...kid,
      id: 'profile-kid-parentlock',
      name: 'Ben Gesperrt',
      parentOverrides: { lockedModules: ['cameras'] },
    },
    {
      ...kid,
      id: 'profile-kid-adminlock',
      name: 'Mia Gesperrt',
      adminOverrides: { lockedModules: [], lockCameraAccess: true },
    }
  );
  return profiles;
}
