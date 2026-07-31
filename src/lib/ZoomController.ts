/**
 * ZoomController — real-time live zoom for the recording canvas pipeline.
 *
 * Covers 6 areas:
 *   1. Smooth zoom transitions (ease-out lerp over ~250 ms)
 *   2. Mouse-follow smart zoom (cursor as focal point, deadzone + smoothing)
 *   3. Zoom quality (imageSmoothingEnabled on every draw)
 *   4. Performance (cache base frame, debounce scroll, only re-capture when needed)
 *   5. Hotkeys + HUD (Ctrl+/-, Ctrl+0, Ctrl+Scroll, floating % indicator)
 *   6. Boundary clamping (viewport always within source, min 1x, max 5x)
 *
 * ── Mouse-follow zoom math ─────────────────────────────────────────────────
 *
 * The zoom transform maps source-space to canvas-space:
 *   canvasX = originX + (sourceX - originX) * scale
 *   canvasY = originY + (sourceY - originY) * scale
 *
 * A source pixel S that initially maps to canvas pixel C stays fixed when the
 * origin is placed at C itself:
 *   canvasX = C + (S - C) * scale
 *   At scale=1: canvasX = S (trivially, since origin doesn't matter at 1x)
 *   For any scale: when S = C (the pixel under cursor), canvasX = C always ✓
 *
 * So we set the zoom origin to the mouse cursor position in canvas pixels.
 * The smooth lerp of origin and scale in tick() produces a natural lens-feel.
 *
 * ── DPI-awareness ──────────────────────────────────────────────────────────
 *
 * All coordinates handled by this module are in **physical pixels** of the
 * captured source (matching the canvas dimensions from videoTrack.getSettings()).
 * On Windows with display scaling >100%, desktopCapturer returns physical-pixel
 * sizes. Cursor positions from `screen.getCursorScreenPoint()` are also in
 * physical coordinates. No multiplication by devicePixelRatio is needed.
 *
 * If a future renderer-side path uses CSS coordinates (e.g. DOM mousemove),
 * multiply by window.devicePixelRatio before calling any ZoomController method.
 */

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface ZoomState {
  /** Desired scale (the value the user last requested). 1.0 = 100 %. */
  targetScale: number;
  /** Animated scale that smooth-transitions toward targetScale each tick. */
  currentScale: number;
  /** Zoom-origin X in canvas pixel space (the point that stays fixed). */
  originX: number;
  /** Zoom-origin Y in canvas pixel space. */
  originY: number;
  /** Desired origin X — the origin lerps toward this each tick. */
  targetOriginX: number;
  /** Desired origin Y — the origin lerps toward this each tick. */
  targetOriginY: number;
  /** Manual pan offset X in source pixels (from drag, mouse-follow). */
  panX: number;
  /** Manual pan offset Y in source pixels. */
  panY: number;
  /** Desired pan X — smoothed each tick. */
  targetPanX: number;
  /** Desired pan Y — smoothed each tick. */
  targetPanY: number;
  /** Timestamp (performance.now) of the last zoom change; used for HUD fade. */
  lastChangeTime: number;
  /** Whether a zoom change happened this frame (consumed by HUD). */
  changed: boolean;
}

export interface ZoomControllerConfig {
  /** Minimum zoom scale (default 1.0 = 100 %). */
  minScale?: number;
  /** Maximum zoom scale (default 5.0 = 500 %). */
  maxScale?: number;
  /** Keyboard step size (default 0.10 = 10 %). */
  zoomStep?: number;
  /** Lerp factor per rAF frame for scale animation (default 0.12, ~250 ms effective). */
  transitionSpeed?: number;
  /** Lerp factor for pan smoothing (default 0.08). */
  panSmoothing?: number;
  /** Deadzone radius in px before mouse-follow pan engages (default 30). */
  deadzonePx?: number;
  /** How strongly the viewport follows the cursor into the deadzone overflow (default 0.25). */
  followStrength?: number;
  /** Scroll wheel delta multiplier (default 0.002). */
  scrollSensitivity?: number;
  /** Debounce interval in ms for scroll wheel (default 16). */
  debounceMs?: number;
}

const DEFAULT_CONFIG: Required<ZoomControllerConfig> = {
  minScale: 1.0,
  maxScale: 5.0,
  zoomStep: 0.1,
  transitionSpeed: 0.12,
  panSmoothing: 0.08,
  deadzonePx: 30,
  followStrength: 0.25,
  scrollSensitivity: 0.002,
  debounceMs: 16,
};

export class ZoomController {
  private state: ZoomState;
  private canvasW: number;
  private canvasH: number;
  private sourceW: number;
  private sourceH: number;
  private cfg: Required<ZoomControllerConfig>;

  /** Cache of the last full-frame draw for performance (area 4). */
  private cachedFrame: ImageBitmap | null = null;
  private cacheValid: boolean = false;

  /** Debounce state for scroll wheel. */
  private pendingDelta: number = 0;
  private pendingCursorX: number = 0;
  private pendingCursorY: number = 0;
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(canvasWidth: number, canvasHeight: number, config?: ZoomControllerConfig) {
    this.cfg = { ...DEFAULT_CONFIG, ...config };
    this.canvasW = canvasWidth;
    this.canvasH = canvasHeight;
    this.sourceW = canvasWidth;
    this.sourceH = canvasHeight;

    this.state = {
      targetScale: 1,
      currentScale: 1,
      originX: canvasWidth / 2,
      originY: canvasHeight / 2,
      targetOriginX: canvasWidth / 2,
      targetOriginY: canvasHeight / 2,
      panX: 0,
      panY: 0,
      targetPanX: 0,
      targetPanY: 0,
      lastChangeTime: 0,
      changed: false,
    };
  }

  // -----------------------------------------------------------------------
  // Public API — called from rAF render loop
  // -----------------------------------------------------------------------

  /**
   * Advance the animation by one frame. Call in every rAF iteration.
   * Returns true if any animation is still in progress.
   */
  tick(): boolean {
    const s = this.state;
    s.changed = false;

    // Smooth scale toward target
    const prevScale = s.currentScale;
    s.currentScale += (s.targetScale - s.currentScale) * this.cfg.transitionSpeed;
    if (Math.abs(s.targetScale - s.currentScale) < 0.0005) {
      s.currentScale = s.targetScale;
    }

    // Smooth origin toward target
    const prevOx = s.originX;
    const prevOy = s.originY;
    s.originX += (s.targetOriginX - s.originX) * this.cfg.transitionSpeed;
    s.originY += (s.targetOriginY - s.originY) * this.cfg.transitionSpeed;
    if (Math.abs(s.targetOriginX - s.originX) < 0.5) s.originX = s.targetOriginX;
    if (Math.abs(s.targetOriginY - s.originY) < 0.5) s.originY = s.targetOriginY;

    // Smooth pan
    s.panX += (s.targetPanX - s.panX) * this.cfg.panSmoothing;
    s.panY += (s.targetPanY - s.panY) * this.cfg.panSmoothing;
    if (Math.abs(s.targetPanX - s.panX) < 0.5) s.panX = s.targetPanX;
    if (Math.abs(s.targetPanY - s.panY) < 0.5) s.panY = s.targetPanY;

    this.clampViewport();

    // Detect if anything moved enough to invalidate the frame cache
    const scaleChanged = Math.abs(s.currentScale - prevScale) > 0.0005;
    const originChanged =
      Math.abs(s.originX - prevOx) > 0.5 || Math.abs(s.originY - prevOy) > 0.5;
    if (scaleChanged || originChanged) {
      this.invalidateCache();
      s.lastChangeTime = performance.now();
      s.changed = true;
    }

    const stillAnimating =
      Math.abs(s.targetScale - s.currentScale) > 0.0005 ||
      Math.abs(s.targetOriginX - s.originX) > 0.5 ||
      Math.abs(s.targetOriginY - s.originY) > 0.5 ||
      Math.abs(s.targetPanX - s.panX) > 0.5 ||
      Math.abs(s.targetPanY - s.panY) > 0.5;

    return stillAnimating;
  }

  /**
   * Apply the current zoom transform to a 2D canvas context.
   * Call before drawing the source frame.
   * Pair with restoreContext().
   */
  applyToContext(ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D): void {
    ctx.save();
    ctx.imageSmoothingEnabled = true;

    const s = this.state;
    if (s.currentScale <= 1.001) {
      // No zoom — skip expensive transforms
      return;
    }

    const ox = s.originX + s.panX;
    const oy = s.originY + s.panY;
    ctx.translate(ox, oy);
    ctx.scale(s.currentScale, s.currentScale);
    ctx.translate(-ox, -oy);
  }

  /**
   * Restore context after applyToContext().
   */
  restoreContext(ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D): void {
    ctx.restore();
  }

  // -----------------------------------------------------------------------
  // Public API — user input
  // -----------------------------------------------------------------------

  /**
   * Zoom at a specific cursor position (mouse-follow).
   * The source pixel under the cursor stays fixed through the transition.
   *
   * @param cursorX  Cursor X in canvas physical pixels.
   * @param cursorY  Cursor Y in canvas physical pixels.
   * @param delta    Raw scroll delta (positive = zoom in).
   */
  zoomAt(cursorX: number, cursorY: number, delta: number): void {
    const oldScale = this.state.targetScale;
    const newScale = this.clampScale(oldScale + delta * this.cfg.scrollSensitivity);
    if (newScale === oldScale) return;

    this.state.targetScale = newScale;
    // Set origin to cursor so the pixel under the cursor stays fixed
    this.state.targetOriginX = cursorX;
    this.state.targetOriginY = cursorY;
    this.invalidateCache();
  }

  /**
   * Step-zoom at center (keyboard: Ctrl+Plus / Ctrl+Minus).
   */
  zoomStep(direction: 1 | -1): void {
    const newScale = this.clampScale(
      this.state.targetScale + direction * this.cfg.zoomStep
    );
    if (newScale === this.state.targetScale) return;

    this.state.targetScale = newScale;
    this.state.targetOriginX = this.canvasW / 2;
    this.state.targetOriginY = this.canvasH / 2;
    this.invalidateCache();
  }

  /**
   * Reset zoom to 100 % (Ctrl+0).
   */
  reset(): void {
    this.state.targetScale = 1;
    this.state.targetOriginX = this.canvasW / 2;
    this.state.targetOriginY = this.canvasH / 2;
    this.state.targetPanX = 0;
    this.state.targetPanY = 0;
    this.invalidateCache();
  }

  /**
   * Debounced scroll handler — call from DOM wheel event.
   * Accumulates deltas and flushes every ~16 ms.
   */
  handleWheel(cursorX: number, cursorY: number, deltaY: number): void {
    this.pendingCursorX = cursorX;
    this.pendingCursorY = cursorY;
    this.pendingDelta += deltaY;

    if (this.debounceTimer != null) return;

    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null;
      if (Math.abs(this.pendingDelta) < 1) {
        this.pendingDelta = 0;
        return;
      }
      this.zoomAt(this.pendingCursorX, this.pendingCursorY, this.pendingDelta);
      this.pendingDelta = 0;
    }, this.cfg.debounceMs);
  }

  /**
   * Mouse-follow: gently pan the viewport toward the cursor when zoomed in.
   * Call on every mousemove while recording.
   */
  followMouse(canvasX: number, canvasY: number): void {
    if (this.state.targetScale <= 1.01) {
      // At 1x there is nowhere to pan — the whole source fits
      this.state.targetPanX = 0;
      this.state.targetPanY = 0;
      return;
    }

    const cx = this.canvasW / 2;
    const cy = this.canvasH / 2;
    const dx = canvasX - cx;
    const dy = canvasY - cy;
    const dist = Math.sqrt(dx * dx + dy * dy);

    if (dist < this.cfg.deadzonePx) return;

    const overflow = dist - this.cfg.deadzonePx;
    const angle = Math.atan2(dy, dx);
    const panAmount = overflow * this.cfg.followStrength;
    this.state.targetPanX += Math.cos(angle) * panAmount;
    this.state.targetPanY += Math.sin(angle) * panAmount;
    this.clampViewport();
  }

  /**
   * Manual drag-pan (click and drag when zoomed in).
   * @param dx Delta X in canvas pixels (positive = drag right → view moves right).
   * @param dy Delta Y in canvas pixels (positive = drag down → view moves down).
   */
  panBy(dx: number, dy: number): void {
    // For natural-feeling drag: moving mouse right should reveal content to the left.
    // That means the pan offset moves in the same direction as the mouse.
    // But because canvas transform is translate(ox, oy) → scale → translate(-ox, -oy),
    // increasing panX moves the visible region to the right = shows content to the left.
    // This matches the intuition: drag right → see what's on the left.
    this.state.targetPanX += dx;
    this.state.targetPanY += dy;
    this.clampViewport();
  }

  // -----------------------------------------------------------------------
  // Public API — state / lifecycle
  // -----------------------------------------------------------------------

  get scale(): number {
    return this.state.currentScale;
  }

  get displayPercent(): number {
    return Math.round(this.state.currentScale * 100);
  }

  get isZoomed(): boolean {
    return this.state.currentScale > 1.005 || this.state.targetScale > 1.005;
  }

  get lastChangeTime(): number {
    return this.state.lastChangeTime;
  }

  get changedThisFrame(): boolean {
    return this.state.changed;
  }

  /** Snapshot for IPC/external use. */
  getSnapshot(): Readonly<ZoomState> {
    return { ...this.state };
  }

  /** True if any animation or transition is still in progress. */
  get isAnimating(): boolean {
    const s = this.state;
    return (
      Math.abs(s.targetScale - s.currentScale) > 0.0005 ||
      Math.abs(s.targetOriginX - s.originX) > 0.5 ||
      Math.abs(s.targetOriginY - s.originY) > 0.5 ||
      Math.abs(s.targetPanX - s.panX) > 0.5 ||
      Math.abs(s.targetPanY - s.panY) > 0.5
    );
  }

  /** Resize all internal dimensions. Call when source/canvas dimensions change. */
  resize(canvasWidth: number, canvasHeight: number): void {
    const oldScaleX = this.state.originX / this.canvasW;
    const oldScaleY = this.state.originY / this.canvasH;

    this.canvasW = canvasWidth;
    this.canvasH = canvasHeight;
    this.sourceW = canvasWidth;
    this.sourceH = canvasHeight;

    // Keep origin at same proportional position
    this.state.originX = oldScaleX * canvasWidth;
    this.state.originY = oldScaleY * canvasHeight;
    this.state.targetOriginX = this.state.originX;
    this.state.targetOriginY = this.state.originY;

    this.invalidateCache();
    this.clampViewport();
  }

  /**
   * Call when the captured source changes (e.g., source switch).
   * Recenters the zoom viewport on the new source.
   */
  onSourceChange(): void {
    this.state.targetOriginX = this.canvasW / 2;
    this.state.targetOriginY = this.canvasH / 2;
    this.state.targetPanX = 0;
    this.state.targetPanY = 0;
    // Don't reset scale so the user's zoom level persists across sources
    this.invalidateCache();
    this.clampViewport();
  }

  // -----------------------------------------------------------------------
  // Frame cache (area 4 — performance)
  // -----------------------------------------------------------------------

  /**
   * Store a snapshot of the current full-frame canvas for reuse.
   * Call after each new full-frame draw when zoom is active.
   */
  cacheFrame(bitmap: ImageBitmap): void {
    this.cachedFrame?.close();
    this.cachedFrame = bitmap;
    this.cacheValid = true;
  }

  get cachedBitmap(): ImageBitmap | null {
    return this.cachedFrame;
  }

  get isCacheValid(): boolean {
    return this.cacheValid;
  }

  invalidateCache(): void {
    this.cacheValid = false;
  }

  /** Release resources. */
  dispose(): void {
    this.cachedFrame?.close();
    this.cachedFrame = null;
    this.cacheValid = false;
    if (this.debounceTimer != null) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
  }

  // -----------------------------------------------------------------------
  // Private helpers
  // -----------------------------------------------------------------------

  private clampScale(scale: number): number {
    return Math.max(this.cfg.minScale, Math.min(this.cfg.maxScale, scale));
  }

  private clampViewport(): void {
    const s = this.state;
    const scale = s.currentScale;

    if (scale <= 1.001) {
      s.panX = 0;
      s.panY = 0;
      s.targetPanX = 0;
      s.targetPanY = 0;
      return;
    }

    // At scale S, the visible source region has size sourceW/S × sourceH/S.
    // The origin (with pan) is the center of the visible region.
    // To keep the visible rect inside [0, sourceW] × [0, sourceH]:
    //
    //   visibleHalfW = canvasW / (2 * scale)
    //   visibleHalfH = canvasH / (2 * scale)
    //   originX + panX ∈ [visibleHalfW, sourceW - visibleHalfW]
    //   originY + panY ∈ [visibleHalfH, sourceH - visibleHalfH]

    const halfW = this.canvasW / (2 * scale);
    const halfH = this.canvasH / (2 * scale);

    const minOX = halfW;
    const maxOX = Math.max(halfW, this.sourceW - halfW);
    const minOY = halfH;
    const maxOY = Math.max(halfH, this.sourceH - halfH);

    const clamp = (val: number, min: number, max: number) =>
      Math.max(min, Math.min(max, val));

    // The effective origin is origin + pan
    const effOX = s.originX + s.panX;
    const effOY = s.originY + s.panY;

    if (effOX < minOX) s.panX += minOX - effOX;
    if (effOX > maxOX) s.panX += maxOX - effOX;
    if (effOY < minOY) s.panY += minOY - effOY;
    if (effOY > maxOY) s.panY += maxOY - effOY;

    // Also clamp targets
    s.targetPanX = clamp(s.targetPanX, minOX - s.targetOriginX, maxOX - s.targetOriginX);
    s.targetPanY = clamp(s.targetPanY, minOY - s.targetOriginY, maxOY - s.targetOriginY);

    // Final safety clamp on actual values
    s.panX = clamp(s.panX, minOX - s.originX, maxOX - s.originX);
    s.panY = clamp(s.panY, minOY - s.originY, maxOY - s.originY);
  }
}
