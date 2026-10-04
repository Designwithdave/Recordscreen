/**
 * Cursor Spring Config — the single source of truth for cursor smoothing
 *
 * ─────────────────────────────────────────────────────────────────────────────
 *  Why this module exists
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * screenrec has two independent cursor systems:
 *
 *   1. LIVE — `LiveCursorTracker`, a causal per-frame filter that chases a
 *      predicted target. This is what the user sees while recording.
 *   2. OFFLINE — `CursorSmoothingEngine` / `RealtimeCursorSmoother`, a batch
 *      filter that runs over the saved telemetry. This is what the editor and
 *      the exported video use.
 *
 * They used to derive their spring parameters from completely unrelated
 * constants: the live path from `LiveCursorTracker`'s `tauMs`, the offline path
 * from `motionTypes.DEFAULT_SMOOTHING_CONFIG.physics.{tension,friction}`. Those
 * constants described *different springs* — 134.5 rad/s against 17.3 rad/s, a
 * 7.8x stiffness gap — so a cursor that looked responsive in the live overlay
 * arrived visibly late in the re-export. A recording is not trustworthy when
 * the preview and the deliverable disagree.
 *
 * Both now derive from this module, so "one slider" means one spring. The shape
 * of the mapping is chosen to reproduce the live path's existing feel exactly at
 * the default strength, so adopting it changes no current behaviour — it only
 * stops the two systems from contradicting each other, and gives the live path a
 * knob it previously ignored.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 *  The mapping
 * ─────────────────────────────────────────────────────────────────────────────
 *
 *   strength (0–1)  →  effective time constant  →  angular frequency
 *
 * A critically-damped spring released from rest closes half its remaining gap at
 * ωt ≈ 1.6783, so mapping a time constant to a frequency that preserves the
 * familiar "half the distance in ~τ·ln2" feel is just:
 *
 *   ω = 1.6783 / (τ · ln2)
 *
 * `τ` itself interpolates linearly between {@link CURSOR_TAU_MIN_MS} and
 * {@link CURSOR_TAU_MAX_MS}, chosen so the default strength of 0.5 lands on
 * exactly 18ms — the value the live tracker had hardcoded.
 */

/**
 * Where a critically-damped spring released from rest has closed half its gap to
 * a step target: its remaining error fraction `(1 + ωt)·e^(-ωt)` hits 0.5 here.
 */
const SPRING_HALFWAY_W = 1.6783469;

/** Default smoothing strength, matching `defaultCursorSettings.smoothingStrength` (50). */
export const CURSOR_SMOOTHING_DEFAULT = 0.5;

/**
 * Time constant at full smoothing — glassy, heavy lag.
 *
 * Bounded rather than open-ended because a cursor that trails by more than a
 * few tens of milliseconds stops reading as "smooth" and starts reading as
 * "laggy" or "broken".
 */
export const CURSOR_TAU_MAX_MS = 32;

/**
 * Time constant at zero smoothing.
 *
 * Effectively raw: 4ms is well under a single 60Hz telemetry interval, so the
 * cursor tracks the prediction closely while still removing the sub-frame
 * stepping that raw telemetry produces on a 144Hz display.
 */
export const CURSOR_TAU_MIN_MS = 4;

/** ζ for every config produced here. Critically damped: converges, never overshoots. */
export const CURSOR_SPRING_ZETA = 1;

/**
 * A cursor spring, expressed both ways the two integrators need it.
 *
 * `omega` drives the closed-form integrator in `LiveCursorTracker`; the
 * stiffness/damping/mass triple drives the semi-implicit integrator in
 * `RealtimeCursorSmoother`. For ζ = 1 these describe *the same system*:
 *
 *   ω  = √(k/m)          k = m·ω²
 *   ζ  = c / (2√(k·m))   c = 2·m·ω
 */
export interface CursorSpringConfig {
  /** Angular frequency, rad/sec. */
  omega: number;
  /** Damping ratio. Always {@link CURSOR_SPRING_ZETA}. */
  zeta: number;
  /** Spring constant, k = m·ω². */
  stiffness: number;
  /** Viscous damping, c = 2·m·ω at critical damping. */
  damping: number;
  /** Mass. Arbitrary units; 1 keeps `stiffness`/`damping` directly comparable to ω. */
  mass: number;
  /** The time constant this config corresponds to, in ms. */
  tauMs: number;
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return CURSOR_SMOOTHING_DEFAULT;
  return Math.min(1, Math.max(0, value));
}

/**
 * Effective smoothing time constant, in ms, for a strength in [0, 1].
 *
 * Linear between the bounds, so the slider tracks the user's input 1:1.
 * `0.5` maps to exactly 18ms.
 */
export function smoothingFactorToTauMs(smoothing01: number): number {
  const t = clamp01(smoothing01);
  return CURSOR_TAU_MIN_MS + (CURSOR_TAU_MAX_MS - CURSOR_TAU_MIN_MS) * t;
}

/**
 * Angular frequency, rad/sec, for a time constant in ms.
 *
 * Note the *1000: ω is per second, τ is in milliseconds.
 */
export function tauMsToOmega(tauMs: number): number {
  const tau = tauMs > 0 && Number.isFinite(tauMs) ? tauMs : smoothingFactorToTauMs(CURSOR_SMOOTHING_DEFAULT);
  return (SPRING_HALFWAY_W * 1000) / (tau * Math.LN2);
}

/**
 * The spring for a given smoothing strength.
 *
 * This is the function both cursor systems call. `smoothing01` of 0 still
 * returns a very stiff (but finite) spring rather than disabling smoothing —
 * callers that want smoothing genuinely off should skip the spring entirely,
 * the way the editor's `enabled: strength > 0` already does for the offline
 * path.
 */
export function getCursorSpringConfig(smoothing01: number): CursorSpringConfig {
  const tauMs = smoothingFactorToTauMs(smoothing01);
  const omega = tauMsToOmega(tauMs);
  const mass = 1;
  return {
    omega,
    zeta: CURSOR_SPRING_ZETA,
    stiffness: mass * omega * omega,
    damping: 2 * mass * omega,
    mass,
    tauMs,
  };
}

/**
 * Strength, in [0, 1], implied by a time constant — the inverse of
 * {@link smoothingFactorToTauMs}.
 *
 * Lets the live tracker keep exposing `tauMs` while still deriving from the
 * shared law, so existing callers that tune by time constant keep working.
 */
export function tauMsToSmoothingFactor(tauMs: number): number {
  if (!Number.isFinite(tauMs)) return CURSOR_SMOOTHING_DEFAULT;
  const clamped = Math.min(CURSOR_TAU_MAX_MS, Math.max(CURSOR_TAU_MIN_MS, tauMs));
  return (clamped - CURSOR_TAU_MIN_MS) / (CURSOR_TAU_MAX_MS - CURSOR_TAU_MIN_MS);
}