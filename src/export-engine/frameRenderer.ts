import {
  interpolateReplayAtTime,
  type CursorReplayEvent,
} from "../lib/cursorReplay";
import { evaluateZoomAtTime, type ZoomKeyframe } from "../lib/zoomKeyframes";
import {
  applyCardTransform,
  composeCardTransform,
  normalizeCardPanZoom,
  resolveCardTransform,
  type CardPanZoom,
  type CardTransform,
} from "../lib/cardPanZoom";
import {
  evaluateCameraAtTime,
  cameraPxRect,
  cameraTravelRangeForScene,
  type CameraKeyframe,
} from "../lib/cameraKeyframes";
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
} from "../lib/editorScene";
import {
  defaultCursorSettings,
  MOTION_BLUR,
  computeSpeedCursorScale,
  type CursorSettings,
} from "../lib/cursorSettings";
import type { CursorType } from "../lib/cursorSettings";
import { CURSOR_COVER_SCALE } from "../lib/cursorAppearance";
import {
  eraseCursorFromFrame,
  type CursorCleanupLookup,
} from "../lib/cursorCleanupCanvas";
import type { CleanupSample } from "../lib/cursorCleanup";
import type { CursorPack } from "../lib/cursorPack";
import { resolveReplayTrack } from "../lib/cursor/sprungSmoother";
import { getCursorPack } from "../lib/cursorPack";
import { getCursorImageSpec, getCursorImageBitmap } from "../lib/cursorImages";
import {
  resolveCursorGlyph,
  needsPackHotspot,
} from "../lib/cursorGlyphResolution";
import { getCursorHotspotFraction } from "../lib/cursorArtwork";
import {
  drawCursorWithEffects,
  drawVectorCursor,
  cursorStyleNeedsBitmap,
  drawMotionBlurTrail,
  computeMotionBlurTrail,
  computeClickAnimationProgress,
  type CursorTrailPoint,
} from "../lib/cursorRenderer";

/**
 * How far back the export looks when assembling a cursor trail.
 *
 * Bounds the walk so a long stretch of telemetry cannot be scanned per frame,
 * and matches the dot trail's original 0.18s window so enabling motion blur
 * does not silently widen the vector trail.
 */
const CURSOR_TRAIL_WINDOW_SECS = 0.18;

type RenderContext =
  | CanvasRenderingContext2D
  | OffscreenCanvasRenderingContext2D;

type Rect = {
  x: number;
  y: number;
  width: number;
  height: number;
};

type PathShape = "rounded" | "circle";

export type RenderFrameImageSource = {
  image: CanvasImageSource;
  width: number;
  height: number;
};

/**
 * Anything drawable as a cursor glyph.
 *
 * The main-thread compositor decodes to `HTMLImageElement` (Chromium rejects SVG
 * blobs through `createImageBitmap` in this build) while the export worker
 * receives `ImageBitmap`s transferred from the main thread, because a worker has
 * no DOM `Image` and cannot decode SVG at all. `drawImage` accepts both.
 */
export type CursorDrawSource = ImageBitmap | HTMLImageElement;

export interface ExportFrameRenderState {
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
  /**
   * Free float: the camera bubble may leave the card and sit anywhere on the
   * scene canvas. Must match the editor toggle, or the export silently clamps
   * positions the preview let the user place.
   */
  cameraFreeFloat?: boolean;
  /**
   * Card pan & zoom: the interactive transform the user applied to the screen
   * card in the preview's "Free Pan & Zoom" mode. Must match the preview, or the
   * export will silently drop a framing the user can see on screen. Applied to
   * the video layer, its shadow, the restricted camera bubble and the cursor —
   * everything positioned relative to the card. See `src/lib/cardPanZoom.ts`.
   */
  cardPanZoom?: CardPanZoom | null;
  cameraKeyframes: CameraKeyframe[];
  cameraStartTime: number;
  cameraEndTime: number;
  /** Cursor appearance settings (scale, effects, etc.) */
  cursorSettings?: CursorSettings;
  /** Cursor pack ID for themed cursor rendering */
  cursorPackId?: string | null;
  /**
   * True when the recorded frames already contain a cursor.
   *
   * Theme mode captures the real OS cursor (`cursor: "always"`), so it is part
   * of the footage and cannot be removed — drawing an overlay cursor on top
   * would produce two pointers in every frame. System mode records clean and
   * must have the overlay drawn. Defaults to false, i.e. "draw the cursor",
   * which is the correct behaviour for the overwhelmingly common case and
   * preserves every existing caller.
   */
  cursorCapturedInVideo?: boolean;
  /**
   * Draw the studio cursor large enough to cover one already in the footage.
   *
   * Separate from `cursorCapturedInVideo` because that now answers a question
   * about *intent* — "was the captured cursor the one the user wanted?" — while
   * this is the user's explicit instruction to cover an artefact. A capture whose
   * `cursor: "never"` was silently ignored leaves the dataset claiming "clean",
   * so only the user can say the footage needs covering.
   *
   * Falls back to `cursorCapturedInVideo` when unset, so theme mode — where the
   * captured cursor is never overlaid — is unchanged.
   */
  cursorCoverRecorded?: boolean;
  /**
   * Background patches that erase a cursor already baked into the footage.
   *
   * The capture cannot be made cursor-free: `cursor: "never"` is not honoured
   * through Electron's display-media handler, and `DesktopCapturerSource` exposes
   * no cursor flag. So the pixels are repaired instead, with a per-pixel median of
   * frames where the pointer was elsewhere — see `cursorCleanup.ts` for why that
   * reconstructs the background rather than blending the cursor in.
   *
   * Absent when cleanup was off, unavailable, or found nothing to repair, and the
   * frame is then drawn untouched.
   */
  cursorCleanup?: CursorCleanupLookup | null;
  /**
   * Anything drawable as a cursor glyph.
   *
   * Both forms reach the renderer: the main-thread compositor caches decoded
   * `HTMLImageElement`s (Chromium rejects SVG blobs through `createImageBitmap`
   * here), while the export worker receives `ImageBitmap`s transferred from the
   * main thread, since a worker cannot decode SVG at all. `drawImage` accepts
   * both, and the glyph-fallback rule is identical either way.
   */
  cursorBitmapCache?: Map<string, CursorDrawSource>;
  /** Preloaded pack cursor bitmap cache */
  packCursorBitmapCache?: Map<string, CursorDrawSource>;
  /** Camera motion keyframes for auto-focus cursor tracking */
  cameraMotionKeyframes?: CameraMotionKeyframe[];
  exportQuality?: "low" | "medium" | "high";
}

export interface RenderFrameArgs {
  ctx: RenderContext;
  time: number;
  prevTime: number;
  state: ExportFrameRenderState;
  screenFrame: RenderFrameImageSource;
  cameraFrame?: RenderFrameImageSource | null;
  cursorBitmap: CursorDrawSource | null;
  staticLayer?: CanvasImageSource | null;
  /** Per-frame shader output. Shader backgrounds must not be cached. */
  shaderFrame?: CanvasImageSource | null;
  cursorSearchHint?: { idx: number };
}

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
    if (firstKey) {
      pathCache.delete(firstKey);
    }
  }
  pathCache.set(key, path);
  return path;
}

function appendRoundedRectPath(
  path: Path2D,
  x: number,
  y: number,
  width: number,
  height: number,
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
  if (cached) {
    return cached;
  }

  const path = new Path2D();
  appendRoundedRectPath(path, rect.x, rect.y, rect.width, rect.height, radius);
  path.closePath();
  return rememberPath(key, path);
}

function getCirclePath(rect: Rect): Path2D {
  const key = cacheKeyForRect("circle", rect, rect.width / 2);
  const cached = pathCache.get(key);
  if (cached) {
    return cached;
  }

  const path = new Path2D();
  path.arc(
    rect.x + rect.width / 2,
    rect.y + rect.height / 2,
    rect.width / 2,
    0,
    Math.PI * 2
  );
  path.closePath();
  return rememberPath(key, path);
}

function getCameraPath(
  shape: ExportFrameRenderState["cameraShape"],
  rect: Rect,
  radius: number
): Path2D {
  return shape === "circle"
    ? getCirclePath(rect)
    : getRoundedRectPath(rect, radius);
}

function getBackgroundFillStyle(
  ctx: RenderContext,
  state: ExportFrameRenderState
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
  if (cached?.key === key) {
    return cached.fillStyle;
  }

  const fillStyle = createCanvasBackgroundFill(
    ctx,
    state.width,
    state.height,
    state.backgroundFill
  );
  backgroundFillCache.set(ctx, { key, fillStyle });
  return fillStyle;
}

function getCachedSceneCardShadow(
  shadowStrength: number
): ReturnType<typeof getSceneCardShadow> {
  const cached = shadowCache.get(shadowStrength);
  if (cached) {
    return cached;
  }

  const shadow = getSceneCardShadow(shadowStrength);
  shadowCache.set(shadowStrength, shadow);
  return shadow;
}

function insetRect(rect: Rect, inset: number): Rect {
  return {
    x: rect.x + inset,
    y: rect.y + inset,
    width: Math.max(1, rect.width - inset * 2),
    height: Math.max(1, rect.height - inset * 2),
  };
}

function offsetRect(rect: Rect, offsetX: number, offsetY: number): Rect {
  return {
    x: rect.x + offsetX,
    y: rect.y + offsetY,
    width: rect.width,
    height: rect.height,
  };
}

function fitContainRect(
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

function clipRoundedRect(ctx: RenderContext, rect: Rect, radius: number): void {
  ctx.clip(getRoundedRectPath(rect, radius));
}

function drawSceneBackground(
  ctx: RenderContext,
  state: ExportFrameRenderState,
  shaderFrame?: CanvasImageSource | null
): void {
  ctx.save();
  // Shader snapshots are intentionally rendered larger than the output
  // frame. Use the browser's highest-quality filter when reducing them so
  // thin lines, noise and soft gradients retain their detail.
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  if (state.backgroundMode === "shader" && (shaderFrame || state.shaderBackgroundImage)) {
    ctx.drawImage(shaderFrame ?? state.shaderBackgroundImage!, 0, 0, state.width, state.height);
  } else {
    ctx.fillStyle = getBackgroundFillStyle(ctx, state);
    ctx.fillRect(0, 0, state.width, state.height);
  }
  ctx.restore();
}

export function buildStaticBackdropLayer(
  ctx: RenderContext,
  state: ExportFrameRenderState,
  screenFrame: RenderFrameImageSource
): void {
  ctx.clearRect(0, 0, state.width, state.height);

  drawSceneBackground(ctx, state);

  const frameRect = insetRect(
    { x: 0, y: 0, width: state.width, height: state.height },
    Math.max(0, state.scenePaddingPx)
  );
  const cardRect = fitContainRect(screenFrame.width, screenFrame.height, frameRect);
  const cardRadius = Math.max(
    0,
    Math.min(state.borderRadius, cardRect.width / 2, cardRect.height / 2)
  );

  drawCardShadow(
    ctx,
    cardRect,
    cardRadius,
    state.shadowStrength,
    resolveCardTransform(state.cardPanZoom),
  );
}

/**
 * The card transform for the frame at `videoTime`, shared by every card-relative
 * draw.
 *
 * Resolved per frame rather than once, because under a director zoom the preview's
 * framing is time-varying: `composeCardTransform` multiplies the persisted
 * `userZoom` by the director's scale at `videoTime` and rebuilds the translate
 * about the director's focus point. Taking the descriptor's stored `x`/`y`
 * instead would freeze whatever the preview happened to be showing when the export
 * started, and the authored zoom timeline would be lost.
 *
 * The anchor is passed in card-local pixels — the preview's algebra is
 * frame-local, and `(originX / 100) * cardRect.width` is the same point in this
 * renderer's scene.
 */
function resolveFrameCardTransform(
  panZoom: CardPanZoom,
  zoomKeyframes: ZoomKeyframe[],
  videoTime: number,
  cardRect: Rect,
): CardTransform {
  const zoom = evaluateZoomAtTime(zoomKeyframes, videoTime);
  return composeCardTransform(panZoom, {
    scale: zoom.scale,
    anchorXPx: (zoom.originX / 100) * cardRect.width,
    anchorYPx: (zoom.originY / 100) * cardRect.height,
  });
}

function drawCardShadow(
  ctx: RenderContext,
  rect: Rect,
  radius: number,
  shadowStrength: number,
  cardTransform: CardTransform
): void {
  const shadow = getCachedSceneCardShadow(shadowStrength);
  if (shadow.previewBoxShadow === "none") {
    return;
  }

  ctx.save();
  // The shadow belongs to the card, so it rides the card transform — including
  // the blur, which scales with the CTM exactly as `box-shadow` does in the DOM.
  applyCardTransform(ctx, cardTransform);
  ctx.shadowColor = shadow.color;
  ctx.shadowBlur = shadow.blur;
  ctx.shadowOffsetX = shadow.offsetX;
  ctx.shadowOffsetY = shadow.offsetY;
  ctx.fillStyle = "rgba(0,0,0,0.001)";
  ctx.fill(getRoundedRectPath(rect, radius));
  ctx.restore();
}

/**
 * Repair the cursor out of a frame before it is composited.
 *
 * Applied to the *source* rather than over the card, so the card transform, Smart
 * Zoom and the camera layer all see clean pixels. Patching after the draw would
 * land the patch in the wrong place under any zoom — and `putImageData` is not
 * transform-aware, which is exactly why it has to happen here.
 *
 * Returns the original frame untouched when there is nothing to do, so the common
 * case costs one null check rather than a full-frame copy.
 */
let cleanupScratch: OffscreenCanvas | null = null;

function eraseCursor(
  state: ExportFrameRenderState,
  frame: RenderFrameImageSource,
  time: number,
): RenderFrameImageSource {
  const cleanup = state.cursorCleanup;
  if (!cleanup || cleanup.patches.size === 0) return frame;

  const w = frame.width;
  const h = frame.height;
  if (w <= 0 || h <= 0) return frame;

  try {
    if (!cleanupScratch) cleanupScratch = new OffscreenCanvas(w, h);
    if (cleanupScratch.width !== w) cleanupScratch.width = w;
    if (cleanupScratch.height !== h) cleanupScratch.height = h;

    const sctx = cleanupScratch.getContext("2d");
    if (!sctx) return frame;

    sctx.clearRect(0, 0, w, h);
    sctx.drawImage(frame as unknown as CanvasImageSource, 0, 0, w, h);
    eraseCursorFromFrame({
      ctx: sctx,
      frame: cleanupScratch as unknown as CanvasImageSource,
      frameWidth: w,
      frameHeight: h,
      cleanup,
      samples: replaySamples(state, w, h),
      timeSeconds: time,
    });
    return cleanupScratch as unknown as RenderFrameImageSource;
  } catch {
    // A canvas that refuses a frame is not a reason to fail the export; the
    // studio cursor still draws on top, which is the previous behaviour.
    return frame;
  }
}

/**
 * Cursor positions in frame pixels, for placing the patch.
 *
 * Replay events carry percentages, so they are scaled by the frame the cleanup
 * patches were harvested from. Both must be the same space or the patch lands
 * somewhere the cursor never was, which erases nothing and smears the corner.
 */
function replaySamples(
  state: ExportFrameRenderState,
  frameWidth: number,
  frameHeight: number,
): CleanupSample[] {
  return state.cursorEvents.map((event) => ({
    t: event.time,
    x: (event.x / 100) * frameWidth,
    y: (event.y / 100) * frameHeight,
    visible: true,
  }));
}

function drawZoomedScreenLayer(
  ctx: RenderContext,
  source: RenderFrameImageSource,
  zoomKeyframes: ZoomKeyframe[],
  videoTime: number,
  cardRect: Rect,
  radius: number,
  cameraMotionKeyframes: CameraMotionKeyframe[] | undefined,
  cardTransform: CardTransform,
  panZoom: CardPanZoom
): void {
  const zoom = evaluateZoomAtTime(zoomKeyframes, videoTime);
  const originXpx = cardRect.x + (zoom.originX / 100) * cardRect.width;
  const originYpx = cardRect.y + (zoom.originY / 100) * cardRect.height;

  // Evaluate camera motion (auto-focus pan/zoom) on top of click-zoom
  const motion = cameraMotionKeyframes
    ? evaluateCameraMotionAtTime(cameraMotionKeyframes, videoTime)
    : { x: 0, y: 0, zoom: 1 };

  const cx = cardRect.x + cardRect.width / 2;
  const cy = cardRect.y + cardRect.height / 2;

  ctx.save();
  // Outermost card transform, applied before the clip so the corner radius
  // scales with the card — mirrors videoExportCompositor.drawZoomedScreenLayer.
  // Carries only the Free Pan & Zoom transform, never Smart Zoom.
  applyCardTransform(ctx, cardTransform);
  clipRoundedRect(ctx, cardRect, radius);

  // Camera motion (auto-focus pan/zoom) composes inside, on the video.
  ctx.translate(cx + motion.x, cy + motion.y);
  ctx.scale(motion.zoom, motion.zoom);
  ctx.translate(-cx, -cy);

  // Smart Zoom INSIDE the rounded clip — the video magnifies within a fixed
  // rounded window. That is the Cover tab.
  //
  // On the Free tab this is skipped, because there the Smart Zoom values are
  // folded into the *card* transform applied above rather than drawn on an inner
  // element: the preview pins its inner Smart Zoom layer to `scale: 1` and hands
  // the same scale and focus point to `PreviewCanvasPanZoom` as `directedZoom`,
  // which expresses them on the frame. Applying both here would magnify twice.
  // Keep in step with videoExportCompositor.
  if (!panZoom.enabled) {
    ctx.translate(originXpx, originYpx);
    ctx.scale(zoom.scale, zoom.scale);
    ctx.translate(-originXpx, -originYpx);
  }

  ctx.drawImage(source.image, cardRect.x, cardRect.y, cardRect.width, cardRect.height);
  ctx.restore();
}

function drawCameraLayer(
  ctx: RenderContext,
  state: ExportFrameRenderState,
  videoTime: number,
  cardRect: Rect,
  cameraFrame: RenderFrameImageSource | null | undefined,
  cardTransform: CardTransform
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
  if (!camState.visible) {
    return;
  }

  // A free-floating bubble is authored in SCENE coordinates (the preview renders
  // it as a sibling of the card), so it must not inherit the card transform.
  const ridesCard = !state.cameraFreeFloat;

  // Free float widens the boundary from the card to the whole scene canvas, the
  // same swap the preview makes. `undefined` keeps the legacy card clamp.
  const travel = state.cameraFreeFloat
    ? cameraTravelRangeForScene(
        { left: 0, top: 0, width: state.width, height: state.height },
        { left: cardRect.x, top: cardRect.y, width: cardRect.width, height: cardRect.height },
        camState.scale
      )
    : undefined;

  const localRect = cameraPxRect(
    camState,
    cardRect.width,
    cardRect.height,
    travel
  );
  const rect = offsetRect(localRect, cardRect.x, cardRect.y);
  const cameraRadius =
    state.cameraShape === "circle" ? rect.width / 2 : rect.width * 0.12;
  const cameraPath = getCameraPath(state.cameraShape, rect, cameraRadius);

  // One outer bracket around all three passes so the transform cannot leak
  // between the shadow, the video and the ring stroke.
  if (ridesCard) {
    ctx.save();
    applyCardTransform(ctx, cardTransform);
  }

  ctx.save();
  ctx.shadowColor = "rgba(0, 0, 0, 0.28)";
  ctx.shadowBlur = Math.max(10, rect.width * 0.12);
  ctx.shadowOffsetY = Math.max(4, rect.width * 0.05);
  ctx.fillStyle = "rgba(0,0,0,0.001)";
  ctx.fill(cameraPath);
  ctx.restore();

  ctx.save();
  ctx.clip(cameraPath);
  ctx.translate(rect.x + rect.width / 2, rect.y + rect.height / 2);
  ctx.scale(-1, 1);
  ctx.translate(-(rect.x + rect.width / 2), -(rect.y + rect.height / 2));
  ctx.drawImage(cameraFrame.image, rect.x, rect.y, rect.width, rect.height);
  ctx.restore();

  ctx.save();
  ctx.strokeStyle = "rgba(255,255,255,0.22)";
  ctx.lineWidth = Math.max(1, state.width * 0.002);
  ctx.stroke(cameraPath);
  ctx.restore();

  if (ridesCard) ctx.restore();
}

let _cachedCardRect: Rect | null = null;
let _cachedCardRadius: number = 0;
let _cachedCardKey: string = "";

function getCardMetrics(
  state: ExportFrameRenderState,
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
  const cardRadius = Math.max(
    0,
    Math.min(state.borderRadius, cardRect.width / 2, cardRect.height / 2)
  );

  _cachedCardRect = cardRect;
  _cachedCardRadius = cardRadius;
  _cachedCardKey = key;
  return { cardRect, cardRadius };
}

export function renderFrame({
  ctx,
  time,
  prevTime,
  state,
  screenFrame,
  cameraFrame,
  cursorBitmap,
  staticLayer,
  shaderFrame,
  cursorSearchHint,
}: RenderFrameArgs): void {
  const { cardRect, cardRadius } = getCardMetrics(
    state,
    screenFrame.width,
    screenFrame.height
  );
  // Resolved once per frame and handed to every card-relative draw below, so
  // the video, its shadow, the restricted camera bubble and the cursor all move
  // as one unit — the same unit the preview's pan/zoom layer wraps.
  const panZoom = normalizeCardPanZoom(state.cardPanZoom);
  // One transform for the whole frame, shared by the shadow, the screen, the
  // camera bubble and the cursor — they are one unit in the preview too, since
  // all four sit inside the frame's pan/zoom layer. Resolved against `time` so a
  // director-driven framing follows the keyframe timeline; see
  // `resolveFrameCardTransform`.
  const cardTransform = resolveFrameCardTransform(
    panZoom,
    state.zoomKeyframes,
    time,
    cardRect,
  );

  // A shader is time-dependent, so the backdrop (including its shadow) must
  // be rebuilt from the current frame instead of reusing a time-zero layer.
  if (staticLayer && !(state.backgroundMode === "shader" && shaderFrame)) {
    ctx.drawImage(staticLayer, 0, 0, state.width, state.height);
  } else {
    ctx.clearRect(0, 0, state.width, state.height);
    drawSceneBackground(ctx, state, shaderFrame);
    drawCardShadow(ctx, cardRect, cardRadius, state.shadowStrength, cardTransform);
  }
  drawZoomedScreenLayer(
    ctx,
    eraseCursor(state, screenFrame, time),
    state.zoomKeyframes,
    time,
    cardRect,
    cardRadius,
    state.cameraMotionKeyframes,
    cardTransform,
    panZoom
  );
  drawCameraLayer(ctx, state, time, cardRect, cameraFrame, cardTransform);

  // Same track the editor preview and the DOM compositor read — see
  // resolveReplayTrack. This worker is one of four position consumers, and the
  // preview-equals-export contract only holds while they all agree.
  const cursorState = interpolateReplayAtTime(
    resolveReplayTrack(
      state.cursorEvents,
      state.cursorSettings?.smoothMotionEnabled,
      (state.cursorSettings?.smoothingStrength ?? 50) / 100,
    ),
    time,
    prevTime,
    cursorSearchHint,
  );
  const cursorXpx = cardRect.x + (cursorState.x / 100) * cardRect.width;
  const cursorYpx = cardRect.y + (cursorState.y / 100) * cardRect.height;

  // ── Cursor rendering (new magnification system) ───────────────────────────
  const cursorSettings = state.cursorSettings;
  const effectiveScale = cursorSettings?.scale ?? state.cursorSizeFraction / 0.025;
  // Two independent gates, and both are needed:
  //   `visible`     — does the user want a cursor at all?
  //   `capturedIn`  — is there already one baked into the footage?
  // Checking only the first is what produced the double cursor in theme mode.
  const isVisible =
    (cursorSettings?.visible ?? true) && !state.cursorCapturedInVideo;

  // Debug: log cursor settings once per export (first frame)
  if (time < 0.1) {
    console.log(
      `[EXPORT CURSOR] Scale=${(effectiveScale * 100).toFixed(0)}% ` +
      `visible=${isVisible} ` +
      `shadow=${cursorSettings?.shadowEnabled ?? true} ` +
      `spotlight=${cursorSettings?.spotlightEnabled ?? false} ` +
      `clickAnim=${cursorSettings?.clickAnimationEnabled ?? state.showClickRipple} ` +
      `type=${cursorState.cursorType ?? "default"} ` +
      `cursorX=${cursorXpx.toFixed(0)} cursorY=${cursorYpx.toFixed(0)}`
    );
  }

  if (isVisible) {
    // Cursor coordinates are card-relative (recorded against the screen), so
    // they ride the card transform — otherwise zooming into a corner strands
    // the cursor away from the content it was recorded over. Wrapping the whole
    // block keeps the hot-spot math in card-local pixels.
    //
    // INVARIANT: this `save()` is closed by the `restore()` at the end of the
    // `isVisible` block. Do not add an early `return` between them.
    ctx.save();
    applyCardTransform(ctx, cardTransform);

    const cursorType: CursorType = (cursorState.cursorType as CursorType) ?? "default";

    /*
     * One resolution rule for both export paths.
     *
     * This used to be inline: `pack[type] → pack[default] → builtin[type]`, while
     * `videoExportCompositor` used `pack[type] → builtin[type] → builtin[default]`.
     * The second ordering drops a stock Windows arrow into a themed export
     * whenever the pack lacks a glyph — invisible until someone swaps cursors
     * after recording. See `cursorGlyphResolution`.
     */
    const glyph = resolveCursorGlyph<CursorDrawSource>({
      explicit: cursorBitmap ?? null,
      pack: state.packCursorBitmapCache,
      packId: state.cursorPackId,
      builtin: state.cursorBitmapCache,
      requestedType: cursorType,
    });
    const bitmap = glyph.bitmap;

    // The hotspot must come from the glyph we are actually drawing. Reading
    // `getCursorImageSpec` for a pack cursor applies the built-in arrow's
    // hotspot origin to someone else's artwork, which offsets the cursor from
    // where it was recorded. `getCursorHotspotFraction` already falls back to
    // that spec internally when there is no pack, so it is correct either way —
    // but the resolved type must be passed, not the requested one.
    const spec = needsPackHotspot(glyph.source)
      ? (() => {
          const h = getCursorHotspotFraction(
            state.cursorPackId,
            glyph.resolvedType as CursorType
          );
          return { hotspotX: h.x, hotspotY: h.y };
        })()
      : getCursorImageSpec(glyph.resolvedType as CursorType);

    /*
     * Overshoot when the footage already carries a cursor.
     *
     * The baked cursor cannot be removed — there is no inpainting — so the only
     * way to end up with the studio cursor alone is to paint over it. Equal
     * nominal sizes leave the baked arrow's silhouette peeking out around the
     * styled glyph, which reads as two cursors. See `CURSOR_COVER_SCALE`.
     */
    const coverScale =
      (state.cursorCoverRecorded ?? state.cursorCapturedInVideo) ? CURSOR_COVER_SCALE : 1;
    const baseSize = cardRect.width * state.cursorSizeFraction * coverScale;

    // Shrink at speed, identically to the live recording compositor and to the
    // MediaRecorder fallback path. Without this a re-export through the worker
    // renders a visibly different cursor size than the video that was recorded,
    // because only two of the three render paths applied it.
    const speedScale = computeSpeedCursorScale(
      cursorState.velocity,
      cursorSettings?.speedScaleEnabled ?? false
    );
    const appliedScale = effectiveScale * speedScale;

    // Click animation progress
    let clickProgress = -1;
    if (cursorSettings?.clickAnimationEnabled ?? state.showClickRipple) {
      const lastClick = cursorState.clickEvent;
      if (lastClick) {
        clickProgress = computeClickAnimationProgress(lastClick.time, time);
      } else if (cursorState.activeZoom) {
        clickProgress = computeClickAnimationProgress(cursorState.activeZoom.eventTime, time);
      }
    }

    // Recent path in canvas pixels, oldest → newest, shared by the two trail
    // effects. `interpolateReplayAtTime` keeps `cursorSearchHint` at the first
    // event after this frame, so walking back from there covers only the recent
    // tail rather than rescanning the whole telemetry array per exported frame.
    const motionBlurEnabled = cursorSettings?.motionBlurEnabled ?? false;
    const dotTrailEnabled = cursorSettings?.showTrail ?? false;
    // Collected positions strictly *before* this frame. The dot trail has
    // always drawn past positions only, so it is left that way — appending the
    // head would brighten the dot sitting under the cursor.
    let pastTrail: CursorTrailPoint[] = [];
    if (motionBlurEnabled || dotTrailEnabled) {
      const trailLength = Math.max(1, cursorSettings?.trailLength ?? 4);
      const ghostCount = cursorSettings?.motionBlurSamples ?? defaultCursorSettings.motionBlurSamples;
      const maxPoints = Math.max(trailLength, MOTION_BLUR.maxSamples, ghostCount) + 1;
      const oldest = time - CURSOR_TRAIL_WINDOW_SECS;
      let index = cursorSearchHint?.idx ?? state.cursorEvents.length;
      index = Math.min(index - 1, state.cursorEvents.length - 1);
      const gathered: CursorTrailPoint[] = [];
      while (index >= 0 && gathered.length < maxPoints) {
        const event = state.cursorEvents[index];
        if (event.time <= oldest) break;
        if (event.time < time) {
          gathered.push({
            x: cardRect.x + (event.x / 100) * cardRect.width,
            y: cardRect.y + (event.y / 100) * cardRect.height,
            t: event.time,
          });
        }
        index -= 1;
      }
      pastTrail = gathered.reverse();
    }

    const cursorStyle = cursorSettings?.cursorStyle;
    // `custom-svg` is set by the recorder whenever a cursor pack is selected. It
    // was falling into the vector branch (any style !== "default" did), so the
    // export drew the stock arrow and the `packCursorBitmapCache` lookup above
    // was discarded — theme-mode packs never reached the exported video.
    // Only `dot` / `ring` are genuine shape presets with no artwork.
    if (!cursorStyleNeedsBitmap(cursorStyle)) {
      drawVectorCursor(ctx, cursorXpx, cursorYpx, {
        style: cursorStyle,
        size: (cursorSettings.cursorSize ?? 24) * appliedScale,
        color: cursorSettings.cursorColor,
        accentColor: cursorSettings.accentColor,
        trail: dotTrailEnabled ? pastTrail : [],
        trailFade: cursorSettings.trailFade,
      });
    } else if (bitmap) {
      // Streak first, so it sits behind every other layer — the same draw order
      // the live compositor's paintCursorFrame uses.
      //
      // The head is the cursor's own position: `computeMotionBlurTrail` derives
      // its speed from the last two points, so without the head the streak is
      // anchored a frame behind the pointer.
      if (motionBlurEnabled && pastTrail.length >= 1) {
        const trail = pastTrail.concat([{ x: cursorXpx, y: cursorYpx, t: time }]);
        drawMotionBlurTrail(
          ctx,
          bitmap,
          computeMotionBlurTrail(trail, {
            strength: cursorSettings?.motionBlurStrength,
            sampleCount: cursorSettings?.motionBlurSamples,
            regionWidthPx: cardRect.width,
            regionHeightPx: cardRect.height,
          }),
          { x: spec.hotspotX, y: spec.hotspotY },
          baseSize * appliedScale
        );
      }

      drawCursorWithEffects(
        ctx,
        bitmap,
        cursorXpx,
        cursorYpx,
        appliedScale,
        {
          shadowEnabled: cursorSettings?.shadowEnabled ?? true,
          spotlightEnabled: cursorSettings?.spotlightEnabled ?? false,
          highlightRingEnabled: cursorSettings?.highlightRingEnabled ?? false,
          clickAnimationEnabled: cursorSettings?.clickAnimationEnabled ?? state.showClickRipple,
        },
        clickProgress,
        // 0..1 fractions — `drawCursorWithEffects` scales them by the drawn size.
        spec.hotspotX,
        spec.hotspotY,
        baseSize
      );
    }

    ctx.restore();
  }

}
