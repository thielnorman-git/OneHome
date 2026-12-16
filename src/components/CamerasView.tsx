import { useCallback, useEffect, useRef, useState } from 'react';
import { Dialog } from './ui/Dialog';
import {
  Activity,
  AlertTriangle,
  Camera,
  Check,
  Circle,
  Copy,
  Download,
  Film,
  Image as ImageIcon,
  Maximize2,
  Pause,
  Play,
  RefreshCw,
  Settings,
  Shield,
  Square,
  Trash2,
  Video,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type {
  CameraMotionSnapshotItem,
  CameraRecordingItem,
  CameraRuntimeInfo,
  CameraStreamQuality,
  FamilyProfile,
} from '@shared/types';
import {
  clearCameraMotionSnapshotsApi,
  deleteCameraMotionSnapshotApi,
  deleteCameraRecordingApi,
  fetchCameraMotionSnapshotsApi,
  fetchCameraRecordingsApi,
  fetchCamerasApi,
  startCameraRecordingApi,
  stopCameraRecordingApi,
  toggleCameraMotionApi,
} from '../api';
import { useI18n } from '../i18n';
import { isCameraAccessLocked } from '@shared/profilePermissions';

interface CamerasViewProps {
  isAdmin: boolean;
  activeProfile: FamilyProfile | null;
  compact?: boolean;
  onlyOverviewEnabled?: boolean;
  onOpenAdminSettings?: () => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function CamerasView({
  isAdmin,
  activeProfile,
  compact = false,
  onlyOverviewEnabled = false,
  onOpenAdminSettings,
}: CamerasViewProps) {
  const { lang, locale } = useI18n();
  const [loading, setLoading] = useState(true);
  const [ffmpegAvailable, setFfmpegAvailable] = useState(true);
  const [cameras, setCameras] = useState<CameraRuntimeInfo[]>([]);
  const [qualities, setQualities] = useState<Record<string, CameraStreamQuality>>({});
  const [liveActive, setLiveActive] = useState<Record<string, boolean>>({});
  const [snapNonces, setSnapNonces] = useState<Record<string, number>>({});
  const [streamErrors, setStreamErrors] = useState<Record<string, boolean>>({});
  const [streamLoaded, setStreamLoaded] = useState<Record<string, boolean>>({});
  const [fallbackMjpeg, setFallbackMjpeg] = useState<Record<string, boolean>>({});
  const [mutedByCam, setMutedByCam] = useState<Record<string, boolean>>({});
  const [volumeByCam, setVolumeByCam] = useState<Record<string, number>>({});
  const videoRefs = useRef<Record<string, HTMLVideoElement | null>>({});
  const [fullscreenCamId, setFullscreenCamId] = useState<string | null>(null);
  const [recordingsByCam, setRecordingsByCam] = useState<Record<string, CameraRecordingItem[]>>({});
  const [expandedRecCam, setExpandedRecCam] = useState<string | null>(null);
  const [busyRecCam, setBusyRecCam] = useState<string | null>(null);
  const [motionSnapsByCam, setMotionSnapsByCam] = useState<Record<string, CameraMotionSnapshotItem[]>>({});
  const [expandedMotionCam, setExpandedMotionCam] = useState<string | null>(null);
  const [busyMotionCam, setBusyMotionCam] = useState<string | null>(null);
  const [lightboxSnap, setLightboxSnap] = useState<{
    camId: string;
    camName: string;
    snap: CameraMotionSnapshotItem;
  } | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<string | null>(null);

  const profileId = activeProfile?.id;
  // Which cameras a profile sees is decided by the server; locked profiles do not even ask
  const canViewCameras = isAdmin || Boolean(activeProfile && !isCameraAccessLocked(activeProfile));

  // Immediately wipe all camera state on profile switch, logout, or revoked permission
  useEffect(() => {
    setCameras([]);
    setRecordingsByCam({});
    setMotionSnapsByCam({});
    setLightboxSnap(null);
    setFullscreenCamId(null);
    setLiveActive({});
  }, [profileId, isAdmin, canViewCameras]);

  const loadCameras = useCallback(async () => {
    if (!canViewCameras) {
      setCameras([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const res = await fetchCamerasApi({ isAdmin, profileId });
      setFfmpegAvailable(res.ffmpegAvailable);
      const list = onlyOverviewEnabled
        ? res.cameras.filter((c) => c.config.showOnOverview)
        : res.cameras;
      setCameras(list);
      setQualities((prev) => {
        const next = { ...prev };
        for (const item of list) {
          if (!next[item.config.id]) next[item.config.id] = item.config.defaultQuality || 'sub';
        }
        return next;
      });
      setLiveActive((prev) => {
        const next = { ...prev };
        for (const item of list) {
          if (next[item.config.id] === undefined) next[item.config.id] = !compact;
        }
        return next;
      });
    } finally {
      setLoading(false);
    }
  }, [isAdmin, profileId, compact, onlyOverviewEnabled]);

  useEffect(() => {
    void loadCameras();
  }, [loadCameras]);

  const authQuery = (extra: Record<string, string> = {}) => {
    const qs = new URLSearchParams(extra);
    if (isAdmin) qs.set('admin', '1');
    if (profileId) qs.set('profileId', profileId);
    return qs.toString();
  };

  const handleCopy = (key: string, value: string) => {
    void navigator.clipboard?.writeText(value);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1600);
  };

  const handleToggleRecording = async (item: CameraRuntimeInfo) => {
    setBusyRecCam(item.config.id);
    setActionMsg(null);
    try {
      if (item.recording) {
        await stopCameraRecordingApi(item.config.id);
        setActionMsg(lang === 'de' ? 'Aufnahme gestoppt.' : 'Recording stopped.');
      } else {
        const res = await startCameraRecordingApi(item.config.id);
        if (!res.ok) {
          setActionMsg(res.error || (lang === 'de' ? 'Aufnahme fehlgeschlagen.' : 'Recording failed.'));
        } else {
          setActionMsg(
            lang === 'de'
              ? 'Verlustfreie Segment-Aufnahme (-c copy) gestartet.'
              : 'Lossless segmented recording (-c copy) started.'
          );
        }
      }
      await loadCameras();
      if (expandedRecCam === item.config.id) {
        const recs = await fetchCameraRecordingsApi(item.config.id, { isAdmin, profileId });
        setRecordingsByCam((prev) => ({ ...prev, [item.config.id]: recs }));
      }
    } finally {
      setBusyRecCam(null);
    }
  };

  const toggleRecordingsList = async (cameraId: string) => {
    if (expandedRecCam === cameraId) {
      setExpandedRecCam(null);
      return;
    }
    setExpandedRecCam(cameraId);
    const recs = await fetchCameraRecordingsApi(cameraId, { isAdmin, profileId });
    setRecordingsByCam((prev) => ({ ...prev, [cameraId]: recs }));
  };

  const handleDeleteRecording = async (cameraId: string, fileName: string) => {
    await deleteCameraRecordingApi(cameraId, fileName);
    const recs = await fetchCameraRecordingsApi(cameraId, { isAdmin, profileId });
    setRecordingsByCam((prev) => ({ ...prev, [cameraId]: recs }));
    await loadCameras();
  };

  const handleToggleMotion = async (item: CameraRuntimeInfo) => {
    setBusyMotionCam(item.config.id);
    setActionMsg(null);
    try {
      const next = !Boolean(item.motionActive || item.config.motionDetection?.enabled);
      const res = await toggleCameraMotionApi(item.config.id, next);
      if (!res.ok) {
        setActionMsg(res.error || (lang === 'de' ? 'Bewegungserkennung fehlgeschlagen.' : 'Motion toggle failed.'));
      } else {
        setActionMsg(
          next
            ? lang === 'de'
              ? 'Bewegungserkennung aktiviert – erkannte Bewegungen werden automatisch als Screenshot gespeichert.'
              : 'Motion detection enabled – detected motion will automatically save screenshots.'
            : lang === 'de'
              ? 'Bewegungserkennung deaktiviert.'
              : 'Motion detection disabled.'
        );
      }
      await loadCameras();
    } finally {
      setBusyMotionCam(null);
    }
  };

  const refreshMotionSnapshots = async (cameraId: string) => {
    const snaps = await fetchCameraMotionSnapshotsApi(cameraId, { isAdmin, profileId });
    setMotionSnapsByCam((prev) => ({ ...prev, [cameraId]: snaps }));
  };

  const toggleMotionGallery = async (cameraId: string) => {
    if (expandedMotionCam === cameraId) {
      setExpandedMotionCam(null);
      return;
    }
    setExpandedMotionCam(cameraId);
    await refreshMotionSnapshots(cameraId);
  };

  const handleDeleteMotionSnap = async (cameraId: string, fileName: string) => {
    await deleteCameraMotionSnapshotApi(cameraId, fileName);
    if (lightboxSnap?.camId === cameraId && lightboxSnap.snap.fileName === fileName) {
      setLightboxSnap(null);
    }
    await refreshMotionSnapshots(cameraId);
    await loadCameras();
  };

  const handleClearMotionSnaps = async (cameraId: string) => {
    await clearCameraMotionSnapshotsApi(cameraId);
    if (lightboxSnap?.camId === cameraId) setLightboxSnap(null);
    setMotionSnapsByCam((prev) => ({ ...prev, [cameraId]: [] }));
    await loadCameras();
  };

  if (onlyOverviewEnabled && !loading && cameras.length === 0) {
    return null;
  }

  const fullscreenItem = cameras.find((c) => c.config.id === fullscreenCamId) ?? null;

  if (!canViewCameras) return null;

  // Compact = widget inside an overview card: one level deeper, so preset radius tokens apply.
  const radius = compact
    ? {
        dialog: 'rounded-2xl',
        card: 'rounded-xl!',
        box: 'rounded-xl',
        control: 'rounded-lg',
        inner: 'rounded-md',
        chip: 'rounded-md',
        pill: 'rounded-md',
      }
    : {
        dialog: 'rounded-3xl',
        card: 'rounded-3xl',
        box: 'rounded-2xl',
        control: 'rounded-xl',
        inner: 'rounded-lg',
        chip: 'rounded',
        pill: 'rounded-full',
      };

  return (
    <div className="space-y-4">
      {!compact && (
        <div className="np-card flex flex-wrap items-center justify-between gap-3 rounded-3xl p-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-cyan-500/15 text-cyan-400">
              <Video className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-white">
                {lang === 'de' ? 'Kameras & Live-Streams' : 'Cameras & Live Streams'}
              </h2>
              <p className="text-xs text-slate-400">
                {lang === 'de'
                  ? 'Bandbreitenschonender Substream (640×360), HD-Hauptstream (1080p), Schnappschüsse & verlustfreie Aufnahme'
                  : 'Low-bandwidth substream (640×360), HD main stream (1080p), snapshots & lossless recording'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void loadCameras()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>{lang === 'de' ? 'Aktualisieren' : 'Refresh'}</span>
            </button>
            {isAdmin && onOpenAdminSettings && (
              <button
                type="button"
                onClick={onOpenAdminSettings}
                className="inline-flex items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/15 px-3 py-1.5 text-xs font-semibold text-amber-200 hover:bg-amber-500/25"
              >
                <Settings className="h-3.5 w-3.5" />
                <span>{lang === 'de' ? 'Zugriff & Kameras konfigurieren' : 'Configure Access'}</span>
              </button>
            )}
          </div>
        </div>
      )}

      {!ffmpegAvailable && cameras.length > 0 && (
        <div className={`${radius.box} border border-amber-500/40 bg-amber-500/10 p-4 text-xs text-amber-200`}>
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
            <div className="space-y-2">
              <div className="font-semibold">
                {lang === 'de'
                  ? 'ffmpeg ist auf dem Server noch nicht installiert – Browser-Live-Vorschau & Aufnahme benötigen ffmpeg.'
                  : 'ffmpeg is not installed on the server yet – browser live preview & recording require ffmpeg.'}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <code className="rounded-lg bg-slate-950/90 px-2.5 py-1 font-mono text-[11px] text-cyan-300">
                  winget install Gyan.FFmpeg
                </code>
                <button
                  type="button"
                  onClick={() => handleCopy('winget-ff', 'winget install Gyan.FFmpeg')}
                  className="inline-flex items-center gap-1 rounded-lg border border-amber-500/40 bg-slate-900 px-2 py-1 text-[11px] font-medium text-amber-200 hover:bg-slate-800"
                >
                  {copiedKey === 'winget-ff' ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                  <span>{lang === 'de' ? 'Befehl kopieren' : 'Copy command'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {actionMsg && (
        <div className={`${radius.box} border border-cyan-500/35 bg-cyan-500/10 px-4 py-2 text-xs text-cyan-200`}>
          {actionMsg}
        </div>
      )}

      {loading ? (
        <div className={`np-card ${radius.card} p-8 text-center text-xs text-slate-400`}>
          {lang === 'de' ? 'Lade Kameras…' : 'Loading cameras…'}
        </div>
      ) : cameras.length === 0 ? (
        <div className={`np-card ${radius.card} border border-dashed border-slate-800 p-8 text-center text-xs text-slate-400`}>
          {lang === 'de'
            ? 'Aktuell sind keine Kameras für dieses Profil freigegeben. Im Admin-Bereich unter Einstellungen → Kameras kannst du Zugriff und Freigaben steuern.'
            : 'No cameras are currently enabled for this profile. Manage access in Admin → Settings → Cameras.'}
        </div>
      ) : (
        <div className={`grid grid-cols-1 gap-4 ${cameras.length > 1 ? 'xl:grid-cols-2' : ''}`}>
          {cameras.map((item) => {
            const cam = item.config;
            const quality = qualities[cam.id] ?? cam.defaultQuality ?? 'sub';
            const isLive = Boolean(liveActive[cam.id]);
            const snapNonce = snapNonces[cam.id] ?? 0;
            const useMjpeg = Boolean(fallbackMjpeg[cam.id]);
            const isMuted = mutedByCam[cam.id] ?? true;
            const volume = volumeByCam[cam.id] ?? 0.8;
            const hasSub = Boolean(cam.subStreamUrl || !isAdmin);
            const liveFmp4Src = `/api/cameras/${encodeURIComponent(cam.id)}/live.mp4?${authQuery({
              quality,
              t: String(snapNonce),
            })}`;
            const mediaSrc = isLive
              ? `/api/cameras/${encodeURIComponent(cam.id)}/stream?${authQuery({ quality })}`
              : `/api/cameras/${encodeURIComponent(cam.id)}/snapshot?${authQuery({
                  quality,
                  t: String(snapNonce),
                })}`;
            const accessBadge =
              cam.accessMode === 'admin_only'
                ? lang === 'de'
                  ? 'Nur Admin'
                  : 'Admin only'
                : cam.accessMode === 'selected_profiles'
                  ? lang === 'de'
                    ? `${cam.allowedProfileIds.length} Profil(e)`
                    : `${cam.allowedProfileIds.length} profile(s)`
                  : lang === 'de'
                    ? 'Alle / Familie'
                    : 'All / Family';

            return (
              <div key={cam.id} className={`np-card overflow-hidden ${radius.card} border border-slate-800`}>
                {/* Camera Card Header */}
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 px-4 py-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="truncate text-sm font-bold text-white">{cam.name}</h3>
                      {cam.room && (
                        <span className="rounded-md bg-slate-900 px-2 py-0.5 text-[10px] text-slate-400">
                          {cam.room}
                        </span>
                      )}
                      {item.recording && (
                        <span className={`inline-flex items-center gap-1 ${radius.pill} bg-rose-500/20 px-2 py-0.5 text-[10px] font-bold text-rose-300`}>
                          <Circle className="h-2 w-2 animate-pulse fill-rose-400 text-rose-400" />
                          REC
                        </span>
                      )}
                      {item.motionActive && (
                        <span
                          className={`inline-flex items-center gap-1 ${radius.pill} border border-emerald-500/40 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-200`}
                          title={
                            item.lastMotionAt
                              ? `${lang === 'de' ? 'Letzte Bewegung' : 'Last motion'}: ${new Date(item.lastMotionAt).toLocaleString(locale)}`
                              : lang === 'de'
                                ? 'Bewegungserkennung überwacht Stream'
                                : 'Motion detection monitoring stream'
                          }
                        >
                          <Activity className="h-2.5 w-2.5 animate-pulse" />
                          <span>{lang === 'de' ? 'Motion aktiv' : 'Motion on'}</span>
                        </span>
                      )}
                      {item.sharedStreamActive && !streamErrors[cam.id] && (
                        <span
                          className={`inline-flex items-center gap-1 ${radius.pill} border border-cyan-500/35 bg-cyan-500/10 px-2 py-0.5 text-[10px] font-semibold text-cyan-200`}
                          title={
                            lang === 'de'
                              ? 'Nur 1 geteilte RTSP-Verbindung zur Kamera aktiv (schont die Kamera)'
                              : 'Single shared RTSP connection to camera active'
                          }
                        >
                          {lang === 'de'
                            ? `1 geteilter Stream${item.activeViewers ? ` · ${item.activeViewers} aktiv` : ''}`
                            : `1 shared stream${item.activeViewers ? ` · ${item.activeViewers} active` : ''}`}
                        </span>
                      )}
                      {item.sharedStreamActive && item.streamFormat === 'fmp4' && !streamErrors[cam.id] && (
                        <span
                          className={`inline-flex items-center gap-1 ${radius.pill} px-2 py-0.5 text-[10px] font-semibold ${
                            item.hasAudio
                              ? 'border border-emerald-500/35 bg-emerald-500/15 text-emerald-200'
                              : 'border border-slate-700 bg-slate-900 text-slate-400'
                          }`}
                        >
                          {item.hasAudio ? (
                            <>
                              <Volume2 className="h-2.5 w-2.5" />
                              <span>{lang === 'de' ? 'Audio aktiv' : 'Audio on'}</span>
                            </>
                          ) : (
                            <>
                              <VolumeX className="h-2.5 w-2.5" />
                              <span>{lang === 'de' ? 'Kein RTSP-Audio' : 'No RTSP audio'}</span>
                            </>
                          )}
                        </span>
                      )}
                    </div>
                    {isAdmin && (
                      <div className="mt-0.5 inline-flex items-center gap-1 text-[10px] text-amber-300/90">
                        <Shield className="h-3 w-3" />
                        <span>
                          {lang === 'de' ? 'Zugriff:' : 'Access:'} {accessBadge}
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Quality & Mode Controls */}
                  <div className="flex flex-wrap items-center gap-1.5">
                    {hasSub && (
                      <div className={`flex ${radius.control} border border-slate-800 bg-slate-950 p-0.5 text-[10px] font-bold`}>
                        <button
                          type="button"
                          onClick={() => {
                            setStreamErrors((p) => ({ ...p, [cam.id]: false }));
                            setQualities((p) => ({ ...p, [cam.id]: 'sub' }));
                          }}
                          className={`${radius.inner} px-2 py-1 transition ${
                            quality === 'sub' ? 'bg-cyan-500 text-slate-950' : 'text-slate-400 hover:text-white'
                          }`}
                        >
                          SD (Sub)
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setStreamErrors((p) => ({ ...p, [cam.id]: false }));
                            setQualities((p) => ({ ...p, [cam.id]: 'main' }));
                          }}
                          className={`${radius.inner} px-2 py-1 transition ${
                            quality === 'main' ? 'bg-cyan-500 text-slate-950' : 'text-slate-400 hover:text-white'
                          }`}
                        >
                          HD (1080p)
                        </button>
                      </div>
                    )}

                    <button
                      type="button"
                      onClick={() => {
                        setStreamErrors((p) => ({ ...p, [cam.id]: false }));
                        setLiveActive((p) => ({ ...p, [cam.id]: !isLive }));
                      }}
                      className={`inline-flex items-center gap-1 ${radius.control} border px-2.5 py-1 text-[11px] font-semibold transition ${
                        isLive
                          ? 'border-emerald-500/45 bg-emerald-500/15 text-emerald-200'
                          : 'border-slate-700 bg-slate-900 text-slate-300 hover:text-white'
                      }`}
                    >
                      {isLive ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
                      <span>{isLive ? 'Live' : lang === 'de' ? 'Standbild' : 'Snapshot'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setFullscreenCamId(cam.id)}
                      title={lang === 'de' ? 'Vollbild' : 'Fullscreen'}
                      className={`${radius.control} border border-slate-800 bg-slate-950 p-1.5 text-slate-300 hover:text-white`}
                    >
                      <Maximize2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                {/* Video / Snapshot Viewport */}
                <div className="relative aspect-video w-full bg-slate-950">
                  {fullscreenCamId === cam.id ? (
                    <div className="flex h-full items-center justify-center text-xs text-slate-400">
                      <span>{lang === 'de' ? 'Im Vollbild geöffnet…' : 'Open in fullscreen…'}</span>
                    </div>
                  ) : ffmpegAvailable && !streamErrors[cam.id] ? (
                    <>
                      {!streamLoaded[cam.id] && (
                        <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-xs text-slate-400">
                          <RefreshCw className="mr-2 h-4 w-4 animate-spin text-cyan-400" />
                          <span>{lang === 'de' ? 'Verbinde mit Kamera…' : 'Connecting to camera…'}</span>
                        </div>
                      )}
                      {isLive && !useMjpeg ? (
                        <video
                          ref={(el) => {
                            videoRefs.current[cam.id] = el;
                            if (el) {
                              el.muted = isMuted;
                              el.volume = volume;
                            }
                          }}
                          key={`${cam.id}-fmp4-${quality}-${snapNonce}`}
                          src={liveFmp4Src}
                          autoPlay
                          muted={isMuted}
                          playsInline
                          onLoadedData={() => setStreamLoaded((p) => ({ ...p, [cam.id]: true }))}
                          onPlaying={() => setStreamLoaded((p) => ({ ...p, [cam.id]: true }))}
                          onError={(e) => {
                            const code = e.currentTarget.error?.code;
                            // Fall back to MJPEG only if the browser cannot decode the video codec (e.g. H.265)
                            if (code === MediaError.MEDIA_ERR_DECODE && !fallbackMjpeg[cam.id]) {
                              setFallbackMjpeg((p) => ({ ...p, [cam.id]: true }));
                              return;
                            }
                            setStreamLoaded((p) => ({ ...p, [cam.id]: false }));
                            setStreamErrors((p) => ({ ...p, [cam.id]: true }));
                          }}
                          className="h-full w-full object-contain"
                        />
                      ) : (
                        <img
                          key={`${cam.id}-${isLive ? 'mjpeg' : 'snap'}-${quality}-${snapNonce}`}
                          src={mediaSrc}
                          alt={cam.name}
                          onLoad={() => setStreamLoaded((p) => ({ ...p, [cam.id]: true }))}
                          onError={() => {
                            setStreamLoaded((p) => ({ ...p, [cam.id]: false }));
                            setStreamErrors((p) => ({ ...p, [cam.id]: true }));
                          }}
                          className="h-full w-full object-contain"
                        />
                      )}
                    </>
                  ) : (
                    <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center">
                      <Video className="h-8 w-8 text-slate-600" />
                      <div className="text-xs font-semibold text-slate-300">
                        {!ffmpegAvailable
                          ? lang === 'de'
                            ? 'ffmpeg wird für die Browser-Vorschau benötigt'
                            : 'ffmpeg required for browser preview'
                          : lang === 'de'
                            ? 'Stream aktuell nicht erreichbar'
                            : 'Stream currently unreachable'}
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setStreamErrors((p) => ({ ...p, [cam.id]: false }));
                          setStreamLoaded((p) => ({ ...p, [cam.id]: false }));
                          setSnapNonces((p) => ({ ...p, [cam.id]: Date.now() }));
                        }}
                        className={`${radius.control} border border-slate-700 bg-slate-900 px-3 py-1.5 text-[11px] font-medium text-slate-200 hover:bg-slate-800`}
                      >
                        {lang === 'de' ? 'Erneut verbinden' : 'Reconnect'}
                      </button>
                    </div>
                  )}

                  <div className="pointer-events-none absolute top-2.5 left-2.5 flex items-center gap-1.5">
                    {streamErrors[cam.id] ? (
                      <span className={`${radius.inner} bg-rose-500/20 px-2 py-0.5 font-mono text-[10px] font-semibold text-rose-300 backdrop-blur-sm`}>
                        ● OFFLINE · {quality === 'main' ? '1080p' : '640×360'}
                      </span>
                    ) : (
                      <span className={`${radius.inner} bg-black/70 px-2 py-0.5 font-mono text-[10px] font-semibold text-white backdrop-blur-sm`}>
                        {isLive
                          ? streamLoaded[cam.id]
                            ? '● LIVE'
                            : lang === 'de'
                              ? '○ VERBINDE'
                              : '○ CONNECTING'
                          : 'SNAP'}{' '}
                        · {quality === 'main' ? '1080p' : '640×360'}
                      </span>
                    )}
                  </div>
                </div>

                {/* Action Footer */}
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800/80 px-4 py-3 text-xs">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {isLive && !useMjpeg && (
                      <div className={`inline-flex items-center gap-1.5 ${radius.control} border border-slate-700 bg-slate-900 px-2 py-1`}>
                        <button
                          type="button"
                          onClick={() => {
                            const nextMuted = !isMuted;
                            setMutedByCam((p) => ({ ...p, [cam.id]: nextMuted }));
                            const el = videoRefs.current[cam.id];
                            if (el) {
                              el.muted = nextMuted;
                              if (!nextMuted && el.volume === 0) {
                                el.volume = 0.8;
                                setVolumeByCam((p) => ({ ...p, [cam.id]: 0.8 }));
                              }
                            }
                          }}
                          title={
                            isMuted
                              ? lang === 'de'
                                ? 'Ton einschalten'
                                : 'Unmute audio'
                              : lang === 'de'
                                ? 'Stummschalten'
                                : 'Mute audio'
                          }
                          className="text-slate-300 hover:text-cyan-300"
                        >
                          {isMuted || volume === 0 ? (
                            <VolumeX className="h-3.5 w-3.5 text-slate-400" />
                          ) : (
                            <Volume2 className="h-3.5 w-3.5 text-emerald-400" />
                          )}
                        </button>
                        <input
                          type="range"
                          aria-label={lang === 'de' ? 'Kamera-Lautstärke' : 'Camera Volume'}
                          min={0}
                          max={1}
                          step={0.05}
                          value={isMuted ? 0 : volume}
                          onChange={(e) => {
                            const v = Number(e.target.value);
                            setVolumeByCam((p) => ({ ...p, [cam.id]: v }));
                            setMutedByCam((p) => ({ ...p, [cam.id]: v === 0 }));
                            const el = videoRefs.current[cam.id];
                            if (el) {
                              el.volume = v;
                              el.muted = v === 0;
                            }
                          }}
                          className="w-16 cursor-pointer accent-cyan-400"
                        />
                      </div>
                    )}

                    {!isLive && (
                      <button
                        type="button"
                        onClick={() => {
                          setStreamErrors((p) => ({ ...p, [cam.id]: false }));
                          setSnapNonces((p) => ({ ...p, [cam.id]: Date.now() }));
                        }}
                        className={`inline-flex items-center gap-1 ${radius.control} border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-[11px] text-slate-200 hover:bg-slate-800`}
                      >
                        <RefreshCw className="h-3 w-3" />
                        <span>{lang === 'de' ? 'Neues Bild' : 'Refresh'}</span>
                      </button>
                    )}

                    <a
                      href={`/api/cameras/${encodeURIComponent(cam.id)}/snapshot?${authQuery({
                        quality,
                        download: '1',
                      })}`}
                      download
                      className={`inline-flex items-center gap-1 ${radius.control} border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-[11px] text-slate-200 hover:border-cyan-500/40 hover:text-cyan-200`}
                    >
                      <Camera className="h-3 w-3" />
                      <span>{lang === 'de' ? 'Schnappschuss' : 'Snapshot'}</span>
                    </a>

                    {isAdmin && cam.allowRecording && (
                      <button
                        type="button"
                        disabled={busyRecCam === cam.id}
                        onClick={() => void handleToggleRecording(item)}
                        className={`inline-flex items-center gap-1 ${radius.control} border px-2.5 py-1.5 text-[11px] font-semibold transition ${
                          item.recording
                            ? 'border-rose-500/50 bg-rose-500/20 text-rose-200 hover:bg-rose-500/30'
                            : 'border-slate-700 bg-slate-900 text-slate-200 hover:border-rose-500/40 hover:text-rose-200'
                        }`}
                      >
                        {item.recording ? <Square className="h-3 w-3" /> : <Circle className="h-3 w-3 fill-rose-400 text-rose-400" />}
                        <span>
                          {item.recording
                            ? lang === 'de'
                              ? 'Aufnahme stoppen'
                              : 'Stop Rec'
                            : lang === 'de'
                              ? 'Aufzeichnen'
                              : 'Record'}
                        </span>
                      </button>
                    )}

                    {isAdmin && (
                      <button
                        type="button"
                        disabled={busyMotionCam === cam.id}
                        onClick={() => void handleToggleMotion(item)}
                        className={`inline-flex items-center gap-1 ${radius.control} border px-2.5 py-1.5 text-[11px] font-semibold transition ${
                          item.motionActive || cam.motionDetection?.enabled
                            ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25'
                            : 'border-slate-700 bg-slate-900 text-slate-200 hover:border-emerald-500/40 hover:text-emerald-200'
                        }`}
                      >
                        <Activity className="h-3 w-3" />
                        <span>
                          {item.motionActive || cam.motionDetection?.enabled
                            ? lang === 'de'
                              ? 'Motion aktiv'
                              : 'Motion On'
                            : lang === 'de'
                              ? 'Bewegungserkennung'
                              : 'Motion Detect'}
                        </span>
                      </button>
                    )}

                    {(item.motionActive || (item.motionCount ?? 0) > 0) && (
                      <button
                        type="button"
                        onClick={() => void toggleMotionGallery(cam.id)}
                        className={`inline-flex items-center gap-1 ${radius.control} border px-2.5 py-1.5 text-[11px] font-medium transition ${
                          expandedMotionCam === cam.id
                            ? 'border-cyan-500/50 bg-cyan-500/15 text-cyan-200'
                            : 'border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800'
                        }`}
                      >
                        <ImageIcon className="h-3 w-3 text-emerald-400" />
                        <span>
                          {lang === 'de' ? 'Bewegungs-Bilder' : 'Motion Snaps'} ({item.motionCount ?? 0})
                        </span>
                      </button>
                    )}

                    {item.recordingsCount > 0 && (
                      <button
                        type="button"
                        onClick={() => void toggleRecordingsList(cam.id)}
                        className={`inline-flex items-center gap-1 ${radius.control} border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-[11px] text-slate-200 hover:bg-slate-800`}
                      >
                        <Film className="h-3 w-3 text-cyan-400" />
                        <span>
                          {lang === 'de' ? 'Aufnahmen' : 'Recordings'} ({item.recordingsCount})
                        </span>
                      </button>
                    )}
                  </div>

                  {/* Admin-only quick copy for VLC / ffplay */}
                  {isAdmin && cam.mainStreamUrl && (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => handleCopy(`rtsp-${cam.id}`, cam.mainStreamUrl)}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-950 px-2 py-1 font-mono text-[10px] text-slate-400 hover:text-cyan-300"
                        title="RTSP URL für VLC / Frigate / Home Assistant kopieren"
                      >
                        {copiedKey === `rtsp-${cam.id}` ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
                        <span>RTSP</span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          handleCopy(`ffplay-${cam.id}`, `ffplay -rtsp_transport tcp ${cam.mainStreamUrl}`)
                        }
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-950 px-2 py-1 font-mono text-[10px] text-slate-400 hover:text-cyan-300"
                        title="ffplay-Kommando kopieren"
                      >
                        {copiedKey === `ffplay-${cam.id}` ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
                        <span>ffplay</span>
                      </button>
                    </div>
                  )}
                </div>

                {/* Expandable Motion Screenshots Gallery */}
                {expandedMotionCam === cam.id && (
                  <div className="space-y-2.5 border-t border-slate-800/80 bg-slate-950/60 p-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-[11px] font-semibold text-slate-200">
                        <Activity className="h-3.5 w-3.5 text-emerald-400" />
                        <span>
                          {lang === 'de'
                            ? `Gespeicherte Bewegungs-Screenshots (${(motionSnapsByCam[cam.id] ?? []).length})`
                            : `Saved Motion Screenshots (${(motionSnapsByCam[cam.id] ?? []).length})`}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void refreshMotionSnapshots(cam.id)}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-[10px] text-slate-300 hover:text-white"
                        >
                          <RefreshCw className="h-3 w-3" />
                          <span>{lang === 'de' ? 'Neu laden' : 'Refresh'}</span>
                        </button>
                        {isAdmin && (motionSnapsByCam[cam.id] ?? []).length > 0 && (
                          <button
                            type="button"
                            onClick={() => void handleClearMotionSnaps(cam.id)}
                            className="inline-flex items-center gap-1 rounded-lg border border-rose-500/35 bg-rose-500/10 px-2 py-1 text-[10px] font-semibold text-rose-300 hover:bg-rose-500/20"
                          >
                            <Trash2 className="h-3 w-3" />
                            <span>{lang === 'de' ? 'Alle löschen' : 'Clear all'}</span>
                          </button>
                        )}
                      </div>
                    </div>

                    {(motionSnapsByCam[cam.id] ?? []).length === 0 ? (
                      <p className="text-[11px] text-slate-500">
                        {lang === 'de'
                          ? 'Noch keine Bewegungs-Screenshots gespeichert. Sobald Bewegung erkannt wird, erscheinen sie hier automatisch.'
                          : 'No motion screenshots saved yet. Detected motion will appear here automatically.'}
                      </p>
                    ) : (
                      <div className="grid max-h-72 grid-cols-2 gap-2 overflow-y-auto pr-1 sm:grid-cols-3 md:grid-cols-4">
                        {(motionSnapsByCam[cam.id] ?? []).map((snap) => {
                          const snapUrl = `${snap.url}?${authQuery()}`;
                          return (
                            <div
                              key={snap.fileName}
                              className={`group overflow-hidden ${radius.box} border border-slate-800 bg-slate-900/80 transition hover:border-cyan-500/45`}
                            >
                              <button
                                type="button"
                                onClick={() => setLightboxSnap({ camId: cam.id, camName: cam.name, snap })}
                                className="relative block aspect-video w-full overflow-hidden bg-slate-950"
                              >
                                <img
                                  src={snapUrl}
                                  alt={snap.fileName}
                                  loading="lazy"
                                  className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
                                />
                                {snap.scorePct !== undefined && (
                                  <span className={`absolute top-1 right-1 ${radius.chip} bg-emerald-500/90 px-1.5 py-0.5 font-mono text-[9px] font-bold text-slate-950`}>
                                    {snap.scorePct}%
                                  </span>
                                )}
                              </button>
                              <div className="flex items-center justify-between gap-1 px-2 py-1.5">
                                <div className="min-w-0">
                                  <div className="truncate text-[10px] font-medium text-slate-200">
                                    {new Date(snap.createdAt).toLocaleString(locale, {
                                      day: '2-digit',
                                      month: '2-digit',
                                      hour: '2-digit',
                                      minute: '2-digit',
                                      second: '2-digit',
                                    })}
                                  </div>
                                  <div className="text-[9px] text-slate-500">{formatBytes(snap.sizeBytes)}</div>
                                </div>
                                <div className="flex shrink-0 items-center gap-0.5">
                                  <a
                                    href={`${snap.url}?${authQuery({ download: '1' })}`}
                                    download={snap.fileName}
                                    className={`${radius.chip} p-1 text-slate-400 hover:text-cyan-300`}
                                    title="Download"
                                  >
                                    <Download className="h-3 w-3" />
                                  </a>
                                  {isAdmin && (
                                    <button
                                      type="button"
                                      onClick={() => void handleDeleteMotionSnap(cam.id, snap.fileName)}
                                      className={`${radius.chip} p-1 text-slate-400 hover:text-rose-400`}
                                      title={lang === 'de' ? 'Löschen' : 'Delete'}
                                    >
                                      <Trash2 className="h-3 w-3" />
                                    </button>
                                  )}
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}

                {/* Expandable Recordings List */}
                {expandedRecCam === cam.id && (
                  <div className="space-y-1.5 border-t border-slate-800/80 bg-slate-950/60 p-3.5">
                    <div className="text-[11px] font-semibold text-slate-300">
                      {lang === 'de' ? 'Gespeicherte Aufnahmen (MP4, ohne Neukodierung)' : 'Saved Recordings (MP4, lossless)'}
                    </div>
                    {(recordingsByCam[cam.id] ?? []).length === 0 ? (
                      <p className="text-[11px] text-slate-500">
                        {lang === 'de' ? 'Noch keine abgeschlossenen Aufnahmen.' : 'No recordings saved yet.'}
                      </p>
                    ) : (
                      <div className="max-h-48 space-y-1 overflow-y-auto">
                        {(recordingsByCam[cam.id] ?? []).map((rec) => (
                          <div
                            key={rec.fileName}
                            className={`flex items-center justify-between gap-2 ${radius.box} border border-slate-800 bg-slate-900/70 px-3 py-1.5 text-[11px]`}
                          >
                            <div className="min-w-0">
                              <div className="truncate font-mono text-slate-200">{rec.fileName}</div>
                              <div className="text-[10px] text-slate-500">
                                {new Date(rec.createdAt).toLocaleString(locale)} · {formatBytes(rec.sizeBytes)}
                              </div>
                            </div>
                            <div className="flex shrink-0 items-center gap-1">
                              <a
                                href={`${rec.url}?${authQuery()}`}
                                download={rec.fileName}
                                className="rounded-lg border border-slate-700 bg-slate-950 p-1.5 text-cyan-300 hover:bg-slate-800"
                                title="Download MP4"
                              >
                                <Download className="h-3.5 w-3.5" />
                              </a>
                              {isAdmin && (
                                <button
                                  type="button"
                                  onClick={() => void handleDeleteRecording(cam.id, rec.fileName)}
                                  className="rounded-lg border border-slate-800 bg-slate-950 p-1.5 text-slate-400 hover:text-rose-400"
                                  title={lang === 'de' ? 'Löschen' : 'Delete'}
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Motion Screenshot Lightbox Modal */}
      {lightboxSnap && (
        <Dialog
          open={true}
          onClose={() => setLightboxSnap(null)}
          ariaLabel={lightboxSnap.camName}
          backdropClassName="fixed inset-0 z-[60] flex items-center justify-center bg-black/90 p-4 backdrop-blur-sm"
          panelClassName={`flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden ${radius.dialog} border border-slate-700 bg-slate-950`}
        >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 px-4 py-3">
              <div className="flex flex-wrap items-center gap-2 text-sm font-bold text-white">
                <Activity className="h-4 w-4 text-emerald-400" />
                <span>{lightboxSnap.camName}</span>
                <span className={`${radius.chip} bg-slate-800 px-2 py-0.5 text-[11px] font-normal text-slate-300`}>
                  {new Date(lightboxSnap.snap.createdAt).toLocaleString(locale)}
                </span>
                {lightboxSnap.snap.scorePct !== undefined && (
                  <span className={`${radius.chip} bg-emerald-500/20 px-2 py-0.5 font-mono text-[11px] text-emerald-300`}>
                    {lightboxSnap.snap.scorePct}% {lang === 'de' ? 'Bewegung' : 'Motion'}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1.5">
                <a
                  href={`${lightboxSnap.snap.url}?${authQuery({ download: '1' })}`}
                  download={lightboxSnap.snap.fileName}
                  className={`inline-flex items-center gap-1 ${radius.control} border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-cyan-300 hover:bg-slate-800`}
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>Download</span>
                </a>
                {isAdmin && (
                  <button
                    type="button"
                    onClick={() => void handleDeleteMotionSnap(lightboxSnap.camId, lightboxSnap.snap.fileName)}
                    className={`inline-flex items-center gap-1 ${radius.control} border border-rose-500/35 bg-rose-500/10 px-2.5 py-1.5 text-xs text-rose-300 hover:bg-rose-500/20`}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>{lang === 'de' ? 'Löschen' : 'Delete'}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setLightboxSnap(null)}
                  className={`${radius.control} border border-slate-700 bg-slate-900 p-1.5 text-slate-300 hover:text-white`}
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
            <div className="flex flex-1 items-center justify-center bg-black p-2">
              <img
                src={`${lightboxSnap.snap.url}?${authQuery()}`}
                alt={lightboxSnap.snap.fileName}
                className="max-h-[80vh] w-full object-contain"
              />
            </div>
        </Dialog>
      )}

      {/* Fullscreen Modal */}
      {fullscreenItem && (
        <Dialog
          open={true}
          onClose={() => setFullscreenCamId(null)}
          ariaLabel={fullscreenItem.config.name}
          backdropClassName="fixed inset-0 z-[60] flex items-center justify-center bg-black/90 p-4 backdrop-blur-sm"
          panelClassName={`flex max-h-[92vh] w-full max-w-6xl flex-col overflow-hidden ${radius.dialog} border border-slate-700 bg-slate-950`}
        >
            <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
              <div className="flex items-center gap-2 text-sm font-bold text-white">
                <Video className="h-4 w-4 text-cyan-400" />
                <span>{fullscreenItem.config.name}</span>
                <span className={`${radius.chip} bg-slate-800 px-2 py-0.5 font-mono text-[10px] text-cyan-300`}>
                  HD 1080p
                </span>
              </div>
              <button
                type="button"
                onClick={() => setFullscreenCamId(null)}
                className={`${radius.control} border border-slate-700 bg-slate-900 p-1.5 text-slate-300 hover:text-white`}
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex flex-1 items-center justify-center bg-black">
              {fallbackMjpeg[fullscreenItem.config.id] ? (
                <img
                  src={`/api/cameras/${encodeURIComponent(fullscreenItem.config.id)}/stream?${authQuery({
                    quality: 'main',
                  })}`}
                  alt={fullscreenItem.config.name}
                  className="max-h-[82vh] w-full object-contain"
                />
              ) : (
                <video
                  src={`/api/cameras/${encodeURIComponent(fullscreenItem.config.id)}/live.mp4?${authQuery({
                    quality: 'main',
                  })}`}
                  autoPlay
                  muted={mutedByCam[fullscreenItem.config.id] ?? true}
                  controls
                  playsInline
                  className="max-h-[82vh] w-full object-contain"
                />
              )}
            </div>
        </Dialog>
      )}
    </div>
  );
}
