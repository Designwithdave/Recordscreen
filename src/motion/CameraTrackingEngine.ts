import type { CursorPoint } from "./motionTypes";
import { smoothstep } from "./mathUtils";

export interface CameraTrackPoint {
  x: number;
  y: number;
  timestamp: number;
}

export interface CameraTrackingConfig {
  enabled: boolean;
  smoothingStrength: number;
  safeZoneWidth: number;
  safeZoneHeight: number;
  zoomAmount: number;
  followSpeed: number;
}

export const DEFAULT_CAMERA_TRACKING_CONFIG: CameraTrackingConfig = {
  enabled: true,
  smoothingStrength: 50,
  safeZoneWidth: 400,
  safeZoneHeight: 250,
  zoomAmount: 1.2,
  followSpeed: 0.08,
};

export interface CameraTrackKeyframe {
  time: number;
  x: number;
  y: number;
  zoom: number;
}

export class CameraTrackingEngine {
  private smoothedPath: CursorPoint[] = [];
  private config: CameraTrackingConfig;

  constructor(config?: Partial<CameraTrackingConfig>) {
    this.config = { ...DEFAULT_CAMERA_TRACKING_CONFIG, ...config };
  }

  setConfig(config: Partial<CameraTrackingConfig>): void {
    this.config = { ...this.config, ...config };
  }

  loadSmoothedPath(path: CursorPoint[]): void {
    this.smoothedPath = [...path];
  }

  generateTrackKeyframes(
    viewportW: number,
    viewportH: number
  ): CameraTrackKeyframe[] {
    if (this.smoothedPath.length < 2 || !this.config.enabled) return [];

    const keyframes: CameraTrackKeyframe[] = [];
    const cx = viewportW / 2;
    const cy = viewportH / 2;
    const sw = Math.min(this.config.safeZoneWidth, viewportW);
    const sh = Math.min(this.config.safeZoneHeight, viewportH);
    const safeLeft = cx - sw / 2;
    const safeRight = cx + sw / 2;
    const safeTop = cy - sh / 2;
    const safeBottom = cy + sh / 2;

    let lastX = 0;
    let lastY = 0;
    let lastKeyframeTime = -Infinity;
    const minInterval = 0.3;

    keyframes.push({ time: 0, x: 0, y: 0, zoom: 1 });

    for (const point of this.smoothedPath) {
      const elapsed = point.timestamp - lastKeyframeTime;
      if (elapsed < minInterval) continue;

      const inSafeZone =
        point.x >= safeLeft &&
        point.x <= safeRight &&
        point.y >= safeTop &&
        point.y <= safeBottom;

      let targetX: number;
      let targetY: number;
      let targetZoom: number;

      if (inSafeZone) {
        targetX = lastX;
        targetY = lastY;
        targetZoom = 1;
      } else {
        const dx =
          point.x < safeLeft
            ? point.x - safeLeft
            : point.x > safeRight
              ? point.x - safeRight
              : 0;
        const dy =
          point.y < safeTop
            ? point.y - safeTop
            : point.y > safeBottom
              ? point.y - safeBottom
              : 0;
        targetX = lastX + dx;
        targetY = lastY + dy;
        targetZoom = 1 + (this.config.zoomAmount - 1) * 0.5;
        lastX = targetX;
        lastY = targetY;
      }

      keyframes.push({
        time: point.timestamp,
        x: targetX,
        y: targetY,
        zoom: targetZoom,
      });
      lastKeyframeTime = point.timestamp;
    }

    return keyframes;
  }

  evaluateAtTime(
    keyframes: CameraTrackKeyframe[],
    time: number
  ): { x: number; y: number; zoom: number } {
    if (keyframes.length === 0) return { x: 0, y: 0, zoom: 1 };
    if (keyframes.length === 1) {
      return { x: keyframes[0].x, y: keyframes[0].y, zoom: keyframes[0].zoom };
    }
    if (time <= keyframes[0].time) {
      return { x: keyframes[0].x, y: keyframes[0].y, zoom: keyframes[0].zoom };
    }

    let beforeIdx = 0;
    for (let i = 0; i < keyframes.length; i++) {
      if (keyframes[i].time <= time) beforeIdx = i;
      else break;
    }
    const afterIdx = beforeIdx + 1;

    const before = keyframes[beforeIdx];

    if (afterIdx >= keyframes.length) {
      return { x: before.x, y: before.y, zoom: before.zoom };
    }

    const after = keyframes[afterIdx];
    const span = after.time - before.time;

    if (span <= 0) {
      return { x: after.x, y: after.y, zoom: after.zoom };
    }

    const t = (time - before.time) / span;
    const et = smoothstep(t);

    return {
      x: before.x + (after.x - before.x) * et,
      y: before.y + (after.y - before.y) * et,
      zoom: before.zoom + (after.zoom - before.zoom) * et,
    };
  }
}
