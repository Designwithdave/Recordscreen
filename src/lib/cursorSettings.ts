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

  /**
   * Whether to draw a tracking ring around the cursor.
   *
   * Distinct from `spotlightEnabled`: the spotlight is a filled glow that
   * washes out what's behind the pointer, while this is a stroked ring that
   * follows it. A ring keeps the surrounding UI readable, which is the whole
   * point when the thing being pointed at is the content.
   *
   * Optional, like `motionBlurEnabled` and `showTrail` beside it. It was
   * declared required while no editor state, inspector control or preset set
   * produced it, so every object literal constructing a `CursorSettings` failed
   * to typecheck. Both renderers already read it defensively (`?? false`).
   */
  highlightRingEnabled?: boolean;

  /** Whether to animate a ripple on click */
  clickAnimationEnabled: boolean;

  /** Whether to smooth cursor motion with interpolation */
  smoothMotionEnabled: boolean;

  /**
   * Shrink the cursor as it moves faster.
   *
   * A fixed-size cursor crossing a 4K frame reads as a blur during fast
   * movement; shrinking it keeps the pointer legible exactly when the eye is
   * tracking it hardest. Off by default because it is a deliberate stylistic
   * choice, not a universal improvement.
   */
  speedScaleEnabled: boolean;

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

  /**
   * Draw fading ghosts of the cursor along its recent path.
   *
   * Distinct from `showTrail`: the trail is a row of discrete dots, while
   * motion blur is a stack of translucent cursor sprites, which reads as
   * speed rather than as a drawn-on annotation. Off by default because it is a
   * stylistic choice, not an improvement at every speed.
   */
  motionBlurEnabled?: boolean;

  /**
   * Motion-blur intensity, 0–100.
   * 0 = no blur, 50 = balanced, 100 = longest streak. Scales both ghost count
   * and the distance the ghosts span.
   */
  motionBlurStrength?: number;

  /** Ghost sprites drawn behind the cursor. Clamped to `MOTION_BLUR.maxSamples`. */
  motionBlurSamples?: number;

  cursorStyle?: "default" | "dot" | "ring" | "custom-svg";
  cursorColor?: string;
  accentColor?: string;
}

export const defaultCursorSettings: CursorSettings = {
  visible: true,
  scale: 1,
  shadowEnabled: true,
  spotlightEnabled: false,
  /**
   * Off by default for the same reason as `smoothMotionEnabled` below: this flag
   * was previously inert, so any default that changed existing output would
   * silently alter every prior export. Scenes that ask for it
   * (`cursorHighlightEnabled`, set by the coding/tutorial templates) still get it.
   */
  highlightRingEnabled: false,
  clickAnimationEnabled: true,
  /**
   * Off by default. This flag used to be inert — nothing read it, so it could
   * safely default to on — but it now gates spring smoothing of the replayed
   * cursor in the export compositor. Turning it on by default would change every
   * existing export, and a smoothed cursor lags the real one slightly, which is a
   * look to opt into rather than inherit. Presets in `cursorPresets.ts` that set
   * this explicitly still get the smoothing they advertise.
   */
  smoothMotionEnabled: false,
  speedScaleEnabled: false,
  smoothingStrength: 50,
  smoothingAlgorithm: "catmull-rom",
  smoothingVelocityAwareness: 0.8,
  smoothingMaxLagPixels: 20,
  smoothingMode: "postprocess",
  showTrail: false,
  trailLength: 4,
  trailFade: 0.18,
  motionBlurEnabled: false,
  motionBlurStrength: 50,
  motionBlurSamples: 6,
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

/**
 * Cursor edge length as a fraction of the card/canvas width at scale 1.
 *
 * Shared by the export compositor (`frameRenderer.ts`, `cursorSizeFraction`) and
 * the Editor's preview overlay, so the cursor the user positions in the preview
 * is the same size as the one they get in the file. The export derives its
 * effective scale as `cursorSizeFraction / CURSOR_CARD_FRACTION`, which makes
 * this value the 100% reference for both.
 */
export const CURSOR_CARD_FRACTION = 0.025;

/** Spotlight radius in pixels */
export const SPOTLIGHT_RADIUS_PX = 40;

/** Spotlight opacity (0.0 - 1.0) */
export const SPOTLIGHT_OPACITY = 0.15;

/** Click animation duration in seconds */
export const CLICK_ANIMATION_DURATION = 0.3;

/**
 * Tracking ring drawn around the cursor.
 *
 * `radiusPx` is a multiple of the cursor's *drawn* size rather than a fixed
 * pixel value, so the ring stays proportional at any cursor scale — a fixed
 * 28px ring swallows a 300% cursor and looks like a speck next to a 25% one.
 */
export const CURSOR_HIGHLIGHT = {
  /** Ring radius as a multiple of the drawn cursor size. */
  radiusScale: 2.2,
  /** Stroke width as a multiple of the drawn cursor size. */
  strokeScale: 0.16,
  /** Hard floor/ceiling in px, so the ring stays legible at extreme scales. */
  minRadiusPx: 14,
  maxRadiusPx: 96,
  minStrokePx: 1.5,
  maxStrokePx: 8,
  /** Ring opacity. */
  opacity: 0.85,
  /** Soft outward glow, matched by a canvas shadow under the stroke. */
  glowBlurScale: 0.5,
  /** Ring colour. Reuses the click ripple's amber so the two read as one system. */
  color: "251, 191, 36",
} as const;

/**
 * Ring geometry for a cursor drawn at `drawnSizePx`.
 *
 * Shared by the canvas renderer and the DOM preview so the ring cannot drift
 * between what the user watched and what they exported.
 */
export function cursorHighlightGeometry(drawnSizePx: number): {
  radiusPx: number;
  strokePx: number;
  glowBlurPx: number;
} {
  const size = Number.isFinite(drawnSizePx) && drawnSizePx > 0 ? drawnSizePx : DEFAULT_CURSOR_SIZE_PX;

  const radius = clamp(
    size * CURSOR_HIGHLIGHT.radiusScale,
    CURSOR_HIGHLIGHT.minRadiusPx,
    CURSOR_HIGHLIGHT.maxRadiusPx
  );
  const stroke = clamp(
    size * CURSOR_HIGHLIGHT.strokeScale,
    CURSOR_HIGHLIGHT.minStrokePx,
    CURSOR_HIGHLIGHT.maxStrokePx
  );

  return { radiusPx: radius, strokePx: stroke, glowBlurPx: radius * CURSOR_HIGHLIGHT.glowBlurScale };
}

/** Shadow configuration */
export const CURSOR_SHADOW = {
  blur: 10,
  offsetX: 3,
  offsetY: 3,
  color: "rgba(0, 0, 0, 0.35)",
};

/** Motion smoothing lerp factor (0.0 = no smoothing, 1.0 = instant) */
export const MOTION_SMOOTH_FACTOR = 0.3;

// ── Velocity-based cursor scaling ─────────────────────────────────────────

/**
 * Tunables for velocity-based cursor scaling.
 *
 * Speeds are %/sec of the capture region, which makes them independent of
 * resolution: crossing a 1920px-wide region in half a second is 200 %/sec
 * whether that region is 720p or 4K.
 */
export const SPEED_SCALE = {
  /**
   * Below this speed the cursor renders at full size. Covers slow, deliberate
   * pointing, where shrinking would just look like a rendering glitch.
   */
  minSpeed: 30,
  /**
   * Speed at which the cursor reaches its smallest size. A brisk flick across a
   * full-width region lands around 400–600 %/sec.
   */
  maxSpeed: 600,
  /**
   * Scale factor applied at `maxSpeed`. Deliberately mild — a cursor that
   * shrinks dramatically reads as lag rather than polish.
   */
  minFactor: 0.72,
} as const;

/**
 * Cursor size multiplier for a given speed.
 *
 * Returns 1 below `minSpeed` and eases to `minFactor` at `maxSpeed` via
 * smoothstep, so there is no visible "knee" where the shrink begins. Shared by
 * the live recording compositor and the export compositor so a re-exported
 * video matches what was recorded.
 */
export function computeSpeedCursorScale(speedPctPerSec: number, enabled: boolean): number {
  if (!enabled || !Number.isFinite(speedPctPerSec) || speedPctPerSec <= SPEED_SCALE.minSpeed) {
    return 1;
  }
  const span = SPEED_SCALE.maxSpeed - SPEED_SCALE.minSpeed;
  const t = Math.min(1, Math.max(0, (speedPctPerSec - SPEED_SCALE.minSpeed) / span));
  const eased = t * t * (3 - 2 * t); // smoothstep
  return 1 + (SPEED_SCALE.minFactor - 1) * eased;
}

// ── Motion blur ───────────────────────────────────────────────────────────

/**
 * Tunables for cursor motion blur.
 *
 * Like `SPEED_SCALE`, speeds are %/sec of the capture region so the tuning
 * holds at any resolution.
 */
export const MOTION_BLUR = {
  /**
   * Below this speed no ghosts are drawn at all.
   *
   * A cursor that is barely moving should be perfectly crisp; a visible smear
   * while someone is pointing at something reads as a rendering fault, not as
   * speed.
   */
  minSpeed: 40,
  /**
   * Speed at which the trail reaches full length and opacity. A deliberate
   * cross-frame drag runs well past this.
   */
  maxSpeed: 500,
  /** Ghost sprites drawn at full strength. */
  maxSamples: 12,
  /**
   * Fraction of the recent path the ghosts span, at full strength.
   * Below 1 so the streak trails the cursor instead of covering it.
   */
  maxSpanRatio: 0.75,
  /** Opacity of the ghost nearest the cursor, at full strength. */
  maxGhostAlpha: 0.45,
  /**
   * Ghosts further back fade quadratically rather than linearly, so the streak
   * has a dense head and a diffuse tail instead of an even ribbon.
   */
  falloffPower: 2,
} as const;

/**
 * Ghost sprite layout for a given speed, or `null` when the cursor is slow
 * enough that motion blur would only add noise.
 *
 * Returns the ghost count and the peak opacity; `computeMotionBlurTrail` in
 * cursorRenderer turns these into positioned sprites. Kept here beside the
 * tunables so the live compositor and the export compositor derive identical
 * blur from identical settings.
 *
 * @param speedPctPerSec Cursor speed in %/sec of the capture region
 * @param strength      User intensity, 0–100
 */
export function computeMotionBlurProfile(
  speedPctPerSec: number,
  strength: number | undefined,
  samples?: number
): { ghostCount: number; peakAlpha: number; spanRatio: number } | null {
  const intensity = clamp((strength ?? defaultCursorSettings.motionBlurStrength) / 100, 0, 1);
  if (intensity <= 0) return null;
  if (!Number.isFinite(speedPctPerSec) || speedPctPerSec <= MOTION_BLUR.minSpeed) return null;

  const span = MOTION_BLUR.maxSpeed - MOTION_BLUR.minSpeed;
  const t = Math.min(1, Math.max(0, (speedPctPerSec - MOTION_BLUR.minSpeed) / span));
  const eased = t * t * (3 - 2 * t); // smoothstep

  const requested = Math.round((samples ?? defaultCursorSettings.motionBlurSamples) * intensity);
  const ghostCount = Math.min(MOTION_BLUR.maxSamples, Math.max(1, requested));
  return {
    ghostCount,
    peakAlpha: MOTION_BLUR.maxGhostAlpha * eased * intensity,
    spanRatio: MOTION_BLUR.maxSpanRatio * eased,
  };
}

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
    highlightRingEnabled:
      settings.highlightRingEnabled ?? defaultCursorSettings.highlightRingEnabled,
    clickAnimationEnabled:
      settings.clickAnimationEnabled ?? defaultCursorSettings.clickAnimationEnabled,
    smoothMotionEnabled:
      settings.smoothMotionEnabled ?? defaultCursorSettings.smoothMotionEnabled,
    speedScaleEnabled:
      settings.speedScaleEnabled ?? defaultCursorSettings.speedScaleEnabled,
    cursorType: settings.cursorType ?? defaultCursorSettings.cursorType,
    smoothingStrength: settings.smoothingStrength ?? defaultCursorSettings.smoothingStrength,
    smoothingAlgorithm: settings.smoothingAlgorithm ?? defaultCursorSettings.smoothingAlgorithm,
    smoothingVelocityAwareness: settings.smoothingVelocityAwareness ?? defaultCursorSettings.smoothingVelocityAwareness,
    smoothingMaxLagPixels: settings.smoothingMaxLagPixels ?? defaultCursorSettings.smoothingMaxLagPixels,
    smoothingMode: settings.smoothingMode ?? defaultCursorSettings.smoothingMode,
    showTrail: settings.showTrail ?? defaultCursorSettings.showTrail,
    trailLength: settings.trailLength ?? defaultCursorSettings.trailLength,
    trailFade: settings.trailFade ?? defaultCursorSettings.trailFade,
    motionBlurEnabled: settings.motionBlurEnabled ?? defaultCursorSettings.motionBlurEnabled,
    motionBlurStrength: clamp(
      settings.motionBlurStrength ?? defaultCursorSettings.motionBlurStrength,
      0,
      100
    ),
    motionBlurSamples: clamp(
      Math.round(settings.motionBlurSamples ?? defaultCursorSettings.motionBlurSamples),
      1,
      MOTION_BLUR.maxSamples
    ),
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
