export type ZoomPoint = {
  x: number;
  y: number;
};

export type ZoomViewport = {
  x: number;
  y: number;
  width: number;
  height: number;
  scale: number;
};

export type ZoomControllerOptions = {
  sourceWidth: number;
  sourceHeight: number;
  minScale?: number;
  maxScale?: number;
  step?: number;
  animationMs?: number;
  followDeadzonePx?: number;
  followStrength?: number;
  smoothing?: number;
  hudRoot?: HTMLElement;
  onChange?: (viewport: ZoomViewport) => void;
};

const DEFAULT_MIN_SCALE = 1;
const DEFAULT_MAX_SCALE = 4;
const DEFAULT_STEP = 0.1;
const DEFAULT_ANIMATION_MS = 250;
const DEFAULT_DEADZONE_PX = 72;
const DEFAULT_FOLLOW_STRENGTH = 0.18;
const DEFAULT_SMOOTHING = 0.2;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function easeOutCubic(t: number): number {
  return 1 - Math.pow(1 - t, 3);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function now(): number {
  return typeof performance !== "undefined" ? performance.now() : Date.now();
}

export class ZoomController {
  private sourceWidth: number;
  private sourceHeight: number;
  private minScale: number;
  private maxScale: number;
  private step: number;
  private animationMs: number;
  private followDeadzonePx: number;
  private followStrength: number;
  private smoothing: number;
  private onChange?: (viewport: ZoomViewport) => void;

  private scale = 1;
  private targetScale = 1;
  private startScale = 1;
  private offset = { x: 0, y: 0 };
  private targetOffset = { x: 0, y: 0 };
  private startOffset = { x: 0, y: 0 };
  private animationStart = 0;
  private raf: number | null = null;
  private lastInputAt = 0;
  private pointer = { x: 0, y: 0 };
  private hud: HTMLDivElement | null = null;
  private hudTimer: number | null = null;
  private dragStart: { pointer: ZoomPoint; offset: ZoomPoint } | null = null;

  constructor(options: ZoomControllerOptions) {
    this.sourceWidth = Math.max(1, options.sourceWidth);
    this.sourceHeight = Math.max(1, options.sourceHeight);
    this.minScale = options.minScale ?? DEFAULT_MIN_SCALE;
    this.maxScale = options.maxScale ?? DEFAULT_MAX_SCALE;
    this.step = options.step ?? DEFAULT_STEP;
    this.animationMs = options.animationMs ?? DEFAULT_ANIMATION_MS;
    this.followDeadzonePx = options.followDeadzonePx ?? DEFAULT_DEADZONE_PX;
    this.followStrength = options.followStrength ?? DEFAULT_FOLLOW_STRENGTH;
    this.smoothing = options.smoothing ?? DEFAULT_SMOOTHING;
    this.onChange = options.onChange;

    if (options.hudRoot) {
      this.createHud(options.hudRoot);
    }
  }

  destroy(): void {
    if (this.raf !== null) cancelAnimationFrame(this.raf);
    if (this.hudTimer !== null) window.clearTimeout(this.hudTimer);
    this.hud?.remove();
    this.raf = null;
    this.hud = null;
  }

  setSourceSize(width: number, height: number): void {
    this.sourceWidth = Math.max(1, width);
    this.sourceHeight = Math.max(1, height);
    this.clampOffsets();
    this.emit();
  }

  handleWheel(event: WheelEvent, toPhysicalPoint: (event: WheelEvent) => ZoomPoint): boolean {
    if (!event.ctrlKey) return false;
    event.preventDefault();

    const timestamp = now();
    if (timestamp - this.lastInputAt < 16) return true;
    this.lastInputAt = timestamp;

    const point = toPhysicalPoint(event);
    const direction = event.deltaY < 0 ? 1 : -1;
    this.zoomBy(direction * this.step, point);
    return true;
  }

  handleKeyDown(event: KeyboardEvent, focusPoint?: ZoomPoint): boolean {
    if (!event.ctrlKey) return false;

    const point = focusPoint ?? this.pointer ?? {
      x: this.sourceWidth / 2,
      y: this.sourceHeight / 2,
    };

    if (event.key === "+" || event.key === "=") {
      event.preventDefault();
      this.zoomBy(this.step, point);
      return true;
    }

    if (event.key === "-" || event.key === "_") {
      event.preventDefault();
      this.zoomBy(-this.step, point);
      return true;
    }

    if (event.key === "0") {
      event.preventDefault();
      this.reset(point);
      return true;
    }

    return false;
  }

  pointerMove(point: ZoomPoint): void {
    this.pointer = this.clampPoint(point);
    if (this.dragStart) {
      this.targetOffset = this.clampOffset({
        x: this.dragStart.offset.x - (this.pointer.x - this.dragStart.pointer.x),
        y: this.dragStart.offset.y - (this.pointer.y - this.dragStart.pointer.y),
      });
      this.ensureAnimating();
      return;
    }

    if (this.targetScale <= 1) return;

    const viewport = this.getViewport();
    const center = {
      x: viewport.x + viewport.width / 2,
      y: viewport.y + viewport.height / 2,
    };
    const dx = this.pointer.x - center.x;
    const dy = this.pointer.y - center.y;
    const distance = Math.hypot(dx, dy);
    if (distance <= this.followDeadzonePx) return;

    const excess = (distance - this.followDeadzonePx) / distance;
    this.targetOffset = this.clampOffset({
      x: this.targetOffset.x + dx * excess * this.followStrength,
      y: this.targetOffset.y + dy * excess * this.followStrength,
    });
    this.ensureAnimating();
  }

  startDrag(point: ZoomPoint): void {
    if (this.targetScale <= 1) return;
    this.dragStart = {
      pointer: this.clampPoint(point),
      offset: { ...this.targetOffset },
    };
  }

  endDrag(): void {
    this.dragStart = null;
  }

  zoomBy(delta: number, focalPoint: ZoomPoint): void {
    this.zoomTo(this.targetScale + delta, focalPoint);
  }

  zoomTo(nextScale: number, focalPoint: ZoomPoint): void {
    const clampedScale = clamp(nextScale, this.minScale, this.maxScale);
    const point = this.clampPoint(focalPoint);
    const previousScale = this.targetScale;
    const previousOffset = { ...this.targetOffset };

    this.startScale = this.scale;
    this.startOffset = { ...this.offset };
    this.targetScale = clampedScale;

    if (clampedScale <= 1) {
      this.targetOffset = { x: 0, y: 0 };
    } else {
      const ratio = clampedScale / Math.max(previousScale, 0.0001);
      this.targetOffset = this.clampOffset({
        x: point.x - (point.x - previousOffset.x) / ratio,
        y: point.y - (point.y - previousOffset.y) / ratio,
      });
    }

    this.animationStart = now();
    this.showHud();
    this.ensureAnimating();
  }

  reset(focalPoint?: ZoomPoint): void {
    this.zoomTo(1, focalPoint ?? this.pointer);
  }

  update(timestamp = now()): ZoomViewport {
    const t = clamp((timestamp - this.animationStart) / this.animationMs, 0, 1);
    const eased = easeOutCubic(t);
    this.scale = lerp(this.startScale, this.targetScale, eased);
    this.offset = this.clampOffset({
      x: lerp(this.startOffset.x, this.targetOffset.x, eased),
      y: lerp(this.startOffset.y, this.targetOffset.y, eased),
    });

    if (t >= 1) {
      this.scale = this.targetScale;
      this.offset.x = lerp(this.offset.x, this.targetOffset.x, this.smoothing);
      this.offset.y = lerp(this.offset.y, this.targetOffset.y, this.smoothing);
      this.offset = this.clampOffset(this.offset);
    }

    const viewport = this.getViewport();
    this.onChange?.(viewport);
    return viewport;
  }

  getViewport(): ZoomViewport {
    const scale = Math.max(this.minScale, this.scale);
    const width = this.sourceWidth / scale;
    const height = this.sourceHeight / scale;
    const maxX = Math.max(0, this.sourceWidth - width);
    const maxY = Math.max(0, this.sourceHeight - height);
    return {
      x: clamp(this.offset.x, 0, maxX),
      y: clamp(this.offset.y, 0, maxY),
      width,
      height,
      scale,
    };
  }

  drawFrame(
    ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
    source: CanvasImageSource,
    destinationWidth = ctx.canvas.width,
    destinationHeight = ctx.canvas.height
  ): void {
    const viewport = this.update();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.clearRect(0, 0, destinationWidth, destinationHeight);
    ctx.drawImage(
      source,
      viewport.x,
      viewport.y,
      viewport.width,
      viewport.height,
      0,
      0,
      destinationWidth,
      destinationHeight
    );
  }

  private ensureAnimating(): void {
    if (this.raf !== null) return;
    const tick = (timestamp: number) => {
      this.update(timestamp);
      const stillAnimating =
        Math.abs(this.scale - this.targetScale) > 0.0005 ||
        Math.abs(this.offset.x - this.targetOffset.x) > 0.25 ||
        Math.abs(this.offset.y - this.targetOffset.y) > 0.25;
      this.raf = stillAnimating ? requestAnimationFrame(tick) : null;
    };
    this.raf = requestAnimationFrame(tick);
  }

  private clampPoint(point: ZoomPoint): ZoomPoint {
    return {
      x: clamp(point.x, 0, this.sourceWidth),
      y: clamp(point.y, 0, this.sourceHeight),
    };
  }

  private clampOffset(offset: ZoomPoint): ZoomPoint {
    const scale = Math.max(this.targetScale, this.scale, 1);
    const width = this.sourceWidth / scale;
    const height = this.sourceHeight / scale;
    return {
      x: clamp(offset.x, 0, Math.max(0, this.sourceWidth - width)),
      y: clamp(offset.y, 0, Math.max(0, this.sourceHeight - height)),
    };
  }

  private clampOffsets(): void {
    this.offset = this.clampOffset(this.offset);
    this.targetOffset = this.clampOffset(this.targetOffset);
  }

  private emit(): void {
    this.onChange?.(this.getViewport());
  }

  private createHud(root: HTMLElement): void {
    const hud = document.createElement("div");
    hud.style.position = "absolute";
    hud.style.top = "16px";
    hud.style.left = "50%";
    hud.style.transform = "translateX(-50%)";
    hud.style.padding = "6px 10px";
    hud.style.borderRadius = "8px";
    hud.style.background = "rgba(12, 14, 18, 0.78)";
    hud.style.border = "1px solid rgba(255, 255, 255, 0.14)";
    hud.style.color = "white";
    hud.style.font = "600 12px/1 system-ui, sans-serif";
    hud.style.pointerEvents = "none";
    hud.style.opacity = "0";
    hud.style.transition = "opacity 160ms ease-out";
    hud.style.zIndex = "40";
    root.appendChild(hud);
    this.hud = hud;
  }

  private showHud(): void {
    if (!this.hud) return;
    this.hud.textContent = `${Math.round(this.targetScale * 100)}%`;
    this.hud.style.opacity = "1";
    if (this.hudTimer !== null) window.clearTimeout(this.hudTimer);
    this.hudTimer = window.setTimeout(() => {
      if (this.hud) this.hud.style.opacity = "0";
    }, 1000);
  }
}
