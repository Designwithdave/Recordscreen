import {
  LEGACY_RECTANGLE_ROUNDNESS,
  normalizeCameraStyle,
  styledBubble,
  type CameraStyle,
} from "@/lib/cameraStyle";
import {
  LAYOUT_TRANSITION_SECS,
  blendLayoutFrames,
  computeLayoutFrame,
  deleteLayoutSegment,
  ensureLayoutSegments,
  findLayoutSegmentIndexAt,
  isPlainOverlay,
  layoutCutoutAmount,
  layoutFadeEase,
  layoutFrameFor,
  layoutMotionEase,
  moveLayoutBoundary,
  normalizeLayoutSegments,
  resolveCameraLayoutAtTime,
  setLayoutSegmentKind,
  splitLayoutSegmentAt,
  type CameraLayoutSegment,
  type LayoutFrame,
} from "@/lib/cameraLayouts";
import React, {
  useState,
  useRef,
  useCallback,
  useEffect,
  useMemo,
} from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router-dom";
import { Redo02Icon, Undo02Icon } from "hugeicons-react";
import { Button } from "@/components/ui/button";
import { loadRecordingSessionFromDisk, type RecordingMediaRef } from "@/lib/recordingMedia";
import { joinClipEdits } from "@/lib/joinedRecording";
import { clearReturnToEditor, rememberReturnToEditor } from "@/hooks/useReturnToEditor";
import { useEditorSessionStore } from "@/state/editorSession";
import JoinRecordingsDialog, { type JoinCandidate } from "./JoinRecordingsDialog";
import { GitMergeIcon } from "hugeicons-react";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { InspectorPanel } from "./inspector/InspectorPanel";
import type { CursorZoomProfile, SectionControls } from "./inspector/types";
import {
  ComputerIcon,
  MagicWand01Icon,
  ArrowDown01Icon,
  PlayIcon,
  PauseIcon,
  Camera01Icon,
  Alert02Icon,
  CancelCircleIcon,
  Loading01Icon,
  Film01Icon,
  Copy01Icon,
  PlusSignIcon,
  Cancel01Icon,
  MoreHorizontalCircle01Icon,
  Video01Icon,
  Folder01Icon,
  Delete02Icon,
  Upload01Icon,
  Clock01Icon,
  CheckmarkCircle02Icon,
  RotateLeft01Icon,
  SparklesIcon,
  MusicNote01Icon,
} from "./editorIcons";
import { cn } from "@/lib/utils";
import { safeSeek, timeToPercent, percentToTime, clamp } from "@/lib/timeUtils";
import { Z_INDEX } from "@/lib/zIndex";
import {
  CARD_PAN_ZOOM_LOCKED,
  normalizeCardPanZoom,
  type CardPanZoom,
} from "@/lib/cardPanZoom";
import type { Point, Transform } from "@/components/recorder/preview/panZoomMath";
import { PreviewCanvasPanZoom, type FramingReport } from "@/components/recorder/preview/PreviewCanvasPanZoom";
import { motion, AnimatePresence, useMotionValue, useSpring, useTransform, useReducedMotion } from "framer-motion";
import { useEventDrivenCursor } from "@/hooks/useEventDrivenCursor";
import { CursorDebugHUD } from "@/components/recorder/CursorDebugHUD";
import type { CursorEvent } from "@/lib/cursorEngine";
import { CursorDatasetAccessor } from "@/lib/cursorDataset";
import type { ZoomKeyframe } from "@/lib/zoomKeyframes";
import { evaluateZoomAtTime, generateZoomKeyframes } from "@/lib/zoomKeyframes";
import {
  buildSmartCameraTrack,
  DEFAULT_SMART_CAMERA,
  getPreviewBlurPx,
  normalizeSmartCamera,
  smartCameraOptionsFor,
  type SmartCameraSettings,
} from "@/lib/smartCamera";
import {
  buildRecommendationFromDataset,
  getAiProviderConfig,
  type AiZoomRecommendation,
} from "@/lib/aiZoomTuner";
import { ZoomKeyframeTimeline } from "./ZoomKeyframeTimeline";
import TimelineEditor, { type TimelineMarker } from "@/components/timeline/Timeline";
import { useClipThumbnails } from "@/components/timeline/ClipThumbnails";
import { TRACK_LAYOUT, RULER_HEIGHT } from "@/components/timeline/timelineCore";
import { getCaptureMode, getCaptureCapabilities, nativeBridge, type CaptureMode, type CaptureCapabilities } from "@/lib/nativeBridge";
import { getWaveformData } from "@/utils/getWaveform";
import {
  isExportRunning,
  logExportActivity,
  startExportActivity,
  subscribeToExportPause,
} from "@/lib/exportActivity";
import { detectSilence, type SilenceRange } from "@/utils/detectSilence";
import { reduceNoise, type NoiseReductionResult } from "@/utils/reduceNoise";
import { getSafeRatio } from "@/lib/ffmpegExport";
import type { CameraKeyframe } from "@/lib/cameraKeyframes";
import { useTheme, type ThemePreference } from "@/state/theme";
import {
  detectBestRatio,
  formatTime,
  getFiniteMediaDuration,
  getFiniteDurationHint,
  resolveInitialCameraKeyframes,
  getMaxTime,
  nearlyEqual,
  fitSizeWithinBounds,
  areZoomKeyframesEqual,
  areCameraKeyframesEqual,
  areTimelineStatesEqual,
  getCameraTimelineSource,
  getPreviewCameraSize,
  getCameraScaleFromPreviewSize,
  lerp,
} from "./editorUtils";
import WebcamVideo from "./WebcamVideo";
import CutoutCameraCanvas from "./CutoutCameraCanvas";
import SidebarSection from "./SidebarSection";
import SliderRow from "./SliderRow";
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
  DEFAULT_SCENE_CARD_PADDING_PX,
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
  cameraBubbleSize,
  cameraSceneLayout,
  cameraTravelRangeForZone,
  type CameraTravelRange,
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
import { interpolateReplayAtTime, legacyEventsToReplay } from "@/lib/cursorReplay";
import { getCursorImageSpec } from "@/lib/cursorImages";
import type { CursorType } from "@/lib/cursorSettings";
import { getCursorPack, type CursorSourceMode, type CursorPack } from "@/lib/cursorPack";
import {
  CURSOR_CARD_FRACTION,
  CURSOR_SHADOW,
  SPOTLIGHT_RADIUS_PX,
  SPOTLIGHT_OPACITY,
} from "@/lib/cursorSettings";
import type { CursorSettings } from "@/lib/cursorSettings";
import type { EditorFileActions } from "@/lib/editorFileActions";
import {
  DEFAULT_CAPTION_STYLE,
  getActiveCue,
  getCaptionLayout,
  CAPTION_FONT_FAMILY,
  normalizeCues,
  type CaptionCue,
  type CaptionStyle,
} from "@/lib/captions";
import { useCaptionGeneration } from "@/captions/useCaptionGeneration";
import { useAgentEditorBridge } from "@/agent/editorBridge";
import AgentButton from "@/agent/AgentButton";
import CaptionsPanel from "@/components/recorder/CaptionsPanel";

interface EditorProps {
  onBack: () => void;
  onExport: (payload?: {
    zoomKeyframes: ZoomKeyframe[];
    cameraKeyframes: CameraKeyframe[];
    timelineState: TimelineState;
    scene: EditorSceneConfig;
    cameraShape: "circle" | "rounded";
    /** Free float state � export must honour the same camera boundary. */
    cameraFreeFloat: boolean;
    /**
     * Free Pan & Zoom framing. The export re-renders from state and never reads
     * the preview DOM, so this descriptor is the only way the card's transform
     * can reach the compositor.
     */
    cardPanZoom: CardPanZoom;
    /** Smart camera render track (null when off); see src/lib/smartCamera.ts. */
    smartCameraTrack?: ZoomKeyframe[] | null;
    /** Blur fast smart-camera moves in the export. */
    zoomMotionBlur?: boolean;
    // Referenced rather than re-declared structurally: duplicating the shape here
    // meant every new CursorSettings field broke this callback signature.
    cursorSettings?: CursorSettings;
    cursorPackId?: string | null;
    cursorSourceMode?: CursorSourceMode;
  }) => void;
  recordedVideoUrl?: string | null;
  /** Pause editor playback and filmstrip work during an active export. */
  isExporting?: boolean;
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
  cursorDatasetPath?: string | null;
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
  /** Editor session id of the recording shown (route /editor/:videoId). */
  sessionId?: string | null;
  /** Where this recording lives on disk, saved into the project tab. */
  media?: RecordingMediaRef | null;
  /**
   * Switch to another recording's tab whose video differs from this one.
   * The page loads that recording (from memory or disk) and remounts the
   * editor for it. Resolves false if the recording couldn't be opened.
   */
  onOpenRecordingTab?: (target: {
    sessionId: string;
    media: RecordingMediaRef | null;
  }) => Promise<boolean>;
  /**
   * Called when the user updates camera keyframes (drag/resize in editor).
   * Parent should persist these for export.
   */
  onCameraKeyframesChange?: (keyframes: CameraKeyframe[]) => void;
  /** Pixel offset from top for the custom window header + menu bar. Default 0. */
  headerOffset?: number;
  editorActionsRef?: React.MutableRefObject<EditorFileActions | null>;
  /** Cursor source mode — system or theme */
  cursorSourceMode?: CursorSourceMode;
  /** Selected cursor pack ID when using theme mode */
  cursorPackId?: string | null;
  /** Initial cursor settings from recording preset */
  initialCursorSettings?: CursorSettings;
  /** Source segments from recording source switching */
  sourceSegments?: import("@/lib/timelineState").SourceSegment[];
  /** @deprecated Development-only fixture for visual editor review. */
  devDemoSample?: { name: string; duration: number; thumbnailUrl: string };
  /** @deprecated Development-only fixture for visual editor review. */
  devInitialTimelineState?: TimelineState | null;
  /** Development-only real audio peaks generated from the editor sample. */
  devInitialWaveform?: number[];
  /**
   * Cues transcribed live during the recording. May grow for a moment after
   * the editor opens while the last sentences finish transcribing.
   */
  liveCaptions?: CaptionCue[];
  /**
   * The captions this recording had when the editor last showed it (edits
   * included). Used when a tab is reopened; falls back to liveCaptions.
   */
  initialCaptions?: CaptionCue[];
  initialCaptionStyle?: CaptionStyle | null;
  /** Reports the editor's captions so export can burn them in. */
  onCaptionsChange?: (cues: CaptionCue[], style: CaptionStyle) => void;
  /** Camera layout lane as last left in this tab (source-video seconds). */
  initialCameraLayouts?: CameraLayoutSegment[];
  /** Reports the camera layout lane so export can render it. */
  onCameraLayoutsChange?: (segments: CameraLayoutSegment[]) => void;
  /** Camera Roundness / Mirror / Camera during zoom as last left in this tab. */
  initialCameraStyle?: CameraStyle | null;
  onCameraStyleChange?: (style: CameraStyle) => void;
}

export type WorkspaceMode = "appearance" | "audio" | "cursor" | "export" | "camera" | "webcam";
type InspectorGroup = {
  label: string;
  value: string;
};

const INSPECTOR_GROUPS: Record<WorkspaceMode, InspectorGroup[]> = {
  appearance: [
    { label: "Visual", value: "visual" },
    { label: "Frame", value: "frame" },
    { label: "Camera", value: "camera" },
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
  webcam: [
    { label: "Camera", value: "camera" },
  ],
  export: [
    { label: "Output", value: "output" },
    { label: "Quality", value: "quality" },
    { label: "Performance", value: "performance" },
  ],
};

const DEFAULT_INSPECTOR_GROUP: Record<WorkspaceMode, string> = {
  appearance: "visual",
  audio: "enhancement",
  cursor: "pointer",
  camera: "tracking",
  webcam: "camera",
  export: "output",
};

const DEFAULT_EXPANDED_INSPECTOR_SECTIONS: Record<WorkspaceMode, string[]> = {
  appearance: ["appearance-background", "appearance-frame"],
  audio: ["audio-enhancement"],
  cursor: ["cursor-pointer"],
  camera: ["camera-tracking"],
  webcam: ["webcam-camera"],
  export: ["export-output"],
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
  },  webcam: {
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
    speedScaleEnabled: boolean;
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
    /** Editor-selected cursor pack. Optional — absent in projects saved before the editor gained the picker. */
    cursorPackId?: string | null;
    /** Whether the cursor is composited from a pack or left as the system shape. */
    cursorSourceMode?: CursorSourceMode;
    /** Smart camera settings. Optional — absent in projects saved before it existed. */
    smartCamera?: SmartCameraSettings;
  };
  audio: {
    muted: boolean;
    noiseStrength: number;
    smoothing: number;
  };
  camera: {
    shape: "ellipse" | "rectangle";
    /** Layout lane. Optional: absent in older project files (= overlay). */
    layouts?: CameraLayoutSegment[];
    /** Roundness / mirror / during zoom. Absent in older files (= from shape). */
    style?: Partial<CameraStyle>;
  };
  /**
   * Free Pan & Zoom framing for the screen-recording card.
   *
   * Persisted because it is authored work, exactly like `zoomKeyframes` and
   * `cameraKeyframes` — losing it on save/reopen would silently discard the
   * shot the user framed. Optional so project files written before this feature
   * still load; `applyRecordingState` is the backwards-compat seam (see the
   * `??` fallbacks it uses for every other field).
   */
  cardPanZoom?: CardPanZoom;
  /**
   * Edge policy that produced `cardPanZoom`. Persisted with it because changing
   * it changes where the card may sit: reloading under the other policy would
   * silently re-frame (or un-frame) the shot the user composed.
   */
  cardEdgeMode?: "contain" | "bleed";
  /** Caption cues (source-video seconds). Optional: absent in older project files. */
  captions?: CaptionCue[];
  captionStyle?: CaptionStyle;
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
  cursorDatasetPath?: string | null;
  createdAt: string;
  updatedAt: string;
  state?: RecordingWorkspaceState;
  /** Editor session showing this recording's video (one per recording). */
  sessionId?: string | null;
  /** Recording files on disk, so the tab can be reopened later. */
  media?: RecordingMediaRef | null;
}

interface EditorProject {
  id: string;
  name: string;
  filePath?: string | null;
  activeRecordingId: string;
  openTabs: string[];
  recordings: ProjectRecording[];
  recordingMode: "standard";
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
/** sessionStorage hand-off between editor instances when switching tabs. */
const TAB_SWITCH_KEY = "recordscreen.workspace.tabSwitch";

interface TabSwitchInfo {
  dirtyRecordingIds: string[];
  savedSnapshot: string;
}

function readTabSwitchInfo(): TabSwitchInfo | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(TAB_SWITCH_KEY);
    return raw ? (JSON.parse(raw) as TabSwitchInfo) : null;
  } catch {
    return null;
  }
}

/** Points a saved timeline at this session's (fresh) media URLs. */
function retargetTimelineSources(
  timeline: TimelineState,
  screenUrl: string | null | undefined,
  cameraUrl: string | null | undefined
): TimelineState {
  return {
    ...timeline,
    clips: timeline.clips.map((clip) => {
      if (clip.type === "video" && screenUrl) return { ...clip, src: screenUrl };
      if (clip.type === "camera" && cameraUrl) return { ...clip, src: cameraUrl };
      return clip;
    }),
  };
}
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

/**
 * How much the card surface is magnified on screen, as seen by the pointer.
 *
 * `canvasRef` is the card's inner surface. Its rendered size comes from its
 * ancestors' transforms, which now include Free Pan & Zoom's
 * `translate/scale`, focus mode's `scale(1.01)` on `.preview-stage`, and the
 * camera-motion transform written straight onto `canvasRef`. Pointer deltas are
 * in viewport pixels, so anything converting a drag into card-local units has to
 * divide by this.
 *
 * Measured from the DOM rather than read from `cardPanZoomRef` on purpose: the
 * point of asking the DOM is that it does not matter *which* ancestor is
 * scaling, or how many there are. Returns 1 when nothing is transformed (the
 * common case) and 0 when the element is not measurable, so callers can bail
 * rather than divide by zero.
 *
 * Read once per gesture, never per pointermove — it forces layout.
 */
function readCardSurfaceScale(element: HTMLElement | null): number {
  if (!element) return 0;
  const layoutWidth = element.offsetWidth;
  if (!(layoutWidth > 0)) return 0;
  const renderedWidth = element.getBoundingClientRect().width;
  if (!(renderedWidth > 0)) return 1;
  const scale = renderedWidth / layoutWidth;
  return Number.isFinite(scale) && scale > 0 ? scale : 1;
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
    recordingMode: "standard",
    workspace,
  };
}

function createInitialProject(recordedVideoUrl?: string | null): EditorProject {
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
    recordingMode: "standard",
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
  isExporting = false,
  recordedBlob,
  cameraVideoUrl,
  webcamStream,
  mouseEvents = [],
  screenTrack,
  cursorDataset: inputCursorDataset,
  cursorDatasetPath = null,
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
  editorActionsRef,
  cursorSourceMode,
  cursorPackId,
  initialCursorSettings,
  sourceSegments = [],
  devDemoSample,
  devInitialTimelineState,
  devInitialWaveform,
  sessionId = null,
  media = null,
  onOpenRecordingTab,
  liveCaptions,
  initialCaptions,
  initialCaptionStyle,
  onCaptionsChange,
  initialCameraLayouts,
  onCameraLayoutsChange,
  initialCameraStyle,
  onCameraStyleChange,
}: EditorProps) => {
  const navigate = useNavigate();
  // Resolve effective capture mode — prop takes precedence, then infer from isNative/env
  const captureMode = captureModeFromProps ?? getCaptureMode();
  // Resolve full capabilities from the single source of truth
  const capabilities = getCaptureCapabilities();
  const isBrowserFallback = capabilities.mode === "browser_fallback";
  const [loadedCursorDataset, setLoadedCursorDataset] = useState<CursorDatasetAccessor | null>(null);
  const cursorDataset = inputCursorDataset ?? loadedCursorDataset;
  // Resolve the effective cursor events:
  // Prefer the native dataset's legacy events when available (higher quality, DPI-accurate)
  const effectiveMouseEvents = useMemo(
    () => (cursorDataset ? cursorDataset.toLegacyEvents() : mouseEvents),
    [cursorDataset, mouseEvents]
  );
  const cursorDatasetDuration = getFiniteDurationHint(cursorDataset?.duration);
  const { themePreference, setThemePreference, resolvedTheme } = useTheme();
  const prefersReducedMotion = useReducedMotion();
  const isDevDemo = import.meta.env.DEV && !!devDemoSample;
  const recoveredProjectRef = useRef<EditorProject | null>(null);
  const [project, setProject] = useState<EditorProject>(() => {
    if (import.meta.env.DEV && devDemoSample) {
      const demoProject = createInitialProject(recordedVideoUrl);
      return {
        ...demoProject,
        name: "Untitled project",
        recordings: demoProject.recordings.map((recording) => ({
          ...recording,
          name: devDemoSample.name,
          duration: devDemoSample.duration,
          thumbnailUrl: devDemoSample.thumbnailUrl,
        })),
      };
    }
    const storedProject = readStoredProject(PROJECT_STORAGE_KEY);
    const storedAutosave = readStoredProject(PROJECT_AUTOSAVE_KEY);
    const hadOpenSession =
      typeof window !== "undefined" &&
      window.localStorage.getItem(PROJECT_OPEN_FLAG_KEY) === "true";

    // Switching tabs remounts the editor for another recording: reuse the
    // project the previous editor just stored (no crash-recovery prompt).
    if (storedProject && readTabSwitchInfo()) {
      return storedProject;
    }

    if (hadOpenSession && storedAutosave) {
      recoveredProjectRef.current = storedAutosave;
      const resolved = storedProject ?? storedAutosave;
      return resolved;
    }

    const resolved = storedProject ?? createInitialProject(recordedVideoUrl);
    return resolved;
  });
  const [showRecoveryPrompt, setShowRecoveryPrompt] = useState(
    () => !isDevDemo && recoveredProjectRef.current !== null
  );
  const [activeRecordingId, setActiveRecordingId] = useState(
    () => project.activeRecordingId
  );
  const persistedCursorDatasetPath = cursorDatasetPath ??
    project.recordings.find((recording) => recording.id === activeRecordingId)?.cursorDatasetPath ?? null;
  useEffect(() => {
    if (inputCursorDataset || !persistedCursorDatasetPath || !isNative) return;
    let cancelled = false;
    void nativeBridge.loadDataset(persistedCursorDatasetPath).then((raw) => {
      if (!cancelled && raw) setLoadedCursorDataset(new CursorDatasetAccessor(raw));
    }).catch(() => {
      if (!cancelled) setLoadedCursorDataset(null);
    });
    return () => { cancelled = true; };
  }, [inputCursorDataset, isNative, persistedCursorDatasetPath]);
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(
    project.updatedAt ?? null
  );
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(isDevDemo);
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
  const [libraryPanelTab, setLibraryPanelTab] = useState<
    "media" | "projects" | "inspector"
  >("media");
  const [draggingTabId, setDraggingTabId] = useState<string | null>(null);
  /** Tab waiting for "save before closing?" */
  const [closeTabPromptId, setCloseTabPromptId] = useState<string | null>(null);
  /** Join recordings dialog */
  const [joinDialogOpen, setJoinDialogOpen] = useState(false);
  const [joinBusy, setJoinBusy] = useState(false);
  const [joinProgress, setJoinProgress] = useState(0);
  const [joinError, setJoinError] = useState<string | null>(null);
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
  const activeRecordingFilmstrip = useClipThumbnails(
    activeRecording?.videoUrl ?? recordedVideoUrl ?? undefined,
    0,
    activeRecording?.duration ?? 0,
    900,
    isExporting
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
    isDevDemo ? "neutral" : DEFAULT_SCENE_BACKGROUND_ID
  );
  const [backgroundMode, setBackgroundMode] = useState<BackgroundMode>("color");
  const [customBackgroundFill, setCustomBackgroundFill] = useState<SceneBackgroundFill | null>(
    isDevDemo ? { kind: "solid", color: "#F4E9D8" } : null
  );
  const [gradientType, setGradientType] = useState<GradientType>("linear");
  const [shaderKind, setShaderKind] = useState<ShaderKind>("linewaves");
  const [shaderConfigState, setShaderConfigState] = useState<ShaderConfig>({ ...DEFAULT_SHADER_CONFIG });
  const [backgroundEffects, setBackgroundEffects] = useState<BackgroundEffects>({ ...DEFAULT_EFFECTS });
  const [cardShadowConfig, setCardShadowConfig] = useState<CardShadowConfig>({ ...CARD_SHADOW_PRESETS.medium, presetId: "medium" });
  const [glassConfig, setGlassConfig] = useState<GlassLayerConfig>({ ...DEFAULT_GLASS });
  const [animationConfig, setAnimationConfig] = useState<BackgroundAnimationConfig>({ ...DEFAULT_ANIMATION });

  const [borderRadius, setBorderRadius] = useState([isDevDemo ? 14 : 12]);
  const [shadow, setShadow] = useState([60]);
  const [cardPaddingPx, setCardPaddingPx] = useState(isDevDemo ? 60 : DEFAULT_SCENE_CARD_PADDING_PX);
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
        shadow[0] ?? 0,
        cardPaddingPx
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
    [backgroundId, borderRadius, shadow, cardPaddingPx, resolvedTheme, effectiveBackgroundFill, backgroundMode, gradientType, shaderKind, shaderConfigState, backgroundEffects, cardShadowConfig, glassConfig, animationConfig]
  );
  const previewCardShadow = useMemo(
    () => getSceneCardShadow(sceneConfig.shadowStrength).previewBoxShadow,
    [sceneConfig.shadowStrength]
  );
  const compositionBackgroundStyle = useMemo(() => ({
    position: "absolute" as const,
    inset: 0 as const,
    zIndex: 0,
    background: backgroundFillToCss(sceneConfig.backgroundFill),
    filter: effectsToCssFilter(sceneConfig.effects),
    ...(sceneConfig.animation.enabled && sceneConfig.animation.kind === "gradient-shift" && sceneConfig.backgroundFill.kind !== "solid" ? {
      backgroundSize: "200% 200%",
      animation: `gradient-shift-bg ${Math.max(1, 110 - sceneConfig.animation.speed)}s ease-in-out infinite alternate`,
    } : {}),
  }), [sceneConfig.backgroundFill, sceneConfig.effects, sceneConfig.animation.enabled, sceneConfig.animation.kind, sceneConfig.animation.speed, sceneConfig.backgroundFill.kind]);
  // Smart Zoom is ALWAYS off in browser fallback — capabilities gate this feature.
  // The setter below enforces this invariant so no code path can accidentally
  // re-enable zoom when running without native Windows telemetry.
  const [autoZoomRaw, setAutoZoomRaw] = useState(!isBrowserFallback);
  const autoZoom = isBrowserFallback ? false : autoZoomRaw;
  const setAutoZoom = (val: boolean) => {
    if (isBrowserFallback) return; // hard lock — unsupported in this mode
    setAutoZoomRaw(val);
  };
  const [cursorSize, setCursorSize] = useState([100]);
  // Custom cursor & click effect toggles — default ON in native mode where the
  // system cursor is suppressed from the captured stream; OFF in browser fallback.
  const [useCustomCursor, setUseCustomCursor] = useState(
    capabilities.supportsCursorReplacement && !isBrowserFallback
  );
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
  const [cursorSpeedScaleEnabled, setCursorSpeedScaleEnabled] = useState(false);
  // Keep the legacy project-state names as aliases, but use one source of truth
  // for preview, recording, and export smoothing.
  const smoothCursor = cursorSmoothMotionEnabled;
  const setSmoothCursor = setCursorSmoothMotionEnabled;
  const [cursorSmoothingStrength, setCursorSmoothingStrength] = useState(50);
  const [cursorSmoothingAlgorithm, setCursorSmoothingAlgorithm] = useState<"catmull-rom" | "bezier" | "kalman" | "mass-spring">("catmull-rom");
  const [cursorVelocityAwareness, setCursorVelocityAwareness] = useState(80);
  const [cursorMaxLagPixels, setCursorMaxLagPixels] = useState(20);
  const [cursorShowTrail, setCursorShowTrail] = useState(false);
  const [cursorStyle, setCursorStyle] = useState<"default" | "dot" | "ring" | "custom-svg">("default");
  const [cursorColor, setCursorColor] = useState("#ffffff");
  const [cursorAccentColor, setCursorAccentColor] = useState("#fbbf24");

  // AI Zoom Tuner state
  const [isAiTuneLoading, setIsAiTuneLoading] = useState(false);
  const [aiTuneMessage, setAiTuneMessage] = useState<string | null>(null);

  // Smart camera: spring-driven follow cam + motion blur over the zoom lane.
  const [smartCamera, setSmartCamera] = useState<SmartCameraSettings>(DEFAULT_SMART_CAMERA);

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
      setCursorSpeedScaleEnabled(initialCursorSettings.speedScaleEnabled ?? false);
      if (initialCursorSettings.smoothingStrength !== undefined) {
        setCursorSmoothingStrength(initialCursorSettings.smoothingStrength);
      }
      if (initialCursorSettings.smoothingAlgorithm) setCursorSmoothingAlgorithm(initialCursorSettings.smoothingAlgorithm);
      if (initialCursorSettings.smoothingVelocityAwareness !== undefined) setCursorVelocityAwareness(initialCursorSettings.smoothingVelocityAwareness * 100);
      if (initialCursorSettings.smoothingMaxLagPixels !== undefined) setCursorMaxLagPixels(initialCursorSettings.smoothingMaxLagPixels);
      if (initialCursorSettings.showTrail !== undefined) setCursorShowTrail(initialCursorSettings.showTrail);
      if (initialCursorSettings.cursorStyle !== undefined) setCursorStyle(initialCursorSettings.cursorStyle);
      if (initialCursorSettings.cursorColor !== undefined) setCursorColor(initialCursorSettings.cursorColor);
      if (initialCursorSettings.accentColor !== undefined) setCursorAccentColor(initialCursorSettings.accentColor);
    }
  }, [initialCursorSettings]);

  // Sync legacy cursorSize with cursorScale for editor preview overlay
  useEffect(() => {
    setCursorSize([Math.round((cursorScale[0] ?? 1) * 100)]);
  }, [cursorScale]);

  // Webcam face cam state
  const [webcamShape, setWebcamShapeState] = useState<"ellipse" | "rectangle">(() =>
    initialCameraStyle && initialCameraStyle.roundness < 0.999 ? "rectangle" : "ellipse"
  );
  /**
   * Camera style, like Screen Studio's Camera panel: Roundness (square →
   * circle), Mirror camera, and Camera during zoom (shrink while zoomed in).
   * Whole-video settings. `webcamShape` is kept for older code paths and
   * project files; it follows roundness (circle only at full roundness).
   */
  const [cameraStyle, setCameraStyleState] = useState<CameraStyle>(() =>
    normalizeCameraStyle(initialCameraStyle, "ellipse")
  );
  const setCameraStyle = useCallback((patch: Partial<CameraStyle>) => {
    setCameraStyleState((prev) => {
      const next = normalizeCameraStyle({ ...prev, ...patch });
      setWebcamShapeState(next.roundness >= 0.999 ? "ellipse" : "rectangle");
      return next;
    });
  }, []);
  /** Old Circle / Rectangle control: maps onto roundness. */
  const setWebcamShape = useCallback((shape: "ellipse" | "rectangle") => {
    setWebcamShapeState(shape);
    setCameraStyleState((prev) => ({
      ...prev,
      roundness: shape === "ellipse" ? 1 : LEGACY_RECTANGLE_ROUNDNESS,
    }));
  }, []);
  const onCameraStyleChangeRef = useRef(onCameraStyleChange);
  onCameraStyleChangeRef.current = onCameraStyleChange;
  useEffect(() => {
    onCameraStyleChangeRef.current?.(cameraStyle);
  }, [cameraStyle]);
  /**
   * Free float: lets the facecam bubble leave the cover card and travel across
   * the whole preview zone.
   *
   *   false (Restricted) � bubble stays a child of the cover card, so the card's
   *                        `overflow: hidden` + `clip-path` keep clipping it and
   *                        the drag clamps to the card. Existing behaviour.
   *   true  (Free)       � bubble is portalled to <body> with `position: fixed`
   *                        and a high z-index, so no ancestor can clip it, and the
   *                        drag clamps to the preview zone instead.
   */
  const [isFreeFloatEnabled, setIsFreeFloatEnabled] = useState(false);

  /**
   * Free Pan & Zoom: releases the screen-recording card from its cover so it
   * can be dragged and scaled anywhere across the scene.
   *
   *   false (Cover) — the card *is* the cover box: pinned, unclipped beyond the
   *                   cover's rounded rect, zoom disabled. Existing behaviour.
   *   true  (Free)  — the card scales and translates against the whole scene,
   *                   clipped only by `.composition`. The card, its shadow, the
   *                   restricted facecam bubble and the cursor all move as one
   *                   unit, which is exactly the group the export compositor
   *                   wraps in `applyCardTransform`.
   *
   * Mutually independent of `isFreeFloatEnabled` above: that flag moves the
   * facecam bubble within the scene, this one moves the card. They compose, and
   * a free-floating bubble deliberately does NOT ride the card transform
   * because it is authored in scene coordinates.
   */
  const [isFreePanZoomEnabled, setIsFreePanZoomEnabled] = useState(false);
  const [coverZoom, setCoverZoom] = useState(1);
  /**
   * Edge policy for Free Pan & Zoom.
   *
   * Defaults to "bleed", because the whole point of the mode is that the
   * recording is NOT trapped. Under "contain" a card that fits the scene is held
   * fully inside it — and since the card is contain-fitted to ~94% of the scene,
   * that leaves roughly 3% of travel in each direction. It reads as a wall.
   *
   * "bleed" lets the card crop against the scene edge at any zoom, so it travels
   * until only `keepVisible` (48px) remains on screen.
   *
   * The scene is still the hard boundary under both: it is 1:1 with the exported
   * canvas, so anything past it is cropped away on export and could not be
   * recovered. Only how much of the card must stay visible changes.
   */
  const [cardEdgeMode, setCardEdgeMode] = useState<"contain" | "bleed">(
    "bleed",
  );
  /**
   * The live card transform, read by every `onExport` site.
   *
   * The export pipeline never reads the preview DOM — both renderers re-render
   * the composition from state — so this ref is the only channel the framing
   * has to travel through. A ref rather than state because it changes on every
   * frame of a drag and nothing should re-render for it.
   */
  const cardPanZoomRef = useRef<CardPanZoom>(CARD_PAN_ZOOM_LOCKED);
  /**
   * The framing to hand the preview layer when a project is opened.
   *
   * A fresh object literal per restore is the whole mechanism — the component
   * treats identity as "apply this", so a stable reference here means it never
   * fires during normal editing. It also doubles as the export payload, which is
   * why it is state rather than only a ref: `cardPanZoomRef` alone would keep the
   * live drag value and could not carry a restored one.
   */
  const [restoredCardTransform, setRestoredCardTransform] =
    useState<{ zoomLevel: number; position: Point } | null>(null);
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
  /**
   * Measured size of the preview viewport — the `.composition` box, reported by
   * `PreviewCanvasPanZoom`, which already owns a ResizeObserver on it.
   *
   * This replaces the old `frameRef` measurement. `frameRef` was the padded
   * frame (`inset: cardPaddingPx` inside `.composition`), so the frame box is
   * the stage minus that padding — arithmetically identical to the measured
   * rect, and one fewer observer.
   */
  const [previewStageSize, setPreviewStageSize] = useState({
    width: 0,
    height: 0,
  });
  const previewCardAspectRatio = useMemo(() => {
    if (isFinite(videoNativeRatio) && videoNativeRatio > 0) {
      return videoNativeRatio;
    }

    return 16 / 9;
  }, [videoNativeRatio]);
  /** The padded frame the cover box is contain-fitted into. */
  const previewFrameSize = useMemo(() => {
    const inset = sceneConfig.cardPaddingPx * 2;
    return {
      width: Math.max(0, previewStageSize.width - inset),
      height: Math.max(0, previewStageSize.height - inset),
    };
  }, [previewStageSize.width, previewStageSize.height, sceneConfig.cardPaddingPx]);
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
    if (import.meta.env.DEV && devInitialTimelineState) return devInitialTimelineState;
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
  const setTimelineIfChanged = useCallback((next: TimelineState) => {
    setEditorTimelineState((prev) => areTimelineStatesEqual(prev, next) ? prev : next);
  }, []);
  const timelineSyncRef = useRef({
    recordedVideoUrl,
    cameraTimelineSource,
    videoDuration: 0,
    cursorDatasetDuration,
    zoomKeyframes: externalKeyframes,
    cameraKeyframes: resolvedInitialCameraKeyframes,
  });

  // Refs for video + canvas — used by the cursor engine
  // `frameRef` used to live here. It measured the padded frame the card sat in;
  // the card is now positioned by `PreviewCanvasPanZoom`, which reports the
  // viewport size itself. See `previewStageSize`.
  const videoRef = useRef<HTMLVideoElement>(null);
  const bgVideoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const compositionRef = useRef<HTMLDivElement>(null);
  const [previewControlsTarget, setPreviewControlsTarget] = useState<HTMLDivElement | null>(null);

  // ── Webcam snap-to-corner logic ────────────────────────────────────────────
  // Sync drag size with sidebar slider (does NOT reposition — keeps current free position)
  // Snap to the selected corner preset ONLY when the user explicitly changes the preset
  // (webcamPos or webcamShape). Resizing from slider does NOT trigger a snap.
  // ── Separate Audio track ────────────────────────────────────────────────────
  const audioRef = useRef<HTMLAudioElement>(null);
  const [isAudioMuted, setIsAudioMuted] = useState(false);

  useEffect(() => subscribeToExportPause(() => {
    logExportActivity("EDITOR MEDIA PAUSE REQUESTED");
    videoRef.current?.pause();
    bgVideoRef.current?.pause();
    audioRef.current?.pause();
  }), []);

  useEffect(() => {
    if (!isExporting) return;
    logExportActivity("EDITOR MEDIA PAUSE REQUESTED");
    videoRef.current?.pause();
    bgVideoRef.current?.pause();
    audioRef.current?.pause();
  }, [isExporting]);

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
  const [waveform, setWaveform] = useState<number[]>(() =>
    import.meta.env.DEV && devDemoSample ? devInitialWaveform ?? [] : []
  );
  const waveformCanvasRef = useRef<HTMLCanvasElement>(null);
  const waveformSizeRef = useRef({ w: 0, h: 0 });
  const waveformDrawTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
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
    if (isExporting || isExportRunning()) {
      logExportActivity("WAVEFORM EXTRACTION DEFERRED DURING EXPORT");
      return;
    }
    if (isDevDemo && devInitialWaveform?.length) {
      setWaveform(devInitialWaveform);
      setWaveformStatus("ready");
      logExportActivity("WAVEFORM USING PRECOMPUTED DATA", { samples: devInitialWaveform.length });
      return;
    }
    const source = recordedBlob ?? recordedVideoUrl;
    if (!source) return;
    let cancelled = false;
    const t0 = performance.now();
    setWaveformStatus("loading");
    const stopWaveformActivity = startExportActivity("waveform-extraction", {
      source: typeof source === "string" ? "video-url" : "recording-blob",
    });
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
    }).finally(() => {
      stopWaveformActivity();
    });
    return () => { cancelled = true; };
  }, [devDemoSample, devInitialWaveform, isDevDemo, isExporting, recordedBlob, recordedVideoUrl]);

  // Track canvas dimensions via ResizeObserver to avoid layout thrashing
  // from repeated offsetWidth/offsetHeight reads during waveform draw.
  useEffect(() => {
    const canvas = waveformCanvasRef.current;
    if (!canvas) return;
    const observer = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect) {
        waveformSizeRef.current = { w: Math.round(rect.width), h: Math.round(rect.height) };
      }
      // Debounce redraw on resize
      if (waveformDrawTimeoutRef.current) clearTimeout(waveformDrawTimeoutRef.current);
      waveformDrawTimeoutRef.current = setTimeout(() => {
        const c = waveformCanvasRef.current;
        if (!c || waveform.length === 0) return;
        const ctx = c.getContext("2d");
        if (!ctx) return;
        const dpr = window.devicePixelRatio || 1;
        const { w, h } = waveformSizeRef.current;
        if (!w || !h) return;
        c.width = Math.floor(w * dpr);
        c.height = Math.floor(h * dpr);
        ctx.scale(dpr, dpr);
        ctx.clearRect(0, 0, w, h);
        const barW = w / waveform.length;
        const midY = h / 2;
        waveform.forEach((value, i) => {
          const x = i * barW;
          const halfBar = Math.max(1, value * midY);
          const grad = ctx.createLinearGradient(0, midY - halfBar, 0, midY + halfBar);
          grad.addColorStop(0, "rgba(163,230,53,0.9)");
          grad.addColorStop(0.5, "rgba(132,204,22,0.95)");
          grad.addColorStop(1, "rgba(163,230,53,0.9)");
          ctx.fillStyle = grad;
          ctx.beginPath();
          if (ctx.roundRect) {
            ctx.roundRect(x, midY - halfBar, Math.max(1, barW - 0.5), halfBar * 2, 1);
          } else {
            ctx.rect(x, midY - halfBar, Math.max(1, barW - 0.5), halfBar * 2);
          }
          ctx.fill();
        });
      }, 60);
    });
    observer.observe(canvas);
    return () => {
      observer.disconnect();
      if (waveformDrawTimeoutRef.current) clearTimeout(waveformDrawTimeoutRef.current);
    };
  }, [waveform]);

  // Redraw on waveform data change using stored dimensions (avoids layout thrash)
  useEffect(() => {
    const canvas = waveformCanvasRef.current;
    if (!canvas || waveform.length === 0) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const dpr = window.devicePixelRatio || 1;
    // Fall back to offsetWidth only if ResizeObserver hasn't fired yet
    let { w, h } = waveformSizeRef.current;
    if (!w || !h) {
      w = canvas.offsetWidth;
      h = canvas.offsetHeight;
      waveformSizeRef.current = { w, h };
    }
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
      const grad = ctx.createLinearGradient(0, midY - halfBar, 0, midY + halfBar);
      grad.addColorStop(0, "rgba(163,230,53,0.9)");
      grad.addColorStop(0.5, "rgba(132,204,22,0.95)");
      grad.addColorStop(1, "rgba(163,230,53,0.9)");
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
  useEffect(() => {
    if (!isDevDemo || !devInitialTimelineState || metadataStatus !== "ready") return;
    const video = videoRef.current;
    if (!video || Math.abs(video.currentTime - currentTime) < 0.05) return;
    video.currentTime = devInitialTimelineState.currentTime;
  }, [currentTime, devInitialTimelineState, isDevDemo, metadataStatus]);

  const timelineDuration = editorTimelineState.duration;
  const timelineMarkers = useMemo<TimelineMarker[]>(() => {
    const markers: TimelineMarker[] = [];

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
  }, [autoZoom, effectiveMouseEvents, timelineDuration, zoomMarkers]);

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
  /**
   * Smart camera track: the zoom lane re-shot by a spring-driven camera that
   * centres the action and follows the cursor while zoomed. Derived render data
   * only — the lane itself (`editableKeyframes`) is never rewritten. Preview and
   * export both render this exact array, so they move identically.
   */
  const smartCameraTrack = useMemo(() => {
    if (!smartCamera.enabled || !autoZoom || editableKeyframes.length === 0) return null;
    const duration = getFiniteDurationHint(videoDuration) || getFiniteDurationHint(timelineDuration);
    return buildSmartCameraTrack(editableKeyframes, effectiveMouseEvents ?? [], duration, smartCameraOptionsFor(smartCamera));
  }, [smartCamera.enabled, smartCamera.speed, autoZoom, editableKeyframes, effectiveMouseEvents, videoDuration, timelineDuration]);
  const smartExportRef = useRef<{ track: ZoomKeyframe[] | null; motionBlur: boolean }>({ track: null, motionBlur: false });
  smartExportRef.current = { track: smartCameraTrack, motionBlur: smartCamera.motionBlur };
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

  // â”€â”€ Free float â€” dynamic drag boundary plumbing â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  /**
   * Scene geometry, derived entirely from state the editor already tracks Ã¢ see
   * `cameraSceneLayout`. `previewStageSize` is the viewport `PreviewCanvasPanZoom`
   * reports, `previewFrameSize` is that minus the scene padding, and
   * `previewCardSize` is the contain-fit result, so no `getBoundingClientRect`,
   * ResizeObserver or scroll/resize listener is involved *here*.
   */
  const cameraScene = useMemo(
    () =>
      cameraSceneLayout(
        previewFrameSize.width,
        previewFrameSize.height,
        previewCardSize.width,
        previewCardSize.height,
        sceneConfig.cardPaddingPx
      ),
    [
      previewCardSize.height,
      previewCardSize.width,
      previewFrameSize.height,
      previewFrameSize.width,
      sceneConfig.cardPaddingPx,
    ]
  );

  /**
   * The bubble's allowed region, in the card-relative percentages the keyframes
   * are stored in.
   *
   * Restricted â†’ `undefined`, which makes both clamps fall back to their
   * defaults (`[0, 100 - sizePct]`, i.e. locked to the cover card).
   * Free       â†’ the scene's edges converted into card-relative percentages, so
   *              the bubble can reach every corner of the preview canvas.
   *
   * Feed this to `clampCameraPosition` (drag/resize) and to `cameraPxRect`
   * (render) â€” one value, so the hit area the user drags inside can never
   * disagree with what is drawn.
   */
  const cameraTravelRange = useMemo<CameraTravelRange | undefined>(() => {
    if (!isFreeFloatEnabled || !cameraScene) return undefined;

    const { card, scene } = cameraScene;
    // `cameraBubbleSize`, not the preview's rounded `getPreviewCameraSize`: this
    // has to match the size `cameraPxRect` â€” and therefore the export â€” actually
    // uses, or the bubble loses a sliver of headroom at the boundary.
    return cameraTravelRangeForZone(
      card,
      scene,
      cameraBubbleSize(card.width, card.height, cameraState.scale)
    );
  }, [cameraScene, cameraState.scale, isFreeFloatEnabled]);


  const cameraRect = useMemo(() => {
    if (!cameraClip || previewSurfaceSize.width <= 0 || previewSurfaceSize.height <= 0) {
      return null;
    }

    return cameraPxRect(
      cameraState,
      previewSurfaceSize.width,
      previewSurfaceSize.height,
      cameraTravelRange
    );
  }, [cameraClip, cameraState, previewSurfaceSize, cameraTravelRange]);

  /**
   * Where the bubble sits inside the free-float container. `cameraRect` is
   * card-relative and may be negative in Free mode, so the card's offset inside
   * the scene is added back on.
   */
  const cameraFreePlacement = useMemo(() => {
    if (!cameraScene || !cameraRect) return null;
    return {
      left: cameraScene.card.left + cameraRect.x,
      top: cameraScene.card.top + cameraRect.y,
      width: cameraRect.width,
      height: cameraRect.height,
    };
  }, [cameraRect, cameraScene]);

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

      setTimelineIfChanged(nextTimeline);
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

      setTimelineIfChanged(nextTimeline);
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

      setTimelineIfChanged(nextTimeline);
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

      setTimelineIfChanged(nextTimeline);
    },
    [editorTimelineState, timelineDuration, trimStart]
  );

  const setTrimEnd = useCallback(
    (next: number | ((prev: number) => number)) => {
      const resolved = typeof next === "function" ? next(trimEnd) : next;
      const nextTimeline = updateClip(editorTimelineState, SCREEN_CLIP_ID, {
        end: percentToTime(resolved, timelineDuration),
      });

      setTimelineIfChanged(nextTimeline);
    },
    [editorTimelineState, timelineDuration, trimEnd]
  );

  /**
   * Apply a change to the camera for the whole video, the way Screen Studio's
   * Camera panel works. (These used to write one keyframe at the playhead, so
   * a size or position change only took effect from there on, animating in.)
   * Dragging the bubble on the canvas still positions it at the playhead.
   */
  const updateCameraEverywhere = useCallback(
    (patch: (keyframe: CameraKeyframe) => CameraKeyframe) => {
      if (!hasCameraTrack) return;
      handleCameraKeyframesChange((prev) => {
        const base: CameraKeyframe[] = prev.length
          ? prev
          : [{ ...evaluateCameraAtTime(prev, cameraClipRange.start), time: cameraClipRange.start }];
        return base.map(patch);
      });
    },
    [cameraClipRange.start, handleCameraKeyframesChange, hasCameraTrack]
  );

  /** Hide camera / show it — whole video (use the Layout lane for parts). */
  const setShowWebcam = useCallback(
    (visible: boolean) => updateCameraEverywhere((keyframe) => ({ ...keyframe, visible })),
    [updateCameraEverywhere]
  );

  /** Camera size as a multiple of the base bubble size — whole video. */
  const setCameraScaleEverywhere = useCallback(
    (scale: number) =>
      updateCameraEverywhere((keyframe) => {
        const wasRight = keyframe.x + (BASE_CAMERA_SIZE_FRACTION * keyframe.scale * 100) / 2 > 50;
        const wasBottom = keyframe.y + (BASE_CAMERA_SIZE_FRACTION * keyframe.scale * 100) / 2 > 50;
        // Grow and shrink from the corner the bubble is in.
        const dx = BASE_CAMERA_SIZE_FRACTION * (scale - keyframe.scale) * 100;
        const { x, y } = clampCameraPosition(
          wasRight ? keyframe.x - dx : keyframe.x,
          wasBottom ? keyframe.y - dx : keyframe.y,
          scale
        );
        return { ...keyframe, x, y, scale, visible: keyframe.visible };
      }),
    [updateCameraEverywhere]
  );

  const setWebcamSize = useCallback(
    (nextSize: number[]) => {
      const targetSize = nextSize[0] ?? webcamSize[0];
      setCameraScaleEverywhere(getCameraScaleFromPreviewSize(targetSize, previewSurfaceSize));
    },
    [previewSurfaceSize, setCameraScaleEverywhere, webcamSize]
  );

  const setWebcamPos = useCallback(
    (position: "bottom-right" | "bottom-left" | "top-right" | "top-left") =>
      updateCameraEverywhere((keyframe) => {
        const sizePct = BASE_CAMERA_SIZE_FRACTION * keyframe.scale * 100;
        const insetPct = 4;
        const { x, y } = clampCameraPosition(
          position.includes("right") ? 100 - sizePct - insetPct : insetPct,
          position.includes("bottom") ? 100 - sizePct - insetPct : insetPct,
          keyframe.scale
        );
        return { ...keyframe, x, y };
      }),
    [updateCameraEverywhere]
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

      // ── The dynamic boundary ──────────────────────────────────────────────
      // Only the *clamp* changes between modes; the pointer maths does not.
      //
      // The bubble's position is a percentage of the card, and the card is
      // 1:1 in CSS pixels with the scene, so a delta in screen pixels must be
      // normalised by the CARD width. Normalising by the wider scene instead
      // would make the bubble lag behind the cursor in Free mode.
      //
      //   Restricted → `undefined`: both clamps keep their card defaults.
      //   Free       → the scene's edges in card-relative percentages.
      //
      // Frozen for the whole gesture so a mid-drag resize or panel collapse
      // can't move the goalposts under the cursor.
      const travel = cameraTravelRange;
      const cardWidth = previewSurfaceSize.width;
      const cardHeight = previewSurfaceSize.height;

      // `clientX/clientY` are viewport pixels — they include every ancestor
      // scale. `cardWidth`/`cardHeight` are now the card's *untransformed* layout
      // box (see the `previewSurfaceSize` measurement), so the two live in
      // different spaces as soon as anything scales the card. Measured off the
      // DOM rather than read from `cardPanZoomRef` so it also absorbs the
      // focus-mode `scale(1.01)` and the camera-motion transform, both of which
      // sit between the pointer and the card.
      //
      // Without this the bubble starts under the cursor and races away from it
      // at exactly the zoom factor.
      const surfaceScale = readCardSurfaceScale(canvasRef.current);
      if (!(surfaceScale > 0)) return;

      const startClientX = event.clientX;
      const startClientY = event.clientY;
      const startRect = cameraRect;

      const startXPct = (startRect.x / cardWidth) * 100;
      const startYPct = (startRect.y / cardHeight) * 100;

      const onMove = (moveEvent: MouseEvent) => {
        const nextX =
          startXPct +
          ((moveEvent.clientX - startClientX) / surfaceScale / cardWidth) * 100;
        const nextY =
          startYPct +
          ((moveEvent.clientY - startClientY) / surfaceScale / cardHeight) * 100;

        handleCameraKeyframesChange((prev) => {
          const targetTime = clamp(
            currentTime,
            cameraClipRange.start,
            cameraClipRange.end || timelineDuration
          );
const { x, y } = clampCameraPosition(
            nextX,
            nextY,
            cameraState.scale,
            travel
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
      cameraTravelRange,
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

      // `startSize` is card-local px but `clientX` deltas are screen px. Same
      // coordinate-space mismatch as the drag handler, and worse here: the
      // result is written into a persisted `CameraKeyframe`, so a resize done at
      // 8x zoom would bake a permanently inflated camera scale into the project
      // and propagate it to both export renderers.
      const surfaceScale = readCardSurfaceScale(canvasRef.current);
      if (!(surfaceScale > 0)) return;

      // Growing the bubble widens its own footprint, so re-derive the limit set
      // for the new scale on every step. `undefined` in Restricted mode, where
      // the original card clamp applies.
      const travelForScale = (scale: number): CameraTravelRange | undefined => {
        if (!isFreeFloatEnabled || !cameraScene) return undefined;
        const { card, scene } = cameraScene;
        return cameraTravelRangeForZone(
          card,
          scene,
          cameraBubbleSize(card.width, card.height, scale)
        );
      };

      const onMove = (moveEvent: MouseEvent) => {
        const delta = (moveEvent.clientX - startClientX) / surfaceScale;
        const nextSize = clamp(startSize + delta, 80, 320);
        const nextScale = getCameraScaleFromPreviewSize(
          nextSize,
          previewSurfaceSize
        );
        const travel = travelForScale(nextScale);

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
            nextScale,
            travel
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
      cameraScene,
      currentTime,
      handleCameraKeyframesChange,
      isFreeFloatEnabled,
      previewSurfaceSize,
      timelineDuration,
    ]
  );

  // `frameRef` and its ResizeObserver are gone: the card is no longer a child
  // of a padded frame, and `PreviewCanvasPanZoom` reports the viewport size it
  // already measures. See `previewStageSize`.

  useEffect(() => {
    const element = canvasRef.current;
    if (!element) return;

    /**
     * `offsetWidth`/`offsetHeight`, deliberately NOT `getBoundingClientRect()`.
     *
     * This value is the card's size in CARD-LOCAL pixels — it seeds
     * `cameraRect`, `cameraMotionRef.setViewport`, and the drag divisors in
     * `handleCameraDragStart` / `startWebcamResize`. The card now sits inside
     * `PreviewCanvasPanZoom`'s pan/zoom layer, so `getBoundingClientRect()`
     * returns the *scaled* on-screen box and every one of those consumers would
     * be wrong by the zoom factor (and would bake that error into a persisted
     * camera keyframe on resize).
     *
     * `offsetWidth` is the untransformed layout box, so it stays correct no
     * matter which ancestor supplies the transform. Note the follow-cursor path
     * further down deliberately still uses `getBoundingClientRect` — there the
     * question is different (normalising a viewport-space pointer), and the
     * transformed rect is exactly right for it.
     */
    const measure = () => {
      // offsetWidth rounds to an integer and reads 0 while display:none, so fall
      // back to the bounding box for the hidden case only.
      const width = element.offsetWidth || element.getBoundingClientRect().width;
      const height =
        element.offsetHeight || element.getBoundingClientRect().height;
      setPreviewSurfaceSize((prev) =>
        nearlyEqual(prev.width, width) && nearlyEqual(prev.height, height)
          ? prev
          : { width, height }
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

    if (isDevDemo) return;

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
    isDevDemo,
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
      setTimelineIfChanged(nextTimeline);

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

  // ── Cursor Path Smoothing Engine ─────────────────────────────────────────────
  // The playback hook owns the single post-processing smoothing path used by
  // the editor preview.
  // ── Event-Driven Cursor Engine ─────────────────────────────────────────────
  // Single source of truth for cursor position + click-driven zoom.
  //  - OS cursor: hidden in canvas zone via injected CSS
  //  - Custom cursor: composited INSIDE the video layer (motion.div below)
  //  - Click events: the ONLY zoom trigger — fires zoom at exact click coords
  //  - Preview == export: same interpolation function used in both
  // Smoothing is applied inside the hook, once, via `resolveReplayTrack`
  // (sprungSmoother.ts) and driven by `cursorSmoothMotionEnabled` +
  // `cursorSmoothingStrength` below. There used to be a second
  // `CursorSmoothingEngine` config here gated on `{ enabled: false }` — the memo
  // that built it was read by nothing, so `smoothingAlgorithm`,
  // `smoothingVelocityAwareness` and `smoothingMaxLagPixels` were persisted to
  // the project and shown in the inspector while doing nothing to the preview.
  //
  // Turning that engine back on would smooth the event stream *and then* spring
  // the result again, which is the 7.8x-stiffness mismatch documented in
  // cursorSpringConfig.ts. Those three settings stay persisted for forward
  // compatibility but no longer imply a second transform.
  const cursor = useEventDrivenCursor({
    // Feed the raw recording into the playback boundary. That hook owns the
    // exact MotionValues rendered by the preview, so smoothing cannot be
    // computed and then accidentally bypassed by a second event source.
    legacyEvents: effectiveMouseEvents,
    hasRecording: effectiveMouseEvents.length > 0,
    isPlaying,
    autoZoom,
    smooth: false,
    smoothingConfig: { enabled: false },
    smoothMotion: cursorSmoothMotionEnabled,
    smoothingStrength: cursorSmoothingStrength,
    speedScale: cursorSpeedScaleEnabled,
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
    cursorSpeedScale,
    activeZoomTrigger,
    zoomScale: engineZoomScale,
    cursorType,
    startPlayback,
    stopPlayback,
    syncToVideoTime,
    onCanvasPointerMove,
    onCanvasPointerDown,
    onCanvasPointerUp,
    onCanvasPointerLeave,
  } = cursor;

  // The cursor pack is editable here, not just whatever was recorded with.
  //
  // `cursorPackId` arrives as a prop and is fixed at record time, so the Cursor tab
  // could only display it. Selecting a different pack has to be local state that
  // then feeds the preview AND the export payload (ExportModal reads `cursorPackId`
  // from the persisted project), otherwise the choice would look applied in the
  // editor and be absent from the file.
  const [editorCursorPackId, setEditorCursorPackId] = useState<string | null>(cursorPackId);
  const [editorCursorSourceMode, setEditorCursorSourceMode] = useState<CursorSourceMode>(
    cursorSourceMode
  );

  // Adopt a pack that arrives after mount (loading a project, or the recording
  // session resolving late). Only while untouched, so this cannot stomp a choice
  // the user already made in the editor.
  const hasUserPickedPack = useRef(false);
  useEffect(() => {
    if (!hasUserPickedPack.current) setEditorCursorPackId(cursorPackId);
  }, [cursorPackId]);
  useEffect(() => {
    if (!hasUserPickedPack.current) setEditorCursorSourceMode(cursorSourceMode);
  }, [cursorSourceMode]);

  const handleCursorPackChange = useCallback((packId: string) => {
    hasUserPickedPack.current = true;
    setEditorCursorPackId(packId);
    // Picking a pack implies theme mode — otherwise the selection is inert, which
    // is the same class of dead control the panel used to have.
    setEditorCursorSourceMode("theme");
  }, []);

  const previewCursorPack = useMemo(
    () =>
      editorCursorSourceMode === "theme" && editorCursorPackId
        ? getCursorPack(editorCursorPackId)
        : null,
    [editorCursorSourceMode, editorCursorPackId]
  );
  const previewPackCursor = previewCursorPack?.cursors[cursorType as keyof typeof previewCursorPack.cursors]
    ?? previewCursorPack?.cursors.default
    ?? null;
  const previewSystemCursor = getCursorImageSpec(cursorType as CursorType);
  const previewCursorBaseSize = previewCardSize.width * CURSOR_CARD_FRACTION;

  // ── Keyframe-driven zoom MotionValues ──────────────────────────────────────
  // When keyframes are available AND video is playing, override the event-driven
  // zoom with the deterministic keyframe timeline. This is the SAME function
  // the export compositor uses — preview == export guaranteed.
  const kfRawScale = useMotionValue(1);
  const kfRawOriginX = useMotionValue(50);
  const kfRawOriginY = useMotionValue(50);
  const kfScaleMV = useSpring(kfRawScale, { stiffness: 160, damping: 26 });
  const kfOriginXSpring = useSpring(kfRawOriginX, { stiffness: 160, damping: 26 });
  const kfOriginYSpring = useSpring(kfRawOriginY, { stiffness: 160, damping: 26 });
  const kfOriginX = useTransform(kfOriginXSpring, (v) => v / 100);
  const kfOriginY = useTransform(kfOriginYSpring, (v) => v / 100);
  // Light preview stand-in for the export's multi-sample motion blur.
  const smartBlurFilter = useMotionValue("none");

  /**
   * Show the smart camera at `time`. The track already carries the spring
   * motion, so the preview springs are jumped (not animated) to its values —
   * animating them again would lag behind the export.
   */
  const applySmartCameraAt = useCallback((track: ZoomKeyframe[], time: number, blur: boolean) => {
    const z = evaluateZoomAtTime(track, time);
    kfRawScale.set(z.scale);
    kfRawOriginX.set(z.originX);
    kfRawOriginY.set(z.originY);
    kfScaleMV.jump(z.scale);
    kfOriginXSpring.jump(z.originX);
    kfOriginYSpring.jump(z.originY);
    const px = blur ? getPreviewBlurPx(track, time, 1920, 1080) : 0;
    smartBlurFilter.set(px > 0 ? `blur(${px}px)` : "none");
  }, [kfRawScale, kfRawOriginX, kfRawOriginY, kfScaleMV, kfOriginXSpring, kfOriginYSpring, smartBlurFilter]);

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

  /**
   * Zoom scale the camera bubble reacts to (Camera during zoom). With zoom
   * keyframes this is the same evaluation the export uses, so the bubble
   * shrinks in the preview exactly where it shrinks in the file.
   */
  const cameraZoomScale = useKeyframeZoom
    ? evaluateZoomAtTime(smartCameraTrack ?? editableKeyframes, currentTime).scale
    : zoomScale;

  /**
   * Free Pan & Zoom's view of the director zoom.
   *
   * On the Cover tab the zoom is applied to the inner Smart Zoom element below,
   * where the cover's clip crops it. On the Free tab that element is pinned to
   * `scale: 1`, so the zoom has to be delivered to `PreviewCanvasPanZoom` as
   * `directedZoom` instead — which expresses it as a transform on the frame
   * itself, across the whole canvas.
   *
   * Without this the Free tab had no zoom effect at all: the inner element was
   * pinned to 1 and nothing else consumed the keyframes.
   *
   * A memo over motion values, so the object identity is stable and the
   * component can subscribe to it once rather than re-subscribing every render.
   * `null` means "no director zoom running", which hands the frame's transform
   * back to Free mode's own wheel/button/arrow framing.
   */
  const freeDirectedZoom = useMemo(() => {
    if (!isFreePanZoomEnabled || !autoZoom) return null;
    return useKeyframeZoom
      ? { scale: kfScaleMV, originX: kfOriginX, originY: kfOriginY }
      : { scale: zoomScaleMV, originX: zoomOriginX, originY: zoomOriginY };
  }, [
    isFreePanZoomEnabled,
    autoZoom,
    useKeyframeZoom,
    kfScaleMV,
    kfOriginX,
    kfOriginY,
    zoomScaleMV,
    zoomOriginX,
    zoomOriginY,
  ]);

  // Wrap canvas pointer-down: fires cursor engine zoom + records timeline keyframe.
  // Using onPointerDown (not onClick) for reliable Windows behaviour.
  // pointer capture is set inside the hook — prevents event loss on rapid moves.
  //
  // Free Pan & Zoom claims the gesture entirely. The pointer belongs to the
  // canvas-level zoom target there, and Smart Zoom is an origin-based zoom
  // *inside* the frame — running both would multiply the two transforms. So the
  // gesture is suppressed rather than run alongside.
  const handleCanvasPointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (isFreePanZoomEnabled) return;
      onCanvasPointerDown(e);
      if (!autoZoom) return;
      // Sync keyframe to current playhead position
      const markerPos = playheadRef.current;
      setZoomMarkers((prev) => [
        ...prev.filter((m) => Math.abs(m - markerPos) > 2),
        markerPos,
      ]);
    },
    [onCanvasPointerDown, autoZoom, isFreePanZoomEnabled]
  );

  // Keep legacy click handler for browsers that may not fire pointerdown
  const handleCanvasClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      if (isFreePanZoomEnabled) return;
      cursor.onCanvasClick(e);
    },
    [cursor, isFreePanZoomEnabled]
  );

  /**
   * Mirror the live card transform into the ref the export reads.
   *
   * The export never touches the preview DOM, so this ref is the only channel
   * the framing has to travel through — see `cardPanZoomRef`.
   */
  const handleCardTransformChange = useCallback(
    (report: FramingReport) => {
      if (!isFreePanZoomEnabled) {
        cardPanZoomRef.current = normalizeCardPanZoom({
          ...CARD_PAN_ZOOM_LOCKED,
          coverZoom: cardPanZoomRef.current.coverZoom ?? coverZoom,
        });
        return;
      }

      // Persist the *user's* framing, not the composed one. `PreviewCanvasPanZoom`
      // now reports both separately (`userZoom` / `userPosition`) alongside the
      // live transform, because when a Smart Zoom keyframe is driving the frame
      // the composed scale includes the director's contribution — persisting that
      // would bake one recording's director zoom into the project's saved framing.
      cardPanZoomRef.current = normalizeCardPanZoom({
        enabled: true,
        zoom: report.userZoom,
        x: report.userPosition.x,
        y: report.userPosition.y,
        directorDriven: report.directorDriven,
        coverZoom: cardPanZoomRef.current.coverZoom ?? coverZoom,
      });
    },
    [isFreePanZoomEnabled, coverZoom]
  );

  const handleCoverZoomChange = useCallback((nextZoom: number) => {
    const normalizedZoom = Number.isFinite(nextZoom)
      ? Math.min(8, Math.max(1, nextZoom))
      : 1;
    setCoverZoom(normalizedZoom);
    cardPanZoomRef.current = normalizeCardPanZoom({
      ...cardPanZoomRef.current,
      coverZoom: normalizedZoom,
    });
  }, []);

  // Belt and braces: `onTransformChange` only fires when a value actually moves,
  // so leaving Free mode could in principle leave a stale descriptor behind.
  useEffect(() => {
    if (!isFreePanZoomEnabled) {
      cardPanZoomRef.current = normalizeCardPanZoom({
        ...CARD_PAN_ZOOM_LOCKED,
        coverZoom: cardPanZoomRef.current.coverZoom ?? coverZoom,
      });
    }
  }, [isFreePanZoomEnabled, coverZoom]);

  /**
   * The rest of the Smart Zoom pointer surface, gated the same way.
   *
   *  - `onCanvasPointerMove` writes the hover-zoom scale/origin, which is a
   *    transform of its own and would fight the frame's Free Pan & Zoom
   *    transform on every move.
   *  - `onCanvasPointerLeave` hard-resets the zoom origin to 50/50 and the scale
   *    to 1. Left ungated it snaps Smart Zoom back the moment the pointer leaves
   *    the frame, which in Free mode reads as a jump.
   *  - `onCanvasPointerUp` releases a capture that was never taken.
   */
  const gatedPointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (isFreePanZoomEnabled) return;
      onCanvasPointerMove(e);
    },
    [onCanvasPointerMove, isFreePanZoomEnabled]
  );

  const gatedPointerUp = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (isFreePanZoomEnabled) return;
      onCanvasPointerUp(e);
    },
    [onCanvasPointerUp, isFreePanZoomEnabled]
  );

  const gatedPointerLeave = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (isFreePanZoomEnabled) return;
      onCanvasPointerLeave(e);
    },
    [onCanvasPointerLeave, isFreePanZoomEnabled]
  );

  // Cursor-hide rules are now handled via static CSS in index.css:
  // .editor-canvas-zone.custom-cursor-active toggles OS-cursor hide on the canvas zone.
  // Timeline-zone cursor restore and .editor-canvas-zone touch-action rules are always applied.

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
    // Transport only. Playback state and the cursor replay loop are driven by
    // the <video> element's own events below, so every play path (toolbar,
    // keyboard, media keys) keeps the custom cursor locked to the playhead.
    if (v.paused) {
      v.play().catch(() => {});
      bgVideoRef.current?.play().catch(() => {});
      audioRef.current?.play().catch(() => {});
    } else {
      v.pause();
      bgVideoRef.current?.pause();
      audioRef.current?.pause();
    }
  }, []);

  // Single source of truth for playback + cursor replay.
  // `play`/`pause`/`ended` drive isPlaying and the replay rAF loop; `seeked`
  // and `timeupdate` re-sample the cursor so the overlay is never stale while
  // paused or scrubbing. Re-runs when the <video> element mounts.
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    let stopPreviewActivity: (() => void) | null = null;

    const handlePlay = () => {
      if (isExportRunning()) {
        video.pause();
        return;
      }
      stopPreviewActivity ??= startExportActivity("editor-preview-video");
      setIsPlaying(true);
      startPlayback();
    };
    const handlePause = () => {
      stopPreviewActivity?.();
      stopPreviewActivity = null;
      setIsPlaying(false);
      stopPlayback();
      syncToVideoTime();
    };
    const handleEnd = () => {
      setIsPlaying(false);
      stopPlayback();
      syncToVideoTime();
      audioRef.current?.pause();
    };
    const handleSeeked = () => {
      if (video.paused) syncToVideoTime();
    };
    const handleTimeUpdate = () => {
      if (video.paused) syncToVideoTime();
    };

    video.addEventListener("play", handlePlay);
    video.addEventListener("pause", handlePause);
    video.addEventListener("ended", handleEnd);
    video.addEventListener("seeked", handleSeeked);
    video.addEventListener("timeupdate", handleTimeUpdate);

    // Position the overlay on mount rather than waiting for the first
    // media event, so it is never parked at the 50% default.
    syncToVideoTime();

    return () => {
      stopPreviewActivity?.();
      video.removeEventListener("play", handlePlay);
      video.removeEventListener("pause", handlePause);
      video.removeEventListener("ended", handleEnd);
      video.removeEventListener("seeked", handleSeeked);
      video.removeEventListener("timeupdate", handleTimeUpdate);
    };
  }, [recordedVideoUrl, startPlayback, stopPlayback, syncToVideoTime]);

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

  // Replay events for the camera-motion auto-focus, converted once per recording
  // rather than once per frame.
  //
  // `legacyEventsToReplay` is an `Array.map`, and the telemetry arrives at 60Hz,
  // so a ten-minute recording is ~36,000 events. Calling it inside the RAF tick
  // allocated that whole array � plus every object in it � on every frame, all
  // day: roughly two million allocations a second, sustained. It was also
  // running unconditionally, before the `cameraMotionEnabled` check, so every
  // user paid it whether or not they had camera motion switched on.
  //
  // No `searchHint` is passed to `interpolateReplayAtTime` below, unlike the
  // export path. That is deliberate: the hint is an unvalidated lower bound for
  // the binary search, which is safe when export only ever plays forward from
  // zero but wrong here, because dragging the playhead backwards would leave the
  // hint pointing into the future and the search would converge on it. The
  // search is O(log n) � about sixteen comparisons � so it is not worth that
  // risk next to the allocation this memo removes.
  const cameraReplayEvents = useMemo(
    () => legacyEventsToReplay(effectiveMouseEvents),
    [effectiveMouseEvents]
  );

  // Sync UI time with video � RAF-driven for smooth, lag-free playhead
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    if (!isPlaying || isExporting) return;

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
        const smart = smartExportRef.current;
        if (smart.track) {
          applySmartCameraAt(smart.track, safeCurrent, smart.motionBlur);
        } else if (autoZoom && editableKeyframes.length > 0) {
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
        // `cameraReplayEvents` is memoised above � converting it here would
        // rebuild the entire telemetry array on every frame.
        if (cameraMotionEnabled && cameraReplayEvents.length > 0) {
          const prevTime = safeCurrent - 1 / 60;
          const cursorState = interpolateReplayAtTime(cameraReplayEvents, safeCurrent, prevTime);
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
  }, [videoDuration, autoZoom, editableKeyframes, kfRawScale, kfRawOriginX, kfRawOriginY, timelineDuration, cameraMotionEnabled, cameraReplayEvents, isPlaying, isExporting, applySmartCameraAt]);

  // Smart camera while paused: scrubbing or seeking shows the exact framing the
  // export will render at that time (playback is handled by the RAF tick above).
  useEffect(() => {
    if (isPlaying || isExporting) return;
    if (smartCameraTrack) {
      applySmartCameraAt(smartCameraTrack, currentTime, false);
    } else {
      smartBlurFilter.set("none");
    }
  }, [smartCameraTrack, currentTime, isPlaying, isExporting, applySmartCameraAt, smartBlurFilter]);

  useEffect(() => {
    if (!isExporting) return;
    logExportActivity("EDITOR PREVIEW FRAME LOOP ACTIVE DURING EXPORT", {
      videoPaused: videoRef.current?.paused ?? null,
      rafScheduled: rafRef.current !== null,
    });
  }, [isExporting]);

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

  // The inspector stays docked on the right; the left panel switches between
  // media and recent projects.
  const activeLibraryTab = libraryPanelTab === "inspector" ? "media" : libraryPanelTab;
  const [inspectorSearch, setInspectorSearch] = useState("");

  // Timeline manual height override (null = use auto-computed default)
  const [timelineHeightOverride, setTimelineHeightOverride] = useState<number | null>(null);
  const timelineSurfaceRef = useRef<HTMLDivElement>(null);
  const timelineDragRef = useRef<{ startY: number; startHeight: number } | null>(null);

  const workspaceScrollRef = useRef<HTMLDivElement>(null);
  const canvasStackRef = useRef<HTMLDivElement>(null);

  // Auto-compute timeline height from track layout — guarantees all base lanes visible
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

  /**
   * Fit-to-lanes height for the docked timeline. The dock used to be a fixed
   * 34vh, which on a 768px-tall screen (~245px) cut off the lower lanes and
   * hid them behind a scroll. Now it grows to show every lane, as long as the
   * preview keeps at least `MIN_PREVIEW_PX`; past that the lanes scroll.
   * Dragging the handle still sets an explicit height.
   */
  const [fitTimelineHeight, setFitTimelineHeight] = useState<number | null>(null);
  useEffect(() => {
    const surface = timelineSurfaceRef.current;
    const dock = surface?.closest(".timeline-dock") as HTMLElement | null;
    const stack = dock?.parentElement ?? null;
    if (!surface || !dock || !stack) return;
    const MIN_PREVIEW_PX = 250;
    const MIN_DOCK_PX = 200;
    let raf = 0;
    const measure = () => {
      raf = 0;
      const scroll = surface.querySelector<HTMLElement>(".nle-scroll");
      if (!scroll) return;
      const scrollTop = scroll.getBoundingClientRect().top;
      let contentBottom = 0;
      scroll.querySelectorAll<HTMLElement>(".nle-ruler, .nle-track").forEach((el) => {
        const r = el.getBoundingClientRect();
        contentBottom = Math.max(contentBottom, r.bottom - scrollTop + scroll.scrollTop);
      });
      if (contentBottom <= 0) return;
      // Everything in the dock that isn't the scrolling lanes (handle,
      // toolbar, paddings, borders, a horizontal scrollbar).
      const chrome = dock.offsetHeight - scroll.clientHeight;
      const needed = Math.ceil(chrome + contentBottom + 2);
      const room = stack.clientHeight - MIN_PREVIEW_PX;
      const next = Math.max(MIN_DOCK_PX, Math.min(needed, room));
      setFitTimelineHeight((prev) => (prev != null && Math.abs(prev - next) < 2 ? prev : next));
    };
    const schedule = () => {
      if (!raf) raf = requestAnimationFrame(measure);
    };
    schedule();
    const resize = typeof ResizeObserver !== "undefined" ? new ResizeObserver(schedule) : null;
    resize?.observe(stack);
    resize?.observe(surface);
    const mutations = new MutationObserver(schedule);
    mutations.observe(surface, { childList: true, subtree: true });
    window.addEventListener("resize", schedule);
    return () => {
      if (raf) cancelAnimationFrame(raf);
      resize?.disconnect();
      mutations.disconnect();
      window.removeEventListener("resize", schedule);
    };
  }, []);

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
  const shouldShowInspectorSection = useCallback((_group: string, terms: string[]) => {
    return matchesInspectorSearch(terms);
  }, [matchesInspectorSearch]);
  const inspectorSections: SectionControls = useMemo(
    () => ({
      shouldShowSection: shouldShowInspectorSection,
      isSectionExpanded: isInspectorSectionExpanded,
      toggleSection: toggleInspectorSection,
    }),
    [shouldShowInspectorSection, isInspectorSectionExpanded, toggleInspectorSection]
  );
  const handleCursorZoomProfileSelect = useCallback((profile: CursorZoomProfile) => {
    setClickZoomStrength([profile.click]);
    setHoverZoomStrength([profile.idle]);
    setClickZoomHold([profile.hold]);
  }, []);

  const handleAiTuneZoom = useCallback(async () => {
    if (!cursorDataset) {
      setAiTuneMessage("Error: No cursor telemetry available to analyze.");
      return;
    }
    const config = getAiProviderConfig();
    // Only the network providers need a key. `local` � the default � is pure
    // math and runs offline, so requiring a key here made the advertised
    // "Local AI (no API key)" preset unreachable and every click an error.
    if (config.provider !== "local" && !config.apiKey.trim()) {
      setAiTuneMessage("Error: Please save your AI provider API key first.");
      return;
    }

    setIsAiTuneLoading(true);
    setAiTuneMessage(null);

    try {
      const recommendation = await Promise.resolve(buildRecommendationFromDataset(cursorDataset.rawDataset, config));

      // Keyframes are the only durable output here: writing the scale sliders
      // looked like it applied the tuning, but the very next statement produces
      // keyframes, which permanently bypasses the MotionValue those sliders
      // drive � so they were being set and disabled in the same tick.
      const nextKeyframes = generateZoomKeyframes(cursorDataset.rawDataset, {
        ...recommendation.generatorOptions,
      });
      setEditableKeyframes(nextKeyframes);

      setAiTuneMessage(recommendation.reasoning);
    } catch (error) {
      const message = error instanceof Error ? error.message : "AI tuning failed.";
      setAiTuneMessage(`Error: ${message}`);
    } finally {
      setIsAiTuneLoading(false);
    }
  }, [cursorDataset, setEditableKeyframes]);

  // ── Camera layouts ────────────────────────────────────────────────────────
  // A lane of back-to-back segments (Fullscreen camera, Split screen, …) on the
  // source-video clock. Empty = "Camera overlay" everywhere, the old behaviour.
  // Stored as edited; `layoutSegments` is the tiled list everything reads.
  const [cameraLayouts, setCameraLayouts] = useState<CameraLayoutSegment[]>(
    () => initialCameraLayouts ?? []
  );
  const [selectedLayoutId, setSelectedLayoutId] = useState<string | null>(null);
  const layoutDuration = timelineDuration;
  const layoutSegments = useMemo(
    () => normalizeLayoutSegments(cameraLayouts, layoutDuration),
    [cameraLayouts, layoutDuration]
  );
  const onCameraLayoutsChangeRef = useRef(onCameraLayoutsChange);
  onCameraLayoutsChangeRef.current = onCameraLayoutsChange;
  useEffect(() => {
    // Wait for the real duration: before metadata loads the timeline is a
    // 1-second placeholder, and reporting then would clip the saved lane.
    if (videoDuration <= 0) return;
    onCameraLayoutsChangeRef.current?.(layoutSegments);
  }, [layoutSegments, videoDuration]);
  const updateCameraLayouts = useCallback(
    (fn: (current: CameraLayoutSegment[]) => CameraLayoutSegment[]) => {
      setCameraLayouts((prev) => fn(normalizeLayoutSegments(prev, layoutDuration)));
    },
    [layoutDuration]
  );

  /**
   * The layout geometry for the frame under the playhead, in `.composition`
   * pixels (the scene, 1:1 with the exported canvas). Null on plain "Camera
   * overlay" frames, which then render exactly as before. The export computes
   * the same thing in `resolveExportLayoutFrame`.
   */
  const previewLayoutTarget = useMemo(() => {
    if (!hasCameraTrack || !cameraScene) return null;
    const resolved = resolveCameraLayoutAtTime(layoutSegments, currentTime);
    const cameraInRange =
      currentTime >= cameraClipRange.start && currentTime <= cameraClipRange.end;
    const card = {
      x: cameraScene.card.left,
      y: cameraScene.card.top,
      width: cameraScene.card.width,
      height: cameraScene.card.height,
    };
    // The bubble as drawn (roundness, Camera during zoom), so a transition
    // starts from what was on screen. Same helper as the export.
    const styled = cameraFreePlacement
      ? styledBubble(
          {
            x: cameraFreePlacement.left,
            y: cameraFreePlacement.top,
            width: cameraFreePlacement.width,
            height: cameraFreePlacement.height,
          },
          isFreeFloatEnabled
            ? { x: 0, y: 0, width: cameraScene.scene.width, height: cameraScene.scene.height }
            : card,
          cameraStyle,
          cameraZoomScale
        )
      : null;
    const input = {
      sceneWidth: cameraScene.scene.width,
      sceneHeight: cameraScene.scene.height,
      card,
      cardRadius: sceneConfig.borderRadiusPx,
      bubble: styled?.rect ?? null,
      bubbleRadius: styled?.radius ?? 0,
      bubbleVisible: cameraState.visible,
      hasCamera: cameraInRange,
    };
    const plain = isPlainOverlay(resolved);
    return {
      plain,
      key: resolved ? `${resolved.from}>${resolved.to}` : "overlay>overlay",
      // Always a full frame (overlay geometry on plain frames), so an edit
      // can glide from or to the bubble.
      frame: !resolved || plain ? layoutFrameFor("overlay", input) : computeLayoutFrame(resolved, input),
    };
  }, [
    cameraClipRange.end,
    cameraClipRange.start,
    cameraFreePlacement,
    cameraScene,
    cameraState.visible,
    cameraStyle,
    cameraZoomScale,
    currentTime,
    hasCameraTrack,
    isFreeFloatEnabled,
    layoutSegments,
    sceneConfig.borderRadiusPx,
  ]);

  // Picking a different layout for the piece under the playhead (Camera tab,
  // lane menu, agent) glides from what was on screen to the new layout with
  // the same spring the timed transitions use, instead of jumping. Scrubbing
  // and playback are unaffected: they only change `currentTime`.
  const layoutEditTweenRef = useRef<{ from: LayoutFrame; start: number } | null>(null);
  const lastShownLayoutFrameRef = useRef<LayoutFrame | null>(null);
  const prevLayoutSegmentsRef = useRef(layoutSegments);
  const prevLayoutKeyRef = useRef<string | null>(null);
  const [, setLayoutTweenTick] = useState(0);
  if (prevLayoutSegmentsRef.current !== layoutSegments) {
    prevLayoutSegmentsRef.current = layoutSegments;
    if (
      previewLayoutTarget &&
      lastShownLayoutFrameRef.current &&
      prevLayoutKeyRef.current !== null &&
      prevLayoutKeyRef.current !== previewLayoutTarget.key &&
      !isPlaying
    ) {
      layoutEditTweenRef.current = {
        from: lastShownLayoutFrameRef.current,
        start: typeof performance !== "undefined" ? performance.now() : Date.now(),
      };
    }
  }
  prevLayoutKeyRef.current = previewLayoutTarget?.key ?? null;

  /**
   * The layout geometry for the frame under the playhead, in `.composition`
   * pixels (the scene, 1:1 with the exported canvas). Null on plain "Camera
   * overlay" frames, which then render exactly as before. The export computes
   * the same thing in `resolveExportLayoutFrame`.
   */
  let previewLayoutFrame: LayoutFrame | null =
    previewLayoutTarget && !previewLayoutTarget.plain ? previewLayoutTarget.frame : null;
  const layoutEditTween = layoutEditTweenRef.current;
  if (layoutEditTween && previewLayoutTarget) {
    const now = typeof performance !== "undefined" ? performance.now() : Date.now();
    const t = (now - layoutEditTween.start) / (LAYOUT_TRANSITION_SECS * 1000);
    if (t < 1 && !isPlaying) {
      previewLayoutFrame = blendLayoutFrames(
        layoutEditTween.from,
        previewLayoutTarget.frame,
        layoutMotionEase(t),
        layoutFadeEase(t)
      );
    } else {
      layoutEditTweenRef.current = null;
    }
  }
  lastShownLayoutFrameRef.current = previewLayoutFrame ?? previewLayoutTarget?.frame ?? null;

  // Camera cutout: how much of the camera background is removed right now
  // (fades with layout transitions), and whether the first cut-out frame is in.
  const previewCutout = layoutCutoutAmount(previewLayoutFrame);
  const cutoutSourceRef = useRef<HTMLDivElement>(null);
  const [cutoutReady, setCutoutReady] = useState(false);

  useEffect(() => {
    if (!layoutEditTweenRef.current) return;
    let raf = 0;
    const loop = () => {
      setLayoutTweenTick((n) => n + 1);
      if (layoutEditTweenRef.current) raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [layoutSegments]);

  // ── Captions ──────────────────────────────────────────────────────────────
  // Cues are on the source-video clock (the same `currentTime` the preview and
  // the compositor use), so trimming never requires shifting them.
  // The editor remounts per tab, so start from the session's last captions
  // (which keep edits and generated cues), not just the live ones.
  const [captions, setCaptions] = useState<CaptionCue[]>(() =>
    normalizeCues(initialCaptions ?? liveCaptions ?? [])
  );
  const [captionStyle, setCaptionStyle] = useState<CaptionStyle>(() =>
    initialCaptionStyle ? { ...DEFAULT_CAPTION_STYLE, ...initialCaptionStyle } : DEFAULT_CAPTION_STYLE
  );
  const [captionsPanel, setCaptionsPanel] = useState<{ open: boolean; focusCueId: string | null }>({
    open: false,
    focusCueId: null,
  });
  const sortedCaptions = useMemo(() => normalizeCues(captions, timelineDuration || undefined), [captions, timelineDuration]);
  const activeCaption = captionStyle.visible ? getActiveCue(sortedCaptions, currentTime) : null;

  // Live captions that finish transcribing after the editor opened.
  const seenLiveCueIdsRef = useRef(new Set((liveCaptions ?? []).map((cue) => cue.id)));
  useEffect(() => {
    if (!liveCaptions?.length) return;
    const fresh = liveCaptions.filter((cue) => !seenLiveCueIdsRef.current.has(cue.id));
    if (fresh.length === 0) return;
    fresh.forEach((cue) => seenLiveCueIdsRef.current.add(cue.id));
    setCaptions((prev) => normalizeCues([...prev, ...fresh]));
  }, [liveCaptions]);

  const captionGeneration = useCaptionGeneration({
    source: recordedBlob ?? recordedVideoUrl,
    onCues: setCaptions,
  });

  // Export reads captions from the editor session, not from the preview.
  const onCaptionsChangeRef = useRef(onCaptionsChange);
  onCaptionsChangeRef.current = onCaptionsChange;
  useEffect(() => {
    onCaptionsChangeRef.current?.(sortedCaptions, captionStyle);
  }, [sortedCaptions, captionStyle]);

  const seekToTime = useCallback((time: number) => {
    const video = videoRef.current;
    if (!video || !Number.isFinite(time)) return;
    const target = clamp(time, 0, video.duration || time);
    safeSeek(video, target);
    setCurrentTime(target);
  }, [setCurrentTime]);

  const captionOverlayLayout = useMemo(
    () => getCaptionLayout(previewStageSize.width || 1, previewStageSize.height || 1, captionStyle),
    [captionStyle, previewStageSize.height, previewStageSize.width]
  );

  const currentRecordingState = useMemo<RecordingWorkspaceState>(() => ({
    captions,
    captionStyle,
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
      smartCamera,
      showCursor,
      cursorScale: cursorScale[0] ?? 1.0,
      shadowEnabled: cursorShadowEnabled,
      spotlightEnabled: cursorSpotlightEnabled,
      clickAnimationEnabled: cursorClickAnimationEnabled,
      smoothMotionEnabled: cursorSmoothMotionEnabled,
      speedScaleEnabled: cursorSpeedScaleEnabled,
      smoothingStrength: cursorSmoothingStrength,
      smoothingAlgorithm: cursorSmoothingAlgorithm,
      smoothingVelocityAwareness: cursorVelocityAwareness / 100,
      smoothingMaxLagPixels: cursorMaxLagPixels,
      smoothingMode: "postprocess",
      showTrail: cursorShowTrail,
      trailLength: 4,
      trailFade: 0.18,
      cursorStyle,
      cursorColor,
      accentColor: cursorAccentColor,
      // The pack is now editable in the editor, so it has to round-trip through
      // the project file. It was absent here, so a pack chosen in the Cursor tab
      // was lost on reload and on export.
      cursorPackId: editorCursorPackId,
      cursorSourceMode: editorCursorSourceMode,
    },
    audio: {
      muted: isAudioMuted,
      noiseStrength,
      smoothing,
    },
    camera: {
      shape: webcamShape,
      layouts: cameraLayouts,
      style: cameraStyle,
    },
    // The live framing, read from the ref rather than state: it changes on every
    // frame of a drag and nothing here should re-render for it.
    cardPanZoom: cardPanZoomRef.current,
    // Persisted alongside the transform because it changes where the card may
    // sit — reopening under the other policy would silently re-frame the shot.
    // The export does NOT need this: it draws whatever transform is in
    // `cardPanZoom`; the edge policy only bounded the drag.
    cardEdgeMode,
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
    captions,
    captionStyle,
    cameraLayouts,
    cameraStyle,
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
    smartCamera,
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
    cursorSpeedScaleEnabled,
    cursorSmoothingStrength,
    cursorSmoothingAlgorithm,
    cursorVelocityAwareness,
    cursorMaxLagPixels,
    cursorShowTrail,
    cursorStyle,
    cursorColor,
    cursorAccentColor,
  ]);

  const projectWithCurrentRecording = useCallback((baseProject: EditorProject, touch = true): EditorProject => {
    const timestamp = touch ? nowIso() : baseProject.updatedAt;
    const updateItem = (item: ProjectRecording): ProjectRecording =>
      item.id === activeRecordingId
        ? {
            ...item,
            duration: timelineDuration,
            videoUrl: item.videoUrl ?? recordedVideoUrl ?? null,
            cursorDatasetPath: cursorDatasetPath ?? item.cursorDatasetPath ?? null,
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
    cursorDatasetPath,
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
    if (isDevDemo) return;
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
  }, [isDevDemo, recentProjects]);

  const persistProject = useCallback((nextProject: EditorProject, state: SaveState = "saved") => {
    setSaveState(state === "autosaved" ? "saving" : "saving");
    window.setTimeout(() => {
      if (isDevDemo) {
        savedSnapshotRef.current = JSON.stringify(nextProject);
        setProject(nextProject);
        setLastSavedAt(nextProject.updatedAt);
        setHasUnsavedChanges(false);
        setDirtyRecordingIds(new Set());
        setSaveState(state);
        return;
      }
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
  }, [isDevDemo]);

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
    setTimelineIfChanged(recording.state.timeline);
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
    setUseCustomCursor(
      recording.state.cursor.useCustomCursor ??
        (capabilities.supportsCursorReplacement && !isBrowserFallback)
    );
    setEnableClickEffect(recording.state.cursor.enableClickEffect);
    setFollowCursorZoom(recording.state.cursor.followCursorZoom);
    setSmartCamera(normalizeSmartCamera(recording.state.cursor.smartCamera));
    setShowCursor(recording.state.cursor.showCursor ?? true);
    setCursorScale([recording.state.cursor.cursorScale ?? 1.0]);

    // Restore the editor-selected cursor pack, if this project has one. Marked as
    // a deliberate pick so the "adopt the incoming prop" effect above does not
    // immediately overwrite it with the recorded pack.
    if (recording.state.cursor.cursorSourceMode !== undefined) {
      hasUserPickedPack.current = true;
      setEditorCursorSourceMode(recording.state.cursor.cursorSourceMode);
    }
    if (recording.state.cursor.cursorPackId !== undefined) {
      hasUserPickedPack.current = true;
      setEditorCursorPackId(recording.state.cursor.cursorPackId ?? null);
    }
    setCursorShadowEnabled(recording.state.cursor.shadowEnabled ?? true);
    setCursorSpotlightEnabled(recording.state.cursor.spotlightEnabled ?? false);
    setCursorClickAnimationEnabled(recording.state.cursor.clickAnimationEnabled ?? true);
    setCursorSmoothMotionEnabled(recording.state.cursor.smoothMotionEnabled ?? false);
    setCursorSpeedScaleEnabled(recording.state.cursor.speedScaleEnabled ?? false);
    setCursorSmoothingStrength(recording.state.cursor.smoothingStrength ?? 50);
    setCursorSmoothingAlgorithm(recording.state.cursor.smoothingAlgorithm ?? "catmull-rom");
    setCursorVelocityAwareness((recording.state.cursor.smoothingVelocityAwareness ?? 0.8) * 100);
    setCursorMaxLagPixels(recording.state.cursor.smoothingMaxLagPixels ?? 20);
    setCursorShowTrail(recording.state.cursor.showTrail ?? false);
    setCursorStyle(recording.state.cursor.cursorStyle ?? "default");
    setCursorColor(recording.state.cursor.cursorColor ?? "#ffffff");
    setCursorAccentColor(recording.state.cursor.accentColor ?? "#fbbf24");
    setIsAudioMuted(recording.state.audio.muted);
    setNoiseStrength(recording.state.audio.noiseStrength);
    setSmoothing(recording.state.audio.smoothing);
    setWebcamShapeState(recording.state.camera.shape);
    /**
     * Restore the Free Pan & Zoom framing.
     *
     * Two-part, because the mode flag and the transform are separate pieces of
     * state and the transform is mirrored through a ref:
     *   1. Seed the ref and switch the mode on, so the component's
     *      `isFreeMode`/`onFreeModeChange` contract is satisfied and the layer
     *      adopts the restored transform.
     *   2. Leave the ref alone afterwards — the component reports the live
     *      transform back through `onTransformChange` on the next change, and
     *      until then this seeded value is exactly right.
     *
     * `?? CARD_PAN_ZOOM_LOCKED` is the backwards-compat seam: project files
     * written before this feature have no `cardPanZoom`, and must load
     * cover-bound rather than crash.
     */
    const restoredCardPanZoom = normalizeCardPanZoom(
      recording.state.cardPanZoom,
    );
    cardPanZoomRef.current = restoredCardPanZoom;
    setCoverZoom(restoredCardPanZoom.coverZoom ?? 1);
    setIsFreePanZoomEnabled(restoredCardPanZoom.enabled);
    // A fresh object literal is the token the preview layer keys off — see
    // `restoredCardTransform`. Always set, even for a locked descriptor, so
    // re-opening the same project re-seeds rather than relying on a stale value.
    setRestoredCardTransform({
      zoomLevel: restoredCardPanZoom.zoom,
      position: { x: restoredCardPanZoom.x, y: restoredCardPanZoom.y },
    });
    // `?? "bleed"` is the backwards-compat seam: files written before the edge
    // policy existed get the current default rather than being pinned to
    // "contain", which would leave an older project feeling trapped.
    setCardEdgeMode(recording.state.cardEdgeMode ?? "bleed");
    // Only restore when the saved state has captions, so a fresh recording's
    // live captions aren't wiped by an older project format.
    if (recording.state.captions) setCaptions(normalizeCues(recording.state.captions));
    if (recording.state.captionStyle) setCaptionStyle({ ...DEFAULT_CAPTION_STYLE, ...recording.state.captionStyle });
    setCameraLayouts(recording.state.camera?.layouts ?? []);
    {
      const restoredStyle = normalizeCameraStyle(
        recording.state.camera?.style,
        recording.state.camera?.shape
      );
      setCameraStyleState(restoredStyle);
      setWebcamShapeState(restoredStyle.roundness >= 0.999 ? "ellipse" : "rectangle");
    }
    setSelectedLayoutId(null);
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
  }, [setAutoZoom, capabilities, isBrowserFallback]);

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

      // Show the opened project's active recording (loading its video from
      // disk if needed) unless it's already the one on screen.
      const openedActive = getProjectItem(openedProject, openedProject.activeRecordingId);
      if (onOpenRecordingTab && openedActive?.sessionId && openedActive.sessionId !== sessionId) {
        const info: TabSwitchInfo = {
          dirtyRecordingIds: [],
          savedSnapshot: JSON.stringify(openedProject),
        };
        window.sessionStorage.setItem(TAB_SWITCH_KEY, JSON.stringify(info));
        void onOpenRecordingTab({
          sessionId: openedActive.sessionId,
          media: openedActive.media ?? null,
        }).then((ok) => {
          if (!ok) {
            window.sessionStorage.removeItem(TAB_SWITCH_KEY);
            setFileSaveError(`Couldn't load the video for "${openedActive.name}". Its recording files may have been moved or deleted.`);
          }
        });
      }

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
  }, [applyRecordingState, onOpenRecordingTab, sessionId, updateRecentProjectFile]);

  useEffect(() => {
    if (!initialProjectFilePath) return;
    void handleOpenProject(initialProjectFilePath);
  }, [handleOpenProject, initialProjectFilePath]);

  /**
   * If `recordingId` belongs to a different recording (its own video), store
   * the project and hand off to the page, which remounts the editor for that
   * recording. Returns true when it handed off.
   */
  const handOffToRecordingTab = useCallback((baseProject: EditorProject, recordingId: string): boolean => {
    const target = getProjectItem(baseProject, recordingId);
    if (!target?.sessionId || !sessionId || target.sessionId === sessionId || !onOpenRecordingTab) {
      return false;
    }

    const nextProject: EditorProject = {
      ...baseProject,
      activeRecordingId: recordingId,
      openTabs: baseProject.openTabs.includes(recordingId)
        ? baseProject.openTabs
        : [...baseProject.openTabs, recordingId],
    };
    writeStoredProject(PROJECT_STORAGE_KEY, nextProject);
    writeStoredProject(PROJECT_AUTOSAVE_KEY, nextProject);
    const info: TabSwitchInfo = {
      dirtyRecordingIds: Array.from(new Set([...dirtyRecordingIds, ...(hasUnsavedChanges ? [activeRecordingId] : [])])),
      savedSnapshot: savedSnapshotRef.current,
    };
    window.sessionStorage.setItem(TAB_SWITCH_KEY, JSON.stringify(info));

    void onOpenRecordingTab({ sessionId: target.sessionId, media: target.media ?? null }).then((ok) => {
      if (!ok) {
        window.sessionStorage.removeItem(TAB_SWITCH_KEY);
        setFileSaveError(`Couldn't open "${target.name}". Its video file may have been moved or deleted.`);
      }
    });
    return true;
  }, [activeRecordingId, dirtyRecordingIds, hasUnsavedChanges, onOpenRecordingTab, sessionId]);

  const handleSelectRecording = useCallback((recordingId: string) => {
    if (recordingId === activeRecordingId) return;

    const nextProject = projectWithCurrentRecording(project, false);
    if (handOffToRecordingTab(nextProject, recordingId)) return;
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
  }, [activeRecordingId, applyRecordingState, handOffToRecordingTab, project, projectWithCurrentRecording]);

  // ── Link this editor's recording to a project tab (once per mount) ──────
  // Each recording gets its own tab. Coming back to a tab restores its edits;
  // a recording the project hasn't seen yet opens as a new tab.
  const linkedSessionRef = useRef<string | null>(null);
  useEffect(() => {
    if (!sessionId || isDevDemo || linkedSessionRef.current === sessionId) return;
    linkedSessionRef.current = sessionId;

    const switchInfo = readTabSwitchInfo();
    window.sessionStorage.removeItem(TAB_SWITCH_KEY);
    // Back in the editor: the recorder's "Back to editor" is no longer needed.
    clearReturnToEditor();

    const active = getProjectItem(project, project.activeRecordingId);
    const existing =
      active?.sessionId === sessionId
        ? active
        : project.recordings.find((item) => item.sessionId === sessionId);

    let nextProject: EditorProject;
    let restore: ProjectRecording | undefined;
    if (existing) {
      nextProject = {
        ...project,
        activeRecordingId: existing.id,
        openTabs: project.openTabs.includes(existing.id)
          ? project.openTabs
          : [...project.openTabs, existing.id],
        recordings: project.recordings.map((item) =>
          item.id === existing.id && !item.media && media ? { ...item, media } : item
        ),
      };
      restore = existing;
    } else if (active && !active.sessionId) {
      // Fresh project, or one saved before tabs had their own video: this
      // recording becomes the active tab.
      nextProject = {
        ...project,
        recordings: project.recordings.map((item) =>
          item.id === active.id ? { ...item, sessionId, media, cursorDatasetPath: cursorDatasetPath ?? item.cursorDatasetPath } : item
        ),
      };
    } else {
      const created = {
        ...createProjectRecording(`Recording ${project.recordings.length + 1}`, "recording", recordedVideoUrl ?? null),
        sessionId,
        media,
        cursorDatasetPath,
      };
      nextProject = {
        ...project,
        activeRecordingId: created.id,
        openTabs: [...project.openTabs, created.id],
        recordings: [...project.recordings, created],
        updatedAt: nowIso(),
      };
    }

    setProject(nextProject);
    setActiveRecordingId(nextProject.activeRecordingId);
    if (switchInfo) {
      savedSnapshotRef.current = switchInfo.savedSnapshot;
      setDirtyRecordingIds(new Set(switchInfo.dirtyRecordingIds));
    }
    writeStoredProject(PROJECT_STORAGE_KEY, nextProject);

    if (restore?.state) {
      const saved = restore;
      const state = saved.state!;
      // After the timeline-sync effect has built the default timeline for
      // this video, put the tab's own edits back on top.
      window.requestAnimationFrame(() => {
        applyRecordingState({
          ...saved,
          state: {
            ...state,
            timeline: retargetTimelineSources(state.timeline, recordedVideoUrl, cameraVideoUrl),
          },
        });
      });
    }
    // Mount-time linking only; later prop changes don't re-link.
  }, [sessionId]);

  const handleNewRecording = useCallback((kind: NewRecordingKind) => {
    if (kind === "screen" || kind === "screen-camera") {
      const nextProject = projectWithCurrentRecording(project);
      writeStoredProject(PROJECT_STORAGE_KEY, nextProject);
      writeStoredProject(PROJECT_AUTOSAVE_KEY, nextProject);
      window.sessionStorage.setItem("recordscreen.recordingKind", kind);
      // Let the recorder offer a way back to this tab without recording.
      if (sessionId) {
        rememberReturnToEditor({
          sessionId,
          media: getProjectItem(nextProject, activeRecordingId)?.media ?? media,
          name: getProjectItem(nextProject, activeRecordingId)?.name ?? "your recording",
        });
      }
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
    activeRecordingId,
    applyRecordingState,
    currentRecordingState,
    media,
    navigate,
    project,
    projectWithCurrentRecording,
    recordedVideoUrl,
    sessionId,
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

    if (
      nextActiveId &&
      nextActiveId !== activeRecordingId &&
      handOffToRecordingTab(
        {
          ...nextProject,
          recordings: nextRecordings,
          openTabs: nextProject.openTabs.filter((id) => id !== recordingId),
          updatedAt: nowIso(),
        },
        nextActiveId
      )
    ) {
      return;
    }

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
  }, [activeRecordingId, applyRecordingState, handOffToRecordingTab, project, projectWithCurrentRecording]);

  const handleCloseTab = useCallback((recordingId: string) => {
    if (project.openTabs.length <= 1) return;

    const nextProject = projectWithCurrentRecording(project, false);
    const nextOpenTabs = nextProject.openTabs.filter((id) => id !== recordingId);

    const closedActiveTab = recordingId === activeRecordingId;
    const nextActiveId = closedActiveTab
      ? nextOpenTabs[Math.max(0, nextProject.openTabs.indexOf(recordingId) - 1)] ?? nextOpenTabs[0]
      : activeRecordingId;
    const nextRecording = getProjectItem(nextProject, nextActiveId);

    if (
      closedActiveTab &&
      handOffToRecordingTab({ ...nextProject, openTabs: nextOpenTabs, updatedAt: nowIso() }, nextActiveId)
    ) {
      return;
    }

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
  }, [activeRecordingId, applyRecordingState, handOffToRecordingTab, project, projectWithCurrentRecording]);

  // ── Join recordings end to end ────────────────────────────────────────────
  const joinCandidates = useMemo<JoinCandidate[]>(
    () =>
      project.recordings.map((recording) => ({
        id: recording.id,
        name: recording.name,
        duration:
          recording.id === activeRecordingId
            ? timelineDuration
            : recording.duration ||
              (recording.sessionId
                ? useEditorSessionStore.getState().sessions[recording.sessionId]?.asset.duration ?? 0
                : 0),
        available: Boolean(recording.media),
      })),
    [activeRecordingId, project.recordings, timelineDuration]
  );

  /** Pulls the recordings of another .rec project into this one (as tabs). */
  const handleAddRecordingsFromProject = useCallback(async (): Promise<string[]> => {
    try {
      const selection = await nativeBridge.selectProjectOpenPath();
      if (selection.canceled || !selection.filePath) return [];
      const result = await nativeBridge.readProjectFromPath(selection.filePath);
      const other = parseProjectFile(result.contents);
      const known = new Set(project.recordings.map((r) => r.sessionId).filter(Boolean));
      const imported = other.recordings
        .filter((r) => r.media && !(r.sessionId && known.has(r.sessionId)))
        .map((r) => ({
          ...r,
          id: createWorkspaceId("recording"),
          name: `${r.name} (${other.name})`,
        }));
      if (imported.length === 0) {
        setJoinError(`“${other.name}” has no recordings that can be added.`);
        return [];
      }
      setJoinError(null);
      setProject((prev) => ({
        ...prev,
        recordings: [...prev.recordings, ...imported],
        updatedAt: nowIso(),
      }));
      setHasUnsavedChanges(true);
      return imported.map((r) => r.id);
    } catch (error) {
      setJoinError(error instanceof Error ? error.message : "Couldn't read that project");
      return [];
    }
  }, [project.recordings]);

  const handleJoinRecordings = useCallback(async (orderedIds: string[]) => {
    const base = projectWithCurrentRecording(project, false);
    const clips = orderedIds
      .map((id) => getProjectItem(base, id))
      .filter((r): r is ProjectRecording => Boolean(r?.media));
    if (clips.length < 2) return;

    setJoinBusy(true);
    setJoinError(null);
    setJoinProgress(0);
    try {
      const trims = clips.map((r) => {
        const screen = r.state?.timeline.clips.find((c) => c.id === SCREEN_CLIP_ID);
        return { start: screen?.start ?? 0, end: screen?.end ?? null };
      });
      const result = await nativeBridge.joinRecordings(
        {
          clips: clips.map((r, i) => ({
            nativeSessionId: r.media!.nativeSessionId,
            screenFile: r.media!.screenFile,
            cameraFile: r.media!.cameraFile ?? null,
            cursorDatasetPath: r.media!.cursorDatasetPath ?? r.cursorDatasetPath ?? null,
            trimStart: trims[i].start,
            trimEnd: trims[i].end,
          })),
        },
        setJoinProgress
      );
      if (!("media" in result)) throw new Error("error" in result ? result.error : "Joining failed");

      // Each clip keeps its own zooms and camera moves, shifted into place.
      const sessions = useEditorSessionStore.getState().sessions;
      const edits = joinClipEdits(
        clips.map((r) => ({
          zoomKeyframes:
            r.state?.zoomKeyframes ?? (r.sessionId ? sessions[r.sessionId]?.zoomKeyframes : undefined) ?? [],
          cameraKeyframes:
            r.state?.cameraKeyframes ?? (r.sessionId ? sessions[r.sessionId]?.cameraKeyframes : undefined) ?? [],
          captions:
            r.state?.captions ?? (r.sessionId ? sessions[r.sessionId]?.captions : undefined) ?? [],
        })),
        result
      );

      const joinedSessionId = `video-joined-${Date.now()}`;
      await loadRecordingSessionFromDisk(joinedSessionId, result.media);
      useEditorSessionStore.getState().patchSession(joinedSessionId, {
        zoomKeyframes: edits.zoomKeyframes,
        cameraKeyframes: result.joinedCamera ? edits.cameraKeyframes : [],
        captions: edits.captions,
      });

      const joined: ProjectRecording = {
        ...createProjectRecording(
          `Joined: ${clips.map((r) => r.name).join(" + ")}`.slice(0, 80),
          "recording",
          null,
          result.duration
        ),
        sessionId: joinedSessionId,
        media: result.media,
        cursorDatasetPath: result.media.cursorDatasetPath,
      };
      const nextProject: EditorProject = {
        ...base,
        recordings: [...base.recordings, joined],
        openTabs: [...base.openTabs, joined.id],
        updatedAt: nowIso(),
      };
      setJoinDialogOpen(false);
      if (!handOffToRecordingTab(nextProject, joined.id)) {
        setProject(nextProject);
      }
    } catch (error) {
      setJoinError(error instanceof Error ? error.message : "Joining failed");
    } finally {
      setJoinBusy(false);
    }
  }, [handOffToRecordingTab, project, projectWithCurrentRecording]);

  /** Close a tab, asking to save first if it has unsaved edits. */
  const requestCloseTab = useCallback((recordingId: string) => {
    const isDirty =
      dirtyRecordingIds.has(recordingId) ||
      (recordingId === activeRecordingId && hasUnsavedChanges);
    if (isDirty) {
      setCloseTabPromptId(recordingId);
      return;
    }
    handleCloseTab(recordingId);
  }, [activeRecordingId, dirtyRecordingIds, handleCloseTab, hasUnsavedChanges]);

  const handleCloseOtherTabs = useCallback((recordingId: string) => {
    const nextProject = projectWithCurrentRecording(project, false);
    const nextRecording = getProjectItem(nextProject, recordingId);
    if (!nextRecording) return;
    if (
      recordingId !== activeRecordingId &&
      handOffToRecordingTab({ ...nextProject, openTabs: [recordingId], updatedAt: nowIso() }, recordingId)
    ) {
      return;
    }

    setProject({
      ...nextProject,
      activeRecordingId: recordingId,
      openTabs: [recordingId],
      updatedAt: nowIso(),
    });
    setActiveRecordingId(recordingId);
    applyRecordingState(nextRecording);
    setHasUnsavedChanges(true);
  }, [activeRecordingId, applyRecordingState, handOffToRecordingTab, project, projectWithCurrentRecording]);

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
    if (isDevDemo) return;
    window.localStorage.setItem(PROJECT_OPEN_FLAG_KEY, "true");

    const markClosed = () => {
      window.localStorage.setItem(PROJECT_OPEN_FLAG_KEY, "false");
    };

    window.addEventListener("beforeunload", markClosed);
    return () => {
      markClosed();
      window.removeEventListener("beforeunload", markClosed);
    };
  }, [isDevDemo]);

  useEffect(() => {
    if (isDevDemo) return;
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
  }, [activeRecordingId, isDevDemo, project, projectWithCurrentRecording]);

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

  // ── AI agent / MCP editor tools (src/agent/editorBridge.ts) ──────────────
  useAgentEditorBridge({
    getState: () => ({
      project: project.name,
      recordings: project.recordings.length,
      durationSeconds: Math.round((timelineDuration || videoDuration || 0) * 10) / 10,
      playheadSeconds: Math.round(currentTime * 10) / 10,
      playing: isPlaying,
      style: {
        aspectRatio: autoFit ? `auto (${aspectRatio})` : aspectRatio,
        paddingPx: cardPaddingPx,
        borderRadius: borderRadius[0] ?? 0,
        shadow: shadow[0] ?? 0,
        background: customBackgroundFill?.kind === "solid" ? customBackgroundFill.color : backgroundId,
        backgroundMode,
      },
      zoom: {
        autoZoom,
        followCursor: followCursorZoom,
        clickZoomStrength: clickZoomStrength[0],
        keyframes: editableKeyframes.length,
        lastAiTune: aiTuneMessage,
      },
      cursor: {
        visible: showCursor,
        scale: cursorScale[0] ?? 1,
        clickAnimation: cursorClickAnimationEnabled,
        spotlight: cursorSpotlightEnabled,
        smoothMotion: cursorSmoothMotionEnabled,
      },
      captions: {
        count: captions.length,
        visible: captionStyle.visible,
        status: captionGeneration.statusLabel ?? captionGeneration.state.phase,
        error: captionGeneration.state.phase === "error" ? captionGeneration.state.message : null,
      },
    }),
    play: () => {
      if (videoRef.current?.paused) togglePlay();
    },
    pause: () => {
      if (videoRef.current && !videoRef.current.paused) togglePlay();
    },
    seek: seekToTime,
    setStyle: (patch) => {
      if (patch.aspectRatio === "auto") {
        setAutoFit(true);
        if (videoRef.current?.videoWidth) setAspectRatio(detectBestRatio(videoRef.current));
      } else if (patch.aspectRatio) {
        setAspectRatio(patch.aspectRatio);
        setAutoFit(false);
      }
      if (typeof patch.paddingPx === "number") setCardPaddingPx(Math.round(patch.paddingPx));
      if (typeof patch.borderRadius === "number") setBorderRadius([patch.borderRadius]);
      if (typeof patch.shadow === "number") setShadow([patch.shadow]);
      if (patch.backgroundPreset) {
        setCustomBackgroundFill(null);
        setBackgroundId(patch.backgroundPreset);
        setBackgroundMode("color");
      }
      if (patch.backgroundColor) {
        setCustomBackgroundFill({ kind: "solid", color: patch.backgroundColor });
        setBackgroundId("custom-solid");
        setBackgroundMode("color");
      }
    },
    setZoom: (patch) => {
      if (typeof patch.autoZoom === "boolean") setAutoZoom(patch.autoZoom);
      if (typeof patch.followCursor === "boolean") setFollowCursorZoom(patch.followCursor);
      if (typeof patch.clickZoomStrength === "number") setClickZoomStrength([patch.clickZoomStrength]);
    },
    aiTuneZoom: handleAiTuneZoom,
    setCursor: (patch) => {
      if (typeof patch.visible === "boolean") setShowCursor(patch.visible);
      if (typeof patch.scale === "number") setCursorScale([patch.scale]);
      if (typeof patch.clickAnimation === "boolean") setCursorClickAnimationEnabled(patch.clickAnimation);
      if (typeof patch.spotlight === "boolean") setCursorSpotlightEnabled(patch.spotlight);
      if (typeof patch.smoothMotion === "boolean") setCursorSmoothMotionEnabled(patch.smoothMotion);
    },
    generateCaptions: () => captionGeneration.generate(),
    setCaptionsVisible: (visible) => setCaptionStyle((prev) => ({ ...prev, visible })),
    clearCaptions: () => setCaptions([]),
    openExport: () => {
      if (!editorActionsRef?.current) throw new Error("Export isn't available in this view.");
      editorActionsRef.current.export();
    },
    save: () => handleSaveProject(),
    openRecorder: () => handleNewRecording("screen"),
  });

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
            cameraFreeFloat: isFreeFloatEnabled,
            cardPanZoom: cardPanZoomRef.current,
            smartCameraTrack: smartExportRef.current.track,
            zoomMotionBlur: smartExportRef.current.motionBlur,
            cursorPackId: editorCursorPackId,
            cursorSourceMode: editorCursorSourceMode,
            cursorSettings: {
              visible: showCursor,
              // Without these the export never knew the cursor style, so a dot or
              // ring cursor (and its colours) shown in the preview was dropped.
              cursorStyle,
              cursorColor,
              accentColor: cursorAccentColor,
              scale: cursorScale[0] ?? 1.0,
              shadowEnabled: cursorShadowEnabled,
              spotlightEnabled: cursorSpotlightEnabled,
              clickAnimationEnabled: cursorClickAnimationEnabled,
              smoothMotionEnabled: cursorSmoothMotionEnabled,
              speedScaleEnabled: cursorSpeedScaleEnabled,
              smoothingStrength: cursorSmoothingStrength,
              smoothingAlgorithm: cursorSmoothingAlgorithm,
              smoothingVelocityAwareness: cursorVelocityAwareness / 100,
              smoothingMaxLagPixels: cursorMaxLagPixels,
              smoothingMode: "postprocess",
              showTrail: cursorShowTrail,
              trailLength: 4,
              trailFade: 0.18,
            },
          }),
        back: onBack,
        recentProjects,
        projectFilePath,
      };
    }
  });

  // -- Camera bubble � one piece of content, two placements ----------------
  // The bubble's internals never change between modes. Only the wrapper does,
  // and the wrapper is what decides whether the cover card can clip it.
  // Camera style in the preview: Roundness, Mirror camera, and Camera during
  // zoom (the bubble shrinks toward its corner). Same helper as the export.
  const previewCameraMirrored = cameraVideoUrl ? cameraStyle.mirror : true;
  const styledInlineCamera = cameraRect
    ? styledBubble(
        cameraRect,
        { x: 0, y: 0, width: previewSurfaceSize.width, height: previewSurfaceSize.height },
        cameraStyle,
        cameraZoomScale
      )
    : null;
  const styledFreeCamera =
    cameraFreePlacement && cameraScene
      ? styledBubble(
          {
            x: cameraFreePlacement.left,
            y: cameraFreePlacement.top,
            width: cameraFreePlacement.width,
            height: cameraFreePlacement.height,
          },
          { x: 0, y: 0, width: cameraScene.scene.width, height: cameraScene.scene.height },
          cameraStyle,
          cameraZoomScale
        )
      : null;

  const cameraBubbleContent = (
    <>
      <div
        className="w-full h-full overflow-hidden"
        style={{ borderRadius: styledInlineCamera?.radius ?? styledFreeCamera?.radius ?? 9999 }}
      >
        {(hasCameraTrack || webcamStream) ? (
          <WebcamVideo
            stream={webcamStream}
            src={cameraVideoUrl}
            syncTime={currentTime}
            playing={isPlaying}
            className={cn(
              "camera-fill w-full h-full object-cover",
              previewCameraMirrored ? "scale-x-[-1]" : ""
            )}
          />
        ) : (
          <div className="w-full h-full bg-gradient-to-br from-lime-800/80 to-pink-800/80 flex items-center justify-center">
            <Camera01Icon className="h-6 w-6 text-text-2" />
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
    </>
  );

  /**
   * Restricted placement � rendered as a child of the cover card, exactly where
   * it has always lived. `.preview-frame.dynamic` carries `overflow: hidden` and
   * `clip-path: inset(0 round Npx)`, so the card still crops the bubble and its
   * resize handle (which deliberately pokes 6px past the edge).
   *
   * Being inside the card also means it rides the Free Pan & Zoom transform —
   * the bubble stays glued to the recording it is overlaid on. `drawCameraLayer`
   * mirrors that by applying `cardTransform` unless `cameraFreeFloat` is set.
   */
  const inlineCameraLayer =
    showWebcam && cameraRect && !isFreeFloatEnabled && !previewLayoutFrame ? (
      <div
        onMouseDown={handleCameraDragStart}
        style={{
          position: "absolute",
          top: styledInlineCamera?.rect.y ?? cameraRect.y,
          left: styledInlineCamera?.rect.x ?? cameraRect.x,
          width: styledInlineCamera?.rect.width ?? cameraRect.width,
          height: styledInlineCamera?.rect.height ?? cameraRect.height,
          borderRadius: styledInlineCamera?.radius ?? 9999,
          cursor: "grab",
        }}
        className="z-20 overflow-visible border-2 border-border/20 shadow-xl select-none"
      >
        {cameraBubbleContent}
      </div>
    ) : null;

/**
   * Free placement — hoisted to `.composition`, a direct child of the main
   * preview wrapper and a *sibling* of the pan/zoom layer that holds the card.
   *
   * Why here and not deeper:
   *
   *  - Escapes the clip. `.preview-frame.dynamic` sets both `overflow: hidden`
   *    and `clip-path: inset(0 round Npx)`, so a bubble inside the card is
   *    cropped. `PreviewCanvasPanZoom` — the card's parent — sets neither in
   *    Free Pan & Zoom mode, so hoisting one level up is enough. No portal
   *    needed, and the bubble stays in the React tree where its state and
   *    events already live.
   *
   *  - Escapes the *card's* pan/zoom transform, which is the whole point of
   *    sitting out here rather than inside the layer. The recording's
   *    interactive framing lives on that layer's motion element, so a bubble
   *    inside it would be dragged and scaled along with the card. The export
   *    compositor draws the free-floating bubble outside `applyCardTransform`
   *    for the same reason — it is authored in scene coordinates.
   *
   *  - Escapes the zoom transforms *structurally*. The recording's director
   *    zoom lives on a `motion.div` that wraps only the `<video>` (see the video
   *    layer below). Anything outside `.preview-frame.dynamic` is therefore not
   *    a descendant of it, so keyframe zoom, auto-zoom and cursor follow-zoom
   *    cannot scale or translate the PiP. The only transform on a shared
   *    ancestor is `.composition`'s static `translateZ(0)`, a GPU hint that
   *    applies equally to every layer.
   *
   *  - Floats above the recording. `.composition` is a stacking context (it has
   *    `translateZ(0)`) and the pan/zoom layer sits at z-index auto inside it,
   *    so the bubble's positive z-index clears it.
   *
   * `.composition` does set `overflow: hidden`, but the free-float boundary *is*
   * the composition, so the bubble can never reach an edge that would clip it.
   */
  const freeCameraLayer =
    showWebcam && isFreeFloatEnabled && cameraFreePlacement && !previewLayoutFrame ? (
      <div
        onMouseDown={handleCameraDragStart}
        style={{
          position: "absolute",
          left: styledFreeCamera?.rect.x ?? cameraFreePlacement.left,
          top: styledFreeCamera?.rect.y ?? cameraFreePlacement.top,
          width: styledFreeCamera?.rect.width ?? cameraFreePlacement.width,
          height: styledFreeCamera?.rect.height ?? cameraFreePlacement.height,
          borderRadius: styledFreeCamera?.radius ?? 9999,
          zIndex: Z_INDEX.cameraFreeFloat,
          cursor: "grab",
        }}
        className="overflow-visible border-2 border-border/20 shadow-xl select-none"
      >
        {cameraBubbleContent}
      </div>
    ) : null;

  /**
   * Camera in a layout (Fullscreen camera, Split screen, Camera cutout, or
   * mid-transition). Lives in `.composition` like the free-float bubble, at
   * scene coordinates from `previewLayoutFrame` — the same rect the export
   * draws. The bubble layers above step aside while this one is shown.
   */
  const layoutCameraLayer =
    previewLayoutFrame && previewLayoutFrame.camera.opacity > 0.002 && (hasCameraTrack || webcamStream) ? (
      <div
        style={{
          position: "absolute",
          left: previewLayoutFrame.camera.rect.x,
          top: previewLayoutFrame.camera.rect.y,
          width: previewLayoutFrame.camera.rect.width,
          height: previewLayoutFrame.camera.rect.height,
          opacity: Math.min(1, previewLayoutFrame.camera.opacity),
          zIndex: Z_INDEX.cameraFreeFloat,
          pointerEvents: "none",
        }}
        aria-hidden="true"
      >
        {/* The normal camera panel. Fades out as Camera cutout fades in,
            once the cut-out frames are ready. */}
        <div
          ref={cutoutSourceRef}
          className="border-2 border-border/20 shadow-xl"
          style={{
            position: "absolute",
            inset: 0,
            borderRadius: previewLayoutFrame.camera.radius,
            overflow: "hidden",
            opacity: cutoutReady ? 1 - previewCutout : 1,
          }}
        >
          <WebcamVideo
            stream={webcamStream}
            src={cameraVideoUrl}
            syncTime={currentTime}
            playing={isPlaying}
            className={cn("camera-fill w-full h-full object-cover", previewCameraMirrored ? "scale-x-[-1]" : "")}
          />
        </div>
        {previewCutout > 0.001 ? (
          <CutoutCameraCanvas
            sourceRef={cutoutSourceRef}
            width={previewLayoutFrame.camera.rect.width}
            height={previewLayoutFrame.camera.rect.height}
            mirrored={previewCameraMirrored}
            active
            cutout={previewCutout}
            onReady={setCutoutReady}
            style={{ opacity: cutoutReady ? 1 : 0 }}
          />
        ) : null}
      </div>
    ) : null;

  return (
    <>
    <div
      data-theme={resolvedTheme}
      data-theme-preference={themePreference}
      data-workspace-mode={workspaceMode}
      className={cn(
        "app-shell sr-theme screenrec-editor fixed inset-0 z-50 flex flex-col",
        resolvedTheme === "dark" ? "dark" : "",
      )}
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
              <CheckmarkCircle02Icon className="mx-auto h-6 w-6 text-ok-token" />
            )}
            {projectOpenStatus.state === "error" && (
              <Alert02Icon className="mx-auto h-6 w-6 text-accent-token" />
            )}
            <div className={cn("mt-3 text-sm font-semibold text-text")}>
              {projectOpenStatus.message}
            </div>
          </div>
        </div>
      )}
      <JoinRecordingsDialog
        open={joinDialogOpen}
        onOpenChange={setJoinDialogOpen}
        candidates={joinCandidates}
        initialSelection={project.openTabs.filter((id) => getProjectItem(project, id)?.media)}
        busy={joinBusy}
        progress={joinProgress}
        error={joinError}
        onAddFromProject={handleAddRecordingsFromProject}
        onJoin={(ids) => void handleJoinRecordings(ids)}
      />
      <AlertDialog
        open={closeTabPromptId !== null}
        onOpenChange={(open) => {
          if (!open) setCloseTabPromptId(null);
        }}
      >
        <AlertDialogContent style={{ background: "var(--panel-bg)", borderColor: "var(--border-color)" }}>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Save changes to “{getProjectItem(project, closeTabPromptId ?? "")?.name ?? "this recording"}”?
            </AlertDialogTitle>
            <AlertDialogDescription>
              This tab has edits that aren’t saved to the project file yet.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <Button
              variant="outline"
              onClick={() => {
                const id = closeTabPromptId;
                setCloseTabPromptId(null);
                if (id) handleCloseTab(id);
              }}
            >
              Close without saving
            </Button>
            <Button
              onClick={async () => {
                const id = closeTabPromptId;
                setCloseTabPromptId(null);
                await handleSaveProject();
                if (id) handleCloseTab(id);
              }}
            >
              Save and close
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <CaptionsPanel
        open={captionsPanel.open}
        onOpenChange={(open) => setCaptionsPanel((prev) => ({ ...prev, open }))}
        focusCueId={captionsPanel.focusCueId}
        cues={captions}
        onCuesChange={setCaptions}
        style={captionStyle}
        onStyleChange={setCaptionStyle}
        currentTime={currentTime}
        duration={timelineDuration}
        onSeek={seekToTime}
        generation={captionGeneration.state}
        generationLabel={captionGeneration.statusLabel}
        isGenerating={captionGeneration.isBusy}
        onGenerate={() => void captionGeneration.generate()}
        onCancelGeneration={captionGeneration.cancel}
        trimStart={screenClip?.start ?? 0}
        trimEnd={screenClip?.end ?? timelineDuration}
        recordingName={activeRecording?.name}
      />
      {showRecoveryPrompt && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center bg-background/45 px-4 backdrop-blur-sm">
          <div
            className="w-full max-w-md rounded-2xl border p-5 shadow-2xl"
            style={{ background: "var(--panel-bg)", borderColor: "var(--border-color)" }}
          >
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent-text">
                <RotateLeft01Icon className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <h2 className={cn("text-base font-semibold text-text")}>Recover Project?</h2>
                <p className={cn("mt-1 text-sm leading-6 text-text-2")}>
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
              <SparklesIcon className="h-5 w-5 text-accent-text" />
              Coming Soon
            </DialogTitle>
            <DialogDescription className="mt-2 text-sm leading-relaxed">
              {comingSoonFeature ?? "This feature"} is currently under development and will be available in a future update.
            </DialogDescription>
          </DialogHeader>
        </DialogContent>
      </Dialog>

      <div
        className="editor-topbar shrink-0 border-b backdrop-blur-sm cursor-auto"
        style={{
          borderColor: "var(--border-color)",
          background: "var(--panel-bg)",
          padding: "0 16px",
        }}
      >
        <div className="editor-topbar__grid grid grid-cols-[1fr_auto_1fr] items-center gap-4">
          <div className="editor-history-actions" aria-label="Project history">
              <button type="button" className="editor-brand" onClick={onBack} aria-label="Back to ScreenRec home" title="ScreenRec">
                ScreenRec
              </button>
              <span className="editor-topbar-divider" aria-hidden="true" />
              {/* Undo and redo are not backed by an editor history store yet. */}
              <button type="button" className="editor-history-action" aria-label="Undo" title="Undo history is not available yet" disabled>
                <Undo02Icon className="h-4 w-4" aria-hidden="true" />
              </button>
              <button type="button" className="editor-history-action" aria-label="Redo" title="Redo history is not available yet" disabled>
                <Redo02Icon className="h-4 w-4" aria-hidden="true" />
              </button>
          </div>

          <div className="editor-topbar__project">
          <ProjectHeader
            projectName={project.name}
            projectMetadata={{
              name: project.name,
              filePath: projectFilePath,
              lastSavedLabel: fileSaveError ?? saveStatusLabel,
              recordingsCount: project.recordings.length,
            }}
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
            showBack={false}
          />
          {fileSaveError && <span className="editor-save-error" title={fileSaveError}><Alert02Icon className="h-3 w-3" />{fileSaveError}</span>}
          </div>

          <div className="flex items-center justify-end gap-3 min-w-0">
            <AgentButton />
            <QuickActions
              className="editor-quick-actions"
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
cameraFreeFloat: isFreeFloatEnabled,
                          cardPanZoom: cardPanZoomRef.current,
                          smartCameraTrack: smartExportRef.current.track,
                          zoomMotionBlur: smartExportRef.current.motionBlur,
                          cursorPackId: editorCursorPackId,
                          cursorSourceMode: editorCursorSourceMode,
                          cursorSettings: {
                            visible: showCursor,
                            // Without these the export never knew the cursor style, so a dot or
                            // ring cursor (and its colours) shown in the preview was dropped.
                            cursorStyle,
                            cursorColor,
                            accentColor: cursorAccentColor,
                            scale: cursorScale[0] ?? 1.0,
                            shadowEnabled: cursorShadowEnabled,
                            spotlightEnabled: cursorSpotlightEnabled,
                            clickAnimationEnabled: cursorClickAnimationEnabled,
                            smoothMotionEnabled: cursorSmoothMotionEnabled,
                            speedScaleEnabled: cursorSpeedScaleEnabled,
                            smoothingStrength: cursorSmoothingStrength,
                          },
                        })
              }
            />
          </div>
        </div>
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
              ["--editor-library-width" as string]: "200px",
              ["--editor-inspector-width" as string]: "300px",
            }}
          >
        {/* Icon rail � switches the library panel's active section */}
        <aside
          className="editor-panel editor-rail cursor-auto"
          onPointerDown={() => setIsFocusMode(false)}
        >
          {([
            { id: "media" as const, label: "Media", icon: Video01Icon, available: true },
            { id: "projects" as const, label: "Projects", icon: Folder01Icon, available: recentProjects.length > 0 },
            { id: "inspector" as const, label: "Inspector", icon: MagicWand01Icon, available: true },
          ] as const)
            .filter((item) => item.available)
            .map((item) => (
              <button
                key={item.id}
                type="button"
                className="editor-rail__item"
                data-active={activeLibraryTab === item.id}
                onClick={() => setLibraryPanelTab(item.id)}
                title={item.label}
              >
                <item.icon />
                <span>{item.label}</span>
              </button>
            ))}
        </aside>

        {/* Library panel � content follows the rail selection */}
        <aside
          className="editor-panel editor-workspace-sidebar cursor-auto"
          onPointerDown={() => setIsFocusMode(false)}
        >
          <div className="flex h-full min-h-0 flex-col">
            <div className="min-h-0 flex-1 px-3 py-3 overflow-y-auto">
              <div className="space-y-3">
                {activeLibraryTab === "media" && (
                <section>
                  <div className="mb-2 flex items-center justify-between px-1">
                    <div className="editor-sidebar-heading">Media</div>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        className="editor-sidebar-action"
                        onClick={() => setLibraryPanelTab(libraryPanelTab === "projects" ? "media" : "projects")}
                        title={libraryPanelTab === "projects" ? "Show media" : "Recent projects"}
                        aria-label={libraryPanelTab === "projects" ? "Show media" : "Recent projects"}
                      >
                        <Folder01Icon className="h-3.5 w-3.5" />
                      </button>
                      {nativeBridge.canJoinRecordings() && (
                        <button
                          type="button"
                          className="editor-sidebar-action"
                          onClick={() => {
                            setJoinError(null);
                            setJoinDialogOpen(true);
                          }}
                          title="Join recordings"
                          aria-label="Join recordings"
                        >
                          <GitMergeIcon className="h-3.5 w-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        className="editor-sidebar-action"
                        onClick={(event) => toggleNewRecordingMenu(event.currentTarget)}
                        title="Add recording"
                        aria-label="Add recording"
                        aria-haspopup="menu"
                        aria-expanded={showNewRecordingMenu}
                      >
                        <PlusSignIcon className="h-3.5 w-3.5" />
                      </button>
                    </div>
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
                                  "flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-text hover:bg-foreground/[0.06] hover:text-foreground",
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
                                <Icon className="h-4 w-4 text-text-2" />
                                <span className="flex-1">{item.label}</span>
                                {item.comingSoon && (
                                  <span className="rounded-full bg-accent-soft px-2 py-0.5 text-[10px] font-medium text-accent-text">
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
                  <div className="space-y-1">
                    {project.recordings.length === 0 ? (
                      <div className="flex flex-col items-center justify-center rounded-xl px-3 py-6 text-center">
                        <Video01Icon className="h-7 w-7 text-text-3 mb-2" />
                        <p className="text-xs font-medium text-text-3">No recordings yet</p>
                        <p className="mt-0.5 text-[10px] text-text-3">Start recording to begin.</p>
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
                          data-active={recording.id === activeRecordingId}
                          className={cn(
                            "editor-media-card flex items-center gap-2 rounded-xl px-2 py-1.5 text-sm transition",
                            recording.id === activeRecordingId
                              ? "bg-primary/12 text-primary"
                              : "text-text-2 hover:bg-foreground/[0.05] hover:text-text"
                          )}
                          >
                            <button
                              type="button"
                            className="flex min-w-0 flex-1 items-center gap-2 text-left"
                            onClick={() => handleSelectRecording(recording.id)}
                            onDoubleClick={() => {
                              setRenamingRecordingId(recording.id);
                              setRenameDraft(recording.name);
                            }}
                            aria-pressed={recording.id === activeRecordingId}
                            title={recording.name}
                          >
                            <div className="editor-media-thumbnail relative flex h-8 w-10 shrink-0 items-center justify-center overflow-hidden rounded-md bg-foreground/[0.06]">
                              {(recording.id === activeRecordingId ? activeRecordingFilmstrip[0] ?? recording.thumbnailUrl : recording.thumbnailUrl) ? (
                                <img
                                  src={recording.id === activeRecordingId ? activeRecordingFilmstrip[0] ?? recording.thumbnailUrl : recording.thumbnailUrl}
                                  alt=""
                                  loading={isDevDemo ? "eager" : "lazy"}
                                  className="h-full w-full object-cover"
                                />
                              ) : (
                                <Video01Icon className="h-4 w-4 text-text-3" />
                              )}
                              <span className="editor-media-duration-chip" data-mono="true">{formatProjectDuration(recording.duration)}</span>
                            </div>
                              <span className="min-w-0 flex-1">
                                <span className="flex items-center gap-1.5">
                                  {dirtyRecordingIds.has(recording.id) && <span className="h-1.5 w-1.5 rounded-full bg-accent" />}
                                  <span className="truncate font-medium">{recording.name}</span>
                                </span>
                                <span className="mt-0.5 flex items-center gap-1.5 text-[10px] text-text-3">
                                  {recording.id === activeRecordingId ? (
                                    <span className="editor-media-card__status">On timeline</span>
                                  ) : (
                                    <>
                                      <span>{formatEditedAt(recording.updatedAt)}</span>
                                    </>
                                  )}
                                </span>
                              </span>
                          </button>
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
                        </div>
                      ))
                    )}
                  </div>
                  <button
                    type="button"
                    className="editor-media-dropzone"
                    onClick={(event) => toggleNewRecordingMenu(event.currentTarget)}
                    aria-label="Create a new recording"
                  >
                    <Video01Icon className="h-4 w-4" />
                    <span>New recording</span>
                  </button>
                </section>
                )}

                {activeLibraryTab === "projects" && (
                  <section>
                    <div className="mb-2 flex items-center justify-between px-1">
                      <div className="editor-sidebar-heading">Recent Projects</div>
                      <button
                        type="button"
                        className="editor-sidebar-action"
                        onClick={() => setLibraryPanelTab("media")}
                        title="Show media"
                        aria-label="Show media"
                      >
                        <Video01Icon className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    <div className="space-y-1">
                      {recentProjects.slice(0, 4).map((recentProject) => (
                        <button
                          key={recentProject.filePath}
                          type="button"
                          className="flex w-full items-center gap-2 rounded-xl px-2 py-2 text-left text-sm text-text-2 hover:bg-foreground/[0.05]"
                          onClick={() => void handleOpenProject(recentProject.filePath)}
                          title={recentProject.filePath}
                        >
                          <MoreHorizontalCircle01Icon className="h-4 w-4" />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate">{recentProject.name}</span>
                            <span className="mt-0.5 block truncate text-[10px] text-text-3">
                              {getProjectPathLabel(recentProject.filePath)}
                            </span>
                          </span>
                        </button>
                      ))}
                      {recentProjects.length === 0 && (
                        <p className="px-1 py-2 text-[11px] text-text-2">No recent projects yet.</p>
                      )}
                    </div>
                  </section>
                )}
              </div>
            </div>
          </div>
        </aside>
          <InspectorPanel
            focusMode={isFocusMode}
            onFocusModeExit={() => setIsFocusMode(false)}
            search={inspectorSearch}
            onSearchChange={setInspectorSearch}
            activeTab={rightPanelTab}
            onTabChange={setRightPanelTab}
            activeGroup={activeInspectorGroup}
            onGroupChange={setActiveInspectorGroup}
            groups={inspectorGroups}
            appearance={{
              sections: inspectorSections,
              theme: resolvedTheme,
              backgroundMode,
              backgroundFill: effectiveBackgroundFill,
              gradientType,
              shaderKind,
              shaderConfig: shaderConfigState,
              effects: backgroundEffects,
              cardShadow: cardShadowConfig,
              glass: glassConfig,
              animation: animationConfig,
              onBackgroundModeChange: setBackgroundMode,
              onBackgroundFillChange: (fill) => {
                setCustomBackgroundFill(fill);
                setBackgroundId("custom-solid");
              },
              onGradientTypeChange: setGradientType,
              onShaderKindChange: setShaderKind,
              onShaderConfigChange: (partial) => setShaderConfigState((prev) => ({ ...prev, ...partial })),
              onEffectsChange: (partial) => setBackgroundEffects((prev) => ({ ...prev, ...partial })),
              onCardShadowChange: setCardShadowConfig,
              onGlassChange: (partial) => setGlassConfig((prev) => ({ ...prev, ...partial })),
              onAnimationChange: (partial) => setAnimationConfig((prev) => ({ ...prev, ...partial })),
              frameMix,
              onFrameMixChange: handleFrameMixChange,
              cardPaddingPx,
              onCardPaddingChange: setCardPaddingPx,
              borderRadius,
              onBorderRadiusChange: setBorderRadius,
              shadow,
              onShadowChange: setShadow,
              aspectRatio,
              onAspectRatioChange: (ratio) => { setAspectRatio(ratio); setAutoFit(false); },
              autoFit,
              onAutoFitChange: (value) => {
                setAutoFit(value);
                if (value && videoRef.current?.videoWidth) {
                  setAspectRatio(detectBestRatio(videoRef.current));
                }
              },
                  isFreePanZoomEnabled,
                  onFreePanZoomChange: setIsFreePanZoomEnabled,
                  cardEdgeMode,
                  onCardEdgeModeChange: setCardEdgeMode,
                }}
            audio={{
              sections: inspectorSections,
              cleanupAmount,
              onCleanupAmountChange: handleCleanupAmountChange,
              onReduceNoise: handleReduceNoise,
              onNoiseReductionChange: (enabled) => {
                if (!enabled) setNoiseResult(null);
              },
              isReducingNoise,
              isPlaying,
              noiseResult,
            }}
            cursor={{
              sections: inspectorSections,
              isBrowserFallback,
              cursorSourceMode: editorCursorSourceMode,
              cursorPackId: editorCursorPackId,
              onCursorPackChange: handleCursorPackChange,
              cursorDataset,
              showCursor,
              onShowCursorChange: setShowCursor,
              cursorScale,
              onCursorScaleChange: setCursorScale,
              cursorShadowEnabled,
              onCursorShadowEnabledChange: setCursorShadowEnabled,
              cursorSpotlightEnabled,
              onCursorSpotlightEnabledChange: setCursorSpotlightEnabled,
              cursorClickAnimationEnabled,
              onCursorClickAnimationEnabledChange: setCursorClickAnimationEnabled,
              cursorSpeedScaleEnabled,
              onCursorSpeedScaleEnabledChange: setCursorSpeedScaleEnabled,
              smoothCursor,
              onSmoothCursorChange: setSmoothCursor,
              cursorSmoothingStrength,
              onCursorSmoothingStrengthChange: setCursorSmoothingStrength,
              autoZoom,
              onAutoZoomChange: setAutoZoom,
              followCursorZoom,
              onFollowCursorZoomChange: setFollowCursorZoom,
              onZoomProfileSelect: handleCursorZoomProfileSelect,
              clickZoomStrength,
              onClickZoomStrengthChange: setClickZoomStrength,
              hoverZoomStrength,
              onHoverZoomStrengthChange: setHoverZoomStrength,
              clickZoomHold,
              onClickZoomHoldChange: setClickZoomHold,
              cursorSmoothingAlgorithm,
              onCursorSmoothingAlgorithmChange: setCursorSmoothingAlgorithm,
              cursorMaxLagPixels,
              onCursorMaxLagPixelsChange: setCursorMaxLagPixels,
              cursorVelocityAwareness,
              onCursorVelocityAwarenessChange: setCursorVelocityAwareness,
              cursorShowTrail,
              onCursorShowTrailChange: setCursorShowTrail,
              useCustomCursor,
              onUseCustomCursorChange: setUseCustomCursor,
              cursorStyle,
              onCursorStyleChange: setCursorStyle,
              cursorColor,
              onCursorColorChange: setCursorColor,
              accentColor: cursorAccentColor,
              onAccentColorChange: setCursorAccentColor,
              onAiTuneZoom: handleAiTuneZoom,
              isAiTuneLoading,
              aiTuneMessage,
            }}
            webcam={{
              hasCamera: hasCameraTrack,
              hidden: hasCameraTrack && cameraKeyframes.length > 0 && cameraKeyframes.every((keyframe) => !keyframe.visible),
              onHiddenChange: (hidden) => setShowWebcam(!hidden),
              layout:
                ensureLayoutSegments(layoutSegments, layoutDuration)[
                  Math.max(0, findLayoutSegmentIndexAt(ensureLayoutSegments(layoutSegments, layoutDuration), currentTime))
                ]?.layout ?? "overlay",
              onLayoutChange: (kind) => {
                const list = ensureLayoutSegments(layoutSegments, layoutDuration);
                const segment = list[findLayoutSegmentIndexAt(list, currentTime)];
                if (segment) setCameraLayouts(setLayoutSegmentKind(list, segment.id, kind, layoutDuration));
              },
              position: webcamPos,
              onPositionChange: setWebcamPos,
              scale: cameraState.scale,
              onScaleChange: setCameraScaleEverywhere,
              style: cameraStyle,
              onStyleChange: setCameraStyle,
              freeFloat: isFreeFloatEnabled,
              onFreeFloatChange: setIsFreeFloatEnabled,
            }}
            camera={{
              sections: inspectorSections,
              motionEnabled: cameraMotionEnabled,
              onMotionEnabledChange: setCameraMotionEnabled,
              smartCamera,
              onSmartCameraChange: setSmartCamera,
              trackingMode: cameraTrackingMode,
              onTrackingModeChange: setCameraTrackingMode,
              zoomAmount: cameraZoomAmount,
              onZoomAmountChange: setCameraZoomAmount,
              followSpeed: cameraFollowSpeed,
              onFollowSpeedChange: setCameraFollowSpeed,
              clickZoomStrength: cameraClickZoomStrength,
              onClickZoomStrengthChange: setCameraClickZoomStrength,
              clickAnimDuration: cameraClickAnimDuration,
              onClickAnimDurationChange: setCameraClickAnimDuration,
              safeZoneWidth: cameraSafeZoneWidth,
              onSafeZoneWidthChange: setCameraSafeZoneWidth,
              safeZoneHeight: cameraSafeZoneHeight,
              onSafeZoneHeightChange: setCameraSafeZoneHeight,
              smoothing: cameraSmoothing,
              onSmoothingChange: setCameraSmoothing,
              onReset: () => {
                setCameraZoomAmount([1.2]);
                setCameraFollowSpeed([0.08]);
                setCameraSafeZoneWidth([400]);
                setCameraSafeZoneHeight([250]);
                setCameraClickZoomStrength([1.4]);
                setCameraClickAnimDuration([250]);
                setCameraSmoothing([0.08]);
                setCameraTrackingMode("smart-focus");
              },
            }}
            export={{
              sections: inspectorSections,
              onExport: () => {
                const cs = {
                  visible: showCursor,
                  // Without these the export never knew the cursor style, so a dot or
                  // ring cursor (and its colours) shown in the preview was dropped.
                  cursorStyle,
                  cursorColor,
                  accentColor: cursorAccentColor,
                  scale: cursorScale[0] ?? 1.0,
                  shadowEnabled: cursorShadowEnabled,
                  spotlightEnabled: cursorSpotlightEnabled,
                  clickAnimationEnabled: cursorClickAnimationEnabled,
                  smoothMotionEnabled: cursorSmoothMotionEnabled,
                  speedScaleEnabled: cursorSpeedScaleEnabled,
                  smoothingStrength: cursorSmoothingStrength,
                };
                console.log("[EDITOR UI -> EXPORT] Cursor Settings:", JSON.stringify(cs, null, 2));
                onExport({
                  zoomKeyframes: editableKeyframes,
                  cameraKeyframes,
                  timelineState,
                  scene: sceneConfig,
                  cameraShape: webcamShape === "ellipse" ? "circle" : "rounded",
                  cameraFreeFloat: isFreeFloatEnabled,
                  cardPanZoom: cardPanZoomRef.current,
                  smartCameraTrack: smartExportRef.current.track,
                  zoomMotionBlur: smartExportRef.current.motionBlur,
                  cursorPackId: editorCursorPackId,
                  cursorSourceMode: editorCursorSourceMode,
                  cursorSettings: cs,
                });
              },
              isNative,
              captureMode,
              cursorDataset,
              liveSampleCount,
              zoomKeyframes: editableKeyframes,
            }}
          />

        {/* Canvas + Timeline */}
        <div
          ref={canvasStackRef}
          className={cn(
            "editor-content-stack flex flex-col min-w-0 editor-canvas-zone group/canvas-stack",
            useCustomCursor && "cursor-none",
            useCustomCursor && "custom-cursor-active"
          )}
        >
          {/* Recording tabs — one per recording, each with its own video and edits */}
          {!isDevDemo && openTabRecordings.length > 0 && (
            <div
              role="tablist"
              aria-label="Open recordings"
              className="editor-recording-tabs flex shrink-0 items-center gap-1 overflow-x-auto px-3 pt-2"
            >
              {openTabRecordings.map((recording) => {
                const isActive = recording.id === activeRecordingId;
                return (
                  <div
                    key={recording.id}
                    role="tab"
                    aria-selected={isActive}
                    draggable
                    onDragStart={() => setDraggingTabId(recording.id)}
                    onDragOver={(event) => event.preventDefault()}
                    onDrop={() => handleTabDrop(recording.id)}
                    onDragEnd={() => setDraggingTabId(null)}
                    className={cn(
                      "group flex h-8 max-w-[220px] shrink-0 items-center gap-1.5 rounded-lg border px-2.5 text-xs transition",
                      isActive
                        ? "border-primary/30 bg-primary/12 text-primary"
                        : "border-transparent text-text-2 hover:bg-foreground/[0.05] hover:text-text"
                    )}
                  >
                    <button
                      type="button"
                      className="flex min-w-0 items-center gap-1.5"
                      onClick={() => handleSelectRecording(recording.id)}
                      title={recording.name}
                    >
                      <Video01Icon className="h-3.5 w-3.5 shrink-0" />
                      {dirtyRecordingIds.has(recording.id) && (
                        <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-accent" aria-label="Unsaved changes" />
                      )}
                      <span className="truncate font-medium">{recording.name}</span>
                    </button>
                    {openTabRecordings.length > 1 && (
                      <button
                        type="button"
                        aria-label={`Close ${recording.name}`}
                        className="ml-0.5 rounded p-0.5 text-text-3 opacity-0 transition hover:bg-foreground/[0.08] hover:text-text group-hover:opacity-100 focus-visible:opacity-100"
                        style={isActive ? { opacity: 1 } : undefined}
                        onClick={() => requestCloseTab(recording.id)}
                      >
                        <Cancel01Icon className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                );
              })}
              <button
                type="button"
                aria-label="New recording"
                title="New recording"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-text-2 transition hover:bg-foreground/[0.05] hover:text-text"
                onClick={(event) => toggleNewRecordingMenu(event.currentTarget)}
              >
                <PlusSignIcon className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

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
                  height: "100%",
                  width: "auto",
                  maxHeight: "100%",
                  maxWidth: "100%",
                  transform: "translateZ(0)",
                  aspectRatio: autoFit
                    ? (isFinite(videoNativeRatio) && videoNativeRatio > 0 ? videoNativeRatio : 16 / 9)
                    : getSafeRatio(aspectRatio),
                  ["--aspect-ratio" as string]: autoFit
                    ? String(isFinite(videoNativeRatio) && videoNativeRatio > 0 ? videoNativeRatio : 16 / 9)
                    : String(getSafeRatio(aspectRatio)),
                  boxShadow: "var(--preview-card-ring)",
                  overflow: "hidden",
                  background: "transparent",
                  transition: "max-height 180ms ease, aspect-ratio 180ms ease, box-shadow 180ms ease",
                }}
              >
                {/* composition-bg — background layer (gradient / color / image) */}
                <div
                  className="composition-bg transition-all duration-500"
                  style={compositionBackgroundStyle}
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

                {/*
                  Free-float PiP — sibling of the pan/zoom layer, inside the main
                  preview wrapper. Deliberately not inside the card: it must escape
                  `.preview-frame.dynamic`'s clip-path, and it must not be dragged
                  or scaled by the card's Free Pan & Zoom transform.
                */}
                {freeCameraLayer}
                {layoutCameraLayer}

                {/*
                  Free Pan & Zoom — this replaces the old `frameRef`.

                  The frame is a direct child of the preview canvas: the cover is
                  not a DOM ancestor, it is the `computeBaseBox` rect below. That
                  is the flattening that stops the frame being boxed in — there is
                  no cover element whose `overflow` or `position` could clip or
                  contain it, and `scale()`/`translate` land on the frame itself.

                  Two further structural points:

                  1. The viewport is `.composition` (the scene, 1:1 with the
                     exported canvas) instead of the padded frame, so Free mode
                     can travel to every corner of the canvas rather than being
                     boxed in by `cardPaddingPx`.

                  2. The frame is positioned by this component instead of being a
                     flex child of the cover. It still lands on exactly the same
                     contain-fit rect in Cover mode — `computeBaseBox` runs the
                     same `fitSizeWithinBounds` maths the frame used — so the
                     card, its clip and its shadow are pixel-identical. Keeping
                     one wrapper for both modes is what stops a `<video>`
                     remount, which would interrupt playback.
                */}
                {/*
                  Camera layout transform: moves and scales the whole card unit
                  (video, shadow, cursor) for Split screen, Camera cutout and
                  Fullscreen camera. Always mounted so the <video> never remounts;
                  identity (no style) on plain overlay frames.
                */}
                <div
                  className="absolute inset-0"
                  style={
                    previewLayoutFrame
                      ? {
                          transformOrigin: "0 0",
                          willChange: "transform, opacity",
                          transform: `translate(${previewLayoutFrame.screen.tx}px, ${previewLayoutFrame.screen.ty}px) scale(${previewLayoutFrame.screen.scale})`,
                          opacity: previewLayoutFrame.screen.opacity,
                          pointerEvents: previewLayoutFrame.screen.opacity < 0.05 ? "none" : undefined,
                        }
                      : undefined
                  }
                >
                <PreviewCanvasPanZoom
                  className="absolute inset-0"
                  controlsPortalTarget={previewControlsTarget}
                  aspectRatio={previewCardAspectRatio}
                  toolbarAspectRatio={autoFit ? "Auto" : aspectRatio}
                  onToolbarAspectRatioChange={(ratio) => {
                    if (ratio === "Auto") {
                      setAutoFit(true);
                      if (videoRef.current?.videoWidth) setAspectRatio(detectBestRatio(videoRef.current));
                    } else {
                      setAutoFit(false);
                      setAspectRatio(ratio);
                    }
                  }}
                  coverPadding={sceneConfig.cardPaddingPx}
                  borderRadius={sceneConfig.borderRadiusPx}
                  edgeMode={cardEdgeMode}
                  isFreeMode={isFreePanZoomEnabled}
                  // The replay cursor already marks the active pointer in the
                  // review. Hiding Free mode's separate aim crosshair avoids
                  // making it look like a second, offset cursor tracker.
                  showTargetMarker={!useCustomCursor}
                  onFreeModeChange={setIsFreePanZoomEnabled}
                  onTransformChange={handleCardTransformChange}
                  coverZoom={coverZoom}
                  onCoverZoomChange={handleCoverZoomChange}
                  restoreTransform={restoredCardTransform}
                  onStageSizeChange={setPreviewStageSize}
                  // On the Free tab the director zoom becomes a transform on the
                  // frame instead of on the inner Smart Zoom element, so the
                  // zoom effect survives the mode switch.
                  directedZoom={freeDirectedZoom}
                  // `.preview-frame.dynamic` below already paints the backdrop
                  // and the ring; two stacked backdrops read as a doubled edge.
                  showCoverBackdrop={false}
                  // It also brings its own clip, at identical geometry. Turning
                  // the layer's clip off here is what lets the cursor overlay
                  // poke past the card edge — which is exactly what
                  // `drawCursorWithEffects` does in the export, so clipping it
                  // would make the preview disagree with the exported frame.
                  clipToCard={false}
                >
                  {/*
                    The Window Frame — the recording, and the box
                    `PreviewCanvasPanZoom` sizes and transforms. It stays mounted
                    across the tab switch so the `<video>` keeps its buffer.

                    In Free Pan & Zoom this div gives up every remaining piece of
                    cover-bound chrome:
                      `overflow`   — no hidden box to clip the recording.
                      `clipPath`   — no rounded-rect crop.
                      `maxWidth`   — no `min(1080px, 100vw - 470px)` cap.
                      `maxHeight`  — same.
                    The zoom itself is NOT applied here or inside it: it lives on
                    the `PreviewCanvasPanZoom` layer above, which is why the frame
                    scales as one piece across the whole canvas instead of
                    magnifying within a cover. Cover mode keeps all of this chrome,
                    so it stays pixel-identical to being a child of the cover.
                  */}
                  <div
                    className="preview-frame dynamic"
                    style={{
                      position: "relative",
                      // The layer above owns the px box now, so the frame fills
                      // it exactly rather than deriving a box of its own.
                      width: "100%",
                      height: "100%",
                      maxWidth: isFreePanZoomEnabled ? "none" : "100%",
                      maxHeight: isFreePanZoomEnabled ? "none" : "100%",
                      borderRadius: `${sceneConfig.borderRadiusPx}px`,
                      clipPath: isFreePanZoomEnabled
                        ? "none"
                        : `inset(0 round ${sceneConfig.borderRadiusPx}px)`,
                      boxShadow: `${getCardShadowCss(sceneConfig.cardShadow)}, 0 0 0 1px rgba(255,255,255,0.08) inset`,
                      overflow: isFreePanZoomEnabled ? "visible" : "hidden",
                      background: "var(--preview-card-bg)",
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
                      onPointerMove={gatedPointerMove}
                      onPointerUp={gatedPointerUp}
                      onPointerLeave={gatedPointerLeave}
                    >
                {/* Video or placeholder */}
                {recordedVideoUrl ? (
                  <>
                    {/*
                      Smart Zoom — the director zoom.

                      `originX/originY` are framer transform origins (fractions of
                      this element) pointing at a recorded click or keyframe
                      position. On the Cover tab that magnifies the video *within*
                      the cover's rounded rect: the corners stay put while the
                      image grows behind them.

                      On the Free tab this element is pinned to `scale: 1` and
                      the very same values are handed to `PreviewCanvasPanZoom` as
                      `directedZoom`, which expresses them as a transform on the
                      frame itself. Identical magnification, but the frame's box
                      grows and travels across the canvas instead of the image
                      swelling inside a static rounded rect — and, crucially, the
                      zoom effect still runs. They are alternatives applied to
                      different elements, never composed: only one of the two ever
                      carries a non-unit scale.
                    */}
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
                        // Pinned to 1 in Free mode: the frame's pan/zoom layer
                        // owns the transform there (it is fed by
                        // `freeDirectedZoom` above), and letting both run would
                        // multiply the zoom.
                        scale: isFreePanZoomEnabled
                          ? 1
                          : useKeyframeZoom
                            ? kfScaleMV
                            : autoZoom
                              ? zoomScaleMV
                              : 1,
                        // Smart camera motion blur (preview approximation).
                        filter: isFreePanZoomEnabled ? "none" : smartBlurFilter,
                        willChange: "transform",
                        backfaceVisibility: "hidden",
                      }}
                    >
                      <motion.div
                        className="absolute inset-0"
                        style={{
                          originX: 0.5,
                          originY: 0.5,
                          scale: isFreePanZoomEnabled ? 1 : coverZoom,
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
                            const demoStartTime = devInitialTimelineState?.currentTime ?? currentTime;
                            videoRef.current.currentTime = isDevDemo ? demoStartTime : 0.01;
                            if (isDevDemo) setCurrentTime(demoStartTime);
                          }
                        }}
                        onLoadedMetadata={() => {
                          if (videoRef.current) {
                            if (isDevDemo && devInitialTimelineState) {
                              videoRef.current.currentTime = devInitialTimelineState.currentTime;
                              setCurrentTime(devInitialTimelineState.currentTime);
                            }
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
                      </motion.div>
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
                {/*
                  Webcam face overlay — freely draggable + resizable.
                  Restricted renders here, inside the card, so the card's clip
                  keeps cropping it. Free hoists the same bubble out to
                  `.composition` (see `freeCameraLayer`).
                */}
                {inlineCameraLayer}

                {/*
                  ─── EVENT-DRIVEN CURSOR OVERLAY ───────────────────────────────
                  Only rendered when useCustomCursor is ON.
                  When OFF: OS cursor is visible normally (no duplication).
                  When ON: OS cursor is hidden via injected CSS, this overlay
                  is the ONLY visible cursor — driven by CursorReplayEvent[].
                */}
                    </div>{/* /video-card */}
                  </div>{/* /preview-frame.dynamic */}
                  {/*
                    Cursor overlay — sibling of the card but INSIDE the pan/zoom
                    layer, so it rides the card transform. Its coordinates are
                    recorded against the screen, so leaving it behind would strand
                    it away from the content it was recorded over. The export
                    compositor wraps its cursor pass in `applyCardTransform` for
                    exactly the same reason.

                    Its positioned ancestor is now the pan/zoom layer rather than
                    `frameRef`, and that layer's box *is* the card box — so
                    `left/top: 50%` + `translate: -50%` still centres it exactly
                    where it was.
                  */}
                  <div
                    className="pointer-events-none absolute z-40"
                    style={{
                      width: previewCardSize.width > 0 ? `${previewCardSize.width}px` : "100%",
                      height: previewCardSize.height > 0 ? `${previewCardSize.height}px` : "100%",
                      left: "50%",
                      top: "50%",
                      translate: "-50% -50%",
                      overflow: "visible",
                    }}
                  >
                    {/*
                      Mirror of the Smart Zoom transform on the element that wraps
                      the `<video>`.

                      Cover mode carries that scale on the video's own wrapper, and
                      this overlay was a *sibling* of that wrapper rather than a
                      descendant — so when zoom engaged, the video magnified and the
                      cursor stood still, drifting off the content it was recorded
                      over. Cover + auto-zoom is the default configuration, which
                      made this the most visible preview/export disagreement there
                      was.

                      Both boxes are the card box, so applying the same scale about
                      the same normalised origin yields the same transform. Free mode
                      is unaffected: its zoom lives on the pan/zoom layer above (fed
                      by `freeDirectedZoom`), which this overlay already inherits as a
                      descendant, and the video's wrapper is pinned to `scale: 1`
                      there — so that is mirrored too.

                      This is the preview counterpart of `applyCardTransform` in
                      `frameRenderer`, which wraps the export's cursor pass in the
                      same transform as the video.
                    */}
                    <motion.div
                      className="absolute"
                      style={{
                        inset: 0,
                        originX: useKeyframeZoom ? kfOriginX : zoomOriginX,
                        originY: useKeyframeZoom ? kfOriginY : zoomOriginY,
                        scale: isFreePanZoomEnabled
                          ? 1
                          : useKeyframeZoom
                            ? kfScaleMV
                            : autoZoom
                              ? zoomScaleMV
                              : 1,
                        overflow: "visible",
                        willChange: "transform",
                      }}
                    >
                    <motion.div
                      className="absolute inset-0"
                      style={{
                        originX: 0.5,
                        originY: 0.5,
                        scale: isFreePanZoomEnabled ? 1 : coverZoom,
                        overflow: "visible",
                      }}
                    >
                    <AnimatePresence>
                      {/*
                        Spotlight. Drawn as its own layer behind the cursor rather
                        than baked into the artwork, because in the export it is a
                        radial gradient painted before the cursor bitmap
                        (`frameRenderer` → `drawSpotlight`). It was absent from the
                        preview entirely, so switching it on looked like it did
                        nothing until export.
                      */}
                      {useCustomCursor && showCursor && cursorSpotlightEnabled && (
                        <motion.div
                          className="pointer-events-none absolute"
                          style={{
                            left: cursorLeft,
                            top: cursorTop,
                            width: SPOTLIGHT_RADIUS_PX * 2,
                            height: SPOTLIGHT_RADIUS_PX * 2,
                            translate: "-50% -50%",
                            borderRadius: "9999px",
                            background:
                              `radial-gradient(circle, rgba(255,255,255,${SPOTLIGHT_OPACITY}) 0%, ` +
                              `rgba(255,255,255,${SPOTLIGHT_OPACITY * 0.35}) 45%, rgba(255,255,255,0) 72%)`,
                          }}
                        />
                      )}

                      {/* Ripple gate.
                          `useCustomCursor` was missing, so with cursor replacement
                          off this painted a synthetic ring on top of the real OS
                          cursor. `enableClickEffect` was the other half of the
                          problem: it initialises to `false` and is not exposed in the
                          inspector, so the effect the user enabled in the Cursor tab
                          never rendered. The export draws the ripple from
                          `clickAnimationEnabled` alone, so that is what gates it
                          here. */}
                      {useCustomCursor && showCursor && !prefersReducedMotion && cursorClickAnimationEnabled && activeZoomTrigger && (
                        <motion.div
                          key={`${activeZoomTrigger.centerX.toFixed(1)}-${activeZoomTrigger.centerY.toFixed(1)}-${activeZoomTrigger.triggeredAt}`}
                          className="absolute"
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
                          <div className="relative flex h-10 w-10 items-center justify-center rounded-full border-2 border-accent-text/90" style={{ boxShadow: "0 0 0 4px var(--ring-1), 0 0 24px var(--ring-3)" }}>
                            <div className="h-1.5 w-1.5 rounded-full bg-accent-text" style={{ boxShadow: "0 0 8px var(--ring-3)" }} />
                          </div>
                        </motion.div>
                      )}
                    </AnimatePresence>
                    {/* `showCursor` is what the export gates its entire cursor pass on
                        (`frameRenderer`: `if (isVisible)`). The preview ignored it, so
                        turning "Show Cursor" off changed the exported file and did
                        nothing on screen. */}
                    {useCustomCursor && showCursor && (
                      <motion.div className="absolute" style={{ left: cursorLeft, top: cursorTop }}>
                        <motion.div
                          animate={autoZoom && isClickZoomActive ? { scale: (cursorScale[0] ?? 1) * 1.25 } : { scale: cursorScale[0] ?? 1 }}
                          style={{ transformOrigin: "top left" }}
                          transition={{ type: "spring", stiffness: 400, damping: 20 }}
                        >
                          <motion.div style={{ scale: cursorSpeedScale, transformOrigin: "top left" }}>
                           {/*
                            A resolved pack cursor always wins. This used to be gated
                            on `cursorStyle === "default"`, but the recorder sets the
                            style to `"custom-svg"` whenever a pack is selected — so the
                            gate sent theme-mode previews down the vector branch and drew
                            the stock arrow instead of the pack artwork. The vector styles
                            below are the no-pack fallback.
                          */}
                          {previewPackCursor ? (
                             <img
                              src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(previewPackCursor.svg)}`}
                              alt=""
                              draggable={false}
                              width={previewCursorBaseSize}
                              height={previewCursorBaseSize}
                              style={{
                                display: "block",
                                // `CURSOR_SHADOW` is the single definition the export
                                // also uses, so the toggle produces the same result in
                                // both. Pack artwork previously got no shadow at all, and
                                // the vector fallback had a hardcoded one that did not
                                // match.
                                filter: cursorShadowEnabled
                                  ? `drop-shadow(${CURSOR_SHADOW.offsetX}px ${CURSOR_SHADOW.offsetY}px ${CURSOR_SHADOW.blur}px ${CURSOR_SHADOW.color})`
                                  : undefined,
                                marginLeft: -previewPackCursor.hotspotX * previewCursorBaseSize,
                                marginTop: -previewPackCursor.hotspotY * previewCursorBaseSize,
                              }}
                            />
                          ) : editorCursorSourceMode === "system" && cursorStyle === "default" ? (
                            <img
                              src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(previewSystemCursor.svg)}`}
                              alt=""
                              draggable={false}
                              width={previewCursorBaseSize}
                              height={previewCursorBaseSize}
                              style={{
                                display: "block",
                                filter: cursorShadowEnabled
                                  ? `drop-shadow(${CURSOR_SHADOW.offsetX}px ${CURSOR_SHADOW.offsetY}px ${CURSOR_SHADOW.blur}px ${CURSOR_SHADOW.color})`
                                  : undefined,
                                marginLeft: -previewSystemCursor.hotspotX * previewCursorBaseSize,
                                marginTop: -previewSystemCursor.hotspotY * previewCursorBaseSize,
                              }}
                            />
                          ) : (
                          <svg
                            width={previewCursorBaseSize}
                            height={previewCursorBaseSize}
                            viewBox="0 0 24 24"
                            fill={cursorStyle === "ring" ? "none" : cursorColor}
                            stroke={cursorStyle === "ring" ? cursorAccentColor : "rgba(0,0,0,0.7)"}
                            strokeWidth={cursorStyle === "ring" ? "2.4" : "1.7"}
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            style={{
                              overflow: "visible",
                              // Dot and ring are centred on the pointer (as the export
                              // draws them); the arrow's tip is its top-left corner.
                              ...(cursorStyle === "dot" || cursorStyle === "ring"
                                ? {
                                    marginLeft: -previewCursorBaseSize / 2,
                                    marginTop: -previewCursorBaseSize / 2,
                                  }
                                : null),
                              filter: cursorShadowEnabled
                                ? `drop-shadow(${CURSOR_SHADOW.offsetX}px ${CURSOR_SHADOW.offsetY}px ${CURSOR_SHADOW.blur}px ${CURSOR_SHADOW.color})`
                                : undefined,
                            }}
                          >
                            {cursorStyle === "dot" ? (
                              <circle cx="12" cy="12" r="8.4" />
                            ) : cursorStyle === "ring" ? (
                              <circle cx="12" cy="12" r="10.8" />
                            ) : (
                              <path d="M0 0 L0 24 L7.2 16.8 L12 24 L14.4 22.8 L9.6 15.6 L16.8 15.6 Z" />
                            )}
                          </svg>
                          )}
                          </motion.div>
                        </motion.div>
                      </motion.div>
                    )}
                    </motion.div>
                  </motion.div>{/* /cursor zoom mirror */}
                  </div>{/* /cursor overlay */}
                </PreviewCanvasPanZoom>
                </div>{/* /camera layout transform */}
                {/*
                  Caption overlay — laid out from the same getCaptionLayout()
                  the export compositor uses, against the composition (scene)
                  size, so the preview matches the burned-in result.
                */}
                {activeCaption ? (
                  <div className="editor-caption-overlay" aria-live="polite">
                    <div
                      className="editor-caption-overlay__box"
                      style={{
                        fontFamily: CAPTION_FONT_FAMILY,
                        fontSize: captionOverlayLayout.fontSize,
                        lineHeight: `${captionOverlayLayout.lineHeight}px`,
                        padding: `${captionOverlayLayout.paddingY}px ${captionOverlayLayout.paddingX}px`,
                        borderRadius: captionOverlayLayout.radius,
                        ...(captionOverlayLayout.position === "top"
                          ? { top: captionOverlayLayout.margin }
                          : { bottom: captionOverlayLayout.margin }),
                      }}
                    >
                      {activeCaption.text}
                    </div>
                  </div>
                ) : null}
              </div>{/* /composition */}
            </div>{/* /canvas-stage */}
            <div ref={setPreviewControlsTarget} className="editor-preview-controls-slot" />
          </div>{/* /preview-root */}

        {/* Timeline dock — sits at the bottom of the canvas stack */}
        <section
          className="timeline-dock editor-timeline-zone cursor-auto"
          onPointerDown={() => setIsFocusMode(false)}
          style={
            timelineHeightOverride != null
              ? {
                  height: `${timelineHeightOverride}px`,
                  maxHeight: `${timelineHeightOverride}px`,
                  ["--timeline-dock-height" as string]: `${timelineHeightOverride}px`,
                }
              : fitTimelineHeight != null
                ? {
                    height: `${fitTimelineHeight}px`,
                    maxHeight: "none",
                    ["--timeline-dock-height" as string]: `${fitTimelineHeight}px`,
                  }
                : undefined
          }
        >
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

          {/* Timeline surface */}
          <div
              ref={timelineSurfaceRef}
              className="timeline-surface flex flex-col gap-2 shrink-0 cursor-auto"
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

            {/* Time ruler */}
            <div className="hidden grid grid-cols-5 gap-2 px-0.5 text-[10px] font-mono">
              {[
                { label: "Start", value: "00:00" },
                { label: "25%", value: videoDuration > 0 ? formatTime(timelineDuration / 4) : "00:15" },
                { label: "Now", value: formatTime(currentTime), active: true },
                { label: "75%", value: videoDuration > 0 ? formatTime((timelineDuration * 3) / 4) : "00:45" },
                { label: "End", value: videoDuration > 0 ? formatTime(timelineDuration) : "01:00" },
              ].map((marker) => (
                <div key={marker.label} className={cn("rounded-xl px-2 py-1.5", marker.active ? ("bg-primary/10 text-primary dark:bg-primary/12 dark:text-primary") : "")}>
                  <div className={cn("uppercase tracking-[0.16em]", marker.active ? "text-current/70" : "text-text-3")}>{marker.label}</div>
                  <div className={cn("mt-0.5 tabular-nums", marker.active ? "font-semibold text-current" : "text-text-2")}>{marker.value}</div>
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
                captions={{
                  cues: sortedCaptions,
                  statusLabel: captionGeneration.statusLabel,
                  onGenerate: () => {
                    setCaptionsPanel({ open: true, focusCueId: null });
                    void captionGeneration.generate();
                  },
                  onOpen: (cueId) => setCaptionsPanel({ open: true, focusCueId: cueId ?? null }),
                }}
                cameraLayouts={
                  hasCameraTrack
                    ? {
                        segments: ensureLayoutSegments(layoutSegments, layoutDuration),
                        selectedId: selectedLayoutId,
                        onSelect: setSelectedLayoutId,
                        onSeek: seekToTime,
                        onSetLayout: (id, layout) =>
                          updateCameraLayouts((list) => setLayoutSegmentKind(list, id, layout, layoutDuration)),
                        onSplitAtPlayhead: () => {
                          const { segments, newId } = splitLayoutSegmentAt(layoutSegments, currentTime, layoutDuration);
                          if (!newId) return;
                          setCameraLayouts(segments);
                          setSelectedLayoutId(newId);
                        },
                        onMoveBoundary: (index, time) =>
                          updateCameraLayouts((list) => moveLayoutBoundary(list, index, time, layoutDuration)),
                        onDelete: (id) => {
                          updateCameraLayouts((list) => deleteLayoutSegment(list, id, layoutDuration));
                          setSelectedLayoutId(null);
                        },
                      }
                    : undefined
                }
                timeline={timelineState}
                clipLabel={activeRecording?.name}
                markers={[...timelineMarkers, ...sourceChangeMarkers]}
                waveform={waveform}
                silenceRanges={silenceRanges}
                frameRate={frameRate}
                isPlaying={isPlaying}
                onTogglePlay={togglePlay}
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
        </section>{/* /timeline-dock */}
        </div>{/* /canvas stack */}
          </div>
        </div>
      </div>
    </div>

    {/* Cursor diagnostics stay hidden by default, even in the Vite preview.
        Opt in with VITE_SHOW_CURSOR_DEBUG=true for a local debug session. */}
    {import.meta.env.DEV && import.meta.env.VITE_SHOW_CURSOR_DEBUG === "true" && (
      <CursorDebugHUD
        snapshot={cursor.debugSnapshot}
        hasRecording={effectiveMouseEvents.length > 0}
        isPlaying={isPlaying}
        customCursorOn={useCustomCursor}
        eventCount={effectiveMouseEvents.length}
      />
    )}
    </>
  );
};

export default Editor;


