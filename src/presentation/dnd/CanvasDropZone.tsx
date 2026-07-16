import React from "react";
import { useDroppable } from "@dnd-kit/core";
import { cn } from "@/lib/utils";
import { CANVAS_DROP_ID } from "./DndProvider";

interface CanvasDropZoneProps {
  isActive: boolean;
  className?: string;
}

/**
 * Transparent overlay that registers as a dnd-kit droppable.
 * Shows blue highlight when a draggable tool hovers over it.
 * Actual drop handling is done by DndProvider's onDragEnd.
 */
export const CanvasDropZone: React.FC<CanvasDropZoneProps> = ({
  isActive,
  className,
}) => {
  const { setNodeRef, isOver } = useDroppable({
    id: CANVAS_DROP_ID,
    data: { type: CANVAS_DROP_ID },
  });

  if (!isActive) return null;

  return (
    <div
      ref={setNodeRef}
      data-drop-zone
      className={cn(
        "absolute inset-0 z-50 pointer-events-none transition-colors",
        isOver && "pointer-events-auto bg-blue-500/10 ring-2 ring-blue-500/30 rounded-lg",
        className
      )}
    />
  );
};
