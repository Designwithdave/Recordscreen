import React, { useState, useRef, useCallback } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Download01Icon, Cancel01Icon, Film01Icon, FilmRoll01Icon, CheckmarkCircle02Icon, Loading01Icon, CursorPointer01Icon, ZoomInAreaIcon, AlertCircleIcon, ComputerIcon, ZapIcon, Camera01Icon, VolumeHighIcon, VolumeMute01Icon, HardDriveIcon, Copy01Icon, SquareArrowDiagonal01Icon, CheckmarkCircle01Icon, AiImageIcon, GlobeIcon, YoutubeIcon, DiscordIcon, Gif01Icon, ArchiveIcon, TeacherIcon } from "hugeicons-react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import type { CursorDataset } from "@/lib/nativeBridge";
import { generateZoomKeyframes, type ZoomKeyframe } from "@/lib/zoomKeyframes";
import type { EditorSceneConfig } from "@/lib/editorScene";
import { renderShaderToBitmap } from "@/lib/shaderSnapshot";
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
import {
  generateCameraMotionKeyframes,
  DEFAULT_CAMERA_MOTION_CONFIG,
  type CameraMotionKeyframe,
} from "@/features/editor/camera/cameraMotionTypes";
import type { DeveloperSessionData } from "@/developer/types";
import { IssueReportGenerator } from "@/developer/IssueReportGenerator";
import { Bug, FileText, FileJson, FileDown } from "lucide-react";
import {
  CAMERA_CLIP_ID,
  SCREEN_CLIP_ID,
  getClipById,
  timelineKeyframesToCameraKeyframes,
  timelineKeyframesToZoomKeyframes,
  type TimelineState,
} from "@/lib/timelineState";
import { CursorSmoothingEngine } from "@/motion/CursorSmoothingEngine";
import { useGoogleDrive } from "@/hooks/useGoogleDrive";
import { CloudProviderCard } from "@/components/export/CloudProviderCard";
import { UploadProgressModal } from "@/components/export/UploadProgressModal";

import type { PresentationObject } from "@/presentation/types";

interface ExportModalProps {
  open: boolean;
  onClose: () => void;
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
  /** Cursor magnification settings from the editor cursor panel. */
  cursorSettings?: CursorSettings;
  /** Cursor source mode — system or theme */
  cursorSourceMode?: CursorSourceMode;
  /** Selected cursor pack ID (when using theme mode) */
  cursorPackId?: string | null;
  isDeveloperMode?: boolean;
  developerData?: DeveloperSessionData | null;
  /** Camera motion keyframes for auto-focus cursor tracking during export */
  cameraMotionKeyframes?: CameraMotionKeyframe[];
  /** Presentation objects to composite over the video during export */
  presentationObjects?: PresentationObject[];
}

type Format = "mp4" | "mov" | "webm";
type ResolutionPreset = "720p" | "1080p" | "4K" | "original";
type SpeedPreset = "0.5x" | "0.75x" | "1x" | "1.5x" | "2x";
type QualityPreset = FFmpegQualityPreset;

const FORMAT_INFO: Record<Format, { label: string; ext: string; desc: string; color: string }> = {
  mp4: {
    label: "MP4",
    ext: "mp4",
    desc: "Best compatibility · H.264 · Universal playback",
    color: "from-blue-500 to-cyan-500",
  },
  mov: {
    label: "MOV",
    ext: "mov",
    desc: "Apple QuickTime · ProRes ready · macOS / iOS",
    color: "from-lime-500 to-pink-500",
  },
  webm: {
    label: "WebM",
    ext: "webm",
    desc: "Web optimized · VP9 · Smaller file size",
    color: "from-green-500 to-teal-500",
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
  high:   { label: "High",   crf: "CRF 18", desc: "Excellent quality · veryfast",  color: "text-green-400" },
  medium: { label: "Medium", crf: "CRF 22", desc: "Balanced · veryfast",            color: "text-blue-400" },
  low:    { label: "Fast",   crf: "CRF 26", desc: "Smaller file · ultrafast",       color: "text-amber-400" },
};

// ── Purpose-based export presets ───────────────────────────────────────────
type ExportPresetId = "youtube" | "discord" | "lossless" | "gif" | "tutorial" | "archive" | "custom";

type ExportPreset = {
  id: ExportPresetId;
  label: string;
  shortLabel: string;
  icon: React.ElementType;
  description: string;
  resolution: ResolutionPreset;
  format: Format;
  quality: QualityPreset;
  speed: SpeedPreset;
  /** Whether the preset requests compositing when available */
  wantsComposite: boolean;
  /** Estimated bitrate in Mbps (used for the file-size estimator) */
  bitrateMbps: number;
  /** Color accents for the card */
  color: string;
  bg: string;
  border: string;
};

const EXPORT_PRESETS: ExportPreset[] = [
  {
    id: "youtube",
    label: "YouTube",
    shortLabel: "YouTube",
    icon: YoutubeIcon,
    description: "1080p · H.264 · universal playback",
    resolution: "1080p",
    format: "mp4",
    quality: "high",
    speed: "1x",
    wantsComposite: true,
    bitrateMbps: 8,
    color: "text-red-400",
    bg: "bg-red-500/8",
    border: "border-red-500/25",
  },
  {
    id: "discord",
    label: "Discord / Slack",
    shortLabel: "Discord",
    icon: DiscordIcon,
    description: "720p · smaller file · chat-friendly",
    resolution: "720p",
    format: "mp4",
    quality: "medium",
    speed: "1x",
    wantsComposite: true,
    bitrateMbps: 4,
    color: "text-indigo-400",
    bg: "bg-indigo-500/8",
    border: "border-indigo-500/25",
  },
  {
    id: "lossless",
    label: "Lossless Archive",
    shortLabel: "Lossless",
    icon: FilmRoll01Icon,
    description: "Source resolution · max quality · large file",
    resolution: "original",
    format: "mp4",
    quality: "high",
    speed: "1x",
    wantsComposite: true,
    bitrateMbps: 16,
    color: "text-emerald-400",
    bg: "bg-emerald-500/8",
    border: "border-emerald-500/25",
  },
  {
    id: "gif",
    label: "GIF",
    shortLabel: "GIF",
    icon: Gif01Icon,
    description: "480p · short clip · auto loop (MP4/WebM fallback)",
    resolution: "720p",
    format: "webm",
    quality: "low",
    speed: "1x",
    wantsComposite: false,
    bitrateMbps: 2,
    color: "text-pink-400",
    bg: "bg-pink-500/8",
    border: "border-pink-500/25",
  },
  {
    id: "tutorial",
    label: "Tutorial",
    shortLabel: "Tutorial",
    icon: TeacherIcon,
    description: "1080p · cursor + halo baked in · smart zoom",
    resolution: "1080p",
    format: "mp4",
    quality: "high",
    speed: "1x",
    wantsComposite: true,
    bitrateMbps: 8,
    color: "text-amber-400",
    bg: "bg-amber-500/8",
    border: "border-amber-500/25",
  },
  {
    id: "archive",
    label: "4K Archive",
    shortLabel: "4K Archive",
    icon: ArchiveIcon,
    description: "4K · H.264 · future-proof master",
    resolution: "4K",
    format: "mp4",
    quality: "high",
    speed: "1x",
    wantsComposite: true,
    bitrateMbps: 24,
    color: "text-cyan-400",
    bg: "bg-cyan-500/8",
    border: "border-cyan-500/25",
  },
];

function formatFileSize(bytes: number): string {
  if (bytes <= 0 || !Number.isFinite(bytes)) return "—";
  const units = ["B", "KB", "MB", "GB"];
  let i = 0;
  let size = bytes;
  while (size >= 1024 && i < units.length - 1) {
    size /= 1024;
    i++;
  }
  return `${size.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

/** Parse a duration string like "00:01:23" or "01:23" into seconds. */
function parseDurationString(value: string | undefined): number | null {
  if (!value) return null;
  const parts = value.split(":").map((p) => parseFloat(p));
  if (parts.some((p) => Number.isNaN(p))) return null;
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 1) return parts[0];
  return null;
}

/** Estimate final export size from video duration, resolution, bitrate and audio. */
function estimateExportSize(
  seconds: number,
  resolution: ResolutionPreset,
  bitrateMbps: number,
  hasAudio: boolean,
  isComposite: boolean
): number {
  if (!Number.isFinite(seconds) || seconds <= 0) return 0;
  const resInfo = RESOLUTION_PRESETS[resolution];
  const width = resInfo.width > 0 ? resInfo.width : 1920;
  const height = resInfo.height > 0 ? resInfo.height : 1080;
  // Composite exports scale bitrate roughly with pixel count.
  const pixelFactor = isComposite ? (width * height) / (1920 * 1080) : 1;
  const safeBitrate = Math.max(0.5, bitrateMbps) * pixelFactor;
  const audioKbps = hasAudio ? 128 : 0;
  const totalBytes = (safeBitrate * 1024 * 1024 / 8) * seconds + (audioKbps * 1024 / 8) * seconds;
  return totalBytes;
}

function getPresetById(id: ExportPresetId | null): ExportPreset | undefined {
  return EXPORT_PRESETS.find((p) => p.id === id);
}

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

const ExportModal = ({
  open,
  onClose,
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
  cursorSettings,
  cursorSourceMode,
  cursorPackId,
  isDeveloperMode = false,
  developerData,
  cameraMotionKeyframes,
  presentationObjects,
}: ExportModalProps) => {
  const [selectedFormat, setSelectedFormat] = useState<Format>("mp4");
  const [resolution, setResolution] = useState<ResolutionPreset>("1080p");
  const [speed, setSpeed] = useState<SpeedPreset>("1x");
  const [quality, setQuality] = useState<QualityPreset>("high");
  const [compositeExport, setCompositeExport] = useState(true);
  const [activePreset, setActivePreset] = useState<ExportPresetId>("youtube");
  // Camera + Audio toggles
  const [includeCamera, setIncludeCamera] = useState(hasCamera);
  const [includeAudio, setIncludeAudio] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [done, setDone] = useState(false);
  const [savedPath, setSavedPath] = useState<string | null>(null);
  const [progress, setProgress] = useState<ExportProgress | null>(null);
  const [speedProgress, setSpeedProgress] = useState<number | null>(null);
  const [statusText, setStatusText] = useState("");
  const [error, setError] = useState<string | null>(null);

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
  const handleGenerateBugReport = async (format: "html" | "json" | "md" = "html") => {
    if (!developerData || !recordedVideoUrl) return;
    const generator = new IssueReportGenerator();
    const report = generator.generateReport(developerData, recordedVideoUrl, recordedBlob);

    let content: string;
    let mimeType: string;
    let extension: string;

    switch (format) {
      case "json":
        content = generator.exportToJSON(report);
        mimeType = "application/json";
        extension = "json";
        break;
      case "md":
        content = generator.exportToMarkdown(report);
        mimeType = "text/markdown";
        extension = "md";
        break;
      default:
        content = generator.exportToHTML(report);
        mimeType = "text/html";
        extension = "html";
    }

    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `issue-report-${Date.now()}.${extension}`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const abortRef = useRef<AbortController | null>(null);

  const currentPreset = React.useMemo(() => getPresetById(activePreset), [activePreset]);

  const applyPreset = useCallback((id: ExportPresetId) => {
    setActivePreset(id);
    if (id === "custom") return;
    const preset = getPresetById(id);
    if (!preset) return;
    setResolution(preset.resolution);
    setSelectedFormat(preset.format);
    setQuality(preset.quality);
    setSpeed(preset.speed);
    setCompositeExport(preset.wantsComposite);
  }, []);

  const screenClip = timelineState ? getClipById(timelineState, SCREEN_CLIP_ID) : undefined;
  const cameraClip = timelineState ? getClipById(timelineState, CAMERA_CLIP_ID) : undefined;
  const timelineZoomKeyframes = screenClip
    ? timelineKeyframesToZoomKeyframes(screenClip.keyframes)
    : [];
  const timelineCameraKeyframes = cameraClip
    ? timelineKeyframesToCameraKeyframes(cameraClip.keyframes)
    : [];
  const generatedZoomKeyframes = React.useMemo(() => {
    if (!cursorDataset || cursorDataset.samples.length <= 0) {
      return [];
    }

    const normalizedDataset = normalizeCursorDatasetDuration(cursorDataset);
    return generateZoomKeyframes(normalizedDataset);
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
  const effectiveCameraKeyframes = pickPreferredCameraKeyframes(
    timelineCameraKeyframes,
    cameraKeyframes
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
  const hasRecording = !!(recordedBlob || recordedVideoUrl);
  const speedMultiplier = SPEED_PRESETS[speed].multiplier;

  const estimatedSizeBytes = React.useMemo(() => {
    const effectiveComposite = compositeExport && canComposite;
    const baseSeconds = parseDurationString(duration) ?? 0;
    // Speed changes alter final duration.
    const seconds = baseSeconds / speedMultiplier;
    // Quality-based fallback bitrate (Mbps) when no purpose-built preset is active.
    const qualityBitrate = QUALITY_PRESETS[quality].crf.includes("18")
      ? 8
      : QUALITY_PRESETS[quality].crf.includes("22")
        ? 5
        : 3;
    const bitrate = currentPreset?.bitrateMbps ?? qualityBitrate;
    return estimateExportSize(seconds, resolution, bitrate, includeAudio, effectiveComposite);
  }, [compositeExport, canComposite, duration, speedMultiplier, currentPreset, quality, resolution, includeAudio]);

  // Preload FFmpeg.wasm in the background when the modal opens
  React.useEffect(() => {
    if (open) preloadFFmpeg();
  }, [open]);

  React.useEffect(() => {
    setIncludeCamera(hasCamera);
  }, [hasCamera, open]);

  // Use the imported isElectron() function — do NOT shadow it with a local variable
  const isElectronEnv = isElectron();

  /** Save a blob: native dialog in Electron, browser download in web. */
  const saveBlobToFile = async (blob: Blob, suggestedName: string): Promise<string | null> => {
    if (isElectronEnv) {
      const bridge = (window as unknown as {
        electronBridge: {
          selectExportPath(name: string): Promise<{ canceled: boolean; filePath?: string }>;
          saveToPath(filePath: string, buffer: ArrayBuffer): Promise<{ fileSizeBytes: number }>;
        };
      }).electronBridge;

      const { canceled, filePath } = await bridge.selectExportPath(suggestedName);
      if (canceled || !filePath) return null; // user cancelled

      setStatusText("Writing file…");
      const arrayBuffer = await blob.arrayBuffer();
      await bridge.saveToPath(filePath, arrayBuffer);
      return filePath;
    } else {
      // Browser fallback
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

  const handleExport = async () => {
    if (exporting) return;
    if (!recordedBlob && !recordedVideoUrl) return;
    const controller = new AbortController();
    abortRef.current = controller;

    setExporting(true);
    setCancelling(false);
    setError(null);
    setProgress(null);
    setSpeedProgress(null);
    setStatusText("Preparing…");

    try {
      const useEncoderSpeed =
        isElectronEnv && compositeExport && canComposite && speedMultiplier !== 1;
      let blobToProcess: Blob | null = recordedBlob;
      if (!blobToProcess && recordedVideoUrl) {
        const resp = await fetch(recordedVideoUrl, { signal: controller.signal });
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
        setStatusText(`Applying ${speed} speed…`);
        blobToProcess = await applySpeedToBlob(
          blobToProcess,
          speedMultiplier,
          (pct) => setSpeedProgress(pct),
          controller.signal,
          sourceDurationHint
        );
        setSpeedProgress(null);
      }

      // ── Step 2: Determine export dimensions ────────────────────────────────
      const resInfo = RESOLUTION_PRESETS[resolution];

      // ── Step 3: Composite export ─────────────────────────────────────────
      if (compositeExport && canComposite) {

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
        const zoomKeyframesForExport = useEncoderSpeed
          ? effectiveZoomKeyframes
          : rebaseZoomKeyframesForSpeed(
              effectiveZoomKeyframes,
              speedMultiplier
            );
        const cameraKeyframesForExport = useEncoderSpeed
          ? effectiveCameraKeyframes
          : rebaseCameraKeyframesForSpeed(
              effectiveCameraKeyframes,
              speedMultiplier
            );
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

        // Apply post-recording cursor path smoothing to the export dataset
        const smoothingStrength = cursorSettings?.smoothingStrength ?? 0;
        if (smoothingStrength > 0 && dataset.samples.length > 1) {
          const engine = new CursorSmoothingEngine();
          const rawPath = dataset.samples.map((s) => ({ t: s.t, x: s.x, y: s.y }));
          const result = engine.generateSmoothedPath(rawPath, {
            strength: smoothingStrength,
            adaptive: true,
          });
          const smoothedMap = new Map<number, { x: number; y: number }>();
          for (const p of result.smoothedPath) {
            smoothedMap.set(p.timestamp, { x: p.x, y: p.y });
          }
          const smoothedSamples = dataset.samples.map((s) => {
            const smoothed = smoothedMap.get(s.t);
            if (smoothed) {
              return { ...s, x: smoothed.x, y: smoothed.y };
            }
            return s;
          });
          dataset.samples = smoothedSamples;
        }

        let cameraBlobToProcess = cameraBlob;
        if (
          includeCamera &&
          speedMultiplier !== 1 &&
          !useEncoderSpeed &&
          !cameraBlobToProcess &&
          cameraVideoUrl
        ) {
          const cameraResponse = await fetch(cameraVideoUrl, {
            signal: controller.signal,
          });
          cameraBlobToProcess = await cameraResponse.blob();
        }
        if (includeCamera && cameraBlobToProcess && speedMultiplier !== 1 && !useEncoderSpeed) {
          setStatusText(`Applying ${speed} speed to camera…`);
          cameraBlobToProcess = await applySpeedToBlob(
            cameraBlobToProcess,
            speedMultiplier,
            (pct) => setSpeedProgress(pct),
            controller.signal,
            getMaxFiniteNumber(cameraClip?.end, sourceTimelineDuration) ?? sourceTimelineDuration
          );
          setSpeedProgress(null);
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

        // Pre-render the shader background at export resolution so the export
        // pipeline can draw it without running WebGL inside the worker.
        let shaderBackgroundImage: ImageBitmap | null = null;
        if (scene?.backgroundMode === "shader" && scene?.shaderConfig) {
          setStatusText("Preparing shader background…");
          try {
            const snapshot = await renderShaderToBitmap(scene.shaderConfig, {
              width: exportWidth,
              height: exportHeight,
              time: 0,
            });
            shaderBackgroundImage = snapshot.bitmap;
            if (snapshot.fallback) {
              console.warn(
                `[Export] Shader "${scene.shaderConfig.kind}" is not supported for export snapshots; falling back to background fill.`
              );
            }
          } catch (err) {
            console.warn("[Export] Failed to render shader snapshot:", err);
          }
        }

        if (isElectron()) {
          // ELECTRON: ALWAYS use native FFmpeg — never captureStream/MediaRecorder
          setStatusText("Encoding with native FFmpeg…");
          result = await exportWithFFmpeg(
            videoEl,
            dataset,
            zoomKeyframesForExport,
            {
              width:              exportWidth,
              height:             exportHeight,
              fps:                30,
              quality:            quality,
              cursorSizeFraction: 0.025,
              showClickRipple:    true,
              audioSourceBlob:    includeAudio
                ? (useEncoderSpeed ? (recordedBlob ?? blobToProcess) : blobToProcess)
                : null,
              onFFmpegLoad:       () => setStatusText("Loading encoder…"),
              scenePaddingPx:     scene?.cardPaddingPx ?? 0,
              backgroundFill:     scene?.backgroundFill,
              backgroundMode:     scene?.backgroundMode ?? "color",
              shaderConfig:       scene?.shaderConfig,
              shaderBackgroundImage,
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
              playbackRate:       useEncoderSpeed ? speedMultiplier : 1,
              cursorSettings,
              cursorPackId,
              cameraMotionKeyframes: effectiveCameraMotionKeyframes,
              presentationObjects,
              backgroundEffects: scene?.effects,
              glass: scene?.glass,
            },
            (p) => {
              setProgress(p);
              setStatusText(`Encoding… ${p.percentComplete.toFixed(0)}%`);
            },
            controller.signal
          );
        } else {
          // WEB: captureStream → MediaRecorder (WebM)
          setStatusText("Starting stream export…");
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
              shaderBackgroundImage,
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
              cursorSettings,
              cursorPackId,
              cameraMotionKeyframes: effectiveCameraMotionKeyframes,
              presentationObjects,
              backgroundEffects: scene?.effects,
              glass: scene?.glass,
              onProgress: (p) => {
                setProgress(p);
                setStatusText(`Rendering frames… ${p.percentComplete.toFixed(0)}%`);
              },
              signal: controller.signal,
            }
          );
        }

        if (tempCameraUrl) URL.revokeObjectURL(tempCameraUrl);
        URL.revokeObjectURL(blobUrl);
        shaderBackgroundImage?.close();

        const ts = new Date().toISOString().replace(/[:.]/g, "-").replace("T", "_").slice(0, 19);
        const ext = result.mimeType.includes("webm") ? "webm" : "mp4";
        const filename = `recording_${ts}_composited.${ext}`;
        const savedFilePath = await saveBlobToFile(result.blob, filename);
        if (savedFilePath === null) {
          setExporting(false);
          setProgress(null);
          setSpeedProgress(null);
          setStatusText("");
          return;
        }
        setSavedPath(typeof savedFilePath === "string" && savedFilePath.includes("/") ? savedFilePath : null);

      } else {
        // ── Simple export (raw video, no compositing) ─────────────────────
        setStatusText("Preparing…");
        const { blob: outBlob, filename } = prepareSimpleDownload(blobToProcess, selectedFormat);
        const savedFilePath = await saveBlobToFile(outBlob, filename);
        if (savedFilePath === null) {
          setExporting(false);
          setStatusText("");
          return;
        }
        setSavedPath(typeof savedFilePath === "string" && savedFilePath.includes("/") ? savedFilePath : null);
      }

      setDone(true);
      // Yield before state update to prevent UI freeze after large export
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));

      // Auto-close after 2.5s, but keep open if cloud export is available
      setTimeout(() => {
        // Only auto-close if no cloud provider is connected
        if (driveStatus !== "connected") {
          setDone(false);
          setSavedPath(null);
          setExporting(false);
          setProgress(null);
          setSpeedProgress(null);
          setStatusText("");
          onClose();
        }
      }, 2500);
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
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
      setCancelling(false);
    }
  };

  const handleCancel = () => {
    if (!abortRef.current || cancelling) return;
    setCancelling(true);
    setError(null);
    setStatusText("Cancelling…");
    abortRef.current.abort();
  };

  return (
    <>
      <AnimatePresence>
      {open && (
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
              className="relative w-full max-w-lg mx-4 bg-card border border-border/60 rounded-2xl shadow-2xl p-6 pointer-events-auto max-h-[90vh] overflow-y-auto"
              onClick={(e) => e.stopPropagation()}
            >
              {/* Close */}
              <button
                onClick={onClose}
                disabled={exporting}
                className="absolute top-4 right-4 h-7 w-7 rounded-lg flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-secondary/5 transition-colors disabled:opacity-40"
              >
                <Cancel01Icon className="h-4 w-4" />
              </button>

              {/* Header */}
              <div className="flex items-center gap-3 mb-5">
                <div className="h-10 w-10 rounded-xl bg-gradient-to-br from-lime-500 to-blue-600 flex items-center justify-center shadow-lg shadow-lime-500/30">
                  <Download01Icon className="h-5 w-5 text-foreground" />
                </div>
                <div>
                  <h2 className="font-bold text-base">Export Recording</h2>
                  <p className="text-xs text-muted-foreground mt-0.5">Format · Resolution · Speed</p>
                </div>
              </div>

              {/* Export Presets */}
              {!exporting && !done && (
                <div className="mb-5">
                  <div className="flex items-center gap-2 mb-2">
                    <ZapIcon className="h-3.5 w-3.5 text-lime-400" />
                    <Label className="text-xs font-semibold">Export Preset</Label>
                  </div>
                  <TooltipProvider delayDuration={150}>
                    <div className="grid grid-cols-3 gap-2">
                      {EXPORT_PRESETS.map((preset) => {
                        const active = activePreset === preset.id;
                        const Icon = preset.icon;
                        const isComposite = preset.wantsComposite && canComposite;
                        const est = estimateExportSize(
                          (parseDurationString(duration) ?? 0) / SPEED_PRESETS[preset.speed].multiplier,
                          preset.resolution,
                          preset.bitrateMbps,
                          includeAudio,
                          isComposite
                        );
                        return (
                          <Tooltip key={preset.id}>
                            <TooltipTrigger asChild>
                              <button
                                onClick={() => applyPreset(preset.id)}
                                className={cn(
                                  "flex flex-col items-start gap-1.5 py-2.5 px-2.5 rounded-xl border text-left transition-all text-xs",
                                  active
                                    ? cn(preset.bg, preset.border, "ring-1", preset.color.replace("text-", "ring-").replace("400", "500/40"))
                                    : "border-border/40 bg-secondary/20 hover:border-border hover:bg-secondary/40"
                                )}
                              >
                                <div className={cn("flex items-center justify-center h-7 w-7 rounded-lg", active ? "bg-white/10" : "bg-secondary")}>
                                  <Icon className={cn("h-3.5 w-3.5", active ? preset.color : "text-muted-foreground")} />
                                </div>
                                <div className="min-w-0">
                                  <span className={cn("font-semibold block truncate", active ? "text-foreground" : "text-foreground/80")}>
                                    {preset.shortLabel}
                                  </span>
                                  <span className="text-[9px] text-muted-foreground block truncate">
                                    {active && est > 0 ? `~${formatFileSize(est)}` : preset.description}
                                  </span>
                                </div>
                              </button>
                            </TooltipTrigger>
                            <TooltipContent side="bottom" className="max-w-[220px] text-[10px] leading-relaxed">
                              <p className="font-semibold">{preset.label}</p>
                              <p className="text-foreground/70">{preset.description}</p>
                              <p className="text-foreground/50 mt-1">
                                {RESOLUTION_PRESETS[preset.resolution].label} · {FORMAT_INFO[preset.format].label} · {QUALITY_PRESETS[preset.quality].label} · {preset.speed}
                                {preset.wantsComposite && canComposite ? " · composited" : ""}
                              </p>
                              {est > 0 && <p className="text-foreground/50">Est. {formatFileSize(est)}</p>}
                            </TooltipContent>
                          </Tooltip>
                        );
                      })}
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <button
                            onClick={() => applyPreset("custom")}
                            className={cn(
                              "flex flex-col items-start gap-1.5 py-2.5 px-2.5 rounded-xl border text-left transition-all text-xs",
                              activePreset === "custom"
                                ? "bg-foreground/10 border-foreground/30 ring-1 ring-foreground/20"
                                : "border-border/40 bg-secondary/20 hover:border-border hover:bg-secondary/40"
                            )}
                          >
                            <div className={cn("flex items-center justify-center h-7 w-7 rounded-lg", activePreset === "custom" ? "bg-white/10" : "bg-secondary")}>
                              <ComputerIcon className={cn("h-3.5 w-3.5", activePreset === "custom" ? "text-foreground" : "text-muted-foreground")} />
                            </div>
                            <div className="min-w-0">
                              <span className={cn("font-semibold block truncate", activePreset === "custom" ? "text-foreground" : "text-foreground/80")}>Custom</span>
                              <span className="text-[9px] text-muted-foreground block truncate">Manual settings</span>
                            </div>
                          </button>
                        </TooltipTrigger>
                        <TooltipContent side="bottom" className="text-[10px]">
                          Pick resolution, format, quality and speed manually.
                        </TooltipContent>
                      </Tooltip>
                    </div>
                  </TooltipProvider>
                </div>
              )}

              {/* Composite export toggle */}
              <div className={cn(
                "flex items-start gap-3 p-3 rounded-xl border mb-4 transition-colors",
                compositeExport && canComposite
                  ? "bg-lime-500/8 border-lime-500/25"
                  : "bg-secondary/20 border-border/30"
              )}>
                <div className="mt-0.5">
                  <Switch
                    checked={compositeExport && canComposite}
                    onCheckedChange={(v) => setCompositeExport(v)}
                    disabled={!canComposite}
                    className="scale-90"
                  />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-1.5">
                    <Label className="text-xs font-semibold cursor-pointer">Composite Export</Label>
                    {compositeExport && canComposite && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-lime-500/20 text-lime-300 border border-lime-500/30">
                        preview == export
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-muted-foreground mt-0.5 leading-relaxed">
                    {canComposite
                      ? "Bake custom cursor + zoom effects directly into the video"
                      : !hasRecording
                        ? "Record first to enable cursor overlay and zoom compositing."
                        : "This recording has no cursor track, zoom keyframes, camera overlay, or trim to composite. Turn on cursor capture (or the camera) before recording, or add zoom keyframes in the editor."}
                  </p>
                  {canComposite && (
                    <div className="flex items-center gap-3 mt-1.5">
                      {hasDataset && (
                        <div className="flex items-center gap-1 text-[10px] text-green-400">
                          <CursorPointer01Icon className="h-3 w-3" />
                          <span>Custom cursor</span>
                        </div>
                      )}
                      {hasKeyframes && (
                        <div className="flex items-center gap-1 text-[10px] text-blue-400">
                          <ZoomInAreaIcon className="h-3 w-3" />
                          <span>{effectiveZoomEventCount} zoom events</span>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>

              {/* Camera & Audio toggles */}
              <div className="grid grid-cols-2 gap-2 mb-4">
                {/* Include Camera */}
                <div className={cn(
                  "flex items-center gap-2.5 p-3 rounded-xl border transition-colors",
                  includeCamera && hasCamera
                    ? "bg-pink-500/8 border-pink-500/25"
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
                      <Camera01Icon className="h-3 w-3 text-pink-400 shrink-0" />
                      <Label className="text-xs font-semibold">Camera</Label>
                    </div>
                    <p className="text-[10px] text-muted-foreground mt-0.5 leading-tight">
                      {hasCamera ? "Include camera overlay" : "No camera recorded"}
                    </p>
                  </div>
                </div>

                {/* Include Audio */}
                <div className={cn(
                  "flex items-center gap-2.5 p-3 rounded-xl border transition-colors",
                  includeAudio
                    ? "bg-green-500/8 border-green-500/25"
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
                        ? <VolumeHighIcon className="h-3 w-3 text-green-400 shrink-0" />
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

              {/* Manual settings — only visible in Custom mode */}
              {activePreset === "custom" && (
                <>
                  {/* Resolution picker */}
                  <div className="mb-4">
                    <div className="flex items-center gap-2 mb-2">
                      <ComputerIcon className="h-3.5 w-3.5 text-blue-400" />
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
                              "flex flex-col items-center gap-1 py-2.5 px-1 rounded-xl border text-xs font-medium transition-all",
                              active
                                ? "bg-blue-500/15 border-blue-500/50 text-blue-300"
                                : "border-border/40 text-muted-foreground hover:border-border hover:text-foreground"
                            )}
                          >
                            <span className={cn(
                              "text-[9px] px-1.5 py-0.5 rounded font-bold",
                              active ? "bg-blue-500/30 text-blue-200" : "bg-secondary/60 text-muted-foreground"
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
                      <ZapIcon className="h-3.5 w-3.5 text-amber-400" />
                      <Label className="text-xs font-semibold">Playback Speed</Label>
                      {speed !== "1x" && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/30">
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
                              "py-2 rounded-xl border text-xs font-bold transition-all",
                              active
                                ? "bg-amber-500/15 border-amber-500/50 text-amber-300"
                                : "border-border/40 text-muted-foreground hover:border-border hover:text-foreground"
                            )}
                          >
                            {info.label}
                          </button>
                        );
                      })}
                    </div>
                    {speed !== "1x" && (
                      <p className="text-[10px] text-amber-400/70 mt-1.5">
                        ⚠ Speed changes require frame-by-frame re-rendering and may take a moment.
                      </p>
                    )}
                  </div>

                  {/* Quality picker — FFmpeg CRF settings */}
                  {compositeExport && canComposite && (
                    <div className="mb-4">
                      <div className="flex items-center gap-2 mb-2">
                        <Film01Icon className="h-3.5 w-3.5 text-lime-400" />
                        <Label className="text-xs font-semibold">Export Quality</Label>
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-lime-500/15 text-lime-300 border border-lime-500/25">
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
                                "flex flex-col items-center gap-1 py-2.5 px-1 rounded-xl border text-xs font-medium transition-all",
                                active
                                  ? "bg-lime-500/15 border-lime-500/50 text-lime-300"
                                  : "border-border/40 text-muted-foreground hover:border-border hover:text-foreground"
                              )}
                            >
                              <span className={cn("font-bold text-xs", active ? "text-lime-200" : info.color)}>
                                {info.label}
                              </span>
                              <span className={cn("text-[9px] px-1.5 py-0.5 rounded font-mono", active ? "bg-lime-500/30 text-lime-200" : "bg-secondary/60 text-muted-foreground")}>
                                {info.crf}
                              </span>
                              <span className="text-[9px] text-center leading-tight opacity-70">{info.desc}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Format picker */}
                  <div className="mb-4">
                    <div className="flex items-center gap-2 mb-2">
                      <Label className="text-xs font-semibold">Output Format</Label>
                      {compositeExport && canComposite && (
                        <span className="text-[10px] text-muted-foreground">(MP4 when compositing)</span>
                      )}
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                      {(Object.keys(FORMAT_INFO) as Format[]).map((fmt) => {
                        const info = FORMAT_INFO[fmt];
                        const active = selectedFormat === fmt;
                        const locked = compositeExport && canComposite && fmt !== "mp4";
                        return (
                          <button
                            key={fmt}
                            onClick={() => !locked && setSelectedFormat(fmt)}
                            disabled={locked}
                            className={cn(
                              "relative flex flex-col items-start gap-1.5 p-3 rounded-xl border transition-all duration-200 text-left overflow-hidden",
                              locked
                                ? "opacity-30 cursor-not-allowed border-border/20"
                                : active
                                ? "border-primary/60 bg-primary/5"
                                : "border-border/50 bg-secondary/20 hover:border-border hover:bg-secondary/40"
                            )}
                          >
                            {active && !locked && (
                              <motion.div
                                layoutId="format-bg"
                                className={`absolute inset-0 bg-gradient-to-br ${info.color} opacity-[0.06]`}
                              />
                            )}
                            <div className="relative flex items-center justify-between w-full">
                              <div className={`flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-gradient-to-r ${info.color} text-foreground text-[11px] font-bold shadow-sm`}>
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
                  </div>
                </>
              )}

              {/* Summary bar */}
              <div className="flex items-center gap-3 p-3 rounded-xl bg-secondary/20 border border-border/30 mb-4 text-xs text-muted-foreground">
                <div className="h-8 w-8 rounded-lg bg-secondary/40 flex items-center justify-center shrink-0">
                  {activePreset === "custom" ? (
                    <Film01Icon className="h-4 w-4" />
                  ) : currentPreset ? (
                    <currentPreset.icon className={cn("h-4 w-4", currentPreset.color)} />
                  ) : (
                    <Film01Icon className="h-4 w-4" />
                  )}
                </div>
                <div className="flex-1 min-w-0">
                  <p className="font-medium text-foreground/80">
                    {activePreset === "custom" ? "Custom Export" : currentPreset?.label ?? "Export"}
                  </p>
                  <p className="mt-0.5">
                    {duration} · {RESOLUTION_PRESETS[resolution].label} · {speed} speed ·{" "}
                    {compositeExport && canComposite ? `${QUALITY_PRESETS[quality].label} quality · MP4` : `.${FORMAT_INFO[selectedFormat].ext}`}
                  </p>
                </div>
                {estimatedSizeBytes > 0 && (
                  <div className="text-right shrink-0">
                    <p className="text-[10px] text-muted-foreground">Est. size</p>
                    <p className="font-medium text-foreground/80 tabular-nums">{formatFileSize(estimatedSizeBytes)}</p>
                  </div>
                )}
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
                <div className="flex items-center gap-2 p-3 rounded-lg bg-red-500/10 border border-red-500/20 text-red-400 text-xs mb-4">
                  <AlertCircleIcon className="h-3.5 w-3.5 shrink-0" />
                  <span>{error}</span>
                </div>
              )}

              {/* Cloud Export */}
              {isElectronEnv && !exporting && !done && (
                <div className="mb-4">
                  <div className="flex items-center gap-2 mb-2">
                    <HardDriveIcon className="h-3.5 w-3.5 text-blue-400" />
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
                    <div className="flex items-center gap-2 p-2 rounded-lg bg-green-500/10 border border-green-500/25 text-green-400 text-[11px] mt-2">
                      <CheckmarkCircle01Icon className="h-3 w-3 shrink-0" />
                      Link copied to clipboard!
                    </div>
                  )}
                </div>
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
                <div className="flex items-center justify-center gap-2 p-3 rounded-xl bg-green-500/10 border border-green-500/25 text-green-400 text-sm font-medium">
                  <CheckmarkCircle02Icon className="h-4 w-4 shrink-0" />
                  Export completed successfully!
                </div>
              ) : (
                <Button
                  onClick={handleExport}
                  disabled={!recordedBlob && !recordedVideoUrl}
                  className="w-full h-11 gap-2 bg-gradient-to-r from-lime-600 to-blue-600 hover:from-lime-600/90 hover:to-blue-600/90 text-foreground border-0 shadow-lg shadow-lime-500/20 font-semibold"
                >
                  <Download01Icon className="h-4 w-4" />
                  {activePreset === "custom"
                    ? (compositeExport && canComposite ? "Export with Cursor & Zoom" : `Export ${FORMAT_INFO[selectedFormat].label}`)
                    : `Export ${currentPreset?.shortLabel ?? "Video"}`}
                </Button>
              )}

              {isDeveloperMode && developerData && !exporting && !done && (
                <div className="mt-3 pt-3 border-t border-border/8">
                  <p className="text-[10px] text-foreground/35 uppercase tracking-[0.15em] mb-2">Issue Reporting</p>
                  <Button
                    onClick={() => handleGenerateBugReport("html")}
                    className="w-full h-10 gap-2 bg-lime-500/20 hover:bg-lime-500/30 text-lime-300 border border-lime-500/25 font-medium text-sm"
                  >
                    <Bug className="h-4 w-4" />
                    Generate Issue Report (HTML)
                  </Button>
                  <div className="flex gap-2 mt-2">
                    <Button
                      onClick={() => handleGenerateBugReport("json")}
                      variant="ghost"
                      className="flex-1 h-8 gap-1 text-[11px] text-foreground/40 hover:text-foreground/70"
                    >
                      <FileJson className="h-3 w-3" />
                      JSON
                    </Button>
                    <Button
                      onClick={() => handleGenerateBugReport("md")}
                      variant="ghost"
                      className="flex-1 h-8 gap-1 text-[11px] text-foreground/40 hover:text-foreground/70"
                    >
                      <FileText className="h-3 w-3" />
                      Markdown
                    </Button>
                  </div>
                  <p className="mt-2 text-center text-[10px] text-foreground/30">
                    Exports video, events, and AI summary as a professional issue report.
                  </p>
                </div>
              )}

              <p className="text-center text-[10px] text-muted-foreground/60 mt-3">
                {compositeExport && canComposite
                  ? "Frame-accurate render · single-buffer pipeline · veryfast H.264 · cursor + zoom baked in"
                  : isElectronEnv
                  ? "A save dialog will open to choose the export location"
                  : "File will be saved to your Downloads folder"}
              </p>
            </div>
          </motion.div>
        </motion.div>
      )}
      </AnimatePresence>

      {/* ── Full-screen Export Progress Overlay ── */}
      <AnimatePresence>
        {exporting && (
          <motion.div
            key="export-overlay"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.25 }}
            className="fixed inset-0 z-[70] flex items-center justify-center"
            style={{ background: "rgba(0,0,0,0.72)", backdropFilter: "blur(10px)" }}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.88, y: 24 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.92, y: 16 }}
              transition={{ type: "spring", stiffness: 340, damping: 28 }}
              className="w-80 rounded-2xl border border-border/10 shadow-2xl p-7 flex flex-col items-center gap-4 text-center"
              style={{ background: "#0f0f14" }}
            >
              {/* Animated icon */}
              <div className="relative h-14 w-14 flex items-center justify-center">
                <div className="absolute inset-0 rounded-full bg-gradient-to-br from-lime-600 to-blue-600 opacity-20 animate-pulse" />
                <div className="h-14 w-14 rounded-full bg-gradient-to-br from-lime-600 to-blue-600 flex items-center justify-center shadow-lg shadow-lime-500/30">
                  {done ? (
                    <CheckmarkCircle02Icon className="h-7 w-7 text-foreground" />
                  ) : (
                    <Loading01Icon className="h-7 w-7 text-foreground animate-spin" />
                  )}
                </div>
              </div>

              {/* Title */}
              <div>
                <p className="text-sm font-semibold text-foreground">
                  {speedProgress !== null
                    ? `Applying ${speed} speed…`
                    : progress
                    ? progress.percentComplete < 80
                      ? "Rendering Frames…"
                      : "Encoding with FFmpeg…"
                    : statusText || (cancelling ? "Cancelling…" : "Exporting…")}
                </p>
                <p className="text-xs text-foreground/40 mt-1">
                  {speedProgress !== null
                    ? "Re-encoding frames for speed change"
                    : progress
                    ? progress.percentComplete < 80
                      ? "Rendering & compositing frames…"
                      : "FFmpeg encoding (veryfast preset)…"
                    : "Please wait, this may take a moment"}
                </p>
              </div>

              {/* Progress bar */}
              <div className="w-full space-y-1.5">
                {/* Percentage label */}
                <div className="flex justify-between text-[11px] text-foreground/50">
                  <span>
                    {speedProgress !== null
                      ? "Speed pass"
                      : progress
                      ? "Composite render"
                      : "Processing"}
                  </span>
                  <span className="font-mono tabular-nums">
                    {speedProgress !== null
                      ? `${speedProgress.toFixed(0)}%`
                      : progress
                      ? `${progress.percentComplete.toFixed(0)}%`
                      : "…"}
                  </span>
                </div>

                {/* Track */}
                <div
                  className="relative h-2 rounded-full overflow-hidden"
                  style={{ background: "rgba(255,255,255,0.08)" }}
                >
                  {/* Shimmer stripe */}
                  <div
                    className="absolute inset-0 opacity-30"
                    style={{
                      background:
                        "linear-gradient(90deg, transparent 0%, rgba(255,255,255,0.4) 50%, transparent 100%)",
                      animation: "shimmer 1.8s infinite",
                      backgroundSize: "200% 100%",
                    }}
                  />
                  {/* Fill */}
                  <motion.div
                    className="absolute inset-y-0 left-0 rounded-full"
                    style={{
                      background:
                        speedProgress !== null
                          ? "linear-gradient(90deg,#f59e0b,#ef4444)"
                          : "linear-gradient(90deg,#a855f7,#3b82f6)",
                      width:
                        speedProgress !== null
                          ? `${speedProgress}%`
                          : progress
                          ? `${progress.percentComplete}%`
                          : "0%",
                    }}
                    transition={{ duration: 0.3, ease: "easeOut" }}
                  />
                </div>

                {/* ETA */}
                {progress && progress.estimatedRemainingMs > 1000 && (
                  <p className="text-[10px] text-foreground/30 text-right">
                    ~{Math.ceil(progress.estimatedRemainingMs / 1000)}s remaining
                  </p>
                )}
              </div>

              {/* Cancel button */}
              <button
                onClick={handleCancel}
                disabled={cancelling}
                className="text-xs text-foreground/30 hover:text-foreground/60 transition-colors mt-1 underline underline-offset-2 disabled:opacity-40"
              >
                {cancelling ? "Cancelling…" : "Cancel"}
              </button>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ── Full-screen Export Done Overlay ── */}
      <AnimatePresence>
        {done && (
          <motion.div
            key="export-done-overlay"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.3 }}
            className="fixed inset-0 z-[70] flex items-center justify-center"
            style={{ background: "rgba(0,0,0,0.72)", backdropFilter: "blur(10px)" }}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.88, y: 24 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              transition={{ type: "spring", stiffness: 340, damping: 28 }}
              className="w-80 rounded-2xl border border-green-500/20 shadow-2xl p-7 flex flex-col items-center gap-4 text-center"
              style={{ background: "#0b140f" }}
            >
              {/* Success icon */}
              <div className="relative h-14 w-14 flex items-center justify-center">
                <motion.div
                  initial={{ scale: 0 }}
                  animate={{ scale: [0, 1.2, 1] }}
                  transition={{ duration: 0.5, delay: 0.1 }}
                  className="h-14 w-14 rounded-full bg-gradient-to-br from-green-400 to-emerald-600 flex items-center justify-center shadow-lg shadow-green-500/30"
                >
                  <CheckmarkCircle02Icon className="h-7 w-7 text-foreground" />
                </motion.div>
              </div>

              <div>
                <p className="text-sm font-semibold text-foreground">Export Complete!</p>
                <p className="text-xs text-foreground/40 mt-1">Your video has been saved successfully</p>
              </div>

              {/* Full progress bar */}
              <div className="w-full">
                <div className="h-2 rounded-full overflow-hidden" style={{ background: "rgba(255,255,255,0.08)" }}>
                  <motion.div
                    initial={{ width: 0 }}
                    animate={{ width: "100%" }}
                    transition={{ duration: 0.4 }}
                    className="h-full rounded-full"
                    style={{ background: "linear-gradient(90deg,#22c55e,#10b981)" }}
                  />
                </div>
                <p className="text-[11px] text-green-400/70 text-right mt-1 font-mono">100%</p>
              </div>

              {/* Open file button */}
              {savedPath && isElectronEnv && (
                <Button
                  onClick={() => {
                    const bridge = (window as unknown as {
                      electronBridge: { openFile(p: string): Promise<void> };
                    }).electronBridge;
                    bridge.openFile(savedPath);
                  }}
                  className="w-full h-9 gap-2 bg-white/5 hover:bg-secondary/10 border border-border/10 text-foreground text-xs"
                  variant="outline"
                >
                  <Film01Icon className="h-3.5 w-3.5" />
                  Open File
                </Button>
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ── Upload Progress Overlay ── */}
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
