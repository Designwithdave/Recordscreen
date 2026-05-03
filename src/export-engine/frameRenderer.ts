import {
  interpolateReplayAtTime,
  type CursorReplayEvent,
} from "../lib/cursorReplay";
import { evaluateZoomAtTime, type ZoomKeyframe } from "../lib/zoomKeyframes";
import {
  evaluateCameraAtTime,
  cameraPxRect,
  type CameraKeyframe,
} from "../lib/cameraKeyframes";
import {
  createCanvasBackgroundFill,
  getSceneCardShadow,
  type SceneBackgroundFill,
} from "../lib/editorScene";

type RenderContext =
  | CanvasRenderingContext2D
  | OffscreenCanvasRenderingContext2D;

type Rect = {
  x: number;
  y: number;
  width: number;
  height: number;
};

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
  shadowStrength: number;
  borderRadius: number;
  cameraShape: "circle" | "rounded";
  includeCamera: boolean;
  cameraKeyframes: CameraKeyframe[];
  cameraStartTime: number;
  cameraEndTime: number;
}

export interface RenderFrameArgs {
  ctx: RenderContext;
  time: number;
  prevTime: number;
  state: ExportFrameRenderState;
  screenFrame: RenderFrameImageSource;
  cameraFrame?: RenderFrameImageSource | null;
  cursorBitmap: ImageBitmap | null;
}

function roundRectPath(
  ctx: RenderContext,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number
): void {
  const safeRadius = Math.max(0, Math.min(radius, width / 2, height / 2));
  ctx.moveTo(x + safeRadius, y);
  ctx.lineTo(x + width - safeRadius, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + safeRadius);
  ctx.lineTo(x + width, y + height - safeRadius);
  ctx.quadraticCurveTo(x + width, y + height, x + width - safeRadius, y + height);
  ctx.lineTo(x + safeRadius, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - safeRadius);
  ctx.lineTo(x, y + safeRadius);
  ctx.quadraticCurveTo(x, y, x + safeRadius, y);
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
  ctx.beginPath();
  roundRectPath(ctx, rect.x, rect.y, rect.width, rect.height, radius);
  ctx.closePath();
  ctx.clip();
}

function drawSceneBackground(
  ctx: RenderContext,
  state: ExportFrameRenderState
): void {
  ctx.save();
  ctx.fillStyle = createCanvasBackgroundFill(
    ctx,
    state.width,
    state.height,
    state.backgroundFill
  );
  ctx.fillRect(0, 0, state.width, state.height);
  ctx.restore();
}

function drawCardShadow(
  ctx: RenderContext,
  rect: Rect,
  radius: number,
  shadowStrength: number
): void {
  const shadow = getSceneCardShadow(shadowStrength);
  if (shadow.previewBoxShadow === "none") {
    return;
  }

  ctx.save();
  ctx.beginPath();
  roundRectPath(ctx, rect.x, rect.y, rect.width, rect.height, radius);
  ctx.closePath();
  ctx.shadowColor = shadow.color;
  ctx.shadowBlur = shadow.blur;
  ctx.shadowOffsetX = shadow.offsetX;
  ctx.shadowOffsetY = shadow.offsetY;
  ctx.fillStyle = "rgba(0,0,0,0.001)";
  ctx.fill();
  ctx.restore();
}

function drawZoomedScreenLayer(
  ctx: RenderContext,
  source: RenderFrameImageSource,
  zoomKeyframes: ZoomKeyframe[],
  videoTime: number,
  cardRect: Rect,
  radius: number
): void {
  const zoom = evaluateZoomAtTime(zoomKeyframes, videoTime);
  const originXpx = cardRect.x + (zoom.originX / 100) * cardRect.width;
  const originYpx = cardRect.y + (zoom.originY / 100) * cardRect.height;

  ctx.save();
  clipRoundedRect(ctx, cardRect, radius);
  ctx.translate(originXpx, originYpx);
  ctx.scale(zoom.scale, zoom.scale);
  ctx.translate(-originXpx, -originYpx);
  ctx.drawImage(source.image, cardRect.x, cardRect.y, cardRect.width, cardRect.height);
  ctx.restore();
}

function drawCameraLayer(
  ctx: RenderContext,
  state: ExportFrameRenderState,
  videoTime: number,
  cardRect: Rect,
  cameraFrame: RenderFrameImageSource | null | undefined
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

  const localRect = cameraPxRect(camState, cardRect.width, cardRect.height);
  const rect = offsetRect(localRect, cardRect.x, cardRect.y);
  const cameraRadius =
    state.cameraShape === "circle" ? rect.width / 2 : rect.width * 0.12;

  ctx.save();
  ctx.beginPath();
  if (state.cameraShape === "circle") {
    ctx.arc(rect.x + rect.width / 2, rect.y + rect.height / 2, rect.width / 2, 0, Math.PI * 2);
  } else {
    roundRectPath(ctx, rect.x, rect.y, rect.width, rect.height, cameraRadius);
  }
  ctx.closePath();
  ctx.shadowColor = "rgba(0, 0, 0, 0.28)";
  ctx.shadowBlur = Math.max(10, rect.width * 0.12);
  ctx.shadowOffsetY = Math.max(4, rect.width * 0.05);
  ctx.fillStyle = "rgba(0,0,0,0.001)";
  ctx.fill();
  ctx.restore();

  ctx.save();
  ctx.beginPath();
  if (state.cameraShape === "circle") {
    ctx.arc(rect.x + rect.width / 2, rect.y + rect.height / 2, rect.width / 2, 0, Math.PI * 2);
  } else {
    roundRectPath(ctx, rect.x, rect.y, rect.width, rect.height, cameraRadius);
  }
  ctx.closePath();
  ctx.clip();
  ctx.translate(rect.x + rect.width / 2, rect.y + rect.height / 2);
  ctx.scale(-1, 1);
  ctx.translate(-(rect.x + rect.width / 2), -(rect.y + rect.height / 2));
  ctx.drawImage(cameraFrame.image, rect.x, rect.y, rect.width, rect.height);
  ctx.restore();

  ctx.save();
  ctx.beginPath();
  if (state.cameraShape === "circle") {
    ctx.arc(rect.x + rect.width / 2, rect.y + rect.height / 2, rect.width / 2, 0, Math.PI * 2);
  } else {
    roundRectPath(ctx, rect.x, rect.y, rect.width, rect.height, cameraRadius);
  }
  ctx.closePath();
  ctx.strokeStyle = "rgba(255,255,255,0.22)";
  ctx.lineWidth = Math.max(1, state.width * 0.002);
  ctx.stroke();
  ctx.restore();
}

export function renderFrame({
  ctx,
  time,
  prevTime,
  state,
  screenFrame,
  cameraFrame,
  cursorBitmap,
}: RenderFrameArgs): void {
  ctx.clearRect(0, 0, state.width, state.height);

  const frameRect = insetRect(
    { x: 0, y: 0, width: state.width, height: state.height },
    Math.max(0, state.scenePaddingPx)
  );
  const cardRect = fitContainRect(
    screenFrame.width,
    screenFrame.height,
    frameRect
  );
  const cardRadius = Math.max(
    0,
    Math.min(state.borderRadius, cardRect.width / 2, cardRect.height / 2)
  );

  drawSceneBackground(ctx, state);
  drawCardShadow(ctx, cardRect, cardRadius, state.shadowStrength);
  drawZoomedScreenLayer(
    ctx,
    screenFrame,
    state.zoomKeyframes,
    time,
    cardRect,
    cardRadius
  );
  drawCameraLayer(ctx, state, time, cardRect, cameraFrame);

  const cursorState = interpolateReplayAtTime(state.cursorEvents, time, prevTime);
  const cursorXpx = cardRect.x + (cursorState.x / 100) * cardRect.width;
  const cursorYpx = cardRect.y + (cursorState.y / 100) * cardRect.height;

  if (state.showClickRipple && cursorState.activeZoom) {
    const age = time - cursorState.activeZoom.eventTime;
    const maxAge = 0.5;
    if (age >= 0 && age <= maxAge) {
      const progress = age / maxAge;
      const rippleRadius =
        progress * (Math.min(cardRect.width, cardRect.height) * 0.04);
      const rippleAlpha = (1 - progress) * 0.8;
      const rippleX =
        cardRect.x + (cursorState.activeZoom.centerX / 100) * cardRect.width;
      const rippleY =
        cardRect.y + (cursorState.activeZoom.centerY / 100) * cardRect.height;

      ctx.save();
      ctx.beginPath();
      ctx.arc(rippleX, rippleY, rippleRadius, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(251, 191, 36, ${rippleAlpha})`;
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.restore();
    }
  }

  if (cursorBitmap) {
    const cursorSize = cardRect.width * state.cursorSizeFraction;
    ctx.save();
    ctx.filter = "drop-shadow(0px 2px 4px rgba(0,0,0,0.8))";
    ctx.drawImage(cursorBitmap, cursorXpx, cursorYpx, cursorSize, cursorSize);
    ctx.restore();
  }
}
