/**
 * Live Cursor Tracker — realtime interpolation for the recording compositor
 *
 * The recorded video comes from `canvas.captureStream()` on the compositor
 * canvas, so whatever `paintCursorFrame` draws IS the deliverable. That runs
 * on `requestAnimationFrame`, while cursor telemetry arrives over IPC at a
 * fixed 60Hz. Those two clocks do not agree, which produces two visible
 * artifacts when you feed raw samples straight to the painter:
 *
 *   1. **Stutter.** At 60Hz telemetry and, say, 144Hz display, three of every
 *      four frames redraw the identical position. The cursor visibly steps.
 *   2. **Stall.** A late or dropped IPC batch leaves the cursor parked for a
 *      frame or more, even though the real cursor kept moving.
 *   3. **Off-frame.** When the OS cursor leaves the capture rect (reaching for
 *      a second monitor), telemetry carries the clamped edge position. Painting
 *      that slides the cursor along the frame border, which the recorded video
 *      never showed. `visible` on the sample suppresses drawing instead.
 *
 * All three are fixed here rather than in the hook: the tracker estimates where
 * the cursor actually is at each frame's timestamp, then drives a
 * critically-damped spring toward that estimate.
 *
 * Clock contract: pushed samples and the `frameAt` passed to `sample()` must be
 * on the same clock, and that clock must be monotonic. `performance.now()`
 * satisfies both. A wall-clock `at` makes `frameAt - target.at` hugely negative,
 * which silently collapses the prediction horizon to zero and disables the
 * compensation below — with no error anywhere.
 *
 * Why a spring and not a plain exponential? An exponential follower has an
 * infinitely long tail — the error decays as (1-α)ⁿ and never reaches zero, so a
 * cursor that has arrived keeps creeping toward the target forever. A
 * critically-damped spring integrates velocity as well as position, so it
 * *lands* on the target and stops, with no overshoot. For a pointer the
 * difference is the difference between "arrived" and "still drifting".
 *
 * Why not reuse `interpolateReplayAtTime` (used by the export compositor)?
 * That replays a *finished* dataset and is allowed to look ahead in time.
 * Here the future is unknown, so this extrapolates from measured velocity
 * under a bounded horizon instead.
 *
 * Kept framework-free and separately testable for the same reason
 * `canvasCompositor.ts` is: it is pure state plus arithmetic.
 */

import { CLICK_ANIMATION_DURATION } from "./cursorSettings";
import { criticallyDampedSpring } from "../motion/mathUtils";
import {
  CURSOR_SMOOTHING_DEFAULT,
  getCursorSpringConfig,
  tauMsToOmega,
} from "../motion/cursorSpringConfig";

/** A telemetry sample pushed in from IPC or a DOM event. */
export interface LiveCursorSample {
  /** Cursor X as [0–100]% of the capture region. */
  x: number;
  /** Cursor Y as [0–100]% of the capture region. */
  y: number;
  /**
   * Sample time on the renderer's clock (`performance.now()`), in ms.
   *
   * Must be the same clock the painter passes to {@link LiveCursorTracker.sample}
   * as `frameAt`. A wall-clock value here makes `frameAt - target.at` hugely
   * negative, which silently collapses `leadMs` to zero and disables prediction
   * entirely.
   */
  at: number;
  /** True when this sample coincides with a primary-button click. */
  click?: boolean;
  /**
   * False when the OS cursor had left the captured frame. `x`/`y` on such a
   * sample are the clamped frame edge and carry no positional meaning, so the
   * painter draws nothing rather than pinning the cursor to the border.
   *
   * Absent means visible — every pre-existing producer omits it.
   */
  visible?: boolean;
}

/** Interpolated cursor state for one composited frame. */
export interface LiveCursorFrame {
  /** Interpolated X as [0–100]% of the capture region. */
  x: number;
  /** Interpolated Y as [0–100]% of the capture region. */
  y: number;
  /** Instantaneous speed in %/sec, from the smoothed velocity estimate. */
  speed: number;
  /**
   * Click-ripple progress in [0, 1], or -1 when no ripple is active.
   * Mirrors `computeClickAnimationProgress` so live and export agree.
   */
  clickProgress: number;
  /** False until the first sample arrives — the painter should draw nothing. */
  hasTarget: boolean;
  /**
   * False when the OS cursor had left the captured frame.
   *
   * True whenever `hasTarget` is false is not implied either way — with no
   * target there is nothing to locate, and `visible` reads false so a painter
   * that checks it before `hasTarget` still draws nothing.
   */
  visible: boolean;
}

export interface LiveCursorTrackerOptions {
  /**
   * Smoothing time constant in ms. Lower is snappier and more literal; higher
   * is glassier. 18ms is roughly one 60Hz frame — fast enough that a constant
   * velocity move trails by well under a percent of the screen, while the
   * extrapolation below still fills the gaps between telemetry samples.
   *
   * Overrides {@link smoothing01} when supplied. Prefer `smoothing01` in new
   * code so this tracker stays in step with the offline/export path.
   */
  tauMs?: number;
  /**
   * Smoothing strength in [0, 1], on the same scale as
   * `CursorSettings.smoothingStrength / 100` — i.e. the same user-facing slider
   * the editor applies to the offline path.
   *
   * Deriving the spring from this (rather than from a private constant) is what
   * keeps the live overlay and the exported video from disagreeing about how
   * heavy the cursor should feel. See `src/motion/cursorSpringConfig.ts`.
   *
   * @default 0.5
   */
  smoothing01?: number;
  /**
   * Bypass the smoothing spring entirely, seating the cursor on the predicted
   * position each frame. Set from `strength === 0` to match the editor's
   * `enabled: smoothingStrength > 0` on the offline path.
   *
   * @default false
   */
  smoothingDisabled?: boolean;
  /**
   * How far ahead of the newest sample to extrapolate, in ms.
   *
   * Bounds the prediction so a stalled telemetry stream parks the cursor
   * instead of sending it drifting off on stale velocity.
   */
  maxExtrapolationMs?: number;
  /**
   * Age of the newest telemetry sample, in ms — the pipeline latency the
   * renderer cannot observe.
   *
   * Samples are stamped with `performance.now()` on *arrival*, so the tracker's
   * `frameAt - target.at` only measures the gap since the last IPC message, not
   * the ~25ms the sample already spent in the main-process poller, the 2-sample
   * batch hold and the IPC hop. Without this the predictor only compensates a
   * third of the real latency and the cursor trails.
   */
  upstreamLatencyMs?: number;
  /**
   * Drop samples that jump implausibly far in one step. Guards against a
   * corrupt IPC payload teleporting the cursor mid-recording.
   */
  maxStepPct?: number;
  /**
   * Extra time, in ms, over which prediction trust decays to zero once the
   * extrapolation horizon (`maxExtrapolationMs`) has been exhausted.
   *
   * Without this the tracker assumes the pointer is still travelling at its
   * last measured velocity forever, so a stalled telemetry stream parks the
   * cursor at a permanent `velocity × horizon` offset from where the user
   * actually left it — a large, silent misplacement rather than a visible
   * drift. Decaying to the last confirmed position instead means a stall
   * settles the cursor *somewhere true*.
   * @default 200
   */
  stallDecayMs?: number;
  /**
   * Spring stiffness in rad/s. Higher is snappier.
   *
   * Defaults to `2 / tauMs`, which matches the initial response of the
   * exponential filter this replaced (a critically-damped error decays as
   * (1+ωt)e^(-ωt), which tracks e^(-t/τ) closely at ω ≈ 2/τ) while still
   * settling to the target instead of approaching it forever.
   */
  springOmega?: number;
}

/**
 * Default effective time constant in ms.
 *
 * Reported for diagnostics only — the spring itself comes from
 * `cursorSpringConfig.ts`. At the default strength (0.5) the shared law resolves
 * to exactly 18ms, which is the value this tracker used to hardcode.
 */
const DEFAULT_TAU_MS = 18;
const DEFAULT_MAX_EXTRAPOLATION_MS = 50;
const DEFAULT_MAX_STEP_PCT = 100;

/** How long prediction trust takes to fall to zero past the horizon. */
const DEFAULT_STALL_DECAY_MS = 200;

/**
 * Where a critically-damped spring released from rest has closed half its gap
 * to a step target.
 *
 * Its remaining error fraction is `(1 + ωt)·e^(-ωt)`, which equals 0.5 at
 * ωt ≈ 1.6783.
 */
const SPRING_HALFWAY_W = 1.6783469;

/** One main-process poll plus the 2-sample batch hold, plus the IPC hop. */
const DEFAULT_UPSTREAM_LATENCY_MS = 22;

/** Velocity is smoothed over this window; also the floor for its divisor. */
const VELOCITY_WINDOW_MS = 40;

/** Above this speed (%/sec) velocity smoothing is blended out — fast moves
 *  should not feel laggy, and at speed nobody perceives the difference. */
const VELOCITY_BLEND_CUTOFF_PCT_PER_SEC = 400;

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

export class LiveCursorTracker {
  private readonly tauMs: number;
  private readonly maxExtrapolationMs: number;
  private readonly maxStepPct: number;
  private readonly upstreamLatencyMs: number;
  private readonly stallDecayMs: number;
  private readonly baseOmega: number;
  private readonly smoothingDisabled: boolean;

  /** Newest authoritative sample. */
  private target: LiveCursorSample | null = null;
  /** Previous sample, used only to derive velocity. */
  private previous: LiveCursorSample | null = null;
  /**
   * Whether the cursor was over the captured frame as of the newest sample.
   *
   * Held separately from `target` because an off-frame sample's `x`/`y` are the
   * clamped edge and must not feed the spring or the velocity estimate.
   */
  private targetVisible = true;

  /** Smoothed output position in [0–100] space. */
  private x = 0;
  private y = 0;

  /**
   * Velocity of the smoothing spring itself, in %/sec.
   *
   * Kept separate from `measuredVx/Vy` on purpose: this is the spring's own
   * integration velocity and decides how the rendered position settles, while
   * the measured pair is a filtered reading of the *pointer's* velocity used
   * for prediction and for the speed-based cursor shrink. Conflating them makes
   * it impossible to slow the cursor down without also corrupting the
   * prediction it is chasing.
   */
  private vx = 0;
  private vy = 0;

  /** Low-passed pointer velocity in %/sec, updated once per telemetry sample. */
  private measuredVx = 0;
  private measuredVy = 0;
  private initialized = false;

  private lastClickAt: number | null = null;

  /** Last value returned by `sample()`, to compute a real frame delta. */
  private lastFrameAt: number | null = null;
  /**
   * Memo of the frame handed back for `lastFrameAt`.
   *
   * A held or repeated frame timestamp must be a pure read: re-deriving it
   * re-integrates the spring and pops the cursor by up to the whole current
   * error, which is exactly the artifact the compositor's held-frame path (used
   * during a source switch) must not produce.
   */
  private lastFrame: LiveCursorFrame | null = null;
  private lastSpeed = 0;

  constructor(options: LiveCursorTrackerOptions = {}) {
    this.maxExtrapolationMs = options.maxExtrapolationMs ?? DEFAULT_MAX_EXTRAPOLATION_MS;
    this.maxStepPct = options.maxStepPct ?? DEFAULT_MAX_STEP_PCT;
    this.upstreamLatencyMs = options.upstreamLatencyMs ?? DEFAULT_UPSTREAM_LATENCY_MS;
    this.stallDecayMs = options.stallDecayMs ?? DEFAULT_STALL_DECAY_MS;

    // Explicit `tauMs`/`springOmega` win, so existing tuning by time constant
    // keeps working. Otherwise derive from the shared law — the same one the
    // offline/export path uses — so both systems describe one spring.
    if (options.springOmega && options.springOmega > 0) {
      this.baseOmega = options.springOmega;
    } else if (options.tauMs !== undefined) {
      this.baseOmega = tauMsToOmega(options.tauMs);
    } else {
      this.baseOmega = getCursorSpringConfig(
        options.smoothing01 ?? CURSOR_SMOOTHING_DEFAULT
      ).omega;
    }
    // Reported for diagnostics and kept in step with whatever ω was resolved.
    this.tauMs = (SPRING_HALFWAY_W * 1000) / (this.baseOmega * Math.LN2);
    this.smoothingDisabled =
      options.smoothingDisabled ?? options.smoothing01 === 0;
  }

  /** Effective smoothing time constant in ms, resolved from the shared spring law. */
  get effectiveTauMs(): number {
    return this.tauMs;
  }

  /** True once at least one sample has been accepted. */
  get hasTarget(): boolean {
    return this.initialized;
  }

  /**
   * Ingest a telemetry sample.
   *
   * Samples arriving out of order (possible across IPC batching) are ignored
   * rather than allowed to rewind the interpolation.
   */
  push(sample: LiveCursorSample): void {
    if (!isFiniteNumber(sample.x) || !isFiniteNumber(sample.y) || !isFiniteNumber(sample.at)) {
      return;
    }
    if (this.target && sample.at < this.target.at) {
      return;
    }

    const visible = sample.visible !== false;

    if (!visible) {
      // The cursor left the capture frame. `x`/`y` here are the clamped edge and
      // carry no positional meaning, so they must not move the cursor or enter
      // the velocity estimate — doing either animates the cursor along the
      // border while the user is on a second monitor. The sample is still
      // ingested so `lastClickAt` and the out-of-order guard stay in step, and
      // so the position the cursor reappears at is derived from a real reading
      // rather than a stale one.
      if (sample.click) {
        this.lastClickAt = sample.at;
      }
      this.previous = this.target;
      this.target = { ...sample, visible: false };
      this.targetVisible = false;
      // Hold the rendered position where it was: the cursor is off-frame, so
      // there is nothing truthful to interpolate toward until it returns.
      this.measuredVx = 0;
      this.measuredVy = 0;
      return;
    }

    const x = clamp(sample.x, 0, 100);
    const y = clamp(sample.y, 0, 100);

    if (this.target && this.targetVisible === false) {
      // First sample back inside the frame. Whatever was clamped to the edge is
      // discarded, and the cursor re-enters where it actually is instead of
      // springing in from the border.
      this.reseat({ ...sample, x, y, visible: true });
      return;
    }

    if (this.target) {
      const stepX = Math.abs(x - this.target.x);
      const stepY = Math.abs(y - this.target.y);
      if (stepX > this.maxStepPct || stepY > this.maxStepPct) {
        // Implausible jump — re-seat on it rather than animating across the
        // screen, but keep the session alive.
        this.reseat({ ...sample, x, y, visible: true });
        return;
      }

      // Velocity of the interval that just ended: the incoming sample against
      // the one it displaces.
      //
      // This must be read *before* `previous` is advanced below. Assigning
      // `previous = target` first would leave both pointing at the same
      // sample, the interval would measure zero, and velocity would never be
      // computed at all.
      //
      // Filtering here, once per telemetry sample, rather than once per rendered
      // frame in `sample()`: doing it per frame meant the low-pass ran at the
      // display rate, so a 144Hz monitor filtered the same measurement ~2.4x
      // more often than a 60Hz one and reached its fixed point sooner — the
      // effective filter constant silently changed with the monitor.
      const dtMs = sample.at - this.target.at;
      if (dtMs > 0) {
        const rawVx = ((x - this.target.x) / dtMs) * 1000;
        const rawVy = ((y - this.target.y) / dtMs) * 1000;
        const blend = velocityBlend(dtMs, Math.hypot(rawVx, rawVy));
        this.measuredVx = lerp(this.measuredVx, rawVx, blend);
        this.measuredVy = lerp(this.measuredVy, rawVy, blend);
      }

      this.previous = this.target;
    }

    if (sample.click) {
      this.lastClickAt = sample.at;
    }

    this.target = { ...sample, x, y, visible: true };
    this.targetVisible = true;

    if (!this.initialized) {
      // First sample: start exactly on it. S easing in from an arbitrary point
      // would make the cursor fly in from wherever it last was.
      this.initialized = true;
      this.x = x;
      this.y = y;
      this.vx = 0;
      this.vy = 0;
      this.measuredVx = 0;
      this.measuredVy = 0;
    }
  }

  /** Clear all state. Call between recording sessions. */
  reset(): void {
    this.target = null;
    this.previous = null;
    this.targetVisible = true;
    this.x = 0;
    this.y = 0;
    this.vx = 0;
    this.vy = 0;
    this.measuredVx = 0;
    this.measuredVy = 0;
    this.initialized = false;
    this.lastClickAt = null;
    this.lastFrameAt = null;
    this.lastFrame = null;
    this.lastSpeed = 0;
  }

  /**
   * Interpolated cursor state for the frame being painted at `frameAt` (ms on
   * the same clock as pushed samples).
   *
   * Pure with respect to time: calling it again with the same or an earlier
   * `frameAt` and no intervening `push()` returns the memoized frame, so a
   * held or repeated frame cannot drift the cursor. The compositor relies on
   * this — it repaints held frames while switching capture sources.
   */
  sample(frameAt: number): LiveCursorFrame {
    const target = this.target;
    if (!target || !this.initialized) {
      return { x: 0, y: 0, speed: 0, clickProgress: -1, hasTarget: false, visible: false };
    }

    // Already answered for this instant (or a later one, if the caller replays
    // a timestamp). Return the memo untouched — re-integrating would move the
    // cursor by the full remaining error.
    if (this.lastFrame !== null && this.lastFrameAt !== null && frameAt <= this.lastFrameAt) {
      return this.lastFrame;
    }

    // ── Off-frame: hold, do not interpolate ─────────────────────────────────
    //
    // The newest sample's `x`/`y` are the clamped edge, so there is nothing
    // truthful to predict toward. Returning the held position with
    // `visible: false` lets the painter draw nothing, which is what actually
    // happened — the recorded video shows no cursor there. Running the spring
    // against the clamped edge instead is what produced the "cursor slides
    // along the frame border" artifact.
    if (!this.targetVisible) {
      this.lastSpeed = 0;
      const offFrame: LiveCursorFrame = {
        x: this.x,
        y: this.y,
        speed: 0,
        clickProgress: this.clickProgressAt(frameAt),
        hasTarget: true,
        visible: false,
      };
      this.lastFrameAt = frameAt;
      this.lastFrame = offFrame;
      return offFrame;
    }

    // ── Where the cursor probably is right now ─────────────────────────────
    //
    // Telemetry is inherently behind us — by up to one poll interval before the
    // batch even leaves the main process, plus the batch hold and the IPC hop —
    // and `frameAt - target.at` only sees the part after arrival, because
    // samples are stamped on receipt. Adding that unobservable age back in is
    // what lets the prediction actually cover the real latency. Bounded, so a
    // dead stream parks the cursor instead of drifting.
    const ageMs = frameAt - target.at;
    const leadMs = clamp(ageMs + this.upstreamLatencyMs, 0, this.maxExtrapolationMs);

    // How much the velocity estimate is still worth. Full trust while we are
    // inside the horizon we can defend; once telemetry has been silent for
    // longer than the horizon, "the pointer is still moving at v" becomes an
    // increasingly bad assumption, so relax toward the last confirmed
    // position. Without this a stall leaves the cursor parked at a permanent
    // `v × horizon` offset instead of settling somewhere true.
    const stallT = this.stallDecayMs > 0 ? clamp(ageMs / this.stallDecayMs, 0, 1) : 0;
    const trust = 1 - smoothstep(stallT);

    // Clamped to the capture region: bounding the horizon bounds *how far ahead*
    // we predict, but a fast cursor can still overshoot 0–100 within that
    // horizon. An out-of-range position maps to a canvas coordinate outside the
    // recorded frame, which draws the cursor off-canvas or smeared at the edge.
    const predictedX = clamp(target.x + (this.measuredVx * leadMs * trust) / 1000, 0, 100);
    const predictedY = clamp(target.y + (this.measuredVy * leadMs * trust) / 1000, 0, 100);

    // ── Critically-damped spring ───────────────────────────────────────────
    //
    // Integrated in closed form, so the settle is identical at 30, 60 or
    // 144fps. `criticallyDampedSpring` cannot overshoot: it converges onto the
    // target and stops, where an exponential follower would creep toward it
    // indefinitely.
    const dtMs = this.lastFrameAt === null ? 0 : frameAt - this.lastFrameAt;
    if (dtMs > 0 && !this.smoothingDisabled) {
      const dtSec = dtMs / 1000;
      // Stiffen with speed, the way PathFilterEngine does for the export path:
      // a fast flick should not feel like it is dragging through the same lag
      // as a slow point. Capped so a pathological velocity estimate cannot make
      // the spring ring.
      const speed = Math.hypot(this.measuredVx, this.measuredVy);
      const speedBoost = 1 + clamp(speed / VELOCITY_BLEND_CUTOFF_PCT_PER_SEC, 0, 1) * 0.6;
      const omega = this.baseOmega * speedBoost;

      const stepX = criticallyDampedSpring(this.x, predictedX, this.vx, omega, dtSec);
      const stepY = criticallyDampedSpring(this.y, predictedY, this.vy, omega, dtSec);
      this.x = clamp(stepX.value, 0, 100);
      this.y = clamp(stepY.value, 0, 100);
      this.vx = stepX.velocity;
      this.vy = stepY.velocity;
    } else {
      // First frame, or the spring has no time budget to integrate over: seat
      // on the estimate. `sample()` guarantees the repeated-timestamp case was
      // already handled by the memo above, so this cannot pop a held frame.
      this.x = predictedX;
      this.y = predictedY;
      this.vx = 0;
      this.vy = 0;
    }
    this.lastFrameAt = frameAt;

    const speed = Math.hypot(this.measuredVx, this.measuredVy);
    this.lastSpeed = speed;

    const frame: LiveCursorFrame = {
      x: this.x,
      y: this.y,
      speed,
      clickProgress: this.clickProgressAt(frameAt),
      hasTarget: true,
      visible: true,
    };
    this.lastFrame = frame;
    return frame;
  }

  /** Speed in %/sec as of the most recent `sample()` call. */
  get speed(): number {
    return this.lastSpeed;
  }

  /** Click-ripple progress in [0,1] at `frameAt`, or -1 when inactive. */
  private clickProgressAt(frameAt: number): number {
    if (this.lastClickAt === null) return -1;
    const durationMs = CLICK_ANIMATION_DURATION * 1000;
    const elapsed = frameAt - this.lastClickAt;
    // A click can never animate backwards, and only one ripple plays at a time.
    if (elapsed < 0 || elapsed > durationMs) return -1;
    return elapsed / durationMs;
  }

  private reseat(sample: LiveCursorSample): void {
    this.previous = null;
    this.target = sample;
    this.targetVisible = sample.visible !== false;
    this.initialized = true;
    this.x = sample.x;
    this.y = sample.y;
    this.vx = 0;
    this.vy = 0;
    this.measuredVx = 0;
    this.measuredVy = 0;
    this.lastFrameAt = null;
    this.lastFrame = null;
  }
}

/**
 * Blend factor for the velocity low-pass.
 *
 * Slow movement smooths hard, which is where sampling jitter is visible and
 * where hiding it costs nothing perceptually. Past `VELOCITY_BLEND_CUTOFF`
 * the factor reaches 1 — the newest reading is trusted outright — so a fast
 * flick is not dragged around by its own smoothed history and arrives on time.
 */
function velocityBlend(dtMs: number, rawSpeed: number): number {
  const timeFactor = clamp(dtMs / VELOCITY_WINDOW_MS, 0, 1);
  const speedFactor = clamp(rawSpeed / VELOCITY_BLEND_CUTOFF_PCT_PER_SEC, 0, 1);
  return timeFactor + (1 - timeFactor) * speedFactor;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** Smoothstep easing (3t² − 2t³), for [0, 1] in, [0, 1] out. */
function smoothstep(t: number): number {
  const u = clamp(t, 0, 1);
  return u * u * (3 - 2 * u);
}

/** Shared instance for consumers that do not need custom tuning. */
export function createLiveCursorTracker(
  options?: LiveCursorTrackerOptions
): LiveCursorTracker {
  return new LiveCursorTracker(options);
}

export const LIVE_CURSOR_DEFAULTS = {
  tauMs: DEFAULT_TAU_MS,
  maxExtrapolationMs: DEFAULT_MAX_EXTRAPOLATION_MS,
  maxStepPct: DEFAULT_MAX_STEP_PCT,
  upstreamLatencyMs: DEFAULT_UPSTREAM_LATENCY_MS,
  stallDecayMs: DEFAULT_STALL_DECAY_MS,
  velocityBlendCutoffPctPerSec: VELOCITY_BLEND_CUTOFF_PCT_PER_SEC,
} as const;
