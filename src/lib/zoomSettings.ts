/**
 * User-facing zoom settings.
 *
 * These are the knobs the settings panel exposes, persisted locally, and
 * translated into `ZoomKeyframeGeneratorOptions` at generation time. This is
 * the single place a user preference becomes a camera behaviour — previously
 * the panel wrote to a config object that no rendering path ever read, so every
 * control on it was inert.
 *
 * Only options the generator actually consumes appear here. There is
 * deliberately no GPU-acceleration toggle: zoom is a Canvas 2D `drawImage`
 * upscale of a sub-rectangle, and there is no WebGL zoom path to switch to.
 */

import type { ZoomKeyframeGeneratorOptions } from "./zoomKeyframes";

const STORAGE_KEY = "screenrec-zoom-settings";

export interface ZoomSettings {
  /** Scale applied on click. */
  clickScale: number;
  /** Scale applied on a sustained hover pause. */
  hoverScale: number;
  /** Scale applied on a scroll burst. */
  scrollScale: number;
  /** Scale applied while softly following the cursor between triggers. */
  followScale: number;
  /** Seconds a click zoom holds at full scale before easing back out. */
  clickHoldSecs: number;
  /** Seconds the push-in / zoom-out transitions take. */
  zoomInDuration: number;
  zoomOutDuration: number;
  /** Whether each trigger type contributes keyframes. */
  enableHover: boolean;
  enableDwell: boolean;
  enableScroll: boolean;
  enableMotionIntent: boolean;
  enableFollow: boolean;
}

export const DEFAULT_ZOOM_SETTINGS: ZoomSettings = {
  clickScale: 1.85,
  hoverScale: 1.35,
  scrollScale: 1.25,
  followScale: 1.1,
  clickHoldSecs: 2.0,
  zoomInDuration: 0.4,
  zoomOutDuration: 0.6,
  enableHover: true,
  enableDwell: true,
  enableScroll: true,
  enableMotionIntent: true,
  enableFollow: false,
};

/** Slider bounds, kept next to the settings so the UI and model can't drift. */
export const ZOOM_SETTING_BOUNDS = {
  clickScale: { min: 1.2, max: 2.5, step: 0.05 },
  hoverScale: { min: 1.05, max: 2.0, step: 0.05 },
  scrollScale: { min: 1.05, max: 2.0, step: 0.05 },
  followScale: { min: 1.02, max: 1.4, step: 0.02 },
  clickHoldSecs: { min: 0.5, max: 4.0, step: 0.1 },
  zoomInDuration: { min: 0.15, max: 1.2, step: 0.05 },
  zoomOutDuration: { min: 0.2, max: 1.5, step: 0.05 },
} as const;

// ---------------------------------------------------------------------------
// Presets
// ---------------------------------------------------------------------------

export type ZoomPresetId = "off" | "subtle" | "balanced" | "punchy";

export interface ZoomPreset {
  id: ZoomPresetId;
  label: string;
  description: string;
  /** `null` disables zoom generation entirely. */
  settings: ZoomSettings | null;
}

/**
 * Zoom intensity presets, in dropdown order.
 *
 * These map to real generator behaviour. The previous presets ("Spotlight",
 * "Cinematic Pan", "Manual — hold Z") described a live-camera state machine
 * that was never mounted, so selecting any of them changed nothing.
 */
export const ZOOM_PRESETS: readonly ZoomPreset[] = [
  {
    id: "off",
    label: "Off",
    description: "Full-screen capture with no zoom",
    settings: null,
  },
  {
    id: "subtle",
    label: "Subtle",
    description: "Gentle emphasis on clicks only",
    settings: {
      ...DEFAULT_ZOOM_SETTINGS,
      clickScale: 1.4,
      hoverScale: 1.12,
      scrollScale: 1.1,
      enableHover: false,
      enableDwell: false,
      enableMotionIntent: false,
    },
  },
  {
    id: "balanced",
    label: "Balanced",
    description: "Clicks and pauses, returns to full screen",
    settings: { ...DEFAULT_ZOOM_SETTINGS },
  },
  {
    id: "punchy",
    label: "Punchy",
    description: "Strong, long-holding zoom on clicks",
    settings: {
      ...DEFAULT_ZOOM_SETTINGS,
      clickScale: 2.4,
      hoverScale: 1.6,
      scrollScale: 1.4,
      clickHoldSecs: 3.0,
    },
  },
];

export function getZoomPreset(id: ZoomPresetId): ZoomPreset {
  return ZOOM_PRESETS.find((preset) => preset.id === id) ?? ZOOM_PRESETS[2];
}

// ---------------------------------------------------------------------------
// Translation to generator options
// ---------------------------------------------------------------------------

/**
 * Project user settings onto generator options.
 *
 * `dwellScale` is intentionally tied to `hoverScale`: dwell and hover detect
 * the same pause with different thresholds, so giving them independent scales
 * let one pause produce two visibly different zooms.
 *
 * The `off` preset is expressed as "every trigger disabled" rather than as a
 * separate flag, so there is exactly one description of what will be generated
 * and the evaluator still receives a valid (full-screen-only) keyframe list.
 */
export function toGeneratorOptions(
  preset: ZoomPresetId,
  settings: ZoomSettings,
): ZoomKeyframeGeneratorOptions {
  const enabled = getZoomPreset(preset).settings !== null;
  return {
    clickScale: settings.clickScale,
    hoverScale: settings.hoverScale,
    dwellScale: settings.hoverScale,
    scrollScale: settings.scrollScale,
    followScale: settings.followScale,
    clickHoldSecs: settings.clickHoldSecs,
    zoomInDuration: settings.zoomInDuration,
    zoomOutDuration: settings.zoomOutDuration,
    enableClick: enabled,
    enableHover: enabled && settings.enableHover,
    enableDwell: enabled && settings.enableDwell,
    enableScroll: enabled && settings.enableScroll,
    enableMotionIntent: enabled && settings.enableMotionIntent,
    enableFollow: enabled && settings.enableFollow,
  };
}

// ---------------------------------------------------------------------------
// Validation & persistence
// ---------------------------------------------------------------------------

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.min(max, Math.max(min, value))
    : fallback;
}

function coerceBoolean(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

/**
 * Merge an arbitrary persisted blob over the defaults, discarding anything
 * malformed. Local storage is user-writable and survives app upgrades, so
 * every field is treated as untrusted.
 */
export function normalizeZoomSettings(input: unknown): ZoomSettings {
  const raw = (input ?? {}) as Partial<Record<keyof ZoomSettings, unknown>>;
  const b = ZOOM_SETTING_BOUNDS;

  return {
    clickScale: clampNumber(raw.clickScale, b.clickScale.min, b.clickScale.max, DEFAULT_ZOOM_SETTINGS.clickScale),
    hoverScale: clampNumber(raw.hoverScale, b.hoverScale.min, b.hoverScale.max, DEFAULT_ZOOM_SETTINGS.hoverScale),
    scrollScale: clampNumber(raw.scrollScale, b.scrollScale.min, b.scrollScale.max, DEFAULT_ZOOM_SETTINGS.scrollScale),
    followScale: clampNumber(raw.followScale, b.followScale.min, b.followScale.max, DEFAULT_ZOOM_SETTINGS.followScale),
    clickHoldSecs: clampNumber(raw.clickHoldSecs, b.clickHoldSecs.min, b.clickHoldSecs.max, DEFAULT_ZOOM_SETTINGS.clickHoldSecs),
    zoomInDuration: clampNumber(raw.zoomInDuration, b.zoomInDuration.min, b.zoomInDuration.max, DEFAULT_ZOOM_SETTINGS.zoomInDuration),
    zoomOutDuration: clampNumber(raw.zoomOutDuration, b.zoomOutDuration.min, b.zoomOutDuration.max, DEFAULT_ZOOM_SETTINGS.zoomOutDuration),
    enableHover: coerceBoolean(raw.enableHover, DEFAULT_ZOOM_SETTINGS.enableHover),
    enableDwell: coerceBoolean(raw.enableDwell, DEFAULT_ZOOM_SETTINGS.enableDwell),
    enableScroll: coerceBoolean(raw.enableScroll, DEFAULT_ZOOM_SETTINGS.enableScroll),
    enableMotionIntent: coerceBoolean(raw.enableMotionIntent, DEFAULT_ZOOM_SETTINGS.enableMotionIntent),
    enableFollow: coerceBoolean(raw.enableFollow, DEFAULT_ZOOM_SETTINGS.enableFollow),
  };
}

export function loadZoomSettings(): ZoomSettings {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (!stored) return { ...DEFAULT_ZOOM_SETTINGS };
    return normalizeZoomSettings(JSON.parse(stored));
  } catch {
    return { ...DEFAULT_ZOOM_SETTINGS };
  }
}

export function saveZoomSettings(settings: ZoomSettings): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Storage unavailable (private mode / quota) — settings stay in memory.
  }
}

/** The active settings for a preset, normalised. */
export function settingsForPreset(id: ZoomPresetId): ZoomSettings | null {
  const preset = getZoomPreset(id);
  return preset.settings ? normalizeZoomSettings(preset.settings) : null;
}