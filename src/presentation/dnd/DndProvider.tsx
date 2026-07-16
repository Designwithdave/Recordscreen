import React, { useCallback, useState, useRef } from "react";
import {
  DndContext,
  PointerSensor,
  KeyboardSensor,
  useSensor,
  useSensors,
  DragOverlay,
  type DragStartEvent,
  type DragEndEvent,
  type DragMoveEvent,
  type DragCancelEvent,
} from "@dnd-kit/core";
import { snapCenterToCursor } from "@dnd-kit/modifiers";
import { usePresentationStore } from "../store";
import type { PresentationToolId } from "../types";
import { createDefaultObject } from "../constants";

export const TOOL_DRAG_TYPE = "presentation-tool";
export const CANVAS_DROP_ID = "presentation-canvas-drop";

export interface ToolDropPayload {
  toolId: PresentationToolId;
  /** Normalized 0..1 position relative to the target container */
  x: number;
  y: number;
}

interface DndProviderProps {
  children: React.ReactNode;
  onToolDrop: (payload: ToolDropPayload) => void;
  /** Ref to the canvas container for coordinate calculation */
  canvasContainerRef?: React.RefObject<HTMLElement | null>;
}

const DndProvider: React.FC<DndProviderProps> = ({
  children,
  onToolDrop,
  canvasContainerRef,
}) => {
  const [draggedToolId, setDraggedToolId] = useState<PresentationToolId | null>(null);
  const latestPointerRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });

  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { distance: 4 },
    }),
    useSensor(KeyboardSensor)
  );

  const handleDragStart = useCallback((event: DragStartEvent) => {
    const { active } = event;
    if (active.data.current?.type === TOOL_DRAG_TYPE) {
      const toolId = active.data.current.toolId as PresentationToolId;
      setDraggedToolId(toolId);
      usePresentationStore.getState().setDraggedToolId(toolId);
    }
  }, []);

  const handleDragMove = useCallback((event: DragMoveEvent) => {
    // Track the latest pointer position for accurate drop coordinates
    const { activatorEvent } = event;
    if (activatorEvent instanceof PointerEvent || activatorEvent instanceof MouseEvent) {
      latestPointerRef.current = {
        x: activatorEvent.clientX,
        y: activatorEvent.clientY,
      };
    }
  }, []);

  const handleDragEnd = useCallback((event: DragEndEvent) => {
    const { active, over } = event;
    cleanupDrag();

    if (active.data.current?.type !== TOOL_DRAG_TYPE) return;
    const toolId = active.data.current.toolId as PresentationToolId;

    // Check if dropped on the canvas
    const isCanvasDrop =
      over?.data.current?.type === CANVAS_DROP_ID ||
      over?.id === CANVAS_DROP_ID;

    if (!isCanvasDrop || !canvasContainerRef?.current) return;

    const rect = canvasContainerRef.current.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (latestPointerRef.current.x - rect.left) / rect.width));
    const y = Math.max(0, Math.min(1, (latestPointerRef.current.y - rect.top) / rect.height));

    if (!isFinite(x) || !isFinite(y)) return;

    onToolDrop({ toolId, x, y });
  }, [onToolDrop, canvasContainerRef]);

  const handleDragCancel = useCallback((_event: DragCancelEvent) => {
    cleanupDrag();
  }, []);

  const cleanupDrag = useCallback(() => {
    setDraggedToolId(null);
    usePresentationStore.getState().setDraggedToolId(null);
  }, []);

  return (
    <DndContext
      sensors={sensors}
      onDragStart={handleDragStart}
      onDragMove={handleDragMove}
      onDragEnd={handleDragEnd}
      onDragCancel={handleDragCancel}
      modifiers={[snapCenterToCursor]}
    >
      {children}
      <DragOverlay dropAnimation={{ duration: 200, easing: "ease-out" }}>
        {draggedToolId ? <ShapePreview toolId={draggedToolId} /> : null}
      </DragOverlay>
    </DndContext>
  );
};

function ShapePreview({ toolId }: { toolId: PresentationToolId }) {
  const preview = getToolPreview(toolId);
  return (
    <div
      style={{
        ...preview.style,
        boxShadow: "0 8px 30px rgba(0,0,0,0.4)",
        position: "relative",
      }}
    >
      {preview.content && (
        <div className="text-[11px] font-semibold whitespace-nowrap">{preview.content}</div>
      )}
      {preview.label && (
        <div className="text-[9px] opacity-60 whitespace-nowrap">{preview.label}</div>
      )}
    </div>
  );
}

interface ToolPreview {
  style: React.CSSProperties;
  content?: string;
  label?: string;
}

function getToolPreview(toolId: PresentationToolId): ToolPreview {
  const obj = createDefaultObject(toolId, { x: 0, y: 0, startTime: 0, endTime: 3 });
  const color = obj.fill?.color ?? obj.stroke?.color ?? "#3b82f6";

  switch (toolId) {
    case "rectangle":
      return {
        style: {
          width: 80, height: 48, borderRadius: 2,
          background: `${color}88`, border: `2px solid ${color}`,
        },
        content: "Rectangle",
      };
    case "rounded-rectangle":
      return {
        style: {
          width: 80, height: 48, borderRadius: 10,
          background: `${color}88`, border: `2px solid ${color}`,
        },
        content: "Rounded Rect",
      };
    case "circle":
      return {
        style: {
          width: 54, height: 54, borderRadius: "50%",
          background: `${color}88`, border: `2px solid ${color}`,
        },
        content: "Circle",
      };
    case "ellipse":
      return {
        style: {
          width: 70, height: 44, borderRadius: "50%",
          background: `${color}88`, border: `2px solid ${color}`,
        },
        content: "Ellipse",
      };
    case "arrow":
      return {
        style: {
          width: 80, height: 4, borderRadius: 2,
          background: obj.stroke?.color ?? "#3b82f6",
        },
        content: "→",
      };
    case "line":
      return {
        style: {
          width: 80, height: 3, borderRadius: 2,
          background: obj.stroke?.color ?? "#3b82f6",
        },
        content: "Line",
      };
    case "text":
      return {
        style: {
          width: 80, height: 36, borderRadius: 4,
          background: "rgba(0,0,0,0.6)", border: "1px solid rgba(255,255,255,0.2)",
          display: "flex", alignItems: "center", justifyContent: "center",
        },
        content: "Aa",
      };
    case "callout":
      return {
        style: {
          width: 80, height: 36, borderRadius: 6,
          background: "rgba(30,41,59,0.9)", border: "1px solid rgba(255,255,255,0.2)",
          display: "flex", alignItems: "center", justifyContent: "center",
        },
        content: "Callout",
      };
    case "highlight":
      return {
        style: {
          width: 80, height: 20, borderRadius: 3,
          background: `${obj.fill?.color ?? "#fbbf24"}66`,
          border: "1px solid rgba(251,191,36,0.5)",
        },
        content: "Highlight",
      };
    case "blur":
      return {
        style: {
          width: 80, height: 24, borderRadius: 2,
          background: "rgba(0,0,0,0.2)", border: "1px dashed rgba(239,68,68,0.6)",
        },
        content: "Blur",
      };
    case "spotlight":
      return {
        style: {
          width: 80, height: 80, borderRadius: "50%",
          background: "radial-gradient(circle, transparent 40%, rgba(0,0,0,0.4))",
          border: "1px solid rgba(255,255,255,0.3)",
        },
        content: "Spotlight",
      };
    case "magnifier":
      return {
        style: {
          width: 80, height: 80, borderRadius: "50%",
          background: "rgba(99,102,241,0.15)", border: "2px solid #6366f1",
        },
        content: "Magnifier",
      };
    case "sticker":
      return {
        style: {
          width: 64, height: 64, borderRadius: 12,
          background: "rgba(0,0,0,0.5)", border: "1px solid rgba(255,255,255,0.2)",
          display: "flex", alignItems: "center", justifyContent: "center",
          fontSize: 28,
        },
        content: "🎉",
      };
    case "freehand":
      return {
        style: {
          width: 60, height: 40,
          border: `2px dashed ${color}`,
          display: "flex", alignItems: "center", justifyContent: "center",
          borderRadius: 4,
        },
        content: "✏️",
      };
    case "redaction":
      return {
        style: {
          width: 80, height: 24, borderRadius: 2,
          background: "#000000", border: "1px solid rgba(255,255,255,0.3)",
        },
        content: "Redact",
      };
    default: {
      const label = String(toolId).replace(/-/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
      return {
        style: {
          padding: "6px 14px", borderRadius: 8,
          background: `linear-gradient(135deg, ${color}dd, ${color}88)`,
          color: "#fff", fontSize: 13, fontWeight: 600,
          whiteSpace: "nowrap",
        },
        content: label,
      };
    }
  }
}

export default DndProvider;
