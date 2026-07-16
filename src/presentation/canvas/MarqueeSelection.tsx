import React, { useState, useCallback, useRef, useEffect } from "react";
import { usePresentationStore } from "../store";
import type { MarqueeRect } from "../store";
import { cn } from "@/lib/utils";

interface MarqueeSelectionProps {
  containerRef: React.RefObject<HTMLElement | null>;
  enabled: boolean;
  onSelectionComplete: (rect: MarqueeRect) => void;
  className?: string;
}

export const MarqueeSelection: React.FC<MarqueeSelectionProps> = ({
  containerRef,
  enabled,
  onSelectionComplete,
  className,
}) => {
  const [isDrawing, setIsDrawing] = useState(false);
  const [rect, setRect] = useState<MarqueeRect | null>(null);
  const startRef = useRef<{ x: number; y: number } | null>(null);

  const setMarqueeRect = usePresentationStore((s) => s.setMarqueeRect);

  const handlePointerDown = useCallback((e: React.PointerEvent) => {
    if (!enabled || e.button !== 0) return;
    const container = containerRef.current;
    if (!container) return;
    const r = container.getBoundingClientRect();
    startRef.current = { x: e.clientX - r.left, y: e.clientY - r.top };
    setIsDrawing(true);
  }, [enabled, containerRef]);

  const handlePointerMove = useCallback((e: React.PointerEvent) => {
    if (!isDrawing || !startRef.current || !containerRef.current) return;
    const r = containerRef.current.getBoundingClientRect();
    const cx = e.clientX - r.left;
    const cy = e.clientY - r.top;
    const sx = startRef.current.x;
    const sy = startRef.current.y;

    const mr: MarqueeRect = {
      x: Math.min(sx, cx),
      y: Math.min(sy, cy),
      w: Math.abs(cx - sx),
      h: Math.abs(cy - sy),
    };
    setRect(mr);
    setMarqueeRect(mr);
  }, [isDrawing, containerRef, setMarqueeRect]);

  const handlePointerUp = useCallback(() => {
    if (isDrawing && rect && rect.w > 5 && rect.h > 5) {
      onSelectionComplete(rect);
    }
    setIsDrawing(false);
    setRect(null);
    setMarqueeRect(null);
    startRef.current = null;
  }, [isDrawing, rect, onSelectionComplete, setMarqueeRect]);

  useEffect(() => {
    if (!isDrawing) return;
    window.addEventListener("pointerup", handlePointerUp);
    return () => window.removeEventListener("pointerup", handlePointerUp);
  }, [isDrawing, handlePointerUp]);

  return (
    <div
      className={cn("absolute inset-0 z-40", className)}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      style={{ cursor: enabled ? "crosshair" : "default" }}
    >
      {rect && rect.w > 2 && rect.h > 2 && (
        <div
          className="absolute pointer-events-none"
          style={{
            left: rect.x,
            top: rect.y,
            width: rect.w,
            height: rect.h,
            background: "rgba(59, 130, 246, 0.08)",
            border: "1px solid rgba(59, 130, 246, 0.4)",
            borderRadius: 2,
          }}
        />
      )}
    </div>
  );
};
