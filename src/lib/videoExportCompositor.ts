/**
 * videoExportCompositor.ts
 *
 * Export-time video compositing utilities.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 *  Responsibility
 * ─────────────────────────────────────────────────────────────────────────────
 *
 *  Given:
 *    - A recorded video blob
 *    - A preprocessed CursorDataset
 *    - A ZoomKeyframe[] timeline
 *
 *  Produce:
 *    - A canvas-composited video stream where:
 *        1. The system cursor is NOT visible (source video has no cursor baked in,
 *           or the cursor pixel layer is suppressed via compositing)
 *        2. A custom cursor SVG is drawn at the interpolated position each frame
 *        3. Video zoom is applied via canvas 2D transform at the keyframe origin
 *        4. Click ripple effects are drawn at click event coordinates
 *        5. Preview and export use the SAME interpolation functions
 *
 * ─────────────────────────────────────────────────────────────────────────────
 *  Architecture
 * ─────────────────────────────────────────────────────────────────────────────
 *
 *   VideoElement (source)
 *     │
 *     ▼
 *   OffscreenCanvas  ←─ rAF / frame loop
 *     │  ┌────────────────────────────────────────────┐
 *     │  │ 1. ctx.save()                              │
 *     │  │ 2. Apply zoom transform (from keyframes)   │
 *     │  │ 3. drawImage(video) — no system cursor      │
 *     │  │ 4. ctx.restore()                           │
 *     │  │ 5. Draw custom cursor SVG at [x%, y%]      │
 *     │  │ 6. Draw click ripple if active             │
 *     │  └────────────────────────────────────────────┘
 *     ▼
 *   MediaStreamTrack  →  MediaRecorder  →  Blob  →  download
 *
 * ─────────────────────────────────────────────────────────────────────────────
 *  Determinism guarantee
 * ─────────────────────────────────────────────────────────────────────────────
 *
 *  Both preview and export call the SAME functions:
 *    - interpolateReplayAtTime()  — cursor position
 *    - evaluateZoomAtTime()       — zoom scale + origin
 *
 *  This guarantees preview == export. No approximations.
 */

import {
  interpolateReplayAtTime,
  legacyEventsToReplay,
  type CursorReplayEvent,
} from "./cursorReplay";
import { resolveReplayTrack } from "./cursor/sprungSmoother";
import { evaluateZoomAtTime, type ZoomKeyframe } from "./zoomKeyframes";
import {
  applyCardTransform,
  composeCardTransform,
  normalizeCardPanZoom,
  resolveCardTransform,
  type CardPanZoom,
  type CardTransform,
} from "./cardPanZoom";
import type { CursorDataset } from "./nativeBridge";
import {
  evaluateCameraAtTime,
  cameraPxRect,
  cameraTravelRangeForScene,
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
} from "./editorScene";
import type { CursorSettings } from "./cursorSettings";
import { MOTION_BLUR, computeSpeedCursorScale } from "./cursorSettings";
import type { CursorType } from "./cursorSettings";
import type { CursorPack, CursorPackCursor } from "./cursorPack";
import { getCursorPack } from "./cursorPack";
import { getCursorImageBitmap, getCursorImageSpec } from "./cursorImages";
import {
  resolveCursorGlyph,
  needsPackHotspot,
} from "./cursorGlyphResolution";
import { getCursorHotspotFraction } from "./cursorArtwork";
import { CURSOR_COVER_SCALE } from "./cursorAppearance";
import { decodeSvgImage } from "./cursorDecode";
import {
  drawCursorWithEffects,
  drawMotionBlurTrail,
  computeMotionBlurTrail,
  computeClickAnimationProgress,
  type CursorTrailPoint,
} from "./cursorRenderer";

/** How far back the cursor trail is assembled, in seconds. */
const CURSOR_TRAIL_WINDOW_SECS = 0.18;

/**
 * Index of the last event at or before `time`, or -1 if there is none.
 *
 * Binary search rather than a backward linear scan: this runs once per exported
 * frame over a telemetry array that can hold tens of thousands of samples.
 */
function lastEventIndexAtOrBefore(
  events: CursorReplayEvent[],
  time: number
): number {
  let lo = 0;
  let hi = events.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (events[mid].time <= time) {
      found = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return found;
}

/**
 * Assemble the cursor's recent path in canvas pixels, oldest → newest, ending at
 * the cursor's position on this frame.
 *
 * The final point is the cursor itself rather than the last telemetry sample:
 * `computeMotionBlurTrail` derives its speed from the last two points, so
 * without it the streak is anchored a frame behind the pointer and reads as
 * lag rather than speed.
 */
function collectCursorTrail(
  events: CursorReplayEvent[],
  videoTime: number,
  cursorX: number,
  cursorY: number,
  cardRect: { x: number; y: number; width: number; height: number },
  maxPoints: number
): CursorTrailPoint[] {
  const trail: CursorTrailPoint[] = [];
  const oldest = videoTime - CURSOR_TRAIL_WINDOW_SECS;
  let index = lastEventIndexAtOrBefore(events, videoTime);
  while (index >= 0 && trail.length < maxPoints) {
    const event = events[index];
    if (event.time <= oldest) break;
    trail.push({
      x: cardRect.x + (event.x / 100) * cardRect.width,
      y: cardRect.y + (event.y / 100) * cardRect.height,
      t: event.time,
    });
    index -= 1;
  }
  trail.reverse();
  trail.push({ x: cursorX, y: cursorY, t: videoTime });
  return trail;
}

// ─────────────────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────────────────

export interface ExportCompositorOptions {
  /** Export video width in pixels */
  width?: number;
  /** Export video height in pixels */
  height?: number;
  /** Frames per second for export encoding */
  fps?: number;
  /** Cursor size as a fraction of video width (legacy) */
  cursorSizeFraction?: number;
  /**
   * Camera layer: video element containing the recorded webcam stream.
   * When provided AND includeCamera is true, drawn on top of the screen video
   * using canvas composition (ctx.drawImage) — NOT hard-baked during recording.
   */
  cameraVideoElement?: HTMLVideoElement | null;
  /**
   * Camera layer keyframes — timeline-based position/scale/visibility data.
   * Used to place the camera overlay at the correct position for each frame.
   */
  cameraKeyframes?: CameraKeyframe[];
  /**
   * Whether to include the camera layer in the export.
   * Allows user to toggle camera on/off at export time without re-recording.
   */
  includeCamera?: boolean;
  /**
   * Whether to include audio in the export.
   * When false, the audio track is omitted from the composited output.
   */
  includeAudio?: boolean;
  /**
   * Camera bubble shape for export compositing.
   * "circle" clips to a circular shape; "rounded" clips to rounded-rectangle.
   */
  cameraShape?: "circle" | "rounded";
  /**
   * Free float: let the camera bubble leave the card and sit anywhere on the
   * scene canvas. Must match the editor toggle so export honours the positions
   * the preview let the user place. Defaults to false (card-clamped).
   */
  cameraFreeFloat?: boolean;
  /**
   * Card pan & zoom: the interactive transform the user applied to the screen
   * card in the preview's "Free Pan & Zoom" mode. Must match the preview, or
   * the export will silently drop a framing the user can see on screen.
   *
   * Applies to everything positioned relative to the card — the video layer,
   * its shadow, the restricted camera bubble and the cursor overlay — and
   * deliberately NOT to the scene background or a free-floating camera bubble,
   * which are authored in scene space. See `src/lib/cardPanZoom.ts`.
   */
  cardPanZoom?: CardPanZoom | null;
  /** Whether to draw click ripple effects (legacy — prefer cursorSettings.clickAnimationEnabled) */
  showClickRipple?: boolean;
  /** Scene padding in pixels between the outer frame and the main video card. */
  scenePaddingPx?: number;
  /** Structured background fill used by both preview and export. */
  backgroundFill?: SceneBackgroundFill;
  /** Background rendering mode — "color", "gradient", or "shader". */
  backgroundMode?: "color" | "gradient" | "shader";
  /** Shader configuration when backgroundMode is "shader". */
  shaderConfig?: ShaderConfig;
  /** Pre-rendered shader background image (used for shader export fallback). */
  shaderBackgroundImage?: ImageBitmap | null;
  /** Main video card shadow strength, 0-100. */
  shadowStrength?: number;
  /** Legacy alias for scene padding in pixels. */
  backgroundPadding?: number;
  /** Legacy solid background fallback. */
  backgroundColor?: string;
  /** Video border radius (px) */
  borderRadius?: number;
  /** Trim start for the main screen clip, in source-video seconds */
  startTime?: number;
  /** Trim end for the main screen clip, in source-video seconds */
  endTime?: number;
  /** Camera clip start in source-video seconds */
  cameraStartTime?: number;
  /** Camera clip end in source-video seconds */
  cameraEndTime?: number;
  /** Cursor appearance settings (scale, effects, etc.) */
  cursorSettings?: CursorSettings;
  /** Cursor pack ID for themed cursor rendering */
  cursorPackId?: string | null;
  /**
   * True when the recorded frames already contain a cursor, so this pass must
   * not draw another. Theme mode captures the real OS cursor; system mode
   * records clean. Mirrors the same option in `frameRenderer` — defaults to
   * false so existing callers keep drawing the cursor.
   */
  cursorCapturedInVideo?: boolean;
  /** See `frameRenderer`'s `cursorCoverRecorded`. Overrides the derived value. */
  cursorCoverRecorded?: boolean;
  /**
   * Erase a cursor baked into the footage.
   *
   * The capture cannot be made cursor-free — `cursor: "never"` is not honoured
   * through Electron's display-media handler and `DesktopCapturerSource` has no
   * cursor flag — so the pixels are repaired with a per-pixel median of frames
   * where the pointer was elsewhere. Opt-in, because it adds a short pass over
   * the video before rendering.
   */
  cursorCleanupEnabled?: boolean;
  /** Camera motion keyframes for auto-focus cursor tracking */
  cameraMotionKeyframes?: CameraMotionKeyframe[];
}

export interface ExportProgress {
  currentFrame: number;
  totalFrames: number;
  percentComplete: number;
  elapsedMs: number;
  estimatedRemainingMs: number;
}

// ─────────────────────────────────────────────────────────────────────────────
// Cursor image cache — preloaded before render loop
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Cursor glyph caches.
 *
 * `HTMLImageElement` rather than `ImageBitmap`: Chromium rejects SVG blobs
 * through `createImageBitmap` in this build, which meant every cursor failed to
 * decode and the export drew nothing. See `cursorDecode.ts`.
 */
const _cursorBitmapCache = new Map<string, HTMLImageElement>();
const _packCursorBitmapCache = new Map<string, HTMLImageElement>();

export async function preloadCursorBitmapsForExport(): Promise<Map<string, HTMLImageElement>> {
  if (_cursorBitmapCache.size > 0) return new Map(_cursorBitmapCache);
  const types: CursorType[] = [
    "default", "pointer", "text", "crosshair", "wait", "move",
    "resize-ns", "resize-ew", "resize-nesw", "resize-nwse",
    "not-allowed", "help", "progress", "zoom-in", "zoom-out",
    "grab", "grabbing", "custom",
  ];
  await Promise.all(
    types.map(async (t) => {
      const bmp = await getCursorImageBitmap(t);
      if (bmp) _cursorBitmapCache.set(t, bmp);
    })
  );
  return new Map(_cursorBitmapCache);
}

export function getCachedCursorBitmap(type: string): HTMLImageElement | null {
  return _cursorBitmapCache.get(type) ?? _cursorBitmapCache.get("default") ?? null;
}

/**
 * Preload cursor bitmaps from a cursor pack for export.
 */
export async function preloadPackCursorBitmaps(packId: string): Promise<Map<string, HTMLImageElement>> {
  const pack = getCursorPack(packId);
  if (!pack) return new Map();

  const types = Object.keys(pack.cursors) as CursorType[];
  const entries: [string, HTMLImageElement][] = [];

  for (const type of types) {
    const cursor = pack.cursors[type];
    if (!cursor?.svg) continue;
    // Shared decoder rather than `createImageBitmap` on a blob: Chromium
    // rejects SVG blobs through that API in this build, so every pack glyph
    // failed to decode here too and the export drew no cursor at all.
    const image = await decodeSvgImage(cursor.svg);
    if (!image) continue;
    _packCursorBitmapCache.set(`${packId}:${type}`, image);
    entries.push([`${packId}:${type}`, image]);
  }

  return new Map(entries);
}

/**
 * Get a cached cursor bitmap from a pack.
 */
export function getCachedPackCursorBitmap(packId: string, type: string): HTMLImageElement | null {
  /*
   * Deprecated. Nothing calls this any more — both export paths go through
   * `resolveCursorGlyph` directly.
   *
   * It used to chain `pack[type] → builtin[type] → builtin[default]`, whose
   * middle step silently produced a stock Windows arrow for any themed pack
   * missing a glyph. It now delegates to the shared rule so that a future
   * caller cannot reintroduce that ordering.
   */
  return resolveCursorGlyph<HTMLImageElement>({
    pack: _packCursorBitmapCache,
    packId,
    builtin: _cursorBitmapCache,
    requestedType: type,
  }).bitmap;
}

export function clearPackCursorCache(): void {
  _packCursorBitmapCache.clear();
}

// ─────────────────────────────────────────────────────────────────────────────
// One-time context setup — call ONCE before the render loop, not inside it
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Apply optimal rendering settings to a canvas context.
 * Must be called once after context creation, before the render loop starts.
 * Setting these inside the loop is wasteful — they never change per-frame.
 */
export function setupExportContext(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  renderQuality: "high" | "medium" = "medium"
): void {
  ctx.imageSmoothingEnabled = true;
  (ctx as CanvasRenderingContext2D).imageSmoothingQuality =
    renderQuality === "high" ? "high" : "medium";
}

type Rect = {
  x: number;
  y: number;
  width: number;
  height: number;
};

function clampRadius(radius: number, rect: Rect): number {
  const safeRadius = Number.isFinite(radius) ? radius : 0;
  return Math.max(0, Math.min(safeRadius, rect.width / 2, rect.height / 2));
}

function resolveScenePaddingPx(
  opts: Required<ExportCompositorOptions>,
  canvasWidth: number,
  canvasHeight: number
): number {
  const rawPadding = Number.isFinite(opts.scenePaddingPx)
    ? opts.scenePaddingPx
    : opts.backgroundPadding;
  const maxPadding = Math.max(0, Math.min(canvasWidth, canvasHeight) / 2 - 1);
  return Math.max(0, Math.min(rawPadding, maxPadding));
}

function insetRect(rect: Rect, inset: number): Rect {
  const safeInset = Math.max(0, Math.min(inset, rect.width / 2, rect.height / 2));
  return {
    x: rect.x + safeInset,
    y: rect.y + safeInset,
    width: Math.max(1, rect.width - safeInset * 2),
    height: Math.max(1, rect.height - safeInset * 2),
  };
}

function offsetRect(rect: Rect, dx: number, dy: number): Rect {
  return {
    x: rect.x + dx,
    y: rect.y + dy,
    width: rect.width,
    height: rect.height,
  };
}

function fitContainRect(
  sourceWidth: number,
  sourceHeight: number,
  bounds: Rect
): Rect {
  if (
    !Number.isFinite(sourceWidth) ||
    !Number.isFinite(sourceHeight) ||
    sourceWidth <= 0 ||
    sourceHeight <= 0
  ) {
    return bounds;
  }

  const scale = Math.min(bounds.width / sourceWidth, bounds.height / sourceHeight);
  const width = Math.max(1, sourceWidth * scale);
  const height = Math.max(1, sourceHeight * scale);

  return {
    x: bounds.x + (bounds.width - width) / 2,
    y: bounds.y + (bounds.height - height) / 2,
    width,
    height,
  };
}

function drawSceneBackground(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  opts: Required<ExportCompositorOptions>,
  canvasWidth: number,
  canvasHeight: number
): void {
  ctx.save();
  // Shader snapshots may be supersampled. Preserve their fine detail when
  // reducing them to the final export frame.
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  if (opts.backgroundMode === "shader" && opts.shaderBackgroundImage) {
    ctx.drawImage(opts.shaderBackgroundImage, 0, 0, canvasWidth, canvasHeight);
  } else {
    ctx.fillStyle = createCanvasBackgroundFill(
      ctx,
      canvasWidth,
      canvasHeight,
      opts.backgroundFill
    );
    ctx.fillRect(0, 0, canvasWidth, canvasHeight);
  }
  ctx.restore();
}

function drawCardShadow(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  rect: Rect,
  radius: number,
  strength: number,
  cardTransform: CardTransform
): void {
  if (strength <= 0) return;

  const shadow = getSceneCardShadow(strength);
  ctx.save();
  // The shadow belongs to the card, so it rides the card transform — including
  // the blur, which scales with the CTM exactly as `box-shadow` does in the DOM.
  applyCardTransform(ctx, cardTransform);
  ctx.beginPath();
  roundRect(ctx, rect.x, rect.y, rect.width, rect.height, radius);
  ctx.shadowColor = shadow.color;
  ctx.shadowBlur = shadow.blur;
  ctx.shadowOffsetX = shadow.offsetX;
  ctx.shadowOffsetY = shadow.offsetY;
  ctx.fillStyle = "rgba(0, 0, 0, 0.001)";
  ctx.fill();
  ctx.restore();
}

function clipRoundedRect(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  rect: Rect,
  radius: number
): void {
  ctx.beginPath();
  roundRect(ctx, rect.x, rect.y, rect.width, rect.height, radius);
  ctx.clip();
}

function drawZoomedScreenLayer(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  videoElement: HTMLVideoElement,
  zoomKeyframes: ZoomKeyframe[],
  videoTime: number,
  rect: Rect,
  radius: number,
  cameraMotionKeyframes: CameraMotionKeyframe[] | undefined,
  cardTransform: CardTransform,
  panZoom: CardPanZoom
): void {
  const zoom = evaluateZoomAtTime(zoomKeyframes, videoTime);
  const originXpx = rect.x + (zoom.originX / 100) * rect.width;
  const originYpx = rect.y + (zoom.originY / 100) * rect.height;

  const motion = cameraMotionKeyframes
    ? evaluateCameraMotionAtTime(cameraMotionKeyframes, videoTime)
    : { x: 0, y: 0, zoom: 1 };

  const cx = rect.x + rect.width / 2;
  const cy = rect.y + rect.height / 2;

  ctx.save();
  // Outermost of the card's transforms, and applied *before* the clip so the
  // rounded corner radius scales with the card just as `clip-path` does in the
  // preview. This carries only the Free Pan & Zoom transform; Smart Zoom is
  // deliberately not folded in — see below.
  applyCardTransform(ctx, cardTransform);
  clipRoundedRect(ctx, rect, radius);

  ctx.translate(cx + motion.x, cy + motion.y);
  ctx.scale(motion.zoom, motion.zoom);
  ctx.translate(-cx, -cy);

  /**
   * Smart Zoom is applied INSIDE the rounded clip — the video magnifies within a
   * fixed rounded window.
   *
   * That is the Cover tab's behaviour and it is what the preview does when Cover
   * is active, so the two agree. The Free tab does not use this path: it moves
   * the card itself via `applyCardTransform` above, which is outside the clip.
   *
   * The two mechanisms are alternatives selected by the mode, never composed —
   * folding both in here would double-apply the zoom. On the Free tab the
   * preview pins its inner Smart Zoom layer to `scale: 1` and feeds the same
   * scale and focus point to `PreviewCanvasPanZoom` as `directedZoom`, so the
   * card transform already carries the magnification and this block is skipped.
   */
  if (!panZoom.enabled) {
    ctx.translate(originXpx, originYpx);
    ctx.scale(zoom.scale, zoom.scale);
    ctx.translate(-originXpx, -originYpx);
  }

  ctx.drawImage(
    videoElement,
    rect.x,
    rect.y,
    rect.width,
    rect.height
  );
  ctx.restore();
}

function drawCameraLayer(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  videoTime: number,
  opts: Required<ExportCompositorOptions>,
  cardRect: Rect,
  canvasWidth: number,
  cardTransform: CardTransform
): void {
  if (
    !opts.includeCamera ||
    !opts.cameraVideoElement ||
    !opts.cameraKeyframes ||
    opts.cameraKeyframes.length <= 0 ||
    videoTime < opts.cameraStartTime ||
    videoTime > opts.cameraEndTime
  ) {
    return;
  }

  const camState = evaluateCameraAtTime(opts.cameraKeyframes, videoTime);
  if (!camState.visible) return;

  // A free-floating bubble is authored in SCENE coordinates (the preview renders
  // it as a sibling of the card), so it must not inherit the card transform.
  // The restricted bubble is a child of the card and does inherit it.
  const ridesCard = !opts.cameraFreeFloat;

  // Free float widens the boundary from the card to the whole scene canvas,
  // matching what the preview allowed. `undefined` keeps the card clamp.
  const travel = opts.cameraFreeFloat
    ? cameraTravelRangeForScene(
        { left: 0, top: 0, width: canvasWidth, height: opts.height },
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
  const camEl = opts.cameraVideoElement;
  const cameraRadius =
    opts.cameraShape === "circle" ? rect.width / 2 : rect.width * 0.12;

  // One outer bracket around all three passes so the transform cannot leak
  // between the shadow, the video and the ring stroke.
  if (ridesCard) {
    ctx.save();
    applyCardTransform(ctx, cardTransform);
  }

  ctx.save();
  ctx.beginPath();
  if (opts.cameraShape === "circle") {
    ctx.arc(rect.x + rect.width / 2, rect.y + rect.height / 2, rect.width / 2, 0, Math.PI * 2);
  } else {
    roundRect(ctx, rect.x, rect.y, rect.width, rect.height, cameraRadius);
  }
  ctx.shadowColor = "rgba(0, 0, 0, 0.28)";
  ctx.shadowBlur = Math.max(10, rect.width * 0.12);
  ctx.shadowOffsetY = Math.max(4, rect.width * 0.05);
  ctx.fillStyle = "rgba(0, 0, 0, 0.001)";
  ctx.fill();
  ctx.restore();

  ctx.save();
  ctx.beginPath();
  if (opts.cameraShape === "circle") {
    ctx.arc(rect.x + rect.width / 2, rect.y + rect.height / 2, rect.width / 2, 0, Math.PI * 2);
  } else {
    roundRect(ctx, rect.x, rect.y, rect.width, rect.height, cameraRadius);
  }
  ctx.clip();
  ctx.translate(rect.x + rect.width / 2, rect.y + rect.height / 2);
  ctx.scale(-1, 1);
  ctx.translate(-(rect.x + rect.width / 2), -(rect.y + rect.height / 2));
  if (camEl.readyState >= 2) {
    ctx.drawImage(camEl, rect.x, rect.y, rect.width, rect.height);
  }
  ctx.restore();

  ctx.save();
  ctx.beginPath();
  if (opts.cameraShape === "circle") {
    ctx.arc(rect.x + rect.width / 2, rect.y + rect.height / 2, rect.width / 2, 0, Math.PI * 2);
  } else {
    roundRect(ctx, rect.x, rect.y, rect.width, rect.height, cameraRadius);
  }
  ctx.strokeStyle = "rgba(255,255,255,0.22)";
  ctx.lineWidth = Math.max(1, canvasWidth * 0.002);
  ctx.stroke();
  ctx.restore();

  if (ridesCard) ctx.restore();
}

/**
 * Draw a single composited frame onto a CanvasRenderingContext2D.
 *
 * Composition order (back → front):
 *   1. Scene background
 *   2. Main screen video card (zoom applied here only)
 *   3. Camera overlay
 *   4. Click ripple effect
 *   5. Custom cursor overlay
 */
export function drawCompositeFrame(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  videoElement: HTMLVideoElement,
  cursorEvents: CursorReplayEvent[],
  zoomKeyframes: ZoomKeyframe[],
  videoTime: number,
  prevTime: number,
  cursorBitmap: HTMLImageElement | null,
  opts: Required<ExportCompositorOptions>,
  canvasWidth: number,
  canvasHeight: number
): void {
  const cw = canvasWidth;
  const ch = canvasHeight;
  const scenePadding = resolveScenePaddingPx(opts, cw, ch);
  const frameRect = insetRect({ x: 0, y: 0, width: cw, height: ch }, scenePadding);
  const cardRect = fitContainRect(
    videoElement.videoWidth || cw,
    videoElement.videoHeight || ch,
    frameRect
  );
  const cardRadius = clampRadius(opts.borderRadius, cardRect);
// Resolved once per frame and handed to every card-relative draw below, so
  // the video, its shadow, the restricted camera bubble and the cursor all move
  // as one unit - the same unit the preview's pan/zoom layer wraps.
  const panZoom = normalizeCardPanZoom(opts.cardPanZoom);
  /**
   * Resolved against `videoTime`, so a director-driven framing follows the keyframe
   * timeline instead of freezing at whatever the preview happened to be showing when
   * the export started. See `composeCardTransform`, and keep in step with
   * `resolveFrameCardTransform` in export-engine/frameRenderer.
   */
  const frameZoom = evaluateZoomAtTime(zoomKeyframes, videoTime);
  const cardTransform = composeCardTransform(panZoom, {
    scale: frameZoom.scale,
    anchorXPx: (frameZoom.originX / 100) * cardRect.width,
    anchorYPx: (frameZoom.originY / 100) * cardRect.height,
  });

  drawSceneBackground(ctx, opts, cw, ch);
  drawCardShadow(ctx, cardRect, cardRadius, opts.shadowStrength, cardTransform);
  drawZoomedScreenLayer(
    ctx,
    videoElement,
    zoomKeyframes,
    videoTime,
    cardRect,
    cardRadius,
    opts.cameraMotionKeyframes,
    cardTransform,
    panZoom
  );
  drawCameraLayer(ctx, videoTime, opts, cardRect, cw, cardTransform);

  // Spring-smoothed replay path, or the raw track. See resolveReplayTrack — every
  // other position consumer goes through the same helper, which is what keeps the
  // preview and the export on one trajectory.
  const replayEvents = resolveReplayTrack(
    cursorEvents,
    opts.cursorSettings?.smoothMotionEnabled,
    (opts.cursorSettings?.smoothingStrength ?? 50) / 100,
  );

  const cursorState = interpolateReplayAtTime(replayEvents, videoTime, prevTime);
  const cursorXpx = cardRect.x + (cursorState.x / 100) * cardRect.width;
  const cursorYpx = cardRect.y + (cursorState.y / 100) * cardRect.height;

  // ── Cursor rendering (new magnification system) ───────────────────────────
  const cursorSettings = opts.cursorSettings;
  const effectiveScale = cursorSettings?.scale ?? opts.cursorSizeFraction / 0.025;
  // See `frameRenderer` for why both gates are needed.
  const isVisible = (cursorSettings?.visible ?? true) && !opts.cursorCapturedInVideo;

  // Debug: log cursor settings once per export
  if (videoTime < 0.1) {
    console.log(
      `[EXPORT COMPOSITOR CURSOR] Scale=${(effectiveScale * 100).toFixed(0)}% ` +
      `visible=${isVisible} ` +
      `shadow=${cursorSettings?.shadowEnabled ?? true} ` +
      `spotlight=${cursorSettings?.spotlightEnabled ?? false} ` +
      `clickAnim=${cursorSettings?.clickAnimationEnabled ?? (opts.showClickRipple ?? true)} ` +
      `type=${cursorState.cursorType ?? "default"} ` +
      `cursorX=${cursorXpx.toFixed(0)} cursorY=${cursorYpx.toFixed(0)}`
    );
  }

  if (isVisible) {
    // Cursor coordinates are recorded relative to the recorded screen, so they
    // are card-relative and must ride the card transform — otherwise zooming
    // into a corner leaves the cursor stranded away from the content it was
    // recorded over. Wrapping the whole block keeps the hot-spot math in
    // card-local pixels, so nothing below needs to know about the transform.
    //
    // INVARIANT: this `save()` is closed by the `restore()` at the end of the
    // `isVisible` block. Do not add an early `return` between them — a leaked
    // save would corrupt every later draw in the frame.
    ctx.save();
    applyCardTransform(ctx, cardTransform);

    const cursorType: CursorType = (cursorState.cursorType as CursorType) ?? "default";

    /*
     * Same rule as the worker path, deliberately — see `cursorGlyphResolution`.
     *
     * The old inline version used `getCachedPackCursorBitmap`, which chained
     * `pack[type] → builtin[type] → builtin[default]`. That middle step meant a
     * themed pack missing a glyph exported a stock Windows arrow while the
     * preview showed the pack's own default. This path and `frameRenderer` must
     * not be able to disagree about what gets drawn.
     */
    const glyph = resolveCursorGlyph<HTMLImageElement>({
      explicit: cursorBitmap ?? null,
      pack: opts.cursorPackId ? _packCursorBitmapCache : null,
      packId: opts.cursorPackId,
      builtin: _cursorBitmapCache,
      requestedType: cursorType,
    });
    const bitmap = glyph.bitmap;

    // A pack glyph carries its own hotspot origin; reading the built-in spec
    // would offset it from its recorded position.
    const spec = needsPackHotspot(glyph.source)
      ? (() => {
          const h = getCursorHotspotFraction(
            opts.cursorPackId,
            glyph.resolvedType as CursorType
          );
          return { hotspotX: h.x, hotspotY: h.y };
        })()
      : getCursorImageSpec(glyph.resolvedType as CursorType);

    /*
     * Overshoot when the footage already carries a cursor — the baked glyph
     * cannot be removed, so the only way to end up with the studio cursor alone
     * is to paint over it. Identical to `frameRenderer`, or the two exporters
     * would disagree about cursor size.
     */
    const coverScale =
      (opts.cursorCoverRecorded ?? opts.cursorCapturedInVideo) ? CURSOR_COVER_SCALE : 1;
    const baseSize = cardRect.width * (opts.cursorSizeFraction ?? 0.025) * coverScale;

    // Shrink at speed, identically to the live recording compositor. Without
    // this a re-export would visibly differ from the recorded video.
    const speedScale = computeSpeedCursorScale(
      cursorState.velocity,
      cursorSettings?.speedScaleEnabled ?? false
    );
    const appliedScale = effectiveScale * speedScale;
    const cursorSize = baseSize * appliedScale;

    // Click animation progress
    let clickProgress = -1;
    if (cursorSettings?.clickAnimationEnabled ?? opts.showClickRipple) {
      const lastClick = cursorState.clickEvent;
      if (lastClick) {
        clickProgress = computeClickAnimationProgress(lastClick.time, videoTime);
      } else if (cursorState.activeZoom) {
        clickProgress = computeClickAnimationProgress(cursorState.activeZoom.eventTime, videoTime);
      }
    }

    if (bitmap) {
      // Motion-blur streak first, so it sits behind every other layer — the
      // same order the live compositor and the worker export path use. This
      // path previously dropped the effect entirely, so a fallback re-export
      // lost motion blur the recording had.
      if (cursorSettings?.motionBlurEnabled) {
        const trail = collectCursorTrail(
          cursorEvents,
          videoTime,
          cursorXpx,
          cursorYpx,
          cardRect,
          Math.max(MOTION_BLUR.maxSamples, cursorSettings.motionBlurSamples ?? 0) + 1
        );
        if (trail.length >= 2) {
          drawMotionBlurTrail(
            ctx,
            bitmap,
            computeMotionBlurTrail(trail, {
              strength: cursorSettings.motionBlurStrength,
              sampleCount: cursorSettings.motionBlurSamples,
              regionWidthPx: cardRect.width,
              regionHeightPx: cardRect.height,
            }),
            { x: spec.hotspotX, y: spec.hotspotY },
            baseSize * appliedScale
          );
        }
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
          clickAnimationEnabled: cursorSettings?.clickAnimationEnabled ?? (opts.showClickRipple ?? true),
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

// ─────────────────────────────────────────────────────────────────────────────
// Export compositor — renders to MediaRecorder output blob
// ─────────────────────────────────────────────────────────────────────────────

export interface ExportResult {
  blob: Blob;
  mimeType: string;
  durationMs: number;
  fileSizeBytes: number;
}

/**
 * Export a composited video with custom cursor overlaid and zoom applied.
 *
 * The export process:
 *  1. Creates an OffscreenCanvas (or regular Canvas) at target resolution
 *  2. Plays the source video element frame-by-frame (via requestVideoFrameCallback
 *     or fallback timeupdate)
 *  3. Each frame: evaluates cursor position + zoom from the telemetry
 *  4. Draws the composite frame onto the canvas
 *  5. Captures the canvas as a MediaStream and encodes via MediaRecorder
 *
 * @param videoElement  The source <video> element with the recorded URL
 * @param dataset       Preprocessed cursor telemetry dataset
 * @param keyframes     Auto-generated zoom keyframes
 * @param opts          Export options
 * @param onProgress    Progress callback
 * @param signal        AbortSignal to cancel export
 */
export async function exportCompositeVideo(
  videoElement: HTMLVideoElement,
  dataset: CursorDataset,
  keyframes: ZoomKeyframe[],
  opts: ExportCompositorOptions = {},
  onProgress?: (p: ExportProgress) => void,
  signal?: AbortSignal
): Promise<ExportResult> {
  const options: Required<ExportCompositorOptions> = {
    width: (Number(opts.width) || 0) > 0 ? Number(opts.width) : 1280,
    height: (Number(opts.height) || 0) > 0 ? Number(opts.height) : 720,
    fps: Number(opts.fps) || 30,
    cursorSizeFraction: opts.cursorSizeFraction ?? 0.025,
    showClickRipple: opts.showClickRipple ?? true,
    scenePaddingPx: opts.scenePaddingPx ?? opts.backgroundPadding ?? 0,
    backgroundFill: opts.backgroundFill ?? {
      kind: "solid",
      color: opts.backgroundColor ?? "#000000",
    },
    backgroundMode: opts.backgroundMode ?? "color",
    shaderConfig: opts.shaderConfig ?? { kind: "linewaves" } as ShaderConfig,
    shaderBackgroundImage: opts.shaderBackgroundImage ?? null,
    shadowStrength: opts.shadowStrength ?? 0,
    backgroundPadding: opts.backgroundPadding ?? 0,
    backgroundColor: opts.backgroundColor ?? "#000000",
    borderRadius: opts.borderRadius ?? 0,
    startTime: opts.startTime ?? 0,
    endTime: opts.endTime ?? videoElement.duration,
    cameraStartTime: opts.cameraStartTime ?? 0,
    cameraEndTime: opts.cameraEndTime ?? videoElement.duration,
    cameraVideoElement: opts.cameraVideoElement ?? null,
    cameraKeyframes: opts.cameraKeyframes ?? [],
    includeCamera: opts.includeCamera ?? false,
    includeAudio: opts.includeAudio ?? true,
    cameraShape: opts.cameraShape ?? "circle",
    cameraFreeFloat: opts.cameraFreeFloat ?? false,
    cardPanZoom: normalizeCardPanZoom(opts.cardPanZoom),
    cursorSettings: opts.cursorSettings,
    cursorCapturedInVideo: opts.cursorCapturedInVideo ?? false,
    cursorCoverRecorded: opts.cursorCoverRecorded ?? opts.cursorCapturedInVideo ?? false,
    cursorCleanupEnabled: opts.cursorCleanupEnabled ?? false,
    cursorPackId: opts.cursorPackId ?? null,
    cameraMotionKeyframes: opts.cameraMotionKeyframes,
  };

  const { width: cw, height: ch, fps } = options;

  // ── Convert dataset to replay events ──────────────────────────────────────
  const cursorEvents: CursorReplayEvent[] = legacyEventsToReplay(
    dataset.samples.map((s) => ({ t: s.t, x: s.x, y: s.y, click: s.click, cursorType: s.cursorType }))
  );

  // ── Load cursor bitmaps ───────────────────────────────────────────────────
  let cursorBitmap: HTMLImageElement | null = null;
  try {
    await preloadCursorBitmapsForExport();
    // Default fallback bitmap for legacy code paths
    cursorBitmap = getCachedCursorBitmap("default");
  } catch {
    console.warn("[Export] Failed to load cursor bitmaps — cursor will be omitted");
  }

  // ── Create canvas ─────────────────────────────────────────────────────────
  const canvas = document.createElement("canvas");
  canvas.width = cw;
  canvas.height = ch;
  const ctx = canvas.getContext("2d", { alpha: false });
  if (!ctx) throw new Error("Failed to get 2D canvas context for export");
  // ✅ Set once before the render loop — never inside the loop
  setupExportContext(ctx);

  // ── Setup MediaRecorder ───────────────────────────────────────────────────
  const stream = canvas.captureStream(fps);
  const mimeType = MediaRecorder.isTypeSupported("video/webm;codecs=vp9")
    ? "video/webm;codecs=vp9"
    : "video/webm";

  const chunks: Blob[] = [];
  const recorder = new MediaRecorder(stream, {
    mimeType,
    videoBitsPerSecond: 6_000_000,
  });

  recorder.ondataavailable = (e) => {
    if (e.data.size > 0) chunks.push(e.data);
  };

  // ── Promise wrapper for export completion ─────────────────────────────────
  return new Promise((resolve, reject) => {
    const startMs = Date.now();
    let prevTime = -1;
    let frameCount = 0;
    let rafHandle: number | null = null;
    let lastRafTime = 0;

    const duration = Number(videoElement.duration || dataset.duration) || 0;
    const safeFps = Number(fps) || 30;
    const totalFrames = Math.floor((duration || 0) * (safeFps || 0));
    console.log("[ExportCompositor] frame calculation", {
      duration,
      fps: safeFps,
      zoom: keyframes.length,
      timelineLength: totalFrames,
    });
    if (totalFrames <= 0) {
      console.warn("[ExportCompositor] Invalid frames:", { duration, fps: safeFps });
      reject(new Error("[ExportCompositor] Invalid frame count"));
      return;
    }
    const frameInterval = 1000 / safeFps; // ms between frames

    recorder.onstop = () => {
      const blob = new Blob(chunks, { type: mimeType });
      resolve({
        blob,
        mimeType,
        durationMs: Date.now() - startMs,
        fileSizeBytes: blob.size,
      });
    };

    recorder.onerror = (e) => reject(e);

    const tick = (rafTime: number) => {
      if (signal?.aborted) {
        if (rafHandle) cancelAnimationFrame(rafHandle);
        recorder.stop();
        reject(new DOMException("Export cancelled", "AbortError"));
        return;
      }

      // Throttle to target FPS — prevents over-rendering
      const elapsed = rafTime - lastRafTime;
      if (elapsed < frameInterval) {
        rafHandle = requestAnimationFrame(tick);
        return;
      }
      lastRafTime = rafTime - (elapsed % frameInterval);

      // ── Frame-index time source — deterministic, never drifts ──────────────
      // Use frame index / fps instead of videoElement.currentTime so export
      // timing is frame-accurate and not subject to video seek jitter.
      const frametime = frameCount / safeFps;
      // Clamp to actual video duration to avoid overshooting
      const vt = Math.min(frametime, duration);

      // Seek the video element to match the frame time for accurate rendering.
      // Only seek when there's a meaningful difference to avoid unnecessary seeks.
      if (Math.abs(videoElement.currentTime - vt) > 1.5 / safeFps) {
        videoElement.currentTime = vt;
      }

      // Skip frame if video is not yet decoded (prevents black frames)
      if (videoElement.readyState < 2) {
        rafHandle = requestAnimationFrame(tick);
        return;
      }

      drawCompositeFrame(
        ctx,
        videoElement,
        cursorEvents,
        keyframes,
        vt,
        prevTime,
        cursorBitmap,
        options,
        cw,
        ch
      );

      prevTime = vt;
      frameCount++;

      const percentComplete = Math.min(100, (vt / duration) * 100);
      const elapsedMs = Date.now() - startMs;
      const estimatedRemainingMs =
        percentComplete > 0
          ? (elapsedMs / percentComplete) * (100 - percentComplete)
          : 0;

      onProgress?.({
        currentFrame: frameCount,
        totalFrames,
        percentComplete,
        elapsedMs,
        estimatedRemainingMs,
      });

      if (vt >= duration - 1 / safeFps || videoElement.ended || frameCount >= totalFrames) {
        recorder.stop();
        return;
      }

      rafHandle = requestAnimationFrame(tick);
    };

    // ── Preload first frame to avoid blank start ──────────────────────────────
    // Seek to a small offset before playing so the first frame is decoded
    const startExport = () => {
      recorder.start(100);
      videoElement.play().then(() => {
        rafHandle = requestAnimationFrame(tick);
      }).catch(reject);
    };

    // Seek to a tiny offset to ensure the first video frame is decoded
    videoElement.currentTime = 0.01;
    if (videoElement.readyState >= 3) {
      startExport();
    } else {
      videoElement.addEventListener("canplay", () => startExport(), { once: true });
    }
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Polyfill for ctx.roundRect which is not available in all browsers.
 */
function roundRect(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

/**
 * Try to suppress the system cursor in a screen capture MediaStreamTrack.
 *
 * Browser support:
 *  - Chrome 94+: `cursor: "never"` in getDisplayMedia constraints hides the
 *    system cursor from the captured stream.
 *  - Older Chrome / Firefox: not supported — the cursor may appear in the video.
 *    In this case, we rely on the cursor overlay compositing to visually replace it.
 *
 * Returns the track's actual cursor policy after negotiation.
 */
export async function requestScreenCaptureWithoutCursor(): Promise<MediaStream | null> {
  try {
    const stream = await navigator.mediaDevices.getDisplayMedia({
      video: {
        // @ts-ignore — "cursor" is a non-standard constraint (Chrome-only)
        cursor: "never",
        displaySurface: "monitor",
      },
      audio: false,
    });
    return stream;
  } catch (e) {
    console.warn("[CursorCapture] getDisplayMedia with cursor:never failed:", e);
    // Fall back to standard capture
    try {
      return await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: false,
      });
    } catch {
      return null;
    }
  }
}

/**
 * Check whether the browser supports hiding the cursor in screen capture.
 * Used to show a warning in the UI if the feature is not available.
 */
export function isCursorSuppressedInCapture(): boolean {
  // MediaTrackSupportedConstraints.cursor is Chrome-only
  if (typeof navigator === "undefined" || !navigator.mediaDevices) return false;
  const supported = navigator.mediaDevices.getSupportedConstraints();
  // @ts-ignore
  return !!(supported as Record<string, boolean>).cursor;
}
