import React, { useRef, useEffect } from "react";
import { useDroppable } from "@dnd-kit/core";
import { cn } from "@/lib/utils";

interface CanvasDropZoneProps {
  /** The width/height of the canvas area for position calculation */
  containerRef: React.RefObject<HTMLElement | null>;
  currentTime: number;
  onDrop: (toolId: string, normalizedX: number, normalizedY: number) => void;
  isActive: boolean;
  className?: string;
}

/**
 * Transparent overlay div positioned absolutely over the canvas that catches
 * dnd-kit drop events and translates them into canvas coordinates.
 */
export const CanvasDropZone: React.FC<CanvasDropZoneProps> = ({
  containerRef,
  currentTime,
  onDrop,
  isActive,
  className,
}) => {
  const { setNodeRef, isOver } = useDroppable({
    id: "presentation-canvas-drop",
    data: { type: "canvas-drop" },
  });

  const handleDrop = React.useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      const toolId = e.dataTransfer.getData("presentation-tool");
      if (!toolId || !containerRef.current) return;

      const rect = containerRef.current.getBoundingClientRect();
      const x = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
      const y = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
      onDrop(toolId, x, y);
    },
    [containerRef, onDrop]
  );

  const handleDragOver = React.useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
  }, []);

  if (!isActive) return null;

  return (
    <div
      ref={setNodeRef}
      data-drop-zone
      onDrop={handleDrop}
      onDragOver={handleDragOver}
      className={cn(
        "absolute inset-0 z-50 transition-colors",
        isOver && "bg-blue-500/10 ring-2 ring-blue-500/30 rounded-lg",
        className
      )}
      style={{
        cursor: isOver ? "copy" : "default",
      }}
    />
  );
};
