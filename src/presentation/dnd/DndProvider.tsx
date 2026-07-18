import React from "react";
import { DndContext, PointerSensor, KeyboardSensor, useSensor, useSensors } from "@dnd-kit/core";

export const CANVAS_DROP_ID = "presentation-canvas-drop";

interface DndProviderProps {
  children: React.ReactNode;
}

/**
 * Minimal DndContext for sortable layer reordering only.
 * Toolbar→canvas uses pointer events for smooth non-jank interaction.
 */
const DndProvider: React.FC<DndProviderProps> = ({ children }) => {
  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { distance: 6 },
    }),
    useSensor(KeyboardSensor)
  );

  return <DndContext sensors={sensors}>{children}</DndContext>;
};

export default DndProvider;
