import type { CursorPoint } from "./motionTypes";
import { clamp } from "./mathUtils";

/** Physics knobs that drive a single pass of raw-point filtering. */
export interface CursorPhysicsConfig {
  /** Blend intensity in [0,1]; higher values produce a heavier, lazier cursor. */
  intensity: number;
  /**
   * Presentation lag budget in pixels. During quick moves the smoothed cursor
   * is allowed to trail raw input by at most this many pixels.
   */
  maxLagPixels: number;
  /**
   * Speed (px/s) at which a move is considered "fast". Fast moves reduce the
   * effective smoothing factor so the cursor keeps up with the action.
   * @default 1500
   */
  speedThreshold?: number;
  /**
   * Base exponential filter factor in [0,1]; lower = heavier cursor. When
   * omitted it is derived from `intensity` (matching the original engine).
   * @default 0.25 - clamp(intensity) * 0.17
   */
  baseFactor?: number;
  /**
   * Optional per-point click flags aligned with `points`. A click reduces the
   * allowed lag so the cursor lands precisely on its target. When omitted no
   * point is treated as a click.
   */
  clickMask?: boolean[];
}

/**
 * PathFilterEngine
 *
 * Encapsulates the velocity-aware exponential filter that was previously
 * buried inside CursorSmoothingEngine.buildPath(). It removes high-frequency
 * hand jitter by changing positions at the *original* recording timestamps
 * rather than merely interpolating more points onto the raw path.
 *
 * `filter` is a pure function: given a list of points and a physics config it
 * returns a new list — it never mutates its inputs and has no dependencies on
 * any engine instance.
 */
export class PathFilterEngine {
  static filter(points: CursorPoint[], config: CursorPhysicsConfig): CursorPoint[] {
    if (points.length < 2) return [...points];

    const intensity = clamp(config.intensity);
    const speedThreshold = config.speedThreshold ?? 1500;
    const baseFactor = config.baseFactor ?? 0.25 - intensity * 0.17;

    const filtered: CursorPoint[] = new Array(points.length);
    filtered[0] = { ...points[0] };
    const current = { x: points[0].x, y: points[0].y };

    for (let index = 1; index < points.length; index++) {
      const target = points[index];
      const previousTarget = points[index - 1];
      const dt = Math.max(1 / 240, target.timestamp - previousTarget.timestamp);

      // Squared-distance comparison. When the segment is at or past the speed
      // cap the factor saturates to 1, so we avoid sqrt (hypot) entirely; only
      // sub-cap segments need a single sqrt to recover the exact speed.
      const dx = target.x - previousTarget.x;
      const dy = target.y - previousTarget.y;
      const distSq = dx * dx + dy * dy;
      const capSq = speedThreshold * speedThreshold * dt * dt;
      const speedFactor = distSq >= capSq ? 1 : Math.sqrt(distSq) / (speedThreshold * dt);

      // Higher intensity means a smaller factor and a heavier cursor. During
      // quick moves we deliberately catch up faster so the cursor never feels
      // detached from the action.
      const frameFactor = clamp(baseFactor + speedFactor * 0.15);
      const factor = 1 - Math.pow(1 - frameFactor, dt * 60);
      current.x += (target.x - current.x) * factor;
      current.y += (target.y - current.y) * factor;

      // Clicks must stay visually anchored to their target, while ordinary
      // movement may use the configured presentation lag.
      const maxLag = config.clickMask?.[index]
        ? Math.min(config.maxLagPixels, 8)
        : config.maxLagPixels;
      const ldx = target.x - current.x;
      const ldy = target.y - current.y;
      const lagSq = ldx * ldx + ldy * ldy;
      if (lagSq > maxLag * maxLag) {
        const scale = maxLag / Math.sqrt(lagSq);
        current.x = target.x - ldx * scale;
        current.y = target.y - ldy * scale;
      }

      filtered[index] = { x: current.x, y: current.y, timestamp: target.timestamp };
    }

    return filtered;
  }
}