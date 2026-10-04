import { clamp } from "./mathUtils";
import { CURSOR_SMOOTHING_DEFAULT, getCursorSpringConfig } from "./cursorSpringConfig";

export interface CursorPoint {
  x: number;
  y: number;
  timestamp: number;
}

/**
 * Raw, unsmoothed cursor sample consumed by the smoothing pipeline.
 * This is the public input type for `generateSmoothedPath()` /
 * `smoothCursorTrack()` — consumers should type their recorded data with it.
 */
export interface CursorRawPoint {
  t: number;
  x: number;
  y: number;
  click?: boolean;
  cursorType?: string;
}

/**
 * Algorithms that actually have an implementation. `bezier` and `kalman`
 * were previously advertised but never implemented; they are rejected by
 * `normalizeConfig()` (which falls back to `"catmull-rom"` with a warning).
 */
export type CursorAlgorithm = "catmull-rom" | "mass-spring";

/** Physics / smoothing parameters of the cursor motion filter. */
export interface CursorPhysicsConfig {
  algorithm: CursorAlgorithm;
  /** Blend intensity in [0, 1]; higher values smooth more aggressively. */
  intensity: number;
  /** Mass used by the mass-spring algorithm, in arbitrary units. */
  mass: number;
  /** Spring stiffness used by the mass-spring algorithm. */
  tension: number;
  /** Damping used by the mass-spring algorithm. */
  friction: number;
  /** How much fast motion reduces smoothing, in [0, 1]. */
  velocityAwareness: number;
  /** Presentation lag budget in pixels while following quick moves. */
  maxLagPixels: number;
  /** Ring-buffer capacity for realtime streaming input. */
  bufferSize: number;
}

/** Presentation / styling of the rendered cursor and its effects. */
export interface CursorVisualConfig {
  cursorStyle: "default" | "dot" | "ring" | "custom-svg";
  cursorSize: number;
  cursorColor: string;
  accentColor: string;
  showTrail: boolean;
  trailLength: number;
  trailFade: number;
  clickHighlight: boolean;
  clickAnimation: "ripple" | "pulse" | "none";
}

/** Click-driven camera zoom behaviour. */
export interface CursorZoomConfig {
  autoZoomOnClick: boolean;
  autoZoomScale: number;
  autoZoomDuration: number;
}

/**
 * Legacy editor aliases, kept for backwards-compatible project state.
 * All fields are deprecated — migrate to the nested `physics` group instead.
 */
export interface CursorLegacyConfig {
  /** @deprecated Use `physics.intensity` (0–1) instead. */
  strength: number;
  /** @deprecated Adaptive smoothing is superseded by velocity-aware physics. */
  adaptive: boolean;
  /** @deprecated */
  slowThreshold: number;
  /** @deprecated */
  fastThreshold: number;
  /** @deprecated */
  slowSmoothingFactor: number;
  /** @deprecated */
  fastSmoothingFactor: number;
}

/**
 * Composed smoothing configuration. Grouped by concern so consumers only
 * depend on the sub-config they actually touch (Interface Segregation).
 */
export interface CursorSmoothingConfig {
  enabled: boolean;
  mode: "realtime" | "postprocess";
  physics: CursorPhysicsConfig;
  visual: CursorVisualConfig;
  zoom: CursorZoomConfig;
  legacy: CursorLegacyConfig;
}

/**
 * Flat, pre-refactor configuration shape. Kept so existing serialized project
 * states and callers that still construct flat objects load unchanged —
 * `normalizeConfig()` migrates them into the nested `CursorSmoothingConfig`.
 */
export interface LegacyCursorSmoothingConfig {
  enabled: boolean;
  mode: "realtime" | "postprocess";
  algorithm: CursorAlgorithm | "bezier" | "kalman";
  intensity: number;
  bufferSize: number;
  mass: number;
  tension: number;
  friction: number;
  velocityAwareness: number;
  maxLagPixels: number;
  easeInDuration: number;
  easeOutDuration: number;
  cursorStyle: "default" | "dot" | "ring" | "custom-svg";
  cursorSize: number;
  cursorColor: string;
  accentColor: string;
  showTrail: boolean;
  trailLength: number;
  trailFade: number;
  clickHighlight: boolean;
  clickAnimation: "ripple" | "pulse" | "none";
  autoZoomOnClick: boolean;
  autoZoomScale: number;
  autoZoomDuration: number;
  strength: number;
  adaptive: boolean;
  slowThreshold: number;
  fastThreshold: number;
  slowSmoothingFactor: number;
  fastSmoothingFactor: number;
}

/**
 * Anything callers can pass when configuring the smoothing layer: either the
 * new nested shape (groups may be partial), or the legacy flat shape. Both are
 * accepted so old code and serialized states keep compiling and running.
 */
export interface CursorSmoothingConfigNestedInput {
  enabled?: boolean;
  mode?: "realtime" | "postprocess";
  physics?: Partial<CursorPhysicsConfig>;
  visual?: Partial<CursorVisualConfig>;
  zoom?: Partial<CursorZoomConfig>;
  legacy?: Partial<CursorLegacyConfig>;
}

export type CursorSmoothingConfigInput =
  | CursorSmoothingConfigNestedInput
  | Partial<LegacyCursorSmoothingConfig>;

/**
 * Default smoothing intensity, matching `CURSOR_SMOOTHING_DEFAULT` and
 * `defaultCursorSettings.smoothingStrength` (50 → 0.5).
 */
const DEFAULT_SMOOTHING_INTENSITY = CURSOR_SMOOTHING_DEFAULT;

/**
 * Spring constants for the default strength, derived from the shared law so the
 * `mass-spring` algorithm describes *the same spring* the live overlay uses.
 *
 * These used to be hand-picked (tension 300, friction 30), which described a
 * 17.3 rad/s, slightly underdamped spring — against the live path's 134.5 rad/s
 * critically-damped one. Selecting `mass-spring` therefore produced a cursor
 * that felt nothing like the live preview, and a re-export that visibly lagged
 * the recording. Callers passing `tension`/`friction` explicitly still win.
 */
const DEFAULT_SPRING = getCursorSpringConfig(DEFAULT_SMOOTHING_INTENSITY);

export const DEFAULT_SMOOTHING_CONFIG: CursorSmoothingConfig = {
  enabled: true,
  mode: "postprocess",
  physics: {
    algorithm: "catmull-rom",
    intensity: DEFAULT_SMOOTHING_INTENSITY,
    mass: DEFAULT_SPRING.mass,
    tension: DEFAULT_SPRING.stiffness,
    friction: DEFAULT_SPRING.damping,
    velocityAwareness: 0.8,
    maxLagPixels: 20,
    bufferSize: 8,
  },
  visual: {
    cursorStyle: "default",
    cursorSize: 24,
    cursorColor: "#ffffff",
    accentColor: "#fbbf24",
    showTrail: false,
    trailLength: 4,
    trailFade: 0.18,
    clickHighlight: true,
    clickAnimation: "ripple",
  },
  zoom: {
    autoZoomOnClick: false,
    autoZoomScale: 1.85,
    autoZoomDuration: 400,
  },
  legacy: {
    strength: 50,
    adaptive: true,
    slowThreshold: 10,
    fastThreshold: 50,
    slowSmoothingFactor: 0.12,
    fastSmoothingFactor: 0.04,
  },
};

const DEPRECATED_LEGACY_KEYS = [
  "strength",
  "adaptive",
  "slowThreshold",
  "fastThreshold",
  "slowSmoothingFactor",
  "fastSmoothingFactor",
] as const;

function warnDeprecatedKeys(present: readonly string[]): void {
  if (present.length === 0) return;
  console.warn(
    `[motion] DEPRECATED CursorSmoothingConfig field(s) detected: ${present.join(
      ", ",
    )}. ` +
      `Legacy aliases are deprecated; use the nested "physics"/"visual"/"zoom"/"legacy" groups instead.`,
  );
}

function coerceAlgorithm(algorithm: string): CursorAlgorithm {
  if (algorithm === "bezier" || algorithm === "kalman") {
    console.warn(
      `[motion] Smoothing algorithm "${algorithm}" is not implemented; falling back to "catmull-rom".`,
    );
    return "catmull-rom";
  }
  return algorithm === "mass-spring" ? "mass-spring" : "catmull-rom";
}

/**
 * Normalize any accepted input shape into a complete, nested
 * `CursorSmoothingConfig`.
 *
 * - Flat / legacy input (e.g. old serialized project state) is migrated onto
 *   the nested structure, with `strength` → `physics.intensity`.
 * - Deprecated fields trigger a `console.warn`.
 * - Nested `physics`/`visual`/`zoom`/`legacy` groups are deep-merged over the
 *   defaults, so partial nested configs never drop unset defaults.
 */
export function normalizeConfig(
  input?: CursorSmoothingConfigInput,
): CursorSmoothingConfig {
  const out: CursorSmoothingConfig = {
    enabled: input?.enabled ?? DEFAULT_SMOOTHING_CONFIG.enabled,
    mode: input?.mode ?? DEFAULT_SMOOTHING_CONFIG.mode,
    physics: { ...DEFAULT_SMOOTHING_CONFIG.physics },
    visual: { ...DEFAULT_SMOOTHING_CONFIG.visual },
    zoom: { ...DEFAULT_SMOOTHING_CONFIG.zoom },
    legacy: { ...DEFAULT_SMOOTHING_CONFIG.legacy },
  };
  if (!input) return out;

  const nested = input as CursorSmoothingConfigNestedInput;
  const flat = input as Partial<LegacyCursorSmoothingConfig>;

  const deprecatedPresent = DEPRECATED_LEGACY_KEYS.filter((key) =>
    Object.prototype.hasOwnProperty.call(input, key),
  );
  warnDeprecatedKeys(deprecatedPresent);

  // ── physics (nested first, then legacy flat overrides on top) ─────────────
  if (nested.physics) {
    const np = nested.physics;
    if (np.algorithm !== undefined) out.physics.algorithm = np.algorithm;
    if (np.mass !== undefined) out.physics.mass = np.mass;
    if (np.tension !== undefined) out.physics.tension = np.tension;
    if (np.friction !== undefined) out.physics.friction = np.friction;
    if (np.velocityAwareness !== undefined) out.physics.velocityAwareness = np.velocityAwareness;
    if (np.maxLagPixels !== undefined) out.physics.maxLagPixels = np.maxLagPixels;
    if (np.bufferSize !== undefined) out.physics.bufferSize = np.bufferSize;
    if (np.intensity !== undefined) out.physics.intensity = np.intensity;
  }
  if (flat.algorithm !== undefined) out.physics.algorithm = coerceAlgorithm(flat.algorithm);
  if (flat.mass !== undefined) out.physics.mass = flat.mass;
  if (flat.tension !== undefined) out.physics.tension = flat.tension;
  if (flat.friction !== undefined) out.physics.friction = flat.friction;
  if (flat.velocityAwareness !== undefined) out.physics.velocityAwareness = flat.velocityAwareness;
  if (flat.maxLagPixels !== undefined) out.physics.maxLagPixels = flat.maxLagPixels;
  if (flat.bufferSize !== undefined) out.physics.bufferSize = flat.bufferSize;
  if (flat.intensity !== undefined) {
    out.physics.intensity = flat.intensity;
  } else if (flat.strength !== undefined) {
    // Legacy strength (0–100) → normalized intensity (0–1).
    out.physics.intensity = flat.strength / 100;
  }
  out.physics.intensity = clamp(out.physics.intensity);
  out.physics.bufferSize = Math.max(2, Math.round(out.physics.bufferSize));

  // ── visual ─────────────────────────────────────────────────────────────────
  if (nested.visual) {
    out.visual = { ...out.visual, ...nested.visual };
  }
  if (flat.cursorStyle !== undefined) out.visual.cursorStyle = flat.cursorStyle;
  if (flat.cursorSize !== undefined) out.visual.cursorSize = flat.cursorSize;
  if (flat.cursorColor !== undefined) out.visual.cursorColor = flat.cursorColor;
  if (flat.accentColor !== undefined) out.visual.accentColor = flat.accentColor;
  if (flat.showTrail !== undefined) out.visual.showTrail = flat.showTrail;
  if (flat.trailLength !== undefined) out.visual.trailLength = flat.trailLength;
  if (flat.trailFade !== undefined) out.visual.trailFade = flat.trailFade;
  if (flat.clickHighlight !== undefined) out.visual.clickHighlight = flat.clickHighlight;
  if (flat.clickAnimation !== undefined) out.visual.clickAnimation = flat.clickAnimation;

  // ── zoom ───────────────────────────────────────────────────────────────────
  if (nested.zoom) {
    out.zoom = { ...out.zoom, ...nested.zoom };
  }
  if (flat.autoZoomOnClick !== undefined) out.zoom.autoZoomOnClick = flat.autoZoomOnClick;
  if (flat.autoZoomScale !== undefined) out.zoom.autoZoomScale = flat.autoZoomScale;
  if (flat.autoZoomDuration !== undefined) out.zoom.autoZoomDuration = flat.autoZoomDuration;

  // ── legacy (kept mirrored for older consumers) ─────────────────────────────
  if (nested.legacy) {
    out.legacy = { ...out.legacy, ...nested.legacy };
  }
  if (flat.strength !== undefined) {
    out.legacy.strength = flat.strength;
  } else if (flat.intensity !== undefined) {
    out.legacy.strength = Math.round(flat.intensity * 100);
  }
  if (flat.adaptive !== undefined) out.legacy.adaptive = flat.adaptive;
  if (flat.slowThreshold !== undefined) out.legacy.slowThreshold = flat.slowThreshold;
  if (flat.fastThreshold !== undefined) out.legacy.fastThreshold = flat.fastThreshold;
  if (flat.slowSmoothingFactor !== undefined) out.legacy.slowSmoothingFactor = flat.slowSmoothingFactor;
  if (flat.fastSmoothingFactor !== undefined) out.legacy.fastSmoothingFactor = flat.fastSmoothingFactor;

  return out;
}

export interface SmoothedPathResult {
  rawPath: CursorPoint[];
  smoothedPath: CursorPoint[];
  config: CursorSmoothingConfig;
  generatedAt: number;
}

export interface CursorClick {
  timestamp: number;
  x: number;
  y: number;
  button?: "left" | "middle" | "right";
  phase?: "down" | "up";
}

export type CursorSmoothingStrength = number;
