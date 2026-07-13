import { useRef, useCallback } from "react";

type AnnotationPoint = { x: number; y: number };

type UseBlurToolProps = {
  radius?: number;
  onStrokeComplete?: (points: AnnotationPoint[]) => void;
};

export function useBlurTool({ radius = 20, onStrokeComplete }: UseBlurToolProps = {}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const isDrawing = useRef(false);
  const currentPoints = useRef<AnnotationPoint[]>([]);

  const handlePointerDown = useCallback(
    (x: number, y: number, rect: DOMRect) => {
      isDrawing.current = true;
      currentPoints.current = [{
        x: (x - rect.left) / rect.width,
        y: (y - rect.top) / rect.height,
      }];
    },
    []
  );

  const handlePointerMove = useCallback(
    (x: number, y: number, rect: DOMRect) => {
      if (!isDrawing.current) return;
      const point: AnnotationPoint = {
        x: (x - rect.left) / rect.width,
        y: (y - rect.top) / rect.height,
      };
      currentPoints.current.push(point);
    },
    []
  );

  const handlePointerUp = useCallback(() => {
    if (!isDrawing.current) return;
    isDrawing.current = false;
    if (currentPoints.current.length > 0 && onStrokeComplete) {
      onStrokeComplete(currentPoints.current);
    }
    currentPoints.current = [];
  }, [onStrokeComplete]);

  const drawBlur = useCallback(
    (ctx: CanvasRenderingContext2D, points: AnnotationPoint[], blurRadius: number, canvasW: number, canvasH: number) => {
      if (points.length < 2) return;

      ctx.save();
      ctx.filter = `blur(${blurRadius}px)`;
      ctx.globalCompositeOperation = "destination-out";
      ctx.lineWidth = blurRadius * 2;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.beginPath();
      ctx.moveTo(points[0].x * canvasW, points[0].y * canvasH);
      for (let i = 1; i < points.length; i++) {
        ctx.lineTo(points[i].x * canvasW, points[i].y * canvasH);
      }
      ctx.stroke();
      ctx.restore();
    },
    []
  );

  return {
    canvasRef,
    handlePointerDown,
    handlePointerMove,
    handlePointerUp,
    drawBlur,
    isActive: isDrawing,
  };
}
