import { useCallback, useEffect, useId, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Eye,
  EyeOff,
  ImagePlus,
  Loader2,
  Pencil,
  Trash2,
  X,
} from 'lucide-react';
import type { KioskMediaItem } from '@shared/types';
import { MAX_KIOSK_IMAGE_BYTES, classifyKioskUploadFile } from '@shared/kioskMedia';
import {
  KIOSK_MEDIA_CHANGED_EVENT,
  deleteKioskMediaApi,
  fetchKioskMediaApi,
  reorderKioskMediaApi,
  updateKioskMediaApi,
  uploadKioskMediaApi,
} from '../api';
import { useI18n } from '../i18n';
import { Dialog } from './ui/Dialog';

const MAX_CONVERTED_DIMENSION = 2560;
const DIRECT_DATA_URL_RE = /^data:image\/(?:jpeg|jpg|png|webp);base64,/i;

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => reject(reader.error ?? new Error('FileReader failed'));
    reader.readAsDataURL(file);
  });
}

function estimateBase64Bytes(dataUrl: string): number {
  const comma = dataUrl.indexOf(',');
  if (comma < 0) return 0;
  const len = dataUrl.length - comma - 1;
  return Math.floor((len * 3) / 4);
}

/**
 * Decodes an image in the browser (works for HEIC on iOS Safari as well as oversized iPhone JPEGs)
 * and re-encodes it to a compact JPEG data URL within `MAX_KIOSK_IMAGE_BYTES`.
 */
async function convertImageFileToJpegDataUrl(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('decode_failed'));
      el.src = url;
    });
    const srcW = img.naturalWidth || img.width;
    const srcH = img.naturalHeight || img.height;
    if (!srcW || !srcH) throw new Error('decode_failed');

    const scale = Math.min(1, MAX_CONVERTED_DIMENSION / Math.max(srcW, srcH));
    const targetW = Math.max(1, Math.round(srcW * scale));
    const targetH = Math.max(1, Math.round(srcH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('canvas_unavailable');
    ctx.drawImage(img, 0, 0, targetW, targetH);

    for (const quality of [0.9, 0.8, 0.68]) {
      const candidate = canvas.toDataURL('image/jpeg', quality);
      if (candidate.startsWith('data:image/jpeg;base64,') && estimateBase64Bytes(candidate) <= MAX_KIOSK_IMAGE_BYTES) {
        return candidate;
      }
    }
    throw new Error('too_large_after_compress');
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function prepareKioskImageDataUrl(
  file: File,
  kind: 'supported' | 'heic' | 'convertible',
  inferredMime: string
): Promise<string> {
  if (kind === 'supported' && file.size > 0 && file.size <= MAX_KIOSK_IMAGE_BYTES) {
    const raw = await readAsDataUrl(file);
    if (!raw) throw new Error('read_failed');
    if (DIRECT_DATA_URL_RE.test(raw)) return raw;
    // iOS Files/iCloud may leave File.type empty -> FileReader yields data:application/octet-stream;base64,...
    const comma = raw.indexOf(',');
    if (comma > 0 && inferredMime) {
      return `data:${inferredMime};base64,${raw.slice(comma + 1)}`;
    }
    return raw;
  }
  return convertImageFileToJpegDataUrl(file);
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Admin-Verwaltung für eigene Kiosk-Hintergrundbilder:
 * Multi-Upload, Vorschau-Galerie, Umbenennen, Sortieren, Löschen
 * sowie Ein-/Ausblenden direkt über den Rahmen-Status (`Rahmen an` / `Rahmen aus`).
 */
export function KioskMediaManager() {
  const { lang } = useI18n();
  const de = lang === 'de';
  const uploadInputId = useId();
  const [items, setItems] = useState<KioskMediaItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState<{ current: number; total: number } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');
  const [confirmDelete, setConfirmDelete] = useState<KioskMediaItem | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const res = await fetchKioskMediaApi(false);
      if (res.ok && Array.isArray(res.items)) setItems(res.items);
      else if (res.error) setError(res.error);
    } catch {
      setError(de ? 'Kiosk-Bilder konnten nicht geladen werden.' : 'Could not load kiosk images.');
    } finally {
      setLoading(false);
    }
  }, [de]);

  useEffect(() => {
    void load();
    const onChanged = () => void load();
    window.addEventListener(KIOSK_MEDIA_CHANGED_EVENT, onChanged);
    return () => window.removeEventListener(KIOSK_MEDIA_CHANGED_EVENT, onChanged);
  }, [load]);

  const handleFilesSelected = async (files: File[]) => {
    if (files.length === 0) return;
    setError('');
    setUploading({ current: 0, total: files.length });
    const errors: string[] = [];

    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      const displayName = file.name || (de ? `Bild ${i + 1}` : `Image ${i + 1}`);
      setUploading({ current: i + 1, total: files.length });
      if (file.size === 0) {
        errors.push(de ? `${displayName}: Die Datei ist leer.` : `${displayName}: File is empty.`);
        continue;
      }
      const { kind, mime } = classifyKioskUploadFile(file);
      if (kind === 'unsupported') {
        errors.push(
          de
            ? `${displayName}: Ungültiges Format (erlaubt: JPG, PNG, WebP).`
            : `${displayName}: Unsupported format (JPG, PNG, WebP allowed).`
        );
        continue;
      }
      try {
        const dataUrl = await prepareKioskImageDataUrl(file, kind, mime);
        const res = await uploadKioskMediaApi(dataUrl, file.name);
        if (res.ok && res.items) setItems(res.items);
        else errors.push(`${displayName}: ${res.error || (de ? 'Upload fehlgeschlagen.' : 'Upload failed.')}`);
      } catch (err) {
        const code = err instanceof Error ? err.message : '';
        if (code === 'too_large_after_compress') {
          errors.push(
            de
              ? `${displayName}: Bild ist auch nach Verkleinerung größer als 10 MB.`
              : `${displayName}: Image still exceeds 10 MB after resizing.`
          );
        } else if (kind === 'heic' && code === 'decode_failed') {
          errors.push(
            de
              ? `${displayName}: HEIC/HEIF konnte in diesem Browser nicht konvertiert werden. Bitte als JPG/PNG/WebP wählen oder über die iPhone-Fotomediathek auswählen.`
              : `${displayName}: HEIC/HEIF could not be converted in this browser. Please select JPG/PNG/WebP or pick via the iPhone Photo Library.`
          );
        } else {
          errors.push(`${displayName}: ${de ? 'Upload fehlgeschlagen.' : 'Upload failed.'}`);
        }
      }
    }

    setUploading(null);
    if (errors.length > 0) setError(errors.join(' '));
  };

  const handleToggleFrame = async (item: KioskMediaItem) => {
    setBusyId(item.id);
    setError('');
    try {
      const res = await updateKioskMediaApi(item.id, { frameEnabled: !item.frameEnabled });
      if (res.ok && res.items) setItems(res.items);
      else setError(res.error || (de ? 'Rahmen-Status konnte nicht geändert werden.' : 'Could not update frame status.'));
    } catch {
      setError(de ? 'Rahmen-Status konnte nicht geändert werden.' : 'Could not update frame status.');
    } finally {
      setBusyId(null);
    }
  };

  const handleSaveRename = async (item: KioskMediaItem) => {
    const trimmed = editingName.trim();
    setEditingId(null);
    if (!trimmed || trimmed === item.name) return;
    setBusyId(item.id);
    setError('');
    try {
      const res = await updateKioskMediaApi(item.id, { name: trimmed });
      if (res.ok && res.items) setItems(res.items);
      else setError(res.error || (de ? 'Umbenennen fehlgeschlagen.' : 'Rename failed.'));
    } catch {
      setError(de ? 'Umbenennen fehlgeschlagen.' : 'Rename failed.');
    } finally {
      setBusyId(null);
    }
  };

  const handleMove = async (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= items.length) return;
    const next = [...items];
    [next[idx], next[target]] = [next[target], next[idx]];
    setItems(next);
    setError('');
    try {
      const res = await reorderKioskMediaApi(next.map((it) => it.id));
      if (res.ok && res.items) setItems(res.items);
      else {
        setError(res.error || (de ? 'Sortierung fehlgeschlagen.' : 'Reorder failed.'));
        void load();
      }
    } catch {
      setError(de ? 'Sortierung fehlgeschlagen.' : 'Reorder failed.');
      void load();
    }
  };

  const handleConfirmDelete = async () => {
    if (!confirmDelete) return;
    const target = confirmDelete;
    setConfirmDelete(null);
    setBusyId(target.id);
    setError('');
    try {
      const res = await deleteKioskMediaApi(target.id);
      if (res.ok && res.items) setItems(res.items);
      else setError(res.error || (de ? 'Löschen fehlgeschlagen.' : 'Delete failed.'));
    } catch {
      setError(de ? 'Löschen fehlgeschlagen.' : 'Delete failed.');
    } finally {
      setBusyId(null);
    }
  };

  const activeCount = items.filter((it) => it.frameEnabled).length;

  return (
    <div className="min-w-0 space-y-3 overflow-x-clip border-t border-slate-800/80 pt-4" data-testid="kiosk-media-manager">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-xs font-semibold tracking-wider text-slate-300 uppercase">
            {de ? 'Eigene Kiosk-Bilder & Rahmen-Steuerung' : 'Custom Kiosk Images & Frame Control'}
          </h3>
          <p className="mt-0.5 text-[11px] text-slate-400">
            {de
              ? `${activeCount} von ${items.length} aktiv („Rahmen an“). Ausgeblendete Bilder („Rahmen aus“) bleiben gespeichert.`
              : `${activeCount} of ${items.length} active (Frame on). Hidden images (Frame off) remain saved.`}
          </p>
        </div>
        <label
          htmlFor={uploadInputId}
          data-testid="kiosk-media-upload-label"
          className={`relative inline-flex min-h-[44px] min-w-[44px] shrink-0 cursor-pointer touch-manipulation select-none items-center gap-2 rounded-lg border border-cyan-500/45 bg-cyan-500/15 px-3.5 py-2 text-xs font-semibold text-cyan-200 transition focus-within:ring-2 focus-within:ring-cyan-400/70 hover:bg-cyan-500/25 ${
            uploading ? 'pointer-events-none opacity-65' : ''
          }`}
        >
          {uploading ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          ) : (
            <ImagePlus className="h-4 w-4" aria-hidden="true" />
          )}
          <span>
            {uploading
              ? de
                ? `Lade hoch (${uploading.current}/${uploading.total})…`
                : `Uploading (${uploading.current}/${uploading.total})…`
              : de
                ? 'Bilder hochladen'
                : 'Upload images'}
          </span>
          <input
            id={uploadInputId}
            type="file"
            multiple
            disabled={Boolean(uploading)}
            accept="image/*"
            aria-label={de ? 'Kiosk-Bilder hochladen' : 'Upload kiosk images'}
            data-testid="kiosk-media-upload-input"
            className="sr-only"
            onChange={(e) => {
              const selected = e.target.files ? Array.from(e.target.files) : [];
              e.target.value = '';
              void handleFilesSelected(selected);
            }}
          />
        </label>
      </div>

      <p className="text-[11px] text-slate-400">
        {de
          ? 'Erlaubte Formate: JPG, PNG, WebP (HEIC & große Fotos werden auf iPhone/Safari automatisch konvertiert/verkleinert) · max. 10 MB pro Bild · Mehrfachauswahl möglich.'
          : 'Allowed formats: JPG, PNG, WebP (HEIC & large photos are automatically converted/resized on iPhone/Safari) · max. 10 MB per image · multi-select supported.'}
      </p>

      {error && (
        <div role="alert" className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
          {error}
        </div>
      )}

      {loading ? (
        <div className="rounded-xl border border-slate-800 bg-slate-950/50 p-4 text-xs text-slate-400">
          {de ? 'Lade Kiosk-Bilder…' : 'Loading kiosk images…'}
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-800 bg-slate-950/40 p-5 text-center text-xs text-slate-400">
          {de
            ? 'Noch keine eigenen Kiosk-Bilder hochgeladen. Lade oben ein oder mehrere Fotos hoch.'
            : 'No custom kiosk images uploaded yet. Upload one or more photos above.'}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {items.map((item, idx) => {
            const isBusy = busyId === item.id;
            const isEditing = editingId === item.id;
            return (
              <div
                key={item.id}
                data-testid="kiosk-media-card"
                data-frame-enabled={item.frameEnabled ? 'true' : 'false'}
                className={`flex flex-col overflow-hidden rounded-xl border transition ${
                  item.frameEnabled
                    ? 'border-emerald-500/35 bg-slate-950/70'
                    : 'border-slate-800 bg-slate-950/40 opacity-80'
                }`}
              >
                <div className="relative aspect-video w-full overflow-hidden bg-slate-900">
                  <img
                    src={item.url}
                    alt={item.name}
                    loading="lazy"
                    className={`h-full w-full object-cover transition ${
                      item.frameEnabled ? 'opacity-100' : 'opacity-40 grayscale-[40%]'
                    }`}
                  />
                  <span
                    className={`absolute top-2 left-2 rounded-md border px-2 py-0.5 text-[10px] font-semibold backdrop-blur-sm ${
                      item.frameEnabled
                        ? 'border-emerald-400/50 bg-emerald-950/75 text-emerald-200'
                        : 'border-slate-600/60 bg-slate-950/80 text-slate-300'
                    }`}
                  >
                    {item.frameEnabled
                      ? de
                        ? 'Rahmen an'
                        : 'Frame on'
                      : de
                        ? 'Rahmen aus'
                        : 'Frame off'}
                  </span>
                </div>

                <div className="flex flex-1 flex-col gap-2 p-3">
                  {isEditing ? (
                    <div className="flex items-center gap-1">
                      <input
                        type="text"
                        value={editingName}
                        maxLength={80}
                        autoFocus
                        onChange={(e) => setEditingName(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') void handleSaveRename(item);
                          if (e.key === 'Escape') setEditingId(null);
                        }}
                        aria-label={de ? 'Bildname' : 'Image name'}
                        className="min-h-[44px] min-w-0 flex-1 rounded-lg border border-cyan-500/50 bg-slate-900 px-2.5 text-xs text-white focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => void handleSaveRename(item)}
                        aria-label={de ? 'Speichern' : 'Save'}
                        className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-emerald-500/40 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25"
                      >
                        <Check className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingId(null)}
                        aria-label={de ? 'Abbrechen' : 'Cancel'}
                        className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-slate-700 bg-slate-900 text-slate-300 hover:text-white"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    </div>
                  ) : (
                    <div className="flex items-center justify-between gap-1.5">
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-xs font-semibold text-white" title={item.name}>
                          {item.name}
                        </div>
                        <div className="text-[10px] text-slate-400 tabular-nums">
                          {formatBytes(item.sizeBytes)}
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => {
                          setEditingId(item.id);
                          setEditingName(item.name);
                        }}
                        aria-label={de ? `${item.name} umbenennen` : `Rename ${item.name}`}
                        className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-lg border border-slate-800 bg-slate-900 text-slate-300 hover:border-slate-600 hover:text-white disabled:opacity-50"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  )}

                  {/* Rahmen an / Rahmen aus Toggle (min 44x44px) */}
                  <button
                    type="button"
                    disabled={isBusy}
                    aria-pressed={item.frameEnabled}
                    data-testid={`kiosk-media-frame-toggle-${item.id}`}
                    onClick={() => void handleToggleFrame(item)}
                    className={`inline-flex min-h-[44px] w-full items-center justify-between gap-2 rounded-lg border px-3 text-xs font-semibold transition disabled:opacity-50 ${
                      item.frameEnabled
                        ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25'
                        : 'border-slate-700 bg-slate-900 text-slate-300 hover:border-slate-500 hover:text-white'
                    }`}
                  >
                    <span className="inline-flex items-center gap-1.5">
                      {item.frameEnabled ? (
                        <Eye className="h-4 w-4 shrink-0" aria-hidden="true" />
                      ) : (
                        <EyeOff className="h-4 w-4 shrink-0" aria-hidden="true" />
                      )}
                      <span>
                        {item.frameEnabled
                          ? de
                            ? 'Rahmen an'
                            : 'Frame on'
                          : de
                            ? 'Rahmen aus'
                            : 'Frame off'}
                      </span>
                    </span>
                    <span className="text-[10px] font-medium opacity-80">
                      {item.frameEnabled
                        ? de
                          ? 'Eingeblendet'
                          : 'Visible'
                        : de
                          ? 'Ausgeblendet'
                          : 'Hidden'}
                    </span>
                  </button>

                  {/* Sortieren & Löschen */}
                  <div className="flex items-center justify-between gap-1.5">
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={isBusy || idx === 0}
                        onClick={() => void handleMove(idx, -1)}
                        aria-label={de ? 'Nach vorne verschieben' : 'Move earlier'}
                        className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-slate-800 bg-slate-900 text-slate-300 hover:border-slate-600 hover:text-white disabled:opacity-35"
                      >
                        <ArrowLeft className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        disabled={isBusy || idx === items.length - 1}
                        onClick={() => void handleMove(idx, 1)}
                        aria-label={de ? 'Nach hinten verschieben' : 'Move later'}
                        className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-slate-800 bg-slate-900 text-slate-300 hover:border-slate-600 hover:text-white disabled:opacity-35"
                      >
                        <ArrowRight className="h-4 w-4" />
                      </button>
                    </div>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => setConfirmDelete(item)}
                      aria-label={de ? `${item.name} löschen` : `Delete ${item.name}`}
                      className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-rose-500/35 bg-rose-500/10 text-rose-200 hover:bg-rose-500/20 disabled:opacity-50"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <Dialog
        open={Boolean(confirmDelete)}
        onClose={() => setConfirmDelete(null)}
        ariaLabelledBy="kiosk-media-delete-title"
        panelClassName="np-card w-full max-w-sm rounded-2xl border border-slate-700 p-5 shadow-2xl"
      >
        <h4 id="kiosk-media-delete-title" className="text-sm font-bold text-white">
          {de ? 'Kiosk-Bild löschen?' : 'Delete kiosk image?'}
        </h4>
        <p className="mt-2 text-xs text-slate-300">
          {de
            ? `„${confirmDelete?.name ?? ''}“ wird dauerhaft entfernt. Wenn du es nur vorübergehend verbergen möchtest, nutze stattdessen „Rahmen aus“.`
            : `"${confirmDelete?.name ?? ''}" will be permanently removed. To hide it temporarily, use "Frame off" instead.`}
        </p>
        <div className="mt-4 flex flex-wrap justify-end gap-2">
          <button
            type="button"
            onClick={() => setConfirmDelete(null)}
            className="min-h-[44px] rounded-xl border border-slate-700 bg-slate-900 px-3.5 text-xs font-medium text-slate-200 hover:text-white"
          >
            {de ? 'Abbrechen' : 'Cancel'}
          </button>
          <button
            type="button"
            onClick={() => void handleConfirmDelete()}
            className="min-h-[44px] rounded-xl bg-rose-600 px-3.5 text-xs font-semibold text-white hover:bg-rose-500"
          >
            {de ? 'Dauerhaft löschen' : 'Delete permanently'}
          </button>
        </div>
      </Dialog>
    </div>
  );
}
