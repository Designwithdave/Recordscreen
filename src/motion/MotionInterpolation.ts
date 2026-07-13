import type { CursorPoint, CursorSmoothingConfig } from "./motionTypes";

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

export function computeAdaptiveSmoothingFactor(
  speed: number,
  config: CursorSmoothingConfig
): number {
  if (!config.adaptive) return config.strength / 100;

  const baseStrength = config.strength / 100;

  if (speed <= config.slowThreshold) {
    const t = speed / config.slowThreshold;
    const slowFactor = config.slowSmoothingFactor + (0.5 - config.slowSmoothingFactor) * (1 - t);
    return baseStrength * slowFactor * 2;
  }

  if (speed >= config.fastThreshold) {
    return baseStrength * config.fastSmoothingFactor;
  }

  const t = (speed - config.slowThreshold) / (config.fastThreshold - config.slowThreshold);
  const factor = config.slowSmoothingFactor + (config.fastSmoothingFactor - config.slowSmoothingFactor) * t;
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

  let lo = 0;
  let hi = points.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (points[mid].timestamp <= targetTime) lo = mid + 1;
    else hi = mid;
  }

  const after = lo;
  const before = after - 1;

  const span = points[after].timestamp - points[before].timestamp;
  if (span <= 0) return points[after];

  const t = (targetTime - points[before].timestamp) / span;
  const et = t * t * (3 - 2 * t);

  return {
    x: points[before].x + (points[after].x - points[before].x) * et,
    y: points[before].y + (points[after].y - points[before].y) * et,
    timestamp: targetTime,
  };
}
