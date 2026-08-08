import type { CursorPoint, CursorSmoothingConfig } from "./motionTypes";
import { binarySearchByTimestamp, smoothstep } from "./mathUtils";

export interface SpeedResult {
  speed: number;
  distance: number;
  deltaTime: number;
}

export function calculateSpeed(
  a: CursorPoint,
  b: CursorPoint
): SpeedResult {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const distance = Math.sqrt(dx * dx + dy * dy);
  const deltaTime = Math.max(0.001, b.timestamp - a.timestamp);
  return { speed: distance / deltaTime, distance, deltaTime };
}

/**
 * @deprecated Adaptive smoothing was driven by legacy editor aliases. Prefer
 * the velocity-aware physics pipeline (`CursorPhysicsConfig`).
 */
export function computeAdaptiveSmoothingFactor(
  speed: number,
  config: CursorSmoothingConfig
): number {
  const legacy = config.legacy;
  if (!legacy.adaptive) return legacy.strength / 100;

  const baseStrength = legacy.strength / 100;

  if (speed <= legacy.slowThreshold) {
    const t = speed / legacy.slowThreshold;
    const slowFactor = legacy.slowSmoothingFactor + (0.5 - legacy.slowSmoothingFactor) * (1 - t);
    return baseStrength * slowFactor * 2;
  }

  if (speed >= legacy.fastThreshold) {
    return baseStrength * legacy.fastSmoothingFactor;
  }

  const t = (speed - legacy.slowThreshold) / (legacy.fastThreshold - legacy.slowThreshold);
  const factor = legacy.slowSmoothingFactor + (legacy.fastSmoothingFactor - legacy.slowSmoothingFactor) * t;
  return baseStrength * factor * 2;
}

export function timeWeightedInterpolation(
  points: CursorPoint[],
  targetTime: number
): CursorPoint | null {
  if (points.length === 0) return null;
  if (points.length === 1) return points[0];
  if (targetTime <= points[0].timestamp) return points[0];
  if (targetTime >= points[points.length - 1].timestamp) return points[points.length - 1];

  const after = binarySearchByTimestamp(points, targetTime);

  // Explicit guard: with the bounds above, `after` is guaranteed to lie in
  // [1, length - 1]. Validate instead of indexing blind so malformed data
  // (NaN / unsorted timestamps) cannot crash on `points[after - 1]`.
  if (after < 1 || after >= points.length) {
    const fallback = points[after] ?? points[after - 1];
    return fallback ? { ...fallback, timestamp: targetTime } : null;
  }

  const before = points[after - 1];
  const afterPoint = points[after];

  const span = afterPoint.timestamp - before.timestamp;
  if (!(span > 0)) return { ...afterPoint, timestamp: targetTime };

  const t = (targetTime - before.timestamp) / span;
  const eased = smoothstep(t);

  return {
    x: before.x + (afterPoint.x - before.x) * eased,
    y: before.y + (afterPoint.y - before.y) * eased,
    timestamp: targetTime,
  };
}