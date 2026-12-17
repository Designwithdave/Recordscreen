/**
 * cameraStyle.ts
 *
 * How the camera bubble looks, modelled on Screen Studio's Camera panel:
 *
 *   Roundness            square (0) … circle (1)
 *   Mirror camera        flip horizontally
 *   Camera during zoom   shrink the bubble while the screen is zoomed in,
 *                        to `zoomSize` of its size, tucking into its corner
 *                        (Screen Studio: 80%, corner gap halved)
 *
 * These are whole-video settings. The editor preview and both export
 * renderers read them through the helpers below, so the three agree.
 */

export interface CameraStyle {
  /** 0 = square corners, 1 = circle. */
  roundness: number;
  mirror: boolean;
  shrinkDuringZoom: boolean;
  /** Bubble size while fully zoomed in, as a fraction of its normal size. */
  zoomSize: number;
}

export const DEFAULT_CAMERA_STYLE: CameraStyle = {
  roundness: 1,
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
  const roundness = Number(partial?.roundness);
  const zoomSize = Number(partial?.zoomSize);
  return {
    roundness: Number.isFinite(roundness) ? clamp01(roundness) : legacyRoundness,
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

/** Corner radius for a bubble of this size. */
export function cameraCornerRadius(
  style: Pick<CameraStyle, "roundness">,
  width: number,
  height: number
): number {
  return (clamp01(style.roundness) * Math.min(width, height)) / 2;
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
  const cx = rect.x + rect.width / 2;
  const cy = rect.y + rect.height / 2;
  const right = cx > bounds.x + bounds.width / 2;
  const bottom = cy > bounds.y + bounds.height / 2;
  const g = Math.max(0, gapFactor);
  const gapX = right ? bounds.x + bounds.width - (rect.x + rect.width) : rect.x - bounds.x;
  const gapY = bottom ? bounds.y + bounds.height - (rect.y + rect.height) : rect.y - bounds.y;
  // Only pull in toward the edge; a bubble placed past it stays where it is.
  const newGapX = gapX > 0 ? gapX * g : gapX;
  const newGapY = gapY > 0 ? gapY * g : gapY;
  return {
    x: right ? bounds.x + bounds.width - newGapX - w : bounds.x + newGapX,
    y: bottom ? bounds.y + bounds.height - newGapY - h : bounds.y + newGapY,
    width: w,
    height: h,
  };
}

/** The bubble rect and radius to draw, given its normal rect and the zoom. */
export function styledBubble(
  rect: BubbleRect,
  bounds: BubbleRect,
  style: CameraStyle,
  zoomScale: number
): { rect: BubbleRect; radius: number } {
  const progress = cameraZoomProgress(style, zoomScale);
  const shrunk = shrinkBubbleTowardCorner(
    rect,
    1 - (1 - style.zoomSize) * progress,
    bounds,
    1 - (1 - ZOOMED_CORNER_GAP) * progress
  );
  return { rect: shrunk, radius: cameraCornerRadius(style, shrunk.width, shrunk.height) };
}

/**
 * Rounded-rect path; a square at radius = side / 2 is a circle. Corners are
 * cubic quarter-circles (the same curve CSS `border-radius` draws), built from
 * moveTo/lineTo/bezierCurveTo only so it works with any Path2D.
 */
export function bubblePath(rect: BubbleRect, radius: number): Path2D {
  const p = new Path2D();
  const r = Math.max(0, Math.min(radius, rect.width / 2, rect.height / 2));
  const k = r * 0.5522847498;
  const { x, y, width: w, height: h } = rect;
  p.moveTo(x + r, y);
  p.lineTo(x + w - r, y);
  p.bezierCurveTo(x + w - r + k, y, x + w, y + r - k, x + w, y + r);
  p.lineTo(x + w, y + h - r);
  p.bezierCurveTo(x + w, y + h - r + k, x + w - r + k, y + h, x + w - r, y + h);
  p.lineTo(x + r, y + h);
  p.bezierCurveTo(x + r - k, y + h, x, y + h - r + k, x, y + h - r);
  p.lineTo(x, y + r);
  p.bezierCurveTo(x, y + r - k, x + r - k, y, x + r, y);
  p.closePath();
  return p;
}
