import {
  CameraMotionConfig,
  CameraMotionState,
  CameraMotionKeyframe,
  DEFAULT_CAMERA_MOTION_CONFIG,
  createDefaultCameraMotionState,
  evaluateCameraMotionAtTime,
  CameraTrackingMode,
} from "./cameraMotionTypes";

export type CursorSample = {
  time: number;
  x: number;
  y: number;
  type: "move" | "click" | "dblclick" | "mousedown" | "mouseup";
};

type SafeZone = {
  left: number;
  right: number;
  top: number;
  bottom: number;
};

function computeSafeZone(
  viewportW: number,
  viewportH: number,
  config: CameraMotionConfig
): SafeZone {
  const cx = viewportW / 2;
  const cy = viewportH / 2;
  const sw = Math.min(config.safeZoneWidth, viewportW);
  const sh = Math.min(config.safeZoneHeight, viewportH);
  return {
    left: cx - sw / 2,
    right: cx + sw / 2,
    top: cy - sh / 2,
    bottom: cy + sh / 2,
  };
}

function clampToViewport(
  x: number,
  y: number,
  viewportW: number,
  viewportH: number
): { x: number; y: number } {
  return {
    x: Math.max(0, Math.min(x, viewportW)),
    y: Math.max(0, Math.min(y, viewportH)),
  };
}

export class CameraMotionController {
  private state: CameraMotionState;
  private config: CameraMotionConfig;
  private samples: CursorSample[] = [];
  private viewportW = 1920;
  private viewportH = 1080;
  private lastClickTime = -Infinity;
  private clickAnimStartTime = -Infinity;
  private isClickZooming = false;
  private lastProcessedTime = -1;

  constructor(config?: Partial<CameraMotionConfig>) {
    this.config = { ...DEFAULT_CAMERA_MOTION_CONFIG, ...config };
    this.state = createDefaultCameraMotionState();
  }

  setConfig(config: Partial<CameraMotionConfig>): void {
    this.config = { ...this.config, ...config };
  }

  setViewport(w: number, h: number): void {
    this.viewportW = w;
    this.viewportH = h;
  }

  getConfig(): Readonly<CameraMotionConfig> {
    return this.config;
  }

  getState(): Readonly<CameraMotionState> {
    return this.state;
  }

  loadSamples(samples: CursorSample[]): void {
    this.samples = samples.sort((a, b) => a.time - b.time);
  }

  update(time: number, cursorX: number, cursorY: number): CameraMotionState {
    if (!this.config.enabled) {
      this.state = createDefaultCameraMotionState();
      return this.state;
    }

    const isFirstTick = this.lastProcessedTime < 0;
    const dt = isFirstTick
      ? 0.016
      : Math.min(0.05, Math.max(0.001, time - this.lastProcessedTime));
    this.lastProcessedTime = time;

    const { stiffness, damping } = this.getSpringParams();

    const target = this.computeTarget(cursorX, cursorY, time);

    if (this.config.mode === "action-focus") {
      this.handleActionFocus(cursorX, cursorY, time);
    }

    if (isFirstTick) {
      this.state.x = target.x;
      this.state.y = target.y;
      this.state.zoom = target.zoom;
      this.state.targetX = target.x;
      this.state.targetY = target.y;
      this.state.targetZoom = target.zoom;
      this.state.velocityX = 0;
      this.state.velocityY = 0;
      return this.state;
    }

    const forceX = target.x - this.state.x;
    const forceY = target.y - this.state.y;

    this.state.velocityX += forceX * stiffness;
    this.state.velocityY += forceY * stiffness;

    this.state.velocityX *= damping;
    this.state.velocityY *= damping;

    this.state.x += this.state.velocityX;
    this.state.y += this.state.velocityY;

    const clamp = Math.max(this.viewportW, this.viewportH) * 2;
    this.state.x = Math.max(-clamp, Math.min(clamp, this.state.x));
    this.state.y = Math.max(-clamp, Math.min(clamp, this.state.y));

    this.state.targetX = target.x;
    this.state.targetY = target.y;
    this.state.targetZoom = target.zoom;

    this.state.zoom += (target.zoom - this.state.zoom) * this.config.followSpeed;

    this.state.isAnimating =
      Math.abs(this.state.x - this.state.targetX) > 0.5 ||
      Math.abs(this.state.y - this.state.targetY) > 0.5 ||
      Math.abs(this.state.zoom - this.state.targetZoom) > 0.01;

    return this.state;
  }

  private getSpringParams(): { stiffness: number; damping: number } {
    const speed = this.config.followSpeed;
    return {
      stiffness: speed * 100,
      damping: 0.82 + (1 - speed) * 0.1,
    };
  }

  private computeTarget(
    cursorX: number,
    cursorY: number,
    time: number
  ): { x: number; y: number; zoom: number } {
    const mode = this.config.mode;
    const viewW = this.viewportW;
    const viewH = this.viewportH;
    const cx = viewW / 2;
    const cy = viewH / 2;

    if (mode === "follow") {
      const target = clampToViewport(cursorX, cursorY, viewW, viewH);
      return {
        x: -(target.x - cx),
        y: -(target.y - cy),
        zoom: this.config.zoomAmount,
      };
    }

    if (mode === "action-focus") {
      const target = clampToViewport(cursorX, cursorY, viewW, viewH);
      if (this.isClickZooming) {
        const elapsed = time - this.clickAnimStartTime;
        const duration = this.config.clickAnimDuration / 1000;
        const progress = Math.min(1, elapsed / duration);
        const eased = 1 - (1 - progress) * (1 - progress);
        const zoomTarget = 1 + (this.config.clickZoomStrength - 1) * eased;
        return {
          x: -(target.x - cx),
          y: -(target.y - cy),
          zoom: zoomTarget,
        };
      }
      return {
        x: -(target.x - cx),
        y: -(target.y - cy),
        zoom: 1,
      };
    }

    const safeZone = computeSafeZone(viewW, viewH, this.config);
    const clamped = clampToViewport(cursorX, cursorY, viewW, viewH);
    const inSafeZone =
      clamped.x >= safeZone.left &&
      clamped.x <= safeZone.right &&
      clamped.y >= safeZone.top &&
      clamped.y <= safeZone.bottom;

    if (inSafeZone) {
      return { x: this.state.x, y: this.state.y, zoom: 1 };
    }

    let dx = 0;
    let dy = 0;
    if (clamped.x < safeZone.left) dx = clamped.x - safeZone.left;
    else if (clamped.x > safeZone.right) dx = clamped.x - safeZone.right;
    if (clamped.y < safeZone.top) dy = clamped.y - safeZone.top;
    else if (clamped.y > safeZone.bottom) dy = clamped.y - safeZone.bottom;

    return {
      x: this.state.x + dx,
      y: this.state.y + dy,
      zoom: 1 + (this.config.zoomAmount - 1) * 0.5,
    };
  }

  private handleActionFocus(cursorX: number, cursorY: number, time: number): void {
    const wasProcessing = this.lastProcessedTime >= 0;
    for (const s of this.samples) {
      if (
        s.time > this.lastProcessedTime &&
        s.time <= time &&
        (s.type === "click" || s.type === "dblclick" || s.type === "mousedown")
      ) {
        this.isClickZooming = true;
        this.clickAnimStartTime = time;
        this.state.targetX = -(s.x - this.viewportW / 2);
        this.state.targetY = -(s.y - this.viewportH / 2);
        this.lastClickTime = time;
      }
    }

    if (this.isClickZooming) {
      const elapsed = time - this.clickAnimStartTime;
      const totalDuration = (this.config.clickAnimDuration + 400) / 1000;
      if (elapsed > totalDuration) {
        const fadeElapsed = elapsed - this.config.clickAnimDuration / 1000;
        const fadeDuration = 0.4;
        if (fadeElapsed > fadeDuration) {
          this.isClickZooming = false;
        }
      }
    }
  }

  generateKeyframes(
    samples: CursorSample[],
    viewportW: number,
    viewportH: number
  ): CameraMotionKeyframe[] {
    if (samples.length === 0) return [];

    this.setViewport(viewportW, viewportH);
    const keyframes: CameraMotionKeyframe[] = [];
    const sampleInterval = 0.5;
    let lastSampleTime = -Infinity;
    let lastX = 0;
    let lastY = 0;
    let lastZoom = 1;

    keyframes.push({
      time: 0,
      x: 0,
      y: 0,
      zoom: 1,
      duration: 0,
    });

    const cx = viewportW / 2;
    const cy = viewportH / 2;

    for (const s of samples) {
      if (s.time - lastSampleTime < sampleInterval) continue;

      const safeZone = computeSafeZone(viewportW, viewportH, this.config);
      const inSafeZone =
        s.x >= safeZone.left &&
        s.x <= safeZone.right &&
        s.y >= safeZone.top &&
        s.y <= safeZone.bottom;

      let targetX: number;
      let targetY: number;
      let targetZoom: number;

      if (this.config.mode === "follow") {
        targetX = -(s.x - cx);
        targetY = -(s.y - cy);
        targetZoom = this.config.zoomAmount;
      } else if (inSafeZone) {
        targetX = lastX;
        targetY = lastY;
        targetZoom = 1;
      } else {
        const dx = s.x < safeZone.left ? s.x - safeZone.left : s.x > safeZone.right ? s.x - safeZone.right : 0;
        const dy = s.y < safeZone.top ? s.y - safeZone.top : s.y > safeZone.bottom ? s.y - safeZone.bottom : 0;
        targetX = lastX + dx;
        targetY = lastY + dy;
        targetZoom = 1 + (this.config.zoomAmount - 1) * 0.5;
        lastX = targetX;
        lastY = targetY;
        lastZoom = targetZoom;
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

  evaluateKeyframesAtTime(
    keyframes: CameraMotionKeyframe[],
    time: number
  ): { x: number; y: number; zoom: number } {
    return evaluateCameraMotionAtTime(keyframes, time);
  }

  reset(): void {
    this.state = createDefaultCameraMotionState();
    this.lastProcessedTime = -1;
    this.isClickZooming = false;
    this.lastClickTime = -Infinity;
    this.clickAnimStartTime = -Infinity;
  }
}
