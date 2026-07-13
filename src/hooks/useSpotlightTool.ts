import { useRef, useState, useCallback } from "react";

type SpotlightState = {
  x: number;
  y: number;
  width: number;
  height: number;
};

type UseSpotlightToolProps = {
  defaultWidth?: number;
  defaultHeight?: number;
};

export function useSpotlightTool({
  defaultWidth = 300,
  defaultHeight = 200,
}: UseSpotlightToolProps = {}) {
  const [spotlight, setSpotlight] = useState<SpotlightState | null>(null);
  const isDragging = useRef(false);
  const dragStart = useRef({ x: 0, y: 0, spotX: 0, spotY: 0 });

  const activate = useCallback(
    (x: number, y: number) => {
      setSpotlight({
        x: x - defaultWidth / 2,
        y: y - defaultHeight / 2,
        width: defaultWidth,
        height: defaultHeight,
      });
    },
    [defaultWidth, defaultHeight]
  );

  const deactivate = useCallback(() => {
    setSpotlight(null);
  }, []);

  const handlePointerDown = useCallback(
    (x: number, y: number) => {
      if (!spotlight) return;
      isDragging.current = true;
      dragStart.current = { x, y, spotX: spotlight.x, spotY: spotlight.y };
    },
    [spotlight]
  );

  const handlePointerMove = useCallback(
    (x: number, y: number) => {
      if (!isDragging.current || !spotlight) return;
      setSpotlight({
        ...spotlight,
        x: dragStart.current.spotX + (x - dragStart.current.x),
        y: dragStart.current.spotY + (y - dragStart.current.y),
      });
    },
    [spotlight]
  );

  const handlePointerUp = useCallback(() => {
    isDragging.current = false;
  }, []);

  const renderSpotlight = useCallback(
    (ctx: CanvasRenderingContext2D, canvasW: number, canvasH: number) => {
      if (!spotlight) return;

      ctx.save();
      ctx.fillStyle = "rgba(0, 0, 0, 0.75)";
      ctx.fillRect(0, 0, canvasW, canvasH);

      ctx.globalCompositeOperation = "destination-out";
      ctx.beginPath();
      const r = 16;
      const x = spotlight.x;
      const y = spotlight.y;
      const w = spotlight.width;
      const h = spotlight.height;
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
      ctx.fill();

      ctx.globalCompositeOperation = "source-over";
      ctx.strokeStyle = "rgba(255,255,255,0.5)";
      ctx.lineWidth = 2;
      ctx.stroke();

      ctx.restore();
    },
    [spotlight]
  );

  return {
    spotlight,
    activate,
    deactivate,
    handlePointerDown,
    handlePointerMove,
    handlePointerUp,
    renderSpotlight,
    isActive: isDragging,
  };
}
