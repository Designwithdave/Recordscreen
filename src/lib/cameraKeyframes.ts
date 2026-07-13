/**
 * cameraKeyframes.ts
 *
 * Timeline-based camera layer system.
 *
 * The camera is treated as a separate render layer that composites on top
 * of the screen video at export time. In preview, it is rendered as a CSS
 * overlay (no transforms, no zoom — pure top/left positioning only).
 *
 * Architecture
 * ────────────
 *   CameraKeyframe[]  → evaluateCameraAtTime()  → CameraState
 *
 *   Preview:  <CameraOverlay style={{ top, left }} />
 *   Export:   ctx.drawImage(cameraVideoEl, x, y, width, height)
 */

// ─────────────────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A single keyframe for the camera layer.
 * All positional values are percentages [0–100] of the composition area.
 */
export type CameraKeyframe = {
  /** Time in seconds from recording start */
  time: number;
  /** X position as % of container width (left edge of camera) */
  x: number;
  /** Y position as % of container height (top edge of camera) */
  y: number;
  /** Size scale: 1.0 = default size, larger = bigger camera */
  scale: number;
  /** Whether camera is visible at this keyframe */
  visible: boolean;
};

/**
 * Evaluated camera state at a specific point in time.
 * Used by both preview (CSS) and export (canvas drawImage).
 */
export type CameraState = {
  x: number;        // % of container width
  y: number;        // % of container height
  scale: number;    // size multiplier
  visible: boolean;
};

/** Default camera keyframe (bottom-right corner) */
export const DEFAULT_CAMERA_KEYFRAME: CameraKeyframe = {
  time: 0,
  x: 72,   // right side
  y: 65,   // bottom area
  scale: 1,
  visible: true,
};

// ─────────────────────────────────────────────────────────────────────────────
// Interpolation
// ─────────────────────────────────────────────────────────────────────────────

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/**
 * Evaluate camera state at `time` by interpolating between keyframes.
 *
 * - If no keyframes: returns default (bottom-right, visible).
 * - If before first keyframe: returns first keyframe values.
 * - If after last keyframe: returns last keyframe values.
 * - Between keyframes: linearly interpolates x, y, scale; snaps visible.
 */
export function evaluateCameraAtTime(
  keyframes: CameraKeyframe[],
  time: number
): CameraState {
  if (keyframes.length === 0) {
    return {
      x: DEFAULT_CAMERA_KEYFRAME.x,
      y: DEFAULT_CAMERA_KEYFRAME.y,
      scale: 1,
      visible: true,
    };
  }

  if (keyframes.length === 1) {
    const kf = keyframes[0];
    return { x: kf.x, y: kf.y, scale: kf.scale, visible: kf.visible };
  }

  // Sort by time (defensive — callers should keep sorted)
  const sorted = [...keyframes].sort((a, b) => a.time - b.time);

  // Before first keyframe
  if (time <= sorted[0].time) {
    const kf = sorted[0];
    return { x: kf.x, y: kf.y, scale: kf.scale, visible: kf.visible };
  }

  // After last keyframe
  if (time >= sorted[sorted.length - 1].time) {
    const kf = sorted[sorted.length - 1];
    return { x: kf.x, y: kf.y, scale: kf.scale, visible: kf.visible };
  }

  // Find surrounding keyframes
  let prev = sorted[0];
  let next = sorted[1];
  for (let i = 0; i < sorted.length - 1; i++) {
    if (time >= sorted[i].time && time <= sorted[i + 1].time) {
      prev = sorted[i];
      next = sorted[i + 1];
      break;
    }
  }

  const span = next.time - prev.time;
  const t = span > 0 ? (time - prev.time) / span : 0;

  return {
    x: lerp(prev.x, next.x, t),
    y: lerp(prev.y, next.y, t),
    scale: lerp(prev.scale, next.scale, t),
    // Visibility snaps to the destination keyframe value at midpoint
    visible: t < 0.5 ? prev.visible : next.visible,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Pixel helpers
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Base camera size in pixels at scale=1. The camera bubble occupies ~20% of
 * the smaller composition edge so it reads well at any resolution.
 */
export const BASE_CAMERA_SIZE_FRACTION = 0.22; // 22% of short edge

/**
 * Convert a CameraState + container dimensions → pixel rect for canvas drawImage.
 * The x/y are %-based top-left positions; width/height are derived from scale.
 *
 * Position is clamped so the camera bubble never exits the canvas bounds.
 */
export function cameraPxRect(
  state: CameraState,
  containerW: number,
  containerH: number
): { x: number; y: number; width: number; height: number } {
  const shortEdge = Math.min(containerW, containerH);
  const baseSize = shortEdge * BASE_CAMERA_SIZE_FRACTION * state.scale;

  const rawX = (state.x / 100) * containerW;
  const rawY = (state.y / 100) * containerH;

  // Clamp so the camera bubble never goes off-screen
  const clampedX = Math.max(0, Math.min(rawX, containerW - baseSize));
  const clampedY = Math.max(0, Math.min(rawY, containerH - baseSize));

  return {
    x: clampedX,
    y: clampedY,
    width: baseSize,
    height: baseSize,
  };
}

/**
 * Clamp camera percentage positions so the bubble stays within [0, 100 - sizeAsPct].
 * Call this after computing x/y from user interaction before storing a keyframe.
 */
export function clampCameraPosition(
  x: number,
  y: number,
  scale: number
): { x: number; y: number } {
  // Size as % of container — must not let the left edge push the bubble out
  const sizePct = BASE_CAMERA_SIZE_FRACTION * scale * 100;
  const maxX = Math.max(0, 100 - sizePct);
  const maxY = Math.max(0, 100 - sizePct);
  return {
    x: Math.max(0, Math.min(x, maxX)),
    y: Math.max(0, Math.min(y, maxY)),
  };
}
