/**
 * renderEngine.ts
 *
 * Unified rendering engine for both preview and export video pipelines.
 *
 * Single source of truth for frame compositing. Previously, three separate
 * implementations existed:
 *   - src/export-engine/frameRenderer.ts  (worker path)
 *   - src/lib/videoExportCompositor.ts    (web path drawCompositeFrame)
 *   - src/lib/videoExportCompositor.ts    (exportCompositeVideo)
 *
 * Architecture:
 *   Timeline -> RenderEngine.renderFrame(time) -> { Preview Canvas, Export Canvas }
 *
 * Effect order (matches preview z-index layering exactly):
 *   1. Background (solid/gradient fill OR animated WebGL shader)
 *   2. Background effects (blur/brightness/contrast/saturation via ctx.filter)
 *   3. Card shadow
 *   4. Zoomed screen video layer (with camera-motion transforms)
 *   5. Camera (webcam) overlay
 *   6. Custom cursor (with shadow/spotlight/click-ripple)
 *   7. Glass layer (backdrop-filter simulation)
 *   8. Vignette overlay (radial gradient)
 *   9. Presentation objects (shapes/text)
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
import {
  drawCursorWithEffects,
  computeClickAnimationProgress,
} from "./cursorRenderer";
import { compositePresentationObjects } from "../presentation/export/compositor";
import type { PresentationObject } from "../presentation/types";

// ─────────────────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────────────────

export type RenderContext =
  | CanvasRenderingContext2D
  | OffscreenCanvasRenderingContext2D;

export type Rect = { x: number; y: number; width: number; height: number };

export type PathShape = "rounded" | "circle";

export interface RenderFrameImageSource {
  image: CanvasImageSource;
  width: number;
  height: number;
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
  shaderBackgroundImage?: ImageBitmap | null;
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
  backgroundEffects?: BackgroundEffects;
  glass?: GlassLayerConfig;
  presentationObjects?: PresentationObject[];
}

export interface RenderFrameArgs {
  ctx: RenderContext;
  time: number;
  prevTime: number;
  state: RenderEngineState;
  screenFrame: RenderFrameImageSource;
  cameraFrame?: RenderFrameImageSource | null;
  cursorBitmap: ImageBitmap | null;
  staticLayer?: CanvasImageSource | null;
  cursorSearchHint?: { idx: number };
}

// ─────────────────────────────────────────────────────────────────────────────
// Caches
// ─────────────────────────────────────────────────────────────────────────────

const MAX_PATH_CACHE_SIZE = 128;
const pathCache = new Map<string, Path2D>();
const shadowCache = new Map<number, ReturnType<typeof getSceneCardShadow>>();
const backgroundFillCache = new WeakMap<
  RenderContext,
  { key: string; fillStyle: string | CanvasGradient }
>();

function cacheKeyForRect(shape: PathShape, rect: Rect, radius: number): string {
  return [shape, rect.x.toFixed(2), rect.y.toFixed(2), rect.width.toFixed(2),
    rect.height.toFixed(2), radius.toFixed(2)].join(":");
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
// Geometry
// ─────────────────────────────────────────────────────────────────────────────

export function insetRect(rect: Rect, inset: number): Rect {
  return { x: rect.x + inset, y: rect.y + inset,
    width: Math.max(1, rect.width - inset * 2),
    height: Math.max(1, rect.height - inset * 2) };
}

export function offsetRect(rect: Rect, ox: number, oy: number): Rect {
  return { x: rect.x + ox, y: rect.y + oy, width: rect.width, height: rect.height };
}

export function fitContainRect(sw: number, sh: number, bounds: Rect): Rect {
  const ssw = sw > 0 ? sw : bounds.width;
  const ssh = sh > 0 ? sh : bounds.height;
  const scale = Math.min(bounds.width / ssw, bounds.height / ssh);
  const w = ssw * scale, h = ssh * scale;
  return { x: bounds.x + (bounds.width - w) / 2,
    y: bounds.y + (bounds.height - h) / 2, width: w, height: h };
}

export function clampRadius(radius: number, rect: Rect): number {
  return Math.max(0, Math.min(radius, rect.width / 2, rect.height / 2));
}

function appendRoundedRectPath(path: Path2D, x: number, y: number,
  w: number, h: number, r: number): void {
  const sr = Math.max(0, Math.min(r, w / 2, h / 2));
  path.moveTo(x + sr, y);
  path.lineTo(x + w - sr, y);
  path.quadraticCurveTo(x + w, y, x + w, y + sr);
  path.lineTo(x + w, y + h - sr);
  path.quadraticCurveTo(x + w, y + h, x + w - sr, y + h);
  path.lineTo(x + sr, y + h);
  path.quadraticCurveTo(x, y + h, x, y + h - sr);
  path.lineTo(x, y + sr);
  path.quadraticCurveTo(x, y, x + sr, y);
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
  path.arc(rect.x + rect.width / 2, rect.y + rect.height / 2,
    rect.width / 2, 0, Math.PI * 2);
  path.closePath();
  return rememberPath(key, path);
}

function getCameraPath(shape: "circle" | "rounded", rect: Rect, radius: number): Path2D {
  return shape === "circle" ? getCirclePath(rect) : getRoundedRectPath(rect, radius);
}

// ─────────────────────────────────────────────────────────────────────────────
// Background fill
// ─────────────────────────────────────────────────────────────────────────────

function getBackgroundFillStyle(ctx: RenderContext, state: RenderEngineState): string | CanvasGradient {
  if (state.backgroundFill.kind === "solid") return state.backgroundFill.color;
  const key = JSON.stringify({ width: state.width, height: state.height, fill: state.backgroundFill });
  const cached = backgroundFillCache.get(ctx);
  if (cached?.key === key) return cached.fillStyle;
  const fillStyle = createCanvasBackgroundFill(ctx, state.width, state.height, state.backgroundFill);
  backgroundFillCache.set(ctx, { key, fillStyle });
  return fillStyle;
}

// ─────────────────────────────────────────────────────────────────────────────
// Cached shadow
// ─────────────────────────────────────────────────────────────────────────────

function getCachedShadow(strength: number): ReturnType<typeof getSceneCardShadow> {
  const cached = shadowCache.get(strength);
  if (cached) return cached;
  const shadow = getSceneCardShadow(strength);
  shadowCache.set(strength, shadow);
  return shadow;
}

// ─────────────────────────────────────────────────────────────────────────────
// Layer 1: Background (solid/gradient or animated WebGL shader)
// ─────────────────────────────────────────────────────────────────────────────

function drawSceneBackground(ctx: RenderContext, state: RenderEngineState): void {
  ctx.save();
  if (state.backgroundMode === "shader" && state.shaderBackgroundImage) {
    ctx.drawImage(state.shaderBackgroundImage, 0, 0, state.width, state.height);
  } else {
    ctx.fillStyle = getBackgroundFillStyle(ctx, state);
    ctx.fillRect(0, 0, state.width, state.height);
  }
  ctx.restore();
}

// ─────────────────────────────────────────────────────────────────────────────
// Layer 2: Background effects (blur/brightness/contrast/saturation)
// Set ctx.filter BEFORE drawing the background so effects are baked in.
// ─────────────────────────────────────────────────────────────────────────────

function buildBgFilter(effects: BackgroundEffects | undefined): string {
  if (!effects) return "";
  const parts: string[] = [];
  if (effects.blur > 0) parts.push(`blur(${effects.blur}px)`);
  if (effects.brightness !== 100) parts.push(`brightness(${effects.brightness}%)`);
  if (effects.contrast !== 100) parts.push(`contrast(${effects.contrast}%)`);
  if (effects.saturation !== 100) parts.push(`saturate(${effects.saturation}%)`);
  return parts.join(" ");
}

// ─────────────────────────────────────────────────────────────────────────────
// Layer 3: Card shadow
// ─────────────────────────────────────────────────────────────────────────────

function drawCardShadow(ctx: RenderContext, rect: Rect, radius: number, strength: number): void {
  const shadow = getCachedShadow(strength);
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

// ─────────────────────────────────────────────────────────────────────────────
// Layer 4: Zoomed screen video
// ─────────────────────────────────────────────────────────────────────────────

function drawZoomedVideo(
  ctx: RenderContext,
  source: RenderFrameImageSource,
  zoomKeyframes: ZoomKeyframe[],
  videoTime: number,
  cardRect: Rect,
  radius: number,
  cameraMotionKeyframes?: CameraMotionKeyframe[]
): void {
  const zoom = evaluateZoomAtTime(zoomKeyframes, videoTime);
  const ox = cardRect.x + (zoom.originX / 100) * cardRect.width;
  const oy = cardRect.y + (zoom.originY / 100) * cardRect.height;

  const motion = cameraMotionKeyframes
    ? evaluateCameraMotionAtTime(cameraMotionKeyframes, videoTime)
    : { x: 0, y: 0, zoom: 1 };

  const cx = cardRect.x + cardRect.width / 2;
  const cy = cardRect.y + cardRect.height / 2;

  ctx.save();
  // IMPORTANT: Pass the Path2D directly to clip().
  // Building the path on a separate Path2D object and calling ctx.clip()
  // without passing it would use the context's empty default path,
  // making the clip region empty and the video invisible.
  ctx.clip(getRoundedRectPath(cardRect, radius));

  ctx.translate(cx + motion.x, cy + motion.y);
  ctx.scale(motion.zoom, motion.zoom);
  ctx.translate(-cx, -cy);

  ctx.translate(ox, oy);
  ctx.scale(zoom.scale, zoom.scale);
  ctx.translate(-ox, -oy);

  ctx.drawImage(source.image, cardRect.x, cardRect.y, cardRect.width, cardRect.height);
  ctx.restore();
}

// ─────────────────────────────────────────────────────────────────────────────
// Layer 5: Camera overlay
// ─────────────────────────────────────────────────────────────────────────────

function drawCameraOverlay(
  ctx: RenderContext,
  state: RenderEngineState,
  videoTime: number,
  cardRect: Rect,
  cameraFrame: RenderFrameImageSource | null | undefined
): void {
  if (!state.includeCamera || !cameraFrame || state.cameraKeyframes.length <= 0
    || videoTime < state.cameraStartTime || videoTime > state.cameraEndTime) return;

  const camState = evaluateCameraAtTime(state.cameraKeyframes, videoTime);
  if (!camState.visible) return;

  const localRect = cameraPxRect(camState, cardRect.width, cardRect.height);
  const rect = offsetRect(localRect, cardRect.x, cardRect.y);
  const camR = state.cameraShape === "circle" ? rect.width / 2 : rect.width * 0.12;
  const camPath = getCameraPath(state.cameraShape, rect, camR);

  ctx.save();
  ctx.shadowColor = "rgba(0,0,0,0.28)";
  ctx.shadowBlur = Math.max(10, rect.width * 0.12);
  ctx.shadowOffsetY = Math.max(4, rect.width * 0.05);
  ctx.fillStyle = "rgba(0,0,0,0.001)";
  ctx.fill(camPath);
  ctx.restore();

  ctx.save();
  ctx.clip(camPath);
  ctx.translate(rect.x + rect.width / 2, rect.y + rect.height / 2);
  ctx.scale(-1, 1);
  ctx.translate(-(rect.x + rect.width / 2), -(rect.y + rect.height / 2));
  ctx.drawImage(cameraFrame.image, rect.x, rect.y, rect.width, rect.height);
  ctx.restore();

  ctx.save();
  ctx.strokeStyle = "rgba(255,255,255,0.22)";
  ctx.lineWidth = Math.max(1, state.width * 0.002);
  ctx.stroke(camPath);
  ctx.restore();
}

// ─────────────────────────────────────────────────────────────────────────────
// Layer 6: Cursor
// ─────────────────────────────────────────────────────────────────────────────

function drawCursor(
  ctx: RenderContext,
  state: RenderEngineState,
  videoTime: number,
  prevTime: number,
  cardRect: Rect,
  cursorBitmap: ImageBitmap | null,
  cursorSearchHint?: { idx: number }
): void {
  const cs = interpolateReplayAtTime(state.cursorEvents, videoTime, prevTime, cursorSearchHint);
  const cxpx = cardRect.x + (cs.x / 100) * cardRect.width;
  const cypx = cardRect.y + (cs.y / 100) * cardRect.height;

  const cursorSettings = state.cursorSettings;
  const effectiveScale = cursorSettings?.scale ?? state.cursorSizeFraction / 0.025;
  if (!(cursorSettings?.visible ?? true)) return;

  const ctype: CursorType = (cs.cursorType as CursorType) ?? "default";
  let bitmap = cursorBitmap ?? null;
  if (!bitmap && state.packCursorBitmapCache && state.cursorPackId) {
    bitmap = state.packCursorBitmapCache.get(`${state.cursorPackId}:${ctype}`)
      ?? state.packCursorBitmapCache.get(`${state.cursorPackId}:default`) ?? null;
  }
  if (!bitmap && state.cursorBitmapCache) {
    bitmap = state.cursorBitmapCache.get(ctype) ?? state.cursorBitmapCache.get("default") ?? null;
  }

  const spec = getCursorImageSpec(ctype);
  const baseSize = cardRect.width * state.cursorSizeFraction;

  let clickProgress = -1;
  if (cursorSettings?.clickAnimationEnabled ?? state.showClickRipple) {
    if (cs.clickEvent) clickProgress = computeClickAnimationProgress(cs.clickEvent.time, videoTime);
    else if (cs.activeZoom) clickProgress = computeClickAnimationProgress(cs.activeZoom.eventTime, videoTime);
  }

  if (bitmap) {
    drawCursorWithEffects(ctx, bitmap, cxpx, cypx, effectiveScale, {
      shadowEnabled: cursorSettings?.shadowEnabled ?? true,
      spotlightEnabled: cursorSettings?.spotlightEnabled ?? false,
      clickAnimationEnabled: cursorSettings?.clickAnimationEnabled ?? state.showClickRipple,
    }, clickProgress, spec.hotspotX * baseSize, spec.hotspotY * baseSize, baseSize);
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Layer 7: Glass
// ─────────────────────────────────────────────────────────────────────────────

function drawGlass(ctx: RenderContext, glass: GlassLayerConfig, state: RenderEngineState): void {
  if (!glass.enabled) return;
  const alpha = Math.min(1, glass.opacity / 100);
  ctx.save();
  ctx.fillStyle = `${glass.tint}${Math.round(alpha * 255).toString(16).padStart(2, "0")}`;
  ctx.fillRect(0, 0, state.width, state.height);
  if (glass.border > 0) {
    const ba = Math.min(1, (glass.border * 10) / 100);
    ctx.strokeStyle = `${glass.tint}${Math.round(ba * 255).toString(16).padStart(2, "0")}`;
    ctx.lineWidth = 1;
    ctx.strokeRect(0.5, 0.5, state.width - 1, state.height - 1);
  }
  ctx.restore();
}

// ─────────────────────────────────────────────────────────────────────────────
// Layer 8: Vignette
// ─────────────────────────────────────────────────────────────────────────────

function drawVignette(ctx: RenderContext, effects: BackgroundEffects | undefined, state: RenderEngineState): void {
  if (!effects || effects.vignetteStrength <= 0) return;
  const cx = state.width / 2, cy = state.height / 2;
  const innerR = Math.max(0, (150 - effects.vignetteRadius * 0.5) / 100 * Math.min(state.width, state.height) / 2);
  const outerR = Math.max(innerR + 1, Math.sqrt(state.width * state.width + state.height * state.height) / 2);
  const g = ctx.createRadialGradient(cx, cy, innerR, cx, cy, outerR);
  g.addColorStop(0, "rgba(0,0,0,0)");
  g.addColorStop(1, `rgba(0,0,0,${effects.vignetteStrength / 100})`);
  ctx.save();
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, state.width, state.height);
  ctx.restore();
}

// ─────────────────────────────────────────────────────────────────────────────
// Card metrics cache
// ─────────────────────────────────────────────────────────────────────────────

let _cachedCardRect: Rect | null = null;
let _cachedCardRadius = 0;
let _cachedCardKey = "";

function getCardMetrics(state: RenderEngineState, sw: number, sh: number): { cardRect: Rect; cardRadius: number } {
  const key = `${state.width}_${state.height}_${state.scenePaddingPx}_${state.borderRadius}_${sw}_${sh}`;
  if (_cachedCardKey === key && _cachedCardRect) {
    return { cardRect: _cachedCardRect, cardRadius: _cachedCardRadius };
  }
  const frameRect = insetRect({ x: 0, y: 0, width: state.width, height: state.height },
    Math.max(0, state.scenePaddingPx));
  const cardRect = fitContainRect(sw, sh, frameRect);
  const cardRadius = clampRadius(state.borderRadius, cardRect);
  _cachedCardRect = cardRect;
  _cachedCardRadius = cardRadius;
  _cachedCardKey = key;
  return { cardRect, cardRadius };
}

// ─────────────────────────────────────────────────────────────────────────────
// Static backdrop (background + shadow only — worker optimisation)
// ─────────────────────────────────────────────────────────────────────────────

export function buildStaticBackdropLayer(
  ctx: RenderContext,
  state: RenderEngineState,
  screenFrame: RenderFrameImageSource
): void {
  ctx.clearRect(0, 0, state.width, state.height);

  // Apply background effects filter BEFORE drawing so effects are baked in
  const filter = buildBgFilter(state.backgroundEffects);
  if (filter) ctx.filter = filter;

  drawSceneBackground(ctx, state);

  if (filter) ctx.filter = "none";

  const frameRect = insetRect({ x: 0, y: 0, width: state.width, height: state.height },
    Math.max(0, state.scenePaddingPx));
  const cardRect = fitContainRect(screenFrame.width, screenFrame.height, frameRect);
  const cardRadius = clampRadius(state.borderRadius, cardRect);
  drawCardShadow(ctx, cardRect, cardRadius, state.shadowStrength);
}

// ─────────────────────────────────────────────────────────────────────────────
// Unified renderCompositeFrame — THE single rendering entry point
// ─────────────────────────────────────────────────────────────────────────────

export function renderCompositeFrame(args: RenderFrameArgs): void {
  const { ctx, time, prevTime, state, screenFrame, cameraFrame, cursorBitmap,
    staticLayer, cursorSearchHint } = args;

  const { cardRect, cardRadius } = getCardMetrics(state, screenFrame.width, screenFrame.height);

  // ── Stage 0: Fast path (static backdrop) ──
  if (staticLayer) {
    ctx.drawImage(staticLayer, 0, 0, state.width, state.height);
  } else {
    ctx.clearRect(0, 0, state.width, state.height);

    // Stage 1-2: Background + effects
    // Set filter BEFORE drawing so it applies to the background fill/shader
    const bgFilter = buildBgFilter(state.backgroundEffects);
    if (bgFilter) ctx.filter = bgFilter;
    drawSceneBackground(ctx, state);
    if (bgFilter) ctx.filter = "none";

    // Stage 3: Card shadow (no effects filter)
    drawCardShadow(ctx, cardRect, cardRadius, state.shadowStrength);
  }

  // Stage 4: Zoomed screen video
  drawZoomedVideo(ctx, screenFrame, state.zoomKeyframes, time, cardRect, cardRadius,
    state.cameraMotionKeyframes);

  // Stage 5: Camera overlay
  drawCameraOverlay(ctx, state, time, cardRect, cameraFrame);

  // Stage 6: Cursor
  drawCursor(ctx, state, time, prevTime, cardRect, cursorBitmap, cursorSearchHint);

  // Stage 7: Glass
  if (state.glass) drawGlass(ctx, state.glass, state);

  // Stage 8: Vignette
  drawVignette(ctx, state.backgroundEffects, state);

  // Stage 9: Presentation objects
  if (state.presentationObjects && state.presentationObjects.length > 0) {
    compositePresentationObjects({
      objects: state.presentationObjects, currentTime: time,
      canvasWidth: state.width, canvasHeight: state.height, ctx,
    });
  }
}
