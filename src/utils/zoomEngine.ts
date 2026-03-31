/**
 * zoomEngine.ts
 * Pure zoom interpolation engine — no side effects, no DOM, no state.
 */

export type ZoomKeyframe = {
  time: number;
  zoom: number;
};

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function easeInOut(t: number): number {
  return t < 0.5
    ? 2 * t * t
    : 1 - Math.pow(-2 * t + 2, 2) / 2;
}

/**
 * Returns the interpolated zoom value at a given time based on keyframes.
 * Fully deterministic, pure function — safe to call on every animation frame.
 */
export function getZoomAtTime(
  currentTime: number,
  keyframes: ZoomKeyframe[]
): number {
  if (!Number.isFinite(currentTime)) return 1;
  if (!keyframes || keyframes.length === 0) return 1;

  // Sort without mutating the original array
  const frames = [...keyframes].sort((a, b) => a.time - b.time);

  // Before first keyframe
  if (currentTime <= frames[0].time) {
    return frames[0].zoom;
  }

  // After last keyframe
  if (currentTime >= frames[frames.length - 1].time) {
    return frames[frames.length - 1].zoom;
  }

  // Find surrounding keyframes and interpolate
  for (let i = 0; i < frames.length - 1; i++) {
    const kf1 = frames[i];
    const kf2 = frames[i + 1];

    if (currentTime >= kf1.time && currentTime <= kf2.time) {
      const segmentDuration = kf2.time - kf1.time;
      if (segmentDuration <= 0) return kf1.zoom;

      const t = (currentTime - kf1.time) / segmentDuration;
      const eased = easeInOut(t);

      return lerp(kf1.zoom, kf2.zoom, eased);
    }
  }

  return 1;
}
