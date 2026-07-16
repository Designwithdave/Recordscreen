import React, { useCallback, useState, type PointerEvent } from "react";
import { DndContext, PointerSensor, KeyboardSensor, useSensor, useSensors, DragOverlay, type DragStartEvent, type DragEndEvent } from "@dnd-kit/core";
import { snapCenterToCursor } from "@dnd-kit/modifiers";
import { usePresentationStore } from "../store";
import type { PresentationToolId } from "../types";
import { createDefaultObject } from "../constants";

const TOOL_DATA = "presentation-tool";

export function isToolDrag(active: any): active is { id: string; data: { current: { type: typeof TOOL_DATA; toolId: PresentationToolId } } } {
  return active?.data?.current?.type === TOOL_DATA;
}

interface DndProviderProps {
  children: React.ReactNode;
  /** Called with normalized (0-1) position when a tool is dropped on canvas */
  onToolDrop: (toolId: PresentationToolId, x: number, y: number) => void;
}

const DndProvider: React.FC<DndProviderProps> = ({ children, onToolDrop }) => {
  const [draggedToolId, setDraggedToolId] = useState<PresentationToolId | null>(null);

  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { distance: 4 },
    }),
    useSensor(KeyboardSensor)
  );

  const handleDragStart = useCallback((event: DragStartEvent) => {
    const { active } = event;
    if (isToolDrag(active)) {
      setDraggedToolId(active.data.current.toolId);
      usePresentationStore.getState().setDraggedToolId(active.data.current.toolId);
    }
  }, []);

  const handleDragEnd = useCallback((event: DragEndEvent) => {
    const { active, over } = event;
    setDraggedToolId(null);
    usePresentationStore.getState().setDraggedToolId(null);

    if (!isToolDrag(active)) return;

    const toolId = active.data.current.toolId;

    // If dropped on a valid drop target, the drop target handles it
    // Otherwise, check if we have canvas coordinates
    if (over && over.data.current?.type === "canvas-drop") {
      const rect = (event as any).activatorEvent?.target?.closest?.("[data-drop-zone]")?.getBoundingClientRect?.();
      // Handled by the drop target's onDrop handler
      return;
    }
  }, []);

  const handleDragCancel = useCallback(() => {
    setDraggedToolId(null);
    usePresentationStore.getState().setDraggedToolId(null);
  }, []);

  return (
    <DndContext
      sensors={sensors}
      onDragStart={handleDragStart}
      onDragEnd={handleDragEnd}
      onDragCancel={handleDragCancel}
      modifiers={[snapCenterToCursor]}
    >
      {children}
      <DragOverlay dropAnimation={null}>
        {draggedToolId ? <DragPreview toolId={draggedToolId} /> : null}
      </DragOverlay>
    </DndContext>
  );
};

function DragPreview({ toolId }: { toolId: PresentationToolId }) {
  const obj = createDefaultObject(toolId, {
    x: 0, y: 0,
    startTime: 0,
    endTime: 3,
  });
  const color = obj.fill?.color ?? obj.stroke?.color ?? "#3b82f6";
  const label = toolId
    .replace(/-/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());

  return (
    <div
      style={{
        padding: "6px 12px",
        borderRadius: 8,
        background: `linear-gradient(135deg, ${color}dd, ${color}88)`,
        color: "#fff",
        fontSize: 12,
        fontWeight: 600,
        fontFamily: "system-ui, sans-serif",
        boxShadow: "0 4px 14px rgba(0,0,0,0.3)",
        whiteSpace: "nowrap",
        userSelect: "none",
        pointerEvents: "none",
      }}
    >
      {label}
    </div>
  );
}

export default DndProvider;
