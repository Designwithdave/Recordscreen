/**
 * Canvas drawing for camera layouts, shared by both export renderers
 * (`export-engine/frameRenderer` in the workers and `videoExportCompositor`).
 */
import {
  cameraPxRect,
  cameraTravelRangeForScene,
  evaluateCameraAtTime,
  type CameraKeyframe,
} from "./cameraKeyframes";
import {
  computeLayoutFrame,
  coverCrop,
  isPlainOverlay,
  resolveCameraLayoutAtTime,
  type CameraLayoutSegment,
  type LayoutFrame,
  type LayoutRect,
} from "./cameraLayouts";
import { normalizeCameraStyle, styledBubble, type CameraStyle } from "./cameraStyle";

type Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

export interface ExportLayoutArgs {
  segments: readonly CameraLayoutSegment[] | null | undefined;
  time: number;
  sceneWidth: number;
  sceneHeight: number;
  card: LayoutRect;
  cardRadius: number;
  cameraShape: "circle" | "rounded";
  cameraKeyframes: CameraKeyframe[];
  cameraFreeFloat: boolean;
  /** Camera is included, has a frame, and `time` is inside the camera clip. */
  cameraAvailable: boolean;
  /** Bubble roundness and Camera during zoom, so a transition starts from the bubble as drawn. */
  cameraStyle?: CameraStyle;
  zoomScale?: number;
}

/**
 * The layout geometry for an exported frame, or null when the frame is plain
 * "Camera overlay" — then the renderer draws exactly what it drew before
 * layouts existed.
 */
export function resolveExportLayoutFrame(args: ExportLayoutArgs): LayoutFrame | null {
  const resolved = resolveCameraLayoutAtTime(args.segments, args.time);
  if (isPlainOverlay(resolved) || !resolved) return null;

  let bubble: LayoutRect | null = null;
  let bubbleVisible = false;
  if (args.cameraAvailable) {
    const cam = evaluateCameraAtTime(args.cameraKeyframes, args.time);
    bubbleVisible = cam.visible;
    const travel = args.cameraFreeFloat
      ? cameraTravelRangeForScene(
          { left: 0, top: 0, width: args.sceneWidth, height: args.sceneHeight },
          { left: args.card.x, top: args.card.y, width: args.card.width, height: args.card.height },
          cam.scale
        )
      : undefined;
    const local = cameraPxRect(cam, args.card.width, args.card.height, travel);
    bubble = { x: args.card.x + local.x, y: args.card.y + local.y, width: local.width, height: local.height };
  }
  const style = args.cameraStyle ?? normalizeCameraStyle(null, args.cameraShape);
  let bubbleRadius = 0;
  if (bubble) {
    const bounds = args.cameraFreeFloat
      ? { x: 0, y: 0, width: args.sceneWidth, height: args.sceneHeight }
      : args.card;
    const styled = styledBubble(bubble, bounds, style, args.zoomScale ?? 1);
    bubble = styled.rect;
    bubbleRadius = styled.radius;
  }

  return computeLayoutFrame(resolved, {
    sceneWidth: args.sceneWidth,
    sceneHeight: args.sceneHeight,
    card: args.card,
    cardRadius: args.cardRadius,
    bubble,
    bubbleRadius,
    bubbleVisible,
    hasCamera: args.cameraAvailable,
  });
}

/** Apply the layout's screen transform (call inside save/restore). */
export function applyLayoutScreenTransform(ctx: Ctx2D, frame: LayoutFrame): void {
  ctx.globalAlpha *= Math.max(0, Math.min(1, frame.screen.opacity));
  ctx.translate(frame.screen.tx, frame.screen.ty);
  ctx.scale(frame.screen.scale, frame.screen.scale);
}

function roundedRectPath(r: LayoutRect, radius: number): Path2D {
  const p = new Path2D();
  const rad = Math.max(0, Math.min(radius, r.width / 2, r.height / 2));
  p.moveTo(r.x + rad, r.y);
  p.lineTo(r.x + r.width - rad, r.y);
  p.arcTo(r.x + r.width, r.y, r.x + r.width, r.y + rad, rad);
  p.lineTo(r.x + r.width, r.y + r.height - rad);
  p.arcTo(r.x + r.width, r.y + r.height, r.x + r.width - rad, r.y + r.height, rad);
  p.lineTo(r.x + rad, r.y + r.height);
  p.arcTo(r.x, r.y + r.height, r.x, r.y + r.height - rad, rad);
  p.lineTo(r.x, r.y + rad);
  p.arcTo(r.x, r.y, r.x + rad, r.y, rad);
  p.closePath();
  return p;
}

/**
 * Draw the camera into the layout's rect, filling it like `object-fit: cover`.
 * Shadow and ring match the overlay bubble's, so a transition from the bubble
 * doesn't change its look halfway.
 */
export function drawLayoutCamera(
  ctx: Ctx2D,
  frame: LayoutFrame,
  image: CanvasImageSource,
  imageWidth: number,
  imageHeight: number,
  sceneWidth: number,
  mirror: boolean
): void {
  const { rect, radius, opacity } = frame.camera;
  if (opacity <= 0.002 || rect.width < 1 || rect.height < 1) return;
  const path = roundedRectPath(rect, radius);
  const size = Math.min(rect.width, rect.height);

  ctx.save();
  ctx.globalAlpha *= Math.min(1, opacity);

  ctx.save();
  ctx.shadowColor = "rgba(0, 0, 0, 0.28)";
  ctx.shadowBlur = Math.max(10, size * 0.12);
  ctx.shadowOffsetY = Math.max(4, size * 0.05);
  ctx.fillStyle = "rgba(0,0,0,0.001)";
  ctx.fill(path);
  ctx.restore();

  ctx.save();
  ctx.clip(path);
  if (mirror) {
    ctx.translate(rect.x + rect.width / 2, 0);
    ctx.scale(-1, 1);
    ctx.translate(-(rect.x + rect.width / 2), 0);
  }
  const crop = coverCrop(imageWidth, imageHeight, rect.width, rect.height);
  ctx.drawImage(image, crop.sx, crop.sy, crop.sw, crop.sh, rect.x, rect.y, rect.width, rect.height);
  ctx.restore();

  ctx.strokeStyle = "rgba(255,255,255,0.22)";
  ctx.lineWidth = Math.max(1, sceneWidth * 0.002);
  ctx.stroke(path);
  ctx.restore();
}
