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
 *
 * Both are fixed here rather than in the hook: the tracker estimates where the
 * cursor actually is at each frame's timestamp, then applies frame-rate-
 * independent exponential smoothing toward that estimate.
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

/** A telemetry sample pushed in from IPC or a DOM event. */
export interface LiveCursorSample {
  /** Cursor X as [0–100]% of the capture region. */
  x: number;
  /** Cursor Y as [0–100]% of the capture region. */
  y: number;
  /** Sample time on the renderer's clock (`performance.now()`), in ms. */
  at: number;
  /** True when this sample coincides with a primary-button click. */
  click?: boolean;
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
}

export interface LiveCursorTrackerOptions {
  /**
   * Smoothing time constant in ms. Lower is snappier and more literal; higher
   * is glassier. 18ms is roughly one 60Hz frame — fast enough that a constant
   * velocity move trails by well under a percent of the screen, while the
   * extrapolation below still fills the gaps between telemetry samples.
   */
  tauMs?: number;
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
}

const DEFAULT_TAU_MS = 18;
const DEFAULT_MAX_EXTRAPOLATION_MS = 50;
const DEFAULT_MAX_STEP_PCT = 100;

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

  /** Newest authoritative sample. */
  private target: LiveCursorSample | null = null;
  /** Previous sample, used only to derive velocity. */
  private previous: LiveCursorSample | null = null;

  /** Smoothed output position in [0–100] space. */
  private x = 0;
  private y = 0;
  /** Smoothed velocity in %/sec. */
  private vx = 0;
  private vy = 0;
  private initialized = false;

  private lastClickAt: number | null = null;

  /** Last value returned by `sample()`, to compute a real frame delta. */
  private lastFrameAt: number | null = null;
  private lastSpeed = 0;

  constructor(options: LiveCursorTrackerOptions = {}) {
    this.tauMs = options.tauMs ?? DEFAULT_TAU_MS;
    this.maxExtrapolationMs = options.maxExtrapolationMs ?? DEFAULT_MAX_EXTRAPOLATION_MS;
    this.maxStepPct = options.maxStepPct ?? DEFAULT_MAX_STEP_PCT;
    this.upstreamLatencyMs = options.upstreamLatencyMs ?? DEFAULT_UPSTREAM_LATENCY_MS;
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

    const x = clamp(sample.x, 0, 100);
    const y = clamp(sample.y, 0, 100);

    if (this.target) {
      const stepX = Math.abs(x - this.target.x);
      const stepY = Math.abs(y - this.target.y);
      if (stepX > this.maxStepPct || stepY > this.maxStepPct) {
        // Implausible jump — re-seat on it rather than animating across the
        // screen, but keep the session alive.
        this.reseat({ ...sample, x, y });
        return;
      }
      this.previous = this.target;
    }

    if (sample.click) {
      this.lastClickAt = sample.at;
    }

    this.target = { ...sample, x, y };

    if (!this.initialized) {
      // First sample: start exactly on it. S easing in from an arbitrary point
      // would make the cursor fly in from wherever it last was.
      this.initialized = true;
      this.x = x;
      this.y = y;
      this.vx = 0;
      this.vy = 0;
    }
  }

  /** Clear all state. Call between recording sessions. */
  reset(): void {
    this.target = null;
    this.previous = null;
    this.x = 0;
    this.y = 0;
    this.vx = 0;
    this.vy = 0;
    this.initialized = false;
    this.lastClickAt = null;
    this.lastFrameAt = null;
    this.lastSpeed = 0;
  }

  /**
   * Interpolated cursor state for the frame being painted at `frameAt` (ms on
   * the same clock as pushed samples).
   *
   * Pure with respect to time: calling it twice with the same `frameAt` and no
   * intervening `push()` returns the same position, so a held/frozen frame
   * cannot drift the cursor.
   */
  sample(frameAt: number): LiveCursorFrame {
    const target = this.target;
    if (!target || !this.initialized) {
      return { x: 0, y: 0, speed: 0, clickProgress: -1, hasTarget: false };
    }

    // ── Velocity from the two most recent samples ──────────────────────────
    if (this.previous) {
      const dtMs = target.at - this.previous.at;
      if (dtMs > 0) {
        const rawVx = ((target.x - this.previous.x) / dtMs) * 1000;
        const rawVy = ((target.y - this.previous.y) / dtMs) * 1000;
        const blend = velocityBlend(dtMs, Math.hypot(rawVx, rawVy));
        this.vx = lerp(this.vx, rawVx, blend);
        this.vy = lerp(this.vy, rawVy, blend);
      }
    }

    // ── Where the cursor probably is right now ─────────────────────────────
    //
    // Telemetry is inherently behind us — by up to one poll interval before the
    // batch even leaves the main process, plus the batch hold and the IPC hop —
    // and `frameAt - target.at` only sees the part after arrival, because
    // samples are stamped on receipt. Adding that unobservable age back in is
    // what lets the prediction actually cover the real latency. Bounded, so a
    // dead stream parks the cursor instead of drifting.
    const leadMs = clamp(
      frameAt - target.at + this.upstreamLatencyMs,
      0,
      this.maxExtrapolationMs
    );
    // Clamped to the capture region: bounding the horizon bounds *how far ahead*
    // we predict, but a fast cursor can still overshoot 0–100 within that
    // horizon. An out-of-range position maps to a canvas coordinate outside the
    // recorded frame, which draws the cursor off-canvas or smeared at the edge.
    const predictedX = clamp(target.x + (this.vx * leadMs) / 1000, 0, 100);
    const predictedY = clamp(target.y + (this.vy * leadMs) / 1000, 0, 100);

    // ── Frame-rate-independent smoothing ───────────────────────────────────
    //
    // alpha = 1 - e^(-dt/tau) is the discrete form of a fixed time constant,
    // so the feel is identical at 30, 60 or 144fps. A plain `lerp(a, b, 0.3)`
    // would converge ~2x faster at 144fps than at 60fps.
    const dtMs = this.lastFrameAt === null ? 0 : frameAt - this.lastFrameAt;
    if (dtMs > 0) {
      const alpha = 1 - Math.exp(-dtMs / this.tauMs);
      this.x += (predictedX - this.x) * alpha;
      this.y += (predictedY - this.y) * alpha;
    } else {
      // First frame after a push, or a repeated timestamp (held frame).
      this.x = predictedX;
      this.y = predictedY;
    }
    this.lastFrameAt = frameAt;

    const speed = Math.hypot(this.vx, this.vy);
    this.lastSpeed = speed;

    return {
      x: this.x,
      y: this.y,
      speed,
      clickProgress: this.clickProgressAt(frameAt),
      hasTarget: true,
    };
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
    this.initialized = true;
    this.x = sample.x;
    this.y = sample.y;
    this.vx = 0;
    this.vy = 0;
    this.lastFrameAt = null;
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
  velocityBlendCutoffPctPerSec: VELOCITY_BLEND_CUTOFF_PCT_PER_SEC,
} as const;
