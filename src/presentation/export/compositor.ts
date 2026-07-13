import type { PresentationObject } from "../types";
import { getVisibleObjects } from "../store";

export interface PresentationCompositorOptions {
  objects: PresentationObject[];
  currentTime: number;
  canvasWidth: number;
  canvasHeight: number;
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
}

/**
 * Composites presentation objects onto the given canvas context.
 * Called during export for each frame.
 */
export function compositePresentationObjects(
  options: PresentationCompositorOptions
): void {
  const { objects, currentTime, canvasWidth, canvasHeight, ctx } = options;

  const visible = getVisibleObjects(objects, currentTime);
  if (visible.length === 0) return;

  const sorted = [...visible].sort((a, b) => a.layerIndex - b.layerIndex);

  ctx.save();

  for (const obj of sorted) {
    if (obj.hidden) continue;

    ctx.save();
    compositeSingleObject(obj, canvasWidth, canvasHeight, ctx);
    ctx.restore();
  }

  ctx.restore();
}

function compositeSingleObject(
  obj: PresentationObject,
  stageWidth: number,
  stageHeight: number,
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D
): void {
  const px = obj.x * stageWidth;
  const py = obj.y * stageHeight;

  ctx.translate(px, py);
  ctx.rotate((obj.rotation * Math.PI) / 180);
  ctx.globalAlpha = obj.opacity;

  if (obj.shadow.enabled) {
    ctx.shadowColor = obj.shadow.color;
    ctx.shadowBlur = obj.shadow.blur;
    ctx.shadowOffsetX = obj.shadow.offsetX;
    ctx.shadowOffsetY = obj.shadow.offsetY;
  }

  const fillColor = obj.fill.type === "transparent" ? "transparent" : obj.fill.color;

  if (obj.stroke.width > 0) {
    ctx.strokeStyle = obj.stroke.color;
    ctx.lineWidth = obj.stroke.width;

    if (obj.stroke.style === "dashed") {
      ctx.setLineDash([8, 4]);
    } else if (obj.stroke.style === "dotted") {
      ctx.setLineDash([2, 4]);
    } else {
      ctx.setLineDash([]);
    }
  }

  switch (obj.type) {
    case "rectangle":
    case "rounded-rectangle":
    case "redaction": {
      const radius = obj.borderRadius ?? (obj.type === "rectangle" ? 0 : 12);
      ctx.fillStyle = fillColor;
      roundRect(ctx, -obj.width / 2, -obj.height / 2, obj.width, obj.height, radius);
      if (fillColor !== "transparent") ctx.fill();
      if (obj.stroke.width > 0) ctx.stroke();
      break;
    }

    case "circle":
      ctx.fillStyle = fillColor;
      ctx.beginPath();
      ctx.arc(0, 0, Math.min(obj.width, obj.height) / 2, 0, Math.PI * 2);
      if (fillColor !== "transparent") ctx.fill();
      if (obj.stroke.width > 0) ctx.stroke();
      break;

    case "ellipse":
      ctx.fillStyle = fillColor;
      ctx.beginPath();
      ctx.ellipse(0, 0, obj.width / 2, obj.height / 2, 0, 0, Math.PI * 2);
      if (fillColor !== "transparent") ctx.fill();
      if (obj.stroke.width > 0) ctx.stroke();
      break;

    case "arrow": {
      const angle = (obj.arrowDirection ?? 0) * Math.PI / 180;
      const halfW = obj.width / 2;
      const headSize = obj.arrowHeadSize ?? 12;
      const dx = Math.cos(angle) * halfW;
      const dy = Math.sin(angle) * halfW;

      ctx.beginPath();
      ctx.moveTo(-dx, -dy);
      ctx.lineTo(dx, dy);
      ctx.strokeStyle = obj.stroke.color;
      ctx.lineWidth = obj.stroke.width;
      ctx.stroke();

      // Arrow head
      const tipX = dx;
      const tipY = dy;
      const backX = tipX - Math.cos(angle) * headSize;
      const backY = tipY - Math.sin(angle) * headSize;
      const perpAngle = angle + Math.PI / 2;
      const headWidth = headSize * 0.5;
      ctx.beginPath();
      ctx.moveTo(tipX, tipY);
      ctx.lineTo(
        backX + Math.cos(perpAngle) * headWidth,
        backY + Math.sin(perpAngle) * headWidth
      );
      ctx.lineTo(
        backX - Math.cos(perpAngle) * headWidth,
        backY - Math.sin(perpAngle) * headWidth
      );
      ctx.closePath();
      ctx.fillStyle = obj.stroke.color;
      ctx.fill();
      break;
    }

    case "line":
      ctx.beginPath();
      ctx.moveTo(-obj.width / 2, 0);
      ctx.lineTo(obj.width / 2, 0);
      ctx.lineCap = obj.lineCap ?? "round";
      ctx.stroke();
      break;

    case "text":
    case "callout": {
      if (obj.type === "callout") {
        const calloutRadius = obj.borderRadius ?? 8;
        ctx.fillStyle = fillColor === "transparent" ? "rgba(0,0,0,0)" : fillColor;
        roundRect(ctx, -obj.width / 2, -obj.height / 2, obj.width, obj.height, calloutRadius);
        if (fillColor !== "transparent") ctx.fill();
        if (obj.stroke.width > 0) ctx.stroke();

        // Callout tail
        const anchor = obj.calloutAnchor;
        if (anchor) {
          ctx.beginPath();
          let tx1 = 0, ty1 = 0, tx2 = 0, ty2 = 0;
          switch (anchor.side) {
            case "bottom": tx1 = 0; ty1 = obj.height / 2; tx2 = 0; ty2 = obj.height / 2 + anchor.length; break;
            case "top": tx1 = 0; ty1 = -obj.height / 2; tx2 = 0; ty2 = -obj.height / 2 - anchor.length; break;
            case "left": tx1 = -obj.width / 2; ty1 = 0; tx2 = -obj.width / 2 - anchor.length; ty2 = 0; break;
            case "right": tx1 = obj.width / 2; ty1 = 0; tx2 = obj.width / 2 + anchor.length; ty2 = 0; break;
          }
          ctx.moveTo(tx1, ty1);
          ctx.lineTo(tx2, ty2);
          ctx.strokeStyle = obj.stroke.color;
          ctx.lineWidth = obj.stroke.width;
          ctx.stroke();
        }
      }

      if (obj.text && obj.typography) {
        ctx.font = `${obj.typography.fontStyle} ${obj.typography.fontWeight} ${obj.typography.fontSize}px ${obj.typography.fontFamily.split(",")[0]}`;
        ctx.fillStyle = obj.typography.color;
        ctx.textAlign = obj.typography.textAlign as CanvasTextAlign;
        ctx.textBaseline = "middle";

        const maxWidth = obj.width - 16;
        const lines = wrapText(ctx, obj.text, maxWidth);
        const lineHeight = obj.typography.fontSize * obj.typography.lineHeight;
        const totalHeight = lines.length * lineHeight;
        const startY = -totalHeight / 2 + lineHeight / 2;
        const textX = obj.typography.textAlign === "left"
          ? -obj.width / 2 + 8
          : obj.typography.textAlign === "right"
            ? obj.width / 2 - 8
            : 0;

        for (let i = 0; i < lines.length; i++) {
          ctx.fillText(lines[i], textX, startY + i * lineHeight);
        }
      }
      break;
    }

    case "highlight":
      ctx.fillStyle = fillColor === "transparent" ? "rgba(251, 191, 36, 0.4)" : fillColor;
      roundRect(ctx, -obj.width / 2, -obj.height / 2, obj.width, obj.height, obj.borderRadius ?? 4);
      ctx.fill();
      break;

    case "blur":
      ctx.fillStyle = "rgba(0,0,0,0.15)";
      ctx.strokeStyle = "#ef4444";
      ctx.lineWidth = 1.5;
      ctx.setLineDash([6, 4]);
      roundRect(ctx, -obj.width / 2, -obj.height / 2, obj.width, obj.height, 4);
      ctx.fill();
      ctx.stroke();
      ctx.setLineDash([]);
      break;

    case "spotlight": {
      const radius = Math.min(obj.width, obj.height) / 2;
      const gradient = ctx.createRadialGradient(0, 0, radius * 0.3, 0, 0, radius);
      gradient.addColorStop(0, "rgba(0,0,0,0)");
      gradient.addColorStop(1, `rgba(0,0,0,${obj.spotlight?.intensity ?? 0.7})`);
      ctx.fillStyle = gradient;
      ctx.beginPath();
      ctx.arc(0, 0, radius, 0, Math.PI * 2);
      ctx.fill();
      break;
    }

    case "magnifier":
      ctx.beginPath();
      ctx.arc(0, 0, obj.magnifierRadius ?? 120, 0, Math.PI * 2);
      ctx.strokeStyle = obj.stroke.color;
      ctx.lineWidth = obj.stroke.width;
      ctx.fillStyle = "rgba(99, 102, 241, 0.08)";
      ctx.fill();
      ctx.stroke();
      break;

    case "sticker":
      if (obj.stickerData) {
        ctx.font = `${obj.stickerData.size}px serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(obj.stickerData.emoji, 0, 0);
      }
      break;

    case "freehand":
      if (obj.freehandPath && obj.freehandPath.points.length >= 4) {
        const pts = obj.freehandPath.points;
        ctx.beginPath();
        ctx.moveTo(pts[0] - px, pts[1] - py);
        for (let i = 2; i < pts.length; i += 2) {
          const x = pts[i] - px;
          const y = pts[i + 1] - py;
          if (i + 2 < pts.length) {
            const cx = (x + pts[i + 2] - px) / 2;
            const cy = (y + pts[i + 3] - py) / 2;
            ctx.quadraticCurveTo(x, y, cx, cy);
          } else {
            ctx.lineTo(x, y);
          }
        }
        ctx.strokeStyle = obj.freehandPath.brushColor;
        ctx.lineWidth = obj.freehandPath.brushSize;
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        ctx.stroke();
      }
      break;
  }

  ctx.shadowColor = "transparent";
  ctx.shadowBlur = 0;
  ctx.globalAlpha = 1;
  ctx.setLineDash([]);
}

function roundRect(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  ctx.beginPath();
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

function wrapText(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const words = text.split(" ");
  const lines: string[] = [];
  let currentLine = "";

  for (const word of words) {
    const testLine = currentLine ? `${currentLine} ${word}` : word;
    const metrics = ctx.measureText(testLine);
    if (metrics.width > maxWidth && currentLine) {
      lines.push(currentLine);
      currentLine = word;
    } else {
      currentLine = testLine;
    }
  }

  if (currentLine) lines.push(currentLine);
  return lines.length > 0 ? lines : [text];
}
