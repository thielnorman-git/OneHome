import { useState } from 'react';
import { ImagePlus, Trash2, UserCog, X } from 'lucide-react';
import type { FamilyProfile } from '@shared/types';
import { deleteProfileAvatarApi, uploadProfileAvatarApi } from '../api';
import { useI18n } from '../i18n';
import { ProfileAvatar, getRoleLabel } from './ProfileSwitcher';
import { Dialog } from './ui/Dialog';

interface ProfileSelfEditModalProps {
  open: boolean;
  profile: FamilyProfile | null;
  onClose: () => void;
  onProfilesChanged: (profiles: FamilyProfile[]) => void;
  onOpenPersonalSettings: () => void;
}

/**
 * Self-service "Profil bearbeiten" dialog for the currently active profile.
 * Only the circular profile photo can be changed here; role, permissions and other
 * profiles are never touched (server enforces 403 for foreign userIds).
 * No backdrop-click close: only explicit buttons close the dialog.
 */
export function ProfileSelfEditModal({
  open,
  profile,
  onClose,
  onProfilesChanged,
  onOpenPersonalSettings,
}: ProfileSelfEditModalProps) {
  const { lang } = useI18n();
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  if (!open || !profile) return null;

  const handleFile = (file: File | undefined) => {
    if (!file) return;
    if (file.size > 3 * 1024 * 1024) {
      setErrorMsg(
        lang === 'de' ? 'Das Profilfoto darf maximal 3 MB groß sein.' : 'Profile photo must be 3 MB or smaller.'
      );
      return;
    }
    setErrorMsg(null);
    setBusy(true);
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const dataUrl = typeof reader.result === 'string' ? reader.result : '';
        if (!dataUrl) return;
        const res = await uploadProfileAvatarApi(profile.id, dataUrl);
        if (!res.ok) {
          setErrorMsg(res.error || (lang === 'de' ? 'Upload fehlgeschlagen.' : 'Upload failed.'));
          return;
        }
        if (res.profiles) onProfilesChanged(res.profiles);
      } finally {
        setBusy(false);
      }
    };
    reader.onerror = () => setBusy(false);
    reader.readAsDataURL(file);
  };

  const handleRemove = async () => {
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await deleteProfileAvatarApi(profile.id);
      if (!res.ok) {
        setErrorMsg(
          res.error || (lang === 'de' ? 'Profilfoto konnte nicht entfernt werden.' : 'Could not remove profile photo.')
        );
        return;
      }
      if (res.profiles) onProfilesChanged(res.profiles);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      onClose={onClose}
      ariaLabelledBy="profile-self-edit-title"
      backdropClassName="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      panelClassName="np-card w-full max-w-md max-h-[90vh] overflow-y-auto rounded-3xl border border-slate-800 shadow-2xl"
    >
        <div className="flex items-center justify-between gap-3 border-b border-slate-800/80 px-5 py-4">
          <div className="flex items-center gap-3">
            <UserCog className="h-5 w-5 text-cyan-400" />
            <h3 id="profile-self-edit-title" className="text-base font-bold text-white">
              {lang === 'de' ? 'Profil bearbeiten' : 'Edit Profile'}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={lang === 'de' ? 'Schließen' : 'Close'}
            className="inline-flex h-[44px] w-[44px] items-center justify-center rounded-xl text-slate-400 transition hover:bg-slate-800/60 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 p-5">
          <div className="flex items-center gap-4">
            <ProfileAvatar profile={profile} size="lg" />
            <div className="min-w-0">
              <div className="truncate text-sm font-bold text-white">{profile.displayName || profile.name}</div>
              <div className="text-[11px] text-slate-400">{getRoleLabel(profile.role, lang)}</div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label
              className={`inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-xl border border-cyan-500/40 bg-cyan-500/15 px-3.5 py-2 text-xs font-semibold text-cyan-200 transition hover:bg-cyan-500/25 ${
                busy ? 'pointer-events-none opacity-60' : ''
              }`}
            >
              <ImagePlus className="h-4 w-4" />
              <span>{lang === 'de' ? 'Profilfoto hochladen' : 'Upload Photo'}</span>
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  handleFile(file);
                }}
              />
            </label>
            {profile.avatarImageUrl && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleRemove()}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3.5 py-2 text-xs font-semibold text-rose-200 transition hover:bg-rose-500/20 disabled:opacity-60"
              >
                <Trash2 className="h-4 w-4" />
                <span>{lang === 'de' ? 'Foto entfernen' : 'Remove Photo'}</span>
              </button>
            )}
          </div>

          {errorMsg && (
            <div className="rounded-2xl border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200">
              {errorMsg}
            </div>
          )}

          <p className="text-[11px] text-slate-400">
            {lang === 'de'
              ? 'Rolle und Berechtigungen können nur von Administratoren geändert werden.'
              : 'Role and permissions can only be changed by administrators.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800/80 px-5 py-3.5">
          <button
            type="button"
            onClick={() => {
              onClose();
              onOpenPersonalSettings();
            }}
            className="min-h-[44px] rounded-xl border border-slate-700 bg-slate-900 px-3.5 py-2 text-xs font-medium text-slate-200 transition hover:text-white"
          >
            {lang === 'de' ? 'Persönliche Einstellungen' : 'Personal Settings'}
          </button>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] rounded-xl bg-cyan-500 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-cyan-400"
          >
            {lang === 'de' ? 'Schließen' : 'Close'}
          </button>
        </div>
    </Dialog>
  );
}
