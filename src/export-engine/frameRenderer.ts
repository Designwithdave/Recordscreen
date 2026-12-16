import { drawCaptionAtTime, type CaptionRenderOptions } from "../lib/captions";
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
  applyLayoutScreenTransform,
  drawLayoutCamera,
  resolveExportLayoutFrame,
} from "../lib/cameraLayoutDraw";
import { coverCrop, type CameraLayoutSegment } from "../lib/cameraLayouts";
import {
  bubblePath,
  normalizeCameraStyle,
  styledBubble,
  type CameraStyle,
} from "../lib/cameraStyle";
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
import type { CursorPack } from "../lib/cursorPack";
import { resolveReplayTrack } from "../lib/cursor/sprungSmoother";
import { getZoomBlurStates } from "../lib/smartCamera";
import { getCursorPack } from "../lib/cursorPack";
import { getCursorImageSpec, getCursorImageBitmap } from "../lib/cursorImages";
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
  /** Roundness, mirror and Camera during zoom. Absent = defaults. */
  cameraStyle?: Partial<CameraStyle>;
  /**
   * Camera layout lane (source seconds, rebased for speed). Empty or absent
   * means "Camera overlay" throughout — the renderer's original behaviour.
   */
  cameraLayouts?: CameraLayoutSegment[];
  /** Cursor appearance settings (scale, effects, etc.) */
  cursorSettings?: CursorSettings;
  /** Cursor pack ID for themed cursor rendering */
  cursorPackId?: string | null;
  /** Pack artwork (hotspots come from here, so pack cursors land where the preview puts them). */
  cursorPack?: CursorPack | null;
  /** Preloaded cursor bitmap cache keyed by cursor type */
  cursorBitmapCache?: Map<string, ImageBitmap>;
  /** Preloaded pack cursor bitmap cache */
  packCursorBitmapCache?: Map<string, ImageBitmap>;
  /** Camera motion keyframes for auto-focus cursor tracking */
  cameraMotionKeyframes?: CameraMotionKeyframe[];
  /** Smart camera: blur the screen layer while the zoom moves fast. */
  zoomMotionBlur?: boolean;
  exportQuality?: "low" | "medium" | "high";
  /** Captions to burn in; cue times are source-video seconds. */
  captions?: CaptionRenderOptions | null;
}

export interface RenderFrameArgs {
  ctx: RenderContext;
  time: number;
  prevTime: number;
  state: ExportFrameRenderState;
  screenFrame: RenderFrameImageSource;
  cameraFrame?: RenderFrameImageSource | null;
  /** Camera cutout: person mask for `cameraFrame` (alpha), or null. */
  cameraMask?: RenderFrameImageSource | null;
  cursorBitmap: ImageBitmap | null;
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

function drawZoomedScreenLayer(
  ctx: RenderContext,
  source: RenderFrameImageSource,
  zoomKeyframes: ZoomKeyframe[],
  videoTime: number,
  cardRect: Rect,
  radius: number,
  cameraMotionKeyframes: CameraMotionKeyframe[] | undefined,
  cardTransform: CardTransform,
  panZoom: CardPanZoom,
  motionBlur = false
): void {
  const zoom = evaluateZoomAtTime(zoomKeyframes, videoTime);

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
  // Smart camera motion blur: average the picture over the shutter interval.
  // One state (the common case, camera at rest) costs nothing extra. Only the
  // Cover-tab zoom is blurred; on the Free tab the zoom lives in the card
  // transform above.
  const states =
    motionBlur && !panZoom.enabled
      ? getZoomBlurStates(zoomKeyframes, videoTime, cardRect.width, cardRect.height)
      : [zoom];
  const baseAlpha = ctx.globalAlpha;
  states.forEach((state, index) => {
    ctx.save();
    if (!panZoom.enabled) {
      const ox = cardRect.x + (state.originX / 100) * cardRect.width;
      const oy = cardRect.y + (state.originY / 100) * cardRect.height;
      ctx.translate(ox, oy);
      ctx.scale(state.scale, state.scale);
      ctx.translate(-ox, -oy);
      ctx.translate(cx, cy);
      const coverScale = panZoom.coverZoom ?? 1;
      ctx.scale(coverScale, coverScale);
      ctx.translate(-cx, -cy);
    }
    // Running average: sample i is weighted 1/(i+1), so all samples count equally.
    ctx.globalAlpha = baseAlpha / (index + 1);
    ctx.drawImage(source.image, cardRect.x, cardRect.y, cardRect.width, cardRect.height);
    ctx.restore();
  });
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
  // Camera style (Roundness, Mirror, Camera during zoom) — the same helper
  // the preview uses. The bubble shrinks toward its corner while zoomed in.
  const style = normalizeCameraStyle(state.cameraStyle, state.cameraShape);
  const bounds = state.cameraFreeFloat
    ? { x: 0, y: 0, width: state.width, height: state.height }
    : cardRect;
  const { rect, radius: cameraRadius } = styledBubble(
    offsetRect(localRect, cardRect.x, cardRect.y),
    bounds,
    style,
    evaluateZoomAtTime(state.zoomKeyframes, videoTime).scale
  );
  const cameraPath = bubblePath(rect, cameraRadius);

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
  if (style.mirror) {
    ctx.translate(rect.x + rect.width / 2, rect.y + rect.height / 2);
    ctx.scale(-1, 1);
    ctx.translate(-(rect.x + rect.width / 2), -(rect.y + rect.height / 2));
  }
  // Fill the bubble like the preview's `object-fit: cover`; drawing the whole
  // frame into a square squashed a 16:9 camera.
  const crop = coverCrop(cameraFrame.width, cameraFrame.height, rect.width, rect.height);
  ctx.drawImage(cameraFrame.image, crop.sx, crop.sy, crop.sw, crop.sh, rect.x, rect.y, rect.width, rect.height);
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
  cameraMask,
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

  // Camera layout (Fullscreen camera, Split screen, …). Null on plain
  // "Camera overlay" frames, which then render exactly as before.
  const cameraAvailable =
    state.includeCamera &&
    !!cameraFrame &&
    time >= state.cameraStartTime &&
    time <= state.cameraEndTime;
  const layoutFrame = state.cameraLayouts?.length
    ? resolveExportLayoutFrame({
        segments: state.cameraLayouts,
        time,
        sceneWidth: state.width,
        sceneHeight: state.height,
        card: cardRect,
        cardRadius,
        cameraShape: state.cameraShape,
        cameraKeyframes: state.cameraKeyframes,
        cameraFreeFloat: !!state.cameraFreeFloat,
        cameraAvailable,
        cameraStyle: normalizeCameraStyle(state.cameraStyle, state.cameraShape),
        zoomScale: evaluateZoomAtTime(state.zoomKeyframes, time).scale,
      })
    : null;

  // A shader is time-dependent, so the backdrop (including its shadow) must
  // be rebuilt from the current frame instead of reusing a time-zero layer.
  // The static layer also has the card's shadow baked in at its normal place,
  // so a frame that moves the card draws its backdrop fresh too.
  if (!layoutFrame && staticLayer && !(state.backgroundMode === "shader" && shaderFrame)) {
    ctx.drawImage(staticLayer, 0, 0, state.width, state.height);
  } else {
    ctx.clearRect(0, 0, state.width, state.height);
    drawSceneBackground(ctx, state, shaderFrame);
  }

  // Everything card-relative (shadow, screen, cursor) moves as one unit under
  // the layout's screen transform. Closed by the restore after the cursor.
  ctx.save();
  if (layoutFrame) applyLayoutScreenTransform(ctx, layoutFrame);
  if (layoutFrame || !staticLayer || (state.backgroundMode === "shader" && shaderFrame)) {
    drawCardShadow(ctx, cardRect, cardRadius, state.shadowStrength, cardTransform);
  }
  drawZoomedScreenLayer(
    ctx,
    screenFrame,
    state.zoomKeyframes,
    time,
    cardRect,
    cardRadius,
    state.cameraMotionKeyframes,
    cardTransform,
    panZoom,
    state.zoomMotionBlur ?? false
  );
  if (!layoutFrame) drawCameraLayer(ctx, state, time, cardRect, cameraFrame, cardTransform);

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
  const isVisible = cursorSettings?.visible ?? true;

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

    if (!panZoom.enabled) {
      const zoom = evaluateZoomAtTime(state.zoomKeyframes, time);
      const originXpx = cardRect.x + (zoom.originX / 100) * cardRect.width;
      const originYpx = cardRect.y + (zoom.originY / 100) * cardRect.height;
      ctx.translate(originXpx, originYpx);
      ctx.scale(zoom.scale, zoom.scale);
      ctx.translate(-originXpx, -originYpx);
      const centerXpx = cardRect.x + cardRect.width / 2;
      const centerYpx = cardRect.y + cardRect.height / 2;
      ctx.translate(centerXpx, centerYpx);
      const coverScale = panZoom.coverZoom ?? 1;
      ctx.scale(coverScale, coverScale);
      ctx.translate(-centerXpx, -centerYpx);
    }

    const cursorType: CursorType = (cursorState.cursorType as CursorType) ?? "default";
    const packCache = state.packCursorBitmapCache;
    const cache = state.cursorBitmapCache;
    const packId = state.cursorPackId;

    let packBitmap: ImageBitmap | null = null;
    let packHotspot: { hotspotX: number; hotspotY: number } | null = null;
    if (packCache && packId) {
      const pack = state.cursorPack ?? getCursorPack(packId) ?? null;
      for (const type of [cursorType, "default" as CursorType]) {
        const hit = packCache.get(`${packId}:${type}`);
        if (hit) {
          packBitmap = hit;
          const art = pack?.cursors[type];
          if (art) packHotspot = { hotspotX: art.hotspotX, hotspotY: art.hotspotY };
          break;
        }
      }
    }
    // System cursor for this cursor type (pointer, text, …) before the plain
    // arrow, matching the preview, which shows the type-specific system cursor.
    let bitmap = packBitmap ?? cache?.get(cursorType) ?? cursorBitmap ?? null;
    if (!bitmap && cache) {
      bitmap = cache.get("default") ?? null;
    }

    // A pack cursor's hotspot is its own. Using the system spec here put the
    // pack artwork's tip in the wrong place (e.g. a centred pack pointer was
    // drawn as if its tip were the top-left corner).
    const spec = packHotspot ?? getCursorImageSpec(cursorType);

    const baseSize = cardRect.width * state.cursorSizeFraction;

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
    if (!packBitmap && !cursorStyleNeedsBitmap(cursorStyle)) {
      // Card-relative size, like the preview (`previewCursorBaseSize`). A fixed
      // 24 px made dot/ring cursors tiny at 1080p and up.
      drawVectorCursor(ctx, cursorXpx, cursorYpx, {
        style: cursorStyle,
        size: baseSize * appliedScale,
        color: cursorSettings?.cursorColor,
        accentColor: cursorSettings?.accentColor,
        trail: dotTrailEnabled ? pastTrail : [],
        trailFade: cursorSettings?.trailFade,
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
          clickAnimationEnabled: cursorSettings?.clickAnimationEnabled ?? state.showClickRipple,
        },
        clickProgress,
        spec.hotspotX * baseSize,
        spec.hotspotY * baseSize,
        baseSize
      );
    } else {
      // Always leave a visible pointer in the export if SVG bitmap decoding
      // failed in the worker. This does not affect capture or the review UI.
      drawVectorCursor(ctx, cursorXpx, cursorYpx, {
        style: "default",
        size: baseSize * appliedScale,
        color: cursorSettings?.cursorColor ?? "#fff",
        accentColor: cursorSettings?.accentColor,
      });
    }

    ctx.restore();
  }
  ctx.restore(); // layout screen transform

  if (layoutFrame && cameraFrame) {
    drawLayoutCamera(
      ctx,
      layoutFrame,
      cameraFrame.image,
      cameraFrame.width,
      cameraFrame.height,
      state.width,
      normalizeCameraStyle(state.cameraStyle, state.cameraShape).mirror,
      cameraMask
    );
  }

  // Captions last, in output-frame space — keep in step with drawCompositeFrame.
  drawCaptionAtTime(ctx, state.captions, time, state.width, state.height);
}
