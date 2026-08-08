/**
 * Identifier for every camera behaviour the dynamic zoom engine can produce.
 * - `auto`: spring camera that follows the cursor with a click emphasis.
 * - `focus-click`: stays full-screen until a click draws attention to it.
 * - `spotlight`: no zoom at all; only dims the frame around a cursor halo.
 * - `cinematic-pan`: gently pans between the thirds of the frame.
 * - `manual`: zooms only while the configured hotkey is held.
 * - `off`: bypasses all processing and copies frames untouched.
 */
export type ZoomPresetId = "auto" | "focus-click" | "spotlight" | "cinematic-pan" | "manual" | "off";

/** Interpolation family used to animate the camera toward its targets. */
export type ZoomInterpolation = "lerp" | "spring";

/** Static description of a zoom preset, used for the UI dropdown. */
export interface ZoomPreset {
  /** Unique preset identifier, matches {@link ZoomPresetId}. */
  id: ZoomPresetId;
  /** Short display name shown in the UI. */
  label: string;
  /** One-line description shown in tooltips and dropdown items. */
  description: string;
  /** Which interpolation the engine uses for this preset. */
  interpolation: ZoomInterpolation;
}

/** All user-tunable knobs that drive the zoom engine. */
export interface ZoomEngineConfig {
  /** Base follow zoom level for the `auto` preset (1.05–1.5). */
  autoZoom: number;
  /** Boosted zoom level applied briefly after a click (1.2–2.5). */
  clickZoom: number;
  /** How long the click-zoom boost lasts, in milliseconds. */
  clickDurationMs: number;
  /** Outer radius, in source pixels, of the spotlight halo. */
  spotlightRadius: number;
  /** Dim strength of the spotlight overlay outside the halo (0–1). */
  spotlightDim: number;
  /** Single key that toggles the `manual` preset's zoom. */
  manualHotkey: string;
  /** When true, prefer the WebGL2 renderer for crop + scale. */
  gpuAcceleration: boolean;
  /** Zoom level for the `focus-click` double-click boost. */
  doubleClickZoom: number;
  /** Max gap, in ms, between two clicks that counts as a double-click. */
  doubleClickWindowMs: number;
  /** How long the double-click boost is held, in ms. */
  doubleClickDurationMs: number;
  /** Cursor movement (px per frame) under which the cursor is idle. */
  idleVelocityThreshold: number;
  /** Idle time, in ms, after which `auto` freezes the viewport. */
  idleFreezeMs: number;
  /** Zoom level used by the `cinematic-pan` preset (1.1–1.5). */
  cinematicPanZoom: number;

  // ── Dynamic Auto-Zoom Camera Engine tunables ──────────────────────────
  /** Base zoom level when the camera is at rest. */
  baseZoom: number;
  /** Focus zoom level when the camera zooms into cursor position. */
  focusZoom: number;
  /** Temporary zoom boost applied on mouse click. */
  clickBoost: number;
  /** Delay (ms) before entering Focused state after cursor pauses. */
  focusDelay: number;
  /** Delay (ms) before returning to Idle after no movement. */
  idleDelay: number;
  /** Pan speed (0.01–1.0) for viewport interpolation. */
  panSpeed: number;
  /** Zoom speed (0.01–1.0) for zoom level interpolation. */
  zoomSpeed: number;
  /** Edge padding ratio (0.0–0.3) preventing camera from hugging screen edges. */
  edgePadding: number;
  /** Cursor bias ratio (0.3–0.5) — golden-third positioning instead of dead center. */
  cursorBias: number;
  /** Minimum cursor movement (px) before the camera responds (dead zone). */
  minMovementThreshold: number;
  /** Cursor velocity (px/s) above which rapid-movement protection activates. */
  rapidVelocityThreshold: number;
  /** Decay time (ms) after rapid movement before camera can re-enter Focused. */
  rapidMovementCooldown: number;
  /** Pan speed multiplier during rapid movement (higher = faster tracking). */
  rapidPanMultiplier: number;
  /** Distance (px) from focus origin that triggers exit from Focused state. */
  focusExitDistance: number;
}

/** Dynamic Auto-Zoom state machine phases. */
export type AutoZoomPhase = "idle" | "tracking" | "focused";

/** Per-frame snapshot of the auto-zoom controller's internal state. */
export interface AutoZoomControllerState {
  phase: AutoZoomPhase;
  /** Smoothed viewport origin X (source pixels). */
  viewportX: number;
  /** Smoothed viewport origin Y (source pixels). */
  viewportY: number;
  /** Smoothed zoom level. */
  zoom: number;
  /** Raw target viewport origin X. */
  targetX: number;
  /** Raw target viewport origin Y. */
  targetY: number;
  /** Raw target zoom level. */
  targetZoom: number;
  /** Cursor position at the moment focus was entered (pixels). */
  focusOriginX: number;
  focusOriginY: number;
  /** Timestamp when the cursor last moved (performance.now). */
  lastMoveTime: number;
  /** Timestamp when the camera entered the Focused phase. */
  focusEntryTime: number;
  /** Total idle time accumulated (ms). */
  idleTimer: number;
  /** Cursor velocity in px/s. */
  cursorVelocity: number;
  /** Cursor position from previous frame. */
  prevCursorX: number;
  prevCursorY: number;
  /** Whether rapid-movement protection is currently active. */
  rapidMovementActive: boolean;
  /** Timestamp when rapid movement ended. */
  rapidMovementEndTime: number;
  /** Spring velocity of the zoom level. */
  zoomVelocity: number;
  /** Spring velocity of the viewport origin, x axis. */
  panVelocityX: number;
  /** Spring velocity of the viewport origin, y axis. */
  panVelocityY: number;
  /** Timestamp of the previous engine update (performance.now). */
  lastFrameTime: number;
}

/** Full, per-frame snapshot of the camera and input state. */
export interface ZoomEngineState {
  /** Current viewport origin (source pixels), x axis. */
  viewportX: number;
  /** Current viewport origin (source pixels), y axis. */
  viewportY: number;
  /** Current, smoothed zoom level (1 = full-screen capture). */
  zoom: number;
  /** Where the viewport wants to settle, x axis. */
  targetViewportX: number;
  /** Where the viewport wants to settle, y axis. */
  targetViewportY: number;
  /** Zoom level the camera is animating toward. */
  targetZoom: number;
  /** Last reported cursor x position, in source pixels. */
  cursorScreenX: number;
  /** Last reported cursor y position, in source pixels. */
  cursorScreenY: number;
  /** Whether a mouse button is currently held. */
  isMouseDown: boolean;
  /** Whether the manual hotkey is currently held. */
  isManualHotkeyPressed: boolean;
  /** Timestamp (same clock as the engine's `now`) of the last click. */
  lastClickTime: number;
  /** Timestamp of the click before {@link lastClickTime}. */
  previousClickTime: number;
  /** Preset currently driving the camera. */
  activePreset: ZoomPresetId;
  /** Time step, in seconds, used for the current update. */
  deltaTime: number;
  /** Spring velocity of the viewport, x axis. */
  velocityX: number;
  /** Spring velocity of the viewport, y axis. */
  velocityY: number;
  /** 3×3 grid cell the cursor currently occupies. */
  currentGridCell: { x: number; y: number };
  /** True while the cinematic-pan camera is still travelling. */
  isPanning: boolean;
  /** Distance (px) the cursor travelled last frame. */
  cursorVelocity: number;
  /** Accumulated idle time, in ms. */
  idleTimer: number;
  /** Cursor x position from the previous frame. */
  prevCursorScreenX: number;
  /** Cursor y position from the previous frame. */
  prevCursorScreenY: number;
  /** Spring velocity of the zoom level. */
  zoomVelocity: number;
  /** Timestamp of the previous engine update (performance.now). */
  lastFrameTime: number;
  /** Internal state of the dynamic auto-zoom controller (state machine). */
  autoZoomState: AutoZoomControllerState;
}

/** The six selectable presets, in dropdown order. */
export const ZOOM_PRESETS: readonly ZoomPreset[] = [
  { id: "auto", label: "Auto", description: "Follow cursor with a soft click emphasis", interpolation: "spring" },
  { id: "focus-click", label: "Focus Click", description: "Stay still until a click needs attention", interpolation: "lerp" },
  { id: "spotlight", label: "Spotlight", description: "Dim the screen around a soft cursor halo", interpolation: "lerp" },
  { id: "cinematic-pan", label: "Cinematic Pan", description: "Pan gently between the cursor's thirds", interpolation: "lerp" },
  { id: "manual", label: "Manual", description: "Hold Z to zoom toward the cursor", interpolation: "lerp" },
  { id: "off", label: "Off", description: "Full-screen capture with zero zoom overhead", interpolation: "lerp" },
];

/** Sensible starting values for {@link ZoomEngineConfig}. */
export const DEFAULT_ZOOM_CONFIG: ZoomEngineConfig = {
  autoZoom: 1.15,
  clickZoom: 1.6,
  clickDurationMs: 400,
  spotlightRadius: 140,
  spotlightDim: 0.4,
  manualHotkey: "z",
  gpuAcceleration: true,
  doubleClickZoom: 2,
  doubleClickWindowMs: 400,
  doubleClickDurationMs: 800,
  idleVelocityThreshold: 2,
  idleFreezeMs: 1500,
  cinematicPanZoom: 1.3,
  baseZoom: 1.0,
  focusZoom: 1.45,
  clickBoost: 0.08,
  focusDelay: 300,
  idleDelay: 800,
  panSpeed: 0.12,
  zoomSpeed: 0.06,
  edgePadding: 0.15,
  cursorBias: 0.4,
  minMovementThreshold: 3,
  rapidVelocityThreshold: 2000,
  rapidMovementCooldown: 500,
  rapidPanMultiplier: 2.5,
  focusExitDistance: 150,
};
