import { useState } from 'react';
import { ImagePlus, Trash2 } from 'lucide-react';
import type { FamilyProfile } from '@shared/types';
import {
  deleteProfileAvatarApi,
  deleteProfileBackgroundApi,
  uploadProfileAvatarApi,
  uploadProfileBackgroundApi,
} from '../api';
import { useI18n } from '../i18n';
import { IMAGE_INPUT_ACCEPT, describeImageError, prepareImageDataUrl } from '../imageUpload';
import { ProfileAvatar } from './ProfileSwitcher';

/** Same limit as the server (`MAX_PROFILE_BG_BYTES`); larger photos are shrunk in the browser. */
const MAX_IMAGE_BYTES = 3 * 1024 * 1024;
const MAX_DIMENSION: Record<'avatar' | 'background', number> = { avatar: 1024, background: 1920 };

type MediaKind = 'avatar' | 'background';

interface Props {
  profile: FamilyProfile;
  onProfilesChanged: (profiles: FamilyProfile[]) => void;
}

/** Self-service for the own profile photo and banner; the server refuses other profiles. */
export function ProfileMediaCard({ profile, onProfilesChanged }: Props) {
  const { lang } = useI18n();
  const de = lang === 'de';
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const run = async (request: () => Promise<{ ok: boolean; error?: string; profiles?: FamilyProfile[] }>) => {
    setBusy(true);
    setError('');
    try {
      const res = await request();
      if (!res.ok) setError(res.error || (de ? 'Das hat nicht geklappt.' : 'That did not work.'));
      else if (res.profiles) onProfilesChanged(res.profiles);
    } catch {
      setError(de ? 'Das Bild konnte nicht übertragen werden.' : 'The image could not be transferred.');
    } finally {
      setBusy(false);
    }
  };

  const upload = (kind: MediaKind, file: File | undefined) => {
    if (!file) return;
    const send = kind === 'avatar' ? uploadProfileAvatarApi : uploadProfileBackgroundApi;
    void (async () => {
      setBusy(true);
      setError('');
      let dataUrl: string;
      try {
        // iPhone photos (HEIC, 5 to 12 MB) become a JPEG within the server limit
        dataUrl = await prepareImageDataUrl(file, { maxBytes: MAX_IMAGE_BYTES, maxDimension: MAX_DIMENSION[kind] });
      } catch (err) {
        setError(describeImageError(err, { maxBytes: MAX_IMAGE_BYTES, lang: de ? 'de' : 'en' }));
        setBusy(false);
        return;
      }
      await run(() => send(profile.id, dataUrl));
    })();
  };

  const rows: Array<{ kind: MediaKind; label: string; upload: string; remove: string; present: boolean }> = [
    {
      kind: 'avatar',
      label: de ? 'Profilbild' : 'Profile photo',
      upload: de ? 'Profilbild hochladen' : 'Upload photo',
      remove: de ? 'Profilbild entfernen' : 'Remove photo',
      present: Boolean(profile.avatarImageUrl),
    },
    {
      kind: 'background',
      label: de ? 'Banner / Hintergrund' : 'Banner / background',
      upload: de ? 'Hintergrund hochladen' : 'Upload background',
      remove: de ? 'Hintergrund entfernen' : 'Remove background',
      present: Boolean(profile.backgroundImageUrl),
    },
  ];

  return (
    <section data-profile-media className="np-card rounded-3xl border border-slate-800 p-5">
      <h3 className="text-sm font-bold text-white">{de ? 'Profilbild & Hintergrund' : 'Photo & background'}</h3>
      <p className="mt-0.5 text-xs text-slate-400">
        {de
          ? 'JPG, PNG, WebP oder iPhone-Foto (HEIC). Große Bilder werden automatisch verkleinert.'
          : 'JPG, PNG, WebP or iPhone photo (HEIC). Large images are shrunk automatically.'}
      </p>

      <div className="mt-3 space-y-3">
        {rows.map((row) => (
          <div key={row.kind} className="flex flex-wrap items-center gap-3">
            {row.kind === 'avatar' ? (
              <ProfileAvatar profile={profile} size="lg" />
            ) : profile.backgroundImageUrl ? (
              <img
                src={profile.backgroundImageUrl}
                alt=""
                className="h-[52px] w-[92px] rounded-xl border border-slate-700 object-cover"
              />
            ) : (
              <span className="h-[52px] w-[92px] rounded-xl border border-dashed border-slate-700" />
            )}
            <span className="min-w-[120px] flex-1 text-xs font-semibold text-slate-200">{row.label}</span>
            <label
              className={`inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-xl border border-cyan-500/40 bg-cyan-500/15 px-3.5 py-2 text-xs font-semibold text-cyan-200 transition hover:bg-cyan-500/25 ${
                busy ? 'pointer-events-none opacity-60' : ''
              }`}
            >
              <ImagePlus className="h-4 w-4" />
              <span>{row.upload}</span>
              <input
                type="file"
                accept={IMAGE_INPUT_ACCEPT}
                aria-label={row.upload}
                className="sr-only"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  upload(row.kind, file);
                }}
              />
            </label>
            {row.present && (
              <button
                type="button"
                disabled={busy}
                aria-label={row.remove}
                onClick={() =>
                  void run(() =>
                    row.kind === 'avatar'
                      ? deleteProfileAvatarApi(profile.id)
                      : deleteProfileBackgroundApi(profile.id)
                  )
                }
                className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-rose-500/35 bg-rose-500/10 text-rose-200 transition hover:bg-rose-500/20 disabled:opacity-60"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            )}
          </div>
        ))}
      </div>

      {error && (
        <div role="alert" className="mt-3 rounded-xl bg-rose-500/15 px-3 py-2 text-xs text-rose-200">
          {error}
        </div>
      )}
    </section>
  );
}
