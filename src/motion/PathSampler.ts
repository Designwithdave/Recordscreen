import type { CursorPoint } from "./motionTypes";
import { binarySearchByTimestamp, clamp, lerp, smoothstep } from "./mathUtils";

/** Signature for easing functions accepted by PathSampler. */
export type EasingFunction = (t: number) => number;

/**
 * PathSampler
 *
 * A standalone replacement for the `sampleAt()` method that used to live on
 * CursorSmoothingEngine. It resamples a sorted cursor path at an arbitrary
 * timestamp using a shared binary search (`binarySearchByTimestamp`) to locate
 * the surrounding points and a smoothstep-eased interpolation between them.
 * The easing is pluggable so callers can swap in linear or custom curves
 * without touching the lookup logic.
 */
export class PathSampler {
  private ease: EasingFunction;

  constructor(easing: EasingFunction = smoothstep) {
    this.ease = easing;
  }

  /** Swap the easing curve used between the two bracketing points. */
  setEasing(easing: EasingFunction): void {
    this.ease = easing;
  }

  /**
   * Sample the path at `timestamp`. Returns null for an empty path and clamps
   * to the first/last point when the timestamp falls outside the range.
   */
  sample(points: CursorPoint[], timestamp: number): CursorPoint | null {
    if (points.length === 0) return null;
    if (points.length === 1) return { ...points[0], timestamp };

    const lastIndex = points.length - 1;
    if (timestamp <= points[0].timestamp) return { ...points[0], timestamp };
    if (timestamp >= points[lastIndex].timestamp) return { ...points[lastIndex], timestamp };

    const afterIndex = binarySearchByTimestamp(points, timestamp);

    // Explicit guard: for a timestamp strictly inside the range the index is
    // guaranteed to lie in [1, lastIndex]; assert instead of indexing blind so
    // malformed input (NaN / unsorted timestamps) degrades gracefully.
    if (afterIndex < 1 || afterIndex > lastIndex) {
      return { x: points[lastIndex].x, y: points[lastIndex].y, timestamp };
    }

    const before = points[afterIndex - 1];
    const after = points[afterIndex];
    const t = clamp(
      (timestamp - before.timestamp) / Math.max(0.0001, after.timestamp - before.timestamp),
    );
    const eased = this.ease(t);
    return {
      x: lerp(before.x, after.x, eased),
      y: lerp(before.y, after.y, eased),
      timestamp,
    };
  }
}