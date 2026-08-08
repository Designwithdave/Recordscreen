/**
 * Cursor Settings Model
 *
 * Defines the configuration for cursor appearance and effects
 * during recording, preview, and export.
 *
 * Architecture is designed to support future keyframe-based
 * cursor animation without major refactoring.
 */

export type CursorType =
  | "default"
  | "pointer"
  | "text"
  | "crosshair"
  | "wait"
  | "move"
  | "resize-ns"
  | "resize-ew"
  | "resize-nesw"
  | "resize-nwse"
  | "not-allowed"
  | "help"
  | "progress"
  | "zoom-in"
  | "zoom-out"
  | "grab"
  | "grabbing"
  | "custom";

export interface CursorSettings {
  /** Whether the cursor is visible in export */
  visible: boolean;

  /** Scale factor (1.0 = 100%, 3.0 = 300%) */
  scale: number;

  /** Base size for vector cursor styles, in output pixels. */
  cursorSize?: number;

  /** Whether to draw a soft shadow behind the cursor */
  shadowEnabled: boolean;

  /** Whether to draw a spotlight/glow behind the cursor */
  spotlightEnabled: boolean;

  /** Whether to animate a ripple on click */
  clickAnimationEnabled: boolean;

  /** Whether to smooth cursor motion with interpolation */
  smoothMotionEnabled: boolean;

  /** The type of cursor to render (preserves system cursor type) */
  cursorType?: CursorType;

  /**
   * Post-recording cursor path smoothing strength (0–100).
   * 0 = raw path, 50 = balanced, 100 = maximum smoothing.
   * Only applies during playback/export, NOT during recording.
   */
  smoothingStrength?: number;

  /** High-quality cursor motion configuration shared by preview and export. */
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
}

export const defaultCursorSettings: CursorSettings = {
  visible: true,
  scale: 1,
  shadowEnabled: true,
  spotlightEnabled: false,
  clickAnimationEnabled: true,
  smoothMotionEnabled: true,
  smoothingStrength: 50,
  smoothingAlgorithm: "catmull-rom",
  smoothingVelocityAwareness: 0.8,
  smoothingMaxLagPixels: 20,
  smoothingMode: "postprocess",
  showTrail: false,
  trailLength: 4,
  trailFade: 0.18,
  cursorStyle: "default",
  cursorColor: "#ffffff",
  accentColor: "#fbbf24",
};

export const CURSOR_SCALE_PRESETS = [
  { label: "Normal", value: 1.0 },
  { label: "Large", value: 1.5 },
  { label: "Extra Large", value: 2.0 },
  { label: "Huge", value: 3.0 },
] as const;

export const CURSOR_SCALE_MIN = 1.0;
export const CURSOR_SCALE_MAX = 3.0;
export const CURSOR_SCALE_STEP = 0.1;

/** Hotspot definitions for each cursor type (in fraction of cursor image size) */
export const CURSOR_HOTSPOTS: Record<CursorType, { x: number; y: number }> = {
  default: { x: 0, y: 0 },
  pointer: { x: 0, y: 0 },
  text: { x: 0.5, y: 0.5 },
  crosshair: { x: 0.5, y: 0.5 },
  wait: { x: 0.5, y: 0.5 },
  move: { x: 0.5, y: 0.5 },
  "resize-ns": { x: 0.5, y: 0.5 },
  "resize-ew": { x: 0.5, y: 0.5 },
  "resize-nesw": { x: 0.5, y: 0.5 },
  "resize-nwse": { x: 0.5, y: 0.5 },
  "not-allowed": { x: 0.5, y: 0.5 },
  help: { x: 0, y: 0 },
  progress: { x: 0.5, y: 0.5 },
  "zoom-in": { x: 0.5, y: 0.5 },
  "zoom-out": { x: 0.5, y: 0.5 },
  grab: { x: 0.5, y: 0.5 },
  grabbing: { x: 0.5, y: 0.5 },
  custom: { x: 0, y: 0 },
};

/** Default cursor size in pixels at 100% scale */
export const DEFAULT_CURSOR_SIZE_PX = 24;

/** Spotlight radius in pixels */
export const SPOTLIGHT_RADIUS_PX = 40;

/** Spotlight opacity (0.0 - 1.0) */
export const SPOTLIGHT_OPACITY = 0.15;

/** Click animation duration in seconds */
export const CLICK_ANIMATION_DURATION = 0.3;

/** Shadow configuration */
export const CURSOR_SHADOW = {
  blur: 10,
  offsetX: 3,
  offsetY: 3,
  color: "rgba(0, 0, 0, 0.35)",
};

/** Motion smoothing lerp factor (0.0 = no smoothing, 1.0 = instant) */
export const MOTION_SMOOTH_FACTOR = 0.3;

/**
 * Validate and normalize cursor settings.
 */
export function normalizeCursorSettings(
  settings: Partial<CursorSettings>
): CursorSettings {
  return {
    visible: settings.visible ?? defaultCursorSettings.visible,
    scale: clamp(
      settings.scale ?? defaultCursorSettings.scale,
      CURSOR_SCALE_MIN,
      CURSOR_SCALE_MAX
    ),
    cursorSize: settings.cursorSize ?? defaultCursorSettings.cursorSize,
    shadowEnabled: settings.shadowEnabled ?? defaultCursorSettings.shadowEnabled,
    spotlightEnabled:
      settings.spotlightEnabled ?? defaultCursorSettings.spotlightEnabled,
    clickAnimationEnabled:
      settings.clickAnimationEnabled ?? defaultCursorSettings.clickAnimationEnabled,
    smoothMotionEnabled:
      settings.smoothMotionEnabled ?? defaultCursorSettings.smoothMotionEnabled,
    cursorType: settings.cursorType ?? defaultCursorSettings.cursorType,
    smoothingStrength: settings.smoothingStrength ?? defaultCursorSettings.smoothingStrength,
    smoothingAlgorithm: settings.smoothingAlgorithm ?? defaultCursorSettings.smoothingAlgorithm,
    smoothingVelocityAwareness: settings.smoothingVelocityAwareness ?? defaultCursorSettings.smoothingVelocityAwareness,
    smoothingMaxLagPixels: settings.smoothingMaxLagPixels ?? defaultCursorSettings.smoothingMaxLagPixels,
    smoothingMode: settings.smoothingMode ?? defaultCursorSettings.smoothingMode,
    showTrail: settings.showTrail ?? defaultCursorSettings.showTrail,
    trailLength: settings.trailLength ?? defaultCursorSettings.trailLength,
    trailFade: settings.trailFade ?? defaultCursorSettings.trailFade,
    cursorStyle: settings.cursorStyle ?? defaultCursorSettings.cursorStyle,
    cursorColor: settings.cursorColor ?? defaultCursorSettings.cursorColor,
    accentColor: settings.accentColor ?? defaultCursorSettings.accentColor,
  };
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * Convert cursor scale to a percentage label.
 */
export function cursorScaleToLabel(scale: number): string {
  return `${Math.round(scale * 100)}%`;
}

/**
 * Get the nearest preset label for a given scale.
 */
export function getCursorScalePresetLabel(scale: number): string {
  const preset = CURSOR_SCALE_PRESETS.find((p) => p.value === scale);
  if (preset) return preset.label;
  return cursorScaleToLabel(scale);
}
