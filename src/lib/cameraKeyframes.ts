/**
 * cameraKeyframes.ts
 *
 * Timeline-based camera layer system.
 *
 * The camera is treated as a separate render layer that composites on top
 * of the screen video at export time. In preview, it is rendered as a CSS
 * overlay (no transforms, no zoom — pure top/left positioning only).
 *
 * Architecture
 * ────────────
 *   CameraKeyframe[]  → evaluateCameraAtTime()  → CameraState
 *
 *   Preview:  <CameraOverlay style={{ top, left }} />
 *   Export:   ctx.drawImage(cameraVideoEl, x, y, width, height)
 */

// ─────────────────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A single keyframe for the camera layer.
 * All positional values are percentages [0–100] of the composition area.
 */
export type CameraKeyframe = {
  /** Time in seconds from recording start */
  time: number;
  /** X position as % of container width (left edge of camera) */
  x: number;
  /** Y position as % of container height (top edge of camera) */
  y: number;
  /** Size scale: 1.0 = default size, larger = bigger camera */
  scale: number;
  /** Whether camera is visible at this keyframe */
  visible: boolean;
};

/**
 * Evaluated camera state at a specific point in time.
 * Used by both preview (CSS) and export (canvas drawImage).
 */
export type CameraState = {
  x: number;        // % of container width
  y: number;        // % of container height
  scale: number;    // size multiplier
  visible: boolean;
};

/** Default camera keyframe (bottom-right corner) */
export const DEFAULT_CAMERA_KEYFRAME: CameraKeyframe = {
  time: 0,
  x: 72,   // right side
  y: 65,   // bottom area
  scale: 1,
  visible: true,
};

// ─────────────────────────────────────────────────────────────────────────────
// Interpolation
// ─────────────────────────────────────────────────────────────────────────────

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/**
 * Evaluate camera state at `time` by interpolating between keyframes.
 *
 * - If no keyframes: returns default (bottom-right, visible).
 * - If before first keyframe: returns first keyframe values.
 * - If after last keyframe: returns last keyframe values.
 * - Between keyframes: linearly interpolates x, y, scale; snaps visible.
 */
export function evaluateCameraAtTime(
  keyframes: CameraKeyframe[],
  time: number
): CameraState {
  if (keyframes.length === 0) {
    return {
      x: DEFAULT_CAMERA_KEYFRAME.x,
      y: DEFAULT_CAMERA_KEYFRAME.y,
      scale: 1,
      visible: true,
    };
  }

  if (keyframes.length === 1) {
    const kf = keyframes[0];
    return { x: kf.x, y: kf.y, scale: kf.scale, visible: kf.visible };
  }

  // Sort by time (defensive — callers should keep sorted)
  const sorted = [...keyframes].sort((a, b) => a.time - b.time);

  // Before first keyframe
  if (time <= sorted[0].time) {
    const kf = sorted[0];
    return { x: kf.x, y: kf.y, scale: kf.scale, visible: kf.visible };
  }

  // After last keyframe
  if (time >= sorted[sorted.length - 1].time) {
    const kf = sorted[sorted.length - 1];
    return { x: kf.x, y: kf.y, scale: kf.scale, visible: kf.visible };
  }

  // Find surrounding keyframes
  let prev = sorted[0];
  let next = sorted[1];
  for (let i = 0; i < sorted.length - 1; i++) {
    if (time >= sorted[i].time && time <= sorted[i + 1].time) {
      prev = sorted[i];
      next = sorted[i + 1];
      break;
    }
  }

  const span = next.time - prev.time;
  const t = span > 0 ? (time - prev.time) / span : 0;

  return {
    x: lerp(prev.x, next.x, t),
    y: lerp(prev.y, next.y, t),
    scale: lerp(prev.scale, next.scale, t),
    // Visibility snaps to the destination keyframe value at midpoint
    visible: t < 0.5 ? prev.visible : next.visible,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Pixel helpers
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Base camera size in pixels at scale=1. The camera bubble occupies ~20% of
 * the smaller composition edge so it reads well at any resolution.
 */
export const BASE_CAMERA_SIZE_FRACTION = 0.22; // 22% of short edge

/**
 * Bubble size in pixels for a container and scale. Shared so the travel range
 * and `cameraPxRect` can never disagree about how big the bubble is.
 */
export function cameraBubbleSize(
  containerW: number,
  containerH: number,
  scale: number
): number {
  return (
    Math.min(containerW, containerH) * BASE_CAMERA_SIZE_FRACTION * scale
  );
}

/**
 * Travel limits for the camera bubble's top-left corner, as percentages of the
 * container the bubble is being placed into.
 *
 * Omit a field to get the default: `min` 0 (flush with the left/top edge),
 * `max` `100 - sizePct` (the whole bubble stays inside the container). Callers
 * that don't pass a range therefore keep the original cover-locked behaviour
 * byte-for-byte; free-float mode passes a wider range to let the bubble leave
 * the cover card and travel across the surrounding preview zone.
 */
export type CameraTravelRange = {
  minXPct?: number;
  maxXPct?: number;
  minYPct?: number;
  maxYPct?: number;
};

/** Plain rect shape shared by DOMRect and our measured snapshots. */
export type CameraRectLike = {
  left: number;
  top: number;
  width: number;
  height: number;
};

/**
 * Build the travel range that lets the camera bubble leave the cover card and
 * travel across `zoneRect`.
 *
 * The bubble's x/y are always stored card-relative (the export compositor reads
 * them that way), so the zone's pixel edges are converted into card-relative
 * percentages. One representation then serves both the portal-placed preview
 * bubble and the offscreen canvas draw.
 *
 * `bubblePx` is the bubble's rendered size in pixels, so the max edges keep the
 * bubble fully inside the zone instead of letting half of it hang off.
 */
export function cameraTravelRangeForZone(
  cardRect: CameraRectLike,
  zoneRect: CameraRectLike,
  bubblePx: number
): Required<CameraTravelRange> {
  const toPctX = (px: number) => ((px - cardRect.left) / cardRect.width) * 100;
  const toPctY = (px: number) => ((px - cardRect.top) / cardRect.height) * 100;

  return {
    minXPct: toPctX(zoneRect.left),
    maxXPct: toPctX(zoneRect.left + zoneRect.width - bubblePx),
    minYPct: toPctY(zoneRect.top),
    maxYPct: toPctY(zoneRect.top + zoneRect.height - bubblePx),
  };
}

/**
 * The same range, derived from an exported frame's own geometry.
 *
 * The output canvas *is* the scene — the card is inset inside it by
 * `scenePaddingPx` — which is exactly how the preview is laid out (the
 * composition is the scene, the card is inset inside it by `cardPaddingPx`).
 * So the boundary here is the full canvas, and free-float positions authored in
 * the preview land in the same spot on the exported frame.
 */
export function cameraTravelRangeForScene(
  canvas: CameraRectLike,
  card: CameraRectLike,
  scale: number
): Required<CameraTravelRange> {
  return cameraTravelRangeForZone(
    card,
    canvas,
    cameraBubbleSize(card.width, card.height, scale)
  );
}

/**
 * The preview's scene geometry, in the scene's own pixel space.
 *
 * The DOM nesting is fixed and knowable, so this needs no measurement:
 *
 *   .composition                       the scene — 1:1 with the exported canvas
 *     └─ PreviewCanvasPanZoom          viewport = the scene, cover = inset by padding
 *         └─ preview-frame.dynamic     contain-fit video — the card, centred
 *
 * `frameW/frameH` is the padded frame (the reported viewport minus `padding`) and
 * `cardW/cardH` is the already-computed contain-fit result, so the card's offset
 * inside the scene is pure arithmetic. Deriving it beats reading
 * `getBoundingClientRect`: no layout thrash, and no viewport/scroll bookkeeping
 * that a fixed-position overlay would otherwise need to stay glued to the preview.
 *
 * NOTE: this describes the geometry the *bubble keyframes are authored against*.
 * In the editor's Free Pan & Zoom mode the card itself additionally carries a
 * user transform — see `cardPanZoom.ts`. The restricted bubble rides it and the
 * free-floating one does not; either way the numbers here stay in scene space,
 * which is what keeps the two renderers agreeing.
 *
 * Returns null until the editor has measured, so callers can skip rendering
 * rather than place the bubble at 0,0.
 */
export function cameraSceneLayout(
  frameW: number,
  frameH: number,
  cardW: number,
  cardH: number,
  padding: number
): { card: CameraRectLike; scene: CameraRectLike } | null {
  if (frameW <= 0 || frameH <= 0 || cardW <= 0 || cardH <= 0) return null;

  const pad = Math.max(0, padding);

  return {
    // The card is centred inside `frameRef`, which is itself inset by `padding`.
    card: {
      left: pad + (frameW - cardW) / 2,
      top: pad + (frameH - cardH) / 2,
      width: cardW,
      height: cardH,
    },
    // `frameRef` inset by `padding` on all four sides, so the scene is that much
    // larger in each axis.
    scene: {
      left: 0,
      top: 0,
      width: frameW + pad * 2,
      height: frameH + pad * 2,
    },
  };
}

/**
 * Convert a CameraState + container dimensions → pixel rect for canvas drawImage.
 * The x/y are %-based top-left positions; width/height are derived from scale.
 *
 * Position is clamped so the camera bubble never exits the container bounds.
 * Pass `travel` to widen those bounds (see `cameraTravelRangeForZone`).
 */
export function cameraPxRect(
  state: CameraState,
  containerW: number,
  containerH: number,
  travel?: CameraTravelRange
): { x: number; y: number; width: number; height: number } {
  const shortEdge = Math.min(containerW, containerH);
  const baseSize = shortEdge * BASE_CAMERA_SIZE_FRACTION * state.scale;

  const rawX = (state.x / 100) * containerW;
  const rawY = (state.y / 100) * containerH;

  const minX =
    travel?.minXPct != null ? (travel.minXPct / 100) * containerW : 0;
  const minY =
    travel?.minYPct != null ? (travel.minYPct / 100) * containerH : 0;
  const maxX =
    travel?.maxXPct != null
      ? (travel.maxXPct / 100) * containerW
      : Math.max(0, containerW - baseSize);
  const maxY =
    travel?.maxYPct != null
      ? (travel.maxYPct / 100) * containerH
      : Math.max(0, containerH - baseSize);

  // Clamp so the camera bubble never goes off-screen
  return {
    x: Math.max(minX, Math.min(rawX, maxX)),
    y: Math.max(minY, Math.min(rawY, maxY)),
    width: baseSize,
    height: baseSize,
  };
}

/**
 * Clamp camera percentage positions so the bubble stays within [0, 100 - sizeAsPct].
 * Call this after computing x/y from user interaction before storing a keyframe.
 *
 * Pass `travel` to clamp against a different container than the cover card.
 */
export function clampCameraPosition(
  x: number,
  y: number,
  scale: number,
  travel?: CameraTravelRange
): { x: number; y: number } {
  // Size as % of container — must not let the left edge push the bubble out
  const sizePct = BASE_CAMERA_SIZE_FRACTION * scale * 100;
  const minX = travel?.minXPct ?? 0;
  const minY = travel?.minYPct ?? 0;
  const maxX = travel?.maxXPct ?? Math.max(0, 100 - sizePct);
  const maxY = travel?.maxYPct ?? Math.max(0, 100 - sizePct);
  return {
    x: Math.max(minX, Math.min(x, maxX)),
    y: Math.max(minY, Math.min(y, maxY)),
  };
}
