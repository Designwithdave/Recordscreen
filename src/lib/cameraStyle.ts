/**
 * cameraStyle.ts
 *
 * How the camera bubble looks, modelled on Screen Studio's Camera panel:
 *
 *   Shape                Circle · Square · Horizontal (16:9) · Vertical (4:5)
 *                        · Original (the camera's own proportions)
 *   Roundness            square corners (0) … fully round (1): a circle for
 *                        Circle/Square, an oval for the others
 *   Opacity              the bubble's opacity in Camera overlay
 *   Mirror camera        flip horizontally
 *   Camera during zoom   shrink the bubble while the screen is zoomed in,
 *                        to `zoomSize` of its size, tucking into its corner
 *                        (Screen Studio: 80%, corner gap halved)
 *
 * These are whole-video settings. The editor preview and both export
 * renderers read them through the helpers below, so the three agree.
 */

/** Bubble shape, as in Screenity's Camera panel. */
export type CameraShape = "circle" | "square" | "horizontal" | "vertical" | "original";

export const CAMERA_SHAPES: ReadonlyArray<{ value: CameraShape; label: string }> = [
  { value: "circle", label: "Circle" },
  { value: "square", label: "Square" },
  { value: "horizontal", label: "Horizontal" },
  { value: "vertical", label: "Vertical" },
  { value: "original", label: "Original" },
];

export function isCameraShape(value: unknown): value is CameraShape {
  return CAMERA_SHAPES.some((option) => option.value === value);
}

export interface CameraStyle {
  /** Bubble shape. Circle is always fully round; the others use `roundness`. */
  shape: CameraShape;
  /** 0 = square corners, 1 = fully round (circle, or oval for wide/tall shapes). */
  roundness: number;
  /** Bubble opacity in Camera overlay, 0.1 … 1. */
  opacity: number;
  mirror: boolean;
  shrinkDuringZoom: boolean;
  /** Bubble size while fully zoomed in, as a fraction of its normal size. */
  zoomSize: number;
}

export const DEFAULT_CAMERA_STYLE: CameraStyle = {
  shape: "circle",
  roundness: 1,
  opacity: 1,
  // The export has always flipped the camera like a selfie view, so existing
  // projects keep exporting the same way.
  mirror: true,
  shrinkDuringZoom: true,
  zoomSize: 0.8,
};

/** Roundness the old Circle / Rectangle choice maps to. */
export const LEGACY_RECTANGLE_ROUNDNESS = 0.24;

/**
 * Zoom scale at which the bubble reaches its smallest size: the default click
 * zoom, so the bubble shrinks for the whole push-in, in step with it.
 */
const FULL_SHRINK_AT_ZOOM = 1.85;

/** Gap to the corner's edges at full shrink, as a share of the normal gap. */
const ZOOMED_CORNER_GAP = 0.5;

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

/** Fill in and clamp a stored style; `legacyShape` seeds roundness for old saves. */
export function normalizeCameraStyle(
  partial: Partial<CameraStyle> | null | undefined,
  legacyShape?: "ellipse" | "rectangle" | "circle" | "rounded"
): CameraStyle {
  const legacyRoundness =
    legacyShape === "rectangle" || legacyShape === "rounded"
      ? LEGACY_RECTANGLE_ROUNDNESS
      : DEFAULT_CAMERA_STYLE.roundness;
  const roundnessValue = Number(partial?.roundness);
  const roundness = Number.isFinite(roundnessValue) ? clamp01(roundnessValue) : legacyRoundness;
  const zoomSize = Number(partial?.zoomSize);
  const opacity = Number(partial?.opacity);
  return {
    // Saves from before shapes existed: fully round was a circle, anything
    // else a rounded square — the same picture as before.
    shape: isCameraShape(partial?.shape) ? partial.shape : roundness >= 0.999 ? "circle" : "square",
    roundness,
    opacity: Number.isFinite(opacity) ? Math.min(1, Math.max(0.1, opacity)) : DEFAULT_CAMERA_STYLE.opacity,
    mirror: typeof partial?.mirror === "boolean" ? partial.mirror : DEFAULT_CAMERA_STYLE.mirror,
    shrinkDuringZoom:
      typeof partial?.shrinkDuringZoom === "boolean"
        ? partial.shrinkDuringZoom
        : DEFAULT_CAMERA_STYLE.shrinkDuringZoom,
    zoomSize: Number.isFinite(zoomSize)
      ? Math.min(1, Math.max(0.3, zoomSize))
      : DEFAULT_CAMERA_STYLE.zoomSize,
  };
}

/** Roundness actually drawn: Circle is always fully round. */
export function effectiveRoundness(style: Pick<CameraStyle, "roundness"> & Partial<Pick<CameraStyle, "shape">>): number {
  return style.shape === "circle" ? 1 : clamp01(style.roundness);
}

/** Corner radius for a bubble of this size (along its short side). */
export function cameraCornerRadius(
  style: Pick<CameraStyle, "roundness"> & Partial<Pick<CameraStyle, "shape">>,
  width: number,
  height: number
): number {
  return (effectiveRoundness(style) * Math.min(width, height)) / 2;
}

/**
 * Elliptical corner radii, like CSS `border-radius: R% / R%`: at full
 * roundness a square becomes a circle and a wide or tall bubble an oval.
 */
export function cameraCornerRadii(
  style: Pick<CameraStyle, "roundness"> & Partial<Pick<CameraStyle, "shape">>,
  width: number,
  height: number
): { radiusX: number; radiusY: number } {
  const r = effectiveRoundness(style) / 2;
  return { radiusX: r * width, radiusY: r * height };
}

/** Width / height of a shape. `cameraAspect` is the camera video's own. */
export function cameraShapeAspect(shape: CameraShape, cameraAspect = 16 / 9): number {
  switch (shape) {
    case "horizontal":
      return 16 / 9;
    case "vertical":
      return 4 / 5;
    case "original":
      return Number.isFinite(cameraAspect) && cameraAspect > 0 ? cameraAspect : 16 / 9;
    default:
      return 1;
  }
}

/** Where a bubble sits in its bounds, per axis: start / centre / end. */
export interface BubbleAnchor {
  x: "start" | "center" | "end";
  y: "start" | "center" | "end";
}

/** Within this share of the bounds' size from the middle counts as centred. */
const CENTER_BAND = 0.12;

export function bubbleAnchor(rect: BubbleRect, bounds: BubbleRect): BubbleAnchor {
  const dx = rect.x + rect.width / 2 - (bounds.x + bounds.width / 2);
  const dy = rect.y + rect.height / 2 - (bounds.y + bounds.height / 2);
  return {
    x: Math.abs(dx) <= bounds.width * CENTER_BAND ? "center" : dx > 0 ? "end" : "start",
    y: Math.abs(dy) <= bounds.height * CENTER_BAND ? "center" : dy > 0 ? "end" : "start",
  };
}

/**
 * Give the bubble its shape: same area as the square slot it was placed in,
 * anchored the way the slot sits (a bottom-right bubble keeps its right and
 * bottom gaps, a centred one stays centred), and kept inside `bounds`.
 */
export function shapeBubble(slot: BubbleRect, aspect: number, bounds: BubbleRect): BubbleRect {
  if (!(aspect > 0) || Math.abs(aspect - 1) < 1e-3) return slot;
  const side = Math.sqrt(slot.width * slot.height);
  let w = side * Math.sqrt(aspect);
  let h = side / Math.sqrt(aspect);
  const fit = Math.min(1, bounds.width / w, bounds.height / h);
  w *= fit;
  h *= fit;
  const anchor = bubbleAnchor(slot, bounds);
  const place = (a: "start" | "center" | "end", start: number, size: number, newSize: number) =>
    a === "start" ? start : a === "end" ? start + size - newSize : start + (size - newSize) / 2;
  let x = place(anchor.x, slot.x, slot.width, w);
  let y = place(anchor.y, slot.y, slot.height, h);
  x = Math.min(bounds.x + bounds.width - w, Math.max(bounds.x, x));
  y = Math.min(bounds.y + bounds.height - h, Math.max(bounds.y, y));
  return { x, y, width: w, height: h };
}

// ─────────────────────────────────────────────────────────────────────────────
// Position: a 3 × 3 grid
// ─────────────────────────────────────────────────────────────────────────────

export type CameraPosition =
  | "top-left"
  | "top-center"
  | "top-right"
  | "middle-left"
  | "center"
  | "middle-right"
  | "bottom-left"
  | "bottom-center"
  | "bottom-right";

export const CAMERA_POSITIONS: ReadonlyArray<{ value: CameraPosition; label: string }> = [
  { value: "top-left", label: "Top left" },
  { value: "top-center", label: "Top centre" },
  { value: "top-right", label: "Top right" },
  { value: "middle-left", label: "Middle left" },
  { value: "center", label: "Centre" },
  { value: "middle-right", label: "Middle right" },
  { value: "bottom-left", label: "Bottom left" },
  { value: "bottom-center", label: "Bottom centre" },
  { value: "bottom-right", label: "Bottom right" },
];

/** Gap between the bubble and the edges, as a share of the short edge. */
export const CAMERA_EDGE_INSET = 0.04;

/**
 * Top-left of the bubble's square slot, in % of the container, for a grid
 * position. The gap to the edges is the same on every side (it used to be
 * wider on the right of a landscape card).
 */
export function cameraPositionPct(
  position: CameraPosition,
  slotSize: number,
  containerW: number,
  containerH: number
): { x: number; y: number } {
  const inset = Math.min(containerW, containerH) * CAMERA_EDGE_INSET;
  const [v, hRaw] = position === "center" ? ["middle", "center"] : position.split("-");
  const h = hRaw ?? "center";
  const px =
    h === "left" ? inset : h === "right" ? containerW - slotSize - inset : (containerW - slotSize) / 2;
  const py =
    v === "top" ? inset : v === "bottom" ? containerH - slotSize - inset : (containerH - slotSize) / 2;
  return {
    x: containerW > 0 ? (px / containerW) * 100 : 0,
    y: containerH > 0 ? (py / containerH) * 100 : 0,
  };
}

/** The grid position a bubble is nearest to. */
export function cameraPositionOf(rect: BubbleRect, bounds: BubbleRect): CameraPosition {
  const a = bubbleAnchor(rect, bounds);
  const v = a.y === "start" ? "top" : a.y === "end" ? "bottom" : "middle";
  const h = a.x === "start" ? "left" : a.x === "end" ? "right" : "center";
  if (v === "middle" && h === "center") return "center";
  return `${v}-${h}` as CameraPosition;
}

/**
 * How big the bubble is at this zoom scale, as a fraction of its normal size.
 * Follows the zoom's own animation, so the bubble eases in and out with it.
 */
export function cameraZoomFactor(
  style: Pick<CameraStyle, "shrinkDuringZoom" | "zoomSize">,
  zoomScale: number
): number {
  return 1 - (1 - style.zoomSize) * cameraZoomProgress(style, zoomScale);
}

/**
 * 0 → 1 as the zoom goes from 1× to full shrink. Linear in log(scale), the
 * same space the camera spring moves in, so the bubble moves with the zoom
 * instead of finishing early.
 */
export function cameraZoomProgress(
  style: Pick<CameraStyle, "shrinkDuringZoom">,
  zoomScale: number
): number {
  if (!style.shrinkDuringZoom || !Number.isFinite(zoomScale) || zoomScale <= 1) return 0;
  return clamp01(Math.log(zoomScale) / Math.log(FULL_SHRINK_AT_ZOOM));
}

export interface BubbleRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Scale the bubble by `factor` toward the corner of `bounds` it sits nearest,
 * so a bubble in the bottom-right stays tucked into the bottom-right as it
 * shrinks.
 */
export function shrinkBubbleTowardCorner(
  rect: BubbleRect,
  factor: number,
  bounds: BubbleRect,
  /** Scales the gap between the bubble and its corner's edges (1 = unchanged). */
  gapFactor = 1
): BubbleRect {
  if (factor >= 0.9999 && gapFactor >= 0.9999) return rect;
  const w = rect.width * factor;
  const h = rect.height * factor;
  const anchor = bubbleAnchor(rect, bounds);
  const g = Math.max(0, gapFactor);
  const axis = (
    a: "start" | "center" | "end",
    start: number,
    size: number,
    boundStart: number,
    boundSize: number,
    newSize: number
  ) => {
    // A centred bubble shrinks about its middle.
    if (a === "center") return start + (size - newSize) / 2;
    const gap = a === "end" ? boundStart + boundSize - (start + size) : start - boundStart;
    // Only pull in toward the edge; a bubble placed past it stays where it is.
    const newGap = gap > 0 ? gap * g : gap;
    return a === "end" ? boundStart + boundSize - newGap - newSize : boundStart + newGap;
  };
  return {
    x: axis(anchor.x, rect.x, rect.width, bounds.x, bounds.width, w),
    y: axis(anchor.y, rect.y, rect.height, bounds.y, bounds.height, h),
    width: w,
    height: h,
  };
}

/**
 * The bubble to draw, given its square slot (from the keyframes), the zoom and
 * the camera's own aspect (for Original): shaped, shrunk for the zoom, with
 * its corner radii. `radius` is the short-side radius, used where a single
 * value is needed (layout transitions).
 */
export function styledBubble(
  rect: BubbleRect,
  bounds: BubbleRect,
  style: CameraStyle,
  zoomScale: number,
  cameraAspect = 16 / 9
): { rect: BubbleRect; radius: number; radiusX: number; radiusY: number } {
  const shaped = shapeBubble(rect, cameraShapeAspect(style.shape ?? "circle", cameraAspect), bounds);
  const progress = cameraZoomProgress(style, zoomScale);
  const shrunk = shrinkBubbleTowardCorner(
    shaped,
    1 - (1 - style.zoomSize) * progress,
    bounds,
    1 - (1 - ZOOMED_CORNER_GAP) * progress
  );
  return {
    rect: shrunk,
    radius: cameraCornerRadius(style, shrunk.width, shrunk.height),
    ...cameraCornerRadii(style, shrunk.width, shrunk.height),
  };
}

/** CSS `border-radius` for a styled bubble, matching `bubblePath`. */
export function bubbleCssRadius(bubble: { radiusX: number; radiusY: number }): string {
  return `${bubble.radiusX}px / ${bubble.radiusY}px`;
}

/**
 * Rounded-rect path; a square at radius = side / 2 is a circle. Corners are
 * cubic quarter-circles (the same curve CSS `border-radius` draws), built from
 * moveTo/lineTo/bezierCurveTo only so it works with any Path2D.
 */
export function bubblePath(rect: BubbleRect, radius: number, radiusY = radius): Path2D {
  const p = new Path2D();
  // Elliptical corners (rx across, ry down), like CSS `border-radius: rx / ry`.
  const rx = Math.max(0, Math.min(radius, rect.width / 2));
  const ry = Math.max(0, Math.min(radiusY, rect.height / 2));
  const kx = rx * 0.5522847498;
  const ky = ry * 0.5522847498;
  const { x, y, width: w, height: h } = rect;
  p.moveTo(x + rx, y);
  p.lineTo(x + w - rx, y);
  p.bezierCurveTo(x + w - rx + kx, y, x + w, y + ry - ky, x + w, y + ry);
  p.lineTo(x + w, y + h - ry);
  p.bezierCurveTo(x + w, y + h - ry + ky, x + w - rx + kx, y + h, x + w - rx, y + h);
  p.lineTo(x + rx, y + h);
  p.bezierCurveTo(x + rx - kx, y + h, x, y + h - ry + ky, x, y + h - ry);
  p.lineTo(x, y + ry);
  p.bezierCurveTo(x, y + ry - ky, x + rx - kx, y, x + rx, y);
  p.closePath();
  return p;
}
