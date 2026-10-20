import type { CursorPoint } from "./motionTypes";
import { generateCatmullRomSpline } from "./SplineGenerator";
import { clamp, hypot, lerp, smoothstep } from "./mathUtils";

/** Controls how strongly the spline is blended into the raw line between spans. */
export interface SplineInterpolateConfig {
  /** Blend intensity in [0,1]; higher values pull the path closer to the curve. */
  intensity: number;
  /** How much fast motion should reduce the spline blend, in [0,1]. */
  velocityAwareness: number;
}

/**
 * SplineInterpolator
 *
 * Wraps `generateCatmullRomSpline()` from SplineGenerator.ts and adds the
 * velocity-aware blending that was previously inlined in
 * CursorSmoothingEngine.buildPath(). The spline rounds the path between
 * samples, but a raw spline still passes through every noisy sample, so the
 * final position is blended between a straight lerp and the curve. During
 * fast moves the blend shrinks so the cursor does not drift away from the
 * action.
 *
 * `interpolate` is a pure function: it returns a fresh array and never
 * mutates its inputs.
 */
export class SplineInterpolator {
  static interpolate(
    points: CursorPoint[],
    config: SplineInterpolateConfig,
    clickMask?: boolean[],
  ): CursorPoint[] {
    if (points.length < 2) return [...points];

    const segments = Math.max(2, Math.min(16, 4 + Math.round(config.intensity * 8)));
    const curve = generateCatmullRomSpline(points, segments);

    // One blended span per segment interval, matching the curve's layout, plus
    // a final anchor point. Preallocate and write by index to avoid push() in
    // the hot loop.
    const spanPointCount = (points.length - 1) * segments;
    const out: CursorPoint[] = new Array(spanPointCount + 1);
    for (let k = 0; k < spanPointCount; k++) {
      const span = Math.floor(k / segments);
      const j = k % segments;
      const t = j / segments;
      const eased = smoothstep(t);
      const p1 = points[span];
      const p2 = points[span + 1];
      const blend = SplineInterpolator.blendFactor(p1, p2, config);
      const curvePoint = curve[k];
      out[k] = {
        x: lerp(lerp(p1.x, p2.x, eased), curvePoint.x, blend),
        y: lerp(lerp(p1.y, p2.y, eased), curvePoint.y, blend),
        timestamp: curvePoint.timestamp,
      };
    }

    // Clicks stay pinned to their original sample: the last emitted point of a
    // click span snaps back to the source point instead of the blended curve.
    // clickMask is indexed by point, so the segment ending at points[span + 1]
    // checks clickMask[span + 1].
    for (let span = 0; span < points.length - 1; span++) {
      if (clickMask?.[span + 1]) out[(span + 1) * segments - 1] = { ...points[span + 1] };
    }

    out[spanPointCount] = { ...points[points.length - 1] };
    return out;
  }

  private static blendFactor(
    p1: CursorPoint,
    p2: CursorPoint,
    config: SplineInterpolateConfig,
  ): number {
    const speed = hypot(p2.x - p1.x, p2.y - p1.y) / Math.max(0.001, p2.timestamp - p1.timestamp);
    const velocityFactor = 1 - clamp(speed / 1600) * config.velocityAwareness;
    return clamp(config.intensity * velocityFactor);
  }
}