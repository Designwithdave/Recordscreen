/**
 * Interpolation utilities — used by cursor replay and zoom evaluation.
 *
 * All functions are pure with no side-effects so they can be used in
 * both the editor preview (real-time) and the export renderer (frame-by-frame).
 */

import type { ZoomKeyframe, ZoomEasing } from "../types";

// ---------------------------------------------------------------------------
// Easing functions
// ---------------------------------------------------------------------------

export function applyEasing(t: number, easing: ZoomEasing): number {
  switch (easing) {
    case "easeInOut":
      return t * t * (3 - 2 * t);
    case "easeOut":
      return 1 - (1 - t) * (1 - t);
    case "easeIn":
      return t * t;
    case "linear":
    default:
      return t;
  }
}

// ---------------------------------------------------------------------------
// Linear interpolation helpers
// ---------------------------------------------------------------------------

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function lerpClamped(a: number, b: number, t: number): number {
  return lerp(a, b, Math.max(0, Math.min(1, t)));
}

// ---------------------------------------------------------------------------
// Zoom state evaluation
// ---------------------------------------------------------------------------

export interface ZoomState {
  scale: number;
  originX: number;
  originY: number;
}

/** Keep aggressive zooms focused on a useful region of the frame. */
export function clampZoomOrigin(origin: number, scale: number): number {
  const edgePadding = Math.min(22, Math.max(0, (scale - 1) * 11));
  return Math.max(edgePadding, Math.min(100 - edgePadding, origin));
}

function normalizeZoomState(scale: number, originX: number, originY: number): ZoomState {
  return {
    scale,
    originX: clampZoomOrigin(originX, scale),
    originY: clampZoomOrigin(originY, scale),
  };
}

/**
 * Evaluate the active zoom state at a given video time from a sorted
 * ZoomKeyframe array.
 *
 * Determinism guarantee: pure function, no side-effects.
 * Used by BOTH preview (scrubbing) and export (frame-by-frame) — never diverges.
 */
export function evaluateZoomAtTime(
  keyframes: ZoomKeyframe[],
  videoTime: number
): ZoomState {
  if (keyframes.length === 0) return { scale: 1, originX: 50, originY: 50 };

  let beforeIdx = 0;
  for (let i = 0; i < keyframes.length; i++) {
    if (keyframes[i].time <= videoTime) beforeIdx = i;
    else break;
  }

  const before = keyframes[beforeIdx];
  const afterIdx = beforeIdx + 1;

  if (afterIdx >= keyframes.length) {
    return normalizeZoomState(before.scale, before.originX, before.originY);
  }

  const after = keyframes[afterIdx];
  const span = after.time - before.time;

  if (span <= 0) {
    return normalizeZoomState(after.scale, after.originX, after.originY);
  }

  const t = (videoTime - before.time) / span;
  const et = applyEasing(t, after.easing);

  const scale = lerp(before.scale, after.scale, et);
  return normalizeZoomState(
    scale,
    lerp(before.originX, after.originX, et),
    lerp(before.originY, after.originY, et)
  );
}

// ---------------------------------------------------------------------------
// Cursor sample interpolation
// ---------------------------------------------------------------------------

/**
 * Linearly interpolate a cursor position between two time-stamped points.
 */
export function interpolateCursorPosition(
  x0: number,
  y0: number,
  t0: number,
  x1: number,
  y1: number,
  t1: number,
  queryTime: number
): { x: number; y: number } {
  if (t1 <= t0) return { x: x1, y: y1 };
  const alpha = Math.max(0, Math.min(1, (queryTime - t0) / (t1 - t0)));
  return { x: lerp(x0, x1, alpha), y: lerp(y0, y1, alpha) };
}

/**
 * Binary search for the index of the last sample with t <= queryTime.
 * Returns -1 if all samples are after queryTime.
 */
export function bisectLeft(times: number[], queryTime: number): number {
  let lo = 0;
  let hi = times.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (times[mid] <= queryTime) lo = mid + 1;
    else hi = mid;
  }
  return lo - 1;
}
