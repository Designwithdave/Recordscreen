/**
 * renderEngine.ts
 *
 * Unified rendering engine for both preview and export video pipelines.
 * Replaces the duplicated rendering logic in:
 *   - src/export-engine/frameRenderer.ts
 *   - src/lib/videoExportCompositor.ts
 *
 * Architecture:
 *   Timeline → RenderEngine.renderFrame(time) → Canvas (preview or export)
 *   Both paths produce the same visual output.
 *
 * Effect order (preserved exactly):
 *   Background → Shader → Card Shadow → Zoomed Video → Transform →
 *   Effects (blur/brightness/contrast/saturation) →
 *   Camera Overlay → Cursor → Glass → Vignette →
 *   Presentations → Final Composite
 */

import {
  interpolateReplayAtTime,
  type CursorReplayEvent,
} from "./cursorReplay";
import { evaluateZoomAtTime, type ZoomKeyframe } from "./zoomKeyframes";
import {
  evaluateCameraAtTime,
  cameraPxRect,
  type CameraKeyframe,
} from "./cameraKeyframes";
import {
  evaluateCameraMotionAtTime,
  type CameraMotionKeyframe,
} from "../features/editor/camera/cameraMotionTypes";
import {
  createCanvasBackgroundFill,
  getSceneCardShadow,
  type SceneBackgroundFill,
  type ShaderConfig,
  type BackgroundMode,
  type BackgroundEffects,
  type GlassLayerConfig,
} from "./editorScene";
import type { CursorSettings, CursorType } from "./cursorSettings";
import { getCursorImageSpec } from "./cursorImages";
import { drawCursorWithEffects, computeClickAnimationProgress } from "./cursorRenderer";
import {
  compositePresentationObjects } from "../presentation/export/compositor";
import type { PresentationObject } from "../presentation/types";
import {
  renderShaderToBitmap,
  type ShaderSnapshotOptions,
} from "./shaderSnapshot";
// ─────────────────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────────────────

export type RenderContext =
  | CanvasRenderingContext2D
  | OffscreenCanvasRenderingContext2D;

export type Rect = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export type PathShape = "rounded" | "circle";

export interface RenderFrameImageSource {
  image: CanvasImageSource;
  width: number;
  height: number;
}

export interface ShaderFrameProvider {
  /**
   * Returns a pre-rendered shader background frame (ImageBitmap) for the given
   * export time in seconds. The caller (export engine or worker) is responsible
   * for rendering the shader at the correct time using the unified shader config.
   */
  getFrame(time: number): ImageBitmap | null;
  /** Release resources held by the provider. */
  dispose(): void;
}

/**
 * Static provider wrapping a single pre-rendered ImageBitmap.
 * Used for the simple case (web export path or fallback).
 */
export class StaticShaderProvider implements ShaderFrameProvider {
  constructor(private bitmap: ImageBitmap | null) {}
  getFrame(_time: number): ImageBitmap | null {
    return this.bitmap;
  }
  dispose(): void {
    this.bitmap?.close();
    this.bitmap = null;
  }
}

export interface RenderEngineState {
  width: number;
  height: number;
  cursorEvents: CursorReplayEvent[];
  zoomKeyframes: ZoomKeyframe[];
  cursorSizeFraction: number;
  showClickRipple: boolean;
  scenePaddingPx: number;
  backgroundFill: SceneBackgroundFill;
  backgroundMode?: BackgroundMode;
  shaderConfig?: ShaderConfig;
  /** Per-frame shader provider for animated backgrounds during export. */
  shaderProvider?: ShaderFrameProvider | null;
  /** Legacy static shader background. Prefer shaderProvider for animated export. */
  shaderBackgroundImage?: ImageBitmap | null;
  /** Background visual effects (blur, brightness, contrast, saturation). */
  backgroundEffects?: BackgroundEffects;
  shadowStrength: number;
  borderRadius: number;
  cameraShape: "circle" | "rounded";
  includeCamera: boolean;
  cameraKeyframes: CameraKeyframe[];
  cameraStartTime: number;
  cameraEndTime: number;
  cursorSettings?: CursorSettings;
  cursorPackId?: string | null;
  cursorBitmapCache?: Map<string, ImageBitmap>;
  packCursorBitmapCache?: Map<string, ImageBitmap>;
  cameraMotionKeyframes?: CameraMotionKeyframe[];
  /** Glass layer config (backdrop-filter simulation for canvas). */
  glass?: GlassLayerConfig;
  /** Presentation objects to composite over the video. */
  presentationObjects?: PresentationObject[];
}

export interface RenderFrameArgs {
  ctx: RenderContext;
  time: number;
  prevTime: number;
  state: RenderEngineState;
  screenFrame: RenderFrameImageSource;
  cameraFrame?: RenderFrameImageSource | HTMLVideoElement | null;
  cursorBitmap: ImageBitmap | null;
  staticLayer?: CanvasImageSource | null;
  cursorSearchHint?: { idx: number };
}

// ─────────────────────────────────────────────────────────────────────────────
// Caching (path, shadow, background fill)
// ─────────────────────────────────────────────────────────────────────────────

const MAX_PATH_CACHE_SIZE = 128;
const pathCache = new Map<string, Path2D>();
const shadowCache = new Map<number, ReturnType<typeof getSceneCardShadow>>();
const backgroundFillCache = new WeakMap<
  RenderContext,
  { key: string; fillStyle: string | CanvasGradient }
>();

function cacheKeyForRect(shape: PathShape, rect: Rect, radius: number): string {
  return [
    shape,
    rect.x.toFixed(2),
    rect.y.toFixed(2),
    rect.width.toFixed(2),
    rect.height.toFixed(2),
    radius.toFixed(2),
  ].join(":");
}

function rememberPath(key: string, path: Path2D): Path2D {
  if (pathCache.size >= MAX_PATH_CACHE_SIZE) {
    const firstKey = pathCache.keys().next().value;
    if (firstKey) pathCache.delete(firstKey);
  }
  pathCache.set(key, path);
  return path;
}

// ─────────────────────────────────────────────────────────────────────────────
// Geometry helpers
// ─────────────────────────────────────────────────────────────────────────────

export function insetRect(rect: Rect, inset: number): Rect {
  return {
    x: rect.x + inset,
    y: rect.y + inset,
    width: Math.max(1, rect.width - inset * 2),
    height: Math.max(1, rect.height - inset * 2),
  };
}

export function offsetRect(rect: Rect, offsetX: number, offsetY: number): Rect {
  return {
    x: rect.x + offsetX,
    y: rect.y + offsetY,
    width: rect.width,
    height: rect.height,
  };
}

export function fitContainRect(
  sourceWidth: number,
  sourceHeight: number,
  bounds: Rect
): Rect {
  const safeSourceWidth = sourceWidth > 0 ? sourceWidth : bounds.width;
  const safeSourceHeight = sourceHeight > 0 ? sourceHeight : bounds.height;
  const scale = Math.min(
    bounds.width / safeSourceWidth,
    bounds.height / safeSourceHeight
  );
  const width = safeSourceWidth * scale;
  const height = safeSourceHeight * scale;
  return {
    x: bounds.x + (bounds.width - width) / 2,
    y: bounds.y + (bounds.height - height) / 2,
    width,
    height,
  };
}

export function clampRadius(radius: number, rect: Rect): number {
  return Math.max(0, Math.min(radius, rect.width / 2, rect.height / 2));
}

function appendRoundedRectPath(
  path: Path2D,
  x: number, y: number,
  width: number, height: number,
  radius: number
): void {
  const safeRadius = Math.max(0, Math.min(radius, width / 2, height / 2));
  path.moveTo(x + safeRadius, y);
  path.lineTo(x + width - safeRadius, y);
  path.quadraticCurveTo(x + width, y, x + width, y + safeRadius);
  path.lineTo(x + width, y + height - safeRadius);
  path.quadraticCurveTo(x + width, y + height, x + width - safeRadius, y + height);
  path.lineTo(x + safeRadius, y + height);
  path.quadraticCurveTo(x, y + height, x, y + height - safeRadius);
  path.lineTo(x, y + safeRadius);
  path.quadraticCurveTo(x, y, x + safeRadius, y);
}

function getRoundedRectPath(rect: Rect, radius: number): Path2D {
  const key = cacheKeyForRect("rounded", rect, radius);
  const cached = pathCache.get(key);
  if (cached) return cached;
  const path = new Path2D();
  appendRoundedRectPath(path, rect.x, rect.y, rect.width, rect.height, radius);
  path.closePath();
  return rememberPath(key, path);
}

function getCirclePath(rect: Rect): Path2D {
  const key = cacheKeyForRect("circle", rect, rect.width / 2);
  const cached = pathCache.get(key);
  if (cached) return cached;
  const path = new Path2D();
  path.arc(
    rect.x + rect.width / 2, rect.y + rect.height / 2,
    rect.width / 2, 0, Math.PI * 2
  );
  path.closePath();
  return rememberPath(key, path);
}

function getCameraPath(
  shape: "circle" | "rounded",
  rect: Rect,
  radius: number
): Path2D {
  return shape === "circle"
    ? getCirclePath(rect)
    : getRoundedRectPath(rect, radius);
}

// ─────────────────────────────────────────────────────────────────────────────
// Background fill
// ─────────────────────────────────────────────────────────────────────────────

function getBackgroundFillStyle(
  ctx: RenderContext,
  state: RenderEngineState
): string | CanvasGradient {
  if (state.backgroundFill.kind === "solid") {
    return state.backgroundFill.color;
  }
  const key = JSON.stringify({
    width: state.width,
    height: state.height,
    fill: state.backgroundFill,
  });
  const cached = backgroundFillCache.get(ctx);
  if (cached?.key === key) return cached.fillStyle;
  const fillStyle = createCanvasBackgroundFill(
    ctx, state.width, state.height, state.backgroundFill
  );
  backgroundFillCache.set(ctx, { key, fillStyle });
  return fillStyle;
}

// ─────────────────────────────────────────────────────────────────────────────
// Cached shadow
// ─────────────────────────────────────────────────────────────────────────────

function getCachedSceneCardShadow(
  shadowStrength: number
): ReturnType<typeof getSceneCardShadow> {
  const cached = shadowCache.get(shadowStrength);
  if (cached) return cached;
  const shadow = getSceneCardShadow(shadowStrength);
  shadowCache.set(shadowStrength, shadow);
  return shadow;
}

// ─────────────────────────────────────────────────────────────────────────────
// Rendering stages (each is a layer in the composite)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Stage 1: Scene background (solid, gradient, or shader).
 */
function drawSceneBackground(
  ctx: RenderContext,
  state: RenderEngineState,
  time: number
): void {
  ctx.save();

  if (state.backgroundMode === "shader") {
    // Try per-frame animated shader first (for export)
    if (state.shaderProvider) {
      const shaderFrame = state.shaderProvider.getFrame(time);
      if (shaderFrame) {
        ctx.drawImage(shaderFrame, 0, 0, state.width, state.height);
        ctx.restore();
        return;
      }
    }
    // Fallback to static shader bitmap
    if (state.shaderBackgroundImage) {
      ctx.drawImage(state.shaderBackgroundImage, 0, 0, state.width, state.height);
      ctx.restore();
      return;
    }
  }

  // Solid or gradient fill
  ctx.fillStyle = getBackgroundFillStyle(ctx, state);
  ctx.fillRect(0, 0, state.width, state.height);

  ctx.restore();
}

/**
 * Stage 2: Apply CSS-equivalent background effects (blur, brightness, etc.)
 * using Canvas2D filter property when available.
 */
function applyBackgroundEffects(
  ctx: RenderContext,
  effects: BackgroundEffects | undefined
): void {
  if (!effects) return;
  const filters: string[] = [];
  if (effects.blur > 0) filters.push(`blur(${effects.blur}px)`);
  if (effects.brightness !== 100) filters.push(`brightness(${effects.brightness}%)`);
  if (effects.contrast !== 100) filters.push(`contrast(${effects.contrast}%)`);
  if (effects.saturation !== 100) filters.push(`saturate(${effects.saturation}%)`);
  if (filters.length > 0) {
    ctx.filter = filters.join(" ");
  }
}

function resetFilter(ctx: RenderContext): void {
  ctx.filter = "none";
}

/**
 * Stage 3: Card shadow.
 */
function drawCardShadow(
  ctx: RenderContext,
  rect: Rect,
  radius: number,
  shadowStrength: number
): void {
  const shadow = getCachedSceneCardShadow(shadowStrength);
  if (shadow.previewBoxShadow === "none") return;
  ctx.save();
  ctx.shadowColor = shadow.color;
  ctx.shadowBlur = shadow.blur;
  ctx.shadowOffsetX = shadow.offsetX;
  ctx.shadowOffsetY = shadow.offsetY;
  ctx.fillStyle = "rgba(0,0,0,0.001)";
  ctx.fill(getRoundedRectPath(rect, radius));
  ctx.restore();
}

/**
 * Stage 4: Zoomed screen video layer.
 */
function drawZoomedScreenLayer(
  ctx: RenderContext,
  source: RenderFrameImageSource | HTMLVideoElement,
  zoomKeyframes: ZoomKeyframe[],
  videoTime: number,
  cardRect: Rect,
  radius: number,
  cameraMotionKeyframes?: CameraMotionKeyframe[]
): void {
  const zoom = evaluateZoomAtTime(zoomKeyframes, videoTime);
  const originXpx = cardRect.x + (zoom.originX / 100) * cardRect.width;
  const originYpx = cardRect.y + (zoom.originY / 100) * cardRect.height;

  const motion = cameraMotionKeyframes
    ? evaluateCameraMotionAtTime(cameraMotionKeyframes, videoTime)
    : { x: 0, y: 0, zoom: 1 };

  const cx = cardRect.x + cardRect.width / 2;
  const cy = cardRect.y + cardRect.height / 2;

  ctx.save();
  ctx.clip(getRoundedRectPath(cardRect, radius));

  // Camera motion (pan + zoom centered on card)
  ctx.translate(cx + motion.x, cy + motion.y);
  ctx.scale(motion.zoom, motion.zoom);
  ctx.translate(-cx, -cy);

  // Click-zoom (origin-based inside camera motion)
  ctx.translate(originXpx, originYpx);
  ctx.scale(zoom.scale, zoom.scale);
  ctx.translate(-originXpx, -originYpx);

  const img: CanvasImageSource =
    typeof HTMLVideoElement !== "undefined" && source instanceof HTMLVideoElement
      ? source
      : (source as RenderFrameImageSource).image;
  ctx.drawImage(img, cardRect.x, cardRect.y, cardRect.width, cardRect.height);
  ctx.restore();
}

/**
 * Stage 5: Camera (webcam) overlay.
 */
function drawCameraLayer(
  ctx: RenderContext,
  state: RenderEngineState,
  videoTime: number,
  cardRect: Rect,
  cameraFrame: RenderFrameImageSource | HTMLVideoElement | null | undefined
): void {
  if (
    !state.includeCamera ||
    !cameraFrame ||
    state.cameraKeyframes.length <= 0 ||
    videoTime < state.cameraStartTime ||
    videoTime > state.cameraEndTime
  ) {
    return;
  }

  const camState = evaluateCameraAtTime(state.cameraKeyframes, videoTime);
  if (!camState.visible) return;

  const localRect = cameraPxRect(camState, cardRect.width, cardRect.height);
  const rect = offsetRect(localRect, cardRect.x, cardRect.y);
  const cameraRadius =
    state.cameraShape === "circle" ? rect.width / 2 : rect.width * 0.12;
  const cameraPath = getCameraPath(state.cameraShape, rect, cameraRadius);

  // Drop shadow
  ctx.save();
  ctx.shadowColor = "rgba(0, 0, 0, 0.28)";
  ctx.shadowBlur = Math.max(10, rect.width * 0.12);
  ctx.shadowOffsetY = Math.max(4, rect.width * 0.05);
  ctx.fillStyle = "rgba(0,0,0,0.001)";
  ctx.fill(cameraPath);
  ctx.restore();

  // Camera video (mirrored)
  ctx.save();
  ctx.clip(cameraPath);
  ctx.translate(rect.x + rect.width / 2, rect.y + rect.height / 2);
  ctx.scale(-1, 1);
  ctx.translate(-(rect.x + rect.width / 2), -(rect.y + rect.height / 2));

  if (
    typeof HTMLVideoElement !== "undefined" &&
    cameraFrame instanceof HTMLVideoElement
  ) {
    if (cameraFrame.readyState >= 2) {
      ctx.drawImage(cameraFrame, rect.x, rect.y, rect.width, rect.height);
    }
  } else {
    ctx.drawImage((cameraFrame as RenderFrameImageSource).image, rect.x, rect.y, rect.width, rect.height);
  }
  ctx.restore();

  // Border stroke
  ctx.save();
  ctx.strokeStyle = "rgba(255,255,255,0.22)";
  ctx.lineWidth = Math.max(1, state.width * 0.002);
  ctx.stroke(cameraPath);
  ctx.restore();
}

/**
 * Stage 6: Custom cursor rendering.
 */
function drawCursorWithState(
  ctx: RenderContext,
  state: RenderEngineState,
  videoTime: number,
  prevTime: number,
  cardRect: Rect,
  cursorBitmap: ImageBitmap | null,
  cursorSearchHint?: { idx: number }
): void {
  const cursorState = interpolateReplayAtTime(
    state.cursorEvents, videoTime, prevTime, cursorSearchHint
  );
  const cursorXpx = cardRect.x + (cursorState.x / 100) * cardRect.width;
  const cursorYpx = cardRect.y + (cursorState.y / 100) * cardRect.height;

  const cursorSettings = state.cursorSettings;
  const effectiveScale = cursorSettings?.scale ?? state.cursorSizeFraction / 0.025;
  const isVisible = cursorSettings?.visible ?? true;

  if (!isVisible) return;

  const cursorType: CursorType = (cursorState.cursorType as CursorType) ?? "default";
  const packCache = state.packCursorBitmapCache;
  const cache = state.cursorBitmapCache;
  const packId = state.cursorPackId;

  let bitmap = cursorBitmap ?? null;
  if (!bitmap && packCache && packId) {
    bitmap = packCache.get(`${packId}:${cursorType}`)
      ?? packCache.get(`${packId}:default`)
      ?? null;
  }
  if (!bitmap && cache) {
    bitmap = cache.get(cursorType) ?? cache.get("default") ?? null;
  }

  const spec = getCursorImageSpec(cursorType);
  const baseSize = cardRect.width * state.cursorSizeFraction;

  let clickProgress = -1;
  if (cursorSettings?.clickAnimationEnabled ?? state.showClickRipple) {
    const lastClick = cursorState.clickEvent;
    if (lastClick) {
      clickProgress = computeClickAnimationProgress(lastClick.time, videoTime);
    } else if (cursorState.activeZoom) {
      clickProgress = computeClickAnimationProgress(
        cursorState.activeZoom.eventTime, videoTime
      );
    }
  }

  if (bitmap) {
    drawCursorWithEffects(
      ctx,
      bitmap,
      cursorXpx,
      cursorYpx,
      effectiveScale,
      {
        shadowEnabled: cursorSettings?.shadowEnabled ?? true,
        spotlightEnabled: cursorSettings?.spotlightEnabled ?? false,
        clickAnimationEnabled:
          cursorSettings?.clickAnimationEnabled ?? state.showClickRipple,
      },
      clickProgress,
      spec.hotspotX * baseSize,
      spec.hotspotY * baseSize,
      baseSize
    );
  }
}

/**
 * Stage 7: Glass layer (simulated backdrop-filter blur).
 * Draws a blurred copy of the composition beneath and tints it.
 */
function drawGlassLayer(
  ctx: RenderContext,
  glass: GlassLayerConfig,
  state: RenderEngineState
): void {
  if (!glass.enabled) return;
  if (glass.opacity <= 0 && glass.blur <= 0) return;

  ctx.save();

  // Simulate backdrop-filter blur by applying a blur filter and redrawing
  // a semi-transparent layer. Note: Canvas2D doesn't support backdrop-filter,
  // so we approximate by drawing the glass as a tinted overlay.
  const alpha = Math.min(1, glass.opacity / 100);
  const borderAlpha = Math.min(1, (glass.border * 10) / 100);

  // Draw glass tint overlay
  ctx.fillStyle = `${glass.tint}${Math.round(alpha * 255).toString(16).padStart(2, "0")}`;
  ctx.fillRect(0, 0, state.width, state.height);

  // Glass border
  if (glass.border > 0) {
    ctx.strokeStyle = `${glass.tint}${Math.round(borderAlpha * 255).toString(16).padStart(2, "0")}`;
    ctx.lineWidth = 1;
    ctx.strokeRect(0.5, 0.5, state.width - 1, state.height - 1);
  }

  ctx.restore();
}

/**
 * Stage 8: Vignette overlay.
 */
function drawVignetteLayer(
  ctx: RenderContext,
  effects: BackgroundEffects | undefined,
  state: RenderEngineState
): void {
  if (!effects || effects.vignetteStrength <= 0) return;

  ctx.save();

  const cx = state.width / 2;
  const cy = state.height / 2;
  const innerRadius = Math.max(
    0,
    (150 - effects.vignetteRadius * 0.5) / 100 * Math.min(state.width, state.height) / 2
  );
  const outerRadius = Math.max(
    innerRadius + 1,
    Math.sqrt(state.width * state.width + state.height * state.height) / 2
  );

  const gradient = ctx.createRadialGradient(cx, cy, innerRadius, cx, cy, outerRadius);
  gradient.addColorStop(0, "rgba(0,0,0,0)");
  gradient.addColorStop(
    1,
    `rgba(0,0,0,${effects.vignetteStrength / 100})`
  );

  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, state.width, state.height);
  ctx.restore();
}

// ─────────────────────────────────────────────────────────────────────────────
// Card metrics (cached)
// ─────────────────────────────────────────────────────────────────────────────

let _cachedCardRect: Rect | null = null;
let _cachedCardRadius = 0;
let _cachedCardKey = "";

function getCardMetrics(
  state: RenderEngineState,
  screenWidth: number,
  screenHeight: number
): { cardRect: Rect; cardRadius: number } {
  const key = `${state.width}_${state.height}_${state.scenePaddingPx}_${state.borderRadius}_${screenWidth}_${screenHeight}`;
  if (_cachedCardKey === key && _cachedCardRect) {
    return { cardRect: _cachedCardRect, cardRadius: _cachedCardRadius };
  }

  const frameRect = insetRect(
    { x: 0, y: 0, width: state.width, height: state.height },
    Math.max(0, state.scenePaddingPx)
  );
  const cardRect = fitContainRect(screenWidth, screenHeight, frameRect);
  const cardRadius = clampRadius(state.borderRadius, cardRect);

  _cachedCardRect = cardRect;
  _cachedCardRadius = cardRadius;
  _cachedCardKey = key;
  return { cardRect, cardRadius };
}

// ─────────────────────────────────────────────────────────────────────────────
// Unified renderFrame — THE single rendering entry point
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Build a static backdrop that can be reused across multiple frames.
 * Renders ONLY background + card shadow; no video/camera/cursor.
 * Used as an optimization by the export worker.
 */
export function buildStaticBackdropLayer(
  ctx: RenderContext,
  state: RenderEngineState,
  screenFrame: RenderFrameImageSource
): void {
  ctx.clearRect(0, 0, state.width, state.height);

  drawSceneBackground(ctx, state, 0);

  const frameRect = insetRect(
    { x: 0, y: 0, width: state.width, height: state.height },
    Math.max(0, state.scenePaddingPx)
  );
  const cardRect = fitContainRect(screenFrame.width, screenFrame.height, frameRect);
  const cardRadius = clampRadius(state.borderRadius, cardRect);

  drawCardShadow(ctx, cardRect, cardRadius, state.shadowStrength);
}

export function renderCompositeFrame({
  ctx,
  time,
  prevTime,
  state,
  screenFrame,
  cameraFrame,
  cursorBitmap,
  staticLayer,
  cursorSearchHint,
}: RenderFrameArgs): void {
  const { cardRect, cardRadius } = getCardMetrics(
    state,
    screenFrame.width,
    screenFrame.height
  );

  // ── Stage 0: Fast path — static backdrop (background + shadow pre-rendered) ──
  if (staticLayer) {
    ctx.drawImage(staticLayer, 0, 0, state.width, state.height);
  } else {
    ctx.clearRect(0, 0, state.width, state.height);

    // Stage 1: Background (solid/gradient or animated shader)
    drawSceneBackground(ctx, state, time);

    // Stage 2: Apply filter effects to the background
    applyBackgroundEffects(ctx, state.backgroundEffects);

    // Stage 3: Card shadow
    drawCardShadow(ctx, cardRect, cardRadius, state.shadowStrength);

    // Reset filter before drawing the foreground content
    resetFilter(ctx);
  }

  // Stage 4: Zoomed screen video layer
  drawZoomedScreenLayer(
    ctx,
    screenFrame,
    state.zoomKeyframes,
    time,
    cardRect,
    cardRadius,
    state.cameraMotionKeyframes
  );

  // Stage 5: Camera (webcam) overlay
  drawCameraLayer(ctx, state, time, cardRect, cameraFrame);

  // Stage 6: Custom cursor
  drawCursorWithState(
    ctx, state, time, prevTime,
    cardRect, cursorBitmap, cursorSearchHint
  );

  // Stage 7: Glass layer
  if (!staticLayer && state.glass) {
    drawGlassLayer(ctx, state.glass, state);
  }

  // Stage 8: Vignette
  if (!staticLayer) {
    drawVignetteLayer(ctx, state.backgroundEffects, state);
  }

  // Stage 9: Presentation objects
  if (state.presentationObjects && state.presentationObjects.length > 0) {
    compositePresentationObjects({
      objects: state.presentationObjects,
      currentTime: time,
      canvasWidth: state.width,
      canvasHeight: state.height,
      ctx,
    });
  }
}
