import React, { useState, useRef, useCallback, useEffect, useMemo } from "react";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import {
  MousePointer2,
  Monitor,
  Layout,
  Wand2,
  Download,
  ChevronLeft,
  Play,
  Pause,
  ZoomIn,
  Camera,
  Bug,
  Cpu,
  AlertTriangle,
  XCircle,
  Lock,
  Scissors,
  Loader2,
  Volume2,
  VolumeX,
  Sun,
  Moon,
  Film,
  Music,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { safeSeek, timeToPercent, percentToTime, clamp } from "@/lib/timeUtils";
import { motion, AnimatePresence, useMotionValue, useSpring, useTransform, useMotionValueEvent } from "framer-motion";
import { useEventDrivenCursor } from "@/hooks/useEventDrivenCursor";
import type { CursorEvent } from "@/lib/cursorEngine";
import type { CursorDatasetAccessor } from "@/lib/cursorDataset";
import type { ZoomKeyframe } from "@/lib/zoomKeyframes";
import { ZoomKeyframeTimeline } from "./ZoomKeyframeTimeline";
import TimelineEditor from "@/components/timeline/Timeline";
import { NativePipelineStatus } from "./NativePipelineStatus";
import { getCaptureMode, getCaptureCapabilities, type CaptureMode, type CaptureCapabilities } from "@/lib/nativeBridge";
import { getWaveformData } from "@/utils/getWaveform";
import { detectSilence, type SilenceRange } from "@/utils/detectSilence";
import { reduceNoise, type NoiseReductionResult } from "@/utils/reduceNoise";
import { getSafeRatio } from "@/lib/ffmpegExport";
import type { CameraKeyframe } from "@/lib/cameraKeyframes";
import {
  DEFAULT_SCENE_BACKGROUND_ID,
  SCENE_BACKGROUND_PRESETS,
  backgroundFillToCss,
  buildEditorSceneConfig,
  getSceneBackgroundPreset,
  getSceneCardShadow,
  type EditorSceneConfig,
  type SceneBackgroundId,
} from "@/lib/editorScene";
import {
  evaluateCameraAtTime,
  BASE_CAMERA_SIZE_FRACTION,
  DEFAULT_CAMERA_KEYFRAME,
  clampCameraPosition,
  cameraPxRect,
} from "@/lib/cameraKeyframes";
import {
  cameraKeyframesToTimelineKeyframes,
  CAMERA_CLIP_ID,
  SCREEN_CLIP_ID,
  buildEditorTimelineState,
  getClipById,
  getTransformAtTime,
  setTimelineCurrentTime,
  timelineKeyframesToCameraKeyframes,
  timelineKeyframesToZoomKeyframes,
  updateClip,
  zoomKeyframesToTimelineKeyframes,
  type TimelineState,
} from "@/lib/timelineState";

interface EditorProps {
  onBack: () => void;
  onExport: (payload?: {
    zoomKeyframes: ZoomKeyframe[];
    cameraKeyframes: CameraKeyframe[];
    timelineState: TimelineState;
    scene: EditorSceneConfig;
    cameraShape: "circle" | "rounded";
  }) => void;
  recordedVideoUrl?: string | null;
  /** Raw recorded Blob — used for real audio waveform extraction */
  recordedBlob?: Blob | null;
  /** Recorded camera track URL (separate layer). */
  cameraVideoUrl?: string | null;
  webcamStream?: MediaStream | null;
  mouseEvents?: CursorEvent[];
  /** The screen capture track — used for recording-region DPI mapping */
  screenTrack?: MediaStreamTrack | null;
  /** Native cursor dataset (v2) — from hybrid recorder pipeline */
  cursorDataset?: CursorDatasetAccessor | null;
  /** Auto-generated zoom keyframes from native telemetry */
  zoomKeyframes?: ZoomKeyframe[];
  /**
   * Called when the user updates zoom keyframes in the editor.
   * Parent should persist these for export.
   */
  onZoomKeyframesChange?: (keyframes: ZoomKeyframe[]) => void;
  /** Whether recording used native Electron capture */
  isNative?: boolean;
  /** Active capture pipeline mode — takes precedence over isNative */
  captureMode?: CaptureMode;
  /** Total live samples captured during recording */
  liveSampleCount?: number;
  /** Regenerate zoom keyframes callback */
  onRegenerateKeyframes?: () => void;
  /**
   * Camera keyframes from the recording session — timeline-based position data.
   * When provided, the camera overlay is re-positioned correctly during playback.
   * Also passed to ExportModal for export-time camera compositing.
   */
  initialCameraKeyframes?: CameraKeyframe[];
  /**
   * Called when the user updates camera keyframes (drag/resize in editor).
   * Parent should persist these for export.
   */
  onCameraKeyframesChange?: (keyframes: CameraKeyframe[]) => void;
}

function detectBestRatio(video: HTMLVideoElement): string {
  const width = video.videoWidth;
  const height = video.videoHeight;

  if (!width || !height) return "16:9";

  const ratio = width / height;

  if (Math.abs(ratio - 1) < 0.1) return "1:1";
  if (ratio < 1) return "9:16";
  if (ratio > 2) return "21:9";

  return "16:9";
}

function formatTime(s: number): string {
  if (!isFinite(s) || isNaN(s)) return "0:00";
  const m = Math.floor(s / 60);
  const sec = Math.floor(s % 60);
  return `${m}:${sec.toString().padStart(2, "0")}`;
}

function getFiniteMediaDuration(value: number): number | null {
  return Number.isFinite(value) && value > 0 ? value : null;
}

function getFiniteDurationHint(value: number | null | undefined): number {
  return Number.isFinite(value) && value > 0 ? value : 0;
}

function resolveInitialCameraKeyframes(
  initialCameraKeyframes: CameraKeyframe[] | undefined,
  hasCameraSource: boolean
): CameraKeyframe[] {
  if (initialCameraKeyframes && initialCameraKeyframes.length > 0) {
    return initialCameraKeyframes;
  }

  return hasCameraSource ? [{ ...DEFAULT_CAMERA_KEYFRAME, time: 0 }] : [];
}

function getMaxTime(keyframes: Array<{ time: number }>): number {
  return Math.max(
    0,
    ...keyframes.map((keyframe) =>
      Number.isFinite(keyframe.time) ? keyframe.time : 0
    )
  );
}

function nearlyEqual(a: number, b: number, epsilon = 0.0001): boolean {
  return Math.abs(a - b) <= epsilon;
}

function fitSizeWithinBounds(
  aspectRatio: number,
  maxWidth: number,
  maxHeight: number
): { width: number; height: number } {
  if (
    !Number.isFinite(aspectRatio) ||
    aspectRatio <= 0 ||
    !Number.isFinite(maxWidth) ||
    maxWidth <= 0 ||
    !Number.isFinite(maxHeight) ||
    maxHeight <= 0
  ) {
    return {
      width: Math.max(0, maxWidth),
      height: Math.max(0, maxHeight),
    };
  }

  const widthFromHeight = maxHeight * aspectRatio;
  if (widthFromHeight <= maxWidth) {
    return {
      width: widthFromHeight,
      height: maxHeight,
    };
  }

  return {
    width: maxWidth,
    height: maxWidth / aspectRatio,
  };
}

function areZoomKeyframesEqual(
  a: ZoomKeyframe[],
  b: ZoomKeyframe[]
): boolean {
  if (a.length !== b.length) return false;

  return a.every((keyframe, index) => {
    const other = b[index];
    if (!other) return false;

    return (
      nearlyEqual(keyframe.time, other.time) &&
      nearlyEqual(keyframe.originX, other.originX) &&
      nearlyEqual(keyframe.originY, other.originY) &&
      nearlyEqual(keyframe.scale, other.scale) &&
      nearlyEqual(keyframe.duration ?? 0, other.duration ?? 0) &&
      keyframe.easing === other.easing &&
      keyframe.source === other.source &&
      keyframe.label === other.label
    );
  });
}

function areCameraKeyframesEqual(
  a: CameraKeyframe[],
  b: CameraKeyframe[]
): boolean {
  if (a.length !== b.length) return false;

  return a.every((keyframe, index) => {
    const other = b[index];
    if (!other) return false;

    return (
      nearlyEqual(keyframe.time, other.time) &&
      nearlyEqual(keyframe.x, other.x) &&
      nearlyEqual(keyframe.y, other.y) &&
      nearlyEqual(keyframe.scale, other.scale) &&
      keyframe.visible === other.visible
    );
  });
}

function areTimelineStatesEqual(a: TimelineState, b: TimelineState): boolean {
  if (
    !nearlyEqual(a.currentTime, b.currentTime) ||
    !nearlyEqual(a.duration, b.duration) ||
    a.tracks.length !== b.tracks.length ||
    a.clips.length !== b.clips.length
  ) {
    return false;
  }

  for (let index = 0; index < a.tracks.length; index += 1) {
    const trackA = a.tracks[index];
    const trackB = b.tracks[index];

    if (
      !trackB ||
      trackA.id !== trackB.id ||
      trackA.type !== trackB.type ||
      trackA.label !== trackB.label
    ) {
      return false;
    }
  }

  for (let index = 0; index < a.clips.length; index += 1) {
    const clipA = a.clips[index];
    const clipB = b.clips[index];

    if (
      !clipB ||
      clipA.id !== clipB.id ||
      clipA.trackId !== clipB.trackId ||
      clipA.type !== clipB.type ||
      clipA.label !== clipB.label ||
      clipA.src !== clipB.src ||
      !nearlyEqual(clipA.start, clipB.start) ||
      !nearlyEqual(clipA.end, clipB.end) ||
      clipA.keyframes.length !== clipB.keyframes.length
    ) {
      return false;
    }

    for (let keyframeIndex = 0; keyframeIndex < clipA.keyframes.length; keyframeIndex += 1) {
      const keyframeA = clipA.keyframes[keyframeIndex];
      const keyframeB = clipB.keyframes[keyframeIndex];

      if (
        !keyframeB ||
        keyframeA.id !== keyframeB.id ||
        keyframeA.type !== keyframeB.type ||
        !nearlyEqual(keyframeA.time, keyframeB.time) ||
        !nearlyEqual(keyframeA.zoom ?? 0, keyframeB.zoom ?? 0) ||
        !nearlyEqual(keyframeA.x ?? 0, keyframeB.x ?? 0) ||
        !nearlyEqual(keyframeA.y ?? 0, keyframeB.y ?? 0) ||
        !nearlyEqual(keyframeA.scale ?? 0, keyframeB.scale ?? 0) ||
        !nearlyEqual(keyframeA.duration ?? 0, keyframeB.duration ?? 0) ||
        keyframeA.easing !== keyframeB.easing ||
        keyframeA.source !== keyframeB.source ||
        keyframeA.label !== keyframeB.label ||
        keyframeA.visible !== keyframeB.visible
      ) {
        return false;
      }
    }
  }

  return true;
}

function getCameraTimelineSource(
  cameraVideoUrl: string | null | undefined,
  hasCameraSource: boolean
): string | null {
  if (!hasCameraSource) return null;
  return cameraVideoUrl ?? "__preview_camera__";
}

function getPreviewCameraSize(scale: number, size: { width: number; height: number }): number {
  const shortEdge = Math.min(size.width, size.height);
  const base = shortEdge > 0 ? shortEdge * BASE_CAMERA_SIZE_FRACTION : 160;
  return Math.round(base * scale);
}

function getCameraScaleFromPreviewSize(
  targetSizePx: number,
  size: { width: number; height: number }
): number {
  const shortEdge = Math.min(size.width, size.height);

  if (shortEdge <= 0) {
    return clamp(targetSizePx / 160, 0.5, 2.5);
  }

  return clamp(
    targetSizePx / (shortEdge * BASE_CAMERA_SIZE_FRACTION),
    0.5,
    2.5
  );
}

// Webcam video component — isolated so its ref never conflicts with the main video
const WebcamVideo = ({
  stream,
  src,
  className,
}: {
  stream: MediaStream | null | undefined;
  src?: string | null;
  className?: string;
}) => {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const v = ref.current;
    if (!v) return;
    if (stream) {
      v.srcObject = stream;
      if (src) v.src = "";
      v.play().catch(() => {});
      return;
    }
    v.srcObject = null;
    if (src) {
      v.src = src;
      v.play().catch(() => {});
    } else {
      v.removeAttribute("src");
      v.load();
    }
  }, [stream, src]);
  return <video ref={ref} autoPlay playsInline muted className={className} />;
};

const SidebarSection = ({
  icon,
  title,
  children,
}: {
  icon: React.ReactNode;
  title: string;
  children: React.ReactNode;
}) => (
  <div className="space-y-3">
    <div className="flex items-center gap-2">
      {icon}
      <Label className="font-semibold text-sm">{title}</Label>
    </div>
    {children}
  </div>
);

const SliderRow = ({
  label,
  value,
  onChange,
  min = 0,
  max = 100,
  step = 1,
  unit = "",
}: {
  label: string;
  value: number[];
  onChange: (v: number[]) => void;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
}) => (
  <div className="space-y-1.5">
    <div className="flex justify-between text-xs text-muted-foreground">
      <span>{label}</span>
      <span className="font-medium text-foreground/80">{value[0]}{unit}</span>
    </div>
    <Slider value={value} onValueChange={onChange} min={min} max={max} step={step} className="[&_[role=slider]]:h-4 [&_[role=slider]]:w-4" />
  </div>
);

/** Linear interpolation — lightweight, zero allocations, no setState. */
function lerp(a: number, b: number, t: number) {
  return a + (b - a) * t;
}

const Editor = ({
  onBack,
  onExport,
  recordedVideoUrl,
  recordedBlob,
  cameraVideoUrl,
  webcamStream,
  mouseEvents = [],
  screenTrack,
  cursorDataset,
  zoomKeyframes: externalKeyframes = [],
  onZoomKeyframesChange,
  isNative = false,
  captureMode: captureModeFromProps,
  liveSampleCount = 0,
  onRegenerateKeyframes,
  initialCameraKeyframes,
  onCameraKeyframesChange,
}: EditorProps) => {
  // Resolve effective capture mode — prop takes precedence, then infer from isNative/env
  const captureMode = captureModeFromProps ?? getCaptureMode();
  // Resolve full capabilities from the single source of truth
  const capabilities = getCaptureCapabilities();
  const isBrowserFallback = capabilities.mode === "browser_fallback";
  // Resolve the effective cursor events:
  // Prefer the native dataset's legacy events when available (higher quality, DPI-accurate)
  const effectiveMouseEvents = cursorDataset
    ? cursorDataset.toLegacyEvents()
    : mouseEvents;
  const cursorDatasetDuration = getFiniteDurationHint(cursorDataset?.duration);
  const [isPlaying, setIsPlaying] = useState(false);
  const [uiTheme, setUiTheme] = useState<"dark" | "light">("dark");
  const isDark = uiTheme === "dark";
  const [backgroundId, setBackgroundId] = useState<SceneBackgroundId>(
    DEFAULT_SCENE_BACKGROUND_ID
  );

  const [borderRadius, setBorderRadius] = useState([12]);
  const [shadow, setShadow] = useState([60]);
  const [aspectRatio, setAspectRatio] = useState("16:9");
  const [autoFit, setAutoFit] = useState(true);
  const [videoNativeRatio, setVideoNativeRatio] = useState(16 / 9);
  const backgroundPresets = SCENE_BACKGROUND_PRESETS[uiTheme];
  const activeBackgroundPreset = useMemo(
    () => getSceneBackgroundPreset(uiTheme, backgroundId),
    [backgroundId, uiTheme]
  );
  const sceneConfig = useMemo(
    () =>
      buildEditorSceneConfig(
        uiTheme,
        backgroundId,
        borderRadius[0] ?? 0,
        shadow[0] ?? 0
      ),
    [backgroundId, borderRadius, shadow, uiTheme]
  );
  const previewCardShadow = useMemo(
    () => getSceneCardShadow(sceneConfig.shadowStrength).previewBoxShadow,
    [sceneConfig.shadowStrength]
  );
  // Smart Zoom is ALWAYS off in browser fallback — capabilities gate this feature.
  // The setter below enforces this invariant so no code path can accidentally
  // re-enable zoom when running without native Windows telemetry.
  const [autoZoomRaw, setAutoZoomRaw] = useState(!isBrowserFallback);
  const autoZoom = isBrowserFallback ? false : autoZoomRaw;
  const setAutoZoom = (val: boolean) => {
    if (isBrowserFallback) return; // hard lock — unsupported in this mode
    setAutoZoomRaw(val);
  };
  const [smoothCursor, setSmoothCursor] = useState(true);
  const [cursorSize, setCursorSize] = useState([100]);
  const [showDebug, setShowDebug] = useState(false);
  // Custom cursor & click effect toggles — OFF by default (user-controlled)
  const [useCustomCursor, setUseCustomCursor] = useState(false);
  const [enableClickEffect, setEnableClickEffect] = useState(false);
  // Cursor-follow zoom — OFF by default; makes zoom origin track mouse position
  const [followCursorZoom, setFollowCursorZoom] = useState(false);

  // Webcam face cam state
  const [webcamShape, setWebcamShape] = useState<"ellipse" | "rectangle">("ellipse");
  // Draggable webcam overlay state — position is driven by `webcamPos` preset; after user drags it stores the snapped corner
  const [previewSurfaceSize, setPreviewSurfaceSize] = useState({
    width: 0,
    height: 0,
  });
  const [previewFrameSize, setPreviewFrameSize] = useState({
    width: 0,
    height: 0,
  });
  const previewCardAspectRatio = useMemo(() => {
    if (isFinite(videoNativeRatio) && videoNativeRatio > 0) {
      return videoNativeRatio;
    }

    return 16 / 9;
  }, [videoNativeRatio]);
  const previewCardSize = useMemo(
    () =>
      fitSizeWithinBounds(
        previewCardAspectRatio,
        previewFrameSize.width,
        previewFrameSize.height
      ),
    [previewCardAspectRatio, previewFrameSize.height, previewFrameSize.width]
  );
  const hasCameraSource = !!(cameraVideoUrl || webcamStream);
  const cameraTimelineSource = getCameraTimelineSource(
    cameraVideoUrl,
    hasCameraSource
  );
  const resolvedInitialCameraKeyframes = useMemo(
    () =>
      resolveInitialCameraKeyframes(initialCameraKeyframes, hasCameraSource),
    [initialCameraKeyframes, hasCameraSource]
  );

  // ── Camera layer system — timeline-based keyframes ────────────────────────
  // The camera is a SEPARATE RENDER LAYER:
  //   Preview: CameraOverlay (CSS top/left, no transform zoom)
  //   Export:  ctx.drawImage(cameraVideoEl, x, y, w, h) in export pipeline
  const [editorTimelineState, setEditorTimelineState] = useState<TimelineState>(() => {
    const initialDuration = Math.max(
      1,
      cursorDatasetDuration,
      getMaxTime(externalKeyframes),
      getMaxTime(resolvedInitialCameraKeyframes)
    );

    return buildEditorTimelineState({
      currentTime: 0,
      duration: initialDuration,
      recordedVideoUrl,
      cameraVideoUrl: cameraTimelineSource,
      zoomKeyframes: externalKeyframes,
      cameraKeyframes: resolvedInitialCameraKeyframes,
      trimStartTime: 0,
      trimEndTime: initialDuration,
      cameraClipStartTime: 0,
      cameraClipEndTime: initialDuration,
    });
  });
  const timelineSyncRef = useRef({
    recordedVideoUrl,
    cameraTimelineSource,
    videoDuration: 0,
    cursorDatasetDuration,
    zoomKeyframes: externalKeyframes,
    cameraKeyframes: resolvedInitialCameraKeyframes,
  });

  // Refs for video + canvas — used by the cursor engine
  const videoRef = useRef<HTMLVideoElement>(null);
  const bgVideoRef = useRef<HTMLVideoElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const compositionRef = useRef<HTMLDivElement>(null);

  // ── Webcam snap-to-corner logic ────────────────────────────────────────────
  // Sync drag size with sidebar slider (does NOT reposition — keeps current free position)
  // Snap to the selected corner preset ONLY when the user explicitly changes the preset
  // (webcamPos or webcamShape). Resizing from slider does NOT trigger a snap.
  // ── Separate Audio track ────────────────────────────────────────────────────
  const audioRef = useRef<HTMLAudioElement>(null);
  const [isAudioMuted, setIsAudioMuted] = useState(false);

  // ── Auto-fit aspect ratio — fires ONCE on loadedmetadata, no loops ───────────
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    const handleLoaded = () => {
      if (autoFit) {
        const best = detectBestRatio(video);
        setAspectRatio(best);
      }
    };

    video.addEventListener("loadedmetadata", handleLoaded);
    return () => {
      video.removeEventListener("loadedmetadata", handleLoaded);
    };
  }, [autoFit]);

  // ── Waveform state (precomputed ONCE, never in render/RAF) ──────────────────
  const [waveform, setWaveform] = useState<number[]>([]);
  const waveformCanvasRef = useRef<HTMLCanvasElement>(null);

  // ── Silence detection state — populated on explicit user action only ─────────
  const [silenceRanges, setSilenceRanges] = useState<SilenceRange[]>([]);
  const [isAnalyzingSilence, setIsAnalyzingSilence] = useState(false);

  // ── Noise reduction state — populated on explicit user action only ──────────
  const [isReducingNoise, setIsReducingNoise] = useState(false);
  const [noiseResult, setNoiseResult] = useState<NoiseReductionResult | null>(null);
  const [noiseStrength, setNoiseStrength] = useState(0.02);
  const [smoothing, setSmoothing] = useState(0.1);

  useEffect(() => {
    // Prefer blob for speed; fall back to URL fetch inside getWaveformData
    const source = recordedBlob ?? recordedVideoUrl;
    if (!source) return;
    let cancelled = false;
    getWaveformData(source as Blob | string).then((data) => {
      if (!cancelled) setWaveform(data);
    }).catch(() => { /* silent: no audio track or decode error */ });
    return () => { cancelled = true; };
  }, [recordedBlob, recordedVideoUrl]);

  // Draw waveform onto canvas whenever data changes or canvas mounts
  useEffect(() => {
    const canvas = waveformCanvasRef.current;
    if (!canvas || waveform.length === 0) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    const w = canvas.offsetWidth;
    const h = canvas.offsetHeight;
    // Guard against zero/invalid canvas dimensions
    if (!w || !h || !isFinite(w) || !isFinite(h)) return;
    canvas.width = Math.floor(w * dpr);
    canvas.height = Math.floor(h * dpr);
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, w, h);

    const barW = w / waveform.length;
    const midY = h / 2;

    waveform.forEach((value, i) => {
      const x = i * barW;
      const halfBar = Math.max(1, value * midY);
      // Gradient bar — mirrored around centre
      const grad = ctx.createLinearGradient(0, midY - halfBar, 0, midY + halfBar);
      grad.addColorStop(0, "rgba(167,139,250,0.9)");   // purple top
      grad.addColorStop(0.5, "rgba(96,165,250,0.95)"); // blue middle
      grad.addColorStop(1, "rgba(167,139,250,0.9)");   // purple bottom
      ctx.fillStyle = grad;
      ctx.beginPath();
      if (ctx.roundRect) {
        ctx.roundRect(x, midY - halfBar, Math.max(1, barW - 0.5), halfBar * 2, 1);
      } else {
        ctx.rect(x, midY - halfBar, Math.max(1, barW - 0.5), halfBar * 2);
      }
      ctx.fill();
    });
  }, [waveform]);

  // ── User-triggered silence analysis — runs ONCE per click, never automatically ──
  const handleAnalyzeSilence = async () => {
    // Guard: never run during playback or without a blob
    if (!recordedBlob || isPlaying || isAnalyzingSilence) return;
    const duration = videoRef.current?.duration;
    if (!duration || duration <= 0) return;

    setIsAnalyzingSilence(true);
    try {
      const ranges = await detectSilence(recordedBlob);
      setSilenceRanges(ranges);
    } catch {
      // No audio track or decode error — show nothing
      setSilenceRanges([]);
    } finally {
      setIsAnalyzingSilence(false);
    }
  };

  // ── User-triggered noise reduction — runs ONCE per click, never automatically ──
  const handleReduceNoise = async () => {
    // Guard: never run during playback or without a blob
    if (!recordedBlob || isPlaying || isReducingNoise) return;

    setIsReducingNoise(true);
    try {
      const result = await reduceNoise(recordedBlob, noiseStrength, smoothing);
      setNoiseResult(result);
      console.log(
        `Noise reduced: ${result.gatedPercent}% gated | strength=${noiseStrength} smoothing=${smoothing} | duration=${result.duration.toFixed(1)}s sampleRate=${result.sampleRate}`
      );
    } catch {
      // No audio track or decode error — show nothing
      setNoiseResult(null);
    } finally {
      setIsReducingNoise(false);
    }
  };

  // Timeline / playhead state
  const [zoomMarkers, setZoomMarkers] = useState<number[]>([]);
  const playheadRef = useRef(0);
  const [videoDuration, setVideoDuration] = useState(0);
  useEffect(() => {
    setVideoDuration(0);
  }, [recordedVideoUrl]);
  const screenClip = useMemo(
    () => getClipById(editorTimelineState, SCREEN_CLIP_ID),
    [editorTimelineState]
  );
  const cameraClip = useMemo(
    () => getClipById(editorTimelineState, CAMERA_CLIP_ID),
    [editorTimelineState]
  );
  const currentTime = editorTimelineState.currentTime;
  const timelineDuration = editorTimelineState.duration;
  const editableKeyframes = useMemo(
    () =>
      screenClip
        ? timelineKeyframesToZoomKeyframes(screenClip.keyframes)
        : [],
    [screenClip]
  );
  const cameraKeyframes = useMemo(
    () =>
      cameraClip
        ? timelineKeyframesToCameraKeyframes(cameraClip.keyframes)
        : [],
    [cameraClip]
  );
  const trimStart = timeToPercent(screenClip?.start ?? 0, timelineDuration);
  const trimEnd = timeToPercent(
    screenClip?.end ?? timelineDuration,
    timelineDuration
  );
  const cameraClipRange = useMemo(
    () => ({
      start: cameraClip?.start ?? 0,
      end: cameraClip?.end ?? 0,
    }),
    [cameraClip]
  );
  const hasCameraTrack = !!cameraClip;
  const setCurrentTime = useCallback((time: number) => {
    setEditorTimelineState((prev) => setTimelineCurrentTime(prev, time));
  }, []);

  // Camera state — evaluated from keyframes at the current playback time.
  // Computed inline (not stored in state) so it's always in sync with currentTime.
  const cameraState = useMemo(
    () => evaluateCameraAtTime(cameraKeyframes, currentTime),
    [cameraKeyframes, currentTime]
  );
  const cameraRect = useMemo(() => {
    if (!cameraClip || previewSurfaceSize.width <= 0 || previewSurfaceSize.height <= 0) {
      return null;
    }

    return cameraPxRect(
      cameraState,
      previewSurfaceSize.width,
      previewSurfaceSize.height
    );
  }, [cameraClip, cameraState, previewSurfaceSize]);
  const showWebcam = !!cameraClip && cameraState.visible;
  const webcamSize = useMemo(
    () => [getPreviewCameraSize(cameraState.scale, previewSurfaceSize)],
    [cameraState.scale, previewSurfaceSize]
  );
  const webcamPos = useMemo<"bottom-right" | "bottom-left" | "top-right" | "top-left">(() => {
    const horizontal = cameraState.x < 50 ? "left" : "right";
    const vertical = cameraState.y < 50 ? "top" : "bottom";
    return `${vertical}-${horizontal}` as const;
  }, [cameraState.x, cameraState.y]);

  // RAF ref for smooth real-time currentTime sync during playback
  const rafRef = useRef<number | null>(null);
  // Track whether timeline is being scrubbed (to pause RAF-driven updates)
  const isTimelineSeeking = useRef(false);

  // Trim state: trimStart/trimEnd as percentage (0-100)
  const [isDraggingPlayhead, setIsDraggingPlayhead] = useState(false);
  const [isDraggingTrim, setIsDraggingTrim] = useState<"start" | "end" | null>(null);
  const timelineRef = useRef<HTMLDivElement>(null);

  const setEditableKeyframes = useCallback(
    (
      next:
        | ZoomKeyframe[]
        | ((prev: ZoomKeyframe[]) => ZoomKeyframe[])
    ) => {
      const resolved =
        typeof next === "function" ? next(editableKeyframes) : next;
      const nextTimeline = updateClip(editorTimelineState, SCREEN_CLIP_ID, {
        keyframes: zoomKeyframesToTimelineKeyframes(resolved),
      });

      setEditorTimelineState(nextTimeline);
      onZoomKeyframesChange?.(resolved);
    },
    [editableKeyframes, editorTimelineState, onZoomKeyframesChange]
  );

  const handleCameraKeyframesChange = useCallback(
    (
      next:
        | CameraKeyframe[]
        | ((prev: CameraKeyframe[]) => CameraKeyframe[])
    ) => {
      const resolved =
        typeof next === "function" ? next(cameraKeyframes) : next;
      const nextDuration = Math.max(
        1,
        timelineDuration,
        getMaxTime(editableKeyframes),
        getMaxTime(resolved)
      );
      const nextTimeline = buildEditorTimelineState({
        currentTime: clamp(currentTime, 0, nextDuration),
        duration: nextDuration,
        recordedVideoUrl,
        cameraVideoUrl: getCameraTimelineSource(cameraVideoUrl, hasCameraSource),
        zoomKeyframes: editableKeyframes,
        cameraKeyframes: hasCameraSource ? resolved : [],
        trimStartTime: screenClip?.start ?? 0,
        trimEndTime: Math.min(screenClip?.end ?? nextDuration, nextDuration),
        cameraClipStartTime: hasCameraSource ? cameraClipRange.start : 0,
        cameraClipEndTime: hasCameraSource
          ? Math.min(cameraClipRange.end || nextDuration, nextDuration)
          : 0,
      });

      setEditorTimelineState(nextTimeline);
      onCameraKeyframesChange?.(resolved);
    },
    [
      cameraClipRange.end,
      cameraClipRange.start,
      cameraKeyframes,
      cameraVideoUrl,
      currentTime,
      editableKeyframes,
      hasCameraSource,
      onCameraKeyframesChange,
      recordedVideoUrl,
      screenClip,
      timelineDuration,
    ]
  );

  const setCameraKeyframes = handleCameraKeyframesChange;

  const setCameraClipRange = useCallback(
    (
      next:
        | { start: number; end: number }
        | ((prev: { start: number; end: number }) => { start: number; end: number })
    ) => {
      const resolved =
        typeof next === "function" ? next(cameraClipRange) : next;
      const nextDuration = Math.max(
        1,
        timelineDuration,
        screenClip?.end ?? 0,
        resolved.end
      );
      const nextTimeline = buildEditorTimelineState({
        currentTime: clamp(currentTime, 0, nextDuration),
        duration: nextDuration,
        recordedVideoUrl,
        cameraVideoUrl: getCameraTimelineSource(cameraVideoUrl, hasCameraSource),
        zoomKeyframes: editableKeyframes,
        cameraKeyframes,
        trimStartTime: screenClip?.start ?? 0,
        trimEndTime: Math.min(screenClip?.end ?? nextDuration, nextDuration),
        cameraClipStartTime: hasCameraSource ? resolved.start : 0,
        cameraClipEndTime: hasCameraSource ? resolved.end : 0,
      });

      setEditorTimelineState(nextTimeline);
    },
    [
      cameraClipRange,
      cameraKeyframes,
      cameraVideoUrl,
      currentTime,
      editableKeyframes,
      hasCameraSource,
      recordedVideoUrl,
      screenClip,
      timelineDuration,
    ]
  );

  const setTrimStart = useCallback(
    (next: number | ((prev: number) => number)) => {
      const resolved = typeof next === "function" ? next(trimStart) : next;
      const nextTimeline = updateClip(editorTimelineState, SCREEN_CLIP_ID, {
        start: percentToTime(resolved, timelineDuration),
      });

      setEditorTimelineState(nextTimeline);
    },
    [editorTimelineState, timelineDuration, trimStart]
  );

  const setTrimEnd = useCallback(
    (next: number | ((prev: number) => number)) => {
      const resolved = typeof next === "function" ? next(trimEnd) : next;
      const nextTimeline = updateClip(editorTimelineState, SCREEN_CLIP_ID, {
        end: percentToTime(resolved, timelineDuration),
      });

      setEditorTimelineState(nextTimeline);
    },
    [editorTimelineState, timelineDuration, trimEnd]
  );

  const setShowWebcam = useCallback(
    (visible: boolean) => {
      if (!hasCameraTrack) return;
      handleCameraKeyframesChange((prev) => {
        const targetTime = clamp(
          currentTime,
          cameraClipRange.start,
          cameraClipRange.end || timelineDuration
        );
        const baseState = evaluateCameraAtTime(prev, targetTime);
        const { x, y } = clampCameraPosition(
          baseState.x,
          baseState.y,
          baseState.scale
        );
        const nextKeyframe: CameraKeyframe = {
          time: targetTime,
          x,
          y,
          scale: baseState.scale,
          visible,
        };
        const tolerance = 0.05;
        const existingIndex = prev.findIndex(
          (keyframe) => Math.abs(keyframe.time - nextKeyframe.time) < tolerance
        );
        return existingIndex >= 0
          ? prev.map((keyframe, index) =>
              index === existingIndex ? nextKeyframe : keyframe
            )
          : [...prev, nextKeyframe].sort((a, b) => a.time - b.time);
      });
    },
    [
      cameraClipRange.end,
      cameraClipRange.start,
      currentTime,
      handleCameraKeyframesChange,
      hasCameraTrack,
      timelineDuration,
    ]
  );

  const setWebcamSize = useCallback(
    (nextSize: number[]) => {
      const targetSize = nextSize[0] ?? webcamSize[0];
      const targetScale = getCameraScaleFromPreviewSize(
        targetSize,
        previewSurfaceSize
      );

      handleCameraKeyframesChange((prev) => {
        const targetTime = clamp(
          currentTime,
          cameraClipRange.start,
          cameraClipRange.end || timelineDuration
        );
        const baseState = evaluateCameraAtTime(prev, targetTime);
        const { x, y } = clampCameraPosition(
          baseState.x,
          baseState.y,
          targetScale
        );
        const nextKeyframe: CameraKeyframe = {
          time: targetTime,
          x,
          y,
          scale: targetScale,
          visible: true,
        };
        const tolerance = 0.05;
        const existingIndex = prev.findIndex(
          (keyframe) => Math.abs(keyframe.time - nextKeyframe.time) < tolerance
        );
        return existingIndex >= 0
          ? prev.map((keyframe, index) =>
              index === existingIndex ? nextKeyframe : keyframe
            )
          : [...prev, nextKeyframe].sort((a, b) => a.time - b.time);
      });
    },
    [
      cameraClipRange.end,
      cameraClipRange.start,
      currentTime,
      handleCameraKeyframesChange,
      previewSurfaceSize,
      timelineDuration,
      webcamSize,
    ]
  );

  const setWebcamPos = useCallback(
    (position: "bottom-right" | "bottom-left" | "top-right" | "top-left") => {
      const sizePct = BASE_CAMERA_SIZE_FRACTION * cameraState.scale * 100;
      const insetPct = 4;
      const targetX = position.includes("right")
        ? 100 - sizePct - insetPct
        : insetPct;
      const targetY = position.includes("bottom")
        ? 100 - sizePct - insetPct
        : insetPct;

      handleCameraKeyframesChange((prev) => {
        const targetTime = clamp(
          currentTime,
          cameraClipRange.start,
          cameraClipRange.end || timelineDuration
        );
        const { x, y } = clampCameraPosition(
          targetX,
          targetY,
          cameraState.scale
        );
        const nextKeyframe: CameraKeyframe = {
          time: targetTime,
          x,
          y,
          scale: cameraState.scale,
          visible: true,
        };
        const tolerance = 0.05;
        const existingIndex = prev.findIndex(
          (keyframe) => Math.abs(keyframe.time - nextKeyframe.time) < tolerance
        );
        return existingIndex >= 0
          ? prev.map((keyframe, index) =>
              index === existingIndex ? nextKeyframe : keyframe
            )
          : [...prev, nextKeyframe].sort((a, b) => a.time - b.time);
      });
    },
    [
      cameraClipRange.end,
      cameraClipRange.start,
      cameraState.scale,
      currentTime,
      handleCameraKeyframesChange,
      timelineDuration,
    ]
  );

  const handleCameraDragStart = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      if (
        !cameraRect ||
        previewSurfaceSize.width <= 0 ||
        previewSurfaceSize.height <= 0
      ) {
        return;
      }

      if ((event.target as HTMLElement).closest("[data-camera-resize-handle]")) {
        return;
      }

      event.preventDefault();

      const startClientX = event.clientX;
      const startClientY = event.clientY;
      const startRect = cameraRect;

      const onMove = (moveEvent: MouseEvent) => {
        const nextX =
          ((startRect.x + (moveEvent.clientX - startClientX)) /
            previewSurfaceSize.width) *
          100;
        const nextY =
          ((startRect.y + (moveEvent.clientY - startClientY)) /
            previewSurfaceSize.height) *
          100;

        handleCameraKeyframesChange((prev) => {
          const targetTime = clamp(
            currentTime,
            cameraClipRange.start,
            cameraClipRange.end || timelineDuration
          );
          const { x, y } = clampCameraPosition(
            nextX,
            nextY,
            cameraState.scale
          );
          const nextKeyframe: CameraKeyframe = {
            time: targetTime,
            x,
            y,
            scale: cameraState.scale,
            visible: true,
          };
          const tolerance = 0.05;
          const existingIndex = prev.findIndex(
            (keyframe) => Math.abs(keyframe.time - nextKeyframe.time) < tolerance
          );
          return existingIndex >= 0
            ? prev.map((keyframe, index) =>
                index === existingIndex ? nextKeyframe : keyframe
              )
            : [...prev, nextKeyframe].sort((a, b) => a.time - b.time);
        });
      };

      const onUp = () => {
        window.removeEventListener("mousemove", onMove);
        window.removeEventListener("mouseup", onUp);
      };

      window.addEventListener("mousemove", onMove);
      window.addEventListener("mouseup", onUp);
    },
    [
      cameraClipRange.end,
      cameraClipRange.start,
      cameraRect,
      cameraState.scale,
      currentTime,
      handleCameraKeyframesChange,
      previewSurfaceSize.height,
      previewSurfaceSize.width,
      timelineDuration,
    ]
  );

  const startWebcamResize = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      if (!cameraRect) return;

      event.preventDefault();
      event.stopPropagation();

      const startClientX = event.clientX;
      const startSize = cameraRect.width;

      const onMove = (moveEvent: MouseEvent) => {
        const delta = moveEvent.clientX - startClientX;
        const nextSize = clamp(startSize + delta, 80, 320);
        const nextScale = getCameraScaleFromPreviewSize(
          nextSize,
          previewSurfaceSize
        );

        handleCameraKeyframesChange((prev) => {
          const targetTime = clamp(
            currentTime,
            cameraClipRange.start,
            cameraClipRange.end || timelineDuration
          );
          const baseState = evaluateCameraAtTime(prev, targetTime);
          const { x, y } = clampCameraPosition(
            baseState.x,
            baseState.y,
            nextScale
          );
          const nextKeyframe: CameraKeyframe = {
            time: targetTime,
            x,
            y,
            scale: nextScale,
            visible: true,
          };
          const tolerance = 0.05;
          const existingIndex = prev.findIndex(
            (keyframe) => Math.abs(keyframe.time - nextKeyframe.time) < tolerance
          );
          return existingIndex >= 0
            ? prev.map((keyframe, index) =>
                index === existingIndex ? nextKeyframe : keyframe
              )
            : [...prev, nextKeyframe].sort((a, b) => a.time - b.time);
        });
      };

      const onUp = () => {
        window.removeEventListener("mousemove", onMove);
        window.removeEventListener("mouseup", onUp);
      };

      window.addEventListener("mousemove", onMove);
      window.addEventListener("mouseup", onUp);
    },
    [
      cameraClipRange.end,
      cameraClipRange.start,
      cameraRect,
      currentTime,
      handleCameraKeyframesChange,
      previewSurfaceSize,
      timelineDuration,
    ]
  );

  useEffect(() => {
    const element = frameRef.current;
    if (!element) return;

    const measure = () => {
      const rect = element.getBoundingClientRect();
      setPreviewFrameSize((prev) =>
        nearlyEqual(prev.width, rect.width) &&
        nearlyEqual(prev.height, rect.height)
          ? prev
          : { width: rect.width, height: rect.height }
      );
    };

    measure();

    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", measure);
      return () => window.removeEventListener("resize", measure);
    }

    const observer = new ResizeObserver(() => measure());
    observer.observe(element);

    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const element = canvasRef.current;
    if (!element) return;

    const measure = () => {
      const rect = element.getBoundingClientRect();
      setPreviewSurfaceSize((prev) =>
        nearlyEqual(prev.width, rect.width) &&
        nearlyEqual(prev.height, rect.height)
          ? prev
          : { width: rect.width, height: rect.height }
      );
    };

    measure();

    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", measure);
      return () => window.removeEventListener("resize", measure);
    }

    const observer = new ResizeObserver(() => measure());
    observer.observe(element);

    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const previous = timelineSyncRef.current;
    const recordingChanged = previous.recordedVideoUrl !== recordedVideoUrl;
    const cameraSourceChanged =
      previous.cameraTimelineSource !== cameraTimelineSource;
    const durationChanged = !nearlyEqual(previous.videoDuration, videoDuration);
    const cursorDurationChanged = !nearlyEqual(
      previous.cursorDatasetDuration,
      cursorDatasetDuration
    );
    const zoomPropsChanged = !areZoomKeyframesEqual(
      previous.zoomKeyframes,
      externalKeyframes
    );
    const cameraPropsChanged = !areCameraKeyframesEqual(
      previous.cameraKeyframes,
      resolvedInitialCameraKeyframes
    );

    timelineSyncRef.current = {
      recordedVideoUrl,
      cameraTimelineSource,
      videoDuration,
      cursorDatasetDuration,
      zoomKeyframes: externalKeyframes,
      cameraKeyframes: resolvedInitialCameraKeyframes,
    };

    if (
      !recordingChanged &&
      !cameraSourceChanged &&
      !durationChanged &&
      !cursorDurationChanged &&
      !zoomPropsChanged &&
      !cameraPropsChanged
    ) {
      return;
    }

    setEditorTimelineState((prevTimeline) => {
      const prevScreenClip = getClipById(prevTimeline, SCREEN_CLIP_ID);
      const prevCameraClip = getClipById(prevTimeline, CAMERA_CLIP_ID);
      const prevZoomKeyframes = prevScreenClip
        ? timelineKeyframesToZoomKeyframes(prevScreenClip.keyframes)
        : [];
      const prevCameraLayerKeyframes = prevCameraClip
        ? timelineKeyframesToCameraKeyframes(prevCameraClip.keyframes)
        : [];

      const nextZoomKeyframes =
        recordingChanged || zoomPropsChanged
          ? externalKeyframes
          : prevZoomKeyframes;
      const nextCameraKeyframes = !cameraTimelineSource
        ? []
        : recordingChanged || cameraSourceChanged || cameraPropsChanged
          ? resolvedInitialCameraKeyframes
          : prevCameraLayerKeyframes;
      const previousDuration = prevTimeline.duration;
      const nextDuration = Math.max(
        1,
        recordingChanged ? 0 : previousDuration,
        videoDuration,
        cursorDatasetDuration,
        getMaxTime(nextZoomKeyframes),
        getMaxTime(nextCameraKeyframes)
      );
      const prevScreenEnd = prevScreenClip?.end ?? previousDuration;
      const prevCameraEnd = prevCameraClip?.end ?? previousDuration;
      const timelineBoundsChanged = durationChanged || cursorDurationChanged;
      const shouldStretchScreenEnd =
        timelineBoundsChanged && nearlyEqual(prevScreenEnd, previousDuration);
      const shouldStretchCameraEnd =
        timelineBoundsChanged && nearlyEqual(prevCameraEnd, previousDuration);

      const nextTimeline = buildEditorTimelineState({
        currentTime: recordingChanged
          ? 0
          : clamp(prevTimeline.currentTime, 0, nextDuration),
        duration: nextDuration,
        recordedVideoUrl,
        cameraVideoUrl: cameraTimelineSource,
        zoomKeyframes: nextZoomKeyframes,
        cameraKeyframes: nextCameraKeyframes,
        trimStartTime: recordingChanged ? 0 : prevScreenClip?.start ?? 0,
        trimEndTime: recordingChanged
          ? nextDuration
          : shouldStretchScreenEnd
            ? nextDuration
            : Math.min(prevScreenEnd, nextDuration),
        cameraClipStartTime: !cameraTimelineSource
          ? 0
          : recordingChanged || cameraSourceChanged
            ? 0
            : prevCameraClip?.start ?? 0,
        cameraClipEndTime: !cameraTimelineSource
          ? 0
          : recordingChanged || cameraSourceChanged
            ? nextDuration
            : shouldStretchCameraEnd
              ? nextDuration
              : Math.min(prevCameraEnd, nextDuration),
      });

      return areTimelineStatesEqual(prevTimeline, nextTimeline)
        ? prevTimeline
        : nextTimeline;
    });
  }, [
    cameraTimelineSource,
    externalKeyframes,
    recordedVideoUrl,
    resolvedInitialCameraKeyframes,
    cursorDatasetDuration,
    videoDuration,
  ]);

  const timelineState = editorTimelineState;

  const handleTimelineChange = useCallback(
    (nextTimeline: TimelineState) => {
      setEditorTimelineState(nextTimeline);

      const nextScreenClip = getClipById(nextTimeline, SCREEN_CLIP_ID);
      const nextCameraClip = getClipById(nextTimeline, CAMERA_CLIP_ID);

      onZoomKeyframesChange?.(
        nextScreenClip
          ? timelineKeyframesToZoomKeyframes(nextScreenClip.keyframes)
          : []
      );
      onCameraKeyframesChange?.(
        nextCameraClip
          ? timelineKeyframesToCameraKeyframes(nextCameraClip.keyframes)
          : []
      );
    },
    [onCameraKeyframesChange, onZoomKeyframesChange]
  );

  // ── User-triggered: Add a zoom keyframe at the current playhead position ────
  // Safe: pure state update, never fires inside animation loop
  const addZoomKeyframe = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    const time = video.currentTime;
    if (!Number.isFinite(time)) return;

    const newKeyframe: ZoomKeyframe = {
      time,
      originX: 50,
      originY: 50,
      scale: 1.5,
      duration: 0.4,
      easing: "easeOut",
      source: "click",
      label: "Manual",
    };

    setEditableKeyframes((prev) => {
      // Avoid duplicate at same time (within 0.1s)
      const hasDuplicate = prev.some((kf) => Math.abs(kf.time - time) < 0.1);
      if (hasDuplicate) return prev;
      return [...prev, newKeyframe].sort((a, b) => a.time - b.time);
    });
  }, []);

  // Show pipeline tab in sidebar
  const [showPipelineTab, setShowPipelineTab] = useState(false);

  // ── Event-Driven Cursor Engine ─────────────────────────────────────────────
  // Single source of truth for cursor position + click-driven zoom.
  //  - OS cursor: hidden in canvas zone via injected CSS
  //  - Custom cursor: composited INSIDE the video layer (motion.div below)
  //  - Click events: the ONLY zoom trigger — fires zoom at exact click coords
  //  - Preview == export: same interpolation function used in both
  const cursor = useEventDrivenCursor({
    legacyEvents: effectiveMouseEvents,
    hasRecording: effectiveMouseEvents.length > 0,
    isPlaying,
    autoZoom,
    smooth: smoothCursor,
    canvasRef,
    videoRef,
  });

  const {
    cursorLeft,
    cursorTop,
    zoomOriginX,
    zoomOriginY,
    zoomScaleMV,
    isClickZoomActive,
    activeZoomTrigger,
    zoomScale: engineZoomScale,
    startPlayback,
    stopPlayback,
    onCanvasMouseMove,
    onCanvasMouseLeave,
    onCanvasPointerDown,
    onCanvasPointerUp,
    onCanvasPointerLeave,
    debugSnapshot,
  } = cursor;

  // ── Keyframe-driven zoom MotionValues ──────────────────────────────────────
  // When keyframes are available AND video is playing, override the event-driven
  // zoom with the deterministic keyframe timeline. This is the SAME function
  // the export compositor uses — preview == export guaranteed.
  const kfRawScale = useMotionValue(1);
  const kfRawOriginX = useMotionValue(50);
  const kfRawOriginY = useMotionValue(50);
  const kfScaleMV = useSpring(kfRawScale, { stiffness: 160, damping: 26 });
  const kfOriginX = useTransform(useSpring(kfRawOriginX, { stiffness: 160, damping: 26 }), (v) => v / 100);
  const kfOriginY = useTransform(useSpring(kfRawOriginY, { stiffness: 160, damping: 26 }), (v) => v / 100);

  // ── Cursor-follow zoom MotionValues ───────────────────────────────────────
  // Normalized [0..1] origin driven by mouse position on the canvas.
  // Spring-smoothed so motion is fluid — no jitter.
  const fcRawOriginX = useMotionValue(0.5);
  const fcRawOriginY = useMotionValue(0.5);
  const fcOriginX = useSpring(fcRawOriginX, { stiffness: 120, damping: 22 });
  const fcOriginY = useSpring(fcRawOriginY, { stiffness: 120, damping: 22 });

  // Ref that the mousemove handler writes to — never triggers re-renders
  const cursorNormRef = useRef({ x: 0.5, y: 0.5 });
  // LERP-smoothed cursor position — eliminates raw input jitter before spring
  const smoothCursorRef = useRef({ x: 0.5, y: 0.5 });
  // LERP-smoothed zoom scale — prevents scale snapping/jitter
  const smoothZoomRef = useRef(1);

  // Derived: use keyframe zoom if keyframes exist + video is playing, else event-driven.
  // NOTE: These values are NOT applied in DOM preview (no CSS transforms on video).
  // They are kept for future use by the export compositor / debug overlay only.
  const hasKeyframes = editableKeyframes.length > 0;
  // Gate zoom scale behind the autoZoom toggle (used in debug display only)
  const zoomScale = autoZoom ? engineZoomScale : 1;

  // Debug display state — updated via useMotionValueEvent to avoid re-renders
  const [debugDisplay, setDebugDisplay] = useState({ cursorX: 50, cursorY: 50, zoomX: 50, zoomY: 50, scale: 1 });
  useMotionValueEvent(zoomScaleMV, "change", () => {
    if (showDebug) {
      const snap = debugSnapshot.current;
      setDebugDisplay({ cursorX: snap.cursorX, cursorY: snap.cursorY, zoomX: snap.zoomX, zoomY: snap.zoomY, scale: snap.scale });
    }
  });

  // Wrap canvas pointer-down: fires cursor engine zoom + records timeline keyframe.
  // Using onPointerDown (not onClick) for reliable Windows behaviour.
  // pointer capture is set inside the hook — prevents event loss on rapid moves.
  const handleCanvasPointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      onCanvasPointerDown(e);
      if (!autoZoom) return;
      // Sync keyframe to current playhead position
      const markerPos = playheadRef.current;
      setZoomMarkers((prev) => [
        ...prev.filter((m) => Math.abs(m - markerPos) > 2),
        markerPos,
      ]);
    },
    [onCanvasPointerDown, autoZoom]
  );

  // Keep legacy click handler for browsers that may not fire pointerdown
  const handleCanvasClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      cursor.onCanvasClick(e);
    },
    [cursor]
  );

  // ── Inject cursor-hide style (only when custom cursor is enabled) ──────────
  // When useCustomCursor is ON: hide OS cursor inside canvas zone so ONLY the
  // custom overlay (motion.div) is visible — eliminates the duplicate cursor.
  // When OFF: OS cursor is visible, custom overlay is not rendered.
  // Timeline zone always restores normal cursor regardless.
  useEffect(() => {
    // Always inject timeline restore rules (safe, always needed)
    const style = document.createElement("style");
    style.id = "editor-cursor-hide";
    style.textContent = `
      ${useCustomCursor ? `
      /* Hide OS cursor in canvas zone when custom cursor is active */
      .editor-canvas-zone,
      .editor-canvas-zone *,
      .editor-canvas-zone video,
      .editor-canvas-zone video::-webkit-media-controls,
      .editor-canvas-zone img,
      .editor-canvas-zone canvas,
      .editor-canvas-zone button,
      .editor-canvas-zone [role="button"],
      .editor-canvas-zone [class*="cursor"] {
        cursor: none !important;
      }` : ""}
      /* Always restore normal cursor in timeline / controls zone */
      .editor-timeline-zone,
      .editor-timeline-zone *,
      .editor-timeline-zone button,
      .editor-timeline-zone [role="button"] {
        cursor: auto !important;
      }
      .editor-timeline-zone [class*="cursor-pointer"],
      .editor-timeline-zone [data-cursor="pointer"] {
        cursor: pointer !important;
      }
      .editor-timeline-zone [class*="cursor-grab"] {
        cursor: grab !important;
      }
      .editor-timeline-zone [class*="cursor-grabbing"],
      .editor-timeline-zone [class*="active:cursor-grabbing"]:active {
        cursor: grabbing !important;
      }
      /* Windows: prevent browser scroll/touch from interfering with pointer capture */
      .editor-canvas-zone {
        touch-action: none;
        -ms-touch-action: none;
        -webkit-user-select: none;
        user-select: none;
      }
    `;
    document.head.appendChild(style);
    return () => {
      const el = document.getElementById("editor-cursor-hide");
      if (el) document.head.removeChild(el);
    };
  }, [useCustomCursor]);

  // ── Cursor-follow zoom: throttled mousemove on canvas ─────────────────────
  // ── isPlaying ref — lets event handlers read current playing state without
  // stale closures (re-registering listeners every time isPlaying changes would
  // cause flicker). Written synchronously whenever isPlaying changes.
  const isPlayingRef = useRef(false);
  useEffect(() => { isPlayingRef.current = isPlaying; }, [isPlaying]);

  // ── Cursor-follow zoom: throttled mousemove on canvas ─────────────────────
  // Only attaches when followCursorZoom is ON.
  // RULE: follow-cursor must ONLY run when NOT playing — during playback,
  // cursor position comes exclusively from recorded timeline data.
  // Uses a ticking flag + RAF to guarantee no more than one position read per frame.
  useEffect(() => {
    if (!followCursorZoom) {
      // Reset to center when disabled so zooms re-anchor to middle
      cursorNormRef.current = { x: 0.5, y: 0.5 };
      smoothCursorRef.current = { x: 0.5, y: 0.5 };
      fcRawOriginX.set(0.5);
      fcRawOriginY.set(0.5);
      return;
    }

    let ticking = false;

    // CURSOR_SMOOTH: how fast smoothed cursor chases raw cursor (0.1=slow, 0.25=fast)
    const CURSOR_SMOOTH = 0.15;

    const handleMove = (e: MouseEvent) => {
      // FIX: Block live-mouse follow-cursor when video is playing.
      // During playback, cursor origin is driven by recorded timeline data only.
      if (isPlayingRef.current) return;

      if (ticking) return;
      ticking = true;
      requestAnimationFrame(() => {
        const rect = canvasRef.current?.getBoundingClientRect();
        if (rect) {
          // 1. Write raw position into cursorNormRef (target)
          cursorNormRef.current = {
            x: Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)),
            y: Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height)),
          };
          // 2. LERP smoothed position toward target — eliminates raw-input jitter
          const sc = smoothCursorRef.current;
          const cn = cursorNormRef.current;
          sc.x = lerp(sc.x, cn.x, CURSOR_SMOOTH);
          sc.y = lerp(sc.y, cn.y, CURSOR_SMOOTH);
          // 3. Push smoothed value into MotionValue — spring adds final polish
          fcRawOriginX.set(sc.x);
          fcRawOriginY.set(sc.y);
        }
        ticking = false;
      });
    };

    window.addEventListener("mousemove", handleMove, { passive: true });
    return () => window.removeEventListener("mousemove", handleMove);
  }, [followCursorZoom]);

  // ── Playback controls ──────────────────────────────────────────────────────
  const togglePlay = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) {
      v.play().catch(() => {});
      bgVideoRef.current?.play().catch(() => {});
      audioRef.current?.play().catch(() => {});
      setIsPlaying(true);
      startPlayback();
    } else {
      v.pause();
      bgVideoRef.current?.pause();
      audioRef.current?.pause();
      setIsPlaying(false);
      stopPlayback();
    }
  }, [startPlayback, stopPlayback]);

  const toggleAudioMute = useCallback(() => {
    const audio = audioRef.current;
    if (audio) audio.muted = !audio.muted;
    setIsAudioMuted((prev) => !prev);
  }, []);

  // ── Sync bg video currentTime with main video on seek ──────────────────────
  useEffect(() => {
    const main = videoRef.current;
    const bg = bgVideoRef.current;
    if (!main || !bg) return;
    const onSeeked = () => { bg.currentTime = main.currentTime; };
    main.addEventListener("seeked", onSeeked);
    return () => main.removeEventListener("seeked", onSeeked);
  }, [recordedVideoUrl]);

  // ── Sync audio currentTime with main video on seek ─────────────────────────
  useEffect(() => {
    const main = videoRef.current;
    if (!main) return;
    const onSeeked = () => {
      const audio = audioRef.current;
      if (audio) audio.currentTime = main.currentTime;
    };
    main.addEventListener("seeked", onSeeked);
    return () => main.removeEventListener("seeked", onSeeked);
  }, [recordedVideoUrl]);

  // Sync UI time with video — RAF-driven for smooth, lag-free playhead
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;

    const tick = () => {
      // Skip update while user is scrubbing (avoids fighting the seek drag)
      if (!isTimelineSeeking.current && Number.isFinite(v.currentTime)) {
        const safeCurrent = v.currentTime;
        playheadRef.current = timeToPercent(
          safeCurrent,
          timelineDuration || v.duration || 1
        );
        setCurrentTime(safeCurrent);

        const resolvedDuration = getFiniteMediaDuration(v.duration);
        if (!videoDuration && resolvedDuration) {
          setVideoDuration(resolvedDuration);
        }

        // Drive keyframe zoom MotionValues in sync with video time
        if (autoZoom && editableKeyframes.length > 0) {
          const kzState = getTransformAtTime(timelineState, safeCurrent);
          // LERP-smooth zoom scale before feeding the spring — prevents scale snapping
          // ZOOM_SMOOTH: 0.08=cinematic-slow, 0.12=balanced, 0.2=snappy
          const ZOOM_SMOOTH = 0.1;
          smoothZoomRef.current = lerp(smoothZoomRef.current, kzState.zoom, ZOOM_SMOOTH);
          kfRawScale.set(smoothZoomRef.current);
          kfRawOriginX.set(kzState.x);
          kfRawOriginY.set(kzState.y);
        }
      }

      rafRef.current = requestAnimationFrame(tick);
    };

    rafRef.current = requestAnimationFrame(tick);

    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [videoDuration, autoZoom, editableKeyframes, kfRawScale, kfRawOriginX, kfRawOriginY, timelineDuration]);

  // Handle video end — reset play state
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;

    const handleEnd = () => {
      setIsPlaying(false);
      stopPlayback();
      audioRef.current?.pause();
    };

    v.addEventListener("ended", handleEnd);
    return () => v.removeEventListener("ended", handleEnd);
  }, [stopPlayback]);

  // ── Timeline seek helpers ──────────────────────────────────────────────────
  const seekToPercent = useCallback((pct: number) => {
    const v = videoRef.current;
    if (!v || !v.duration || !Number.isFinite(v.duration)) return;
    const clamped = clamp(pct, 0, 100);
    const targetTime = clamp(
      percentToTime(clamped, timelineDuration),
      0,
      v.duration
    );
    safeSeek(v, targetTime);
    playheadRef.current = clamped;
    setCurrentTime(targetTime);
  }, [setCurrentTime, timelineDuration]);

  // ── Preview seek — called while dragging timeline, gives real-time video update ──
  // Safe: only fires on user interaction, never in a loop
  const previewSeek = useCallback((time: number) => {
    if (!Number.isFinite(time)) return;
    const v = videoRef.current;
    if (!v || !v.duration || !Number.isFinite(v.duration)) return;
    isTimelineSeeking.current = true;
    const targetTime = clamp(time, 0, v.duration);
    safeSeek(v, targetTime);
    setCurrentTime(targetTime);
  }, [setCurrentTime]);

  const getTimelinePercent = useCallback((e: React.MouseEvent | MouseEvent): number => {
    const el = timelineRef.current;
    if (!el) return 0;
    const rect = el.getBoundingClientRect();
    return Math.max(0, Math.min(100, ((e.clientX - rect.left) / rect.width) * 100));
  }, []);

  const handleTimelineMouseDown = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    // Only seek on main track click (not trim handle)
    const target = e.target as HTMLElement;
    if (target.closest("[data-trim-handle]")) return;
    setIsDraggingPlayhead(true);
    isTimelineSeeking.current = true;
    const pct = getTimelinePercent(e);
    seekToPercent(pct);

    const onMove = (ev: MouseEvent) => {
      seekToPercent(getTimelinePercent(ev));
    };
    const onUp = () => {
      setIsDraggingPlayhead(false);
      isTimelineSeeking.current = false;
      document.removeEventListener("mousemove", onMove);
      document.removeEventListener("mouseup", onUp);
    };
    document.addEventListener("mousemove", onMove);
    document.addEventListener("mouseup", onUp);
  }, [getTimelinePercent, seekToPercent]);

  const handleTrimHandleMouseDown = useCallback((
    e: React.MouseEvent<HTMLDivElement>,
    handle: "start" | "end"
  ) => {
    e.stopPropagation();
    setIsDraggingTrim(handle);

    const onMove = (ev: MouseEvent) => {
      const pct = getTimelinePercent(ev);
      if (handle === "start") {
        setTrimStart(Math.min(pct, trimEnd - 2));
      } else {
        setTrimEnd(Math.max(pct, trimStart + 2));
      }
    };
    const onUp = () => {
      setIsDraggingTrim(null);
      document.removeEventListener("mousemove", onMove);
      document.removeEventListener("mouseup", onUp);
    };
    document.addEventListener("mousemove", onMove);
    document.addEventListener("mouseup", onUp);
  }, [getTimelinePercent, trimStart, trimEnd]);

  // Right panel tab state
  const [rightPanelTab, setRightPanelTab] = useState<"design" | "cursor" | "camera" | "pipeline">("design");

  return (
    <div className={cn("fixed inset-0 z-50 flex flex-col", isDark ? "bg-[#0a0a0f]" : "bg-[#f4f4f8]")}>
      {/* ── Top Bar ──────────────────────────────────────────────────── */}
      <div className={cn("h-12 border-b flex items-center justify-between px-3 backdrop-blur-sm shrink-0 cursor-auto", isDark ? "border-white/[0.06] bg-[#0d0d14]/80" : "border-black/[0.08] bg-white/80")}>
        <div className="flex items-center gap-2.5">
          <Button
            variant="ghost"
            size="icon"
            onClick={onBack}
            className={cn("h-7 w-7 rounded-lg", isDark ? "hover:bg-white/10 text-white/60 hover:text-white" : "hover:bg-black/10 text-black/50 hover:text-black")}
          >
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <div className={cn("h-3.5 w-px", isDark ? "bg-white/10" : "bg-black/10")} />
          <div className="flex items-center gap-2">
            <span className={cn("text-sm font-semibold", isDark ? "text-white/90" : "text-black/80")}>Untitled Recording</span>
            {isBrowserFallback && (
              <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-amber-500/15 border border-amber-500/25 text-amber-400 font-medium">Browser</span>
            )}
          </div>
        </div>

        {/* Center — playback time */}
        <div className={cn("absolute left-1/2 -translate-x-1/2 flex items-center gap-1.5 text-xs font-mono", isDark ? "text-white/50" : "text-black/40")}>
          <span className={cn("font-semibold tabular-nums", isDark ? "text-white/80" : "text-black/70")}>{formatTime(currentTime)}</span>
          <span>/</span>
          <span className="tabular-nums">{videoDuration > 0 ? formatTime(timelineDuration) : "--:--"}</span>
        </div>

        <div className="flex items-center gap-1.5">
          {/* Theme toggle */}
          <Button
            variant="ghost"
            size="icon"
            onClick={() => {
              const next = isDark ? "light" : "dark";
              setUiTheme(next);
            }}
            className={cn("h-7 w-7 rounded-lg", isDark ? "hover:bg-white/10 text-white/50 hover:text-white" : "hover:bg-black/10 text-black/40 hover:text-black")}
            title={isDark ? "Switch to Light Mode" : "Switch to Dark Mode"}
          >
            {isDark ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
          </Button>
          <Button
            variant="ghost"
            size="icon"
            onClick={() => setShowDebug((v) => !v)}
            className={cn("h-7 w-7 rounded-lg", showDebug ? "bg-purple-500/20 text-purple-400" : isDark ? "hover:bg-white/10 text-white/50 hover:text-white" : "hover:bg-black/10 text-black/40 hover:text-black")}
            title="Debug overlay"
          >
            <Bug className="h-3.5 w-3.5" />
          </Button>
          <Button
            onClick={() =>
              onExport({
                zoomKeyframes: editableKeyframes,
                cameraKeyframes,
                timelineState,
                scene: sceneConfig,
                cameraShape: webcamShape === "ellipse" ? "circle" : "rounded",
              })
            }
            size="sm"
            className="h-7 gap-1.5 px-3 text-xs bg-gradient-to-r from-purple-600 to-blue-600 hover:from-purple-500 hover:to-blue-500 shadow-md shadow-purple-500/20 text-white border-0 rounded-lg font-semibold"
          >
            <Download className="h-3 w-3" />
            Export
          </Button>
        </div>
      </div>

      {/* ── Main body — grid: [canvas 1fr] [right-icon-strip 48px] [right-panel 256px] */}
      <div
        style={{
          flex: "1 1 0",
          minHeight: 0,
          display: "grid",
          gridTemplateColumns: "1fr 48px 256px",
          overflow: "hidden",
        }}
      >
        {/* ── Right Icon-Tab Panel ─────────────────────────────────────── */}
        {/* Icon strip (far right) */}
        <div className={cn("flex flex-col items-center gap-1 w-12 border-r py-3 shrink-0 cursor-auto order-last", isDark ? "border-white/[0.06] bg-[#0d0d14]/60" : "border-black/[0.06] bg-white/60")}>
          {(["design", "cursor", "camera", "pipeline"] as const).map((tab) => {
            const icons = {
              design: <Layout className="h-4 w-4" />,
              cursor: <MousePointer2 className="h-4 w-4" />,
              camera: <Camera className="h-4 w-4" />,
              pipeline: <Cpu className="h-4 w-4" />,
            };
            return (
              <button
                key={tab}
                onClick={() => setRightPanelTab(tab)}
                title={tab.charAt(0).toUpperCase() + tab.slice(1)}
                className={cn(
                  "w-8 h-8 rounded-xl flex items-center justify-center transition-all",
                  rightPanelTab === tab
                    ? "bg-purple-500/20 text-purple-400 shadow-[0_0_10px_rgba(168,85,247,0.2)]"
                    : isDark ? "text-white/30 hover:text-white/70 hover:bg-white/5" : "text-black/30 hover:text-black/70 hover:bg-black/5"
                )}
              >
                {icons[tab]}
              </button>
            );
          })}
        </div>

        {/* Expanded panel content (slides in) */}
        <div className={cn("w-64 border-r overflow-y-auto shrink-0 cursor-auto order-last", isDark ? "border-white/[0.06] bg-[#0d0d14]/50 text-white" : "border-black/[0.06] bg-white/50 text-black")}>
          <div className={cn("px-4 py-3 border-b", isDark ? "border-white/[0.06]" : "border-black/[0.06]")}>
            <span className={cn("text-[11px] font-semibold uppercase tracking-widest", isDark ? "text-white/30" : "text-black/30")}>
              {rightPanelTab === "design" && "Background & Style"}
              {rightPanelTab === "cursor" && "Cursor"}
              {rightPanelTab === "camera" && "Face Cam"}
              {rightPanelTab === "pipeline" && "Capture Pipeline"}
            </span>
          </div>
          <div className="p-4 space-y-4">

            {/* ── DESIGN TAB ─── */}
            {rightPanelTab === "design" && (
              <>
                <SidebarSection
                  icon={<Wand2 className="h-4 w-4 text-purple-400" />}
                  title="Auto Zoom"
                >
                  {isBrowserFallback && (
                    <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-2.5 space-y-1">
                      <div className="flex items-center gap-1.5 text-amber-400 font-medium text-[11px]">
                        <AlertTriangle size={11} />
                        <span>Requires native mode</span>
                      </div>
                    </div>
                  )}
                  <div className={cn(
                    "flex items-center justify-between p-3 rounded-xl border",
                    isDark ? "bg-white/[0.04] border-white/[0.07]" : "bg-black/[0.03] border-black/[0.07]",
                    isBrowserFallback && "opacity-50"
                  )}>
                    <div>
                      <div className="flex items-center gap-1.5">
                        <p className={cn("text-xs font-medium", isDark ? "text-white/80" : "text-black/70")}>Smart Zoom</p>
                        {isBrowserFallback && <Lock size={10} className="text-amber-400/70" />}
                      </div>
                      <p className={cn("text-[10px] mt-0.5", isDark ? "text-white/40" : "text-black/40")}>Cursor-follow · locks on clicks</p>
                    </div>
                    <Switch checked={autoZoom} onCheckedChange={setAutoZoom} className="scale-90" disabled={isBrowserFallback} />
                  </div>
                  {autoZoom && !isBrowserFallback && (
                    <div className="space-y-1.5">
                      <div className="flex items-center gap-2 px-2 py-1.5 rounded-lg bg-purple-500/8 border border-purple-500/15 text-[10px] text-purple-300/80">
                        <ZoomIn className="h-3 w-3 shrink-0" />
                        <span>{effectiveMouseEvents.length > 0 ? `${effectiveMouseEvents.length.toLocaleString()} samples · ${effectiveMouseEvents.filter(e => e.click).length} clicks` : "No cursor data"}</span>
                      </div>
                      <div className="flex items-center justify-between px-1">
                        <Label className={cn("text-[11px]", isDark ? "text-white/40" : "text-black/40")}>Follow Cursor</Label>
                        <Switch checked={followCursorZoom} onCheckedChange={setFollowCursorZoom} className="scale-90" />
                      </div>
                    </div>
                  )}
                </SidebarSection>

                <div className={cn("h-px", isDark ? "bg-white/[0.06]" : "bg-black/[0.06]")} />

                <SidebarSection icon={<Layout className="h-4 w-4 text-blue-400" />} title="Background">
                  <div className="grid grid-cols-6 gap-2">
                    {backgroundPresets.map((bg) => (
                      <button
                        key={bg.id}
                        title={bg.label}
                        className={cn(
                          "w-8 h-8 rounded-full ring-2 ring-offset-2 transition-all hover:scale-110",
                          isDark ? "ring-offset-[#0d0d14]" : "ring-offset-[#f4f4f8]",
                          bg.swatchClass,
                          backgroundId === bg.id ? "ring-purple-500" : "ring-transparent"
                        )}
                        onClick={() => setBackgroundId(bg.id)}
                      />
                    ))}
                  </div>

                </SidebarSection>

                <div className={cn("h-px", isDark ? "bg-white/[0.06]" : "bg-black/[0.06]")} />

                <SidebarSection icon={<Monitor className="h-4 w-4 text-green-400" />} title="Video Style">
                  <SliderRow label="Corner Radius" value={borderRadius} onChange={setBorderRadius} max={32} unit="px" />
                  <SliderRow label="Drop Shadow" value={shadow} onChange={setShadow} max={100} unit="%" />
                  {/* Aspect Ratio control */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between px-0.5">
                      <span className={cn("text-[11px]", isDark ? "text-white/40" : "text-black/40")}>Aspect Ratio</span>
                      <div className="flex items-center gap-1.5">
                        <span className={cn("text-[10px] font-mono", isDark ? "text-white/30" : "text-black/30")}>{autoFit ? "auto" : aspectRatio}</span>
                        <Switch
                          checked={autoFit}
                          onCheckedChange={(v) => {
                            setAutoFit(v);
                            if (v && videoRef.current?.videoWidth) {
                              setAspectRatio(detectBestRatio(videoRef.current));
                            }
                          }}
                          className="scale-90"
                          title="Auto-detect from video"
                        />
                      </div>
                    </div>
                    {/* Ratio pills */}
                    <div className="grid grid-cols-3 gap-1">
                      {(["16:9", "4:3", "1:1", "9:16", "21:9", "native"] as const).map((r) => (
                        <button
                          key={r}
                          onClick={() => { setAspectRatio(r); setAutoFit(false); }}
                          className={cn(
                            "text-[10px] py-1 px-1 rounded-lg border font-mono transition-all",
                            !autoFit && aspectRatio === r
                              ? "bg-green-500/20 border-green-500/50 text-green-300"
                              : autoFit
                              ? isDark ? "border-white/[0.06] text-white/20 cursor-default" : "border-black/[0.06] text-black/20 cursor-default"
                              : isDark ? "border-white/[0.07] text-white/40 hover:border-white/20 hover:text-white/60" : "border-black/[0.07] text-black/40 hover:border-black/20 hover:text-black/60"
                          )}
                        >
                          {r === "native" ? "Auto" : r}
                        </button>
                      ))}
                    </div>
                  </div>
                </SidebarSection>
              </>
            )}

            {/* ── CURSOR TAB ─── */}
            {rightPanelTab === "cursor" && (
              <SidebarSection icon={<MousePointer2 className="h-4 w-4 text-amber-400" />} title="Cursor">
                {isBrowserFallback ? (
                  <div className="flex items-center gap-2 px-2 py-1.5 rounded-lg bg-amber-500/10 border border-amber-500/20 text-[10px] text-amber-400/90">
                    <AlertTriangle className="h-3 w-3 shrink-0" />
                    <span>Unsupported in browser mode</span>
                  </div>
                ) : (
                  <div className="flex items-center gap-2 px-2 py-1.5 rounded-lg bg-amber-500/8 border border-amber-500/15 text-[10px] text-amber-300/80">
                    <MousePointer2 className="h-3 w-3 shrink-0" />
                    <span>Native Windows · Supported</span>
                  </div>
                )}
                <div className="flex items-center justify-between">
                  <div>
                    <Label className={cn("text-[11px]", isDark ? "text-white/50" : "text-black/50")}>Custom Cursor</Label>
                    <p className={cn("text-[10px] mt-0.5", isDark ? "text-white/30" : "text-black/30")}>Replace OS cursor with overlay</p>
                  </div>
                  <Switch checked={useCustomCursor} onCheckedChange={setUseCustomCursor} className="scale-90" />
                </div>
                <div className="flex items-center justify-between">
                  <div>
                    <Label className={cn("text-[11px]", isDark ? "text-white/50" : "text-black/50")}>Click Effect</Label>
                    <p className={cn("text-[10px] mt-0.5", isDark ? "text-white/30" : "text-black/30")}>Ripple animation on click</p>
                  </div>
                  <Switch checked={enableClickEffect} onCheckedChange={setEnableClickEffect} className="scale-90" />
                </div>
                {useCustomCursor && (
                  <>
                    <div className="flex items-center justify-between">
                      <Label className={cn("text-[11px]", isDark ? "text-white/50" : "text-black/50")}>Smooth Movement</Label>
                      <Switch checked={smoothCursor} onCheckedChange={setSmoothCursor} className="scale-90" />
                    </div>
                    <SliderRow label="Size" value={cursorSize} onChange={setCursorSize} min={50} max={200} step={10} unit="%" />
                  </>
                )}
              </SidebarSection>
            )}

            {/* ── CAMERA TAB ─── */}
            {rightPanelTab === "camera" && (
              <SidebarSection icon={<Camera className="h-4 w-4 text-pink-400" />} title="Face Cam">
                <div className={cn("flex items-center justify-between p-3 rounded-xl border", isDark ? "bg-white/[0.04] border-white/[0.07]" : "bg-black/[0.03] border-black/[0.07]")}>
                  <div>
                    <p className={cn("text-xs font-medium", isDark ? "text-white/80" : "text-black/70")}>Show Webcam</p>
                    <p className={cn("text-[10px] mt-0.5", isDark ? "text-white/40" : "text-black/40")}>Overlay face on video</p>
                  </div>
                  <Switch checked={showWebcam} onCheckedChange={setShowWebcam} className="scale-90" />
                </div>
                {showWebcam && (
                  <div className="space-y-3 mt-1">
                    <div className="space-y-1.5">
                      <p className={cn("text-[11px]", isDark ? "text-white/40" : "text-black/40")}>Shape</p>
                      <div className="grid grid-cols-2 gap-2">
                        {(["ellipse", "rectangle"] as const).map((shape) => (
                          <button
                            key={shape}
                            onClick={() => setWebcamShape(shape)}
                            className={cn(
                              "flex flex-col items-center gap-1.5 p-2 rounded-lg border text-xs font-medium transition-all",
                              webcamShape === shape
                                ? "bg-pink-500/20 border-pink-500/50 text-pink-300"
                                : isDark ? "border-white/[0.07] text-white/40 hover:border-white/20" : "border-black/[0.07] text-black/40 hover:border-black/20"
                            )}
                          >
                            <div className={cn("w-8 h-6 bg-gradient-to-br from-pink-500/60 to-purple-500/60 border border-white/20", shape === "ellipse" ? "rounded-full" : "rounded-sm")} />
                            {shape === "ellipse" ? "Circle" : "Rect"}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="space-y-1.5">
                      <p className="text-[11px] text-white/40">Position</p>
                      <div className="grid grid-cols-2 gap-1.5">
                        {(["bottom-right", "bottom-left", "top-right", "top-left"] as const).map((pos) => (
                          <button
                            key={pos}
                            onClick={() => setWebcamPos(pos)}
                            className={cn(
                              "text-[11px] py-1 px-2 rounded-lg border transition-all",
                              webcamPos === pos
                                ? "bg-pink-500/20 border-pink-500/50 text-pink-300"
                                : "border-white/[0.07] text-white/40 hover:border-white/20"
                            )}
                          >
                            {pos.replace("-", " ")}
                          </button>
                        ))}
                      </div>
                    </div>
                    <SliderRow label="Size" value={webcamSize} onChange={setWebcamSize} min={80} max={280} step={10} unit="px" />
                  </div>
                )}
              </SidebarSection>
            )}

            {/* ── PIPELINE TAB ─── */}
            {rightPanelTab === "pipeline" && (
              <SidebarSection icon={<Cpu className="h-4 w-4 text-blue-400" />} title="Capture Pipeline">
                <NativePipelineStatus
                  isNative={isNative}
                  captureMode={captureMode}
                  cursorDataset={cursorDataset ?? null}
                  zoomKeyframes={editableKeyframes}
                  liveSampleCount={liveSampleCount}
                />
              </SidebarSection>
            )}

          </div>
        </div>

        {/* ── Canvas + Timeline (center, fills remaining space) ──────── */}
        <div className={cn("flex flex-col flex-1 min-w-0 overflow-hidden editor-canvas-zone", useCustomCursor && "cursor-none")}>
          {/* preview-root — full-width fluid container */}
          <div
            className="preview-root"
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              width: "100%",
              flex: "1 1 0",
              minHeight: 0,
              overflow: "hidden",
              background: isDark
                ? undefined
                : "radial-gradient(ellipse at center, #e8e8f0 0%, #f0f0f6 100%)",
            }}
          >
            {/* canvas-stage — fills available space, centers composition */}
            <div
              className="canvas-stage"
              style={{
                width: "100%",
                height: "100%",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                padding: "40px 20px",
                boxSizing: "border-box",
              }}
            >
              {/* composition — the real wrapper: bg is the container, video sits inside */}
              <div
                ref={compositionRef}
                className="composition transition-all duration-500"
                style={{
                  position: "relative",
                  height: "min(55vh, 420px)",
                  aspectRatio: autoFit
                    ? (isFinite(videoNativeRatio) && videoNativeRatio > 0 ? videoNativeRatio : 16 / 9)
                    : getSafeRatio(aspectRatio),
                  ["--aspect-ratio" as string]: autoFit
                    ? String(isFinite(videoNativeRatio) && videoNativeRatio > 0 ? videoNativeRatio : 16 / 9)
                    : String(getSafeRatio(aspectRatio)),
                  boxShadow: isDark
                    ? "0 0 0 1px rgba(255,255,255,0.05)"
                    : "0 0 0 1px rgba(15,23,42,0.08)",
                  overflow: "hidden",
                  background: "transparent",
                }}
              >
                {/* composition-bg — background layer (gradient / color / image) */}
                <div
                  className="composition-bg transition-all duration-500"
                  style={{
                    position: "absolute",
                    inset: 0,
                    zIndex: 0,
                    background: backgroundFillToCss(activeBackgroundPreset.fill),
                  }}
                />

                {/* video-frame — fixed outer frame; the card itself fits the source ratio */}
                <div
                  ref={frameRef}
                  style={{
                    position: "absolute",
                    inset: `${sceneConfig.cardPaddingPx}px`,
                    zIndex: 2,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                <div
                  style={{
                    position: "relative",
                    width: previewCardSize.width > 0 ? `${previewCardSize.width}px` : "100%",
                    height: previewCardSize.height > 0 ? `${previewCardSize.height}px` : "100%",
                    maxWidth: "100%",
                    maxHeight: "100%",
                    borderRadius: `${sceneConfig.borderRadiusPx}px`,
                    boxShadow: previewCardShadow,
                    overflow: "hidden",
                    background: "transparent",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                  ref={canvasRef}
                  onClick={handleCanvasClick}
                  onPointerDown={handleCanvasPointerDown}
                  onPointerUp={onCanvasPointerUp}
                  onPointerLeave={onCanvasPointerLeave}
                  onMouseMove={onCanvasMouseMove}
                  onMouseLeave={onCanvasMouseLeave}
                >
                {/* Video or placeholder */}
                {recordedVideoUrl ? (
                  <>
                    {/* Preview is layout-only — NO CSS transform/scale/translate on video.
                        Zoom is applied exclusively during canvas export, never in DOM preview.
                        This prevents cropping, overflow, and layout breakage. */}
                    <div
                      style={{
                        position: "absolute",
                        inset: 0,
                        background: "transparent",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                      }}
                    >
                      <video
                        ref={videoRef}
                        src={recordedVideoUrl}
                        controls={false}
                        playsInline
                        muted
                        preload="auto"
                        style={{
                          width: "100%",
                          height: "100%",
                          objectFit: "contain",
                          display: "block",
                          background: "transparent",
                          cursor: useCustomCursor ? "none" : "default",
                        }}
                        onLoadedData={() => {
                          if (videoRef.current) {
                            videoRef.current.currentTime = 0.01;
                          }
                        }}
                        onLoadedMetadata={() => {
                          if (videoRef.current) {
                            const resolvedDuration = getFiniteMediaDuration(
                              videoRef.current.duration
                            );
                            if (resolvedDuration) {
                              setVideoDuration(resolvedDuration);
                            }
                            const { videoWidth: vw, videoHeight: vh } = videoRef.current;
                            if (vw && vh) {
                              const r = vw / vh;
                              setVideoNativeRatio(isFinite(r) && r > 0 ? r : 16 / 9);
                            }
                          }
                        }}
                        onDurationChange={() => {
                          if (!videoRef.current) return;
                          const resolvedDuration = getFiniteMediaDuration(
                            videoRef.current.duration
                          );
                          if (resolvedDuration) {
                            setVideoDuration(resolvedDuration);
                          }
                        }}
                      />
                    </div>
                  </>
                ) : (
                  <motion.img
                    src="https://images.unsplash.com/photo-1486312338219-ce68d2c6f44d?w=1200&q=80"
                    alt="Video Content"
                    className="w-full h-full object-contain"
                    style={{ background: "transparent" }}
                  />
                )}

                {/* Click ripple — only rendered when enableClickEffect is ON */}
                <AnimatePresence>
                  {enableClickEffect && autoZoom && isClickZoomActive && activeZoomTrigger && (
                    <motion.div
                      key={`${activeZoomTrigger.centerX.toFixed(1)}-${activeZoomTrigger.centerY.toFixed(1)}-${activeZoomTrigger.triggeredAt}`}
                      className="absolute pointer-events-none z-30"
                      style={{
                        left: `${activeZoomTrigger.centerX}%`,
                        top: `${activeZoomTrigger.centerY}%`,
                        translateX: "-50%",
                        translateY: "-50%",
                      }}
                      initial={{ scale: 0, opacity: 0.9 }}
                      animate={{ scale: 3, opacity: 0 }}
                      exit={{ opacity: 0 }}
                      transition={{ duration: 0.55, ease: "easeOut" }}
                    >
                      <div className="w-10 h-10 rounded-full border-2 border-amber-400/80" />
                    </motion.div>
                  )}
                </AnimatePresence>
                {/* Webcam face overlay — freely draggable + resizable */}
                {showWebcam && cameraRect && (
                  <div
                    onMouseDown={handleCameraDragStart}
                    style={{
                      position: "absolute",
                      top: cameraRect.y,
                      left: cameraRect.x,
                      width: cameraRect.width,
                      height: cameraRect.height,
                      cursor: "grab",
                    }}
                    className={cn(
                      "z-20 overflow-visible border-2 border-white/20 shadow-xl select-none",
                      webcamShape === "ellipse" ? "rounded-full" : "rounded-xl",
                    )}
                  >
                    <div
                      className={cn(
                        "w-full h-full overflow-hidden",
                        webcamShape === "ellipse" ? "rounded-full" : "rounded-xl",
                      )}
                    >
                      {(hasCameraTrack || webcamStream) ? (
                        <WebcamVideo
                          stream={webcamStream}
                          src={cameraVideoUrl}
                          className={cn(
                            "w-full h-full object-cover",
                            cameraVideoUrl ? "" : "scale-x-[-1]"
                          )}
                        />
                      ) : (
                        <div className="w-full h-full bg-gradient-to-br from-purple-800/80 to-pink-800/80 flex items-center justify-center">
                          <Camera className="h-6 w-6 text-white/50" />
                        </div>
                      )}
                    </div>
                    <div
                      data-camera-resize-handle
                      onMouseDown={startWebcamResize}
                      className="absolute -bottom-1.5 -right-1.5 w-4 h-4 bg-white rounded-full shadow-md border border-white/40 z-30 hover:scale-125 transition-transform"
                      style={{ cursor: "nwse-resize" }}
                      title="Drag to resize"
                    />
                  </div>
                )}

                {/*
                  ─── EVENT-DRIVEN CURSOR OVERLAY ───────────────────────────────
                  Only rendered when useCustomCursor is ON.
                  When OFF: OS cursor is visible normally (no duplication).
                  When ON: OS cursor is hidden via injected CSS, this overlay
                  is the ONLY visible cursor — driven by CursorReplayEvent[].
                */}
                {useCustomCursor && (
                <motion.div
                  className="absolute pointer-events-none z-40"
                  style={{ left: cursorLeft, top: cursorTop }}
                >
                  <motion.div
                    animate={
                      autoZoom && isClickZoomActive
                        ? { scale: (cursorSize[0] / 100) * 1.25 }
                        : { scale: cursorSize[0] / 100 }
                    }
                    style={{ transformOrigin: "top left" }}
                    transition={{ type: "spring", stiffness: 400, damping: 20 }}
                  >
                    <MousePointer2 className="w-5 h-5 text-white drop-shadow-[0_2px_6px_rgba(0,0,0,0.9)] fill-white" />
                  </motion.div>
                </motion.div>
                )}

                {/* Debug overlay — verify zoom origin matches cursor position */}
                <AnimatePresence>
                  {showDebug && (
                    <motion.div
                      initial={{ opacity: 0, y: 4 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: 4 }}
                      className="absolute bottom-2 left-2 z-50 pointer-events-none font-mono text-[10px] leading-relaxed px-2.5 py-2 rounded-lg"
                      style={{ background: "rgba(0,0,0,0.75)", border: "1px solid rgba(139,92,246,0.4)" }}
                    >
                      <div className="text-purple-300 font-bold mb-1">Event-Driven Cursor Debug</div>
                      <div className="text-green-400">Cursor: {debugDisplay.cursorX.toFixed(1)}%, {debugDisplay.cursorY.toFixed(1)}%</div>
                      <div className="text-amber-400">Zoom Origin: {debugDisplay.zoomX.toFixed(1)}%, {debugDisplay.zoomY.toFixed(1)}%</div>
                      <div className="text-blue-400">Scale: ×{debugDisplay.scale.toFixed(3)}</div>
                      <div className="text-cyan-400">
                        Source: {debugSnapshot.current.source} · {effectiveMouseEvents.length.toLocaleString()} samples
                        {effectiveMouseEvents.length === 0 ? " (synthetic)" : cursorDataset ? " (native)" : " (browser)"}
                      </div>
                      <div className="text-purple-300">Keyframes: {editableKeyframes.length} · State: {debugSnapshot.current.interactionState}</div>
                      <div className="text-blue-300 text-[9px]">
                        Zoom mode: {hasKeyframes && isPlaying ? "keyframe-driven" : "event-driven"} · Preview: static (export-only)
                      </div>
                      <div className={cn("mt-1 text-[9px]",
                        isClickZoomActive ? "text-amber-400" : "text-muted-foreground"
                      )}>
                        {isClickZoomActive ? "⚡ Click zoom active" : "— Zoom idle"}
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>

                {/* Play overlay — no background tint, only the button */}
                {!isPlaying && (
                  <div className={cn("absolute inset-0 flex items-center justify-center pointer-events-none", useCustomCursor && "cursor-none")}>
                    <motion.button
                      whileHover={{ scale: 1.08 }}
                      whileTap={{ scale: 0.94 }}
                      className={cn("h-16 w-16 rounded-full flex items-center justify-center pointer-events-auto", useCustomCursor ? "cursor-none" : "cursor-pointer")}
                      style={{
                        background: "rgba(255,255,255,0.12)",
                        border: "1px solid rgba(255,255,255,0.2)",
                        backdropFilter: "blur(8px)",
                      }}
                      onClick={togglePlay}
                    >
                      <Play className="h-7 w-7 fill-white text-white ml-1" />
                    </motion.button>
                  </div>
                )}
                </div>{/* /video-card */}
                </div>{/* /video-frame */}
              </div>{/* /composition */}
            </div>{/* /canvas-stage */}
          </div>{/* /preview-root */}

          {/* Hidden audio element — separate audio track synced to video */}
          {recordedVideoUrl && (
            <audio
              ref={audioRef}
              src={recordedVideoUrl}
              preload="auto"
              muted={isAudioMuted}
              style={{ display: "none" }}
            />
          )}

          {/* Timeline — editor-timeline-zone restores normal cursor here */}
          <div
            className={cn("border-t px-4 pt-3 pb-3 flex flex-col gap-2.5 shrink-0 cursor-auto editor-timeline-zone", isDark ? "border-white/10 bg-[#0e0e14]" : "border-black/[0.08] bg-white/70")}
            style={{
              height: "auto",
              minHeight: "100px",
              maxHeight: "190px",
              flexShrink: 0,
            }}
          >
            {/* Controls bar — grouped play/pause + trim info */}
            <div
              className="flex items-center justify-between rounded-xl px-3 py-2 shrink-0"
              style={{
                height: "64px",
                background: isDark ? "rgba(255,255,255,0.04)" : "rgba(0,0,0,0.04)",
                border: isDark ? "1px solid rgba(255,255,255,0.07)" : "1px solid rgba(0,0,0,0.07)",
              }}
            >
              {/* Left: trim info badge */}
              <div className="flex items-center gap-2 min-w-0">
                {(trimStart > 0 || trimEnd < 100) ? (
                  <span className="text-[10px] text-purple-300/90 px-2 py-0.5 rounded-full bg-purple-500/12 border border-purple-500/25 font-medium">
                    ✂ {formatTime((trimStart / 100) * timelineDuration)} – {formatTime((trimEnd / 100) * timelineDuration)}
                  </span>
                ) : (
                  <span className="text-[10px] text-muted-foreground/50 font-mono tabular-nums">
                    {formatTime(currentTime)} / {videoDuration > 0 ? formatTime(timelineDuration) : "--:--"}
                  </span>
                )}
              </div>

              {/* Center: play button (primary action) */}
              <button
                onClick={togglePlay}
                className="flex items-center gap-1.5 px-4 py-1.5 rounded-lg text-xs font-semibold text-white transition-all active:scale-95"
                style={{
                  background: isPlaying
                    ? "rgba(239,68,68,0.85)"
                    : "linear-gradient(135deg, rgba(124,58,237,0.9), rgba(59,130,246,0.85))",
                  boxShadow: isPlaying
                    ? "0 0 12px rgba(239,68,68,0.35), 0 2px 6px rgba(0,0,0,0.3)"
                    : "0 0 12px rgba(124,58,237,0.3), 0 2px 6px rgba(0,0,0,0.3)",
                }}
              >
                {isPlaying ? (
                  <><Pause className="h-3.5 w-3.5" /> Pause</>
                ) : (
                  <><Play className="h-3.5 w-3.5 fill-white" /> Play</>
                )}
              </button>

              {/* Right: silence detection + reset trim */}
              <div className="flex items-center gap-1 min-w-0 justify-end">
                {/* Analyze Silence button — user-triggered only */}
                {recordedBlob && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className={cn(
                      "h-6 px-2.5 text-[10px] rounded-lg transition-all gap-1",
                      isAnalyzingSilence
                        ? "text-muted-foreground cursor-not-allowed"
                        : silenceRanges.length > 0
                        ? "text-red-400/90 hover:bg-red-500/10 hover:text-red-300"
                        : "text-muted-foreground hover:bg-white/10 hover:text-foreground"
                    )}
                    disabled={isAnalyzingSilence || isPlaying}
                    title={isPlaying ? "Pause playback before analyzing" : "Detect silent segments"}
                  >
                    {isAnalyzingSilence ? (
                      <><Loader2 className="h-3 w-3 animate-spin" /> Analyzing…</>
                    ) : silenceRanges.length > 0 ? (
                      <><Scissors className="h-3 w-3" /> {silenceRanges.length} silent{silenceRanges.length === 1 ? "" : "s"}</>
                    ) : (
                      <><Scissors className="h-3 w-3" /> Detect Silence</>
                    )}
                  </Button>
                )}
                {/* Noise Reduction — user-triggered, never automatic */}
                <Button
                  variant="ghost"
                  size="sm"
                  className={cn(
                    "h-6 px-2.5 text-[10px] rounded-lg transition-all gap-1",
                    isReducingNoise
                      ? "text-muted-foreground cursor-not-allowed"
                      : noiseResult
                      ? "text-emerald-400/90 hover:bg-emerald-500/10 hover:text-emerald-300"
                      : "text-muted-foreground hover:bg-white/10 hover:text-foreground"
                  )}
                  onClick={handleReduceNoise}
                  disabled={isReducingNoise || isPlaying}
                  title={
                    isPlaying
                      ? "Pause playback before reducing noise"
                      : noiseResult
                      ? `Noise reduced: ${noiseResult.gatedPercent}% gated`
                      : "Apply noise gate to reduce background noise"
                  }
                >
                  {isReducingNoise ? (
                    <><Loader2 className="h-3 w-3 animate-spin" /> Reducing…</>
                  ) : noiseResult ? (
                    <><Volume2 className="h-3 w-3" /> {noiseResult.gatedPercent}% cleaned</>
                  ) : (
                    <><Volume2 className="h-3 w-3" /> Reduce Noise</>
                  )}
                </Button>
                {/* Noise Reduction Sliders — shown when noise button is visible */}
                {!isPlaying && (
                  <div className={cn("flex items-center gap-3 ml-1 pl-2 border-l", isDark ? "border-white/10" : "border-black/10")}>
                    {/* Noise Strength */}
                    <div className="flex items-center gap-1.5">
                      <span className="text-[9px] text-muted-foreground/70 whitespace-nowrap">Strength</span>
                      <input
                        type="range"
                        min="0"
                        max="0.1"
                        step="0.005"
                        value={noiseStrength}
                        onChange={(e) => {
                          setNoiseStrength(Number(e.target.value));
                          setNoiseResult(null); // reset result when settings change
                        }}
                        className="w-16 h-0.5 accent-violet-500 cursor-pointer"
                        title={`Noise strength: ${noiseStrength.toFixed(3)} (0.01=light, 0.02–0.04=balanced, 0.05+=aggressive)`}
                      />
                      <span className="text-[9px] text-muted-foreground/50 font-mono w-8 tabular-nums">
                        {noiseStrength.toFixed(3)}
                      </span>
                    </div>
                    {/* Smoothing */}
                    <div className="flex items-center gap-1.5">
                      <span className="text-[9px] text-muted-foreground/70 whitespace-nowrap">Smooth</span>
                      <input
                        type="range"
                        min="0"
                        max="0.5"
                        step="0.05"
                        value={smoothing}
                        onChange={(e) => {
                          setSmoothing(Number(e.target.value));
                          setNoiseResult(null); // reset result when settings change
                        }}
                        className="w-16 h-0.5 accent-violet-500 cursor-pointer"
                        title={`Smoothing: ${smoothing.toFixed(2)} (0.05=subtle, 0.1–0.2=natural, 0.3+=soft)`}
                      />
                      <span className="text-[9px] text-muted-foreground/50 font-mono w-6 tabular-nums">
                        {smoothing.toFixed(2)}
                      </span>
                    </div>
                  </div>
                )}
                {(trimStart > 0 || trimEnd < 100) && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-6 px-2.5 text-[10px] text-muted-foreground hover:bg-white/10 hover:text-foreground rounded-lg"
                    onClick={() => { setTrimStart(0); setTrimEnd(100); }}
                  >
                    Reset Trim
                  </Button>
                )}
              </div>
            </div>

            {/* Time ruler */}
            <div className="flex items-center justify-between text-[10px] text-muted-foreground/60 font-mono px-0.5">
              <span>00:00</span>
              <span>{videoDuration > 0 ? formatTime(timelineDuration / 4) : "00:15"}</span>
              <span className="font-bold text-foreground/70 tabular-nums">{formatTime(currentTime)}</span>
              <span>{videoDuration > 0 ? formatTime((timelineDuration * 3) / 4) : "00:45"}</span>
              <span>{videoDuration > 0 ? formatTime(timelineDuration) : "01:00"}</span>
            </div>

            {/* ── Track rows ─────────────────────────────────────────────────── */}
            <div className="flex flex-col gap-1">

              {/* VIDEO TRACK row */}
              <div className="flex items-stretch gap-2">
                {/* Track label */}
                <div
                  className={cn(
                    "flex items-center gap-1.5 rounded-lg px-2 shrink-0 select-none",
                    isDark ? "bg-white/[0.04] border border-white/[0.07]" : "bg-black/[0.04] border border-black/[0.07]"
                  )}
                  style={{ width: "68px" }}
                >
                  <Film className="h-3 w-3 text-blue-400/80 shrink-0" />
                  <span className="text-[9px] font-semibold text-muted-foreground/70 truncate">Video</span>
                </div>

                {/* Main track */}
                <div
                  ref={timelineRef}
                  className="relative flex-1 overflow-visible cursor-pointer select-none rounded-xl hover:brightness-110 transition-[filter]"
                  style={{
                    height: "40px",
                    background: isDark
                      ? "linear-gradient(to bottom, rgba(255,255,255,0.06), rgba(0,0,0,0.35))"
                      : "linear-gradient(to bottom, rgba(0,0,0,0.04), rgba(0,0,0,0.12))",
                    border: isDark ? "1px solid rgba(255,255,255,0.08)" : "1px solid rgba(0,0,0,0.08)",
                    boxShadow: isDark
                      ? "inset 0 1px 0 rgba(255,255,255,0.06), 0 2px 12px rgba(0,0,0,0.35)"
                      : "inset 0 1px 0 rgba(255,255,255,0.8), 0 2px 8px rgba(0,0,0,0.08)",
                  }}
                  onMouseDown={handleTimelineMouseDown}
                >
              {/* Trim region shading (dimmed outside trim) */}
              <div
                className="absolute top-0 h-full bg-black/50 rounded-l-xl pointer-events-none z-10"
                style={{ left: 0, width: `${trimStart}%` }}
              />
              <div
                className="absolute top-0 h-full bg-black/50 rounded-r-xl pointer-events-none z-10"
                style={{ left: `${trimEnd}%`, right: 0 }}
              />

              {/* Active trim region highlight */}
              <div
                className="absolute top-0 h-full pointer-events-none z-[5]"
                style={{
                  left: `${trimStart}%`,
                  width: `${trimEnd - trimStart}%`,
                  background: "rgba(124,58,237,0.08)",
                  borderLeft: "2px solid rgba(124,58,237,0.4)",
                  borderRight: "2px solid rgba(124,58,237,0.4)",
                }}
              />

              {/* Waveform canvas — precomputed once, GPU-drawn */}
              <canvas
                ref={waveformCanvasRef}
                className="absolute inset-0 w-full h-full pointer-events-none rounded-xl"
                style={{ opacity: 0 }}
              />

              {/* Silence range markers — rendered in audio track, not here */}

              {/* Zoom markers (manual clicks in editor) */}
              {autoZoom && zoomMarkers.length > 0 && (
                <>
                  {zoomMarkers.map((pct, i) => (
                    <div key={i} className="absolute top-0 h-full w-0.5 bg-purple-500/80 z-20" style={{ left: `${pct}%` }}>
                      <div className="absolute top-0 -translate-x-1/2 bg-purple-600 text-[9px] text-white px-1 py-0.5 rounded-b flex items-center gap-0.5">
                        <ZoomIn className="h-2 w-2" /> Z
                      </div>
                    </div>
                  ))}
                </>
              )}

              {/* Click event markers from recorded session */}
              {autoZoom && effectiveMouseEvents.length > 0 && timelineDuration > 0 && (() => {
                const clickEvts = effectiveMouseEvents.filter(e => e.click);
                return clickEvts.map((evt, i) => {
                  const pct = timeToPercent(evt.t, timelineDuration);
                  return (
                    <div key={`click-${i}`} className="absolute top-0 h-full z-20" style={{ left: `${pct}%` }}>
                      <div className="absolute top-1 -translate-x-1/2 w-1.5 h-1.5 rounded-full bg-amber-400 border border-amber-300 shadow-[0_0_5px_rgba(251,191,36,0.9)]" title={`Click at ${evt.t.toFixed(1)}s`} />
                      <div className="absolute top-3 bottom-0 -translate-x-1/2 w-px bg-amber-400/15" />
                    </div>
                  );
                });
              })()}

              {/* Playhead — yellow with top caret + glowing line */}
              <div
                className="absolute top-0 h-full z-30 pointer-events-none"
                style={{ left: `${timeToPercent(currentTime, timelineDuration)}%` }}
              >
                {/* Caret triangle */}
                <div
                  className="absolute -translate-x-1/2"
                  style={{
                    top: 0,
                    width: 0,
                    height: 0,
                    borderLeft: "5px solid transparent",
                    borderRight: "5px solid transparent",
                    borderTop: "7px solid #ffd60a",
                    filter: "drop-shadow(0 0 4px rgba(255,214,10,0.8))",
                  }}
                />
                {/* Line */}
                <div
                  className="absolute top-[7px] bottom-0 -translate-x-1/2"
                  style={{
                    width: "2px",
                    background: "linear-gradient(to bottom, #ffd60a, rgba(255,214,10,0.5))",
                    boxShadow: "0 0 6px rgba(255,214,10,0.5)",
                  }}
                />
              </div>

              {/* Trim start handle */}
              <div
                data-trim-handle="start"
                className="absolute top-0 h-full z-40 cursor-ew-resize flex items-center justify-center"
                style={{ left: `${trimStart}%`, width: "14px", transform: "translateX(-50%)" }}
                onMouseDown={(e) => handleTrimHandleMouseDown(e, "start")}
              >
                <div className={cn(
                  "w-1.5 h-full rounded-full transition-colors",
                  isDraggingTrim === "start" ? "bg-purple-300 shadow-[0_0_8px_rgba(167,139,250,0.8)]" : "bg-purple-500/70 hover:bg-purple-400"
                )} />
              </div>

              {/* Trim end handle */}
              <div
                data-trim-handle="end"
                className="absolute top-0 h-full z-40 cursor-ew-resize flex items-center justify-center"
                style={{ left: `${trimEnd}%`, width: "14px", transform: "translateX(-50%)" }}
                onMouseDown={(e) => handleTrimHandleMouseDown(e, "end")}
              >
                <div className={cn(
                  "w-1.5 h-full rounded-full transition-colors",
                  isDraggingTrim === "end" ? "bg-purple-300 shadow-[0_0_8px_rgba(167,139,250,0.8)]" : "bg-purple-500/70 hover:bg-purple-400"
                )} />
              </div>
            </div>{/* /video track inner */}
              </div>{/* /video track row */}

              {/* AUDIO TRACK row */}
              <div className="flex items-stretch gap-2">
                {/* Track label + mute button */}
                <div
                  className={cn(
                    "flex items-center gap-1.5 rounded-lg px-2 shrink-0 select-none",
                    isDark ? "bg-white/[0.04] border border-white/[0.07]" : "bg-black/[0.04] border border-black/[0.07]"
                  )}
                  style={{ width: "68px" }}
                >
                  <Music className="h-3 w-3 text-purple-400/80 shrink-0" />
                  <span className="text-[9px] font-semibold text-muted-foreground/70 flex-1 truncate">Audio</span>
                  <button
                    onClick={toggleAudioMute}
                    className={cn(
                      "shrink-0 rounded p-0.5 transition-all",
                      isAudioMuted
                        ? "text-red-400 hover:text-red-300 bg-red-500/15"
                        : "text-emerald-400/80 hover:text-emerald-300 hover:bg-white/10"
                    )}
                    title={isAudioMuted ? "Unmute audio track" : "Mute audio track"}
                  >
                    {isAudioMuted ? <VolumeX className="h-2.5 w-2.5" /> : <Volume2 className="h-2.5 w-2.5" />}
                  </button>
                </div>

                {/* Audio track bar — waveform + silence markers */}
                <div
                  className={cn(
                    "relative flex-1 overflow-hidden rounded-xl select-none transition-opacity",
                    isAudioMuted ? "opacity-40" : "opacity-100"
                  )}
                  style={{
                    height: "36px",
                    background: isDark
                      ? "linear-gradient(to bottom, rgba(139,92,246,0.12), rgba(0,0,0,0.35))"
                      : "linear-gradient(to bottom, rgba(139,92,246,0.08), rgba(0,0,0,0.08))",
                    border: isDark
                      ? "1px solid rgba(139,92,246,0.2)"
                      : "1px solid rgba(139,92,246,0.15)",
                    boxShadow: isDark
                      ? "inset 0 1px 0 rgba(139,92,246,0.1)"
                      : "inset 0 1px 0 rgba(139,92,246,0.06)",
                  }}
                >
                  {/* Muted overlay */}
                  {isAudioMuted && (
                    <div className="absolute inset-0 flex items-center justify-center z-10 pointer-events-none">
                      <span className="text-[9px] font-semibold text-red-400/80 tracking-wide uppercase">Muted</span>
                    </div>
                  )}

                  {/* Waveform canvas — moved from video track to audio track */}
                  <canvas
                    ref={waveformCanvasRef}
                    className="absolute inset-0 w-full h-full pointer-events-none rounded-xl"
                    style={{ opacity: waveform.length > 0 ? 0.75 : 0 }}
                  />

                  {/* Silence range markers */}
                  {silenceRanges.length > 0 && timelineDuration > 0 &&
                    silenceRanges.map((range, index) => {
                      const leftPct = (range.start / timelineDuration) * 100;
                      const widthPct = ((range.end - range.start) / timelineDuration) * 100;
                      if (widthPct <= 0 || leftPct < 0 || leftPct > 100) return null;
                      return (
                        <div
                          key={`silence-${index}`}
                          className="absolute top-0 h-full pointer-events-none z-[8]"
                          style={{
                            left: `${leftPct}%`,
                            width: `${widthPct}%`,
                            background: "rgba(239,68,68,0.18)",
                            borderLeft: "1px solid rgba(239,68,68,0.55)",
                            borderRight: "1px solid rgba(239,68,68,0.55)",
                          }}
                          title={`Silent: ${range.start.toFixed(1)}s – ${range.end.toFixed(1)}s`}
                        >
                          {widthPct > 4 && (
                            <span
                              className="absolute top-1 left-1/2 -translate-x-1/2 text-[8px] font-semibold text-red-400/80 whitespace-nowrap select-none"
                              style={{ textShadow: "0 1px 3px rgba(0,0,0,0.8)" }}
                            >
                              ✂ silent
                            </span>
                          )}
                        </div>
                      );
                    })
                  }

                  {/* Playhead line on audio track (sync) */}
                  <div
                    className="absolute top-0 bottom-0 z-20 pointer-events-none"
                    style={{
                      left: `${timeToPercent(currentTime, timelineDuration)}%`,
                      width: "2px",
                      background: "linear-gradient(to bottom, #ffd60a, rgba(255,214,10,0.4))",
                      boxShadow: "0 0 4px rgba(255,214,10,0.4)",
                    }}
                  />
                </div>
              </div>{/* /audio track row */}

            </div>{/* /track rows */}

            {/* Zoom Keyframe Timeline — always visible, allows manual keyframe control */}
            <ZoomKeyframeTimeline
              keyframes={editableKeyframes}
              duration={timelineDuration}
              currentTime={currentTime}
              onPreviewSeek={previewSeek}
              onSeek={(t) => {
                isTimelineSeeking.current = false;
                if (!Number.isFinite(t)) return;
                const v = videoRef.current;
                if (!v) return;
                safeSeek(v, t);
                if (Number.isFinite(v.currentTime)) setCurrentTime(v.currentTime);
              }}
              onKeyframeChange={setEditableKeyframes}
              onAddKeyframe={addZoomKeyframe}
            />

            <div className={cn("rounded-xl border p-2", isDark ? "border-white/10 bg-black/20" : "border-black/10 bg-black/[0.02]")}>
              <TimelineEditor
                timeline={timelineState}
                onTimelineChange={handleTimelineChange}
                onSeek={(t) => {
                  isTimelineSeeking.current = false;
                  if (!Number.isFinite(t)) return;
                  const v = videoRef.current;
                  if (!v) return;
                  const targetTime = clamp(t, 0, v.duration || t);
                  safeSeek(v, targetTime);
                  setCurrentTime(targetTime);
                }}
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export default Editor;

