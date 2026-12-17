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
      // Quintic in-out — long symmetric tails, cinematic dolly feel.
      return t < 0.5 ? 16 * t * t * t * t * t : 1 - Math.pow(-2 * t + 2, 5) / 2;
    case "easeOut":
      // Quintic out — fast attack, long glide (≈ cubic-bezier(0.23, 1, 0.32, 1)).
      // Reaches ~97% of the distance by t=0.5, so a push-in arrives decisively
      // and spends its second half settling rather than crawling.
      return 1 - Math.pow(1 - t, 5);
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

/**
 * Keep a zoom origin on the frame (0–100 %). Any origin in that range keeps
 * the zoomed picture covering the whole frame, so zooms can reach the edges
 * and corners — where menus, close buttons and toolbars are.
 *
 * (This used to pad the origin away from the edges by up to 22 %, which left
 * clicks near an edge outside the zoomed view.)
 */
export function clampZoomOrigin(origin: number, _scale?: number): number {
  return Math.max(0, Math.min(100, origin));
}

/**
 * Resolve a keyframe's resting zoom state, with its origins clamped against
 * that keyframe's own FINAL scale.
 *
 * Clamping per keyframe rather than per animated frame is what keeps edge
 * zooms honest: if the animated scale drove the clamp, the padding would grow
 * as the camera flies and drag the destination back toward frame center
 * mid-flight, bending the path into a curve exactly on the most noticeable
 * zooms. Resolving both endpoints up front makes every transition a straight
 * eased line between fixed points.
 */
function keyframeState(k: ZoomKeyframe): ZoomState {
  return {
    scale: k.scale,
    originX: clampZoomOrigin(k.originX, k.scale),
    originY: clampZoomOrigin(k.originY, k.scale),
  };
}

/**
 * Index of the last keyframe at or before `videoTime`, or 0 when every
 * keyframe is still in the future.
 *
 * Binary search: a long recording with follow-zoom enabled carries thousands
 * of keyframes, and this runs once per rendered frame in both preview and
 * export.
 */
function findActiveKeyframeIndex(keyframes: ZoomKeyframe[], videoTime: number): number {
  let lo = 0;
  let hi = keyframes.length - 1;
  let active = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    if (keyframes[mid].time <= videoTime) {
      active = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return active;
}

/**
 * Evaluate the active zoom state at a given video time from a sorted
 * ZoomKeyframe array.
 *
 * Timing model: a keyframe owns the transition that *starts at its own time*
 * and *lasts its own `duration`*. Before that transition starts the previous
 * state holds, and once it completes the new state holds until the next
 * keyframe arrives — so a click's 0.4s push-in takes 0.4s and its hold is a
 * real hold at peak zoom, not a slow drift back out. If the next keyframe
 * interrupts an in-flight transition, the transition compresses to the
 * available gap so playback stays continuous.
 *
 * Origins are clamped per keyframe against that keyframe's final scale, so
 * transitions are straight eased lines between fixed endpoints.
 *
 * Determinism guarantee: pure function, no side-effects.
 * Used by BOTH preview (scrubbing) and export (frame-by-frame) — never diverges.
 */
export function evaluateZoomAtTime(
  keyframes: ZoomKeyframe[],
  videoTime: number
): ZoomState {
  if (keyframes.length === 0) return { scale: 1, originX: 50, originY: 50 };

  const activeIdx = findActiveKeyframeIndex(keyframes, videoTime);

  // Before (or exactly at) the first keyframe: hold its state. The generator's
  // t=0 anchor makes this the full-screen rest state, so a trigger that lands
  // at t=T never causes an anticipatory creep toward it beforehand.
  if (activeIdx === 0) return keyframeState(keyframes[0]);

  const current = keyframes[activeIdx];
  const previous = keyframes[activeIdx - 1];
  const next = keyframes[activeIdx + 1];

  // Compress against the next keyframe so a stacked trigger can't be overrun.
  const rawDuration = Math.max(0, current.duration);
  const availableSpan = next ? Math.max(0, next.time - current.time) : rawDuration;
  const duration = Math.min(rawDuration, availableSpan);

  // Zero (or negative) duration means an intentional hard cut.
  if (duration <= 0) return keyframeState(current);

  const t = Math.max(0, Math.min(1, (videoTime - current.time) / duration));
  const et = applyEasing(t, current.easing);

  const from = keyframeState(previous);
  const to = keyframeState(current);
  return {
    scale: lerp(from.scale, to.scale, et),
    originX: lerp(from.originX, to.originX, et),
    originY: lerp(from.originY, to.originY, et),
  };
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
