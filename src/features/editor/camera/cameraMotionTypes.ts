export type CameraTrackingMode = "smart-focus" | "follow" | "action-focus";

export interface CameraMotionConfig {
  enabled: boolean;
  mode: CameraTrackingMode;
  zoomAmount: number;       // 1.0 - 3.0
  followSpeed: number;       // 0.01 - 0.30
  safeZoneWidth: number;     // px
  safeZoneHeight: number;    // px
  clickZoomStrength: number; // zoom on click
  clickAnimDuration: number; // ms
  smoothing: number;         // 0.01 - 0.30
}

export const DEFAULT_CAMERA_MOTION_CONFIG: CameraMotionConfig = {
  enabled: true,
  mode: "smart-focus",
  zoomAmount: 1.2,
  followSpeed: 0.08,
  safeZoneWidth: 400,
  safeZoneHeight: 250,
  clickZoomStrength: 1.4,
  clickAnimDuration: 250,
  smoothing: 0.08,
};

export interface CameraMotionState {
  x: number;
  y: number;
  zoom: number;
  targetX: number;
  targetY: number;
  targetZoom: number;
  velocityX: number;
  velocityY: number;
  isAnimating: boolean;
}

export function createDefaultCameraMotionState(): CameraMotionState {
  return {
    x: 0,
    y: 0,
    zoom: 1,
    targetX: 0,
    targetY: 0,
    targetZoom: 1,
    velocityX: 0,
    velocityY: 0,
    isAnimating: false,
  };
}

export interface CameraMotionKeyframe {
  time: number;
  x: number;
  y: number;
  zoom: number;
  duration: number;
}

export type CameraCursorSample = {
  time: number;
  x: number;
  y: number;
  type: "move" | "click" | "dblclick" | "mousedown" | "mouseup";
};

export function generateCameraMotionKeyframes(
  samples: CameraCursorSample[],
  viewportW: number,
  viewportH: number,
  config: CameraMotionConfig
): CameraMotionKeyframe[] {
  if (samples.length === 0 || !config.enabled) return [];

  const keyframes: CameraMotionKeyframe[] = [];
  const sampleInterval = 0.5;
  let lastSampleTime = -Infinity;
  let lastX = 0;
  let lastY = 0;

  keyframes.push({ time: 0, x: 0, y: 0, zoom: 1, duration: 0 });

  const cx = viewportW / 2;
  const cy = viewportH / 2;

  for (const s of samples) {
    if (s.time - lastSampleTime < sampleInterval) continue;

    const sw = Math.min(config.safeZoneWidth, viewportW);
    const sh = Math.min(config.safeZoneHeight, viewportH);
    const safeLeft = cx - sw / 2;
    const safeRight = cx + sw / 2;
    const safeTop = cy - sh / 2;
    const safeBottom = cy + sh / 2;

    const inSafeZone =
      s.x >= safeLeft && s.x <= safeRight &&
      s.y >= safeTop && s.y <= safeBottom;

    let targetX: number;
    let targetY: number;
    let targetZoom: number;

    if (config.mode === "follow") {
      targetX = -(s.x - cx);
      targetY = -(s.y - cy);
      targetZoom = config.zoomAmount;
    } else if (inSafeZone) {
      targetX = lastX;
      targetY = lastY;
      targetZoom = 1;
    } else {
      const dx = s.x < safeLeft ? s.x - safeLeft : s.x > safeRight ? s.x - safeRight : 0;
      const dy = s.y < safeTop ? s.y - safeTop : s.y > safeBottom ? s.y - safeBottom : 0;
      targetX = lastX + dx;
      targetY = lastY + dy;
      targetZoom = 1 + (config.zoomAmount - 1) * 0.5;
      lastX = targetX;
      lastY = targetY;
    }

    keyframes.push({
      time: s.time,
      x: targetX,
      y: targetY,
      zoom: targetZoom,
      duration: 0.4,
    });

    lastSampleTime = s.time;
  }

  return keyframes;
}

export function evaluateCameraMotionAtTime(
  keyframes: CameraMotionKeyframe[],
  time: number
): { x: number; y: number; zoom: number } {
  if (keyframes.length === 0) return { x: 0, y: 0, zoom: 1 };
  if (keyframes.length === 1) {
    const k = keyframes[0];
    return { x: k.x, y: k.y, zoom: k.zoom };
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
  const et = t * t * (3 - 2 * t);

  return {
    x: before.x + (after.x - before.x) * et,
    y: before.y + (after.y - before.y) * et,
    zoom: before.zoom + (after.zoom - before.zoom) * et,
  };
}
