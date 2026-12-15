import { rebaseLayoutSegmentsForSpeed, type CameraLayoutSegment } from "@/lib/cameraLayouts";
import type { CameraStyle } from "@/lib/cameraStyle";
import React, { useState, useRef } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Download01Icon, Cancel01Icon, Film01Icon, CheckmarkCircle02Icon, Loading01Icon, CursorPointer01Icon, ZoomInAreaIcon, AlertCircleIcon, ComputerIcon, ZapIcon, Camera01Icon, VolumeHighIcon, VolumeMute01Icon, HardDriveIcon, Copy01Icon, SquareArrowDiagonal01Icon, CheckmarkCircle01Icon } from "hugeicons-react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import type { CursorDataset } from "@/lib/nativeBridge";
import { generateZoomKeyframes, type ZoomKeyframe } from "@/lib/zoomKeyframes";
import { loadZoomSettings, toGeneratorOptions } from "@/lib/zoomSettings";
import type { EditorSceneConfig } from "@/lib/editorScene";
import type { ExportProgress } from "@/lib/videoExportCompositor";
import type { CursorSettings } from "@/lib/cursorSettings";
import type { CursorSourceMode } from "@/lib/cursorPack";
import {
  exportWithFFmpeg,
  exportWithCaptureStream,
  preloadFFmpeg,
  clampDimensions,
  STREAM_EXPORT_WIDTH,
  STREAM_EXPORT_HEIGHT,
  type FFmpegQualityPreset,
} from "@/lib/ffmpegExport";
import { isElectron } from "@/lib/nativeBridge";
import type { CameraKeyframe } from "@/lib/cameraKeyframes";
import type { CardPanZoom } from "@/lib/cardPanZoom";
import { normalizeCues, type CaptionCue, type CaptionRenderOptions, type CaptionStyle } from "@/lib/captions";
import {
  generateCameraMotionKeyframes,
  DEFAULT_CAMERA_MOTION_CONFIG,
  type CameraMotionKeyframe,
} from "@/features/editor/camera/cameraMotionTypes";
import {
  CAMERA_CLIP_ID,
  SCREEN_CLIP_ID,
  getClipById,
  timelineKeyframesToCameraKeyframes,
  timelineKeyframesToZoomKeyframes,
  type TimelineState,
} from "@/lib/timelineState";
import { useGoogleDrive } from "@/hooks/useGoogleDrive";
import { EXPORT_QUALITY_CRF } from "@/lib/exportQuality";
import {
  setExportRunning,
  startExportActivity,
  waitForBackgroundActivitiesIdle,
} from "@/lib/exportActivity";
import { CloudProviderCard } from "@/components/export/CloudProviderCard";
import { UploadProgressModal } from "@/components/export/UploadProgressModal";
import { isExportQueueBusy, useExportQueueStore } from "@/state/exportQueueStore";
import "./export-modal.css";

type SavedOutputMeta = {
  durationMs: number | null;
  width: number | null;
  height: number | null;
  codec: string | null;
  elapsedMs: number | null;
};

/** Where one export run reports to: this dialog, or a row in the export queue. */
type ExportRunUi = {
  status: (text: string) => void;
  progress: (next: ExportProgress) => void;
  speed: (percent: number | null) => void;
  output: (meta: SavedOutputMeta) => void;
  elapsedMs: () => number | null;
};

type SavedExportResult = { filePath: string | null; fileName: string; sizeBytes: number };

function toSavedResult(savedFilePath: string, fallbackName: string, sizeBytes: number): SavedExportResult {
  const isPath = /[\\/]/.test(savedFilePath);
  return {
    filePath: isPath ? savedFilePath : null,
    fileName: savedFilePath.split(/[\\/]/).pop() || fallbackName,
    sizeBytes,
  };
}

interface ExportModalProps {
  open: boolean;
  onClose: () => void;
  onExportingChange?: (exporting: boolean) => void;
  recordingName?: string;
  demoMode?: boolean;
  recordedBlob: Blob | null;
  recordedVideoUrl: string | null;
  duration?: string;
  /** Preprocessed cursor dataset — enables cursor overlay in export */
  cursorDataset?: CursorDataset | null;
  /** Auto-generated zoom keyframes — enables zoom in export */
  zoomKeyframes?: ZoomKeyframe[];
  /** Separate recorded camera track URL (camera.webm). */
  cameraVideoUrl?: string | null;
  /** Separate recorded camera track blob (optional fallback to URL). */
  cameraBlob?: Blob | null;
  /**
   * Camera keyframes — timeline positioning data for the camera layer.
   * If provided along with cameraVideoElement, the camera is composited
   * into the export output at the correct position for each frame.
   */
  cameraKeyframes?: CameraKeyframe[];
  /** Whether the camera was enabled during recording */
  hasCamera?: boolean;
  /** Centralized editor timeline state used by preview and export */
  timelineState?: TimelineState | null;
  /** Scene styling captured from the editor preview card. */
  scene?: EditorSceneConfig | null;
  /** Camera overlay shape resolved by the editor. */
  cameraShape?: "circle" | "rounded";
  /**
   * Free float toggle from the editor. When true the compositor lets the camera
   * bubble leave the card, matching what the preview allowed — otherwise export
   * would clamp positions the user could see on screen.
   */
  cameraFreeFloat?: boolean;
  /** Camera layout lane from the editor (source-video seconds). */
  cameraLayouts?: CameraLayoutSegment[];
  /** Camera Roundness, Mirror and Camera during zoom from the editor. */
  cameraStyle?: Partial<CameraStyle>;
  /**
   * Card pan & zoom from the editor's "Free Pan & Zoom" mode. Forwarded to both
   * the native-ffmpeg and capture-stream paths so the export matches the
   * framing the user sees — the export never reads the preview DOM, so this
   * descriptor is the only channel it has.
   */
  cardPanZoom?: CardPanZoom | null;
  /**
   * Smart camera track built by the editor from the zoom lane and the cursor
   * path (see src/lib/smartCamera.ts). When present it replaces the zoom
   * keyframes for rendering, so the export moves exactly like the preview.
   */
  smartCameraTrack?: ZoomKeyframe[] | null;
  /** Blur the picture while the smart camera moves fast. */
  zoomMotionBlur?: boolean;
  /** Caption cues from the editor (source-video seconds). */
  captions?: CaptionCue[];
  /** Caption style; captions are burned in only when `burnIn` is on. */
  captionStyle?: CaptionStyle | null;
  /** Cursor magnification settings from the editor cursor panel. */
  cursorSettings?: CursorSettings;
  /** Cursor source mode — system or theme */
  cursorSourceMode?: CursorSourceMode;
  /** Selected cursor pack ID (when using theme mode) */
  cursorPackId?: string | null;
  /** Camera motion keyframes for auto-focus cursor tracking during export */
  cameraMotionKeyframes?: CameraMotionKeyframe[];
}

type Format = "mp4" | "mov" | "webm";
type ResolutionPreset = "720p" | "1080p" | "4K" | "original";
type SpeedPreset = "0.5x" | "0.75x" | "1x" | "1.5x" | "2x";
type QualityPreset = FFmpegQualityPreset;

const FORMAT_INFO: Record<Format, { label: string; ext: string; desc: string }> = {
  mp4: {
    label: "MP4",
    ext: "mp4",
    desc: "Best compatibility · H.264 · Universal playback",
  },
  mov: {
    label: "MOV",
    ext: "mov",
    desc: "Apple QuickTime · ProRes ready · macOS / iOS",
  },
  webm: {
    label: "WebM",
    ext: "webm",
    desc: "Web optimized · VP9 · Smaller file size",
  },
};

const RESOLUTION_PRESETS: Record<ResolutionPreset, { width: number; height: number; label: string; badge: string }> = {
  "720p":     { width: 1280,  height: 720,  label: "720p",     badge: "HD" },
  "1080p":    { width: 1920,  height: 1080, label: "1080p",    badge: "FHD" },
  "4K":       { width: 3840,  height: 2160, label: "4K",       badge: "UHD" },
  "original": { width: 0,     height: 0,    label: "Original", badge: "SRC" },
};

const SPEED_PRESETS: Record<SpeedPreset, { label: string; multiplier: number; desc: string }> = {
  "0.5x":  { label: "0.5×",  multiplier: 0.5,  desc: "Slow motion" },
  "0.75x": { label: "0.75×", multiplier: 0.75, desc: "Slightly slow" },
  "1x":    { label: "1×",    multiplier: 1,    desc: "Normal speed" },
  "1.5x":  { label: "1.5×",  multiplier: 1.5,  desc: "Slightly fast" },
  "2x":    { label: "2×",    multiplier: 2,    desc: "Fast forward" },
};

const QUALITY_PRESETS: Record<QualityPreset, { label: string; crf: string; desc: string; color: string }> = {
  high:   { label: "High",   crf: `CRF ${EXPORT_QUALITY_CRF.high}`, desc: "Excellent quality", color: "text-ok-text" },
  medium: { label: "Medium", crf: `CRF ${EXPORT_QUALITY_CRF.medium}`, desc: "Balanced", color: "text-text-2" },
  low:    { label: "Fast",   crf: `CRF ${EXPORT_QUALITY_CRF.low}`, desc: "Smaller file", color: "text-accent-text" },
};

function getFinitePositiveNumber(value: number | null | undefined): number | null {
  const safeValue = Number(value);
  return Number.isFinite(safeValue) && safeValue > 0 ? safeValue : null;
}

function getMaxFiniteNumber(
  ...values: Array<number | null | undefined>
): number | null {
  let maxValue: number | null = null;

  for (const value of values) {
    const safeValue = getFinitePositiveNumber(value);
    if (safeValue === null) continue;
    maxValue = maxValue === null ? safeValue : Math.max(maxValue, safeValue);
  }

  return maxValue;
}

function getCursorDatasetDuration(dataset: CursorDataset | null | undefined): number | null {
  if (!dataset) return null;

  const lastSample = dataset.samples[dataset.samples.length - 1];
  const lastClick = dataset.clicks[dataset.clicks.length - 1];
  const lastScroll = dataset.scrolls[dataset.scrolls.length - 1];

  return getMaxFiniteNumber(
    dataset.duration,
    lastSample?.t,
    lastClick?.t,
    lastScroll?.t,
  );
}

function getZoomKeyframeEndTime(keyframes: ZoomKeyframe[]): number | null {
  return getMaxFiniteNumber(
    ...keyframes.map((keyframe) => {
      const time = getFinitePositiveNumber(keyframe.time) ?? 0;
      const duration = getFinitePositiveNumber(keyframe.duration) ?? 0;
      return time + duration;
    }),
  );
}

function getCameraKeyframeEndTime(keyframes: CameraKeyframe[]): number | null {
  return getMaxFiniteNumber(...keyframes.map((keyframe) => keyframe.time));
}

function normalizeCursorDatasetDuration(dataset: CursorDataset): CursorDataset {
  const resolvedDuration = getCursorDatasetDuration(dataset) ?? 0;
  return resolvedDuration === dataset.duration
    ? dataset
    : {
        ...dataset,
        duration: resolvedDuration,
      };
}

const ACTIVE_ZOOM_SCALE_EPSILON = 1.001;

function getMeaningfulZoomEventCount(keyframes: ZoomKeyframe[]): number {
  return keyframes.reduce((count, keyframe) => {
    const scale = Number(keyframe.scale);
    return count + (Number.isFinite(scale) && scale > ACTIVE_ZOOM_SCALE_EPSILON ? 1 : 0);
  }, 0);
}

function getMaxZoomScale(keyframes: ZoomKeyframe[]): number {
  return keyframes.reduce((maxScale, keyframe) => {
    const scale = Number(keyframe.scale);
    return Number.isFinite(scale) ? Math.max(maxScale, scale) : maxScale;
  }, 1);
}

/**
 * Re-renders a video blob at a different playback speed using canvas + MediaRecorder.
 */
async function applySpeedToBlob(
  blob: Blob,
  speedMultiplier: number,
  onProgress?: (pct: number) => void,
  signal?: AbortSignal,
  fallbackDuration?: number
): Promise<Blob> {
  if (speedMultiplier === 1) return blob;

  const url = URL.createObjectURL(blob);
  const video = document.createElement("video");
  video.src = url;
  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";

  await new Promise<void>((res, rej) => {
    video.onloadedmetadata = () => res();
    video.onerror = () => rej(new Error("Failed to load video for speed change"));
    setTimeout(() => rej(new Error("Timeout loading video")), 15000);
  });

  const duration = getMaxFiniteNumber(video.duration, fallbackDuration) ?? 0;
  if (duration <= 0) {
    throw new Error(`[SpeedChange] Invalid video duration: ${duration}`);
  }
  const fps = Number(30) || 30;
  const safeSpeed = Number(speedMultiplier) || 1;
  const totalFrames = Math.floor(((duration || 0) / safeSpeed) * (fps || 0));
  console.log("[SpeedChange] frame calculation", {
    duration,
    fps,
    zoom: 1,
    timelineLength: totalFrames,
  });
  if (totalFrames <= 0) {
    console.warn("[SpeedChange] Invalid frames:", { duration, fps });
    return blob;
  }
  const canvas = document.createElement("canvas");
  const rawW = video.videoWidth;
  const rawH = video.videoHeight;
  const safeSpeedDims = clampDimensions(
    (rawW > 0 && isFinite(rawW)) ? rawW : 1280,
    (rawH > 0 && isFinite(rawH)) ? rawH : 720
  );
  const speedBufSize = safeSpeedDims.width * safeSpeedDims.height * 4;
  if (speedBufSize > 20_000_000) {
    throw new Error(`[SpeedChange] Frame too large: ${safeSpeedDims.width}×${safeSpeedDims.height}`);
  }
  canvas.width  = safeSpeedDims.width;
  canvas.height = safeSpeedDims.height;
  const ctx = canvas.getContext("2d")!;

  const stream = canvas.captureStream(fps);
  const mimeType = MediaRecorder.isTypeSupported("video/webm;codecs=vp9")
    ? "video/webm;codecs=vp9"
    : "video/webm";
  const mr = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 4_000_000 });
  const chunks: Blob[] = [];
  mr.ondataavailable = (e) => { if (e.data.size > 0) chunks.push(e.data); };

  await new Promise<void>((resolve, reject) => {
    if (signal?.aborted) { reject(new DOMException("Aborted", "AbortError")); return; }
    signal?.addEventListener("abort", () => { mr.stop(); reject(new DOMException("Aborted", "AbortError")); });

    mr.onstop = () => resolve();
    mr.onerror = () => reject(new Error("MediaRecorder error during speed change"));
    mr.start(100);

    let frameIndex = 0;
    const renderFrame = () => {
      if (signal?.aborted) { mr.stop(); return; }
      if (frameIndex >= totalFrames) { mr.stop(); return; }
      const targetTime = (frameIndex / fps) * safeSpeed;
      if (targetTime > duration) { mr.stop(); return; }
      video.currentTime = targetTime;
      video.onseeked = () => {
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        onProgress?.((frameIndex / totalFrames) * 100);
        frameIndex++;
        requestAnimationFrame(renderFrame);
      };
    };
    renderFrame();
  });

  URL.revokeObjectURL(url);
  return new Blob(chunks, { type: mimeType });
}

function rebaseTimeForSpeed(time: number, speedMultiplier: number): number {
  const safeSpeed = Number(speedMultiplier) || 1;
  if (safeSpeed <= 0) return time;
  return time / safeSpeed;
}

function rebaseZoomKeyframesForSpeed(
  keyframes: ZoomKeyframe[],
  speedMultiplier: number
): ZoomKeyframe[] {
  if (speedMultiplier === 1) return keyframes;
  return keyframes.map((keyframe) => ({
    ...keyframe,
    time: rebaseTimeForSpeed(keyframe.time, speedMultiplier),
  }));
}

function rebaseCameraKeyframesForSpeed(
  keyframes: CameraKeyframe[],
  speedMultiplier: number
): CameraKeyframe[] {
  if (speedMultiplier === 1) return keyframes;
  return keyframes.map((keyframe) => ({
    ...keyframe,
    time: rebaseTimeForSpeed(keyframe.time, speedMultiplier),
  }));
}

function rebaseCursorDatasetForSpeed(
  dataset: CursorDataset,
  speedMultiplier: number
): CursorDataset {
  if (speedMultiplier === 1) return dataset;

  const rebaseSamples = <T extends { t: number }>(samples: T[]): T[] =>
    samples.map((sample) => ({
      ...sample,
      t: rebaseTimeForSpeed(sample.t, speedMultiplier),
    }));

  const samples = rebaseSamples(dataset.samples);
  const clicks = rebaseSamples(dataset.clicks);
  const scrolls = rebaseSamples(dataset.scrolls);

  return {
    ...dataset,
    duration:
      getMaxFiniteNumber(
        rebaseTimeForSpeed(dataset.duration, speedMultiplier),
        samples[samples.length - 1]?.t,
        clicks[clicks.length - 1]?.t,
        scrolls[scrolls.length - 1]?.t,
      ) ?? 0,
    samples,
    clicks,
    scrolls,
  };
}

function getRebasedRange(
  start: number | undefined,
  end: number | undefined,
  sourceDuration: number,
  speedMultiplier: number
): { start: number; end: number } {
  return {
    start: rebaseTimeForSpeed(start ?? 0, speedMultiplier),
    end: rebaseTimeForSpeed(end ?? sourceDuration, speedMultiplier),
  };
}

function resolveSourceClipEnd(
  end: number | undefined,
  timelineDuration: number | null | undefined,
  sourceDuration: number
): number {
  const safeSourceDuration = getFinitePositiveNumber(sourceDuration) ?? 0;
  const safeEnd = getFinitePositiveNumber(end);

  if (safeEnd === null) {
    return safeSourceDuration;
  }

  const safeTimelineDuration = getFinitePositiveNumber(timelineDuration);
  if (
    safeTimelineDuration !== null &&
    safeEnd >= safeTimelineDuration - 0.001 &&
    safeSourceDuration > safeTimelineDuration + 0.001
  ) {
    return safeSourceDuration;
  }

  return Math.min(safeEnd, safeSourceDuration);
}

function pickPreferredZoomKeyframes(
  timelineZoomKeyframes: ZoomKeyframe[],
  payloadZoomKeyframes: ZoomKeyframe[],
  generatedZoomKeyframes: ZoomKeyframe[]
): ZoomKeyframe[] {
  const timelineZoomEventCount = getMeaningfulZoomEventCount(timelineZoomKeyframes);
  const payloadZoomEventCount = getMeaningfulZoomEventCount(payloadZoomKeyframes);
  const generatedZoomEventCount = getMeaningfulZoomEventCount(generatedZoomKeyframes);

  if (timelineZoomEventCount > 0 || payloadZoomEventCount > 0) {
    if (timelineZoomEventCount > payloadZoomEventCount) {
      return timelineZoomKeyframes;
    }

    if (payloadZoomEventCount > timelineZoomEventCount) {
      return payloadZoomKeyframes;
    }

    const timelineMaxScale = getMaxZoomScale(timelineZoomKeyframes);
    const payloadMaxScale = getMaxZoomScale(payloadZoomKeyframes);
    if (payloadMaxScale > timelineMaxScale + 0.0001) {
      return payloadZoomKeyframes;
    }

    if (timelineMaxScale > payloadMaxScale + 0.0001) {
      return timelineZoomKeyframes;
    }

    if (payloadZoomKeyframes.length > timelineZoomKeyframes.length) {
      return payloadZoomKeyframes;
    }

    return timelineZoomKeyframes;
  }

  if (generatedZoomEventCount > 0) {
    return generatedZoomKeyframes;
  }

  if (timelineZoomKeyframes.length > 0) {
    return timelineZoomKeyframes;
  }

  if (payloadZoomKeyframes.length > 0) {
    return payloadZoomKeyframes;
  }

  return generatedZoomKeyframes;
}

function pickPreferredCameraKeyframes(
  timelineCameraKeyframes: CameraKeyframe[],
  payloadCameraKeyframes: CameraKeyframe[]
): CameraKeyframe[] {
  if (timelineCameraKeyframes.length > 0) {
    return timelineCameraKeyframes;
  }

  return payloadCameraKeyframes;
}

/**
 * Simple download helper — renames blob extension to match chosen format.
 */
function prepareSimpleDownload(blob: Blob, format: Format): { blob: Blob; filename: string } {
  const ts = new Date().toISOString().replace(/[:.]/g, "-").replace("T", "_").slice(0, 19);
  const filename = `recording_${ts}.${FORMAT_INFO[format].ext}`;
  if (blob.type.includes("mp4") || blob.type.includes("quicktime")) {
    return { blob: new Blob([blob], { type: "video/mp4" }), filename };
  }
  if (format === "mov") return { blob: new Blob([blob], { type: "video/quicktime" }), filename };
  if (format === "webm") return { blob: new Blob([blob], { type: "video/webm" }), filename };
  return { blob: new Blob([blob], { type: "video/mp4" }), filename };
}

function sanitizeExportBaseName(value: string): string {
  const withoutExtension = value.trim().replace(/\.[^.]+$/, "");
  const safeName = withoutExtension.replace(/[<>:"/\\|?*\u0000-\u001f]/g, "").replace(/[. ]+$/g, "").trim();
  return safeName || "Recording";
}

function parseDurationSeconds(value: string): number | null {
  const parts = value.split(":").map(Number);
  if (!parts.length || parts.some((part) => !Number.isFinite(part))) return null;
  return parts.reduce((total, part) => total * 60 + part, 0);
}

function formatDurationMs(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "—";
  const seconds = Math.max(0, Math.round(value / 1000));
  const minutes = Math.floor(seconds / 60);
  return `${minutes}:${String(seconds % 60).padStart(2, "0")}`;
}

function readVideoMetadata(blob: Blob): Promise<{ durationSec: number | null; width: number | null; height: number | null }> {
  return new Promise((resolve) => {
    const video = document.createElement("video");
    const url = URL.createObjectURL(blob);
    let completed = false;
    const finish = (metadata: { durationSec: number | null; width: number | null; height: number | null }) => {
      if (completed) return;
      completed = true;
      video.removeAttribute("src");
      video.load();
      URL.revokeObjectURL(url);
      resolve(metadata);
    };
    const timeout = window.setTimeout(() => finish({ durationSec: null, width: null, height: null }), 8000);
    video.preload = "metadata";
    video.onloadedmetadata = () => {
      window.clearTimeout(timeout);
      finish({
        durationSec: Number.isFinite(video.duration) ? video.duration : null,
        width: video.videoWidth || null,
        height: video.videoHeight || null,
      });
    };
    video.onerror = () => {
      window.clearTimeout(timeout);
      finish({ durationSec: null, width: null, height: null });
    };
    video.src = url;
  });
}

const ExportModal = ({
  open,
  onClose,
  onExportingChange,
  recordingName = "Recording",
  demoMode = false,
  recordedBlob,
  recordedVideoUrl,
  cameraVideoUrl,
  cameraBlob,
  duration = "—",
  cursorDataset,
  zoomKeyframes = [],
  cameraKeyframes = [],
  hasCamera = false,
  timelineState = null,
  scene = null,
  cameraShape = "circle",
  cameraFreeFloat = false,
  cameraLayouts = [],
  cameraStyle,
  cardPanZoom = null,
  smartCameraTrack = null,
  zoomMotionBlur = false,
  captions,
  captionStyle,
  cursorSettings,
  cursorSourceMode,
  cursorPackId,
  cameraMotionKeyframes,
}: ExportModalProps) => {
  const [exportFileName, setExportFileName] = useState(() => sanitizeExportBaseName(recordingName));
  const [selectedFormat, setSelectedFormat] = useState<Format>("mp4");
  const [resolution, setResolution] = useState<ResolutionPreset>("1080p");
  const [speed, setSpeed] = useState<SpeedPreset>("1x");
  const [quality, setQuality] = useState<QualityPreset>("high");
  const [exportFps, setExportFps] = useState<30 | 60>(60);
  const [exportEncoder, setExportEncoder] = useState<"h264_qsv" | "h264_nvenc" | "h264_amf" | "libx264">("libx264");
  const [compositeExport, setCompositeExport] = useState(true);
  // Camera + Audio toggles
  const [includeCamera, setIncludeCamera] = useState(hasCamera);
  const [includeAudio, setIncludeAudio] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [done, setDone] = useState(false);
  const [savedPath, setSavedPath] = useState<string | null>(null);
  const [savedFileName, setSavedFileName] = useState<string | null>(null);
  const [savedFileSize, setSavedFileSize] = useState<number | null>(null);
  const [savedOutput, setSavedOutput] = useState<{ durationMs: number | null; width: number | null; height: number | null; codec: string | null; elapsedMs: number | null }>({ durationMs: null, width: null, height: null, codec: null, elapsedMs: null });
  const [sourceMetadata, setSourceMetadata] = useState<{ durationSec: number | null; width: number | null; height: number | null }>({ durationSec: parseDurationSeconds(duration), width: null, height: null });
  const [progress, setProgress] = useState<ExportProgress | null>(null);
  const [speedProgress, setSpeedProgress] = useState<number | null>(null);
  const [isProgressHidden, setIsProgressHidden] = useState(false);
  const [statusText, setStatusText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [measuredEstimateBytes, setMeasuredEstimateBytes] = useState<number | null>(null);
  const [isMeasuringEstimate, setIsMeasuringEstimate] = useState(false);

  // ── Cloud export state ─────────────────────────────────────────────────────
  const {
    status: driveStatus,
    accountEmail: driveEmail,
    lastError: driveError,
    uploadProgress,
    uploadResult: driveResult,
    isUploading: driveUploading,
    uploadError: driveUploadError,
    connect,
    disconnect,
    uploadFile,
    cancelUpload,
    openInDrive,
  } = useGoogleDrive();

  const [showUploadModal, setShowUploadModal] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  React.useEffect(() => {
    onExportingChange?.(exporting && !done);
  }, [done, exporting, onExportingChange]);

  const abortRef = useRef<AbortController | null>(null);
  const isElectronEnv = isElectron();

  const screenClip = timelineState ? getClipById(timelineState, SCREEN_CLIP_ID) : undefined;
  const cameraClip = timelineState ? getClipById(timelineState, CAMERA_CLIP_ID) : undefined;
  const timelineZoomKeyframes = React.useMemo(
    () => screenClip ? timelineKeyframesToZoomKeyframes(screenClip.keyframes) : [],
    [screenClip?.keyframes],
  );
  const timelineCameraKeyframes = React.useMemo(
    () => cameraClip ? timelineKeyframesToCameraKeyframes(cameraClip.keyframes) : [],
    [cameraClip?.keyframes],
  );
  const generatedZoomKeyframes = React.useMemo(() => {
    if (!cursorDataset || cursorDataset.samples.length <= 0) {
      return [];
    }

    const normalizedDataset = normalizeCursorDatasetDuration(cursorDataset);
    // Regeneration is a fallback for recordings whose stored keyframes are
    // missing, so it must honour the user's saved zoom settings rather than
    // silently reverting to generator defaults. Reaching here means the user
    // has zoom configured at all, so triggers are enabled.
    return generateZoomKeyframes(
      normalizedDataset,
      toGeneratorOptions("balanced", loadZoomSettings()),
    );
  }, [cursorDataset]);
  const effectiveZoomKeyframes = React.useMemo(() => pickPreferredZoomKeyframes(
    timelineZoomKeyframes,
    zoomKeyframes,
    generatedZoomKeyframes
  ), [
    generatedZoomKeyframes,
    timelineZoomKeyframes,
    zoomKeyframes,
  ]);
  const effectiveZoomEventCount = React.useMemo(
    () => getMeaningfulZoomEventCount(effectiveZoomKeyframes),
    [effectiveZoomKeyframes]
  );
  const effectiveCameraKeyframes = React.useMemo(
    () => pickPreferredCameraKeyframes(timelineCameraKeyframes, cameraKeyframes),
    [timelineCameraKeyframes, cameraKeyframes],
  );
  const effectiveCameraMotionKeyframes = React.useMemo(() => {
    if (cameraMotionKeyframes) return cameraMotionKeyframes;
    if (!cursorDataset || cursorDataset.samples.length === 0) return [];
    const samples = cursorDataset.samples.map((s) => ({
      time: s.t,
      x: s.x,
      y: s.y,
      type: "move" as const,
    }));
    const viewportW = cursorDataset.region?.width ?? 1920;
    const viewportH = cursorDataset.region?.height ?? 1080;
    return generateCameraMotionKeyframes(
      samples,
      viewportW,
      viewportH,
      DEFAULT_CAMERA_MOTION_CONFIG
    );
  }, [cameraMotionKeyframes, cursorDataset]);
  const hasDataset = !!(cursorDataset && cursorDataset.samples.length > 0);
  const hasKeyframes = effectiveZoomKeyframes.length > 0;
  const hasTimelineTrim =
    !!screenClip &&
    (screenClip.start > 0.001 ||
      screenClip.end < (timelineState?.duration ?? screenClip.end) - 0.001);
  const canComposite = hasDataset || hasKeyframes || hasCamera || hasTimelineTrim;
  // Screen capture is cursorless on this pipeline, so exporting its raw blob
  // drops the pointer completely. When the user wants the cursor visible, keep
  // the compositor enabled even if they previously unchecked the general
  // composite option. The Show Cursor setting remains the visibility control.
  const cursorMustBeComposited = hasDataset && (cursorSettings?.visible ?? true);
  // The preview only draws a pack's artwork in theme mode; in system mode it
  // shows the system cursor even if a pack id is still remembered. Export the
  // same cursor the preview shows.
  const exportCursorPackId = cursorSourceMode === "system" ? null : cursorPackId ?? null;
  const shouldCompositeExport =
    canComposite && (compositeExport || cursorMustBeComposited);
  const speedMultiplier = SPEED_PRESETS[speed].multiplier;
  const estimatedDurationSec = sourceMetadata.durationSec ?? parseDurationSeconds(duration);
  const estimateResolution = RESOLUTION_PRESETS[resolution];
  const estimateWidth = estimateResolution.width || sourceMetadata.width || 0;
  const estimateHeight = estimateResolution.height || sourceMetadata.height || 0;
  const estimatedSizeBytes = shouldCompositeExport
    ? measuredEstimateBytes
    : recordedBlob?.size ?? null;
  const estimatedSizeLabel = isMeasuringEstimate
    ? "Sampling…"
    : estimatedSizeBytes === null
      ? "—"
      : `≈ ${(estimatedSizeBytes / 1_000_000).toFixed(1)} MB`;
  const estimatedSizeRangeLabel = estimatedSizeBytes === null || isMeasuringEstimate || !shouldCompositeExport
    ? null
    : `${(estimatedSizeBytes * 0.75 / 1_000_000).toFixed(1)}–${(estimatedSizeBytes * 1.25 / 1_000_000).toFixed(1)} MB`;

  React.useEffect(() => {
    setExportFileName((current) => current || sanitizeExportBaseName(recordingName));
  }, [recordingName]);

  const reportProgress = (next: ExportProgress) => {
    setProgress((current) => {
      const phaseRank = { preparing: 0, rendering: 1, encoding: 2, saving: 3, complete: 4 };
      const currentPhase = current?.phase;
      const nextPhase = next.phase;
      const phase = currentPhase && nextPhase
        ? phaseRank[currentPhase] >= phaseRank[nextPhase] ? currentPhase : nextPhase
        : nextPhase ?? currentPhase;
      const ffmpegPercentComplete = next.ffmpegPercentComplete ?? current?.ffmpegPercentComplete;
      return {
        ...current,
        ...next,
        percentComplete: ffmpegPercentComplete ?? Math.max(current?.percentComplete ?? 0, next.percentComplete),
        elapsedMs: Math.max(current?.elapsedMs ?? 0, next.elapsedMs),
        renderedFrame: Math.max(current?.renderedFrame ?? 0, next.renderedFrame ?? 0),
        ffmpegFrame: next.ffmpegFrame ?? current?.ffmpegFrame,
        ffmpegPercentComplete,
        outTimeMs: next.outTimeMs ?? current?.outTimeMs,
        speed: next.speed ?? current?.speed,
        phase,
      };
    });
  };

  // Preload FFmpeg.wasm in the background when the modal opens
  React.useEffect(() => {
    if (open) preloadFFmpeg();
  }, [open]);

  React.useEffect(() => {
    if (!open || !isElectron() || !window.electronBridge?.getH264Encoder) return;
    let active = true;
    void window.electronBridge.getH264Encoder().then((encoder) => {
      if (active) setExportEncoder(encoder);
    }).catch((encoderError) => {
      console.warn("[ExportEstimate] Could not read the detected FFmpeg encoder", encoderError);
    });
    return () => { active = false; };
  }, [open]);

  React.useEffect(() => {
    if (!open || exporting) {
      setIsMeasuringEstimate(false);
      return;
    }

    if (!shouldCompositeExport) {
      setMeasuredEstimateBytes(recordedBlob?.size ?? null);
      setIsMeasuringEstimate(false);
      return;
    }

    const timer = window.setTimeout(() => {
      const stopEstimateActivity = startExportActivity("size-estimate-bitrate-formula", {
        resolution: `${estimateWidth}x${estimateHeight}`,
        quality,
        method: "calibrated-1080p-bytes-per-second",
        compositor: false,
      });
      const sourceTimelineDuration = Math.min(
        timelineState?.duration ?? estimatedDurationSec,
        estimatedDurationSec || timelineState?.duration || 0,
      );
      const sourceStart = Math.max(0, Math.min(screenClip?.start ?? 0, sourceTimelineDuration));
      const sourceEnd = Math.max(sourceStart, Math.min(
        resolveSourceClipEnd(screenClip?.end, timelineState?.duration, sourceTimelineDuration),
        sourceTimelineDuration,
      ));
      const outputDurationSec = (sourceEnd - sourceStart) / speedMultiplier;
      const encoderRates: Record<typeof exportEncoder, Record<QualityPreset, number>> = {
        h264_qsv: { high: 1_088_000, medium: 670_000, low: 436_000 },
        h264_nvenc: { high: 1_047_000, medium: 670_000, low: 436_000 },
        h264_amf: { high: 1_047_000, medium: 670_000, low: 436_000 },
        libx264: { high: 452_000, medium: 670_000, low: 436_000 },
      };
      const referencePixelCount = 1920 * 1080;
      const pixelScale = estimateWidth > 0 && estimateHeight > 0
        ? (estimateWidth * estimateHeight) / referencePixelCount
        : 1;
      const audioBytesPerSecond = includeAudio ? 20_000 : 0;
      const estimate = Math.max(0, outputDurationSec) * (
        encoderRates[exportEncoder][quality] * pixelScale + audioBytesPerSecond
      );
      setMeasuredEstimateBytes(Math.round(estimate));
      setIsMeasuringEstimate(false);
      console.info("[ExportEstimate] calibrated bitrate estimate", {
        quality,
        encoder: exportEncoder,
        resolution: `${estimateWidth}x${estimateHeight}`,
        outputDurationSec: Number(outputDurationSec.toFixed(3)),
        estimatedBytes: Math.round(estimate),
        rangeBytes: [Math.round(estimate * 0.75), Math.round(estimate * 1.25)],
      });
      stopEstimateActivity();
    }, 500);

    setIsMeasuringEstimate(true);
    return () => {
      window.clearTimeout(timer);
      setIsMeasuringEstimate(false);
    };
  }, [
    open,
    exporting,
    shouldCompositeExport,
    recordedBlob?.size,
    quality,
    exportEncoder,
    includeAudio,
    estimateWidth,
    estimateHeight,
    estimatedDurationSec,
    screenClip?.start,
    screenClip?.end,
    timelineState?.duration,
    speedMultiplier,
  ]);
  React.useEffect(() => {
    setIncludeCamera(hasCamera);
  }, [hasCamera, open]);

  // Use the imported isElectron() function — do NOT shadow it with a local variable
  /** Save a blob: native dialog in Electron, browser download in web. */
  const saveBlobToFile = async (
    blob: Blob,
    suggestedName: string,
    status: (text: string) => void,
    presetPath: string | null = null
  ): Promise<string | null> => {
    if (isElectronEnv) {
      const bridge = (window as unknown as {
        electronBridge: {
          selectExportPath(name: string, demoMode?: boolean): Promise<{ canceled: boolean; filePath?: string }>;
          saveToPath(filePath: string, buffer: ArrayBuffer): Promise<{ fileSizeBytes: number }>;
        };
      }).electronBridge;

      // Queued exports pick their file when they're queued, so nothing pops
      // up halfway through the queue.
      let filePath = presetPath;
      if (!filePath) {
        const picked = await bridge.selectExportPath(suggestedName, demoMode);
        if (picked.canceled || !picked.filePath) return null; // user cancelled
        filePath = picked.filePath;
      }

      status("Writing file…");
      const arrayBuffer = await blob.arrayBuffer();
      await bridge.saveToPath(filePath, arrayBuffer);
      return filePath;
    } else {
      // Browser fallback
      status("Writing file…");
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = suggestedName;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 2000);
      return suggestedName;
    }
  };


  /**
   * The export itself, shared by "Export" (progress in this dialog) and
   * "Add to queue" (progress in the export queue). It closes over this
   * render's props and settings, so a queued job keeps the settings it was
   * queued with. Returns null when the user cancels the save dialog.
   */
  const runExportCore = async (
    signal: AbortSignal,
    ui: ExportRunUi,
    presetPath: string | null
  ): Promise<SavedExportResult | null> => {
    if (!recordedBlob && !recordedVideoUrl) throw new Error("No recording data");
    await waitForBackgroundActivitiesIdle();
    if (signal.aborted) throw new DOMException("Export cancelled", "AbortError");
    const stopExportActivity = startExportActivity("export-compositor", {
      resolution: `${estimateWidth}x${estimateHeight}`,
      quality,
      audio: includeAudio,
      sampleEncodeEnabled: false,
    }, true);
    try {
      const useEncoderSpeed =
        isElectronEnv && shouldCompositeExport && speedMultiplier !== 1;
      let blobToProcess: Blob | null = recordedBlob;
      if (!blobToProcess && recordedVideoUrl) {
        const resp = await fetch(recordedVideoUrl, { signal: signal });
        blobToProcess = await resp.blob();
      }
      if (!blobToProcess) throw new Error("No recording data");

      const sourceDurationHint =
        getMaxFiniteNumber(
          timelineState?.duration,
          screenClip?.end,
          cameraClip?.end,
          getCursorDatasetDuration(cursorDataset),
          getZoomKeyframeEndTime(effectiveZoomKeyframes),
          getCameraKeyframeEndTime(effectiveCameraKeyframes),
        ) ?? 0;

      // ── Step 1: Apply speed change if needed ─────────────────────────────
      if (speedMultiplier !== 1 && !useEncoderSpeed) {
        ui.status(`Applying ${speed} speed…`);
        blobToProcess = await applySpeedToBlob(
          blobToProcess,
          speedMultiplier,
          (pct) => ui.speed(pct),
          signal,
          sourceDurationHint
        );
        ui.speed(null);
      }

      // ── Step 2: Determine export dimensions ────────────────────────────────
      const resInfo = RESOLUTION_PRESETS[resolution];

      // ── Step 3: Composite export ─────────────────────────────────────────
      if (shouldCompositeExport) {

        const videoEl = document.createElement("video");
        const blobUrl = URL.createObjectURL(blobToProcess);
        videoEl.src = blobUrl;
        videoEl.muted = true;
        videoEl.playsInline = true;
        videoEl.crossOrigin = "anonymous";
        videoEl.preload = "auto";

        await new Promise<void>((resolve, reject) => {
          videoEl.onloadedmetadata = () => resolve();
          videoEl.onerror = () => reject(new Error("Failed to load video for export"));
          setTimeout(() => reject(new Error("Video load timeout")), 10000);
        });

        // Resolve dimensions — "original" defers to actual video metadata
        let exportWidth  = (resInfo.width  > 0 && isFinite(resInfo.width))  ? resInfo.width  : 0;
        let exportHeight = (resInfo.height > 0 && isFinite(resInfo.height)) ? resInfo.height : 0;

        if (exportWidth <= 0 || exportHeight <= 0) {
          const vw = videoEl.videoWidth;
          const vh = videoEl.videoHeight;
          exportWidth  = (vw > 0 && isFinite(vw)) ? vw  : STREAM_EXPORT_WIDTH;
          exportHeight = (vh > 0 && isFinite(vh)) ? vh  : STREAM_EXPORT_HEIGHT;
          console.log(`[Export] "original" resolution resolved to ${exportWidth}×${exportHeight}`);
        }

        if (!isFinite(exportWidth)  || exportWidth  <= 0) exportWidth  = STREAM_EXPORT_WIDTH;
        if (!isFinite(exportHeight) || exportHeight <= 0) exportHeight = STREAM_EXPORT_HEIGHT;

        const clamped = clampDimensions(exportWidth, exportHeight);
        exportWidth  = clamped.width;
        exportHeight = clamped.height;
        console.log("[Export] Final export dimensions:", { exportWidth, exportHeight });

        const finiteVideoDuration = getFinitePositiveNumber(videoEl.duration);
        const sourceTimelineDuration =
          getMaxFiniteNumber(
            sourceDurationHint,
            finiteVideoDuration,
            !useEncoderSpeed && finiteVideoDuration !== null
              ? finiteVideoDuration * speedMultiplier
              : null,
          ) ?? 0;
        if (sourceTimelineDuration <= 0) {
          throw new Error(
            `[Export] Cannot determine source duration (video=${videoEl.duration}, timeline=${timelineState?.duration ?? "null"}, dataset=${cursorDataset?.duration ?? "null"})`
          );
        }
        const clampDuration = getMaxFiniteNumber(
          finiteVideoDuration,
          sourceTimelineDuration
        ) ?? sourceTimelineDuration;
        const renderZoomKeyframes = smartCameraTrack?.length
          ? smartCameraTrack
          : effectiveZoomKeyframes;
        const zoomKeyframesForExport = useEncoderSpeed
          ? renderZoomKeyframes
          : rebaseZoomKeyframesForSpeed(
              renderZoomKeyframes,
              speedMultiplier
            );
        const exportZoomMotionBlur = Boolean(smartCameraTrack?.length) && zoomMotionBlur;
        const cameraKeyframesForExport = useEncoderSpeed
          ? effectiveCameraKeyframes
          : rebaseCameraKeyframesForSpeed(
              effectiveCameraKeyframes,
              speedMultiplier
            );
        const cameraLayoutsForExport = includeCamera
          ? useEncoderSpeed
            ? cameraLayouts
            : rebaseLayoutSegmentsForSpeed(cameraLayouts, speedMultiplier)
          : [];
        // Captions follow the same clock as the keyframes: rebased when the
        // source is pre-processed at a different speed.
        const captionRender: CaptionRenderOptions | null =
          captionStyle?.burnIn && captions && captions.length > 0
            ? {
                style: captionStyle,
                cues: normalizeCues(
                  useEncoderSpeed
                    ? captions
                    : captions.map((cue) => ({
                        ...cue,
                        start: rebaseTimeForSpeed(cue.start, speedMultiplier),
                        end: rebaseTimeForSpeed(cue.end, speedMultiplier),
                      }))
                ),
              }
            : null;
        const resolvedScreenClipEnd = resolveSourceClipEnd(
          screenClip?.end,
          timelineState?.duration,
          sourceTimelineDuration
        );
        const screenRangeForExport = useEncoderSpeed
          ? {
              start: screenClip?.start ?? 0,
              end: resolvedScreenClipEnd,
            }
          : getRebasedRange(
              screenClip?.start,
              resolvedScreenClipEnd,
              sourceTimelineDuration,
              speedMultiplier
            );
        const screenStartTime = Math.max(
          0,
          Math.min(screenRangeForExport.start, clampDuration)
        );
        const screenEndTime = Math.max(
          screenStartTime,
          Math.min(screenRangeForExport.end, clampDuration)
        );
        const dataset = cursorDataset
          ? (
              useEncoderSpeed
                ? normalizeCursorDatasetDuration(cursorDataset)
                : normalizeCursorDatasetDuration(
                    rebaseCursorDatasetForSpeed(cursorDataset, speedMultiplier)
                  )
            )
          : {
              version: 2 as const,
              sessionId: "export",
              duration:
                (useEncoderSpeed
                  ? sourceTimelineDuration
                  : getMaxFiniteNumber(finiteVideoDuration, sourceTimelineDuration)) ??
                sourceTimelineDuration,
              sampleRate: 60,
              dpi: 1,
              region: { x: 0, y: 0, width: 1920, height: 1080 },
              samples: [],
              clicks: [],
              scrolls: [],
              source: { type: "screen" as const, name: "Export" },
            };

        // Smoothing is applied once by the export engine immediately before
        // replay. Keeping the raw dataset here prevents a second filter pass
        // from adding lag or bypassing click metadata.

        let cameraBlobToProcess = cameraBlob;
        if (
          includeCamera &&
          speedMultiplier !== 1 &&
          !useEncoderSpeed &&
          !cameraBlobToProcess &&
          cameraVideoUrl
        ) {
          const cameraResponse = await fetch(cameraVideoUrl, {
            signal: signal,
          });
          cameraBlobToProcess = await cameraResponse.blob();
        }
        if (includeCamera && cameraBlobToProcess && speedMultiplier !== 1 && !useEncoderSpeed) {
          ui.status(`Applying ${speed} speed to camera…`);
          cameraBlobToProcess = await applySpeedToBlob(
            cameraBlobToProcess,
            speedMultiplier,
            (pct) => ui.speed(pct),
            signal,
            getMaxFiniteNumber(cameraClip?.end, sourceTimelineDuration) ?? sourceTimelineDuration
          );
          ui.speed(null);
        }

        let tempCameraUrl: string | null = null;
        let cameraVideoForExport: HTMLVideoElement | null = null;
        let cameraStartTime = 0;
        let cameraEndTime = videoEl.duration;
        if (includeCamera && (cameraVideoUrl || cameraBlobToProcess)) {
          const camUrl = cameraBlobToProcess
            ? URL.createObjectURL(cameraBlobToProcess)
            : (cameraVideoUrl as string);
          if (cameraBlobToProcess) tempCameraUrl = camUrl;
          const resolvedCameraClipEnd = resolveSourceClipEnd(
            cameraClip?.end,
            timelineState?.duration,
            sourceTimelineDuration
          );
          const cameraRangeForExport = useEncoderSpeed
            ? {
                start: cameraClip?.start ?? 0,
                end: resolvedCameraClipEnd,
              }
            : getRebasedRange(
                cameraClip?.start,
                resolvedCameraClipEnd,
                sourceTimelineDuration,
                speedMultiplier
              );
          cameraStartTime = Math.max(
            0,
            Math.min(cameraRangeForExport.start, clampDuration)
          );
          cameraEndTime = Math.max(
            cameraStartTime,
            Math.min(cameraRangeForExport.end, clampDuration)
          );

          const camEl = document.createElement("video");
          camEl.src = camUrl;
          camEl.muted = true;
          camEl.playsInline = true;
          camEl.preload = "auto";
          await new Promise<void>((resolve, reject) => {
            camEl.onloadedmetadata = () => resolve();
            camEl.onerror = () => reject(new Error("Failed to load camera track for export"));
            setTimeout(() => reject(new Error("Camera track load timeout")), 10000);
          });
          cameraVideoForExport = camEl;
          cameraEndTime = Math.max(
            cameraStartTime,
            Math.min(cameraEndTime, camEl.duration || cameraEndTime)
          );
        }

        // ── Export path: Electron → native FFmpeg (MP4/H.264), Web → captureStream ──
        // ✅ In Electron: frame-accurate timing, true MP4, high quality, no UI freeze
        // ✅ In browser: captureStream → WebM (preview-grade, no FFmpeg.wasm needed)
        let result: { blob: Blob; mimeType: string; durationMs: number; fileSizeBytes: number };

        console.log(
          "[EXPORT START] Cursor Settings:",
          JSON.stringify(cursorSettings, null, 2)
        );

        if (isElectron()) {
          // ELECTRON: ALWAYS use native FFmpeg — never captureStream/MediaRecorder
          ui.status("Encoding with native FFmpeg…");
          result = await exportWithFFmpeg(
            videoEl,
            dataset,
            zoomKeyframesForExport,
            {
              width:              exportWidth,
              height:             exportHeight,
              fps:                exportFps,
              // Decode the source front-to-back instead of playing it
              screenSourceBlob:   blobToProcess,
              cameraSourceBlob:   includeCamera ? (cameraBlobToProcess ?? null) : null,
              quality:            quality,
              cursorSizeFraction: 0.025,
              showClickRipple:    true,
              audioSourceBlob:    includeAudio
                ? (useEncoderSpeed ? (recordedBlob ?? blobToProcess) : blobToProcess)
                : null,
              onFFmpegLoad:       () => ui.status("Loading encoder…"),
              scenePaddingPx:     scene?.cardPaddingPx ?? 0,
              backgroundFill:     scene?.backgroundFill,
              backgroundMode:     scene?.backgroundMode ?? "color",
              shaderConfig:       scene?.shaderConfig,
              borderRadius:       scene?.borderRadiusPx ?? 0,
              shadowStrength:     scene?.shadowStrength ?? 0,
              startTime:          screenStartTime,
              endTime:            screenEndTime,
              // Camera layer — composited in export pipeline, not baked during recording
              cameraVideoElement: includeCamera ? cameraVideoForExport : null,
              cameraKeyframes:    includeCamera ? cameraKeyframesForExport : [],
              cameraStartTime,
              cameraEndTime,
              includeCamera,
              includeAudio,
              cameraShape,
              cameraFreeFloat,
              cameraLayouts:      cameraLayoutsForExport,
              cameraStyle,
              cardPanZoom,
              zoomMotionBlur:     exportZoomMotionBlur,
              captions:           captionRender,
              playbackRate:       useEncoderSpeed ? speedMultiplier : 1,
              cursorSettings,
              cursorPackId:       exportCursorPackId,
              cameraMotionKeyframes: effectiveCameraMotionKeyframes,
            },
            (p) => {
              ui.progress(p);
              ui.status(`Encoding… ${p.percentComplete.toFixed(0)}%`);
            },
            signal
          );
        } else {
          // WEB: captureStream → MediaRecorder (WebM)
          ui.status("Starting stream export…");
          result = await exportWithCaptureStream(
            videoEl,
            dataset,
            zoomKeyframesForExport,
            {
              width:              exportWidth,
              height:             exportHeight,
              fps:                30,
              cursorSizeFraction: 0.025,
              showClickRipple:    true,
              scenePaddingPx:     scene?.cardPaddingPx ?? 0,
              backgroundFill:     scene?.backgroundFill,
              backgroundMode:     scene?.backgroundMode ?? "color",
              shaderConfig:       scene?.shaderConfig,
              borderRadius:       scene?.borderRadiusPx ?? 0,
              shadowStrength:     scene?.shadowStrength ?? 0,
              startTime:          screenStartTime,
              endTime:            screenEndTime,
              // Camera layer
              cameraVideoElement: includeCamera ? cameraVideoForExport : null,
              cameraKeyframes:    includeCamera ? cameraKeyframesForExport : [],
              cameraStartTime,
              cameraEndTime,
              includeCamera,
              includeAudio,
              cameraShape,
              cameraFreeFloat,
              cameraLayouts:      cameraLayoutsForExport,
              cameraStyle,
              cardPanZoom,
              zoomMotionBlur:     exportZoomMotionBlur,
              captions:           captionRender,
              cursorSettings,
              cursorPackId:       exportCursorPackId,
              cameraMotionKeyframes: effectiveCameraMotionKeyframes,
              onProgress: (p) => {
                ui.progress(p);
                ui.status(`Rendering frames… ${p.percentComplete.toFixed(0)}%`);
              },
              signal: signal,
            }
          );
        }

        if (tempCameraUrl) URL.revokeObjectURL(tempCameraUrl);
        URL.revokeObjectURL(blobUrl);

        const ext = result.mimeType.includes("webm") ? "webm" : "mp4";
        const filename = `${sanitizeExportBaseName(exportFileName)}.${ext}`;
        const outputMetadata = await readVideoMetadata(result.blob);
        ui.output({
          durationMs: outputMetadata.durationSec !== null ? outputMetadata.durationSec * 1000 : null,
          width: outputMetadata.width ?? exportWidth,
          height: outputMetadata.height ?? exportHeight,
          codec: ext === "mp4" ? "H.264" : "VP9",
          elapsedMs: result.durationMs,
        });
        const savedFilePath = await saveBlobToFile(result.blob, filename, ui.status, presetPath);
        if (savedFilePath === null) return null;
        return toSavedResult(savedFilePath, filename, result.blob.size);

      } else {
        // ── Simple export (raw video, no compositing) ─────────────────────
        ui.status("Preparing…");
        const { blob: outBlob } = prepareSimpleDownload(blobToProcess, selectedFormat);
        const filename = `${sanitizeExportBaseName(exportFileName)}.${FORMAT_INFO[selectedFormat].ext}`;
        const outputMetadata = await readVideoMetadata(outBlob);
        ui.output({
          durationMs: outputMetadata.durationSec !== null ? outputMetadata.durationSec * 1000 : null,
          width: outputMetadata.width,
          height: outputMetadata.height,
          codec: FORMAT_INFO[selectedFormat].label,
          elapsedMs: ui.elapsedMs(),
        });
        const savedFilePath = await saveBlobToFile(outBlob, filename, ui.status, presetPath);
        if (savedFilePath === null) return null;
        return toSavedResult(savedFilePath, filename, outBlob.size);
      }

    } finally {
      stopExportActivity();
    }
    return null;
  };

  const handleExport = async () => {
    if (exporting) return;
    if (!recordedBlob && !recordedVideoUrl) return;
    const controller = new AbortController();
    abortRef.current = controller;

    setExportRunning(true);
    setExporting(true);
    setCancelling(false);
    setIsProgressHidden(false);
    setError(null);
    setProgress(null);
    setSpeedProgress(null);
    setStatusText("Preparing…");
    setSavedFileName(null);
    setSavedFileSize(null);
    setSavedOutput({ durationMs: null, width: null, height: null, codec: null, elapsedMs: null });

    try {
      const saved = await runExportCore(controller.signal, {
        status: setStatusText,
        progress: reportProgress,
        speed: setSpeedProgress,
        output: setSavedOutput,
        elapsedMs: () => progress?.elapsedMs ?? null,
      }, null);
      if (!saved) {
        setExporting(false);
        setProgress(null);
        setSpeedProgress(null);
        setStatusText("");
        return;
      }
      setSavedPath(saved.filePath);
      setSavedFileName(saved.fileName);
      setSavedFileSize(saved.sizeBytes);
      setDone(true);
      // Yield before state update to prevent UI freeze after large export
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));

    } catch (err: unknown) {
      if (err instanceof Error && err.name === "AbortError") {
        setExporting(false);
        setProgress(null);
        setSpeedProgress(null);
        setStatusText("");
        return;
      }
      console.error("Export failed:", err);
      setError(err instanceof Error ? err.message : "Export failed");
      setExporting(false);
      setProgress(null);
      setSpeedProgress(null);
      setStatusText("");
    } finally {
      setExportRunning(false);
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
      setCancelling(false);
    }
  };

  const exportQueueJobs = useExportQueueStore((state) => state.jobs);
  const enqueueExport = useExportQueueStore((state) => state.enqueue);
  const exportQueueBusy = isExportQueueBusy(exportQueueJobs);

  /**
   * Add this recording, with the settings chosen here, to the export queue.
   * The file location is picked now (Electron), so the queue can run
   * unattended. The dialog closes; progress shows in the queue panel.
   */
  const handleQueueExport = async () => {
    if (!recordedBlob && !recordedVideoUrl) return;
    const ext = shouldCompositeExport
      ? isElectronEnv
        ? "mp4"
        : "webm"
      : FORMAT_INFO[selectedFormat].ext;
    const suggestedName = `${sanitizeExportBaseName(exportFileName)}.${ext}`;
    let presetPath: string | null = null;
    if (isElectronEnv) {
      const bridge = (window as unknown as {
        electronBridge: {
          selectExportPath(name: string, demoMode?: boolean): Promise<{ canceled: boolean; filePath?: string }>;
        };
      }).electronBridge;
      const picked = await bridge.selectExportPath(suggestedName, demoMode);
      if (picked.canceled || !picked.filePath) return;
      presetPath = picked.filePath;
    }
    // This render's closure: the job keeps exactly these settings.
    const run = runExportCore;
    const detail = [
      RESOLUTION_PRESETS[resolution].label,
      shouldCompositeExport ? `${exportFps} fps` : FORMAT_INFO[selectedFormat].label,
      speed !== "1x" ? speed : null,
      shouldCompositeExport ? QUALITY_PRESETS[quality].label : null,
    ]
      .filter(Boolean)
      .join(" \u00b7 ");
    enqueueExport({
      name: presetPath ? presetPath.split(/[\\/]/).pop() || suggestedName : suggestedName,
      detail,
      run: (signal, ui) =>
        run(
          signal,
          {
            status: ui.status,
            progress: (p) => ui.percent(p.ffmpegPercentComplete ?? p.percentComplete),
            speed: (pct) => {
              if (pct !== null) ui.percent(pct);
            },
            output: () => undefined,
            elapsedMs: () => null,
          },
          presetPath
        ),
    });
    onClose();
  };

  const handleCancel = () => {
    if (!abortRef.current || cancelling) return;
    setCancelling(true);
    setError(null);
    setStatusText("Cancelling…");
    abortRef.current.abort();
  };

  const exportStatus = statusText.toLowerCase();
  const isWritingExport = exportStatus.includes("writing file");
  const hasStartedExportWork = !!progress || speedProgress !== null || /encoding|rendering|stream export|applying/.test(exportStatus);
  const hasFFmpegProgress = progress?.ffmpegPercentComplete !== undefined;
  const progressPercent = Math.max(0, Math.min(100,
    hasFFmpegProgress
      ? progress.ffmpegPercentComplete ?? 0
      : isElectronEnv ? 0 : speedProgress !== null ? speedProgress : progress?.percentComplete ?? 0
  ));
  const renderedFramesComplete = progress?.renderedFrame !== undefined && progress.renderedFrame >= progress.totalFrames;
  const isSavingExport = isWritingExport || progress?.phase === "saving";
  const isEncodingExport = progress?.ffmpegFrame !== undefined;
  const exportStepComplete = (index: number) => {
    const activeIndex = isSavingExport ? 3 : isEncodingExport ? 2 : renderedFramesComplete ? 2 : hasStartedExportWork ? 1 : 0;
    return index < activeIndex;
  };
  const exportStepActive = (index: number) => {
    const activeIndex = isSavingExport ? 3 : isEncodingExport ? 2 : renderedFramesComplete ? 2 : hasStartedExportWork ? 1 : 0;
    return index === activeIndex;
  };
  const progressEtaMs = hasFFmpegProgress ? progress?.estimatedRemainingMs : undefined;
  const closeCompletedExport = () => {
    setDone(false);
    setSavedPath(null);
    setSavedFileName(null);
    setSavedFileSize(null);
    setExporting(false);
    setProgress(null);
    setSpeedProgress(null);
    setStatusText("");
    onClose();
  };

  return (
    <>
      <AnimatePresence>
      {open && !done && (
        <motion.div
          key="export-modal-wrapper"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-[60]"
        >
          {/* Backdrop */}
          <div
            className="absolute inset-0 bg-background/60 backdrop-blur-sm"
            onClick={exporting ? undefined : onClose}
          />

          {/* Modal */}
          <motion.div
            key="export-modal"
            initial={{ opacity: 0, scale: 0.92, y: 20 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.94, y: 10 }}
            transition={{ type: "spring", stiffness: 320, damping: 28 }}
            className="fixed inset-0 flex items-center justify-center z-[61] pointer-events-none"
          >
            <div
              className="screenrec-export-modal relative w-full mx-4 bg-card border border-border/60 rounded-2xl shadow-2xl pointer-events-auto"
              onClick={(e) => e.stopPropagation()}
            >
              {/* Close */}
              <button
                onClick={onClose}
                disabled={exporting}
                aria-label="Close export settings"
                className="screenrec-export-close absolute top-4 right-4 h-9 w-9 rounded-lg flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-secondary/5 transition-colors disabled:opacity-40"
              >
                <Cancel01Icon className="h-4 w-4" />
              </button>

              {/* Header */}
              <div className="screenrec-export-header flex items-center gap-3">
                <div className="screenrec-export-icon h-11 w-11 rounded-xl flex items-center justify-center">
                  <Download01Icon className="h-5 w-5" />
                </div>
                <div>
                  <h2 className="font-bold text-xl">Export video</h2>
                  <p className="text-sm text-muted-foreground mt-0.5">Recording · {duration} · Configure output</p>
                </div>
              </div>

              <div className="screenrec-export-body">
                <aside className="screenrec-export-summary">
                  <div className="screenrec-export-preview">
                    {recordedVideoUrl ? (
                      <video
                        src={recordedVideoUrl}
                        muted
                        preload="metadata"
                        playsInline
                        aria-label="Recording preview"
                        onLoadedMetadata={(event) => {
                          const video = event.currentTarget;
                          setSourceMetadata({
                            durationSec: Number.isFinite(video.duration) ? video.duration : null,
                            width: video.videoWidth || null,
                            height: video.videoHeight || null,
                          });
                        }}
                      />
                    ) : (
                      <div className="screenrec-export-preview-empty">
                        <Film01Icon aria-hidden="true" />
                        <span>Preview unavailable</span>
                      </div>
                    )}
                    <span className="screenrec-export-duration">{duration}</span>
                  </div>
                  <label className="screenrec-export-name-field">
                    <span>File name</span>
                    <span className="screenrec-export-name-input">
                      <input
                        value={exportFileName}
                        onChange={(event) => setExportFileName(event.target.value)}
                        aria-label="Export file name"
                      />
                      <b>.{FORMAT_INFO[selectedFormat].ext}</b>
                    </span>
                  </label>
                  <div className="screenrec-export-summary-title">
                    <h3>Export summary</h3>
                    <p>Updates as you change the output settings.</p>
                  </div>
                  <dl className="screenrec-export-details">
                    <div><dt>Output resolution</dt><dd>{RESOLUTION_PRESETS[resolution].label}</dd></div>
                    <div><dt>Frame rate</dt><dd>{shouldCompositeExport && isElectronEnv ? exportFps : 30} fps</dd></div>
                    <div><dt>Playback speed</dt><dd>{speed}</dd></div>
                    <div><dt>Length</dt><dd>{duration}</dd></div>
                    <div><dt>Quality</dt><dd>{shouldCompositeExport ? QUALITY_PRESETS[quality].label : "Source"}</dd></div>
                    <div>
                      <dt>Estimated size</dt>
                      <dd>
                        {estimatedSizeLabel}
                        {estimatedSizeRangeLabel && <small className="screenrec-export-estimate-range">{estimatedSizeRangeLabel}</small>}
                      </dd>
                    </div>
                  </dl>
                </aside>

                <div className="screenrec-export-settings">
                  <div className="screenrec-export-settings-scroll">
                    <h3 className="screenrec-export-section-title">Include</h3>
              {/* Composite export toggle */}
              <div className={cn(
                "screenrec-export-composite flex items-start gap-3 p-3 rounded-xl border mb-4 transition-colors",
                shouldCompositeExport
                  ? "is-enabled bg-accent-soft border-accent-line"
                  : "bg-secondary/20 border-border/30"
              )}>
                <div className="mt-0.5">
                  <Switch
                    checked={shouldCompositeExport}
                    onCheckedChange={(v) => {
                      setCompositeExport(v);
                      if (v) setSelectedFormat("mp4");
                    }}
                    disabled={!canComposite || cursorMustBeComposited}
                    className="scale-90"
                  />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-1.5">
                    <Label className="text-xs font-semibold cursor-pointer">Cursor drawn in</Label>
                    {shouldCompositeExport && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-accent-soft-2 text-accent-text border border-accent-line">
                        {cursorMustBeComposited ? "Required" : "On"}
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-muted-foreground mt-0.5 leading-relaxed">
                    {cursorMustBeComposited
                      ? "The system cursor was not recorded in the video, so the captured cursor must be drawn in."
                      : canComposite
                      ? "Draw the captured cursor and zooms into the exported video."
                      : "Record first to enable cursor overlay and zoom compositing"}
                  </p>
                  {canComposite && (
                    <div className="flex items-center gap-3 mt-1.5">
                      {hasDataset && (
                        <div className="flex items-center gap-1 text-[10px] text-ok-text">
                          <CursorPointer01Icon className="h-3 w-3" />
                          <span>Custom cursor</span>
                        </div>
                      )}
                      {hasKeyframes && (
                        <div className="flex items-center gap-1 text-[10px] text-text-2">
                          <ZoomInAreaIcon className="h-3 w-3" />
                          <span>{effectiveZoomEventCount} zoom events</span>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>

              {/* Camera & Audio toggles */}
              <div className="screenrec-export-toggles grid grid-cols-2 gap-2 mb-4">
                {/* Include Camera */}
                <div className={cn(
                  "screenrec-export-toggle flex items-center gap-2.5 p-3 rounded-xl border transition-colors",
                  includeCamera && hasCamera
                    ? "is-enabled bg-accent-soft border-accent-line"
                    : "bg-secondary/20 border-border/30"
                )}>
                  <Switch
                    checked={includeCamera && hasCamera}
                    onCheckedChange={(v) => setIncludeCamera(v)}
                    disabled={!hasCamera}
                    className="scale-90 shrink-0"
                  />
                  <div className="min-w-0">
                    <div className="flex items-center gap-1">
                      <Camera01Icon className="h-3 w-3 text-accent-text shrink-0" />
                      <Label className="text-xs font-semibold">Camera</Label>
                    </div>
                    <p className="text-[10px] text-muted-foreground mt-0.5 leading-tight">
                      {hasCamera ? "Include cam overlay" : "No cam recorded"}
                    </p>
                  </div>
                </div>

                {/* Include Audio */}
                <div className={cn(
                  "screenrec-export-toggle flex items-center gap-2.5 p-3 rounded-xl border transition-colors",
                  includeAudio
                    ? "is-enabled bg-ok-bg border-ok-line"
                    : "bg-secondary/20 border-border/30"
                )}>
                  <Switch
                    checked={includeAudio}
                    onCheckedChange={(v) => setIncludeAudio(v)}
                    className="scale-90 shrink-0"
                  />
                  <div className="min-w-0">
                    <div className="flex items-center gap-1">
                      {includeAudio
                        ? <VolumeHighIcon className="h-3 w-3 text-ok-text shrink-0" />
                        : <VolumeMute01Icon className="h-3 w-3 text-muted-foreground shrink-0" />
                      }
                      <Label className="text-xs font-semibold">Audio</Label>
                    </div>
                    <p className="text-[10px] text-muted-foreground mt-0.5 leading-tight">
                      {includeAudio ? "Include audio track" : "Mute export"}
                    </p>
                  </div>
                </div>
              </div>

              {/* Resolution picker */}
              <div className="mb-4">
                <div className="flex items-center gap-2 mb-2">
                  <ComputerIcon className="h-3.5 w-3.5 text-text-2" />
                  <Label className="text-xs font-semibold">Output Resolution</Label>
                </div>
                <div className="grid grid-cols-4 gap-2">
                  {(Object.keys(RESOLUTION_PRESETS) as ResolutionPreset[]).map((preset) => {
                    const info = RESOLUTION_PRESETS[preset];
                    const active = resolution === preset;
                    return (
                      <button
                        key={preset}
                        onClick={() => setResolution(preset)}
                        className={cn(
                          "screenrec-export-choice",
                          "flex flex-col items-center gap-1 py-2.5 px-1 rounded-xl border text-xs font-medium transition-all",
                          active
                            ? "is-selected bg-accent-soft border-accent-line text-accent-text"
                            : "border-border/40 text-muted-foreground hover:border-border hover:text-foreground"
                        )}
                      >
                        <span className={cn(
                          "text-[9px] px-1.5 py-0.5 rounded font-bold",
                          active ? "bg-accent-soft-2 text-accent-text" : "bg-secondary/60 text-muted-foreground"
                        )}>
                          {info.badge}
                        </span>
                        <span>{info.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Speed picker */}
              <div className="mb-4">
                <div className="flex items-center gap-2 mb-2">
                  <ZapIcon className="h-3.5 w-3.5 text-accent-text" />
                  <Label className="text-xs font-semibold">Playback Speed</Label>
                  {speed !== "1x" && (
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-accent-soft-2 text-accent-text border border-accent-line">
                      {SPEED_PRESETS[speed].desc}
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-5 gap-2">
                  {(Object.keys(SPEED_PRESETS) as SpeedPreset[]).map((preset) => {
                    const info = SPEED_PRESETS[preset];
                    const active = speed === preset;
                    return (
                      <button
                        key={preset}
                        onClick={() => setSpeed(preset)}
                        className={cn(
                          "screenrec-export-choice",
                          "py-2 rounded-xl border text-xs font-bold transition-all",
                          active
                            ? "is-selected bg-accent-soft border-accent-line text-accent-text"
                            : "border-border/40 text-muted-foreground hover:border-border hover:text-foreground"
                        )}
                      >
                        {info.label}
                      </button>
                    );
                  })}
                </div>
                {speed !== "1x" && (
                  <p className="text-[10px] text-accent-text/70 mt-1.5">
                    ⚠ Speed changes require frame-by-frame re-rendering and may take a moment.
                  </p>
                )}
              </div>

              {/* Quality picker — FFmpeg CRF settings */}
              {shouldCompositeExport && (
                <div className="mb-4">
                  <div className="flex items-center gap-2 mb-2">
                    <Film01Icon className="h-3.5 w-3.5 text-accent-text" />
                    <Label className="text-xs font-semibold">Export Quality</Label>
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-accent-soft text-accent-text border border-accent-line">
                      libx264 MP4
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    {(Object.keys(QUALITY_PRESETS) as QualityPreset[]).map((q) => {
                      const info = QUALITY_PRESETS[q];
                      const active = quality === q;
                      return (
                        <button
                          key={q}
                          onClick={() => setQuality(q)}
                          className={cn(
                            "screenrec-export-choice",
                            "flex flex-col items-center gap-1 py-2.5 px-1 rounded-xl border text-xs font-medium transition-all",
                            active
                              ? "is-selected bg-accent-soft border-accent-line text-accent-text"
                              : "border-border/40 text-muted-foreground hover:border-border hover:text-foreground"
                          )}
                        >
                          <span className={cn("font-bold text-xs", active ? "text-accent-text" : info.color)}>
                            {info.label}
                          </span>
                          <span className={cn("text-[9px] px-1.5 py-0.5 rounded font-mono", active ? "bg-accent-soft-2 text-accent-text" : "bg-secondary/60 text-muted-foreground")}>
                            {info.crf}
                          </span>
                          <span className="text-[9px] text-center leading-tight opacity-70">{info.desc}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Frame rate picker */}
              {shouldCompositeExport && isElectronEnv && (
                <div className="mb-4">
                  <div className="flex items-center gap-2 mb-2">
                    <Label className="text-xs font-semibold">Frame rate</Label>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    {([30, 60] as const).map((rate) => {
                      const active = exportFps === rate;
                      return (
                        <button
                          key={rate}
                          onClick={() => setExportFps(rate)}
                          className={cn(
                            "screenrec-export-choice",
                            "flex items-center justify-center py-2 px-1 rounded-xl border text-xs font-medium transition-all",
                            active
                              ? "is-selected bg-accent-soft border-accent-line text-accent-text"
                              : "border-border/40 text-muted-foreground hover:border-border hover:text-foreground"
                          )}
                        >
                          {rate} fps
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Format picker */}
              <div className="mb-4">
                <div className="flex items-center gap-2 mb-2">
                  <Label className="text-xs font-semibold">Format</Label>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {(Object.keys(FORMAT_INFO) as Format[]).map((fmt) => {
                    const info = FORMAT_INFO[fmt];
                    const active = selectedFormat === fmt;
                    const locked = shouldCompositeExport && fmt !== "mp4";
                    return (
                      <button
                        key={fmt}
                        onClick={() => !locked && setSelectedFormat(fmt)}
                        disabled={locked}
                        className={cn(
                          "screenrec-export-choice relative flex flex-col items-start gap-1.5 p-3 rounded-xl border transition-all duration-200 text-left overflow-hidden",
                          locked
                            ? "opacity-45 cursor-not-allowed border-border/20"
                            : active
                            ? "is-selected border-primary/60 bg-primary/5"
                            : "border-border/50 bg-secondary/20 hover:border-border hover:bg-secondary/40"
                        )}
                      >
                        <div className="relative flex items-center justify-between w-full">
                          <div className="flex items-center gap-1.5 rounded-md border border-line-2 bg-surface-2 px-2 py-0.5 text-[11px] font-bold text-text-2 shadow-sm">
                            {info.label}
                          </div>
                          {active && !locked && <CheckmarkCircle02Icon className="h-3.5 w-3.5 text-primary" />}
                        </div>
                        <p className="relative text-[10px] text-muted-foreground leading-relaxed">
                          {info.desc}
                        </p>
                      </button>
                    );
                  })}
                </div>
                {shouldCompositeExport && (
                  <p className="screenrec-export-format-note">With the cursor drawn in, export is MP4 only.</p>
                )}
              </div>

              {/* Summary bar */}
              <div className="flex items-center gap-3 p-3 rounded-xl bg-secondary/20 border border-border/30 mb-4 text-xs text-muted-foreground">
                <div className="h-8 w-8 rounded-lg bg-secondary/40 flex items-center justify-center shrink-0">
                  <Film01Icon className="h-4 w-4" />
                </div>
                <div className="flex-1">
                  <p className="font-medium text-text">{recordingName}</p>
                  <p className="mt-0.5">
                    {duration} · {RESOLUTION_PRESETS[resolution].label} · {speed} speed ·{" "}
                    {shouldCompositeExport ? `${QUALITY_PRESETS[quality].label} quality · MP4` : `.${FORMAT_INFO[selectedFormat].ext}`}
                  </p>
                </div>
              </div>

              {/* Status spinner (simple, no progress yet) */}
              {exporting && !progress && speedProgress === null && statusText && (
                <div className="flex items-center gap-2 mb-3 text-xs text-muted-foreground">
                  <Loading01Icon className="h-3.5 w-3.5 animate-spin shrink-0" />
                  <span>{statusText}</span>
                </div>
              )}

              {/* Error */}
              {error && (
                <div className="flex items-center gap-2 p-3 rounded-lg bg-accent-soft border border-accent-line text-accent-text text-xs mb-4">
                  <AlertCircleIcon className="h-3.5 w-3.5 shrink-0" />
                  <span>{error}</span>
                </div>
              )}

              {/* Cloud Export */}
              {isElectronEnv && !exporting && !done && (
                <div className="mb-4">
                  <div className="flex items-center gap-2 mb-2">
                    <HardDriveIcon className="h-3.5 w-3.5 text-text-2" />
                    <Label className="text-xs font-semibold">Cloud Export</Label>
                  </div>
                  <CloudProviderCard
                    providerName="Google Drive"
                    providerIcon={
                      <svg className="h-5 w-5" viewBox="0 0 24 24" fill="currentColor">
                        <path d="M12 14.5l-5.5-3.2L1 14.5 6.5 21h11l5.5-6.5-5.5-3.2zM12 5.5l-5.5 3.2L1 5.5 6.5 2h11l5.5 3.5-5.5 3.2z" />
                      </svg>
                    }
                    status={driveStatus}
                    accountEmail={driveEmail}
                    lastError={driveError}
                    onConnect={connect}
                    onDisconnect={disconnect}
                  />
                </div>
              )}

              {/* Cloud Upload in done state */}
              {isElectronEnv && done && driveStatus === "connected" && savedPath && !driveResult && (
                <div className="mb-4">
                  <CloudProviderCard
                    providerName="Google Drive"
                    providerIcon={
                      <svg className="h-5 w-5" viewBox="0 0 24 24" fill="currentColor">
                        <path d="M12 14.5l-5.5-3.2L1 14.5 6.5 21h11l5.5-6.5-5.5-3.2zM12 5.5l-5.5 3.2L1 5.5 6.5 2h11l5.5 3.5-5.5 3.2z" />
                      </svg>
                    }
                    status={driveStatus}
                    accountEmail={driveEmail}
                    onConnect={connect}
                    onDisconnect={disconnect}
                    onUpload={async () => {
                      setShowUploadModal(true);
                      const result = await uploadFile(savedPath!, "Recording.mp4");
                      if (result) {
                        // result handled by store
                      }
                    }}
                  />
                </div>
              )}

              {/* Cloud upload result in done state */}
              {isElectronEnv && done && driveResult && (
                <div className="mb-4">
                  <CloudProviderCard
                    providerName="Google Drive"
                    providerIcon={
                      <svg className="h-5 w-5" viewBox="0 0 24 24" fill="currentColor">
                        <path d="M12 14.5l-5.5-3.2L1 14.5 6.5 21h11l5.5-6.5-5.5-3.2zM12 5.5l-5.5 3.2L1 5.5 6.5 2h11l5.5 3.5-5.5 3.2z" />
                      </svg>
                    }
                    status={driveStatus}
                    accountEmail={driveEmail}
                    uploadResult={driveResult}
                    onConnect={connect}
                    onDisconnect={disconnect}
                    onOpenInDrive={(fileId) => openInDrive(fileId)}
                    onCopyLink={(link) => {
                      navigator.clipboard.writeText(link).catch(() => {});
                      setCopiedLink(true);
                      setTimeout(() => setCopiedLink(false), 2000);
                    }}
                  />
                  {copiedLink && (
                    <div className="flex items-center gap-2 p-2 rounded-lg bg-ok-bg border border-ok-line text-ok-text text-[11px] mt-2">
                      <CheckmarkCircle01Icon className="h-3 w-3 shrink-0" />
                      Link copied to clipboard!
                    </div>
                  )}
                </div>
              )}

                  </div>
                </div>
              </div>

              <footer className="screenrec-export-footer">
                <div className="screenrec-export-footer-summary">
                  <span className="screenrec-export-footer-line">
                    <strong>{estimatedSizeLabel}</strong> · {RESOLUTION_PRESETS[resolution].label} · {speed}
                    {shouldCompositeExport ? ` · ${QUALITY_PRESETS[quality].label}` : ""}
                  </span>
                </div>
                <div className="screenrec-export-footer-actions">
                  {!done && (
                    <Button type="button" variant="outline" onClick={onClose} disabled={exporting} className="screenrec-export-cancel">
                      Cancel
                    </Button>
                  )}
              {/* Export / Cancel button */}
              {exporting ? (
                <Button
                  onClick={handleCancel}
                  variant="outline"
                  className="w-full h-11 gap-2 border-border/60 text-muted-foreground opacity-50 cursor-not-allowed"
                  disabled
                >
                  <Loading01Icon className="h-4 w-4 animate-spin" />
                  {cancelling ? "Cancelling…" : "Exporting…"}
                </Button>
              ) : done ? (
                <div className="flex items-center justify-center gap-2 p-3 rounded-xl bg-ok-bg border border-ok-line text-ok-text text-sm font-medium">
                  <CheckmarkCircle02Icon className="h-4 w-4 shrink-0" />
                  Export completed successfully!
                </div>
              ) : exportQueueBusy ? (
                // Exports already running: this one waits its turn instead of
                // competing with them for the CPU.
                <Button
                  onClick={() => void handleQueueExport()}
                  disabled={!recordedBlob && !recordedVideoUrl}
                  className="screenrec-export-submit h-11 gap-2 font-semibold"
                  title="Other exports are running. This one starts when they finish."
                >
                  <Download01Icon className="h-4 w-4" />
                  Add to queue
                </Button>
              ) : (
                <>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => void handleQueueExport()}
                    disabled={!recordedBlob && !recordedVideoUrl}
                    className="screenrec-export-cancel screenrec-export-queue"
                    title="Line up several exports. They run one after another while you keep editing."
                  >
                    Add to queue
                  </Button>
                  <Button
                    onClick={handleExport}
                    disabled={!recordedBlob && !recordedVideoUrl}
                    className="screenrec-export-submit h-11 gap-2 font-semibold"
                  >
                    <Download01Icon className="h-4 w-4" />
                    {`Export ${FORMAT_INFO[selectedFormat].label}`}
                  </Button>
                </>
              )}

              <p className="text-center text-[10px] text-muted-foreground/60 mt-3">
                {shouldCompositeExport
                  ? "Frame-accurate render · single-buffer pipeline · veryfast H.264 · cursor + zoom baked in"
                  : isElectronEnv
                  ? "A save dialog will open to choose the export location"
                  : "File will be saved to your Downloads folder"}
              </p>
            </div>
              </footer>
            </div>
          </motion.div>
        </motion.div>
      )}
      </AnimatePresence>

      {/* ── Full-screen Export Progress Overlay ── */}
      <AnimatePresence>
        {exporting && !done && !isProgressHidden && (
          <motion.div
            key="export-overlay"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.25 }}
            className="screenrec-export-state-overlay fixed inset-0 z-[70] flex items-center justify-center"
            role="dialog"
            aria-modal="true"
            aria-labelledby="screenrec-export-progress-title"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.94, y: 18 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 12 }}
              transition={{ type: "spring", stiffness: 340, damping: 30 }}
              className="screenrec-export-state-card screenrec-export-progress-card"
            >
              <div className="screenrec-export-state-preview">
                {recordedVideoUrl ? (
                  <video src={recordedVideoUrl} muted autoPlay loop playsInline aria-label="Recording preview while exporting" />
                ) : (
                  <div className="screenrec-export-preview-unavailable">Preparing recording preview</div>
                )}
                {progress && (
                  <span className="screenrec-export-frame-count">
                    {progress.ffmpegFrame !== undefined
                      ? `Frame ${progress.ffmpegFrame.toLocaleString()} / ${progress.totalFrames.toLocaleString()}`
                      : "Preparing frames"}
                  </span>
                )}
                <span className="screenrec-export-preview-scrim" style={{ left: `${progressPercent}%`, width: `${100 - progressPercent}%` }} aria-hidden="true" />
                <span className="screenrec-export-preview-sweep" style={{ left: `${progressPercent}%` }} aria-hidden="true" />
              </div>

              <div className="screenrec-export-progress-heading">
                <div>
                  <p id="screenrec-export-progress-title" className="screenrec-export-state-title">
                    {cancelling ? "Cancelling export" : speedProgress !== null ? `Applying ${speed} speed` : "Exporting video"}
                  </p>
                  <p className="screenrec-export-state-subtitle">
                    {speedProgress !== null
                      ? "Re-encoding the recording at the selected playback speed"
                      : shouldCompositeExport
                        ? "Rendering the recording with its cursor, zoom and camera layers"
                        : "Preparing the recording for export"}
                  </p>
                </div>
                <div className="screenrec-export-progress-percent">
                  <strong>{hasFFmpegProgress ? `${progressPercent.toFixed(0)}%` : "Preparing"}</strong>
                  {progressEtaMs && progressEtaMs > 1000 ? (
                    <span>About {Math.ceil(progressEtaMs / 1000)} s left</span>
                  ) : <span>{cancelling ? "Please wait" : "In progress"}</span>}
                </div>
              </div>

              <div
                className="screenrec-export-progress-track"
                role="progressbar"
                aria-label="Export progress"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={hasFFmpegProgress ? progressPercent : undefined}
              >
                <motion.span
                  animate={{ width: `${progressPercent}%` }}
                  transition={{ duration: 0.25, ease: "easeOut" }}
                  style={{ minWidth: progressPercent > 0 ? 4 : 0 }}
                />
              </div>

              <div className="screenrec-export-progress-steps" aria-live="polite">
                {[
                  { title: "Preparing frames", detail: "Loading the recording and export settings" },
                  {
                    title: shouldCompositeExport ? "Drawing cursor and zooms" : "Preparing video frames",
                    detail: shouldCompositeExport
                      ? `${effectiveZoomEventCount} zooms · ${cursorMustBeComposited ? "cursor required" : "cursor and effects included"}`
                      : "Rendering frames at the selected resolution",
                  },
                  {
                    title: "Encoding with FFmpeg",
                    detail: progress?.speed && progress.outTimeMs !== undefined
                      ? `${progress.speed.toFixed(2)}× · ${(progress.outTimeMs / 1000).toFixed(1)} s encoded`
                      : `${QUALITY_PRESETS[quality].crf} · H.264`,
                  },
                  { title: "Saving file", detail: isWritingExport ? "Writing the exported file" : "Waiting for the finished video" },
                ].map((step, index) => {
                  const complete = exportStepComplete(index);
                  const active = exportStepActive(index);
                  return (
                    <div className={`screenrec-export-step${complete ? " is-complete" : ""}${active ? " is-active" : ""}`} key={step.title}>
                      <span className="screenrec-export-step-mark" aria-hidden="true">
                        {complete ? <span className="screenrec-export-step-check">✓</span> : active ? <span className="screenrec-export-step-spinner" /> : <i />}
                      </span>
                      <span className="screenrec-export-step-copy">
                        <strong>{step.title}</strong>
                        <small>{step.detail}</small>
                      </span>
                    </div>
                  );
                })}
              </div>

              <footer className="screenrec-export-state-footer">
                <span>{cancelling ? "Stopping the current export…" : "Export keeps running while you return to the editor."}</span>
                <Button type="button" variant="ghost" onClick={() => { setIsProgressHidden(true); onClose(); }} disabled={cancelling} className="screenrec-export-hide-button">
                  Hide
                </Button>
                <Button type="button" variant="outline" onClick={handleCancel} disabled={cancelling} className="screenrec-export-state-secondary">
                  {cancelling ? "Cancelling…" : "Cancel export"}
                </Button>
              </footer>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {exporting && !done && isProgressHidden && (
          <motion.button
            type="button"
            className="screenrec-export-progress-chip"
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            onClick={() => setIsProgressHidden(false)}
            aria-label={hasFFmpegProgress ? `Show export progress, ${progressPercent.toFixed(0)} percent complete` : "Show export progress, preparing frames"}
          >
            <Loading01Icon className="h-3.5 w-3.5 animate-spin" />
            <span>{hasFFmpegProgress ? `Exporting ${progressPercent.toFixed(0)}%` : "Preparing export"}</span>
            <span className="screenrec-export-chip-track"><i style={{ width: `${progressPercent}%` }} /></span>
          </motion.button>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {done && (
          <motion.div
            key="export-done-overlay"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.25 }}
            className="screenrec-export-state-overlay fixed inset-0 z-[70] flex items-center justify-center"
            role="dialog"
            aria-modal="true"
            aria-labelledby="screenrec-export-complete-title"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.94, y: 18 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 12 }}
              transition={{ type: "spring", stiffness: 340, damping: 30 }}
              className="screenrec-export-state-card screenrec-export-complete-card"
            >
              <div className="screenrec-export-state-preview screenrec-export-complete-preview">
                {recordedVideoUrl ? (
                  <video src={recordedVideoUrl} muted autoPlay loop playsInline aria-label="Recording preview" />
                ) : (
                  <div className="screenrec-export-preview-unavailable">Preview unavailable</div>
                )}
                {duration !== "—" && <span className="screenrec-export-duration-chip">{duration}</span>}
              </div>

              <div className="screenrec-export-complete-heading">
                <span className="screenrec-export-success-mark"><CheckmarkCircle02Icon /></span>
                <div>
                  <h2 id="screenrec-export-complete-title">Export complete</h2>
                  <p>Your video is ready to share.</p>
                </div>
              </div>

              <div className="screenrec-export-file-card">
                <span className="screenrec-export-file-icon"><Film01Icon /></span>
                <div className="screenrec-export-file-copy">
                  <strong title={savedFileName ?? undefined}>{savedFileName ?? "Exported video"}</strong>
                  <small>
                    {savedFileSize !== null ? `${(savedFileSize / (1024 * 1024)).toFixed(1)} MB` : null}
                    {savedFileSize !== null && duration !== "—" ? " · " : ""}
                    {duration !== "—" ? duration : null}
                    {(savedFileSize !== null || duration !== "—") ? " · " : ""}
                    {shouldCompositeExport ? RESOLUTION_PRESETS[resolution].label : "Original resolution"}
                  </small>
                  <small className="screenrec-export-file-details">
                    {savedFileSize !== null ? `${(savedFileSize / (1024 * 1024)).toFixed(2)} MB` : "Size unavailable"}
                    {" · "}{formatDurationMs(savedOutput.durationMs)}
                  </small>
                </div>
                {savedPath && (
                  <Button
                    type="button"
                    variant="outline"
                    className="screenrec-export-copy-path"
                    onClick={() => { void navigator.clipboard?.writeText(savedPath); }}
                  >
                    <Copy01Icon />
                    Copy path
                  </Button>
                )}
              </div>

              <div className="screenrec-export-complete-metrics">
                <div><span>Resolution</span><strong>{savedOutput.width && savedOutput.height ? `${savedOutput.width} × ${savedOutput.height}` : "—"}</strong></div>
                <div><span>Codec</span><strong>{savedOutput.codec ?? "—"}</strong></div>
                <div><span>Took</span><strong>{savedOutput.elapsedMs !== null ? `${(savedOutput.elapsedMs / 1000).toFixed(1)} s` : "—"}</strong></div>
                <div>
                  <span>Speed</span>
                  <strong>
                    {savedOutput.elapsedMs && savedOutput.durationMs
                      ? `${(savedOutput.durationMs / savedOutput.elapsedMs).toFixed(1)}× real time`
                      : "—"}
                  </strong>
                </div>
              </div>

              <footer className="screenrec-export-state-footer screenrec-export-complete-footer">
                <Button type="button" variant="ghost" onClick={closeCompletedExport} className="screenrec-export-back-button">Back to editor</Button>
                {savedPath && isElectronEnv && (
                  <Button
                    type="button"
                    variant="default"
                    className="screenrec-export-open-button"
                    onClick={() => {
                      const bridge = (window as unknown as { electronBridge: { openFile(path: string): Promise<void> } }).electronBridge;
                      void bridge.openFile(savedPath);
                    }}
                  >
                    <SquareArrowDiagonal01Icon />
                    Open video
                  </Button>
                )}
                {savedPath && isElectronEnv && (
                  <Button
                    type="button"
                    variant="outline"
                    className="screenrec-export-state-secondary"
                    onClick={() => {
                      const bridge = (window as unknown as { electronBridge: { showInFolder(path: string): Promise<void> } }).electronBridge;
                      void bridge.showInFolder(savedPath);
                    }}
                  >
                    Show in folder
                  </Button>
                )}
              </footer>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
      <UploadProgressModal
        open={showUploadModal || driveUploading || !!driveResult || !!driveUploadError}
        fileName="Recording.mp4"
        providerName="Google Drive"
        progress={uploadProgress}
        result={driveResult}
        error={driveUploadError}
        isUploading={driveUploading}
        onCancel={() => {
          cancelUpload();
        }}
        onClose={() => {
          setShowUploadModal(false);
        }}
        onOpenInDrive={() => {
          if (driveResult) openInDrive(driveResult.fileId);
        }}
        onCopyLink={(link) => {
          navigator.clipboard.writeText(link).catch(() => {});
        }}
      />
    </>
  );
};

export default ExportModal;
