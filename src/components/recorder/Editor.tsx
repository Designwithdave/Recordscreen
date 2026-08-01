import React, { useState, useRef, useCallback, useEffect, useMemo } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { SplitRatioSlider } from "@/components/ui/split-ratio-slider";
import { CursorPointer01Icon, ComputerIcon, Layout01Icon, MagicWand01Icon, Download01Icon, ArrowDown01Icon, PlayIcon, PauseIcon, ZoomInAreaIcon, Camera01Icon, Chip02Icon, Alert02Icon, CancelCircleIcon, LockIcon, Loading01Icon, VolumeHighIcon, VolumeMute01Icon, Film01Icon, Search01Icon, Copy01Icon, PlusSignIcon, Cancel01Icon, MoreHorizontalCircle01Icon, Video01Icon, Folder01Icon, Delete02Icon, Upload01Icon, Clock01Icon, CheckmarkCircle02Icon, RotateLeft01Icon, Menu01Icon, PanelLeftCloseIcon, SparklesIcon, MusicNote01Icon, Bug01Icon, PinIcon, PinOffIcon } from "hugeicons-react";
import { cn } from "@/lib/utils";
import { safeSeek, timeToPercent, percentToTime, clamp } from "@/lib/timeUtils";
import { motion, AnimatePresence, useMotionValue, useSpring, useTransform, useReducedMotion } from "framer-motion";
import { useEventDrivenCursor } from "@/hooks/useEventDrivenCursor";
import type { CursorEvent } from "@/lib/cursorEngine";
import type { CursorDatasetAccessor } from "@/lib/cursorDataset";
import type { ZoomKeyframe } from "@/lib/zoomKeyframes";
import { ZoomKeyframeTimeline } from "./ZoomKeyframeTimeline";
import TimelineEditor, { type TimelineMarker } from "@/components/timeline/Timeline";
import { TRACK_LAYOUT, RULER_HEIGHT } from "@/components/timeline/timelineCore";
import { NativePipelineStatus } from "./NativePipelineStatus";
import { getCaptureMode, getCaptureCapabilities, nativeBridge, type CaptureMode, type CaptureCapabilities } from "@/lib/nativeBridge";
import { getWaveformData } from "@/utils/getWaveform";
import { detectSilence, type SilenceRange } from "@/utils/detectSilence";
import { reduceNoise, type NoiseReductionResult } from "@/utils/reduceNoise";
import { getSafeRatio } from "@/lib/ffmpegExport";
import type { CameraKeyframe } from "@/lib/cameraKeyframes";
import { useTheme, type ThemePreference } from "@/state/theme";
import {
  CameraMotionController,
} from "@/features/editor/camera/CameraMotionController";
import type {
  CameraTrackingMode,
} from "@/features/editor/camera/cameraMotionTypes";
import ProjectHeader from "@/components/ProjectHeader";
import QuickActions from "@/components/QuickActions";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DEFAULT_SCENE_BACKGROUND_ID,
  SCENE_BACKGROUND_PRESETS,
  backgroundFillToCss,
  buildEditorSceneConfig,
  getSceneBackgroundPreset,
  getSceneCardShadow,
  getCardShadowCss,
  effectsToCssFilter,
  CARD_SHADOW_PRESETS,
  DEFAULT_EFFECTS,
  DEFAULT_SHADER_CONFIG,
  DEFAULT_GLASS,
  DEFAULT_ANIMATION,
  type EditorSceneConfig,
  type SceneBackgroundId,
  type SceneBackgroundFill,
  type BackgroundMode,
  type GradientType,
  type ShaderKind,
  type ShaderConfig,
  type BackgroundEffects,
  type CardShadowConfig,
  type GlassLayerConfig,
  type BackgroundAnimationConfig,
} from "@/lib/editorScene";
import BackgroundPanel from "@/components/recorder/background/BackgroundPanel";
import LineWavesCanvas from "@/components/recorder/background/LineWavesCanvas";
import DotFieldCanvas from "@/components/recorder/background/DotFieldCanvas";
import LiquidChromeCanvas from "@/components/recorder/background/LiquidChromeCanvas";
import BalatroCanvas from "@/components/recorder/background/BalatroCanvas";
import WavesCanvas from "@/components/recorder/background/WavesCanvas";
import IridescenceCanvas from "@/components/recorder/background/IridescenceCanvas";
import ThreadsCanvas from "@/components/recorder/background/ThreadsCanvas";
import FaultyTerminalCanvas from "@/components/recorder/background/FaultyTerminalCanvas";
import DitherCanvas from "@/components/recorder/background/DitherCanvas";
import GalaxyCanvas from "@/components/recorder/background/GalaxyCanvas";
import BeamsCanvas from "@/components/recorder/background/BeamsCanvas";
import GradientBlindsCanvas from "@/components/recorder/background/GradientBlindsCanvas";
import RbAuroraCanvas from "@/components/recorder/background/RbAuroraCanvas";
import SoftAuroraCanvas from "@/components/recorder/background/SoftAuroraCanvas";
import { DEFAULT_FRAME_RATE } from "@/lib/frameRate";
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
  type TimelineClip,
  type TimelineState,
} from "@/lib/timelineState";
import { interpolateReplayAtTime, legacyEventsToReplay } from "@/lib/cursorReplay";
import type { DeveloperSessionData } from "@/developer/types";
import type { CursorSourceMode, CursorPack } from "@/lib/cursorPack";
import type { CursorSettings } from "@/lib/cursorSettings";
import { CursorSmoothingEngine } from "@/motion/CursorSmoothingEngine";
import { getCursorPack } from "@/lib/cursorPack";
import { EventTimelineTrack } from "@/developer/ui/EventTimelineTrack";
import { EventInspector } from "@/developer/ui/EventInspector";
import { ScreenshotsPanel } from "@/developer/ui/ScreenshotsPanel";
import { ConnectionsPanel } from "@/developer/ui/ConnectionsPanel";
import type { EditorFileActions } from "@/lib/editorFileActions";
import { PresentationWorkspacePanel } from "./PresentationWorkspacePanel";
import { PresentationCanvas } from "@/presentation/canvas/PresentationCanvas";

import { usePresentationStore } from "@/presentation/store";
import type { PresentationObject } from "@/presentation/types";
import { PRESENTATION_TRACK_ID, PRESENTATION_TRACK_TYPE } from "@/presentation/types";
import DndProvider from "@/presentation/dnd/DndProvider";
import { ContextMenu } from "@/presentation/interaction/ContextMenu";

interface EditorProps {
  onBack: () => void;
  onExport: (payload?: {
    zoomKeyframes: ZoomKeyframe[];
    cameraKeyframes: CameraKeyframe[];
    timelineState: TimelineState;
    scene: EditorSceneConfig;
    cameraShape: "circle" | "rounded";
    cursorSettings?: {
      visible: boolean;
      scale: number;
      shadowEnabled: boolean;
      spotlightEnabled: boolean;
      clickAnimationEnabled: boolean;
      smoothMotionEnabled: boolean;
      smoothingStrength?: number;
      smoothingAlgorithm?: "catmull-rom" | "bezier" | "kalman" | "mass-spring";
      smoothingVelocityAwareness?: number;
      smoothingMaxLagPixels?: number;
      smoothingMode?: "realtime" | "postprocess";
      showTrail?: boolean;
      trailLength?: number;
      trailFade?: number;
      cursorStyle?: "default" | "dot" | "ring" | "custom-svg";
      cursorColor?: string;
      accentColor?: string;
    };
    presentationObjects?: PresentationObject[];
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
   * Camera01Icon keyframes from the recording session — timeline-based position data.
   * When provided, the camera overlay is re-positioned correctly during playback.
   * Also passed to ExportModal for export-time camera compositing.
   */
  initialCameraKeyframes?: CameraKeyframe[];
  initialProjectFilePath?: string | null;
  /**
   * Called when the user updates camera keyframes (drag/resize in editor).
   * Parent should persist these for export.
   */
  onCameraKeyframesChange?: (keyframes: CameraKeyframe[]) => void;
  /** Pixel offset from top for the custom window header + menu bar. Default 0. */
  headerOffset?: number;
  isDeveloperMode?: boolean;
  developerData?: DeveloperSessionData | null;
  onDeleteScreenshot?: (screenshotId: string) => void;
  editorActionsRef?: React.MutableRefObject<EditorFileActions | null>;
  /** Cursor source mode — system or theme */
  cursorSourceMode?: CursorSourceMode;
  /** Selected cursor pack ID when using theme mode */
  cursorPackId?: string | null;
  /** Initial cursor settings from recording preset */
  initialCursorSettings?: CursorSettings;
  /** Source segments from recording source switching */
  sourceSegments?: import("@/lib/timelineState").SourceSegment[];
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
  description,
  sectionId,
  expanded,
  onToggle,
  children,
}: {
  icon: React.ReactNode;
  title: string;
  description: string;
  sectionId: string;
  expanded: boolean;
  onToggle: (sectionId: string) => void;
  children: React.ReactNode;
}) => (
  <div
    className="inspector-section editor-panel overflow-hidden backdrop-blur-xl"
  >
    <button
      type="button"
      className="flex w-full items-start gap-2 px-3 py-2.5 text-left transition hover:bg-foreground/[0.03]"
      onClick={() => onToggle(sectionId)}
      aria-expanded={expanded}
    >
      <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-foreground/[0.07]">
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[11px] font-semibold uppercase tracking-[0.14em] text-foreground">{title}</span>
        <span className="mt-0.5 block text-[10px] leading-snug text-foreground/55">{description}</span>
      </span>
      <ArrowDown01Icon className={cn("mt-1 h-3.5 w-3.5 shrink-0 text-foreground/48 transition-transform", !expanded && "-rotate-90")} />
    </button>
    <AnimatePresence initial={false}>
      {expanded && (
        <motion.div
          initial={{ height: 0, opacity: 0 }}
          animate={{ height: "auto", opacity: 1 }}
          exit={{ height: 0, opacity: 0 }}
          transition={{ duration: 0.18, ease: "easeOut" }}
          className="overflow-hidden"
        >
          <div className="space-y-2.5 border-t px-3 py-2.5" style={{ borderColor: "var(--border-color)" }}>
            {children}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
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
  fillVariant = "cool",
  tickCount = 0,
}: {
  label: string;
  value: number[];
  onChange: (v: number[]) => void;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  fillVariant?: "cool" | "warm";
  tickCount?: number;
}) => (
  <div className="space-y-1.5">
    <div className="flex items-center justify-between text-xs">
      <span className="text-foreground/58">{label}</span>
      <span className="font-medium tabular-nums text-foreground/88">{value[0]}{unit}</span>
    </div>
    <Slider
      value={value}
      onValueChange={onChange}
      min={min}
      max={max}
      step={step}
      fillVariant={fillVariant}
      tickCount={tickCount}
    />
  </div>
);

/** Linear interpolation — lightweight, zero allocations, no setState. */
function lerp(a: number, b: number, t: number) {
  return a + (b - a) * t;
}

export type WorkspaceMode = "appearance" | "audio" | "cursor" | "events" | "export" | "camera" | "presentation";
type InspectorGroup = {
  label: string;
  value: string;
};

const INSPECTOR_GROUPS: Record<WorkspaceMode, InspectorGroup[]> = {
  appearance: [
    { label: "Visual", value: "visual" },
    { label: "Frame", value: "frame" },
    { label: "Camera01Icon", value: "camera" },
  ],
  audio: [
    { label: "Enhancement", value: "enhancement" },
    { label: "Noise Removal", value: "noise" },
    { label: "Levels", value: "levels" },
  ],
  cursor: [
    { label: "Pointer", value: "pointer" },
    { label: "Animation", value: "animation" },
    { label: "Zoom", value: "zoom" },
  ],
  camera: [
    { label: "Tracking", value: "tracking" },
    { label: "Zoom", value: "zoom" },
    { label: "Advanced", value: "advanced" },
  ],
  events: [
    { label: "Events", value: "events" },
  ],
  export: [
    { label: "Output", value: "output" },
    { label: "Quality", value: "quality" },
    { label: "Performance", value: "performance" },
  ],
  presentation: [
    { label: "Tools", value: "tools" },
    { label: "Properties", value: "properties" },
  ],
};

const DEFAULT_INSPECTOR_GROUP: Record<WorkspaceMode, string> = {
  appearance: "visual",
  audio: "enhancement",
  cursor: "pointer",
  camera: "tracking",
  events: "events",
  export: "output",
  presentation: "tools",
};

const DEFAULT_EXPANDED_INSPECTOR_SECTIONS: Record<WorkspaceMode, string[]> = {
  appearance: ["appearance-background"],
  audio: ["audio-enhancement"],
  cursor: ["cursor-pointer"],
  camera: ["camera-tracking"],
  events: [],
  export: ["export-output"],
  presentation: [],
};

const WORKSPACE_LAYOUT: Record<
  WorkspaceMode,
  {
    previewFlex: string;
    previewMinHeight: string;
    previewMaxHeight: string;
    timelineHeight: string;
    timelineMinHeight: string;
    timelineMaxHeight: string;
    inspectorWidth: string;
  }
> = {
  appearance: {
    previewFlex: "0 1 auto",
    previewMinHeight: "220px",
    previewMaxHeight: "calc(100vh - 220px)",
    timelineHeight: "clamp(260px, 30vh, 420px)",
    timelineMinHeight: "240px",
    timelineMaxHeight: "46vh",
    inspectorWidth: "360px",
  },
  cursor: {
    previewFlex: "0 1 auto",
    previewMinHeight: "220px",
    previewMaxHeight: "calc(100vh - 240px)",
    timelineHeight: "clamp(260px, 30vh, 420px)",
    timelineMinHeight: "240px",
    timelineMaxHeight: "46vh",
    inspectorWidth: "360px",
  },
  audio: {
    previewFlex: "0 1 auto",
    previewMinHeight: "180px",
    previewMaxHeight: "calc(100vh - 380px)",
    timelineHeight: "clamp(280px, 32vh, 460px)",
    timelineMinHeight: "260px",
    timelineMaxHeight: "54vh",
    inspectorWidth: "360px",
  },
  camera: {
    previewFlex: "0 1 auto",
    previewMinHeight: "220px",
    previewMaxHeight: "calc(100vh - 220px)",
    timelineHeight: "clamp(260px, 30vh, 420px)",
    timelineMinHeight: "240px",
    timelineMaxHeight: "46vh",
    inspectorWidth: "360px",
  },
  events: {
    previewFlex: "0 1 auto",
    previewMinHeight: "220px",
    previewMaxHeight: "calc(100vh - 220px)",
    timelineHeight: "clamp(260px, 30vh, 420px)",
    timelineMinHeight: "240px",
    timelineMaxHeight: "46vh",
    inspectorWidth: "360px",
  },
  export: {
    previewFlex: "0 1 auto",
    previewMinHeight: "240px",
    previewMaxHeight: "calc(100vh - 200px)",
    timelineHeight: "clamp(240px, 28vh, 400px)",
    timelineMinHeight: "220px",
    timelineMaxHeight: "48vh",
    inspectorWidth: "360px",
  },
  presentation: {
    previewFlex: "0 1 auto",
    previewMinHeight: "240px",
    previewMaxHeight: "calc(100vh - 260px)",
    timelineHeight: "clamp(260px, 30vh, 420px)",
    timelineMinHeight: "240px",
    timelineMaxHeight: "46vh",
    inspectorWidth: "320px",
  },
};

type SaveState = "idle" | "saving" | "saved" | "autosaved";
type WorkspaceAssetKind = "recording";
type NewRecordingKind =
  | "screen"
  | "camera"
  | "screen-camera"
  | "upload";

interface RecordingWorkspaceState {
  timeline: TimelineState;
  zoomKeyframes: ZoomKeyframe[];
  cameraKeyframes: CameraKeyframe[];
  scene: {
    backgroundId: SceneBackgroundId;
    backgroundFill?: SceneBackgroundFill | null;
    backgroundMode?: BackgroundMode;
    gradientType?: GradientType;
    shaderKind?: ShaderKind;
    borderRadius: number;
    shadow: number;
    aspectRatio: string;
    autoFit: boolean;
    effects?: BackgroundEffects;
    cardShadow?: CardShadowConfig;
    glass?: GlassLayerConfig;
    animation?: BackgroundAnimationConfig;
  };
  cursor: {
    autoZoom: boolean;
    smoothCursor: boolean;
    cursorSize: number;
    useCustomCursor: boolean;
    enableClickEffect: boolean;
    followCursorZoom: boolean;
    // New cursor magnification system settings
    showCursor: boolean;
    cursorScale: number;
    shadowEnabled: boolean;
    spotlightEnabled: boolean;
    clickAnimationEnabled: boolean;
    smoothMotionEnabled: boolean;
    smoothingStrength?: number;
  };
  audio: {
    muted: boolean;
    noiseStrength: number;
    smoothing: number;
  };
  camera: {
    shape: "ellipse" | "rectangle";
  };
  cameraMotion: {
    enabled: boolean;
    mode: CameraTrackingMode;
    zoomAmount: number;
    followSpeed: number;
    safeZoneWidth: number;
    safeZoneHeight: number;
    clickZoomStrength: number;
    clickAnimDuration: number;
    smoothing: number;
  };
  export: {
    frameRate: number;
  };
  playhead: number;
}

interface ProjectRecording {
  id: string;
  name: string;
  kind: WorkspaceAssetKind;
  duration: number;
  thumbnailUrl?: string | null;
  videoUrl?: string | null;
  createdAt: string;
  updatedAt: string;
  state?: RecordingWorkspaceState;
}

interface EditorProject {
  id: string;
  name: string;
  filePath?: string | null;
  activeRecordingId: string;
  openTabs: string[];
  recordings: ProjectRecording[];
  recordingMode: "standard" | "developer";
  settings: {
    themePreference: ThemePreference;
  };
  workspace: {
    sidebarCollapsed: boolean;
    inspectorMode: WorkspaceMode;
    inspectorGroupByMode: Record<WorkspaceMode, string>;
    expandedInspectorSections: Record<WorkspaceMode, string[]>;
  };
  createdAt: string;
  updatedAt: string;
}

const PROJECT_STORAGE_KEY = "recordscreen.workspace.project";
const PROJECT_AUTOSAVE_KEY = "recordscreen.workspace.autosave";
const PROJECT_RECENTS_KEY = "recordscreen.workspace.recents";
const PROJECT_OPEN_FLAG_KEY = "recordscreen.workspace.open";
const PROJECT_FILE_VERSION = "1.0";

interface RecentProjectFile {
  id: string;
  name: string;
  filePath: string;
  updatedAt: string;
}

interface RecProjectFile {
  version: string;
  project: EditorProject;
}

function createWorkspaceId(prefix: string): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return `${prefix}-${crypto.randomUUID()}`;
  }

  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function nowIso(): string {
  return new Date().toISOString();
}

function createProjectRecording(
  name: string,
  kind: WorkspaceAssetKind,
  videoUrl?: string | null,
  duration = 0,
  state?: RecordingWorkspaceState
): ProjectRecording {
  const timestamp = nowIso();
  return {
    id: createWorkspaceId(kind),
    name,
    kind,
    duration,
    thumbnailUrl: null,
    videoUrl,
    createdAt: timestamp,
    updatedAt: timestamp,
    state,
  };
}

function createDefaultWorkspaceState(): EditorProject["workspace"] {
  return {
    sidebarCollapsed: false,
    inspectorMode: "appearance",
    inspectorGroupByMode: DEFAULT_INSPECTOR_GROUP,
    expandedInspectorSections: DEFAULT_EXPANDED_INSPECTOR_SECTIONS,
  };
}

function normalizeProject(project: EditorProject): EditorProject {
  const allItemIds = [
    ...project.recordings,
  ].map((item) => item.id);
  const activeRecordingId =
    allItemIds.includes(project.activeRecordingId)
      ? project.activeRecordingId
      : allItemIds[0] ?? project.activeRecordingId;
  const openTabs = Array.from(
    new Set([
      ...(project.openTabs ?? []),
      activeRecordingId,
    ].filter((id) => allItemIds.includes(id)))
  );
  const workspace = {
    ...createDefaultWorkspaceState(),
    ...(project.workspace ?? {}),
    inspectorGroupByMode: {
      ...DEFAULT_INSPECTOR_GROUP,
      ...(project.workspace?.inspectorGroupByMode ?? {}),
    },
    expandedInspectorSections: {
      ...DEFAULT_EXPANDED_INSPECTOR_SECTIONS,
      ...(project.workspace?.expandedInspectorSections ?? {}),
    },
  };

  return {
    ...project,
    filePath: project.filePath ?? null,
    activeRecordingId,
    openTabs: openTabs.length > 0 ? openTabs : activeRecordingId ? [activeRecordingId] : [],
    recordingMode: project.recordingMode ?? "standard",
    workspace,
  };
}

function createInitialProject(recordedVideoUrl?: string | null, recordingMode: "standard" | "developer" = "standard"): EditorProject {
  const timestamp = nowIso();
  const firstRecording = createProjectRecording(
    "Recording 1",
    "recording",
    recordedVideoUrl ?? null
  );

  return {
    id: createWorkspaceId("project"),
    name: "Untitled Project",
    filePath: null,
    activeRecordingId: firstRecording.id,
    openTabs: [firstRecording.id],
    recordings: [firstRecording],
    recordingMode,
    settings: {
      themePreference: "system",
    },
    workspace: createDefaultWorkspaceState(),
    createdAt: timestamp,
    updatedAt: timestamp,
  };
}

function readStoredProject(key: string): EditorProject | null {
  if (typeof window === "undefined") return null;

  try {
    const raw = window.localStorage.getItem(key);
    return raw ? normalizeProject(JSON.parse(raw) as EditorProject) : null;
  } catch {
    return null;
  }
}

function writeStoredProject(key: string, project: EditorProject) {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(key, JSON.stringify(project));
}

function readRecentProjectFiles(): RecentProjectFile[] {
  if (typeof window === "undefined") return [];

  try {
    const raw = window.localStorage.getItem(PROJECT_RECENTS_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(parsed)) return [];

    return parsed
      .filter((item): item is RecentProjectFile =>
        Boolean(
          item &&
          typeof item === "object" &&
          typeof item.id === "string" &&
          typeof item.name === "string" &&
          typeof item.filePath === "string"
        )
      )
      .slice(0, 8);
  } catch {
    return [];
  }
}

function writeRecentProjectFiles(recents: RecentProjectFile[]) {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(PROJECT_RECENTS_KEY, JSON.stringify(recents.slice(0, 8)));
}

function buildProjectFile(project: EditorProject): RecProjectFile {
  return {
    version: PROJECT_FILE_VERSION,
    project,
  };
}

function parseProjectFile(contents: string): EditorProject {
  const parsed = JSON.parse(contents) as Partial<RecProjectFile> | EditorProject;
  const project = "project" in parsed ? parsed.project : parsed;
  if (!project || typeof project !== "object") {
    throw new Error("Invalid project file");
  }

  return normalizeProject(project as EditorProject);
}

function getSafeProjectFileName(projectName: string): string {
  const safeName = projectName
    .trim()
    .replace(/[<>:"/\\|?*]/g, "-")
    .replace(/\s+/g, " ")
    || "Untitled Project";

  return safeName.endsWith(".rec") ? safeName : `${safeName}.rec`;
}

function getProjectPathLabel(filePath?: string | null): string {
  if (!filePath) return "Not saved to disk";
  return filePath.replace(/\\/g, "/");
}

function getProjectDirectoryLabel(filePath?: string | null): string {
  if (!filePath) return "Choose a .rec file location";
  const normalized = filePath.replace(/\\/g, "/");
  const slashIndex = normalized.lastIndexOf("/");
  if (slashIndex <= 0) return normalized;
  const dir = normalized.slice(0, slashIndex);
  const parts = dir.split("/");
  if (parts.length <= 2) return dir;
  return `...${parts.slice(-2).join("/")}`;
}

function formatLastSaved(lastSavedAt: string | null): string {
  if (!lastSavedAt) return "Not saved yet";

  const elapsedMs = Date.now() - new Date(lastSavedAt).getTime();
  if (!Number.isFinite(elapsedMs) || elapsedMs < 0) return "Saved";

  const elapsedSeconds = Math.floor(elapsedMs / 1000);
  if (elapsedSeconds < 5) return "Saved just now";
  if (elapsedSeconds < 60) return `Last saved ${elapsedSeconds}s ago`;

  const elapsedMinutes = Math.floor(elapsedSeconds / 60);
  if (elapsedMinutes < 60) {
    return `Last saved ${elapsedMinutes} min${elapsedMinutes === 1 ? "" : "s"} ago`;
  }

  const elapsedHours = Math.floor(elapsedMinutes / 60);
  return `Last saved ${elapsedHours} hr${elapsedHours === 1 ? "" : "s"} ago`;
}

function formatEditedAt(updatedAt: string): string {
  const elapsedMs = Date.now() - new Date(updatedAt).getTime();
  if (!Number.isFinite(elapsedMs) || elapsedMs < 0) return "Edited just now";

  const elapsedSeconds = Math.floor(elapsedMs / 1000);
  if (elapsedSeconds < 60) return "Edited just now";

  const elapsedMinutes = Math.floor(elapsedSeconds / 60);
  if (elapsedMinutes < 60) {
    return `Edited ${elapsedMinutes} min${elapsedMinutes === 1 ? "" : "s"} ago`;
  }

  const elapsedHours = Math.floor(elapsedMinutes / 60);
  if (elapsedHours < 24) {
    return `Edited ${elapsedHours} hr${elapsedHours === 1 ? "" : "s"} ago`;
  }

  const elapsedDays = Math.floor(elapsedHours / 24);
  return `Edited ${elapsedDays} day${elapsedDays === 1 ? "" : "s"} ago`;
}

function getAllProjectItems(project: EditorProject): ProjectRecording[] {
  return [...project.recordings];
}

function getProjectItem(project: EditorProject, id: string): ProjectRecording | undefined {
  return getAllProjectItems(project).find((item) => item.id === id);
}

function formatProjectDuration(duration: number): string {
  if (!Number.isFinite(duration) || duration <= 0) return "0:00";
  const totalSeconds = Math.floor(duration);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  if (hours > 0) {
    return `${hours}:${minutes.toString().padStart(2, "0")}:${seconds
      .toString()
      .padStart(2, "0")}`;
  }

  return `${minutes}:${seconds.toString().padStart(2, "0")}`;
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
  initialProjectFilePath = null,
  onCameraKeyframesChange,
  headerOffset = 0,
  isDeveloperMode = false,
  developerData,
  onDeleteScreenshot,
  editorActionsRef,
  cursorSourceMode,
  cursorPackId,
  initialCursorSettings,
  sourceSegments = [],
}: EditorProps) => {
  const navigate = useNavigate();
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
  const { themePreference, setThemePreference, resolvedTheme, isDark } = useTheme();
  const prefersReducedMotion = useReducedMotion();
  const recoveredProjectRef = useRef<EditorProject | null>(null);
  const [project, setProject] = useState<EditorProject>(() => {
    const storedProject = readStoredProject(PROJECT_STORAGE_KEY);
    const storedAutosave = readStoredProject(PROJECT_AUTOSAVE_KEY);
    const hadOpenSession =
      typeof window !== "undefined" &&
      window.localStorage.getItem(PROJECT_OPEN_FLAG_KEY) === "true";

    if (hadOpenSession && storedAutosave) {
      recoveredProjectRef.current = storedAutosave;
      const resolved = storedProject ?? storedAutosave;
      if (isDeveloperMode) { resolved.recordingMode = "developer"; }
      return resolved;
    }

    const resolved = storedProject ?? createInitialProject(recordedVideoUrl, isDeveloperMode ? "developer" : "standard");
    if (isDeveloperMode) { resolved.recordingMode = "developer"; }
    return resolved;
  });
  const [showRecoveryPrompt, setShowRecoveryPrompt] = useState(
    () => recoveredProjectRef.current !== null
  );
  const [activeRecordingId, setActiveRecordingId] = useState(
    () => project.activeRecordingId
  );
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(
    project.updatedAt ?? null
  );
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [dirtyRecordingIds, setDirtyRecordingIds] = useState<Set<string>>(
    () => new Set()
  );
  const [showNewRecordingMenu, setShowNewRecordingMenu] = useState(false);
  const [renamingRecordingId, setRenamingRecordingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [isRenamingProject, setIsRenamingProject] = useState(false);
  const [projectNameDraft, setProjectNameDraft] = useState(project.name);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(
    () => project.workspace.sidebarCollapsed
  );
  const [draggingTabId, setDraggingTabId] = useState<string | null>(null);
  const [tabContextMenu, setTabContextMenu] = useState<{
    recordingId: string;
    x: number;
    y: number;
  } | null>(null);
  const [recentProjects, setRecentProjects] = useState<RecentProjectFile[]>(readRecentProjectFiles);
  const [projectFilePath, setProjectFilePath] = useState<string | null>(
    () => project.filePath ?? null
  );
  const [fileSaveError, setFileSaveError] = useState<string | null>(null);
  const [comingSoonFeature, setComingSoonFeature] = useState<string | null>(null);
  const [projectOpenStatus, setProjectOpenStatus] = useState<{
    state: "idle" | "opening" | "loaded" | "error";
    message: string;
  }>({ state: "idle", message: "" });
  const newRecordingButtonRef = useRef<HTMLButtonElement>(null);
  const newRecordingAnchorRef = useRef<HTMLElement | null>(null);
  const newRecordingMenuRef = useRef<HTMLDivElement>(null);
  const [newRecordingMenuPosition, setNewRecordingMenuPosition] = useState<{
    left: number;
    top: number;
  } | null>(null);
  const [activeNewRecordingMenuIndex, setActiveNewRecordingMenuIndex] = useState(0);
  const savedSnapshotRef = useRef<string>("");
  const isRestoringRecordingRef = useRef(false);
  const activeRecording = useMemo(
    () => getProjectItem(project, activeRecordingId) ?? project.recordings[0],
    [activeRecordingId, project.recordings]
  );
  const openTabRecordings = useMemo(
    () =>
      project.openTabs
        .map((id) => getProjectItem(project, id))
        .filter((item): item is ProjectRecording => Boolean(item)),
    [project]
  );
  const [isPlaying, setIsPlaying] = useState(false);
  const [backgroundId, setBackgroundId] = useState<SceneBackgroundId>(
    DEFAULT_SCENE_BACKGROUND_ID
  );
  const [backgroundMode, setBackgroundMode] = useState<BackgroundMode>("color");
  const [customBackgroundFill, setCustomBackgroundFill] = useState<SceneBackgroundFill | null>(null);
  const [gradientType, setGradientType] = useState<GradientType>("linear");
  const [shaderKind, setShaderKind] = useState<ShaderKind>("linewaves");
  const [shaderConfigState, setShaderConfigState] = useState<ShaderConfig>({ ...DEFAULT_SHADER_CONFIG });
  const [backgroundEffects, setBackgroundEffects] = useState<BackgroundEffects>({ ...DEFAULT_EFFECTS });
  const [cardShadowConfig, setCardShadowConfig] = useState<CardShadowConfig>({ ...CARD_SHADOW_PRESETS.medium, presetId: "medium" });
  const [glassConfig, setGlassConfig] = useState<GlassLayerConfig>({ ...DEFAULT_GLASS });
  const [animationConfig, setAnimationConfig] = useState<BackgroundAnimationConfig>({ ...DEFAULT_ANIMATION });

  const [borderRadius, setBorderRadius] = useState([12]);
  const [shadow, setShadow] = useState([60]);
  const [aspectRatio, setAspectRatio] = useState("16:9");
  const [autoFit, setAutoFit] = useState(true);
  const [videoNativeRatio, setVideoNativeRatio] = useState(16 / 9);
  const backgroundPresets = SCENE_BACKGROUND_PRESETS[resolvedTheme];
  const activeBackgroundPreset = useMemo(
    () => getSceneBackgroundPreset(resolvedTheme, backgroundId),
    [backgroundId, resolvedTheme]
  );
  const effectiveBackgroundFill = useMemo(
    () => customBackgroundFill ?? activeBackgroundPreset.fill,
    [customBackgroundFill, activeBackgroundPreset]
  );
  const sceneConfig = useMemo<EditorSceneConfig>(
    () => ({
      ...buildEditorSceneConfig(
        resolvedTheme,
        backgroundId,
        borderRadius[0] ?? 0,
        shadow[0] ?? 0
      ),
      backgroundFill: effectiveBackgroundFill,
      backgroundMode,
      gradientType,
      shaderConfig: { ...shaderConfigState, kind: shaderKind },
      effects: backgroundEffects,
      cardShadow: cardShadowConfig,
      glass: glassConfig,
      animation: animationConfig,
    }),
    [backgroundId, borderRadius, shadow, resolvedTheme, effectiveBackgroundFill, backgroundMode, gradientType, shaderKind, shaderConfigState, backgroundEffects, cardShadowConfig, glassConfig, animationConfig]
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
  // Custom cursor & click effect toggles — OFF by default (user-controlled)
  const [useCustomCursor, setUseCustomCursor] = useState(false);
  const [enableClickEffect, setEnableClickEffect] = useState(false);
  // Cursor-follow zoom — OFF by default; makes zoom origin track mouse position
  const [followCursorZoom, setFollowCursorZoom] = useState(false);
  const [clickZoomStrength, setClickZoomStrength] = useState([1.85]);
  const [hoverZoomStrength, setHoverZoomStrength] = useState([1.12]);
  const [clickZoomHold, setClickZoomHold] = useState([2.2]);
  // New cursor magnification system state
  const [showCursor, setShowCursor] = useState(true);
  const [cursorScale, setCursorScale] = useState([1.0]);
  const [cursorShadowEnabled, setCursorShadowEnabled] = useState(true);
  const [cursorSpotlightEnabled, setCursorSpotlightEnabled] = useState(false);
  const [cursorClickAnimationEnabled, setCursorClickAnimationEnabled] = useState(true);
  const [cursorSmoothMotionEnabled, setCursorSmoothMotionEnabled] = useState(true);
  const [cursorSmoothingStrength, setCursorSmoothingStrength] = useState(50);
  const [cursorSmoothingAlgorithm, setCursorSmoothingAlgorithm] = useState<"catmull-rom" | "bezier" | "kalman" | "mass-spring">("catmull-rom");
  const [cursorVelocityAwareness, setCursorVelocityAwareness] = useState(80);
  const [cursorMaxLagPixels, setCursorMaxLagPixels] = useState(20);
  const [cursorShowTrail, setCursorShowTrail] = useState(false);

  // Camera Motion Auto-Focus system state
  const [cameraMotionEnabled, setCameraMotionEnabled] = useState(false);
  const [cameraTrackingMode, setCameraTrackingMode] = useState<CameraTrackingMode>("smart-focus");
  const [cameraZoomAmount, setCameraZoomAmount] = useState([1.2]);
  const [cameraFollowSpeed, setCameraFollowSpeed] = useState([0.08]);
  const [cameraSafeZoneWidth, setCameraSafeZoneWidth] = useState([400]);
  const [cameraSafeZoneHeight, setCameraSafeZoneHeight] = useState([250]);
  const [cameraClickZoomStrength, setCameraClickZoomStrength] = useState([1.4]);
  const [cameraClickAnimDuration, setCameraClickAnimDuration] = useState([250]);
  const [cameraSmoothing, setCameraSmoothing] = useState([0.08]);
  const cameraMotionRef = useRef<CameraMotionController | null>(null);
  if (!cameraMotionRef.current) {
    cameraMotionRef.current = new CameraMotionController({
      enabled: cameraMotionEnabled,
      mode: cameraTrackingMode,
      zoomAmount: cameraZoomAmount[0] ?? 1.2,
      followSpeed: cameraFollowSpeed[0] ?? 0.08,
      safeZoneWidth: cameraSafeZoneWidth[0] ?? 400,
      safeZoneHeight: cameraSafeZoneHeight[0] ?? 250,
      clickZoomStrength: cameraClickZoomStrength[0] ?? 1.4,
      clickAnimDuration: cameraClickAnimDuration[0] ?? 250,
      smoothing: cameraSmoothing[0] ?? 0.08,
    });
  }
  const cameraMotionStateRef = useRef({ x: 0, y: 0, zoom: 1, targetX: 0, targetY: 0, targetZoom: 1, velocityX: 0, velocityY: 0, isAnimating: false });

  // Initialize cursor controls from recording preset
  useEffect(() => {
    if (initialCursorSettings) {
      setShowCursor(initialCursorSettings.visible);
      setCursorScale([initialCursorSettings.scale]);
      setCursorShadowEnabled(initialCursorSettings.shadowEnabled);
      setCursorSpotlightEnabled(initialCursorSettings.spotlightEnabled);
      setCursorClickAnimationEnabled(initialCursorSettings.clickAnimationEnabled);
      setCursorSmoothMotionEnabled(initialCursorSettings.smoothMotionEnabled);
      if (initialCursorSettings.smoothingStrength !== undefined) {
        setCursorSmoothingStrength(initialCursorSettings.smoothingStrength);
      }
      if (initialCursorSettings.smoothingAlgorithm) setCursorSmoothingAlgorithm(initialCursorSettings.smoothingAlgorithm);
      if (initialCursorSettings.smoothingVelocityAwareness !== undefined) setCursorVelocityAwareness(initialCursorSettings.smoothingVelocityAwareness * 100);
      if (initialCursorSettings.smoothingMaxLagPixels !== undefined) setCursorMaxLagPixels(initialCursorSettings.smoothingMaxLagPixels);
      if (initialCursorSettings.showTrail !== undefined) setCursorShowTrail(initialCursorSettings.showTrail);
    }
  }, [initialCursorSettings]);

  // Sync legacy cursorSize with cursorScale for editor preview overlay
  useEffect(() => {
    setCursorSize([Math.round((cursorScale[0] ?? 1) * 100)]);
  }, [cursorScale]);
  const [selectedEventId, setSelectedEventId] = useState<string | null>(null);

  // Webcam face cam state
  const [webcamShape, setWebcamShape] = useState<"ellipse" | "rectangle">("ellipse");
  // Draggable webcam overlay state — position is driven by `webcamPos` preset; after user drags it stores the snapped corner
  const [previewSurfaceSize, setPreviewSurfaceSize] = useState({
    width: 0,
    height: 0,
  });
  // Sync camera motion config to controller whenever state changes
  useEffect(() => {
    const ctrl = cameraMotionRef.current;
    if (ctrl) {
      ctrl.setConfig({
        enabled: cameraMotionEnabled,
        mode: cameraTrackingMode,
        zoomAmount: cameraZoomAmount[0] ?? 1.2,
        followSpeed: cameraFollowSpeed[0] ?? 0.08,
        safeZoneWidth: cameraSafeZoneWidth[0] ?? 400,
        safeZoneHeight: cameraSafeZoneHeight[0] ?? 250,
        clickZoomStrength: cameraClickZoomStrength[0] ?? 1.4,
        clickAnimDuration: cameraClickAnimDuration[0] ?? 250,
        smoothing: cameraSmoothing[0] ?? 0.08,
      });
    }
    if (previewSurfaceSize.width > 0 && previewSurfaceSize.height > 0) {
      ctrl?.setViewport(previewSurfaceSize.width, previewSurfaceSize.height);
    }
  }, [cameraMotionEnabled, cameraTrackingMode, cameraZoomAmount, cameraFollowSpeed, cameraSafeZoneWidth, cameraSafeZoneHeight, cameraClickZoomStrength, cameraClickAnimDuration, cameraSmoothing, previewSurfaceSize]);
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

  // ── Camera01Icon layer system — timeline-based keyframes ────────────────────────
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
      sourceSegments,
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
      setMetadataStatus("ready");
    };

    const handleError = () => {
      console.warn("[BackgroundTask] Video metadata load failed");
      setMetadataStatus("error");
    };

    video.addEventListener("loadedmetadata", handleLoaded);
    video.addEventListener("error", handleError);
    return () => {
      video.removeEventListener("loadedmetadata", handleLoaded);
      video.removeEventListener("error", handleError);
    };
  }, [autoFit]);

  // ── Waveform state (precomputed ONCE, never in render/RAF) ──────────────────
  const [waveform, setWaveform] = useState<number[]>([]);
  const waveformCanvasRef = useRef<HTMLCanvasElement>(null);
  const [waveformStatus, setWaveformStatus] = useState<"idle" | "loading" | "ready" | "error">("idle");

  // ── Metadata loading status ─────────────────────────────────────────────────
  const [metadataStatus, setMetadataStatus] = useState<"loading" | "ready" | "error">("loading");

  // ── Silence detection state — populated on explicit user action only ─────────
  const [silenceRanges, setSilenceRanges] = useState<SilenceRange[]>([]);
  const [isAnalyzingSilence, setIsAnalyzingSilence] = useState(false);

  // ── Noise reduction state — populated on explicit user action only ──────────
  const [isReducingNoise, setIsReducingNoise] = useState(false);
  const [noiseResult, setNoiseResult] = useState<NoiseReductionResult | null>(null);
  const [noiseStrength, setNoiseStrength] = useState(0.02);
  const [smoothing, setSmoothing] = useState(0.1);

  const frameMix = useMemo(() => {
    const radiusNorm = clamp((borderRadius[0] ?? 0) / 32, 0, 1);
    const shadowNorm = clamp((shadow[0] ?? 0) / 100, 0, 1);
    const total = radiusNorm + shadowNorm;
    return total > 0 ? radiusNorm / total : 0.5;
  }, [borderRadius, shadow]);
  const handleFrameMixChange = useCallback((nextValue: number) => {
    const normalized = clamp(nextValue, 0, 1);
    setBorderRadius([Math.round(normalized * 32)]);
    setShadow([Math.round((1 - normalized) * 100)]);
  }, []);

  useEffect(() => {
    const source = recordedBlob ?? recordedVideoUrl;
    if (!source) return;
    let cancelled = false;
    const t0 = performance.now();
    setWaveformStatus("loading");
    console.log("[BackgroundTask] Waveform extraction started");
    getWaveformData(source as Blob | string).then((data) => {
      if (!cancelled) {
        setWaveform(data);
        setWaveformStatus("ready");
        console.log(`[Profiling] Waveform generated: ${(performance.now() - t0).toFixed(0)} ms`);
      }
    }).catch((error) => {
      if (!cancelled) {
        console.warn("[BackgroundTask] Waveform extraction failed", error);
        setWaveformStatus("error");
      }
    });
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
      grad.addColorStop(0, "rgba(163,230,53,0.9)");   // lime top
      grad.addColorStop(0.5, "rgba(132,204,22,0.95)"); // lime-500 middle
      grad.addColorStop(1, "rgba(163,230,53,0.9)");   // lime bottom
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
  const frameRate = DEFAULT_FRAME_RATE;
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
  const timelineMarkers = useMemo<TimelineMarker[]>(() => {
    const markers: TimelineMarker[] = [];

    if (developerData?.events.length) {
      for (const event of developerData.events) {
        markers.push({
          id: event.id,
          time: event.timestamp / 1000,
          color: event.type === "error" ? "#ef4444" : event.type === "issue-marker" ? "#f97316" : event.type === "click" ? "#38bdf8" : "#a78bfa",
          label: event.title,
        });
      }
    }

    if (autoZoom && timelineDuration > 0) {
      const zoomTrackMarkers = zoomMarkers.map((pct, index) => ({
        id: `zoom-${index}`,
        time: (pct / 100) * timelineDuration,
        color: "#a855f7",
      }));

      const clickTrackMarkers = effectiveMouseEvents
        .filter((event) => event.click)
        .map((event, index) => ({
          id: `click-${index}`,
          time: event.t,
          color: "#fbbf24",
        }));

      markers.push(...zoomTrackMarkers, ...clickTrackMarkers);
    }

    return markers.sort((a, b) => a.time - b.time);
  }, [autoZoom, effectiveMouseEvents, timelineDuration, zoomMarkers, developerData]);

  const sourceChangeMarkers = useMemo<TimelineMarker[]>(() => {
    return (editorTimelineState.markers ?? [])
      .filter((m) => m.type === "source-change")
      .map((m) => ({
        ...m,
        color: m.color ?? "#84cc16",
      }));
  }, [editorTimelineState.markers]);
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

  // Camera01Icon state — evaluated from keyframes at the current playback time.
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
        sourceSegments,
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
        sourceSegments,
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
        sourceSegments,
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

  // Sync presentation store objects into the timeline as clips (one per object = one lane)
  useEffect(() => {
    const unsubscribe = usePresentationStore.subscribe((state, prevState) => {
      // Only react when objects array actually changes (length or ids)
      const objects = state.objects;
      const prevObjects = prevState?.objects ?? [];
      const idsChanged =
        objects.length !== prevObjects.length ||
        objects.some((o, i) => prevObjects[i]?.id !== o.id);
      const timesChanged = objects.some(
        (o, i) =>
          prevObjects[i] &&
          (Math.abs(prevObjects[i]!.startTime - o.startTime) > 0.001 ||
            Math.abs(prevObjects[i]!.endTime - o.endTime) > 0.001 ||
            prevObjects[i]!.name !== o.name)
      );
      if (!idsChanged && !timesChanged) return;

      setEditorTimelineState((prevTimeline) => {
        const prevClips = prevTimeline.clips.filter(
          (c) => c.trackId === PRESENTATION_TRACK_ID
        );
        const prevIds = new Set(prevClips.map((c) => c.id));
        const objectIds = new Set(objects.map((o) => o.id));

        const clipsToAdd: typeof prevTimeline.clips = [];
        const clipsToRemove: string[] = [];

        // Remove clips for deleted objects
        for (const clip of prevClips) {
          if (!objectIds.has(clip.id)) {
            clipsToRemove.push(clip.id);
          }
        }

        // Add or update clips for current objects
        for (const obj of objects) {
          const existing = prevClips.find((c) => c.id === obj.id);
          if (!existing) {
            clipsToAdd.push({
              id: obj.id,
              trackId: PRESENTATION_TRACK_ID,
              type: PRESENTATION_TRACK_TYPE as TimelineClip["type"],
              label: obj.name || obj.type,
              start: obj.startTime,
              end: obj.endTime,
              keyframes: [],
            });
          } else if (
            Math.abs(existing.start - obj.startTime) > 0.001 ||
            Math.abs(existing.end - obj.endTime) > 0.001 ||
            existing.label !== (obj.name || obj.type)
          ) {
            clipsToAdd.push({
              ...existing,
              start: obj.startTime,
              end: obj.endTime,
              label: obj.name || obj.type,
            });
          }
        }

        if (clipsToAdd.length === 0 && clipsToRemove.length === 0) {
          return prevTimeline;
        }

        let nextClips = prevTimeline.clips.filter(
          (c) => !clipsToRemove.includes(c.id)
        );
        const addIds = new Set(clipsToAdd.map((c) => c.id));
        nextClips = nextClips.filter((c) => !addIds.has(c.id));
        nextClips.push(...clipsToAdd);

        return {
          ...prevTimeline,
          clips: nextClips,
        };
      });
    });
    return unsubscribe;
  }, []);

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

      // Propagate presentation clip changes back to the presentation store
      const presentationClips = nextTimeline.clips.filter(
        (c) => c.trackId === PRESENTATION_TRACK_ID
      );
      const store = usePresentationStore.getState();
      for (const clip of presentationClips) {
        const obj = store.objects.find((o) => o.id === clip.id);
        if (
          obj &&
          (Math.abs(obj.startTime - clip.start) > 0.001 ||
            Math.abs(obj.endTime - clip.end) > 0.001 ||
            obj.name !== clip.label)
        ) {
          store.updateObject(clip.id, {
            startTime: clip.start,
            endTime: clip.end,
            name: clip.label || obj.name,
          });
        }
      }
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

  // ── Cursor Path Smoothing Engine ─────────────────────────────────────────────
  // Post-recording smoothing transforms raw cursor points into fluid motion.
  // The original path is NEVER modified — smoothing is applied as a layer on top.
  const smoothingEngineRef = useRef<CursorSmoothingEngine>(new CursorSmoothingEngine());
  const [smoothedCursorEvents, setSmoothedCursorEvents] = useState<Array<{ t: number; x: number; y: number }> | null>(null);

  // Regenerate smoothed path whenever smoothing strength or raw events change
  useEffect(() => {
    if (cursorSmoothingStrength <= 0 || effectiveMouseEvents.length === 0) {
      setSmoothedCursorEvents(null);
      return;
    }
    const rawData = effectiveMouseEvents.map((e) => ({ t: e.t, x: e.x, y: e.y }));
    const result = smoothingEngineRef.current.generateSmoothedPath(rawData, {
      strength: cursorSmoothingStrength,
      adaptive: true,
      algorithm: cursorSmoothingAlgorithm,
      intensity: cursorSmoothingStrength / 100,
      velocityAwareness: cursorVelocityAwareness / 100,
      maxLagPixels: cursorMaxLagPixels,
    });
    setSmoothedCursorEvents(
      result.smoothedPath.map((p) => ({ t: p.timestamp, x: p.x, y: p.y }))
    );
  }, [cursorSmoothingStrength, cursorSmoothingAlgorithm, cursorVelocityAwareness, cursorMaxLagPixels, effectiveMouseEvents]);

  // Resolve the effective cursor events for the cursor engine:
  // Use smoothed events when strength > 0, otherwise use raw events.
  const cursorEngineEvents = useMemo(() => {
    if (cursorSmoothingStrength > 0 && smoothedCursorEvents && smoothedCursorEvents.length > 0) {
      return smoothedCursorEvents;
    }
    return effectiveMouseEvents;
  }, [cursorSmoothingStrength, smoothedCursorEvents, effectiveMouseEvents]);

  // ── Event-Driven Cursor Engine ─────────────────────────────────────────────
  // Single source of truth for cursor position + click-driven zoom.
  //  - OS cursor: hidden in canvas zone via injected CSS
  //  - Custom cursor: composited INSIDE the video layer (motion.div below)
  //  - Click events: the ONLY zoom trigger — fires zoom at exact click coords
  //  - Preview == export: same interpolation function used in both
  const cursor = useEventDrivenCursor({
    legacyEvents: cursorEngineEvents,
    hasRecording: effectiveMouseEvents.length > 0,
    isPlaying,
    autoZoom,
    smooth: smoothCursor,
    zoomConfig: {
      clickScale: clickZoomStrength[0] ?? 1.85,
      hoverScale: hoverZoomStrength[0] ?? 1.12,
      holdDuration: clickZoomHold[0] ?? 2.2,
    },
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

  // Derived: keyframe zoom MotionValues drive the preview video transform.
  // These are the SAME values the export compositor uses — preview == export.
  const hasKeyframes = editableKeyframes.length > 0;
  const useKeyframeZoom = autoZoom && hasKeyframes;
  // Gate zoom scale behind the autoZoom toggle (used in debug display only)
  const zoomScale = autoZoom ? engineZoomScale : 1;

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

        // ── Camera Motion Auto-Focus ────────────────────────────────────────────
        // Drive camera controller with interpolated cursor position during playback.
        // Uses the same cursor replay data that drives the cursor overlay.
        const replayEvents = legacyEventsToReplay(effectiveMouseEvents);
        if (cameraMotionEnabled && replayEvents.length > 0) {
          const prevTime = safeCurrent - 1 / 60;
          const cursorState = interpolateReplayAtTime(replayEvents, safeCurrent, prevTime);
          const ctrl = cameraMotionRef.current;
          if (ctrl) {
            const videoEl = videoRef.current;
            const previewW = videoEl?.videoWidth ?? 1920;
            const previewH = videoEl?.videoHeight ?? 1080;
            const cursorPxX = (cursorState.x / 100) * previewW;
            const cursorPxY = (cursorState.y / 100) * previewH;
            const camState = ctrl.update(safeCurrent, cursorPxX, cursorPxY);
            cameraMotionStateRef.current = camState;

            // Apply camera transform to the canvas container so video, cursor, and
            // overlays all move together as a unified camera layer.
            const camZoom = camState.zoom;
            const camX = camState.x;
            const camY = camState.y;
            const canvasContainer = canvasRef.current;
            const parent = canvasContainer?.parentElement;
            if (canvasContainer && parent) {
              const scale = Math.max(1, camZoom);
              if (scale > 1.001 || Math.abs(camX) > 0.5 || Math.abs(camY) > 0.5) {
                canvasContainer.style.transform = `scale(${scale}) translate(${camX / scale}px, ${camY / scale}px)`;
                canvasContainer.style.transformOrigin = "50% 50%";
                canvasContainer.style.willChange = "transform";
              } else {
                canvasContainer.style.transform = "";
                canvasContainer.style.willChange = "";
              }
            }
          }
        } else {
          // Reset camera transform when disabled
          const canvasContainer = canvasRef.current;
          if (canvasContainer && canvasContainer.style.transform) {
            canvasContainer.style.transform = "";
            canvasContainer.style.willChange = "";
          }
          const ctrl = cameraMotionRef.current;
          if (ctrl) ctrl.reset();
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
  }, [videoDuration, autoZoom, editableKeyframes, kfRawScale, kfRawOriginX, kfRawOriginY, timelineDuration, cameraMotionEnabled, effectiveMouseEvents]);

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

  const cleanupAmount = useMemo(() => {
    const normalized = clamp(noiseStrength / 0.1, 0, 1);
    return Math.round(normalized * 100);
  }, [noiseStrength]);
  const handleCleanupAmountChange = useCallback((value: number[]) => {
    const normalized = clamp((value[0] ?? 0) / 100, 0, 1);
    setNoiseStrength(Number((normalized * 0.1).toFixed(3)));
    setSmoothing(Number((0.05 + normalized * 0.25).toFixed(2)));
    setNoiseResult(null);
  }, []);

  const [isFocusMode, setIsFocusMode] = useState(false);
  const activeTrimWidth = Math.max(0, trimEnd - trimStart);
  const trimmedDuration = timelineDuration * (activeTrimWidth / 100);

  // Right panel tab state
  const [rightPanelTab, setRightPanelTab] = useState<WorkspaceMode>("appearance");
  const workspaceMode: WorkspaceMode = rightPanelTab;
  const workspaceLayout = WORKSPACE_LAYOUT[workspaceMode];
  const [inspectorSearch, setInspectorSearch] = useState("");

  // Timeline manual height override (null = use auto-computed default)
  const [timelineHeightOverride, setTimelineHeightOverride] = useState<number | null>(null);
  const timelineSurfaceRef = useRef<HTMLDivElement>(null);
  const timelineDragRef = useRef<{ startY: number; startHeight: number } | null>(null);

  const workspaceScrollRef = useRef<HTMLDivElement>(null);
  const canvasStackRef = useRef<HTMLDivElement>(null);
  const [isCanvasStackPinned, setIsCanvasStackPinned] = useState(false);

  // Auto-compute timeline height from track layout — guarantees all 5 lanes visible
  const autoTimelineHeight = useMemo(() => {
    const laneHeights = Object.values(TRACK_LAYOUT);
    const laneCount = laneHeights.length;
    const laneTotal = laneHeights.reduce((sum, h) => sum + h, 0);
    const laneContent = RULER_HEIGHT + laneTotal + Math.max(0, laneCount - 1);
    const nleToolbar = 46;
    const nleEditorGap = 8;
    const nleEditorTotal = laneContent + nleToolbar + nleEditorGap;
    const wrapperBorder = 2;
    const wrapperPadding = 6;
    const controlsBar = 54;
    const surfaceGap = 8;
    const surfacePadding = 26;
    return nleEditorTotal + wrapperBorder + wrapperPadding + controlsBar + surfaceGap + surfacePadding;
  }, []);

  useEffect(() => {
    setTimelineHeightOverride(null);
  }, [workspaceMode]);

  const resolvedTimelineHeight = timelineHeightOverride ?? autoTimelineHeight;

  const handleTimelineResizeMove = useCallback((e: MouseEvent) => {
    if (!timelineDragRef.current) return;
    const delta = timelineDragRef.current.startY - e.clientY;
    const newHeight = Math.max(180, Math.min(window.innerHeight * 0.82, timelineDragRef.current.startHeight + delta));
    setTimelineHeightOverride(newHeight);
  }, []);

  const handleTimelineResizeEnd = useCallback(() => {
    timelineDragRef.current = null;
    document.removeEventListener("mousemove", handleTimelineResizeMove);
    document.removeEventListener("mouseup", handleTimelineResizeEnd);
    document.body.style.cursor = "";
    document.body.style.userSelect = "";
  }, [handleTimelineResizeMove]);

  const handleTimelineResizeStart = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    if (!timelineSurfaceRef.current) return;
    const rect = timelineSurfaceRef.current.getBoundingClientRect();
    timelineDragRef.current = {
      startY: e.clientY,
      startHeight: rect.height,
    };
    document.body.style.cursor = "row-resize";
    document.body.style.userSelect = "none";
    document.addEventListener("mousemove", handleTimelineResizeMove);
    document.addEventListener("mouseup", handleTimelineResizeEnd);
  }, [handleTimelineResizeMove, handleTimelineResizeEnd]);
  const [inspectorGroupByMode, setInspectorGroupByMode] = useState<Record<WorkspaceMode, string>>(DEFAULT_INSPECTOR_GROUP);
  const [expandedInspectorSections, setExpandedInspectorSections] = useState<Record<WorkspaceMode, string[]>>(DEFAULT_EXPANDED_INSPECTOR_SECTIONS);
  const activeInspectorGroup = inspectorGroupByMode[workspaceMode];
  const normalizedInspectorSearch = inspectorSearch.trim().toLowerCase();
  const isSearchingInspector = normalizedInspectorSearch.length > 0;
  const inspectorGroups = INSPECTOR_GROUPS[workspaceMode];
  const setActiveInspectorGroup = useCallback((value: string) => {
    setInspectorGroupByMode((prev) => ({ ...prev, [workspaceMode]: value }));
  }, [workspaceMode]);
  const toggleInspectorSection = useCallback((sectionId: string) => {
    setExpandedInspectorSections((prev) => {
      const current = prev[workspaceMode] ?? [];
      return {
        ...prev,
        [workspaceMode]: current.includes(sectionId)
          ? current.filter((id) => id !== sectionId)
          : [...current, sectionId],
      };
    });
  }, [workspaceMode]);
  const isInspectorSectionExpanded = useCallback((sectionId: string) => {
    return (expandedInspectorSections[workspaceMode] ?? []).includes(sectionId);
  }, [expandedInspectorSections, workspaceMode]);
  const matchesInspectorSearch = useCallback((terms: string[]) => {
    if (!normalizedInspectorSearch) return true;
    return terms.some((term) => term.toLowerCase().includes(normalizedInspectorSearch));
  }, [normalizedInspectorSearch]);
  const shouldShowInspectorSection = useCallback((group: string, terms: string[]) => {
    return (isSearchingInspector || activeInspectorGroup === group) && matchesInspectorSearch(terms);
  }, [activeInspectorGroup, isSearchingInspector, matchesInspectorSearch]);

  const currentRecordingState = useMemo<RecordingWorkspaceState>(() => ({
    timeline: timelineState,
    zoomKeyframes: editableKeyframes,
    cameraKeyframes,
    scene: {
      backgroundId,
      backgroundFill: customBackgroundFill,
      backgroundMode,
      gradientType,
      shaderKind,
      borderRadius: borderRadius[0] ?? 0,
      shadow: shadow[0] ?? 0,
      aspectRatio,
      autoFit,
      effects: backgroundEffects,
      cardShadow: cardShadowConfig,
      glass: glassConfig,
      animation: animationConfig,
    },
    cursor: {
      autoZoom,
      smoothCursor,
      cursorSize: cursorSize[0] ?? 100,
      useCustomCursor,
      enableClickEffect,
      followCursorZoom,
      showCursor,
      cursorScale: cursorScale[0] ?? 1.0,
      shadowEnabled: cursorShadowEnabled,
      spotlightEnabled: cursorSpotlightEnabled,
      clickAnimationEnabled: cursorClickAnimationEnabled,
      smoothMotionEnabled: cursorSmoothMotionEnabled,
      smoothingStrength: cursorSmoothingStrength,
      smoothingAlgorithm: cursorSmoothingAlgorithm,
      smoothingVelocityAwareness: cursorVelocityAwareness / 100,
      smoothingMaxLagPixels: cursorMaxLagPixels,
      smoothingMode: "postprocess",
      showTrail: cursorShowTrail,
      trailLength: 4,
      trailFade: 0.18,
    },
    audio: {
      muted: isAudioMuted,
      noiseStrength,
      smoothing,
    },
    camera: {
      shape: webcamShape,
    },
    cameraMotion: {
      enabled: cameraMotionEnabled,
      mode: cameraTrackingMode,
      zoomAmount: cameraZoomAmount[0] ?? 1.2,
      followSpeed: cameraFollowSpeed[0] ?? 0.08,
      safeZoneWidth: cameraSafeZoneWidth[0] ?? 400,
      safeZoneHeight: cameraSafeZoneHeight[0] ?? 250,
      clickZoomStrength: cameraClickZoomStrength[0] ?? 1.4,
      clickAnimDuration: cameraClickAnimDuration[0] ?? 250,
      smoothing: cameraSmoothing[0] ?? 0.08,
    },
    export: {
      frameRate,
    },
    playhead: currentTime,
  }), [
    aspectRatio,
    autoFit,
    autoZoom,
    backgroundId,
    borderRadius,
    cameraKeyframes,
    currentTime,
    cursorSize,
    editableKeyframes,
    enableClickEffect,
    followCursorZoom,
    frameRate,
    isAudioMuted,
    noiseStrength,
    shadow,
    smoothCursor,
    smoothing,
    timelineState,
    useCustomCursor,
    webcamShape,
    showCursor,
    cursorScale,
    cursorShadowEnabled,
    cursorSpotlightEnabled,
    cursorClickAnimationEnabled,
    cursorSmoothMotionEnabled,
  ]);

  const projectWithCurrentRecording = useCallback((baseProject: EditorProject, touch = true): EditorProject => {
    const timestamp = touch ? nowIso() : baseProject.updatedAt;
    const updateItem = (item: ProjectRecording): ProjectRecording =>
      item.id === activeRecordingId
        ? {
            ...item,
            duration: timelineDuration,
            videoUrl: item.videoUrl ?? recordedVideoUrl ?? null,
            updatedAt: touch ? timestamp : item.updatedAt,
            state: currentRecordingState,
          }
        : item;

    return {
      ...baseProject,
      filePath: projectFilePath,
      activeRecordingId,
      openTabs: baseProject.openTabs.includes(activeRecordingId)
        ? baseProject.openTabs
        : [...baseProject.openTabs, activeRecordingId],
      recordings: baseProject.recordings.map(updateItem),
      settings: {
        themePreference,
      },
      workspace: {
        sidebarCollapsed,
        inspectorMode: workspaceMode,
        inspectorGroupByMode,
        expandedInspectorSections,
      },
      updatedAt: timestamp,
    };
  }, [
    activeRecordingId,
    currentRecordingState,
    expandedInspectorSections,
    inspectorGroupByMode,
    projectFilePath,
    recordedVideoUrl,
    sidebarCollapsed,
    themePreference,
    timelineDuration,
    workspaceMode,
  ]);

  const updateRecentProjectFile = useCallback((savedProject: EditorProject, filePath: string) => {
    const nextRecent: RecentProjectFile = {
      id: savedProject.id,
      name: savedProject.name,
      filePath,
      updatedAt: savedProject.updatedAt,
    };
    const nextRecents = [
      nextRecent,
      ...recentProjects.filter((recent) => recent.filePath !== filePath),
    ].slice(0, 8);
    writeRecentProjectFiles(nextRecents);
    setRecentProjects(nextRecents);
  }, [recentProjects]);

  const persistProject = useCallback((nextProject: EditorProject, state: SaveState = "saved") => {
    setSaveState(state === "autosaved" ? "saving" : "saving");
    window.setTimeout(() => {
      writeStoredProject(PROJECT_STORAGE_KEY, nextProject);
      writeStoredProject(PROJECT_AUTOSAVE_KEY, nextProject);
      window.localStorage.setItem(PROJECT_OPEN_FLAG_KEY, "true");
      savedSnapshotRef.current = JSON.stringify(nextProject);
      setProject(nextProject);
      setLastSavedAt(nextProject.updatedAt);
      setHasUnsavedChanges(false);
      setDirtyRecordingIds(new Set());
      setSaveState(state);
    }, 260);
  }, []);

  const saveProjectFile = useCallback(async (sourceProject: EditorProject, mode: "save" | "save-as") => {
    const timestamp = nowIso();
    let targetPath = mode === "save" ? projectFilePath : null;

    if (!targetPath) {
      const selection = await nativeBridge.selectProjectSavePath(getSafeProjectFileName(sourceProject.name));
      if (selection.canceled || !selection.filePath) return null;
      targetPath = selection.filePath;
    }

    const nextProject: EditorProject = {
      ...sourceProject,
      filePath: targetPath,
      updatedAt: timestamp,
    };
    const contents = JSON.stringify(buildProjectFile(nextProject), null, 2);
    const result = await nativeBridge.saveProjectToPath(targetPath, contents);
    const savedProject = {
      ...nextProject,
      filePath: result.filePath,
    };

    writeStoredProject(PROJECT_STORAGE_KEY, savedProject);
    writeStoredProject(PROJECT_AUTOSAVE_KEY, savedProject);
    window.localStorage.setItem(PROJECT_OPEN_FLAG_KEY, "true");
    savedSnapshotRef.current = JSON.stringify(savedProject);
    setProject(savedProject);
    setProjectFilePath(result.filePath);
    setLastSavedAt(savedProject.updatedAt);
    setHasUnsavedChanges(false);
    setDirtyRecordingIds(new Set());
    setSaveState("saved");
    setFileSaveError(null);
    updateRecentProjectFile(savedProject, result.filePath);

    return savedProject;
  }, [projectFilePath, updateRecentProjectFile]);

  const handleSaveProject = useCallback(async () => {
    setSaveState("saving");
    try {
      const nextProject = projectWithCurrentRecording(project);
      if (nativeBridge.canUseProjectFiles()) {
        const saved = await saveProjectFile(nextProject, "save");
        if (!saved) setSaveState(hasUnsavedChanges ? "idle" : "saved");
        return;
      }

      persistProject(nextProject, "saved");
    } catch (error) {
      setSaveState("idle");
      setFileSaveError(error instanceof Error ? error.message : "Could not save project");
    }
  }, [hasUnsavedChanges, persistProject, project, projectWithCurrentRecording, saveProjectFile]);

  const handleSaveAsProject = useCallback(async () => {
    setSaveState("saving");
    try {
      const sourceProject = projectWithCurrentRecording(project);
      if (nativeBridge.canUseProjectFiles()) {
        const saved = await saveProjectFile(sourceProject, "save-as");
        if (!saved) setSaveState(hasUnsavedChanges ? "idle" : "saved");
        return;
      }

    const duplicatedAt = nowIso();
    const idMap = new Map<string, string>();
    const cloneItem = (item: ProjectRecording, prefix = item.kind): ProjectRecording => {
      const nextId = createWorkspaceId(prefix);
      idMap.set(item.id, nextId);
      return {
        ...item,
        id: nextId,
        createdAt: duplicatedAt,
        updatedAt: duplicatedAt,
      };
    };
    const duplicatedProject: EditorProject = {
      ...sourceProject,
      id: createWorkspaceId("project"),
      name: `${sourceProject.name} v2`,
      createdAt: duplicatedAt,
      updatedAt: duplicatedAt,
      recordings: sourceProject.recordings.map((recording) => cloneItem(recording, "recording")),
    };
    duplicatedProject.openTabs = sourceProject.openTabs
      .map((id) => idMap.get(id))
      .filter((id): id is string => Boolean(id));
    duplicatedProject.activeRecordingId =
      idMap.get(sourceProject.activeRecordingId) ??
      duplicatedProject.openTabs[0] ??
      duplicatedProject.recordings[0]?.id ??
      activeRecordingId;
    if (!duplicatedProject.openTabs.includes(duplicatedProject.activeRecordingId)) {
      duplicatedProject.openTabs = [
        duplicatedProject.activeRecordingId,
        ...duplicatedProject.openTabs,
      ];
    }

    setActiveRecordingId(duplicatedProject.activeRecordingId);
    persistProject(duplicatedProject, "saved");
    } catch (error) {
      setSaveState("idle");
      setFileSaveError(error instanceof Error ? error.message : "Could not save project");
    }
  }, [activeRecordingId, hasUnsavedChanges, persistProject, project, projectWithCurrentRecording, saveProjectFile]);

  const applyRecordingState = useCallback((recording: ProjectRecording | undefined) => {
    if (!recording?.state) return;

    isRestoringRecordingRef.current = true;
    setEditorTimelineState(recording.state.timeline);
    setBackgroundId(recording.state.scene.backgroundId);
    if (recording.state.scene.backgroundFill) setCustomBackgroundFill(recording.state.scene.backgroundFill);
    if (recording.state.scene.backgroundMode) setBackgroundMode(recording.state.scene.backgroundMode);
    if (recording.state.scene.gradientType) setGradientType(recording.state.scene.gradientType);
    if (recording.state.scene.shaderKind) setShaderKind(recording.state.scene.shaderKind);
    if (recording.state.scene.effects) setBackgroundEffects(recording.state.scene.effects);
    if (recording.state.scene.cardShadow) setCardShadowConfig(recording.state.scene.cardShadow);
    if (recording.state.scene.glass) setGlassConfig(recording.state.scene.glass);
    if (recording.state.scene.animation) setAnimationConfig(recording.state.scene.animation);
    setBorderRadius([recording.state.scene.borderRadius]);
    setShadow([recording.state.scene.shadow]);
    setAspectRatio(recording.state.scene.aspectRatio);
    setAutoFit(recording.state.scene.autoFit);
    setAutoZoom(recording.state.cursor.autoZoom);
    setSmoothCursor(recording.state.cursor.smoothCursor);
    setCursorSize([recording.state.cursor.cursorSize]);
    setUseCustomCursor(recording.state.cursor.useCustomCursor);
    setEnableClickEffect(recording.state.cursor.enableClickEffect);
    setFollowCursorZoom(recording.state.cursor.followCursorZoom);
    setShowCursor(recording.state.cursor.showCursor ?? true);
    setCursorScale([recording.state.cursor.cursorScale ?? 1.0]);
    setCursorShadowEnabled(recording.state.cursor.shadowEnabled ?? true);
    setCursorSpotlightEnabled(recording.state.cursor.spotlightEnabled ?? false);
    setCursorClickAnimationEnabled(recording.state.cursor.clickAnimationEnabled ?? true);
    setCursorSmoothMotionEnabled(recording.state.cursor.smoothMotionEnabled ?? true);
    setCursorSmoothingStrength(recording.state.cursor.smoothingStrength ?? 50);
    setIsAudioMuted(recording.state.audio.muted);
    setNoiseStrength(recording.state.audio.noiseStrength);
    setSmoothing(recording.state.audio.smoothing);
    setWebcamShape(recording.state.camera.shape);
    if (recording.state.cameraMotion) {
      setCameraMotionEnabled(recording.state.cameraMotion.enabled ?? true);
      setCameraTrackingMode(recording.state.cameraMotion.mode ?? "smart-focus");
      setCameraZoomAmount([recording.state.cameraMotion.zoomAmount ?? 1.2]);
      setCameraFollowSpeed([recording.state.cameraMotion.followSpeed ?? 0.08]);
      setCameraSafeZoneWidth([recording.state.cameraMotion.safeZoneWidth ?? 400]);
      setCameraSafeZoneHeight([recording.state.cameraMotion.safeZoneHeight ?? 250]);
      setCameraClickZoomStrength([recording.state.cameraMotion.clickZoomStrength ?? 1.4]);
      setCameraClickAnimDuration([recording.state.cameraMotion.clickAnimDuration ?? 250]);
      setCameraSmoothing([recording.state.cameraMotion.smoothing ?? 0.08]);
    }
    window.requestAnimationFrame(() => {
      isRestoringRecordingRef.current = false;
    });
  }, [setAutoZoom]);

  const handleOpenProject = useCallback(async (filePath?: string) => {
    try {
      setProjectOpenStatus({
        state: "opening",
        message: "Opening Project...",
      });
      const selection = filePath
        ? { canceled: false, filePath }
        : await nativeBridge.selectProjectOpenPath();
      if (selection.canceled || !selection.filePath) {
        setProjectOpenStatus({ state: "idle", message: "" });
        return;
      }

      const result = await nativeBridge.readProjectFromPath(selection.filePath);
      const openedProject = normalizeProject({
        ...parseProjectFile(result.contents),
        filePath: result.filePath,
      });
      setProject(openedProject);
      setProjectFilePath(result.filePath);
      setProjectNameDraft(openedProject.name);
      setActiveRecordingId(openedProject.activeRecordingId);
      applyRecordingState(getProjectItem(openedProject, openedProject.activeRecordingId));
      setLastSavedAt(openedProject.updatedAt);
      setHasUnsavedChanges(false);
      setDirtyRecordingIds(new Set());
      setFileSaveError(null);
      savedSnapshotRef.current = JSON.stringify(openedProject);
      writeStoredProject(PROJECT_STORAGE_KEY, openedProject);
      writeStoredProject(PROJECT_AUTOSAVE_KEY, openedProject);
      updateRecentProjectFile(openedProject, result.filePath);
      setProjectOpenStatus({
        state: "loaded",
        message: `${openedProject.name}.rec Loaded Successfully`,
      });
      window.setTimeout(() => {
        setProjectOpenStatus((current) =>
          current.state === "loaded" ? { state: "idle", message: "" } : current
        );
      }, 1200);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Could not open project";
      setFileSaveError(message);
      setProjectOpenStatus({
        state: "error",
        message,
      });
    }
  }, [applyRecordingState, updateRecentProjectFile]);

  useEffect(() => {
    if (!initialProjectFilePath) return;
    void handleOpenProject(initialProjectFilePath);
  }, [handleOpenProject, initialProjectFilePath]);

  const handleSelectRecording = useCallback((recordingId: string) => {
    if (recordingId === activeRecordingId) return;

    const nextProject = projectWithCurrentRecording(project, false);
    const nextRecording = [
      ...nextProject.recordings,
    ].find((item) => item.id === recordingId);

    setProject({
      ...nextProject,
      activeRecordingId: recordingId,
      openTabs: nextProject.openTabs.includes(recordingId)
        ? nextProject.openTabs
        : [...nextProject.openTabs, recordingId],
    });
    setActiveRecordingId(recordingId);
    applyRecordingState(nextRecording);
    setHasUnsavedChanges(true);
  }, [activeRecordingId, applyRecordingState, project, projectWithCurrentRecording]);

  const handleNewRecording = useCallback((kind: NewRecordingKind) => {
    if (kind === "screen" || kind === "screen-camera") {
      const nextProject = projectWithCurrentRecording(project);
      writeStoredProject(PROJECT_STORAGE_KEY, nextProject);
      writeStoredProject(PROJECT_AUTOSAVE_KEY, nextProject);
      window.sessionStorage.setItem("recordscreen.recordingKind", kind);
      setShowNewRecordingMenu(false);
      navigate("/");
      return;
    }

    const nextProject = projectWithCurrentRecording(project, false);
    const label = "Recording";
    const nextItem = createProjectRecording(
      `${label} ${nextProject.recordings.length + 1}`,
      "recording",
      kind === "upload" ? null : recordedVideoUrl ?? null,
      timelineDuration,
      currentRecordingState
    );

    const updatedProject: EditorProject = {
      ...nextProject,
      activeRecordingId: nextItem.id,
      openTabs: [...nextProject.openTabs, nextItem.id],
      recordings: [...nextProject.recordings, nextItem],
      updatedAt: nowIso(),
    };

    setProject(updatedProject);
    setActiveRecordingId(nextItem.id);
    setShowNewRecordingMenu(false);
    applyRecordingState(nextItem);
    setHasUnsavedChanges(true);
  }, [
    applyRecordingState,
    currentRecordingState,
    navigate,
    project,
    projectWithCurrentRecording,
    recordedVideoUrl,
    timelineDuration,
  ]);

  const newRecordingOptions = useMemo(
    () => [
      { label: "Record Screen", kind: "screen" as const, icon: ComputerIcon, comingSoon: false },
      { label: "Record Screen + Camera01Icon", kind: "screen-camera" as const, icon: Film01Icon, comingSoon: false },
      { label: "Record Camera01Icon", kind: "camera" as const, icon: Camera01Icon, comingSoon: true },
      { label: "Upload01Icon Video", kind: "upload" as const, icon: Upload01Icon, comingSoon: true },
    ],
    []
  );

  const openNewRecordingMenu = useCallback((anchor: HTMLElement) => {
    newRecordingAnchorRef.current = anchor;
    const rect = anchor.getBoundingClientRect();
    const menuWidth = 240;
    const menuHeight = 228;
    const gutter = 8;
    const left = clamp(
      rect.left,
      gutter,
      Math.max(gutter, window.innerWidth - menuWidth - gutter)
    );
    const top = rect.bottom + gutter + menuHeight > window.innerHeight
      ? Math.max(gutter, rect.top - menuHeight - gutter)
      : rect.bottom + gutter;

    setNewRecordingMenuPosition({ left, top });
    setActiveNewRecordingMenuIndex(0);
    setShowNewRecordingMenu(true);
  }, []);

  const toggleNewRecordingMenu = useCallback((anchor: HTMLElement) => {
    if (showNewRecordingMenu) {
      setShowNewRecordingMenu(false);
      return;
    }
    openNewRecordingMenu(anchor);
  }, [openNewRecordingMenu, showNewRecordingMenu]);

  const handleDuplicateRecording = useCallback((recordingId: string) => {
    const nextProject = projectWithCurrentRecording(project);
    const source = nextProject.recordings.find((item) => item.id === recordingId);
    if (!source) return;

    const duplicated = {
      ...source,
      id: createWorkspaceId("recording"),
      name: `${source.name} Copy`,
      createdAt: nowIso(),
      updatedAt: nowIso(),
    };
    setProject({
      ...nextProject,
      activeRecordingId: duplicated.id,
      openTabs: [...nextProject.openTabs, duplicated.id],
      recordings: [...nextProject.recordings, duplicated],
      updatedAt: nowIso(),
    });
    setActiveRecordingId(duplicated.id);
    applyRecordingState(duplicated);
    setHasUnsavedChanges(true);
  }, [applyRecordingState, project, projectWithCurrentRecording]);

  const handleDeleteRecording = useCallback((recordingId: string) => {
    if (project.recordings.length <= 1) return;

    const nextProject = projectWithCurrentRecording(project);
    const nextRecordings = nextProject.recordings.filter((item) => item.id !== recordingId);
    const nextActiveId =
      recordingId === activeRecordingId ? nextRecordings[0]?.id : activeRecordingId;

    setProject({
      ...nextProject,
      activeRecordingId: nextActiveId ?? nextProject.activeRecordingId,
      openTabs: nextProject.openTabs.filter((id) => id !== recordingId),
      recordings: nextRecordings,
      updatedAt: nowIso(),
    });
    if (nextActiveId && nextActiveId !== activeRecordingId) {
      setActiveRecordingId(nextActiveId);
      applyRecordingState(nextRecordings.find((item) => item.id === nextActiveId));
    }
    setHasUnsavedChanges(true);
  }, [activeRecordingId, applyRecordingState, project, projectWithCurrentRecording]);

  const handleCloseTab = useCallback((recordingId: string) => {
    if (project.openTabs.length <= 1) return;

    const nextProject = projectWithCurrentRecording(project, false);
    const nextOpenTabs = nextProject.openTabs.filter((id) => id !== recordingId);

    const closedActiveTab = recordingId === activeRecordingId;
    const nextActiveId = closedActiveTab
      ? nextOpenTabs[Math.max(0, nextProject.openTabs.indexOf(recordingId) - 1)] ?? nextOpenTabs[0]
      : activeRecordingId;
    const nextRecording = getProjectItem(nextProject, nextActiveId);

    setProject({
      ...nextProject,
      activeRecordingId: nextActiveId,
      openTabs: nextOpenTabs,
      updatedAt: nowIso(),
    });
    if (closedActiveTab) {
      setActiveRecordingId(nextActiveId);
      applyRecordingState(nextRecording);
    }
    setHasUnsavedChanges(true);
  }, [activeRecordingId, applyRecordingState, project, projectWithCurrentRecording]);

  const handleCloseOtherTabs = useCallback((recordingId: string) => {
    const nextProject = projectWithCurrentRecording(project, false);
    const nextRecording = getProjectItem(nextProject, recordingId);
    if (!nextRecording) return;

    setProject({
      ...nextProject,
      activeRecordingId: recordingId,
      openTabs: [recordingId],
      updatedAt: nowIso(),
    });
    setActiveRecordingId(recordingId);
    applyRecordingState(nextRecording);
    setHasUnsavedChanges(true);
  }, [activeRecordingId, applyRecordingState, project, projectWithCurrentRecording]);

  const handleCloseAllTabs = useCallback(() => {
    if (project.openTabs.length <= 1) return;
    const nextProject = projectWithCurrentRecording(project, false);
    const activeOnly = [activeRecordingId];
    setProject({
      ...nextProject,
      openTabs: activeOnly,
      updatedAt: nowIso(),
    });
    setHasUnsavedChanges(true);
  }, [activeRecordingId, project, projectWithCurrentRecording]);

  const handleTabDrop = useCallback((targetRecordingId: string) => {
    if (!draggingTabId || draggingTabId === targetRecordingId) return;

    setProject((prev) => {
      const currentOrder = prev.openTabs.filter((id) => id !== draggingTabId);
      const targetIndex = currentOrder.indexOf(targetRecordingId);
      if (targetIndex < 0) return prev;
      const nextOpenTabs = [...currentOrder];
      nextOpenTabs.splice(targetIndex, 0, draggingTabId);
      return {
        ...prev,
        openTabs: nextOpenTabs,
        updatedAt: nowIso(),
      };
    });
    setDraggingTabId(null);
    setHasUnsavedChanges(true);
  }, [draggingTabId]);

  const handleRenameRecording = useCallback((recordingId: string, name: string) => {
    const trimmedName = name.trim();
    if (!trimmedName) return;

    setProject((prev) => ({
      ...prev,
      recordings: prev.recordings.map((item) =>
        item.id === recordingId ? { ...item, name: trimmedName, updatedAt: nowIso() } : item
      ),
      updatedAt: nowIso(),
    }));
    setRenamingRecordingId(null);
    setHasUnsavedChanges(true);
  }, []);

  const handleRenameProject = useCallback((name: string) => {
    const trimmedName = name.trim();
    if (!trimmedName) {
      setProjectNameDraft(project.name);
      setIsRenamingProject(false);
      return;
    }

    setProject((prev) => ({
      ...prev,
      name: trimmedName,
      updatedAt: nowIso(),
    }));
    setProjectNameDraft(trimmedName);
    setIsRenamingProject(false);
    setHasUnsavedChanges(true);
  }, [project.name]);

  const handleRevealInWorkspace = useCallback((recordingId: string) => {
    setSidebarCollapsed(false);
    handleSelectRecording(recordingId);
    setTabContextMenu(null);
  }, [handleSelectRecording]);

  const handleRestoreProject = useCallback(() => {
    const recoveredProject = recoveredProjectRef.current;
    if (!recoveredProject) return;

    setProject(recoveredProject);
    setActiveRecordingId(recoveredProject.activeRecordingId);
    applyRecordingState(
      [...recoveredProject.recordings].find(
        (item) => item.id === recoveredProject.activeRecordingId
      )
    );
    writeStoredProject(PROJECT_STORAGE_KEY, recoveredProject);
    setShowRecoveryPrompt(false);
    setHasUnsavedChanges(false);
    savedSnapshotRef.current = JSON.stringify(recoveredProject);
  }, [applyRecordingState]);

  const handleDiscardRecovery = useCallback(() => {
    recoveredProjectRef.current = null;
    window.localStorage.removeItem(PROJECT_AUTOSAVE_KEY);
    window.localStorage.setItem(PROJECT_OPEN_FLAG_KEY, "false");
    setShowRecoveryPrompt(false);
  }, []);

  useEffect(() => {
    if (!showNewRecordingMenu) return;

    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (
        newRecordingMenuRef.current?.contains(target) ||
        newRecordingAnchorRef.current?.contains(target)
      ) {
        return;
      }
      setShowNewRecordingMenu(false);
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setShowNewRecordingMenu(false);
        newRecordingButtonRef.current?.focus();
        return;
      }
      if (event.key === "ArrowDown") {
        event.preventDefault();
        setActiveNewRecordingMenuIndex((index) => (index + 1) % newRecordingOptions.length);
        return;
      }
      if (event.key === "ArrowUp") {
        event.preventDefault();
        setActiveNewRecordingMenuIndex((index) =>
          (index - 1 + newRecordingOptions.length) % newRecordingOptions.length
        );
        return;
      }
      if (event.key === "Enter") {
        event.preventDefault();
        const option = newRecordingOptions[activeNewRecordingMenuIndex];
        if (option) handleNewRecording(option.kind);
      }
    };

    const reposition = () => {
      const anchor = newRecordingAnchorRef.current;
      if (anchor) openNewRecordingMenu(anchor);
    };

    document.addEventListener("pointerdown", handlePointerDown);
    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("resize", reposition);
    window.addEventListener("scroll", reposition, true);

    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("resize", reposition);
      window.removeEventListener("scroll", reposition, true);
    };
  }, [
    activeNewRecordingMenuIndex,
    handleNewRecording,
    newRecordingOptions,
    openNewRecordingMenu,
    showNewRecordingMenu,
  ]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const meta = event.ctrlKey || event.metaKey;
      const key = event.key.toLowerCase();

      if (meta && key === "s") {
        event.preventDefault();
        if (event.shiftKey) {
          void handleSaveAsProject();
        } else {
          void handleSaveProject();
        }
        return;
      }

      if (meta && key === "o") {
        event.preventDefault();
        void handleOpenProject();
        return;
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [handleSaveAsProject, handleSaveProject, handleOpenProject]);

  useEffect(() => {
    window.localStorage.setItem(PROJECT_OPEN_FLAG_KEY, "true");

    const markClosed = () => {
      window.localStorage.setItem(PROJECT_OPEN_FLAG_KEY, "false");
    };

    window.addEventListener("beforeunload", markClosed);
    return () => {
      markClosed();
      window.removeEventListener("beforeunload", markClosed);
    };
  }, []);

  useEffect(() => {
    if (isRestoringRecordingRef.current) return;

    const nextProject = projectWithCurrentRecording(project);
    const nextSnapshot = JSON.stringify(nextProject);
    if (!savedSnapshotRef.current) {
      savedSnapshotRef.current = JSON.stringify(readStoredProject(PROJECT_STORAGE_KEY) ?? project);
    }
    const isDirty = nextSnapshot !== savedSnapshotRef.current;
    setHasUnsavedChanges(isDirty);
    if (isDirty) {
      setDirtyRecordingIds((prev) => {
        if (!activeRecordingId || prev.has(activeRecordingId)) return prev;
        const next = new Set(prev);
        next.add(activeRecordingId);
        return next;
      });
    }
    writeStoredProject(PROJECT_AUTOSAVE_KEY, nextProject);
  }, [activeRecordingId, project, projectWithCurrentRecording]);

  useEffect(() => {
    const interval = window.setInterval(() => {
      if (!hasUnsavedChanges) return;
      persistProject(projectWithCurrentRecording(project), "autosaved");
    }, 30000);

    return () => window.clearInterval(interval);
  }, [hasUnsavedChanges, persistProject, project, projectWithCurrentRecording]);

  const saveStatusLabel =
    saveState === "saving"
      ? "Saving..."
      : hasUnsavedChanges
        ? "Unsaved changes"
        : saveState === "autosaved"
          ? "Autosaved"
          : formatLastSaved(lastSavedAt);

  useEffect(() => {
    if (editorActionsRef) {
      editorActionsRef.current = {
        save: handleSaveProject,
        saveAs: handleSaveAsProject,
        open: () => void handleOpenProject(),
        export: () =>
          onExport({
            zoomKeyframes: editableKeyframes,
            cameraKeyframes,
            timelineState,
            scene: sceneConfig,
            cameraShape: webcamShape === "ellipse" ? "circle" : "rounded",
            cursorSettings: {
              visible: showCursor,
              scale: cursorScale[0] ?? 1.0,
              shadowEnabled: cursorShadowEnabled,
              spotlightEnabled: cursorSpotlightEnabled,
              clickAnimationEnabled: cursorClickAnimationEnabled,
              smoothMotionEnabled: cursorSmoothMotionEnabled,
              smoothingStrength: cursorSmoothingStrength,
              smoothingAlgorithm: cursorSmoothingAlgorithm,
              smoothingVelocityAwareness: cursorVelocityAwareness / 100,
              smoothingMaxLagPixels: cursorMaxLagPixels,
              smoothingMode: "postprocess",
              showTrail: cursorShowTrail,
              trailLength: 4,
              trailFade: 0.18,
            },
            presentationObjects: usePresentationStore.getState().objects,
          }),
        back: onBack,
        recentProjects,
        projectFilePath,
      };
    }
  });

  return (
    <DndProvider>
    <div
      data-theme={resolvedTheme}
      data-theme-preference={themePreference}
      data-workspace-mode={workspaceMode}
      className="app-shell fixed inset-0 z-50 flex flex-col"
      style={{ top: headerOffset }}
    >
      {projectOpenStatus.state !== "idle" && (
        <div className="fixed inset-0 z-[130] flex items-center justify-center bg-background/45 px-4 backdrop-blur-sm">
          <div
            className="w-full max-w-sm rounded-xl border p-5 text-center shadow-2xl"
            style={{ background: "var(--panel-bg)", borderColor: "var(--border-color)" }}
          >
            {projectOpenStatus.state === "opening" && (
              <Loading01Icon className="mx-auto h-6 w-6 animate-spin text-primary" />
            )}
            {projectOpenStatus.state === "loaded" && (
              <CheckmarkCircle02Icon className="mx-auto h-6 w-6 text-emerald-500" />
            )}
            {projectOpenStatus.state === "error" && (
              <Alert02Icon className="mx-auto h-6 w-6 text-red-500" />
            )}
            <div className={cn("mt-3 text-sm font-semibold", isDark ? "text-foreground/88" : "text-black/82")}>
              {projectOpenStatus.message}
            </div>
          </div>
        </div>
      )}
      {showRecoveryPrompt && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center bg-background/45 px-4 backdrop-blur-sm">
          <div
            className="w-full max-w-md rounded-2xl border p-5 shadow-2xl"
            style={{ background: "var(--panel-bg)", borderColor: "var(--border-color)" }}
          >
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-500/12 text-amber-400">
                <RotateLeft01Icon className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <h2 className={cn("text-base font-semibold", isDark ? "text-foreground/90" : "text-black/84")}>Recover Project?</h2>
                <p className={cn("mt-1 text-sm leading-6", isDark ? "text-foreground/65" : "text-black/58")}>
                  Your previous session was not closed properly. Restore the autosaved project or discard the recovery copy.
                </p>
              </div>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <Button variant="ghost" className="h-9 rounded-xl" onClick={handleDiscardRecovery}>
                Discard
              </Button>
              <Button className="button-primary h-9 rounded-xl" onClick={handleRestoreProject}>
                Restore
              </Button>
            </div>
          </div>
        </div>
      )}
      <Dialog open={comingSoonFeature !== null} onOpenChange={() => setComingSoonFeature(null)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <SparklesIcon className="h-5 w-5 text-amber-400" />
              Coming Soon
            </DialogTitle>
            <DialogDescription className="mt-2 text-sm leading-relaxed">
              {comingSoonFeature ?? "This feature"} is currently under development and will be available in a future update.
            </DialogDescription>
          </DialogHeader>
        </DialogContent>
      </Dialog>

      <div
        className="shrink-0 border-b backdrop-blur-sm cursor-auto"
        style={{
          borderColor: "var(--border-color)",
          background: "var(--panel-bg)",
          padding: "12px 20px",
        }}
      >
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            {/* Save state indicator */}
            <span
              className={cn(
                "h-2.5 w-2.5 rounded-full shrink-0 transition-colors duration-300",
                saveState === "saving"
                  ? "bg-amber-500 animate-pulse"
                  : hasUnsavedChanges
                    ? "bg-amber-500"
                    : "bg-emerald-500",
              )}
              title={
                saveState === "saving"
                  ? "Saving..."
                  : hasUnsavedChanges
                    ? "Unsaved changes"
                    : "All changes saved"
              }
            />
            <ProjectHeader
              projectName={project.name}
              projectMetadata={{
                name: project.name,
                filePath: projectFilePath,
                lastSavedLabel: fileSaveError ?? saveStatusLabel,
                recordingsCount: project.recordings.length,
              }}
              isDark={isDark}
              hasUnsavedChanges={hasUnsavedChanges}
              isRenaming={isRenamingProject}
              projectNameDraft={projectNameDraft}
              onBack={onBack}
              onRenameStart={() => {
                setProjectNameDraft(project.name);
                setIsRenamingProject(true);
              }}
              onRenameChange={(val) => setProjectNameDraft(val)}
              onRenameSubmit={() => handleRenameProject(projectNameDraft)}
              onRenameCancel={() => {
                setProjectNameDraft(project.name);
                setIsRenamingProject(false);
              }}
              onDuplicateProject={() => setComingSoonFeature("Duplicate Project")}
              onRevealInFolder={() => setComingSoonFeature("Reveal in Folder")}
              onProjectSettings={() => setComingSoonFeature("Project Settings")}
            />
            {fileSaveError && (
              <span className="inline-flex items-center gap-1 rounded-full bg-red-500/10 border border-red-500/25 px-2 py-1 text-[10px] font-medium text-red-500 shrink-0">
                <Alert02Icon className="h-3 w-3" />
                {fileSaveError}
              </span>
            )}
            {isBrowserFallback && !fileSaveError && (
              <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-amber-500/15 border border-amber-500/25 text-amber-400 font-medium shrink-0">
                Browser
              </span>
            )}
          </div>
          <QuickActions
            isDark={isDark}
            themePreference={themePreference}
            onThemeChange={(v) => setThemePreference(v)}
            timelineCurrentTime={formatTime(currentTime)}
            timelineDuration={videoDuration > 0 ? formatTime(timelineDuration) : "--:--"}
            onShare={() => setComingSoonFeature("Share")}
            onSettings={() => setComingSoonFeature("Settings")}
            onExport={() =>
        onExport({
                        zoomKeyframes: editableKeyframes,
                        cameraKeyframes,
                        timelineState,
                        scene: sceneConfig,
                        cameraShape: webcamShape === "ellipse" ? "circle" : "rounded",
                        cursorSettings: {
                          visible: showCursor,
                          scale: cursorScale[0] ?? 1.0,
                          shadowEnabled: cursorShadowEnabled,
                          spotlightEnabled: cursorSpotlightEnabled,
                          clickAnimationEnabled: cursorClickAnimationEnabled,
                          smoothMotionEnabled: cursorSmoothMotionEnabled,
                          smoothingStrength: cursorSmoothingStrength,
                        },
                        presentationObjects: usePresentationStore.getState().objects,
                      })
            }
          />
        </div>
      </div>

      <div
        className="editor-tab-strip flex shrink-0 items-center gap-1 overflow-x-auto flex-nowrap border-b px-5 py-2"
        style={{ background: "var(--bg-secondary)", borderColor: "var(--border-color)" }}
      >
        {openTabRecordings.map((recording) => (
          <div
            key={recording.id}
            draggable
            onDragStart={() => setDraggingTabId(recording.id)}
            onDragOver={(event) => event.preventDefault()}
            onDrop={() => handleTabDrop(recording.id)}
            onDragEnd={() => setDraggingTabId(null)}
            onContextMenu={(event) => {
              event.preventDefault();
              setTabContextMenu({
                recordingId: recording.id,
                x: event.clientX,
                y: event.clientY,
              });
            }}
            className={cn(
              "group flex h-9 shrink-0 cursor-default items-center gap-2 rounded-lg border px-2.5 text-xs transition",
              recording.id === activeRecordingId
                ? "border-primary/45 bg-primary text-primary-foreground shadow-sm"
                : isDark
                  ? "border-border/10 bg-secondary text-foreground/62 hover:text-foreground/84"
                  : "border-black/10 bg-white/70 text-black/60 hover:text-black/82"
            )}
          >
            <button
              type="button"
              className="flex min-w-0 items-center gap-1.5"
              onClick={() => handleSelectRecording(recording.id)}
              onDoubleClick={() => {
                setRenamingRecordingId(recording.id);
                setRenameDraft(recording.name);
              }}
            >
              <video className="h-3.5 w-3.5 shrink-0" />
              {dirtyRecordingIds.has(recording.id) && (
                <span
                  className={cn(
                    "h-1.5 w-1.5 shrink-0 rounded-full",
                    recording.id === activeRecordingId ? "bg-primary-foreground" : "bg-amber-500"
                  )}
                />
              )}
              {renamingRecordingId === recording.id ? (
                <input
                  value={renameDraft}
                  autoFocus
                  onChange={(event) => setRenameDraft(event.target.value)}
                  onBlur={() => handleRenameRecording(recording.id, renameDraft)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") handleRenameRecording(recording.id, renameDraft);
                    if (event.key === "Escape") setRenamingRecordingId(null);
                  }}
                  className="h-6 w-28 rounded-md border bg-transparent px-1 text-xs outline-none"
                />
              ) : (
                <span className="max-w-36 truncate">{recording.name}</span>
              )}
            </button>
            <button
              type="button"
              className="rounded-md p-1 opacity-60 hover:bg-foreground/10 hover:opacity-100"
              title="Close tab"
              onClick={() => handleCloseTab(recording.id)}
            >
              <Cancel01Icon className="h-3 w-3" />
            </button>
          </div>
        ))}
        <div className="relative shrink-0">
          <Button
            ref={newRecordingButtonRef}
            variant="ghost"
            size="icon"
            className="h-9 w-9 rounded-xl"
            onClick={(event) => toggleNewRecordingMenu(event.currentTarget)}
            title="Add new"
            aria-haspopup="menu"
            aria-expanded={showNewRecordingMenu}
          >
            <PlusSignIcon className="h-4 w-4" />
          </Button>
        </div>
        {tabContextMenu && typeof document !== "undefined" && createPortal(
          <div
            className="fixed z-[120] w-52 rounded-xl border p-1.5 text-sm shadow-xl"
            style={{
              left: tabContextMenu.x,
              top: tabContextMenu.y,
              background: "var(--panel-bg)",
              borderColor: "var(--border-color)",
            }}
            onMouseLeave={() => setTabContextMenu(null)}
          >
            {[
              {
                label: "Rename",
                action: () => {
                  const item = getProjectItem(project, tabContextMenu.recordingId);
                  setRenamingRecordingId(tabContextMenu.recordingId);
                  setRenameDraft(item?.name ?? "");
                },
              },
              { label: "Duplicate", action: () => handleDuplicateRecording(tabContextMenu.recordingId) },
              { label: "Close", action: () => handleCloseTab(tabContextMenu.recordingId) },
              { label: "Close Others", action: () => handleCloseOtherTabs(tabContextMenu.recordingId) },
              { label: "Close All", action: handleCloseAllTabs },
              { label: "Reveal In Workspace", action: () => handleRevealInWorkspace(tabContextMenu.recordingId) },
            ].map((item) => (
              <button
                key={item.label}
                type="button"
                className="flex w-full items-center rounded-lg px-3 py-2 text-left text-foreground/72 hover:bg-foreground/[0.06] hover:text-foreground"
                onClick={() => {
                  item.action();
                  setTabContextMenu(null);
                }}
              >
                {item.label}
              </button>
            ))}
          </div>,
          document.body
        )}
        {showNewRecordingMenu &&
          newRecordingMenuPosition &&
          typeof document !== "undefined" &&
          createPortal(
            <div
              ref={newRecordingMenuRef}
              role="menu"
              aria-label="Create New"
              className="fixed z-[120] w-60 rounded-xl border p-1.5 text-sm shadow-2xl"
              style={{
                left: newRecordingMenuPosition.left,
                top: newRecordingMenuPosition.top,
                background: "var(--panel-bg)",
                borderColor: "var(--border-color)",
              }}
            >
              {newRecordingOptions.map((item, index) => {
                const Icon = item.icon;
                const isActive = index === activeNewRecordingMenuIndex;
                return (
                  <button
                    key={item.kind}
                    type="button"
                    role="menuitem"
                    tabIndex={isActive ? 0 : -1}
                    className={cn(
                      "flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-foreground/72 hover:bg-foreground/[0.06] hover:text-foreground",
                      isActive && "bg-foreground/[0.06] text-foreground",
                      item.comingSoon && "opacity-60"
                    )}
                    onMouseEnter={() => setActiveNewRecordingMenuIndex(index)}
                    onClick={() => {
                      if (item.comingSoon) {
                        setComingSoonFeature(item.label);
                        setShowNewRecordingMenu(false);
                        return;
                      }
                      handleNewRecording(item.kind);
                    }}
                  >
                    <Icon className="h-4 w-4 text-foreground/55" />
                    <span className="flex-1">{item.label}</span>
                    {item.comingSoon && (
                      <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-medium text-amber-400">
                        Soon
                      </span>
                    )}
                  </button>
                );
              })}
            </div>,
            document.body
          )}
      </div>

      {/* Main body */}
      <div ref={workspaceScrollRef} className="editor-workspace-scroll">
        <div className="editor-workspace">
          <div
            className="editor-main-grid"
            style={{
              ["--editor-preview-flex" as string]: workspaceLayout.previewFlex,
              ["--editor-preview-min-height" as string]: workspaceLayout.previewMinHeight,
              ["--editor-preview-max-height" as string]: workspaceLayout.previewMaxHeight,
              ["--editor-timeline-height" as string]: workspaceLayout.timelineHeight,
              ["--editor-timeline-min-height" as string]: workspaceLayout.timelineMinHeight,
              ["--editor-timeline-max-height" as string]: workspaceLayout.timelineMaxHeight,
              ["--editor-inspector-width" as string]: workspaceLayout.inspectorWidth,
              ["--editor-workspace-sidebar-width" as string]: sidebarCollapsed ? "56px" : "280px",
              minHeight: isCanvasStackPinned ? "100vh" : "auto",
            }}
          >
        <aside
          className={cn("editor-panel editor-workspace-sidebar cursor-auto", sidebarCollapsed && "editor-workspace-sidebar--collapsed")}
          onPointerDown={() => setIsFocusMode(false)}
        >
          <div className="flex h-full min-h-0 flex-col">
            <div
              className={cn("border-b px-4 py-3", sidebarCollapsed && "px-2")}
              style={{ borderColor: "var(--border-color)" }}
            >
              <div className="flex items-center justify-between gap-2">
                {!sidebarCollapsed && (
                  <div className={cn("text-[11px] font-semibold uppercase tracking-[0.18em]", isDark ? "text-foreground/50" : "text-black/35")}>Workspace</div>
                )}
                <button
                  type="button"
                  className="ml-auto rounded-lg p-1.5 text-foreground/48 hover:bg-foreground/[0.06] hover:text-foreground/80"
                  onClick={() => setSidebarCollapsed((value) => !value)}
                  title={sidebarCollapsed ? "Expand workspace" : "Collapse workspace"}
                >
                  {sidebarCollapsed ? <Menu01Icon className="h-4 w-4" /> : <PanelLeftCloseIcon className="h-4 w-4" />}
                </button>
              </div>
              {!sidebarCollapsed && (
                <div className="mt-1.5 min-w-0">
                  <div className={cn("truncate text-sm font-semibold leading-tight", isDark ? "text-foreground/86" : "text-black/80")}>{project.name}</div>
                  <div className={cn("mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px]", isDark ? "text-foreground/48" : "text-black/38")}>
                    <span className="inline-flex items-center gap-1">
                      <Clock01Icon className="h-2.5 w-2.5" />
                      {saveStatusLabel}
                    </span>
                    {projectFilePath && (
                      <span className="inline-flex items-center gap-1 min-w-0">
                        <Folder01Icon className="h-2.5 w-2.5 shrink-0" />
                        <span className="truncate">{getProjectDirectoryLabel(projectFilePath)}</span>
                      </span>
                    )}
                    <span>{project.recordings.length} recording{project.recordings.length !== 1 ? "s" : ""}</span>
                  </div>
                </div>
              )}
            </div>
            <div className={cn("min-h-0 flex-1 px-3 py-3 overflow-y-auto", sidebarCollapsed && "px-2")}>
              <div className="space-y-3">
                <section>
                  <div className={cn("mb-2 flex items-center justify-between px-1", sidebarCollapsed && "justify-center")}>
                    {!sidebarCollapsed && (
                      <div className={cn("text-[10px] font-semibold uppercase tracking-[0.16em]", isDark ? "text-foreground/48" : "text-black/34")}>Recordings</div>
                    )}
                    <button
                      type="button"
                      className="rounded-lg p-1 text-foreground/45 hover:bg-foreground/[0.06] hover:text-foreground/75"
                      onClick={(event) => toggleNewRecordingMenu(event.currentTarget)}
                      title="Add recording"
                      aria-haspopup="menu"
                      aria-expanded={showNewRecordingMenu}
                    >
                      <PlusSignIcon className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <div className="space-y-1">
                    {project.recordings.length === 0 && !sidebarCollapsed ? (
                      <div className="flex flex-col items-center justify-center rounded-xl px-3 py-6 text-center">
                        <Video01Icon className="h-7 w-7 text-foreground/12 mb-2" />
                        <p className="text-xs font-medium text-foreground/36">No recordings yet</p>
                        <p className="mt-0.5 text-[10px] text-foreground/24">Start recording to begin.</p>
                        <button
                          type="button"
                          className="mt-2 inline-flex items-center gap-1.5 rounded-lg bg-primary/10 px-3 py-1.5 text-[11px] font-medium text-primary hover:bg-primary/20 transition"
                          onClick={(event) => toggleNewRecordingMenu(event.currentTarget)}
                        >
                          <PlusSignIcon className="h-3 w-3" />
                          Record
                        </button>
                      </div>
                    ) : (
                      project.recordings.map((recording) => (
                        <div
                          key={recording.id}
                          className={cn(
                            "flex items-center gap-2 rounded-xl px-2 py-1.5 text-sm transition",
                            sidebarCollapsed && "justify-center px-1",
                            recording.id === activeRecordingId
                              ? "bg-primary/12 text-primary"
                              : "text-foreground/62 hover:bg-foreground/[0.05] hover:text-foreground/84"
                          )}
                          >
                            <button
                              type="button"
                            className={cn("flex min-w-0 flex-1 items-center gap-2 text-left", sidebarCollapsed && "justify-center")}
                            onClick={() => handleSelectRecording(recording.id)}
                            onDoubleClick={() => {
                              setRenamingRecordingId(recording.id);
                              setRenameDraft(recording.name);
                            }}
                            title={recording.name}
                          >
                            <div className="flex h-8 w-10 shrink-0 items-center justify-center overflow-hidden rounded-md bg-foreground/[0.06]">
                              {recording.thumbnailUrl ? (
                                <img src={recording.thumbnailUrl} alt="" loading="lazy" className="h-full w-full object-cover" />
                              ) : (
                                <video className="h-4 w-4" />
                              )}
                            </div>
                            {!sidebarCollapsed && (
                              <span className="min-w-0 flex-1">
                                <span className="flex items-center gap-1.5">
                                  {dirtyRecordingIds.has(recording.id) && <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />}
                                  <span className="truncate font-medium">{recording.name}</span>
                                </span>
                                <span className="mt-0.5 flex items-center gap-1.5 text-[10px] text-foreground/42">
                                  <span>{formatProjectDuration(recording.duration)}</span>
                                  <span>/</span>
                                  <span>{formatEditedAt(recording.updatedAt)}</span>
                                </span>
                              </span>
                            )}
                          </button>
                          {!sidebarCollapsed && (
                            <>
                              <button
                                type="button"
                                className="rounded-md p-1 opacity-50 hover:bg-foreground/10 hover:opacity-100"
                                onClick={() => handleDuplicateRecording(recording.id)}
                                title="Duplicate"
                              >
                                <Copy01Icon className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                className="rounded-md p-1 opacity-50 hover:bg-foreground/10 hover:opacity-100"
                                onClick={() => handleDeleteRecording(recording.id)}
                                title="Delete"
                              >
                                <Delete02Icon className="h-3.5 w-3.5" />
                              </button>
                            </>
                          )}
                        </div>
                      ))
                    )}
                  </div>
                </section>

                {!sidebarCollapsed && project.recordingMode === "developer" && (
                  <section>
                    <ScreenshotsPanel
                      screenshots={developerData?.screenshots ?? []}
                      onSeek={(time) => {
                        const v = videoRef.current;
                        if (v && v.duration) {
                          safeSeek(v, clamp(time, 0, v.duration));
                          setCurrentTime(time);
                        }
                      }}
                      onDelete={onDeleteScreenshot}
                      compact
                    />
                  </section>
                )}

                {!sidebarCollapsed && project.recordingMode === "developer" && developerData?.browserMetadata && (
                  <section>
                    <ConnectionsPanel metadata={developerData.browserMetadata} />
                  </section>
                )}

                {!sidebarCollapsed && recentProjects.length > 0 && (
                  <section>
                    <div className="mb-2 px-1 text-[10px] font-semibold uppercase tracking-[0.16em] text-foreground/34">Recent Projects</div>
                    <div className="space-y-1">
                      {recentProjects.slice(0, 4).map((recentProject) => (
                        <button
                          key={recentProject.filePath}
                          type="button"
                          className="flex w-full items-center gap-2 rounded-xl px-2 py-2 text-left text-sm text-foreground/58 hover:bg-foreground/[0.05]"
                          onClick={() => void handleOpenProject(recentProject.filePath)}
                          title={recentProject.filePath}
                        >
                          <MoreHorizontalCircle01Icon className="h-4 w-4" />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate">{recentProject.name}</span>
                            <span className="mt-0.5 block truncate text-[10px] text-foreground/34">
                              {getProjectPathLabel(recentProject.filePath)}
                            </span>
                          </span>
                        </button>
                      ))}
                    </div>
                  </section>
                )}
              </div>
            </div>
          </div>
        </aside>
        <div
          className={cn(
            "editor-panel editor-inspector-panel order-last border-l shrink-0 cursor-auto overflow-y-auto",
            isFocusMode && "inspector-focus-mode",
          )}
          style={{
            borderLeftWidth: 1,
            ...(!isCanvasStackPinned ? { contain: "size" } as React.CSSProperties : {}),
          }}
          onPointerDown={() => setIsFocusMode(false)}
        >
          <div
            className="sticky top-0 z-20 border-b backdrop-blur-[20px]"
            style={{
              borderColor: "var(--border-color)",
              background: isDark
                ? "color-mix(in srgb, #0F172A 88%, transparent)"
                : "color-mix(in srgb, var(--panel-bg) 86%, transparent)",
              padding: "10px 12px",
            }}
          >
            <div className="flex items-center gap-2">
              <div className={cn("shrink-0 text-[11px] font-semibold uppercase tracking-[0.18em]", isDark ? "text-foreground/60" : "text-black/35")}>Inspector</div>
              <div className="relative flex-1">
                <Search01Icon className="pointer-events-none absolute left-2.5 top-1/2 h-3 w-3 -translate-y-1/2 text-foreground/45" />
                <input
                  value={inspectorSearch}
                  onChange={(event) => setInspectorSearch(event.target.value)}
                  placeholder="Search..."
                  className={cn(
                    "h-7 w-full rounded-md border pl-7 pr-2 text-[11px] outline-none transition focus:border-primary/45",
                    isDark
                      ? "border-[#334155] bg-[#1F2937] text-[#F8FAFC] placeholder:text-[#94A3B8]/60 focus:bg-[#1F2937]"
                      : "border-black/10 bg-foreground/[0.035] text-black/78 placeholder:text-foreground/34 focus:bg-foreground/[0.055]"
                  )}
                />
              </div>
            </div>
            <div className="mt-2">
              <SegmentedControl
                value={rightPanelTab}
                onChange={(value) => setRightPanelTab(value as typeof rightPanelTab)}
                  options={[
                    { label: "Appearance", value: "appearance" },
                    { label: "Audio", value: "audio" },
                    { label: "Cursor", value: "cursor" },
                    { label: "Camera", value: "camera" },
                    { label: "Present", value: "presentation" },
                    ...(project.recordingMode === "developer" ? [{ label: "Events", value: "events" as const }] : []),
                    { label: "Export", value: "export" },
                  ]}
                  className={cn("grid gap-1 bg-transparent p-0 shadow-none", project.recordingMode === "developer" ? "grid-cols-7" : "grid-cols-6")}
              />
            </div>
            <div className="mt-1.5">
              <SegmentedControl
                value={activeInspectorGroup}
                onChange={setActiveInspectorGroup}
                options={inspectorGroups}
                className="grid grid-cols-3 gap-1 bg-transparent p-0 text-[11px] shadow-none"
              />
            </div>
          </div>
          <div
            className="space-y-2"
            style={{ padding: "12px 14px" }}
          >

            {rightPanelTab === "appearance" && (
              <>
                {shouldShowInspectorSection("visual", ["background", "visual", "scene appearance", "color", "gradient", "customize your scene appearance"]) && (
                <SidebarSection
                  sectionId="appearance-background"
                  expanded={isInspectorSectionExpanded("appearance-background")}
                  onToggle={toggleInspectorSection}
                  icon={<Layout01Icon className="h-4 w-4 text-blue-400" />}
                  title="Background"
                  description="Customize your scene appearance"
                >
                  <BackgroundPanel
                    theme={resolvedTheme}
                    backgroundMode={backgroundMode}
                    backgroundFill={effectiveBackgroundFill}
                    gradientType={gradientType}
                    shaderKind={shaderKind}
                    shaderConfig={shaderConfigState}
                    effects={backgroundEffects}
                    cardShadow={cardShadowConfig}
                    glass={glassConfig}
                    animation={animationConfig}
                    onBackgroundModeChange={setBackgroundMode}
                    onBackgroundFillChange={(fill) => { setCustomBackgroundFill(fill); setBackgroundId("custom-solid"); }}
                    onGradientTypeChange={setGradientType}
                    onShaderKindChange={setShaderKind}
                    onShaderConfigChange={(partial) => setShaderConfigState((prev) => ({ ...prev, ...partial }))}
                    onEffectsChange={(partial) => setBackgroundEffects((prev) => ({ ...prev, ...partial }))}
                    onCardShadowChange={setCardShadowConfig}
                    onGlassChange={(partial) => setGlassConfig((prev) => ({ ...prev, ...partial }))}
                    onAnimationChange={(partial) => setAnimationConfig((prev) => ({ ...prev, ...partial }))}
                  />
                </SidebarSection>
                )}

                {shouldShowInspectorSection("frame", ["frame style", "frame", "corner radius", "drop shadow", "aspect ratio", "spacing", "radius", "shadow"]) && (
                <SidebarSection
                  sectionId="appearance-frame"
                  expanded={isInspectorSectionExpanded("appearance-frame")}
                  onToggle={toggleInspectorSection}
                  icon={<ComputerIcon className="h-4 w-4 text-green-400" />}
                  title="Frame Style"
                  description="Adjust radius, shadow, and spacing"
                >
                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className={cn(isDark ? "text-foreground/65" : "text-black/58")}>Frame Balance</span>
                      <span className={cn(isDark ? "text-foreground/48" : "text-black/38")}>Radius and depth</span>
                    </div>
                    <SplitRatioSlider
                      value={frameMix}
                      onChange={handleFrameMixChange}
                      leftLabel="Radius"
                      rightLabel="Depth"
                      leftAccentClassName="bg-[linear-gradient(135deg,rgba(96,165,250,0.95),rgba(103,232,249,0.88))]"
                    />
                  </div>
                  <SliderRow label="Corner Radius" value={borderRadius} onChange={setBorderRadius} max={32} unit="px" fillVariant="cool" tickCount={9} />
                  <SliderRow label="Drop Shadow" value={shadow} onChange={setShadow} max={100} unit="%" fillVariant="warm" tickCount={7} />
                  {/* Aspect Ratio control */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between px-0.5">
                      <span className={cn("text-[11px]", isDark ? "text-foreground/50" : "text-black/40")}>Aspect Ratio</span>
                      <div className="flex items-center gap-1.5">
                        <span className={cn("text-[10px] font-mono", isDark ? "text-foreground/45" : "text-black/30")}>{autoFit ? "auto" : aspectRatio}</span>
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
                    <div className={cn(autoFit && "pointer-events-none opacity-50")}>
                      <SegmentedControl
                        value={aspectRatio}
                        onChange={(nextRatio) => {
                          setAspectRatio(nextRatio);
                          setAutoFit(false);
                        }}
                        options={[
                          { label: "16:9", value: "16:9" },
                          { label: "4:3", value: "4:3" },
                          { label: "1:1", value: "1:1" },
                          { label: "9:16", value: "9:16" },
                          { label: "21:9", value: "21:9" },
                          { label: "Auto", value: "native" },
                        ]}
                        className="grid grid-cols-3 gap-1.5 bg-transparent p-0 shadow-none"
                      />
                    </div>
                  </div>
                </SidebarSection>
                )}

                {shouldShowInspectorSection("camera", ["face cam", "camera", "webcam", "shape", "position", "size", "overlay face on video"]) && (
                <SidebarSection
                  sectionId="appearance-camera"
                  expanded={isInspectorSectionExpanded("appearance-camera")}
                  onToggle={toggleInspectorSection}
                  icon={<Camera01Icon className="h-4 w-4 text-pink-400" />}
                  title="Face Cam"
                  description="Control webcam overlay shape and placement"
                >
                <div className={cn("flex items-center justify-between rounded-xl bg-secondary p-3", isDark ? "text-foreground" : "text-black")}>
                  <div>
                    <p className={cn("text-xs font-medium", isDark ? "text-foreground/80" : "text-black/70")}>Show Webcam</p>
                    <p className={cn("text-[10px] mt-0.5", isDark ? "text-foreground/50" : "text-black/40")}>Overlay face on video</p>
                  </div>
                  <Switch checked={showWebcam} onCheckedChange={setShowWebcam} className="scale-90" />
                </div>
                {showWebcam && (
                  <div className="space-y-3 mt-1">
                    <div className="space-y-1.5">
                      <p className={cn("text-[11px]", isDark ? "text-foreground/50" : "text-black/40")}>Shape</p>
                      <SegmentedControl
                        value={webcamShape}
                        onChange={(value) => setWebcamShape(value as typeof webcamShape)}
                        options={[
                          { label: "Circle", value: "ellipse" },
                          { label: "Rectangle", value: "rectangle" },
                        ]}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <p className={cn("text-[11px]", isDark ? "text-foreground/50" : "text-black/40")}>Position</p>
                      <div className="grid grid-cols-2 gap-1.5">
                        {(["bottom-right", "bottom-left", "top-right", "top-left"] as const).map((pos) => (
                          <button
                            key={pos}
                            onClick={() => setWebcamPos(pos)}
                            className={cn(
                              "rounded-2xl bg-accent px-3 py-2 text-[11px] font-medium transition-all",
                              webcamPos === pos
                                ? "text-slate-950 shadow-[0_8px_24px_rgba(255,255,255,0.14)]"
                                : isDark ? "text-foreground/55 hover:text-foreground/80" : "text-black/45 hover:text-black/72"
                            )}
                            style={webcamPos === pos ? { background: "rgba(255,255,255,0.88)" } : undefined}
                          >
                            {pos.replace("-", " ")}
                          </button>
                        ))}
                      </div>
                    </div>
                    <SliderRow label="Size" value={webcamSize} onChange={setWebcamSize} min={80} max={280} step={10} unit="px" fillVariant="warm" tickCount={6} />
                  </div>
                )}
              </SidebarSection>
                )}
              </>
            )}

            {rightPanelTab === "audio" && (
              <>
              {shouldShowInspectorSection("enhancement", ["audio", "enhancement", "cleanup", "cleanup amount"]) && (
              <SidebarSection
                sectionId="audio-enhancement"
                expanded={isInspectorSectionExpanded("audio-enhancement")}
                onToggle={toggleInspectorSection}
                icon={<VolumeHighIcon className="h-4 w-4 text-emerald-400" />}
                title="Enhancement"
                description="Tune cleanup strength before applying"
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className={cn(isDark ? "text-foreground/65" : "text-black/58")}>Cleanup</span>
                    <span className={cn("font-mono", isDark ? "text-foreground/48" : "text-black/38")}>{cleanupAmount}%</span>
                  </div>
                  <Slider
                    value={[cleanupAmount]}
                    onValueChange={handleCleanupAmountChange}
                    min={0}
                    max={100}
                    step={5}
                    fillVariant="warm"
                    tickCount={6}
                  />
                </div>
              </SidebarSection>
              )}
              {shouldShowInspectorSection("noise", ["noise removal", "background noise", "reduce background noise", "apply cleanup", "reapply cleanup", "applying cleanup"]) && (
              <SidebarSection
                sectionId="audio-noise"
                expanded={isInspectorSectionExpanded("audio-noise")}
                onToggle={toggleInspectorSection}
                icon={<MagicWand01Icon className="h-4 w-4 text-cyan-400" />}
                title="Noise Removal"
                description="Reduce background noise without extra routing"
              >
                <div className={cn("rounded-xl bg-secondary p-3 text-[11px]", isDark ? "text-foreground/65" : "text-black/58")}>
                  Reduce background noise without exposing separate technical controls.
                </div>
                <Button
                  variant="ghost"
                  onClick={handleReduceNoise}
                  disabled={isReducingNoise || isPlaying}
                  className="button-primary h-9 rounded-xl"
                >
                  {isReducingNoise ? (
                    <><Loading01Icon className="mr-1.5 h-3.5 w-3.5 animate-spin" /> Applying Cleanup</>
                  ) : noiseResult ? (
                    <><VolumeHighIcon className="mr-1.5 h-3.5 w-3.5" /> Reapply Cleanup</>
                  ) : (
                    <><VolumeHighIcon className="mr-1.5 h-3.5 w-3.5" /> Apply Cleanup</>
                  )}
                </Button>
              </SidebarSection>
              )}
              </>
            )}

            {rightPanelTab === "cursor" && (
              <>
              {shouldShowInspectorSection("pointer", ["cursor", "pointer", "overlay cursor", "cursor size", "highlight clicks", "click pulse", "replace the os cursor", "cursor magnification"]) && (
              <SidebarSection
                sectionId="cursor-pointer"
                expanded={isInspectorSectionExpanded("cursor-pointer")}
                onToggle={toggleInspectorSection}
                icon={<CursorPointer01Icon className="h-4 w-4 text-amber-400" />}
                title="Pointer"
                description="Style the cursor overlay and click treatment"
              >
                {isBrowserFallback && (
                  <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-[11px] text-amber-400/90">
                    Cursor magnification is only available in native capture mode.
                  </div>
                )}
                {cursorSourceMode === "theme" && cursorPackId && (
                  <div className="rounded-xl border border-lime-500/30 bg-lime-500/10 p-3 text-[11px]">
                    <p className="text-lime-400/80 font-medium">Recorded With</p>
                    <p className="text-lime-400/60 mt-0.5">
                      {(() => {
                        const pack = getCursorPack(cursorPackId);
                        return pack ? pack.name : cursorPackId;
                      })()}
                    </p>
                    <p className="text-foreground/30 mt-0.5 text-[10px]">
                      Cursor theme applied. You can change it below.
                    </p>
                  </div>
                )}
                <div className="flex items-center justify-between">
                  <div>
                    <Label className={cn("text-[11px]", isDark ? "text-foreground/58" : "text-black/50")}>Show Cursor</Label>
                    <p className={cn("text-[10px] mt-0.5", isDark ? "text-foreground/45" : "text-black/30")}>Display the cursor in exported video.</p>
                  </div>
                  <Switch checked={showCursor} onCheckedChange={setShowCursor} className="scale-90" />
                </div>
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className={cn("text-[11px]", isDark ? "text-foreground/58" : "text-black/50")}>Cursor Size</span>
                    <span className={cn("font-medium tabular-nums text-[11px]", isDark ? "text-foreground/80" : "text-black/70")}>{Math.round((cursorScale[0] ?? 1) * 100)}%</span>
                  </div>
                  <Slider
                    value={cursorScale}
                    onValueChange={setCursorScale}
                    min={1}
                    max={3}
                    step={0.1}
                    fillVariant="warm"
                    tickCount={5}
                  />
                  <div className="flex justify-between text-[10px] text-foreground/40 px-0.5">
                    <span>100%</span>
                    <span>150%</span>
                    <span>200%</span>
                    <span>250%</span>
                    <span>300%</span>
                  </div>
                </div>
                <div className="space-y-2 pt-1">
                  <div className="flex items-center justify-between">
                    <div>
                      <Label className={cn("text-[11px]", isDark ? "text-foreground/58" : "text-black/50")}>Shadow</Label>
                      <p className={cn("text-[10px] mt-0.5", isDark ? "text-foreground/45" : "text-black/30")}>Soft shadow behind cursor.</p>
                    </div>
                    <Switch checked={cursorShadowEnabled} onCheckedChange={setCursorShadowEnabled} className="scale-90" />
                  </div>
                  <div className="flex items-center justify-between">
                    <div>
                      <Label className={cn("text-[11px]", isDark ? "text-foreground/58" : "text-black/50")}>Spotlight</Label>
                      <p className={cn("text-[10px] mt-0.5", isDark ? "text-foreground/45" : "text-black/30")}>Glow behind cursor for visibility.</p>
                    </div>
                    <Switch checked={cursorSpotlightEnabled} onCheckedChange={setCursorSpotlightEnabled} className="scale-90" />
                  </div>
                  <div className="flex items-center justify-between">
                    <div>
                      <Label className={cn("text-[11px]", isDark ? "text-foreground/50" : "text/black/50")}>Click Animation</Label>
                      <p className={cn("text-[10px] mt-0.5", isDark ? "text-foreground/30" : "text/black/30")}>Ripple effect on click.</p>
                    </div>
                    <Switch checked={cursorClickAnimationEnabled} onCheckedChange={setCursorClickAnimationEnabled} className="scale-90" />
                  </div>
                  <div className="flex items-center justify-between">
                    <div>
                      <Label className={cn("text-[11px]", isDark ? "text-foreground/58" : "text-black/50")}>Smooth Motion</Label>
                      <p className={cn("text-[10px] mt-0.5", isDark ? "text-foreground/45" : "text-black/30")}>Interpolate cursor movement.</p>
                    </div>
                    <Switch checked={cursorSmoothMotionEnabled} onCheckedChange={setCursorSmoothMotionEnabled} className="scale-90" />
                  </div>
                </div>
              </SidebarSection>
              )}
              {shouldShowInspectorSection("animation", ["animation", "smooth motion", "cursor motion", "smoothing"]) && (
              <SidebarSection
                sectionId="cursor-animation"
                expanded={isInspectorSectionExpanded("cursor-animation")}
                onToggle={toggleInspectorSection}
                icon={<Film01Icon className="h-4 w-4 text-lime-400" />}
                title="Animation"
                description="Control cursor motion smoothing"
              >
                <div className="flex items-center justify-between">
                  <Label className={cn("text-[11px]", isDark ? "text-foreground/58" : "text-black/50")}>Smooth Motion</Label>
                  <Switch checked={smoothCursor} onCheckedChange={setSmoothCursor} className="scale-90" />
                </div>
                <div className="space-y-1.5 pt-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className={cn("text-[11px]", isDark ? "text-foreground/58" : "text-black/50")}>Path Smoothing</span>
                    <span className={cn("font-medium tabular-nums text-[11px]", isDark ? "text-foreground/80" : "text-black/70")}>{cursorSmoothingStrength}%</span>
                  </div>
                  <Slider
                    value={[cursorSmoothingStrength]}
                    onValueChange={([v]) => setCursorSmoothingStrength(v ?? 50)}
                    min={0}
                    max={100}
                    step={1}
                    fillVariant="cool"
                    tickCount={5}
                  />
                  <div className="flex justify-between text-[10px] text-foreground/40 px-0.5">
                    <span>Raw</span>
                    <span>25%</span>
                    <span>50%</span>
                    <span>75%</span>
                    <span>Max</span>
                  </div>
                </div>
              </SidebarSection>
              )}
              {shouldShowInspectorSection("zoom", ["zoom", "follow cursor", "track during zoom", "keep attention on motion and clicks"]) && (
              <SidebarSection
                sectionId="cursor-zoom"
                expanded={isInspectorSectionExpanded("cursor-zoom")}
                onToggle={toggleInspectorSection}
                icon={<ZoomInAreaIcon className="h-4 w-4 text-sky-400" />}
                title="Zoom"
                description="Link camera movement to cursor attention"
              >
                <div className={cn(
                  "flex items-center justify-between rounded-xl bg-secondary p-3",
                  isBrowserFallback && "opacity-50"
                )}>
                  <div>
                    <div className="flex items-center gap-1.5">
                      <p className={cn("text-xs font-medium", isDark ? "text-foreground/80" : "text-black/70")}>Follow Cursor</p>
                      {isBrowserFallback && <LockIcon size={10} className="text-amber-400/70" />}
                    </div>
                    <p className={cn("text-[10px] mt-0.5", isDark ? "text-foreground/50" : "text-black/40")}>Keep attention on motion and clicks.</p>
                  </div>
                  <Switch checked={autoZoom} onCheckedChange={setAutoZoom} className="scale-90" disabled={isBrowserFallback} />
                </div>
                <div className="flex items-center justify-between">
                  <Label className={cn("text-[11px]", isDark ? "text-foreground/58" : "text-black/50")}>Track During Zoom</Label>
                  <Switch checked={followCursorZoom} onCheckedChange={setFollowCursorZoom} className="scale-90" disabled={!autoZoom || isBrowserFallback} />
                </div>
                <div className="mt-3 space-y-3 border-t border-border/20 pt-3">
                  <div>
                    <div className="mb-1.5 flex items-center justify-between">
                      <span className={cn("text-[11px]", isDark ? "text-foreground/58" : "text-black/50")}>Zoom profile</span>
                      <span className={cn("text-[10px]", isDark ? "text-foreground/35" : "text-black/35")}>Start with Focus</span>
                    </div>
                    <div className="grid grid-cols-3 gap-1.5">
                      {[
                        { label: "Subtle", click: 1.35, idle: 1.05, hold: 1.6 },
                        { label: "Focus", click: 1.85, idle: 1.12, hold: 2.2 },
                        { label: "Dramatic", click: 2.35, idle: 1.2, hold: 2.8 },
                      ].map((profile) => (
                        <button
                          key={profile.label}
                          type="button"
                          onClick={() => {
                            setClickZoomStrength([profile.click]);
                            setHoverZoomStrength([profile.idle]);
                            setClickZoomHold([profile.hold]);
                          }}
                          className={cn(
                            "rounded-lg border px-2 py-1.5 text-[10px] font-medium transition-colors active:scale-[0.98]",
                            isDark ? "border-white/10 bg-white/[0.03] text-foreground/60 hover:bg-white/[0.08]" : "border-black/10 bg-black/[0.02] text-black/55 hover:bg-black/[0.06]"
                          )}
                        >
                          {profile.label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className={cn("text-[11px]", isDark ? "text-foreground/58" : "text-black/50")}>Click zoom</span>
                      <span className={cn("font-medium tabular-nums text-[11px]", isDark ? "text-foreground/80" : "text-black/70")}>{clickZoomStrength[0]?.toFixed(2)}x</span>
                    </div>
                    <Slider value={clickZoomStrength} onValueChange={setClickZoomStrength} min={1.1} max={3.2} step={0.05} fillVariant="cool" tickCount={5} />
                  </div>
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className={cn("text-[11px]", isDark ? "text-foreground/58" : "text-black/50")}>Idle zoom</span>
                      <span className={cn("font-medium tabular-nums text-[11px]", isDark ? "text-foreground/80" : "text-black/70")}>{hoverZoomStrength[0]?.toFixed(2)}x</span>
                    </div>
                    <Slider value={hoverZoomStrength} onValueChange={setHoverZoomStrength} min={1.0} max={1.6} step={0.05} fillVariant="cool" tickCount={4} />
                  </div>
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className={cn("text-[11px]", isDark ? "text-foreground/58" : "text-black/50")}>Click hold</span>
                      <span className={cn("font-medium tabular-nums text-[11px]", isDark ? "text-foreground/80" : "text-black/70")}>{clickZoomHold[0]?.toFixed(1)}s</span>
                    </div>
                    <Slider value={clickZoomHold} onValueChange={setClickZoomHold} min={0.8} max={4.0} step={0.1} fillVariant="cool" tickCount={5} />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2 pt-3">
                  <label className="space-y-1">
                    <span className={cn("text-[10px]", isDark ? "text-foreground/50" : "text-black/45")}>Algorithm</span>
                    <select
                      value={cursorSmoothingAlgorithm}
                      onChange={(event) => setCursorSmoothingAlgorithm(event.target.value as typeof cursorSmoothingAlgorithm)}
                      className="h-8 w-full rounded-lg border border-white/10 bg-secondary px-2 text-[11px] outline-none"
                    >
                      <option value="catmull-rom">Catmull–Rom</option>
                      <option value="bezier">Bezier</option>
                      <option value="mass-spring">Mass spring</option>
                      <option value="kalman">Kalman</option>
                    </select>
                  </label>
                  <label className="space-y-1">
                    <span className={cn("text-[10px]", isDark ? "text-foreground/50" : "text-black/45")}>Max lag</span>
                    <input
                      type="number" min={0} max={100} value={cursorMaxLagPixels}
                      onChange={(event) => setCursorMaxLagPixels(clamp(Number(event.target.value) || 0, 0, 100))}
                      className="h-8 w-full rounded-lg border border-white/10 bg-secondary px-2 text-[11px] outline-none"
                    />
                  </label>
                </div>
                <div className="space-y-1.5 pt-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className={cn("text-[11px]", isDark ? "text-foreground/58" : "text-black/50")}>Velocity awareness</span>
                    <span className="text-[11px] tabular-nums">{cursorVelocityAwareness}%</span>
                  </div>
                  <Slider value={[cursorVelocityAwareness]} onValueChange={([v]) => setCursorVelocityAwareness(v ?? 80)} min={0} max={100} step={1} fillVariant="cool" />
                  <p className={cn("text-[10px]", isDark ? "text-foreground/40" : "text-black/35")}>Fast movement stays responsive; fine movement glides.</p>
                </div>
                <div className="flex items-center justify-between pt-2">
                  <div>
                    <Label className={cn("text-[11px]", isDark ? "text-foreground/58" : "text-black/50")}>Ghost trail</Label>
                    <p className={cn("text-[10px] mt-0.5", isDark ? "text-foreground/40" : "text-black/35")}>Subtle motion history behind the cursor.</p>
                  </div>
                  <Switch checked={cursorShowTrail} onCheckedChange={setCursorShowTrail} className="scale-90" />
                </div>
              </SidebarSection>
              )}
              </> 
            )}

            {rightPanelTab === "camera" && (
              <>
              {shouldShowInspectorSection("tracking", ["camera motion", "auto focus", "tracking mode", "smart focus", "follow mode", "action focus", "cursor tracking"]) && (
              <SidebarSection
                sectionId="camera-tracking"
                expanded={isInspectorSectionExpanded("camera-tracking")}
                onToggle={toggleInspectorSection}
                icon={<Camera01Icon className="h-4 w-4 text-lime-400" />}
                title="Camera Motion"
                description="Auto-focus camera follows cursor movement"
              >
                <div className="flex items-center justify-between">
                  <div>
                    <Label className={cn("text-[11px]", isDark ? "text-foreground/58" : "text-black/50")}>Enable Auto Focus</Label>
                    <p className={cn("text-[10px] mt-0.5", isDark ? "text-foreground/45" : "text-black/30")}>Automatically track cursor with camera.</p>
                  </div>
                  <Switch checked={cameraMotionEnabled} onCheckedChange={setCameraMotionEnabled} className="scale-90" />
                </div>
                <div className="space-y-1.5 pt-1">
                  <Label className={cn("text-[11px]", isDark ? "text-foreground/58" : "text-black/50")}>Tracking Mode</Label>
                  <div className="flex gap-1">
                    {(["smart-focus", "follow", "action-focus"] as const).map((mode) => (
                      <button
                        key={mode}
                        onClick={() => setCameraTrackingMode(mode)}
                        className={cn(
                          "flex-1 rounded-lg px-2 py-1.5 text-[10px] font-medium transition-colors",
                          cameraTrackingMode === mode
                            ? "bg-primary/20 text-primary"
                            : isDark ? "bg-secondary text-foreground/50 hover:text-foreground/80" : "bg-secondary text-black/50 hover:text-black/80"
                        )}
                      >
                        {mode === "smart-focus" ? "Smart" : mode === "follow" ? "Follow" : "Action"}
                      </button>
                    ))}
                  </div>
                </div>
              </SidebarSection>
              )}
              {shouldShowInspectorSection("zoom", ["zoom amount", "zoom strength", "camera zoom"]) && (
              <SidebarSection
                sectionId="camera-zoom"
                expanded={isInspectorSectionExpanded("camera-zoom")}
                onToggle={toggleInspectorSection}
                icon={<ZoomInAreaIcon className="h-4 w-4 text-sky-400" />}
                title="Zoom"
                description="Configure camera zoom behavior"
              >
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className={cn("text-[11px]", isDark ? "text-foreground/58" : "text-black/50")}>Zoom Amount</span>
                    <span className={cn("font-medium tabular-nums text-[11px]", isDark ? "text-foreground/80" : "text-black/70")}>{cameraZoomAmount[0]?.toFixed(1)}x</span>
                  </div>
                  <Slider
                    value={cameraZoomAmount}
                    onValueChange={setCameraZoomAmount}
                    min={1.0}
                    max={4.0}
                    step={0.1}
                    fillVariant="cool"
                    tickCount={5}
                  />
                </div>
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className={cn("text-[11px]", isDark ? "text-foreground/58" : "text-black/50")}>Follow Speed</span>
                    <span className={cn("font-medium tabular-nums text-[11px]", isDark ? "text-foreground/80" : "text-black/70")}>{cameraFollowSpeed[0]?.toFixed(2)}</span>
                  </div>
                  <Slider
                    value={cameraFollowSpeed}
                    onValueChange={setCameraFollowSpeed}
                    min={0.01}
                    max={0.30}
                    step={0.01}
                    fillVariant="cool"
                    tickCount={5}
                  />
                </div>
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className={cn("text-[11px]", isDark ? "text-foreground/58" : "text-black/50")}>Click Zoom Strength</span>
                    <span className={cn("font-medium tabular-nums text-[11px]", isDark ? "text-foreground/80" : "text-black/70")}>{cameraClickZoomStrength[0]?.toFixed(1)}x</span>
                  </div>
                  <Slider
                    value={cameraClickZoomStrength}
                    onValueChange={setCameraClickZoomStrength}
                    min={1.0}
                    max={4.0}
                    step={0.1}
                    fillVariant="warm"
                    tickCount={5}
                  />
                </div>
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className={cn("text-[11px]", isDark ? "text-foreground/58" : "text-black/50")}>Click Duration</span>
                    <span className={cn("font-medium tabular-nums text-[11px]", isDark ? "text-foreground/80" : "text-black/70")}>{cameraClickAnimDuration[0]}ms</span>
                  </div>
                  <Slider
                    value={cameraClickAnimDuration}
                    onValueChange={setCameraClickAnimDuration}
                    min={100}
                    max={800}
                    step={10}
                    fillVariant="warm"
                    tickCount={5}
                  />
                </div>
              </SidebarSection>
              )}
              {shouldShowInspectorSection("advanced", ["safe zone", "smoothing", "advanced camera"]) && (
              <SidebarSection
                sectionId="camera-advanced"
                expanded={isInspectorSectionExpanded("camera-advanced")}
                onToggle={toggleInspectorSection}
                icon={<Chip02Icon className="h-4 w-4 text-blue-400" />}
                title="Advanced"
                description="Fine-tune camera behavior"
              >
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className={cn("text-[11px]", isDark ? "text-foreground/58" : "text-black/50")}>Safe Zone Width</span>
                    <span className={cn("font-medium tabular-nums text-[11px]", isDark ? "text-foreground/80" : "text-black/70")}>{cameraSafeZoneWidth[0]}px</span>
                  </div>
                  <Slider
                    value={cameraSafeZoneWidth}
                    onValueChange={setCameraSafeZoneWidth}
                    min={100}
                    max={800}
                    step={10}
                    fillVariant="cool"
                    tickCount={5}
                  />
                </div>
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className={cn("text-[11px]", isDark ? "text-foreground/58" : "text-black/50")}>Safe Zone Height</span>
                    <span className={cn("font-medium tabular-nums text-[11px]", isDark ? "text-foreground/80" : "text-black/70")}>{cameraSafeZoneHeight[0]}px</span>
                  </div>
                  <Slider
                    value={cameraSafeZoneHeight}
                    onValueChange={setCameraSafeZoneHeight}
                    min={100}
                    max={600}
                    step={10}
                    fillVariant="cool"
                    tickCount={5}
                  />
                </div>
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className={cn("text-[11px]", isDark ? "text-foreground/58" : "text-black/50")}>Smoothing</span>
                    <span className={cn("font-medium tabular-nums text-[11px]", isDark ? "text-foreground/80" : "text-black/70")}>{cameraSmoothing[0]?.toFixed(2)}</span>
                  </div>
                  <Slider
                    value={cameraSmoothing}
                    onValueChange={setCameraSmoothing}
                    min={0.01}
                    max={0.30}
                    step={0.01}
                    fillVariant="cool"
                    tickCount={5}
                  />
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  className="w-full mt-2 h-7 rounded-xl text-[10px]"
                  onClick={() => {
                    setCameraZoomAmount([1.2]);
                    setCameraFollowSpeed([0.08]);
                    setCameraSafeZoneWidth([400]);
                    setCameraSafeZoneHeight([250]);
                    setCameraClickZoomStrength([1.4]);
                    setCameraClickAnimDuration([250]);
                    setCameraSmoothing([0.08]);
                    setCameraTrackingMode("smart-focus");
                  }}
                >
                  <RotateLeft01Icon className="h-3 w-3 mr-1" />
                  Reset Settings
                </Button>
              </SidebarSection>
              )}
              </>
            )}

            {rightPanelTab === "events" && (
              <>
                {isDeveloperMode && developerData ? (
                  <div className="space-y-4">
                    <EventInspector
                      event={developerData.events.find((e) => e.id === selectedEventId) || null}
                      onClose={() => setSelectedEventId(null)}
                    />
                    <ScreenshotsPanel
                      screenshots={developerData.screenshots}
                      onSeek={(time) => {
                        const v = videoRef.current;
                        if (v && v.duration) {
                          safeSeek(v, clamp(time, 0, v.duration));
                          setCurrentTime(time);
                        }
                      }}
                      onDelete={onDeleteScreenshot}
                    />
                    {developerData.sessionSummary && (
                      <div className="rounded-xl border border-border/8 bg-secondary p-4">
                        <div className="flex items-center gap-2 mb-2">
                          <Bug01Icon className="h-4 w-4 text-lime-400" />
                          <span className="text-xs font-semibold uppercase tracking-[0.2em] text-foreground/45">AI Summary</span>
                        </div>
                        <p className="text-sm font-medium text-foreground/80">{developerData.sessionSummary.title}</p>
                        <p className="mt-1 text-xs text-foreground/55">{developerData.sessionSummary.description}</p>
                        <p className="mt-1 text-xs text-foreground/45">{developerData.sessionSummary.outcome}</p>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="flex flex-col items-center justify-center py-12 text-center">
                    <Bug01Icon className="h-10 w-10 text-foreground/15 mb-3" />
                    <p className="text-sm text-foreground/40">No developer data available</p>
                    <p className="mt-1 text-xs text-foreground/25">Record in Developer Mode to see events, logs, and more.</p>
                  </div>
                )}
              </>
            )}

            {rightPanelTab === "export" && (
              <>
                {shouldShowInspectorSection("output", ["export", "output", "export current edit", "delivery settings", "presets"]) && (
                <SidebarSection
                  sectionId="export-output"
                  expanded={isInspectorSectionExpanded("export-output")}
                  onToggle={toggleInspectorSection}
                  icon={<Download01Icon className="h-4 w-4 text-lime-400" />}
                  title="Output"
                  description="Start export and review delivery options"
                >
                  <div className={cn("rounded-xl bg-secondary p-3 text-[11px]", isDark ? "text-foreground/65" : "text-black/58")}>
                    Export presets and delivery settings can live here next. The primary export action remains in the top bar for a faster workflow.
                  </div>
                  <Button
                    variant="ghost"
                    onClick={() => {
        const cs = {
          visible: showCursor,
          scale: cursorScale[0] ?? 1.0,
          shadowEnabled: cursorShadowEnabled,
          spotlightEnabled: cursorSpotlightEnabled,
          clickAnimationEnabled: cursorClickAnimationEnabled,
          smoothMotionEnabled: cursorSmoothMotionEnabled,
          smoothingStrength: cursorSmoothingStrength,
        };
        console.log(
          "[EDITOR UI → EXPORT] Cursor Settings:",
          JSON.stringify(cs, null, 2)
        );
        onExport({
                        zoomKeyframes: editableKeyframes,
                        cameraKeyframes,
                        timelineState,
                        scene: sceneConfig,
                        cameraShape: webcamShape === "ellipse" ? "circle" : "rounded",
                        cursorSettings: cs,
                        presentationObjects: usePresentationStore.getState().objects,
                      });
                    }}
                    className="button-primary h-9 rounded-xl"
                  >
                    Export Current Edit
                  </Button>
                </SidebarSection>
                )}

                {shouldShowInspectorSection("performance", ["capture info", "performance", "native pipeline", "cursor dataset", "zoom keyframes", "live samples"]) && (
                <SidebarSection
                  sectionId="export-performance"
                  expanded={isInspectorSectionExpanded("export-performance")}
                  onToggle={toggleInspectorSection}
                  icon={<Chip02Icon className="h-4 w-4 text-blue-400" />}
                  title="Performance"
                  description="Inspect capture pipeline and render readiness"
                >
                  <NativePipelineStatus
                    isNative={isNative}
                    captureMode={captureMode}
                    cursorDataset={cursorDataset ?? null}
                    zoomKeyframes={editableKeyframes}
                    liveSampleCount={liveSampleCount}
                  />
                </SidebarSection>
                )}
              </>
            )}

            {rightPanelTab === "presentation" && (
              <PresentationWorkspacePanel />
            )}

          </div>
        </div>

        {/* Canvas + Timeline */}
        <div
          ref={canvasStackRef}
          className={cn(
            "editor-content-stack flex flex-col min-w-0 editor-canvas-zone group/canvas-stack",
            useCustomCursor && "cursor-none",
            isCanvasStackPinned && "editor-content-stack--pinned"
          )}
        >
          <div
            className={cn(isCanvasStackPinned && "canvas-stack-sticky")}
            style={isCanvasStackPinned ? { position: "sticky", top: 0, zIndex: 30 } : undefined}
          >
          {/* preview-root — full-width fluid container */}
          <div
            className={cn("preview-root", isFocusMode && "focus-mode")}
            style={{
              display: "flex",
              alignItems: "flex-start",
              justifyContent: "center",
              width: "100%",
              flex: "var(--editor-preview-flex)",
              minHeight: "var(--editor-preview-min-height)",
              overflow: "hidden",
              background: "var(--bg-primary)",
              transition:
                "flex 300ms cubic-bezier(0.22,1,0.36,1), min-height 300ms cubic-bezier(0.22,1,0.36,1), padding 300ms cubic-bezier(0.22,1,0.36,1)",
            }}
          >
            {/* canvas-stage — fills available space, centers composition */}
            <div className="preview-stage">
              {/* composition — the real wrapper: bg is the container, video sits inside */}
              <div
                ref={compositionRef}
                className="composition transition-all duration-500"
                style={{
                  position: "relative",
                  width: "100%",
                  maxHeight: "var(--editor-preview-max-height)",
                  maxWidth: "100%",
                  transform: "translateZ(0)",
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
                  transition: "max-height 180ms ease, aspect-ratio 180ms ease, box-shadow 180ms ease",
                }}
              >
                {/* Pin toggle — keeps the preview + timeline group visible while scrolling */}
                <button
                  type="button"
                  onClick={() => setIsCanvasStackPinned((value) => !value)}
                  title={isCanvasStackPinned ? "Unpin canvas" : "Pin canvas while scrolling"}
                  className={cn(
                    "absolute right-3 top-3 z-50 flex h-7 w-7 items-center justify-center rounded-full border text-[10px] font-medium backdrop-blur-md transition-all",
                    isCanvasStackPinned
                      ? "border-primary/30 bg-primary/15 text-primary shadow-sm"
                      : "border-border/20 bg-background/70 text-foreground/50 opacity-0 hover:opacity-100 focus:opacity-100",
                    "group-hover/canvas-stack:opacity-100"
                  )}
                  style={{ background: isCanvasStackPinned ? undefined : "color-mix(in srgb, var(--panel-bg) 78%, transparent)" }}
                >
                  {isCanvasStackPinned ? <PinIcon className="h-3.5 w-3.5" /> : <PinOffIcon className="h-3.5 w-3.5" />}
                </button>
                {/* composition-bg — background layer (gradient / color / image) */}
                <div
                  className="composition-bg transition-all duration-500"
                  style={{
                    position: "absolute",
                    inset: 0,
                    zIndex: 0,
                    background: backgroundFillToCss(sceneConfig.backgroundFill),
                    filter: effectsToCssFilter(sceneConfig.effects),
                    ...(sceneConfig.animation.enabled && sceneConfig.animation.kind === "gradient-shift" && sceneConfig.backgroundFill.kind !== "solid" ? {
                      backgroundSize: "200% 200%",
                      animation: `gradient-shift-bg ${Math.max(1, 110 - sceneConfig.animation.speed)}s ease-in-out infinite alternate`,
                    } : {}),
                  }}
                />
                {/* Effects overlay: vignette */}
                {sceneConfig.effects.vignetteStrength > 0 && (
                  <div
                    className="bg-vignette"
                    style={{
                      background: `radial-gradient(ellipse at center, transparent ${150 - sceneConfig.effects.vignetteRadius * 0.5}%, rgba(0,0,0,${sceneConfig.effects.vignetteStrength / 100}) 100%)`,
                    }}
                  />
                )}
                {/* Glass layer */}
                {sceneConfig.glass.enabled && (
                  <div
                    className="composition-glass-layer"
                    style={{
                      backdropFilter: `blur(${sceneConfig.glass.blur}px)`,
                      WebkitBackdropFilter: `blur(${sceneConfig.glass.blur}px)`,
                      background: `${sceneConfig.glass.tint}${Math.round(sceneConfig.glass.opacity * 2.55).toString(16).padStart(2, "0")}`,
                      border: `1px solid ${sceneConfig.glass.tint}${Math.round(Math.min(100, sceneConfig.glass.border * 10) * 2.55).toString(16).padStart(2, "0")}`,
                      borderRadius: "inherit",
                    }}
                  />
                )}
                {/* Shader canvas overlay */}
                {sceneConfig.backgroundMode === "shader" && (
                  (() => {
                    const cfg = sceneConfig.shaderConfig;
                    switch (cfg.kind) {
                      case "linewaves":
                        return (
                          <LineWavesCanvas
                            speed={cfg.linewaves.speed / 100 * 0.6}
                            innerLineCount={cfg.linewaves.innerLineCount}
                            outerLineCount={cfg.linewaves.outerLineCount}
                            warpIntensity={cfg.linewaves.warpIntensity / 100}
                            rotation={cfg.linewaves.rotation}
                            edgeFadeWidth={cfg.linewaves.edgeFadeWidth / 100}
                            colorCycleSpeed={cfg.linewaves.colorCycleSpeed / 100}
                            brightness={cfg.linewaves.brightness / 100}
                            color1={cfg.linewaves.color1}
                            color2={cfg.linewaves.color2}
                            color3={cfg.linewaves.color3}
                            enableMouseInteraction={cfg.linewaves.enableMouseInteraction}
                            mouseInfluence={cfg.linewaves.mouseInfluence / 100}
                            className="shader-canvas"
                          />
                        );
                      case "dotfield":
                        return (
                          <DotFieldCanvas
                            dotRadius={0.5 + (cfg.dotfield.dotRadius / 100) * 7.5}
                            dotSpacing={4 + (cfg.dotfield.dotSpacing / 100) * 36}
                            waveAmplitude={(cfg.dotfield.waveAmplitude / 100) * 20}
                            gradientFrom={cfg.dotfield.gradientFrom}
                            gradientTo={cfg.dotfield.gradientTo}
                            className="shader-canvas"
                          />
                        );
                      case "liquidchrome":
                        return (
                          <LiquidChromeCanvas
                            speed={(cfg.liquidchrome.speed / 100) * 2}
                            amplitude={cfg.liquidchrome.amplitude / 100}
                            frequencyX={cfg.liquidchrome.frequencyX / 10}
                            frequencyY={cfg.liquidchrome.frequencyY / 10}
                            baseColor={cfg.liquidchrome.baseColor}
                            className="shader-canvas"
                          />
                        );
                      case "balatro":
                        return (
                          <BalatroCanvas
                            spinRotation={cfg.balatro.spinRotation / 10}
                            spinSpeed={cfg.balatro.spinSpeed / 10}
                            contrast={cfg.balatro.contrast / 10}
                            lighting={cfg.balatro.lighting / 100}
                            spinAmount={cfg.balatro.spinAmount / 100}
                            pixelFilter={(cfg.balatro.pixelFilter / 100) * 1000}
                            spinEase={cfg.balatro.spinEase / 10}
                            isRotate={cfg.balatro.isRotate}
                            color1={cfg.balatro.color1}
                            color2={cfg.balatro.color2}
                            color3={cfg.balatro.color3}
                            className="shader-canvas"
                          />
                        );
                      case "waves":
                        return (
                          <WavesCanvas
                            lineColor={cfg.waves.lineColor}
                            backgroundColor={cfg.waves.backgroundColor}
                            waveSpeedX={(cfg.waves.waveSpeedX / 100) * 0.05}
                            waveSpeedY={(cfg.waves.waveSpeedY / 100) * 0.05}
                            waveAmpX={cfg.waves.waveAmpX}
                            waveAmpY={cfg.waves.waveAmpY}
                            xGap={8 + (cfg.waves.xGap / 100) * 80}
                            yGap={8 + (cfg.waves.yGap / 100) * 80}
                            friction={cfg.waves.friction / 100}
                            tension={(cfg.waves.tension / 100) * 0.02}
                            maxCursorMove={cfg.waves.maxCursorMove}
                            className="shader-canvas"
                          />
                        );
                      case "iridescence":
                        return (
                          <IridescenceCanvas
                            color={cfg.iridescence.color}
                            speed={cfg.iridescence.speed / 100}
                            amplitude={cfg.iridescence.amplitude / 100}
                            className="shader-canvas"
                          />
                        );
                      case "threads":
                        return (
                          <ThreadsCanvas
                            color={cfg.threads.color}
                            amplitude={cfg.threads.amplitude / 100}
                            distance={cfg.threads.distance / 100}
                            className="shader-canvas"
                          />
                        );
                      case "faultyterminal":
                        return (
                          <FaultyTerminalCanvas
                            scale={cfg.faultyterminal.scale / 50}
                            digitSize={0.5 + (cfg.faultyterminal.digitSize / 100) * 2.0}
                            scanlineIntensity={cfg.faultyterminal.scanlineIntensity / 100}
                            glitchAmount={cfg.faultyterminal.glitchAmount / 50}
                            flickerAmount={cfg.faultyterminal.flickerAmount / 50}
                            noiseAmp={cfg.faultyterminal.noiseAmp / 100}
                            chromaticAberration={cfg.faultyterminal.chromaticAberration / 10}
                            dither={cfg.faultyterminal.dither / 100}
                            curvature={cfg.faultyterminal.curvature / 100}
                            tint={cfg.faultyterminal.tint}
                            brightness={cfg.faultyterminal.brightness / 100}
                            timeScale={cfg.faultyterminal.timeScale / 100}
                            className="shader-canvas"
                          />
                        );
                      case "dither":
                        return (
                          <DitherCanvas
                            waveSpeed={cfg.dither.waveSpeed / 100}
                            waveFrequency={cfg.dither.waveFrequency / 10}
                            waveAmplitude={cfg.dither.waveAmplitude / 100}
                            waveColor={cfg.dither.waveColor}
                            colorNum={cfg.dither.colorNum}
                            pixelSize={cfg.dither.pixelSize / 100 * 5}
                            className="shader-canvas"
                          />
                        );
                      case "galaxy":
                        return (
                          <GalaxyCanvas
                            starSpeed={cfg.galaxy.starSpeed / 100}
                            density={cfg.galaxy.density / 50}
                            hueShift={cfg.galaxy.hueShift}
                            speed={cfg.galaxy.speed / 50}
                            glowIntensity={cfg.galaxy.glowIntensity / 100}
                            saturation={cfg.galaxy.saturation / 100}
                            twinkleIntensity={cfg.galaxy.twinkleIntensity / 100}
                            rotationSpeed={cfg.galaxy.rotationSpeed / 1000}
                            repulsionStrength={cfg.galaxy.repulsionStrength / 10}
                            transparent={cfg.galaxy.transparent}
                            className="shader-canvas"
                          />
                        );
                      case "beams":
                        return (
                          <BeamsCanvas
                            beamWidth={cfg.beams.beamWidth / 10}
                            beamNumber={cfg.beams.beamNumber}
                            lightColor={cfg.beams.lightColor}
                            speed={cfg.beams.speed / 10}
                            noiseIntensity={cfg.beams.noiseIntensity / 30}
                            scale={cfg.beams.scale / 100}
                            rotation={cfg.beams.rotation}
                            className="shader-canvas"
                          />
                        );
                      case "gradientblinds":
                        return (
                          <GradientBlindsCanvas
                            gradientColors={cfg.gradientblinds.gradientColors}
                            angle={cfg.gradientblinds.angle}
                            noise={cfg.gradientblinds.noise / 100}
                            blindCount={cfg.gradientblinds.blindCount}
                            spotlightRadius={cfg.gradientblinds.spotlightRadius / 100}
                            spotlightSoftness={cfg.gradientblinds.spotlightSoftness / 50}
                            spotlightOpacity={cfg.gradientblinds.spotlightOpacity / 100}
                            mirrorGradient={cfg.gradientblinds.mirrorGradient}
                            distortAmount={cfg.gradientblinds.distortAmount / 100}
                            shineDirection={cfg.gradientblinds.shineDirection}
                            className="shader-canvas"
                          />
                        );
                      case "rbAurora":
                        return (
                          <RbAuroraCanvas
                            colorStops={cfg.rbAurora.colorStops}
                            amplitude={cfg.rbAurora.amplitude / 50}
                            blend={cfg.rbAurora.blend / 100}
                            speed={cfg.rbAurora.speed / 50}
                            className="shader-canvas"
                          />
                        );
                      case "softaurora":
                        return (
                          <SoftAuroraCanvas
                            speed={cfg.softaurora.speed / 100}
                            scale={(cfg.softaurora.scale / 100) * 3}
                            brightness={cfg.softaurora.brightness / 100}
                            color1={cfg.softaurora.color1}
                            color2={cfg.softaurora.color2}
                            noiseFrequency={cfg.softaurora.noiseFrequency / 10}
                            noiseAmplitude={cfg.softaurora.noiseAmplitude / 50}
                            bandHeight={cfg.softaurora.bandHeight / 100}
                            bandSpread={cfg.softaurora.bandSpread / 50}
                            octaveDecay={cfg.softaurora.octaveDecay / 100}
                            layerOffset={cfg.softaurora.layerOffset / 100}
                            colorSpeed={cfg.softaurora.colorSpeed / 50}
                            className="shader-canvas"
                          />
                        );
                      default:
                        return (
                          <canvas
                            className="shader-canvas"
                            ref={(el) => {
                              if (el) {
                                el.width = el.clientWidth || 400;
                                el.height = el.clientHeight || 300;
                              }
                            }}
                          />
                        );
                    }
                  })()
                )}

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
                    className="preview-frame dynamic"
                    style={{
                      position: "relative",
                      width: previewCardSize.width > 0 ? `${previewCardSize.width}px` : "100%",
                      height: previewCardSize.height > 0 ? `${previewCardSize.height}px` : "100%",
                      maxWidth: "100%",
                      maxHeight: "100%",
                      borderRadius: `${sceneConfig.borderRadiusPx}px`,
                      clipPath: `inset(0 round ${sceneConfig.borderRadiusPx}px)`,
                      boxShadow: `${getCardShadowCss(sceneConfig.cardShadow)}, 0 0 0 1px rgba(255,255,255,0.08) inset`,
                      overflow: "hidden",
                      background: isDark ? "rgba(10, 14, 24, 0.96)" : "rgba(248, 250, 252, 0.96)",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      isolation: "isolate",
                    }}
                    onPointerDown={() => setIsFocusMode(true)}
                  >
                    <div
                      className="group"
                      style={{
                        position: "absolute",
                        inset: 0,
                        willChange: "transform",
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
                    <motion.div
                      style={{
                        position: "absolute",
                        inset: 0,
                        background: "transparent",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        originX: useKeyframeZoom ? kfOriginX : zoomOriginX,
                        originY: useKeyframeZoom ? kfOriginY : zoomOriginY,
                        scale: useKeyframeZoom ? kfScaleMV : (autoZoom ? zoomScaleMV : 1),
                        willChange: "transform",
                        backfaceVisibility: "hidden",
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
                      {rightPanelTab === "presentation" && (
                        <PresentationCanvas
                          width={videoRef.current?.clientWidth ?? 0}
                          height={videoRef.current?.clientHeight ?? 0}
                          currentTime={
                            Number.isFinite(editorTimelineState.currentTime)
                              ? editorTimelineState.currentTime
                              : 0
                          }
                          isPlaying={isPlaying}
                        />
                      )}
                    </motion.div>
                  </>
                ) : (
                  <div className="empty-preview">
                    <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-primary/10 text-primary">
                      <MagicWand01Icon className="h-6 w-6" />
                    </div>
                    <div className="empty-preview-title">Your preview appears here</div>
                    <p className="empty-preview-copy">
                      Start recording or import a take to review framing, refine the look, and export with confidence.
                    </p>
                  </div>
                )}

                {/* Click ripple — only rendered when enableClickEffect is ON */}
                <AnimatePresence>
                  {enableClickEffect && !prefersReducedMotion && autoZoom && isClickZoomActive && activeZoomTrigger && (
                    <motion.div
                      key={`${activeZoomTrigger.centerX.toFixed(1)}-${activeZoomTrigger.centerY.toFixed(1)}-${activeZoomTrigger.triggeredAt}`}
                      className="absolute pointer-events-none z-30"
                      style={{
                        left: `${activeZoomTrigger.centerX}%`,
                        top: `${activeZoomTrigger.centerY}%`,
                        translateX: "-50%",
                        translateY: "-50%",
                      }}
                      initial={{ scale: 0.72, opacity: 0.95 }}
                      animate={{ scale: 2.6, opacity: 0 }}
                      exit={{ opacity: 0 }}
                      transition={{ duration: 0.42, ease: [0.23, 1, 0.32, 1] }}
                    >
                      <div className="relative flex h-10 w-10 items-center justify-center rounded-full border-2 border-amber-300/90 shadow-[0_0_0_4px_rgba(251,191,36,0.12),0_0_24px_rgba(251,191,36,0.35)]">
                        <div className="h-1.5 w-1.5 rounded-full bg-amber-200 shadow-[0_0_8px_rgba(251,191,36,0.9)]" />
                      </div>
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
                      "z-20 overflow-visible border-2 border-border/20 shadow-xl select-none",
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
                        <div className="w-full h-full bg-gradient-to-br from-lime-800/80 to-pink-800/80 flex items-center justify-center">
                          <Camera01Icon className="h-6 w-6 text-foreground/50" />
                        </div>
                      )}
                    </div>
                    <div
                      data-camera-resize-handle
                      onMouseDown={startWebcamResize}
                      className="absolute -bottom-1.5 -right-1.5 w-4 h-4 bg-white rounded-full shadow-md border border-border/40 z-30 hover:scale-125 transition-transform"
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
                    <CursorPointer01Icon className="w-5 h-5 text-foreground drop-shadow-[0_2px_6px_rgba(0,0,0,0.9)] fill-white" />
                  </motion.div>
                </motion.div>
                )}

                    </div>{/* /video-card */}
                  </div>{/* /video-frame */}
                </div>{/* /video-frame */}
              </div>{/* /composition */}
            </div>{/* /canvas-stage */}
          </div>{/* /preview-root */}

          {/* Timeline resize handle */}
          <div
            className="timeline-resize-handle mt-3"
            onMouseDown={handleTimelineResizeStart}
          >
            <div className="timeline-resize-handle__grip" />
          </div>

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

          {/* Progress loading indicators */}
          <div className="flex items-center gap-2 px-1">
            {metadataStatus === "loading" && (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[10px] font-medium text-amber-400">
                <span className="h-2 w-2 animate-pulse rounded-full bg-amber-400" />
                Loading video...
              </span>
            )}
            {waveformStatus === "loading" && (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-lime-500/30 bg-lime-500/10 px-2 py-0.5 text-[10px] font-medium text-lime-400">
                <span className="h-2 w-2 animate-pulse rounded-full bg-lime-400" />
                Generating waveform...
              </span>
            )}
            {waveformStatus === "ready" && (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-lime-500/20 bg-lime-500/5 px-2 py-0.5 text-[10px] font-medium text-lime-400/70">
                <CheckmarkCircle02Icon className="h-2.5 w-2.5" />
                Waveform ready
              </span>
            )}
            {metadataStatus === "ready" && (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/20 bg-amber-500/5 px-2 py-0.5 text-[10px] font-medium text-amber-400/70">
                <CheckmarkCircle02Icon className="h-2.5 w-2.5" />
                Metadata ready
              </span>
            )}
            {metadataStatus === "error" && (
              <span role="status" className="inline-flex items-center gap-1.5 rounded-full border border-red-500/30 bg-red-500/10 px-2 py-0.5 text-[10px] font-medium text-red-400">
                Video metadata unavailable — editor is still usable
              </span>
            )}
            {waveformStatus === "error" && (
              <span role="status" className="inline-flex items-center gap-1.5 rounded-full border border-red-500/30 bg-red-500/10 px-2 py-0.5 text-[10px] font-medium text-red-400">
                Waveform unavailable — editor is still usable
              </span>
            )}
          </div>

          {/* Timeline — editor-timeline-zone restores normal cursor here */}
          <div
              ref={timelineSurfaceRef}
              className="timeline-surface flex flex-col gap-2 shrink-0 cursor-auto editor-timeline-zone"
              onPointerDown={() => setIsFocusMode(false)}
              data-auto-height={timelineHeightOverride == null ? "true" : undefined}
              style={{
              height: timelineHeightOverride != null ? `${timelineHeightOverride}px` : "auto",
              minHeight: `${autoTimelineHeight}px`,
              maxHeight: timelineHeightOverride != null ? `${timelineHeightOverride}px` : "none",
              flexShrink: 0,
              padding: "12px 16px 14px",
              transition:
                timelineHeightOverride != null ? "none" : "height 300ms cubic-bezier(0.22,1,0.36,1), min-height 300ms cubic-bezier(0.22,1,0.36,1), max-height 300ms cubic-bezier(0.22,1,0.36,1), flex 300ms cubic-bezier(0.22,1,0.36,1)",
            }}
          >
            <div
              className="flex items-center justify-between gap-3 rounded-2xl px-3 py-2"
              style={{
                background: "var(--panel-bg)",
                border: "1px solid var(--border-color)",
              }}
            >
              <div className="flex items-center gap-3 min-w-0">
                <button
                  onClick={togglePlay}
                  className={cn(
                    "flex h-9 w-9 items-center justify-center rounded-xl border transition-colors",
                    isDark ? "text-foreground hover:bg-secondary/5" : "text-black hover:bg-background/5"
                  )}
                  style={{
                    background: "var(--bg-secondary)",
                    borderColor: "var(--border-color)",
                  }}
                  title={isPlaying ? "Pause" : "Play"}
                >
                  {isPlaying ? <PauseIcon className="h-4 w-4" /> : <PlayIcon className="h-4 w-4 fill-current" />}
                </button>
                <div className="min-w-0">
                  <div className={cn("text-[10px] uppercase tracking-[0.18em]", isDark ? "text-foreground/50" : "text-black/35")}>Timeline</div>
                  <div className={cn("mt-1 font-mono text-sm tabular-nums", isDark ? "text-foreground/82" : "text-black/74")}>
                    {formatTime(currentTime)} / {videoDuration > 0 ? formatTime(timelineDuration) : "--:--"}
                  </div>
                </div>
              </div>

              {(trimStart > 0 || trimEnd < 100) && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-8 rounded-xl px-3 text-[11px]"
                  onClick={() => { setTrimStart(0); setTrimEnd(100); }}
                >
                  Reset
                </Button>
              )}
            </div>

            {/* Time ruler */}
            <div className="hidden grid grid-cols-5 gap-2 px-0.5 text-[10px] font-mono">
              {[
                { label: "Start", value: "00:00" },
                { label: "25%", value: videoDuration > 0 ? formatTime(timelineDuration / 4) : "00:15" },
                { label: "Now", value: formatTime(currentTime), active: true },
                { label: "75%", value: videoDuration > 0 ? formatTime((timelineDuration * 3) / 4) : "00:45" },
                { label: "End", value: videoDuration > 0 ? formatTime(timelineDuration) : "01:00" },
              ].map((marker) => (
                <div key={marker.label} className={cn("rounded-xl px-2 py-1.5", marker.active ? (isDark ? "bg-primary/12 text-primary" : "bg-primary/10 text-primary") : "")}>
                  <div className={cn("uppercase tracking-[0.16em]", marker.active ? "text-current/70" : isDark ? "text-foreground/28" : "text-black/28")}>{marker.label}</div>
                  <div className={cn("mt-0.5 tabular-nums", marker.active ? "font-semibold text-current" : isDark ? "text-foreground/60" : "text-black/58")}>{marker.value}</div>
                </div>
              ))}
            </div>


            <div
              className={cn(
                "rounded-xl border p-1.5 flex min-h-0",
                timelineHeightOverride != null && "flex-1"
              )}
              style={{
                borderColor: "var(--border-color)",
                background: "var(--timeline-shell-bg)",
              }}
            >
              <TimelineEditor
                timeline={timelineState}
                markers={[...timelineMarkers, ...sourceChangeMarkers]}
                waveform={waveform}
                silenceRanges={silenceRanges}
                frameRate={frameRate}
                isPlaying={isPlaying}
                audioMuted={isAudioMuted}
                onToggleAudioMute={toggleAudioMute}
                onTrimStartAtPlayhead={() =>
                  setTrimStart(timeToPercent(currentTime, timelineDuration))
                }
                onTrimEndAtPlayhead={() =>
                  setTrimEnd(timeToPercent(currentTime, timelineDuration))
                }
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
        </div>
      </div>
    </div>
    <ContextMenu />
  </DndProvider>
  );
};

export default Editor;


