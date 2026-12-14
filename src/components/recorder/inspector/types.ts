import type { RefObject } from "react";
import type { NoiseReductionResult } from "@/utils/reduceNoise";

export type WorkspaceMode =
  | "appearance"
  | "audio"
  | "cursor"
  | "export"
  | "camera"
  | "webcam";

export type WebcamPos = "bottom-right" | "bottom-left" | "top-right" | "top-left";

export type CursorSmoothingAlgorithm = "catmull-rom" | "bezier" | "kalman" | "mass-spring";

export interface InspectorGroup {
  label: string;
  value: string;
}

/** Section collapse/search plumbing shared by every inspector tab. */
export interface SectionControls {
  /** Whether a section should render given the active group + search terms. */
  shouldShowSection: (group: string, terms: string[]) => boolean;
  isSectionExpanded: (sectionId: string) => boolean;
  toggleSection: (sectionId: string) => void;
}

export interface AppearanceTabProps {
  sections: SectionControls;
  theme: "light" | "dark";
  backgroundMode: import("@/lib/editorScene").BackgroundMode;
  backgroundFill: import("@/lib/editorScene").SceneBackgroundFill;
  gradientType: import("@/lib/editorScene").GradientType;
  shaderKind: import("@/lib/editorScene").ShaderKind;
  shaderConfig: import("@/lib/editorScene").ShaderConfig;
  effects: import("@/lib/editorScene").BackgroundEffects;
  cardShadow: import("@/lib/editorScene").CardShadowConfig;
  glass: import("@/lib/editorScene").GlassLayerConfig;
  animation: import("@/lib/editorScene").BackgroundAnimationConfig;
  onBackgroundModeChange: (mode: import("@/lib/editorScene").BackgroundMode) => void;
  onBackgroundFillChange: (fill: import("@/lib/editorScene").SceneBackgroundFill) => void;
  onGradientTypeChange: (type: import("@/lib/editorScene").GradientType) => void;
  onShaderKindChange: (kind: import("@/lib/editorScene").ShaderKind) => void;
  onShaderConfigChange: (config: Partial<import("@/lib/editorScene").ShaderConfig>) => void;
  onEffectsChange: (effects: Partial<import("@/lib/editorScene").BackgroundEffects>) => void;
  onCardShadowChange: (shadow: import("@/lib/editorScene").CardShadowConfig) => void;
  onGlassChange: (glass: Partial<import("@/lib/editorScene").GlassLayerConfig>) => void;
  onAnimationChange: (anim: Partial<import("@/lib/editorScene").BackgroundAnimationConfig>) => void;
  frameMix: number;
  onFrameMixChange: (value: number) => void;
  cardPaddingPx: number;
  onCardPaddingChange: (value: number) => void;
  borderRadius: number[];
  onBorderRadiusChange: (value: number[]) => void;
  shadow: number[];
  onShadowChange: (value: number[]) => void;
  aspectRatio: string;
  onAspectRatioChange: (ratio: string) => void;
  autoFit: boolean;
  onAutoFitChange: (value: boolean) => void;
  showWebcam: boolean;
  /** False when the recording has no camera clip, so the webcam controls can't do anything. */
  hasCameraTrack?: boolean;
  onShowWebcamChange: (visible: boolean) => void;
  webcamShape: "ellipse" | "rectangle";
  onWebcamShapeChange: (shape: "ellipse" | "rectangle") => void;
  webcamPos: WebcamPos;
  onWebcamPosChange: (pos: WebcamPos) => void;
  webcamSize: number[];
  onWebcamSizeChange: (size: number[]) => void;
  /** Free float: facecam escapes the cover card and drags across the canvas. */
  isFreeFloatEnabled: boolean;
  onFreeFloatChange: (enabled: boolean) => void;
  /**
   * Free Pan & Zoom: the screen-recording card escapes its cover and can be
   * dragged and zoomed anywhere across the canvas. Independent of Free Float —
   * that one moves the facecam bubble, this one moves the card.
   */
  isFreePanZoomEnabled: boolean;
  onFreePanZoomChange: (enabled: boolean) => void;
  /**
   * Edge policy for Free Pan & Zoom. "contain" keeps a card that fits inside the
   * scene whole; "bleed" lets it crop against the scene edge at any zoom. The
   * scene is still the hard boundary either way, because it is 1:1 with the
   * exported canvas.
   */
  cardEdgeMode: "contain" | "bleed";
  onCardEdgeModeChange: (mode: "contain" | "bleed") => void;
}

export interface AudioTabProps {
  sections: SectionControls;
  cleanupAmount: number;
  onCleanupAmountChange: (value: number[]) => void;
  onReduceNoise: () => void;
  onNoiseReductionChange?: (enabled: boolean) => void;
  isReducingNoise: boolean;
  isPlaying: boolean;
  noiseResult: NoiseReductionResult | null;
}

export interface CursorZoomProfile {
  label: string;
  click: number;
  idle: number;
  hold: number;
}

export interface CursorTabProps {
  sections: SectionControls;
  isBrowserFallback: boolean;
  cursorSourceMode?: import("@/lib/cursorPack").CursorSourceMode;
  cursorPackId?: string | null;
  /**
   * Change the cursor pack from inside the editor.
   *
   * The pack used to be fixed at record time and shown read-only ("You can change
   * it below" — with nothing below), so the cursor could not be swapped without
   * going back to the recorder. The editor now owns the selection and persists it
   * through to the export payload.
   */
  onCursorPackChange?: (packId: string) => void;
  cursorDataset?: import("@/lib/cursorDataset").CursorDatasetAccessor | null;
  showCursor: boolean;
  onShowCursorChange: (value: boolean) => void;
  cursorScale: number[];
  onCursorScaleChange: (value: number[]) => void;
  cursorShadowEnabled: boolean;
  onCursorShadowEnabledChange: (value: boolean) => void;
  cursorSpotlightEnabled: boolean;
  onCursorSpotlightEnabledChange: (value: boolean) => void;
  /** Shrink the cursor as it moves faster, to keep it legible. */
  cursorSpeedScaleEnabled: boolean;
  onCursorSpeedScaleEnabledChange: (value: boolean) => void;
  cursorClickAnimationEnabled: boolean;
  onCursorClickAnimationEnabledChange: (value: boolean) => void;
  smoothCursor: boolean;
  onSmoothCursorChange: (value: boolean) => void;
  cursorSmoothingStrength: number;
  onCursorSmoothingStrengthChange: (value: number) => void;
  autoZoom: boolean;
  onAutoZoomChange: (value: boolean) => void;
  followCursorZoom: boolean;
  onFollowCursorZoomChange: (value: boolean) => void;
  zoomProfiles?: CursorZoomProfile[];
  onZoomProfileSelect: (profile: CursorZoomProfile) => void;
  clickZoomStrength: number[];
  onClickZoomStrengthChange: (value: number[]) => void;
  hoverZoomStrength: number[];
  onHoverZoomStrengthChange: (value: number[]) => void;
  clickZoomHold: number[];
  onClickZoomHoldChange: (value: number[]) => void;
  cursorSmoothingAlgorithm: CursorSmoothingAlgorithm;
  onCursorSmoothingAlgorithmChange: (value: CursorSmoothingAlgorithm) => void;
  cursorMaxLagPixels: number;
  onCursorMaxLagPixelsChange: (value: number) => void;
  cursorVelocityAwareness: number;
  onCursorVelocityAwarenessChange: (value: number) => void;
  cursorShowTrail: boolean;
  onCursorShowTrailChange: (value: boolean) => void;
  useCustomCursor: boolean;
  onUseCustomCursorChange: (value: boolean) => void;
  cursorStyle: "default" | "dot" | "ring" | "custom-svg";
  onCursorStyleChange: (value: "default" | "dot" | "ring" | "custom-svg") => void;
  cursorColor: string;
  onCursorColorChange: (value: string) => void;
  accentColor: string;
  onAccentColorChange: (value: string) => void;
  /** Called when the user triggers AI zoom tuning. */
  onAiTuneZoom?: () => void;
  /** True while AI tuning is in progress. */
  isAiTuneLoading?: boolean;
  /** Error or status message from the last AI tuning attempt. */
  aiTuneMessage?: string | null;
}

export interface CameraTabProps {
  sections: SectionControls;
  zoom: {
    isBrowserFallback: boolean;
    autoZoom: boolean;
    onAutoZoomChange: (value: boolean) => void;
    followCursorZoom: boolean;
    onFollowCursorZoomChange: (value: boolean) => void;
    zoomProfiles?: CursorZoomProfile[];
    onZoomProfileSelect: (profile: CursorZoomProfile) => void;
    clickZoomStrength: number[];
    onClickZoomStrengthChange: (value: number[]) => void;
    hoverZoomStrength: number[];
    clickZoomHold: number[];
    cursorDataset?: import("@/lib/cursorDataset").CursorDatasetAccessor | null;
    onAiTuneZoom?: () => void;
    isAiTuneLoading?: boolean;
    aiTuneMessage?: string | null;
  };
  motionEnabled: boolean;
  onMotionEnabledChange: (value: boolean) => void;
  trackingMode: import("@/features/editor/camera/cameraMotionTypes").CameraTrackingMode;
  onTrackingModeChange: (mode: import("@/features/editor/camera/cameraMotionTypes").CameraTrackingMode) => void;
  zoomAmount: number[];
  onZoomAmountChange: (value: number[]) => void;
  followSpeed: number[];
  onFollowSpeedChange: (value: number[]) => void;
  clickZoomStrength: number[];
  onClickZoomStrengthChange: (value: number[]) => void;
  clickAnimDuration: number[];
  onClickAnimDurationChange: (value: number[]) => void;
  safeZoneWidth: number[];
  onSafeZoneWidthChange: (value: number[]) => void;
  safeZoneHeight: number[];
  onSafeZoneHeightChange: (value: number[]) => void;
  smoothing: number[];
  onSmoothingChange: (value: number[]) => void;
  onReset: () => void;
  /** Smart camera (spring follow cam + motion blur). Optional so older callers still compile. */
  smartCamera?: import("@/lib/smartCamera").SmartCameraSettings;
  onSmartCameraChange?: (value: import("@/lib/smartCamera").SmartCameraSettings) => void;
}

export interface ExportTabProps {
  sections: SectionControls;
  onExport: () => void;
  isNative?: boolean;
  captureMode?: import("@/lib/nativeBridge").CaptureMode;
  cursorDataset?: import("@/lib/cursorDataset").CursorDatasetAccessor | null;
  liveSampleCount?: number;
  zoomKeyframes: import("@/lib/zoomKeyframes").ZoomKeyframe[];
}

export type { RefObject };

/** The webcam's Camera panel (Screen Studio style). */
export interface WebcamTabProps {
  hasCamera: boolean;
  hidden: boolean;
  onHiddenChange: (hidden: boolean) => void;
  /** Layout of the Layout-lane piece under the playhead. */
  layout: import("@/lib/cameraLayouts").CameraLayoutKind;
  onLayoutChange: (layout: import("@/lib/cameraLayouts").CameraLayoutKind) => void;
  position: WebcamPos;
  onPositionChange: (position: WebcamPos) => void;
  /** Bubble size as a multiple of the base size (1 = 100%). */
  scale: number;
  onScaleChange: (scale: number) => void;
  style: import("@/lib/cameraStyle").CameraStyle;
  onStyleChange: (patch: Partial<import("@/lib/cameraStyle").CameraStyle>) => void;
  freeFloat: boolean;
  onFreeFloatChange: (value: boolean) => void;
}
