/**
 * Deterministic cursor spring smoothing.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 *  Why this exists
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * Cursor motion in this app has two consumers with opposite requirements:
 *
 *   • **The live editor preview** follows the real mouse. It wants smoothing
 *     that reacts to retargeting mid-flight, because the user keeps changing
 *     their mind. That is a wall-clock, stateful animation.
 *
 *   • **The exported video** and **the scrubbed timeline** must land on exactly
 *     the same position for a given `t`, every time, regardless of how the user
 *     arrived there. Frame 300 then frame 100 has to give the same answer as
 *     frame 100 then frame 300. That is a pure function of `(samples, t)`.
 *
 * The second requirement is the stricter one, and the codebase has already
 * been bitten by violating it: `useEventDrivenCursor.ts` documents a spring
 * (stiffness 20000 / damping 200) that made the preview cursor lag a quarter of
 * the screen behind the truth and desynchronised preview from export. The
 * preview-must-equal-export contract is the reason this module is shaped the way
 * it is.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 *  Why sprungdesign
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * Most cursor "spring" libraries are requestAnimationFrame controllers: they
 * hold internal position and velocity state and step it forward with wall-clock
 * time. That makes them unusable for video — `set(t)` is not reversible, and
 * sampling twice at the same `t` gives two different answers.
 *
 * `sprungdesign` splits the two concerns. `createSpring()` returns a *solver*:
 * a closed-form damped harmonic oscillator whose `at(tSeconds)` is a pure
 * function with no internal state, so the trajectory is reproducible at any
 * sampling rate, in any order, forever. `spring()` is the rAF controller built
 * on top of it, and is provided here for the live-preview case only.
 *
 * The alternative packages considered and rejected here:
 *   • `@magic-spells/physics-engine` — its own docs state that time is measured
 *     in 16.66ms units, making its constants frame-*relative*. A video can be
 *     exported at 24, 30 or 60fps and the same settings would then produce three
 *     different trajectories for identical input.
 *   • `perfect-cursors` — a wall-clock spline animator targeting ~80ms between
 *     points. Telemetry arrives every ~17ms, so its interpolation window is
 *     mismatched, and it cannot be sampled backwards at all.
 *
 * Note that position *along the recorded path* is still owned by
 * `cursorReplay.interpolateReplayAtTime` (cubic Hermite with a Fritsch–Carlson
 * overshoot limiter). This module smooths a value that is *heading to* a target;
 * it does not replace path reconstruction.
 *
 * @see ../cursorReplay for how the path itself is interpolated
 * @see ../motion/mathUtils criticallyDampedSpring — the existing single-axis
 *      closed-form spring, still the right choice when there is no retargeting
 *
 * ─────────────────────────────────────────────────────────────────────────────
 *  Units
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * Positions are unitless and passed straight through — percentages [0–100] if
 * you are smoothing recorded telemetry, pixels if you are smoothing a preview.
 * The solver is linear, so it does not care, and this keeps the module usable
 * from both sides. Time is **seconds**, matching `cursorReplay` and the rest of
 * the renderer. Velocities are **units per second**.
 */

import { createSpring, fromFeel, presets, type Spring, type SpringConfig } from "sprungdesign";

import { interpolateReplayAtTime, type CursorReplayEvent } from "../cursorReplay";
import { getCursorSpringConfig } from "../../motion/cursorSpringConfig";

/** Position and velocity of the cursor at one instant. */
export interface SpringCursorState {
  x: number;
  y: number;
  /** Horizontal velocity, units/second. */
  vx: number;
  /** Vertical velocity, units/second. */
  vy: number;
  /** True once both axes are inside their settle thresholds and stay there. */
  done: boolean;
}

/**
 * Tuning for {@link SprungCursorSmoother}.
 *
 * Supply either the designer-facing `{duration, bounce}` pair or the raw physics
 * `{stiffness, damping, mass}`, not both — mixing them is ambiguous, and the
 * physics fields win if both are given.
 */
export interface SpringSmootherOptions {
  /**
   * Perceptual settle time in seconds. Only used with `bounce`.
   * Defaults to 0.5.
   */
  duration?: number;
  /**
   * Bounciness in [-1, 1]: above 0 overshoots, 0 is critically damped, below 0
   * is sluggish. Only used with `duration`.
   *
   * Read `Math.abs(bounce)` as "how much it overshoots" — that is the number the
   * cursor smoothing tests assert against, since a cursor that overshoots its
   * target reads as lag rather than as liveliness.
   */
  bounce?: number;
  stiffness?: number;
  damping?: number;
  mass?: number;
  /**
   * Distance from the target at which an axis counts as settled, in position
   * units. Defaults to 0.01 — roughly a hundredth of a percent of the capture
   * region, far below what is visible.
   */
  restDistance?: number;
  /**
   * Speed at which an axis counts as settled, in units/second. Defaults to 0.01.
   */
  restVelocity?: number;
}

/**
 * Default feel: quick with a trace of overshoot.
 *
 * Expressed through `fromFeel` rather than a named `presets.*` entry because the
 * presets are considerably looser than a cursor wants — `presets.gentle` is
 * ζ≈0.64, which overshoots by ~9% of the travel distance, and `presets.bouncy`
 * is looser still. For a cursor, overshoot reads as the compositor lagging the
 * input rather than as liveliness.
 *
 * These values resolve to ζ≈0.88, overshooting ~0.3% of travel — enough to take
 * the mechanical edge off a linear interpolation, far too little to look like
 * lag. `bounce: 0` gives ζ=1 and provably zero overshoot if that is ever wanted.
 */
const DEFAULT_FEEL = { duration: 0.32, bounce: 0.12 } as const;

/** Resolve options into the physics constants `createSpring` expects. */
function resolvePhysics(options: SpringSmootherOptions = {}): SpringConfig {
  const usesFeel = options.duration !== undefined || options.bounce !== undefined;
  const hasPhysics =
    options.stiffness !== undefined || options.damping !== undefined || options.mass !== undefined;

  // Physics fields win when both are supplied, so an explicit stiffness is never
  // silently discarded because a default `duration` also happened to be present.
  const base = hasPhysics
    ? {
        stiffness: options.stiffness,
        damping: options.damping,
        mass: options.mass,
      }
    : usesFeel
      ? fromFeel({
          duration: options.duration ?? DEFAULT_FEEL.duration,
          bounce: options.bounce ?? DEFAULT_FEEL.bounce,
        })
      : fromFeel(DEFAULT_FEEL);

  return {
    ...base,
    restDistance: options.restDistance,
    restVelocity: options.restVelocity,
  };
}

/**
 * A retargetable, closed-form 2D spring.
 *
 * Each axis is an independent solver — a spring on x cannot influence y, which
 * is what keeps a diagonal move diagonal instead of curving.
 *
 * `sampleAt` is pure: calling it repeatedly, out of order, or after the smoother
 * has been disposed all give the same answers. This is the property the export
 * path depends on and the reason this is not an rAF controller.
 */
export class SprungCursorSmoother {
  private readonly restDistance: number;
  private readonly restVelocity: number;

  /**
   * The resolved physics constants, kept because `Spring` exposes only `at`,
   * `zeta` and `w0`. Retargeting has to rebuild the solver, and a retarget must
   * not quietly fall back to sprungdesign's defaults — that is how a spring
   * tuned to `gentle` ends up bouncy after the first mouse move.
   */
  private readonly physics: Required<Pick<SpringConfig, "stiffness" | "damping" | "mass">>;

  /** Per-axis solvers, rebuilt on every retarget. */
  private springX: Spring;
  private springY: Spring;

  /** Seconds elapsed since the current target was set. */
  private elapsedSec = 0;

  /** Current value and velocity, mirrored from the solvers at `elapsedSec`. */
  private state: SpringCursorState;

  private disposed = false;

  constructor(options: SpringSmootherOptions = {}) {
    this.restDistance = options.restDistance ?? 0.01;
    this.restVelocity = options.restVelocity ?? 0.01;

    const physics = resolvePhysics(options);
    this.physics = {
      stiffness: physics.stiffness!,
      damping: physics.damping!,
      mass: physics.mass!,
    };

    // `from`/`to` start coincident so a freshly constructed smoother is at rest
    // at the origin until the first `retarget` — sampling it before then yields
    // (0, 0) rather than an arbitrary midpoint between 0 and the first target.
    this.springX = createSpring({ ...physics, from: 0, to: 0 });
    this.springY = createSpring({ ...physics, from: 0, to: 0 });
    this.state = { x: 0, y: 0, vx: 0, vy: 0, done: true };
  }

  /**
   * Aim at a new target, carrying the current velocity across.
   *
   * Retargeting is **velocity-continuous**: the value and velocity at the moment
   * of the call become the new solver's initial conditions, so a target that
   * changes every poll tick produces one continuous curve rather than a
   * staircase of restarts. Dropping velocity here is the single most common way
   * to make a spring look worse than the linear interpolation it replaced.
   *
   * @param fromX Optional explicit starting x. Omit to retarget from wherever
   *              the spring currently is; pass it when adopting a position from
   *              another source and you do not want the spring to travel there.
   */
  retarget(x: number, y: number, fromX?: number, fromY?: number): void {
    if (this.disposed) return;

    const current = this.state;
    const startX = fromX ?? current.x;
    const startY = fromY ?? current.y;

    this.springX = createSpring({
      ...this.physics,
      from: startX,
      to: x,
      velocity: current.vx,
      restDistance: this.restDistance,
      restVelocity: this.restVelocity,
    });
    this.springY = createSpring({
      ...this.physics,
      from: startY,
      to: y,
      velocity: current.vy,
      restDistance: this.restDistance,
      restVelocity: this.restVelocity,
    });

    // The new trajectory starts now, so elapsed time restarts with it.
    this.elapsedSec = 0;
    this.state = { x: startX, y: startY, vx: current.vx, vy: current.vy, done: false };
  }

  /**
   * Position and velocity at `elapsedSeconds` after the last {@link retarget}.
   *
   * Pure with respect to the trajectory: the same argument always yields the
   * same result, whatever order arguments arrive in and however many times this
   * is called. That is what makes scrubbing and out-of-order export work.
   *
   * Does not advance the smoother. That is deliberate — `at(t)` being a function
   * of `t` alone is what makes scrubbing work.
   *
   * Negative times clamp to the retarget instant. Load-bearing rather than
   * defensive tidiness: the closed-form solution contains `e^(ωt)`, so sampling
   * before the start does not return the start position, it returns a diverging
   * number — order 1e9 for a 100-unit travel at these constants — which would
   * put the cursor somewhere off in space.
   */
  sampleAt(elapsedSeconds: number): SpringCursorState {
    if (this.disposed) return this.state;

    const t = Number.isFinite(elapsedSeconds) ? Math.max(0, elapsedSeconds) : 0;

    const sx = this.springX.at(t);
    const sy = this.springY.at(t);

    return {
      x: sx.value,
      y: sy.value,
      vx: sx.velocity,
      vy: sy.velocity,
      done: sx.done && sy.done,
    };
  }

  /**
   * The state as of the last {@link retarget} or {@link step}.
   *
   * This is the live-preview entry point: drive it from an animation frame and
   * read the current value without having to track elapsed time yourself.
   */
  step(deltaSeconds: number): SpringCursorState {
    if (this.disposed) return this.state;

    const dt = Number.isFinite(deltaSeconds) ? Math.max(0, deltaSeconds) : 0;
    this.elapsedSec += dt;
    this.state = this.sampleAt(this.elapsedSec);
    return this.state;
  }

  /** Current state without advancing time. */
  getState(): SpringCursorState {
    return this.state;
  }

  /** Damping ratio ζ of both axes: <1 overshoots, 1 is critical, >1 is sluggish. */
  getDampingRatio(): number {
    return this.springX.zeta;
  }

  /** Release the solvers. Safe to call more than once. */
  dispose(): void {
    this.disposed = true;
  }
}

/**
 * One-shot solve: where does a spring arrive `duration` seconds after being
 * released from rest at `from` toward `to`?
 *
 * For the common case where nothing retargets in between, this avoids
 * constructing a {@link SprungCursorSmoother} at all.
 */
export function solveSpringArrival(
  from: number,
  to: number,
  durationSeconds: number,
  options: SpringSmootherOptions = {},
): number {
  const smoother = new SprungCursorSmoother(options);
  smoother.retarget(to, to, from, from);
  return smoother.sampleAt(durationSeconds).x;
}

/**
 * Wall-clock cursor smoothing for the **live editor preview only**.
 *
 * Drives a {@link SprungCursorSmoother} from `requestAnimationFrame` and calls
 * `onFrame` with each position. Intentionally the only stateful entry point in
 * this module — do not use it on the export path or anywhere a given `t` must
 * always resolve to the same position (see the module docblock).
 *
 * @returns a handle whose `set` retargets and whose `stop` cancels the frame loop.
 */
export function createSprungCursorSmoother(
  onFrame: (state: SpringCursorState) => void,
  options: SpringSmootherOptions = {},
): { set: (x: number, y: number) => void; stop: () => void } {
  const smoother = new SprungCursorSmoother(options);
  let frame: number | null = null;
  let previousMs: number | null = null;

  const tick = (nowMs: number) => {
    // First frame establishes the clock rather than reporting a huge dt, which
    // would be interpreted as a long stall and inject spurious velocity.
    const dt = previousMs === null ? 0 : Math.min(0.1, (nowMs - previousMs) / 1000);
    previousMs = nowMs;

    const state = smoother.step(dt);
    onFrame(state);

    if (!state.done) {
      frame = requestAnimationFrame(tick);
    } else {
      frame = null;
      previousMs = null;
    }
  };

  return {
    set(x: number, y: number) {
      smoother.retarget(x, y);
      previousMs = null;
      if (frame === null) frame = requestAnimationFrame(tick);
    },
    stop() {
      if (frame !== null) cancelAnimationFrame(frame);
      frame = null;
      previousMs = null;
      smoother.dispose();
    },
  };
}

export { presets, fromFeel };

// ---------------------------------------------------------------------------
// Track-level smoothing
// ---------------------------------------------------------------------------

/**
 * Rate at which the smoothing pass solves, in Hz.
 *
 * Twice the telemetry rate. Fast enough that a fast flick is tracked rather than
 * flattened into a straight line, slow enough that a two-hour recording does not
 * spend seconds in the precompute.
 */
export const SOLVE_HZ = 120;

/**
 * Spring tuning {@link buildSpringSmoothedTrack} falls back to when the caller
 * supplies neither explicit physics nor a strength.
 *
 * Deliberately a mid-range feel rather than a fast one: this smooths a path that
 * is already being reconstructed accurately, so it is removing sampling jitter
 * rather than animating a jump. A visible spring here would read as lag.
 *
 * Prefer passing a strength through {@link resolveReplayTrack}, which routes via
 * `cursorSpringConfig` — the repo's single source of truth for cursor springs.
 * This constant exists only so the function is usable standalone.
 */
export const TRACK_SMOOTHING_DEFAULTS = { duration: 0.22, bounce: 0.08 } as const;

/** Default strength [0,1] matching {@link TRACK_SMOOTHING_DEFAULTS}' feel. */
const TRACK_FALLBACK_STRENGTH = 0.5;

/** Cached smoothing results, keyed on the identity of the source track. */
const smoothedTrackCache = new WeakMap<
  CursorReplayEvent[],
  { key: string; track: CursorReplayEvent[] }
>();

/**
 * Stable identity for a set of tuning options, so the cache can tell whether a
 * settings change should invalidate a previously computed track.
 */
function trackOptionKey(options: SpringSmootherOptions): string {
  return JSON.stringify([
    options.duration ?? null,
    options.bounce ?? null,
    options.stiffness ?? null,
    options.damping ?? null,
    options.mass ?? null,
    options.restDistance ?? null,
    options.restVelocity ?? null,
  ]);
}

/**
 * Spring-smooth a whole recorded cursor track.
 *
 * ── Why precompute ──────────────────────────────────────────────────────────
 * A spring that chases a moving target is sequential: you cannot ask it "where
 * were you at t=2s" without having run it from t=0. Video rendering cannot work
 * that way — frames are drawn out of order and the user scrubs backwards. So
 * rather than driving a live spring per frame, this walks the reconstructed path
 * **once** at {@link SOLVE_HZ}, retargeting at each step, and returns an
 * ordinary track. Everything downstream then reads it exactly like raw
 * telemetry, which is what keeps the preview and the export showing the same
 * thing.
 *
 * The result is a pure function of `(events, options)`: the same inputs always
 * produce the same track, whatever order it is asked for.
 *
 * Cached on the identity of `events` and invalidated when the options change.
 * The compositor asks for the same array once per frame for every frame of an
 * export, so without this the pass would run tens of thousands of times over a
 * single recording.
 *
 * Clicks are preserved. They are copied onto whichever smoothed point is nearest
 * in time, so the click ripple and click-zoom triggers still fire at the right
 * moment — dropping them would silently disable both whenever smoothing is on.
 *
 * @param events  Recorded replay track. Returned unchanged when too short to smooth.
 * @param options Spring tuning; defaults to {@link TRACK_FEEL}.
 */
export function buildSpringSmoothedTrack(
  events: CursorReplayEvent[],
  options: SpringSmootherOptions = {},
): CursorReplayEvent[] {
  if (!Array.isArray(events) || events.length < 2) return events;

  const key = trackOptionKey(options);
  const cached = smoothedTrackCache.get(events);
  if (cached && cached.key === key) return cached.track;

  const track = computeSpringSmoothedTrack(events, options);
  smoothedTrackCache.set(events, { key, track });
  return track;
}

/**
 * Pick the replay track to read a position from, honouring the smooth-motion flag.
 *
 * The single choke point for the setting. Every consumer that resolves a cursor
 * position — the editor preview, the live compositor, and both export paths —
 * must go through here, because the preview-equals-export contract holds only
 * while all of them are reading the *same* array. A site that quietly skipped
 * this would show the user a different cursor in the preview than the one they
 * get in the file.
 *
 * Defaults to off: absent or non-true means the raw track, so a dataset recorded
 * before the flag existed behaves exactly as it always did.
 *
 * @param smoothing01 Cursor smoothing strength in [0,1], normally
 *   `settings.smoothingStrength / 100`. Routed through `getCursorSpringConfig`
 *   rather than turned into spring constants here, so the replayed cursor obeys
 *   the same slider as the live overlay and the offline engine. Defining a
 *   second set of spring constants in this file is precisely the divergence
 *   `cursorSpringConfig` was written to eliminate — the live and offline paths
 *   once differed by 7.8x in stiffness, which showed up as a preview that
 *   disagreed with its own export.
 */
export function resolveReplayTrack(
  events: CursorReplayEvent[],
  smoothMotionEnabled: boolean | undefined,
  smoothing01: number = TRACK_FALLBACK_STRENGTH,
): CursorReplayEvent[] {
  if (smoothMotionEnabled !== true) return events;

  const spring = getCursorSpringConfig(smoothing01);
  return buildSpringSmoothedTrack(events, {
    stiffness: spring.stiffness,
    damping: spring.damping,
    mass: spring.mass,
  });
}

/** The uncached precompute pass behind {@link buildSpringSmoothedTrack}. */
function computeSpringSmoothedTrack(
  events: CursorReplayEvent[],
  options: SpringSmootherOptions,
): CursorReplayEvent[] {
  // Fall back to the track defaults only when the caller expressed no opinion at
  // all — a caller that tuned `stiffness` alone still gets its value honoured.
  const tuning: SpringSmootherOptions =
    options.duration !== undefined ||
    options.bounce !== undefined ||
    options.stiffness !== undefined ||
    options.damping !== undefined ||
    options.mass !== undefined
      ? options
      : TRACK_SMOOTHING_DEFAULTS;

  const smoother = new SprungCursorSmoother(tuning);
  const dt = 1 / SOLVE_HZ;

  const first = events[0];
  const last = events[events.length - 1];
  const startTime = first.time;
  const endTime = last.time;

  if (!(endTime > startTime)) return events.slice();

  smoother.retarget(first.x, first.y, first.x, first.y);

  const out: CursorReplayEvent[] = [];
  // Walked forward in time, so the binary search hint advances monotonically and
  // each step is amortised O(1) rather than O(log n).
  const hint = { idx: 0 };
  let previousTime = startTime - dt;

  // One retarget-and-sample step, emitted onto the output grid at `t`.
  const advance = (t: number) => {
    const truth = interpolateReplayAtTime(events, t, previousTime, hint);
    previousTime = t;

    smoother.retarget(truth.x, truth.y);
    const position = smoother.sampleAt(dt);

    out.push({
      time: t,
      x: position.x,
      y: position.y,
      type: "move",
      ...(truth.cursorType ? { cursorType: truth.cursorType } : {}),
    });

    // Advances the smoother's state mirror. `sampleAt` is pure and leaves that
    // mirror alone, but `retarget` reads the carried velocity out of it — so
    // without this the spring would restart from the recording's first position
    // with zero velocity on every step, and the smoothed cursor would trail the
    // real one by a widening margin instead of tracking it.
    smoother.step(dt);
  };

  // Strictly before the end, then one final point exactly on it. Rounding the
  // last step up instead would leave a sample past the end of the recording,
  // which the export would ask for and never receive.
  for (let t = startTime; t < endTime; t += dt) {
    advance(t);
  }
  if (out.length === 0 || out[out.length - 1].time < endTime) {
    advance(endTime);
  }

  stampClicks(events, out);

  return out;
}

/**
 * Copy click events from the source track onto the smoothed grid.
 *
 * Done as a separate pass rather than by reading `clickFired` off
 * `interpolateReplayAtTime`, which detects a click by testing
 * `prevTime < evt.time <= videoTime`. That is an edge test on a moving window,
 * and it silently drops a click landing on the very last sample of a recording —
 * which is exactly the click that ends the clip. It also depends on the caller
 * threading `prevTime` correctly, which is a fragile contract to hang a visual
 * effect on.
 *
 * Each click lands on whichever smoothed point is nearest in time, which keeps
 * the ripple and any click-driven zoom within one solve step of when it
 * happened — far tighter than the 0.3s ripple itself.
 */
function stampClicks(source: CursorReplayEvent[], target: CursorReplayEvent[]): void {
  if (target.length === 0) return;

  for (const event of source) {
    if (event.type !== "click") continue;

    let nearest = 0;
    let bestDistance = Math.abs(target[0].time - event.time);
    for (let i = 1; i < target.length; i++) {
      const distance = Math.abs(target[i].time - event.time);
      if (distance < bestDistance) {
        bestDistance = distance;
        nearest = i;
      }
    }

    target[nearest] = {
      ...target[nearest],
      type: "click",
      ...(event.button ? { button: event.button } : {}),
    };
  }
}