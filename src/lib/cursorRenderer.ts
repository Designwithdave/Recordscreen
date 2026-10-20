/**
 * Cursor Rendering Utilities
 *
 * Professional cursor compositing for export and preview.
 * Handles:
 *   - Real system cursor type preservation
 *   - Accurate hotspot scaling
 *   - Soft shadow
 *   - Spotlight / glow
 *   - Tracking highlight ring
 *   - Click ripple animation
 *   - Motion blur streak
 *   - Motion smoothing (lerp interpolation)
 *
 * All coordinates are in canvas pixel space.
 */

import type { CursorType, CursorSettings } from "./cursorSettings";
import {
  CURSOR_SHADOW,
  SPOTLIGHT_RADIUS_PX,
  SPOTLIGHT_OPACITY,
  CLICK_ANIMATION_DURATION,
  MOTION_SMOOTH_FACTOR,
  DEFAULT_CURSOR_SIZE_PX,
  MOTION_BLUR,
  CURSOR_HIGHLIGHT,
  computeMotionBlurProfile,
  cursorHighlightGeometry,
} from "./cursorSettings";
import { getCursorImageBitmap, getCursorImageSpec } from "./cursorImages";

export interface RenderCursorOptions {
  /** Canvas 2D context */
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
  /** Cursor X position in canvas pixels */
  x: number;
  /** Cursor Y position in canvas pixels */
  y: number;
  /** Cursor type to render */
  cursorType: CursorType;
  /** Cursor settings (scale, effects, etc.) */
  settings: CursorSettings;
  /** Base cursor size in pixels (before scaling) */
  baseSize?: number;
  /** Click animation progress (0-1), or -1 if no click */
  clickProgress?: number;
  /** Optional: the actual ImageBitmap to use (bypasses cache lookup) */
  bitmapOverride?: ImageBitmap | null;
  /**
   * Recent cursor path in canvas pixels, ascending by `t`, cursor last.
   * Required only when `settings.motionBlurEnabled` is true; ignored otherwise.
   */
  trail?: CursorTrailPoint[];
  /**
   * Size of the capture region the trail's pixels are measured in.
   *
   * Required alongside `trail`, for the same reason as `MotionBlurOptions`:
   * the streak's speed test is in %/sec and cannot be evaluated from raw pixels.
   */
  trailRegionWidthPx?: number;
  trailRegionHeightPx?: number;
}

export interface SmoothedCursorState {
  x: number;
  y: number;
  targetX: number;
  targetY: number;
}

export interface VectorCursorOptions {
  style?: "default" | "dot" | "ring" | "custom-svg";
  size?: number;
  color?: string;
  accentColor?: string;
  trail?: Array<{ x: number; y: number }>;
  trailFade?: number;
}

// ---------------------------------------------------------------------------
// Motion blur
// ---------------------------------------------------------------------------

/**
 * One recent cursor position, in canvas pixels, used to build the blur trail.
 *
 * `t` is in SECONDS and must be monotonic ascending, matching the telemetry
 * dataset's timebase so a caller can feed interpolated playback positions
 * straight in without conversion.
 *
 * Note that `CompositorFrameContext.now` is `performance.now()`, i.e.
 * milliseconds — a renderer-side caller must scale it down (`now * 0.001`)
 * before it lands here. `computeMotionBlurTrail` divides by this delta to get
 * speed, so feeding milliseconds silently makes every speed 1000x too small.
 */
export interface CursorTrailPoint {
  x: number;
  y: number;
  t: number;
}

/** A single ghost sprite in the motion-blur streak. */
export interface MotionBlurGhost {
  /** Canvas-space centre of the ghost. */
  x: number;
  y: number;
  /** Opacity in [0, 1]. */
  alpha: number;
}

export interface MotionBlurOptions {
  /** User intensity, 0–100. Defaults to `defaultCursorSettings.motionBlurStrength`. */
  strength?: number;
  /** Ghost sprite count before clamping. Defaults to `defaultCursorSettings.motionBlurSamples`. */
  sampleCount?: number;
  /**
   * Size of the capture region the trail's `x`/`y` are measured in, in the
   * same pixels.
   *
   * Required, because the speed test that decides whether to draw a streak at
   * all is only meaningful once the trail's pixels are expressed as a fraction
   * of the region. `MOTION_BLUR.minSpeed`/`maxSpeed` are %/sec precisely so
   * the tuning holds at any resolution — which is only true if the caller does
   * the conversion. Without it the trail's px/ms is compared against a %/sec
   * threshold, which on a 1920px region means a streak needs ~20 region-widths
   * per second to appear, so motion blur never draws at all.
   */
  regionWidthPx: number;
  regionHeightPx: number;
}

/**
 * Build the ghost sprites for a motion-blur streak from the cursor's recent
 * path, ordered from nearest the cursor to furthest.
 *
 * Pure and side-effect free so preview, export, and tests all derive identical
 * geometry. Ghosts are distributed by *arc length* along the path rather than
 * per-sample, so a fast flick with sparse telemetry still produces an evenly
 * spaced streak instead of one clump.
 *
 * Returns an empty array when the cursor is slow enough that a smear would read
 * as a rendering fault — see `MOTION_BLUR.minSpeed`.
 *
 * @param points  Recent path in canvas pixels, ascending by `t`, cursor last.
 *                `t` is in SECONDS, matching the telemetry dataset's timebase.
 * @param options Strength, ghost count, and the region size the trail's pixels
 *                are measured in — the latter is what lets the speed test run
 *                in %/sec rather than raw pixels.
 */
export function computeMotionBlurTrail(
  points: CursorTrailPoint[],
  options: MotionBlurOptions
): MotionBlurGhost[] {
  if (points.length < 2) return [];

  const head = points[points.length - 1];
  const prev = points[points.length - 2];
  const dt = head.t - prev.t;
  // A zero or negative delta means two samples landed in the same frame; the
  // speed is unknowable, so treat it as "not moving" rather than dividing by ~0.
  if (!(dt > 0)) return [];

  // Express the head's travel as a fraction of the region before taking the
  // magnitude, so the result is %/sec on every capture size. Converting after
  // the hypot would need a single scale factor and would be wrong for a
  // non-square region.
  const width = options.regionWidthPx;
  const height = options.regionHeightPx;
  if (!(width > 0) || !(height > 0)) return [];

  const dxPct = ((head.x - prev.x) / width) * 100;
  const dyPct = ((head.y - prev.y) / height) * 100;
  const speedPctPerSec = Math.hypot(dxPct, dyPct) / dt;

  const profile = computeMotionBlurProfile(speedPctPerSec, options.strength, options.sampleCount);
  if (!profile) return [];

  // Total path length back from the head, and the arc length the streak covers.
  const segmentLengths: number[] = [];
  let pathLength = 0;
  for (let i = points.length - 1; i > 0; i--) {
    const len = Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
    segmentLengths.push(len);
    pathLength += len;
  }
  if (pathLength <= 0) return [];

  const spanLength = pathLength * profile.spanRatio;
  const ghosts: MotionBlurGhost[] = [];

  // Walk backwards along the path, emitting a ghost every `spacing` of arc
  // length. The first ghost sits at the head so the streak appears anchored to
  // the cursor rather than detached from it.
  const spacing = spanLength / profile.ghostCount;
  let segIdx = 0;
  let consumed = 0; // arc length already walked past, within segment segIdx
  for (let g = 0; g < profile.ghostCount; g++) {
    const target = spacing * g;
    while (segIdx < segmentLengths.length && consumed + segmentLengths[segIdx] < target) {
      consumed += segmentLengths[segIdx];
      segIdx++;
    }
    if (segIdx >= segmentLengths.length) break;

    const segLen = segmentLengths[segIdx];
    const local = segLen > 0 ? (target - consumed) / segLen : 0;
    const a = points[points.length - 1 - segIdx];
    const b = points[points.length - 2 - segIdx];
    const u = profile.ghostCount > 1 ? g / (profile.ghostCount - 1) : 0;
    ghosts.push({
      x: a.x + (b.x - a.x) * local,
      y: a.y + (b.y - a.y) * local,
      alpha: profile.peakAlpha * Math.pow(1 - u, MOTION_BLUR.falloffPower),
    });
  }

  return ghosts;
}

/**
 * Any drawable cursor sprite.
 *
 * Wider than `ImageBitmap` because the live recorder holds a decoded
 * `HTMLImageElement` while the export path uses `ImageBitmap`; both are valid
 * `drawImage` sources and the ghosts must be the same artwork as the cursor.
 */
export type CursorSprite = ImageBitmap | HTMLImageElement;

/**
 * Draw the motion-blur streak behind the cursor.
 *
 * Ghosts are drawn oldest-first so the dense head of the streak composites on
 * top of its diffuse tail, and each one reuses the cursor's own sprite and
 * hotspot so the streak does not drift off the pointer tip.
 *
 * @param ghosts Output of `computeMotionBlurTrail`, nearest the cursor first
 */
export function drawMotionBlurTrail(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  bitmap: CursorSprite,
  ghosts: MotionBlurGhost[],
  hotspot: { x: number; y: number },
  size: number,
  opacityScale = 1
): void {
  if (ghosts.length === 0) return;
  ctx.save();
  // Additive-ish compositing reads as light smear rather than a stack of
  // discrete copies; `lighter` is available on both 2D context flavours.
  ctx.globalCompositeOperation = "lighter";
  for (let i = ghosts.length - 1; i >= 0; i--) {
    const ghost = ghosts[i];
    const alpha = ghost.alpha * opacityScale;
    if (alpha <= 0.004) continue; // below this the sprite is invisible but still costs a draw call
    ctx.globalAlpha = alpha;
    ctx.drawImage(
      bitmap,
      ghost.x - hotspot.x * size,
      ghost.y - hotspot.y * size,
      size,
      size
    );
  }
  ctx.restore();
}

/**
 * Draws the resolution-independent cursor used when no platform bitmap is available.
 *
 * Only meaningful for `dot` and `ring`, which are shape *choices* with no
 * artwork behind them. `custom-svg` means "the user's own cursor artwork" and
 * must be drawn from a bitmap instead — routing it here used to silently
 * substitute the stock arrow, because this function's `else` branch matched it.
 */
export function drawVectorCursor(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  x: number,
  y: number,
  options: VectorCursorOptions = {},
): void {
  const size = options.size ?? 24;
  const color = options.color ?? "#fff";
  const accent = options.accentColor ?? "#fbbf24";
  const style = options.style ?? "default";
  const trail = options.trail ?? [];
  ctx.save();
  trail.slice(-8).forEach((point, index) => {
    const alpha = Math.max(0.02, (options.trailFade ?? 0.18) * (index + 1) / Math.max(1, trail.length));
    ctx.globalAlpha = alpha;
    ctx.fillStyle = accent;
    ctx.beginPath(); ctx.arc(point.x, point.y, Math.max(2, size * 0.12), 0, Math.PI * 2); ctx.fill();
  });
  ctx.globalAlpha = 1;
  ctx.shadowColor = "rgba(0,0,0,.35)"; ctx.shadowBlur = 8; ctx.shadowOffsetY = 2;
  ctx.fillStyle = color; ctx.strokeStyle = "rgba(0,0,0,.7)"; ctx.lineWidth = Math.max(1, size * 0.07);
  ctx.beginPath();
  if (style === "dot") { ctx.arc(x, y, size * 0.35, 0, Math.PI * 2); ctx.fill(); ctx.stroke(); }
  else if (style === "ring") { ctx.arc(x, y, size * 0.45, 0, Math.PI * 2); ctx.strokeStyle = accent; ctx.lineWidth = Math.max(2, size * 0.1); ctx.stroke(); }
  else { ctx.moveTo(x, y); ctx.lineTo(x, y + size); ctx.lineTo(x + size * 0.28, y + size * 0.72); ctx.lineTo(x + size * 0.58, y + size * 0.98); ctx.lineTo(x + size * 0.72, y + size * 0.84); ctx.lineTo(x + size * 0.42, y + size * 0.58); ctx.lineTo(x + size, y + size * 0.58); ctx.closePath(); ctx.fill(); ctx.stroke(); }
  ctx.restore();
}

/**
 * Whether a cursor style should be drawn with a bitmap rather than a vector.
 *
 * `dot` and `ring` are the only styles that are genuinely shape presets. Every
 * other value — `default`, and `custom-svg`, which means "use the selected
 * cursor pack's artwork" — has a bitmap available and must go through
 * `drawCursorWithEffects` so the pack actually appears in the export.
 */
export function cursorStyleNeedsBitmap(style: string | undefined | null): boolean {
  return style !== "dot" && style !== "ring";
}

/**
 * Initialize a smoothed cursor state.
 */
export function createSmoothedCursorState(x = 0, y = 0): SmoothedCursorState {
  return { x, y, targetX: x, targetY: y };
}

/**
 * Update smoothed cursor state with a new target position.
 * Returns the smoothed position.
 */
export function updateSmoothedCursor(
  state: SmoothedCursorState,
  targetX: number,
  targetY: number,
  enabled = true,
  factor = MOTION_SMOOTH_FACTOR
): { x: number; y: number } {
  state.targetX = targetX;
  state.targetY = targetY;

  if (!enabled) {
    state.x = targetX;
    state.y = targetY;
    return { x: targetX, y: targetY };
  }

  state.x = lerp(state.x, targetX, factor);
  state.y = lerp(state.y, targetY, factor);

  return { x: state.x, y: state.y };
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/**
 * Draw a cursor with all configured effects.
 * This is the primary entry point for cursor rendering.
 */
export async function renderCursor(opts: RenderCursorOptions): Promise<void> {
  const {
    ctx,
    x,
    y,
    cursorType,
    settings,
    baseSize = DEFAULT_CURSOR_SIZE_PX,
    clickProgress = -1,
    bitmapOverride,
    trail,
  } = opts;

  if (!settings.visible) return;

  const scale = settings.scale;
  const spec = getCursorImageSpec(cursorType);
  const bitmap = bitmapOverride ?? (await getCursorImageBitmap(cursorType));
  if (!bitmap) return;

  const cursorWidth = baseSize * scale;
  const cursorHeight = baseSize * scale;

  // Hotspot in pixels relative to the top-left of the cursor image
  const hotspotX = spec.hotspotX * cursorWidth;
  const hotspotY = spec.hotspotY * cursorHeight;

  // Draw position: align hotspot with the cursor point
  const drawX = x - hotspotX;
  const drawY = y - hotspotY;

  // ── Motion blur (bottom-most layer) ─────────────────────────────────────
  // Skipped when the region size is unknown: without it the speed test cannot
  // be evaluated in %/sec, and guessing would silently disable the effect.
  const trailW = opts.trailRegionWidthPx ?? 0;
  const trailH = opts.trailRegionHeightPx ?? 0;
  if (settings.motionBlurEnabled && trail && trail.length >= 2 && trailW > 0 && trailH > 0) {
    const ghosts = computeMotionBlurTrail(trail, {
      strength: settings.motionBlurStrength,
      sampleCount: settings.motionBlurSamples,
      regionWidthPx: trailW,
      regionHeightPx: trailH,
    });
    drawMotionBlurTrail(
      ctx,
      bitmap,
      ghosts,
      { x: spec.hotspotX, y: spec.hotspotY },
      cursorWidth
    );
  }

  // ── Spotlight (drawn behind cursor) ─────────────────────────────────────
  if (settings.spotlightEnabled) {
    drawSpotlight(ctx, x, y);
  }

  // ── Click animation (drawn behind cursor) ─────────────────────────────────
  if (settings.clickAnimationEnabled && clickProgress >= 0 && clickProgress <= 1) {
    drawClickAnimation(ctx, x, y, clickProgress);
  }

  // ── Cursor image (with optional shadow) ─────────────────────────────────
  ctx.save();

  if (settings.shadowEnabled) {
    ctx.shadowColor = CURSOR_SHADOW.color;
    ctx.shadowBlur = CURSOR_SHADOW.blur;
    ctx.shadowOffsetX = CURSOR_SHADOW.offsetX;
    ctx.shadowOffsetY = CURSOR_SHADOW.offsetY;
  }

  ctx.drawImage(bitmap, drawX, drawY, cursorWidth, cursorHeight);

  ctx.restore();
}

/**
 * Draw a semi-transparent spotlight / glow behind the cursor.
 *
 * Exported so the live recording compositor draws the same glow as export —
 * the recorded canvas is the deliverable, and a visual difference between the
 * live overlay and the re-exported version reads as a bug.
 */
export function drawSpotlight(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  x: number,
  y: number
): void {
  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, SPOTLIGHT_RADIUS_PX, 0, Math.PI * 2);
  ctx.fillStyle = `rgba(255, 220, 100, ${SPOTLIGHT_OPACITY})`;
  ctx.fill();
  ctx.restore();
}

/**
 * Draw a click ripple animation.
 *
 * Exported for the same reason as `drawSpotlight`: the live compositor needs
 * the identical ripple the export path draws.
 *
 * @param progress 0 = start (small, opaque), 1 = end (large, transparent)
 */
export function drawClickAnimation(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  x: number,
  y: number,
  progress: number
): void {
  const maxRadius = 30;
  const radius = progress * maxRadius;
  const alpha = (1 - progress) * 0.6;

  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.strokeStyle = `rgba(251, 191, 36, ${alpha})`;
  ctx.lineWidth = 2;
  ctx.stroke();

  // Inner glow
  ctx.beginPath();
  ctx.arc(x, y, radius * 0.6, 0, Math.PI * 2);
  ctx.fillStyle = `rgba(251, 191, 36, ${alpha * 0.3})`;
  ctx.fill();
  ctx.restore();
}

/**
 * Draw a tracking ring around the cursor.
 *
 * The third effect in the spotlight / ripple / ring family. The spotlight fills
 * a disc and the ripple fires on click; this one follows the pointer
 * continuously, so it is the one that actually solves "you cannot see where the
 * cursor is on a busy screen".
 *
 * `drawnSizePx` is the cursor's on-screen size, so the ring scales with the
 * cursor instead of sitting at a fixed pixel size.
 */
export function drawCursorHighlight(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  x: number,
  y: number,
  drawnSizePx: number
): void {
  const { radiusPx, strokePx, glowBlurPx } = cursorHighlightGeometry(drawnSizePx);

  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, radiusPx, 0, Math.PI * 2);
  ctx.strokeStyle = `rgba(${CURSOR_HIGHLIGHT.color}, ${CURSOR_HIGHLIGHT.opacity})`;
  ctx.lineWidth = strokePx;

  // A faint outer halo so the ring still separates from a light background.
  ctx.shadowColor = `rgba(${CURSOR_HIGHLIGHT.color}, ${CURSOR_HIGHLIGHT.opacity * 0.5})`;
  ctx.shadowBlur = glowBlurPx;
  ctx.stroke();

  // Stroke again without the shadow: the first pass is the glow, this is the
  // crisp ring on top of it.
  ctx.shadowColor = "transparent";
  ctx.shadowBlur = 0;
  ctx.stroke();
  ctx.restore();
}

/**
 * Compute click animation progress from a click event.
 *
 * @param clickTime Time when click occurred (seconds)
 * @param currentTime Current video/render time (seconds)
 * @returns Progress 0-1, or -1 if animation is finished
 */
export function computeClickAnimationProgress(
  clickTime: number,
  currentTime: number
): number {
  const elapsed = currentTime - clickTime;
  if (elapsed < 0 || elapsed > CLICK_ANIMATION_DURATION) return -1;
  return elapsed / CLICK_ANIMATION_DURATION;
}

/**
 * Draw a cursor sprite with its shadow, spotlight and click animation.
 *
 * ── Hotspot units ────────────────────────────────────────────────────────────
 * `hotspotX` / `hotspotY` are **0..1 fractions of the drawn size**, the same
 * convention `getCursorImageSpec` reports and `drawMotionBlurTrail` consumes.
 * They are multiplied by the *drawn* size here, so the hotspot point stays put
 * under any scale.
 *
 * This function previously took already-multiplied hotspot pixels, which put it
 * at odds with its sibling in the same file — and the two existing call sites
 * only produced correct results because each had independently remembered to
 * pre-multiply. A caller passing the natural 0..1 fraction got a hotspot 24x
 * too small. Two functions in one module disagreeing on units is exactly the
 * kind of thing that silently ships a misplaced cursor, so the convention is
 * now uniform.
 *
 * Works against a plain DOM canvas context as well as an OffscreenCanvas one —
 * it only uses `save`/`restore`, the `shadow*` properties and `arc`/`drawImage`.
 */
export function drawCursorWithEffects(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  /**
   * Any drawable sprite.
   *
   * `ImageBitmap` is the normal case — the export path decodes ahead of time so
   * nothing blocks mid-frame. `HTMLImageElement` is accepted because the live
   * recording preview draws a cursor pack's SVG that is still decoding, and
   * `drawImage` accepts both. Widening rather than casting, because a cast here
   * would be a lie the compiler cannot check.
   */
  bitmap: ImageBitmap | HTMLImageElement,
  x: number,
  y: number,
  scale: number,
  settings: Pick<
    CursorSettings,
    "shadowEnabled" | "spotlightEnabled" | "clickAnimationEnabled" | "highlightRingEnabled"
  >,
  clickProgress = -1,
  hotspotX = 0,
  hotspotY = 0,
  baseSize = DEFAULT_CURSOR_SIZE_PX
): void {
  const cursorWidth = baseSize * scale;
  const cursorHeight = baseSize * scale;

  const drawX = x - hotspotX * cursorWidth;
  const drawY = y - hotspotY * cursorHeight;

  if (settings.spotlightEnabled) {
    drawSpotlight(ctx, x, y);
  }

  // The ring goes under the ripple so a click reads as *inside* the ring, and
  // under the cursor bitmap so the pointer never sits on top of its own stroke.
  if (settings.highlightRingEnabled) {
    drawCursorHighlight(ctx, x, y, cursorWidth);
  }

  if (settings.clickAnimationEnabled && clickProgress >= 0 && clickProgress <= 1) {
    drawClickAnimation(ctx, x, y, clickProgress);
  }

  ctx.save();
  if (settings.shadowEnabled) {
    ctx.shadowColor = CURSOR_SHADOW.color;
    ctx.shadowBlur = CURSOR_SHADOW.blur;
    ctx.shadowOffsetX = CURSOR_SHADOW.offsetX;
    ctx.shadowOffsetY = CURSOR_SHADOW.offsetY;
  }
  ctx.drawImage(bitmap, drawX, drawY, cursorWidth, cursorHeight);
  ctx.restore();
}

/**
 * Pre-render a cursor to an ImageBitmap with all effects baked in.
 * Useful for repeated rendering of the same cursor configuration.
 */
export async function prerenderCursorWithEffects(
  type: CursorType,
  scale: number,
  settings: Pick<CursorSettings, "shadowEnabled" | "spotlightEnabled">,
  baseSize = DEFAULT_CURSOR_SIZE_PX
): Promise<ImageBitmap | null> {
  const spec = getCursorImageSpec(type);
  const bitmap = await getCursorImageBitmap(type);
  if (!bitmap) return null;

  const size = baseSize * scale;
  const padding = settings.shadowEnabled ? CURSOR_SHADOW.blur + Math.abs(CURSOR_SHADOW.offsetX) + 10 : 0;
  const canvasSize = size + padding * 2;

  const canvas = document.createElement("canvas");
  canvas.width = canvasSize;
  canvas.height = canvasSize;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  const drawX = padding;
  const drawY = padding;

  ctx.save();
  if (settings.shadowEnabled) {
    ctx.shadowColor = CURSOR_SHADOW.color;
    ctx.shadowBlur = CURSOR_SHADOW.blur;
    ctx.shadowOffsetX = CURSOR_SHADOW.offsetX;
    ctx.shadowOffsetY = CURSOR_SHADOW.offsetY;
  }
  ctx.drawImage(bitmap, drawX, drawY, size, size);
  ctx.restore();

  return createImageBitmap(canvas);
}
