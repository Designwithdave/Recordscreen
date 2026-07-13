import { useRef, useCallback } from "react";

type UseMagnifierToolProps = {
  zoom?: number;
  radius?: number;
};

export function useMagnifierTool({
  zoom = 2,
  radius = 80,
}: UseMagnifierToolProps = {}) {
  const position = useRef<{ x: number; y: number } | null>(null);
  const isActive = useRef(false);

  const handlePointerDown = useCallback((x: number, y: number) => {
    isActive.current = true;
    position.current = { x, y };
  }, []);

  const handlePointerMove = useCallback((x: number, y: number) => {
    if (!isActive.current) return;
    position.current = { x, y };
  }, []);

  const handlePointerUp = useCallback(() => {
    isActive.current = false;
    position.current = null;
  }, []);

  const renderMagnifier = useCallback(
    (ctx: CanvasRenderingContext2D, sourceCanvas: HTMLCanvasElement, canvasW: number, canvasH: number) => {
      const pos = position.current;
      if (!pos) return;

      const r = radius;
      const z = zoom;

      ctx.save();

      ctx.beginPath();
      ctx.arc(pos.x, pos.y, r, 0, Math.PI * 2);
      ctx.clip();

      ctx.drawImage(
        sourceCanvas,
        pos.x - r / z,
        pos.y - r / z,
        (r * 2) / z,
        (r * 2) / z,
        pos.x - r,
        pos.y - r,
        r * 2,
        r * 2
      );

      ctx.restore();

      ctx.save();
      ctx.beginPath();
      ctx.arc(pos.x, pos.y, r, 0, Math.PI * 2);
      ctx.strokeStyle = "rgba(255,255,255,0.6)";
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.restore();

      ctx.save();
      ctx.beginPath();
      ctx.arc(pos.x, pos.y, r, 0, Math.PI * 2);
      ctx.strokeStyle = "rgba(0,0,0,0.3)";
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 4]);
      ctx.stroke();
      ctx.restore();
    },
    [radius, zoom]
  );

  return {
    handlePointerDown,
    handlePointerMove,
    handlePointerUp,
    renderMagnifier,
    isActive,
  };
}
