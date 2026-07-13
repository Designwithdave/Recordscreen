/**
 * Time Utility Functions
 *
 * Safe helpers for video timeline and media element interactions.
 * All functions guard against NaN, Infinity, undefined, and division by zero.
 */

/**
 * Safely set video.currentTime — validates the value before assignment.
 * Prevents the "Failed to set 'currentTime': non-finite value" DOMException.
 */
export function safeSeek(video: HTMLVideoElement, time: number): void {
  if (!Number.isFinite(time) || time < 0) {
    console.warn("[safeSeek] Invalid seek time:", time);
    return;
  }

  // Guard against seeking before metadata is loaded
  if (!video.duration || !Number.isFinite(video.duration)) {
    console.warn("[safeSeek] Video not ready — duration unavailable");
    return;
  }

  const clamped = Math.max(0, Math.min(video.duration, time));
  video.currentTime = clamped;
}

/**
 * Convert a pixel position on the timeline rail to a video time (seconds).
 * Returns 0 for any degenerate inputs (zero-size rail, zero duration).
 */
export function getTimeFromPosition(
  position: number,
  duration: number,
  width: number
): number {
  if (!Number.isFinite(position) || !Number.isFinite(duration) || !Number.isFinite(width)) {
    return 0;
  }
  if (duration <= 0 || width <= 0) return 0;

  const ratio = Math.max(0, Math.min(1, position / width));
  return ratio * duration;
}

/**
 * Convert a time (seconds) to a percentage [0–100] of the total duration.
 * Returns 0 for any degenerate inputs.
 */
export function timeToPercent(time: number, duration: number): number {
  if (!Number.isFinite(time) || !Number.isFinite(duration) || duration <= 0) {
    return 0;
  }
  return Math.max(0, Math.min(100, (time / duration) * 100));
}

/**
 * Convert a percentage [0–100] to a time in seconds.
 */
export function percentToTime(pct: number, duration: number): number {
  if (!Number.isFinite(pct) || !Number.isFinite(duration) || duration <= 0) {
    return 0;
  }
  return Math.max(0, Math.min(duration, (pct / 100) * duration));
}

/**
 * Clamp a value between min and max.
 */
export function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, value));
}
