import { useDraggable } from "@dnd-kit/core";
import type { PresentationToolId } from "../types";
import { TOOL_DRAG_TYPE } from "./DndProvider";
import React from "react";

interface ToolbarDragSourceProps {
  toolId: PresentationToolId;
  isActive: boolean;
  children: React.ReactNode;
  onActivate: () => void;
}

export const ToolbarDragSource: React.FC<ToolbarDragSourceProps> = ({
  toolId,
  isActive,
  children,
  onActivate,
}) => {
  const { attributes, listeners, setNodeRef, isDragging, transform } = useDraggable({
    id: `toolbar-${toolId}`,
    data: {
      type: TOOL_DRAG_TYPE,
      toolId,
    },
  });

  const style: React.CSSProperties = transform
    ? {
        transform: `translate3d(${transform.x}px, ${transform.y}px, 0)`,
        zIndex: isDragging ? 100 : undefined,
        opacity: isDragging ? 0.4 : undefined,
        cursor: "grab",
      }
    : { cursor: "grab" };

  return (
    <div
      ref={setNodeRef}
      {...listeners}
      {...attributes}
      style={style}
      role="button"
      tabIndex={0}
      aria-label={`Drag ${toolId} onto canvas`}
      onKeyDown={(e) => { if (e.key === "Enter") onActivate(); }}
    >
      {children}
    </div>
  );
};
