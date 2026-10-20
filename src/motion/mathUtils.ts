import type { CursorPoint } from "./motionTypes";

/**
 * Shared math primitives for the motion layer.
 *
 * Kept in one module so the smoothing pipeline never re-implements these
 * one-liners across its focused units (PathFilterEngine, SplineInterpolator,
 * PathSampler, CursorConfigResolver, CursorSmoothingEngine, SplineGenerator,
 * MotionInterpolation).
 */

/** Clamp `v` into the inclusive range `[lo, hi]`. */
export const clamp = (v: number, lo = 0, hi = 1): number =>
  Math.max(lo, Math.min(hi, v));

/** Linear interpolation between `a` and `b` at `t` in `[0, 1]`. */
export const lerp = (a: number, b: number, t: number): number =>
  a + (b - a) * t;

/** Smoothstep easing (3t² - 2t³) for `t` in `[0, 1]`. */
export const smoothstep = (t: number): number => t * t * (3 - 2 * t);

/**
 * One step of a critically-damped spring, evaluated in closed form so it stays
 * stable at any frame rate. The target is treated as constant over the step.
 *
 * Critically damped means the camera never overshoots and starts at rest, then
 * eases in and eases out — the smooth, "camera dolly" feel used by cinematic
 * screen-recording tools instead of a jerkier exponential chase.
 */
export function criticallyDampedSpring(
  current: number,
  target: number,
  velocity: number,
  omega: number,
  dt: number,
): { value: number; velocity: number } {
  const y0 = current - target;
  const growth = y0 + (velocity + omega * y0) * dt;
  const decay = Math.exp(-omega * dt);
  const value = target + growth * decay;
  const nextVelocity = (velocity - omega * (velocity + omega * y0) * dt) * decay;
  return { value, velocity: nextVelocity };
}

/** Euclidean length of the 2D vector `(dx, dy)`; a clearer alias for `Math.hypot`. */
export const hypot = (dx: number, dy: number): number => Math.hypot(dx, dy);

/**
 * Canonical Catmull-Rom spline evaluation for the segment between control
 * points `p1` and `p2`, influenced by neighbours `p0` and `p3`, at parameter
 * `t` in `[0, 1]`. Returns the interpolated `{ x, y }`.
 */
export function catmullRom(
  p0: CursorPoint,
  p1: CursorPoint,
  p2: CursorPoint,
  p3: CursorPoint,
  t: number,
): { x: number; y: number } {
  const t2 = t * t;
  const t3 = t2 * t;

  const x =
    0.5 *
    (2 * p1.x +
      (-p0.x + p2.x) * t +
      (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 +
      (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3);

  const y =
    0.5 *
    (2 * p1.y +
      (-p0.y + p2.y) * t +
      (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 +
      (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3);

  return { x, y };
}

/**
 * Return the index of the first point whose timestamp is *strictly greater*
 * than `timestamp`. `points` must be sorted ascending by timestamp.
 *
 * The result is in `[0, points.length]`: `0` when the timestamp is before the
 * first point, `points.length` when it is after every point, and the enclosing
 * upper index otherwise (the bracketing `upper-1`/`upper` pair surrounds the
 * timestamp). This canonical routine replaces the copy-pasted binary searches
 * previously embedded in PathSampler and timeWeightedInterpolation.
 */
export function binarySearchByTimestamp(
  points: CursorPoint[],
  timestamp: number,
): number {
  let lo = 0;
  let hi = points.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (points[mid].timestamp <= timestamp) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}