import React, { useCallback, useMemo } from "react";
import {
  SortableContext,
  verticalListSortingStrategy,
  useSortable,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useDndContext } from "@dnd-kit/core";
import {
  ArrowUp01Icon,
  ArrowDown01Icon,
  LockIcon,
  ViewIcon,
  ViewOffIcon,
  Delete02Icon,
} from "hugeicons-react";
import { usePresentationStore, getVisibleObjects } from "../store";
import { cn } from "@/lib/utils";

interface SortableLayersProps {
  currentTime: number;
  className?: string;
}

export const SortableLayers: React.FC<SortableLayersProps> = ({
  currentTime,
  className,
}) => {
  const objects = usePresentationStore((s) => s.objects);
  const selectedIds = usePresentationStore((s) => s.selectedIds);
  const selectObject = usePresentationStore((s) => s.selectObject);
  const toggleHidden = usePresentationStore((s) => s.toggleHidden);
  const toggleLock = usePresentationStore((s) => s.toggleLock);
  const removeObject = usePresentationStore((s) => s.removeObject);
  const bringForward = usePresentationStore((s) => s.bringForward);
  const sendBackward = usePresentationStore((s) => s.sendBackward);

  const sorted = useMemo(
    () => [...objects].sort((a, b) => b.layerIndex - a.layerIndex),
    [objects]
  );

  const isVisible = (obj: { hidden: boolean; startTime: number; endTime: number }) =>
    !obj.hidden && obj.startTime <= currentTime && obj.endTime >= currentTime;

  return (
    <div className={cn("flex flex-col gap-0.5 overflow-y-auto", className)}>
      <div className="flex items-center justify-between px-2 py-1">
        <span className="text-[10px] font-semibold uppercase tracking-wider text-foreground/50">
          Layers
        </span>
        <span className="text-[10px] tabular-nums text-foreground/40">
          {objects.length}
        </span>
      </div>
      <SortableContext items={sorted.map((o) => o.id)} strategy={verticalListSortingStrategy}>
        {sorted.map((obj) => (
          <SortableLayerItem
            key={obj.id}
            obj={obj}
            isSelected={selectedIds.includes(obj.id)}
            isTimeVisible={isVisible(obj)}
            onSelect={(multi) => selectObject(obj.id, multi)}
            onToggleHidden={() => toggleHidden(obj.id)}
            onToggleLock={() => toggleLock(obj.id)}
            onDelete={() => removeObject(obj.id)}
            onBringForward={() => bringForward(obj.id)}
            onSendBackward={() => sendBackward(obj.id)}
          />
        ))}
      </SortableContext>
    </div>
  );
};

interface SortableLayerItemProps {
  obj: { id: string; name: string; type: string; locked: boolean; hidden: boolean };
  isSelected: boolean;
  isTimeVisible: boolean;
  onSelect: (multi: boolean) => void;
  onToggleHidden: () => void;
  onToggleLock: () => void;
  onDelete: () => void;
  onBringForward: () => void;
  onSendBackward: () => void;
}

function SortableLayerItem({
  obj, isSelected, isTimeVisible,
  onSelect, onToggleHidden, onToggleLock, onDelete,
  onBringForward, onSendBackward,
}: SortableLayerItemProps) {
  const {
    attributes, listeners, setNodeRef, transform, transition, isDragging,
  } = useSortable({ id: obj.id });

  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : obj.hidden ? 0.4 : 1,
    zIndex: isDragging ? 100 : undefined,
  };

  const ctx = useDndContext();
  const isActive = ctx?.active?.id === obj.id;
  const isOver = !!ctx?.over && ctx.over.id === obj.id && !isActive;

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={cn(
        "relative flex items-center gap-1.5 px-2 py-1.5 rounded-md text-[11px] group transition-colors",
        isSelected && "bg-blue-500/15 text-blue-200",
        isActive && "ring-1 ring-blue-500/40",
        !isSelected && "hover:bg-foreground/5"
      )}
      onClick={(e) => onSelect(e.shiftKey)}
    >
      {isOver && (
        <div className="absolute left-1 right-1 -top-0.5 h-0.5 rounded-full bg-blue-500" />
      )}
      <button
        type="button"
        className="cursor-grab text-foreground/25 hover:text-foreground/50"
        {...listeners}
        {...attributes}
        tabIndex={-1}
      >
        <span className="text-[10px]">::</span>
      </button>

      <span className={cn("flex-1 truncate", !isTimeVisible && "italic text-foreground/35")}>
        {obj.name}
      </span>

      <span className="text-[9px] text-foreground/35 uppercase font-mono shrink-0">
        {obj.type.slice(0, 4)}
      </span>

      <div className="hidden group-hover:flex items-center gap-0.5 shrink-0">
        <button
          type="button"
          className={cn("p-0.5 rounded hover:bg-foreground/10", obj.locked && "text-amber-400")}
          onClick={(e) => { e.stopPropagation(); onToggleLock(); }}
          title={obj.locked ? "Unlock" : "Lock"}
        >
          <LockIcon className="h-2.5 w-2.5" />
        </button>
        <button
          type="button"
          className={cn("p-0.5 rounded hover:bg-foreground/10", obj.hidden && "text-red-400")}
          onClick={(e) => { e.stopPropagation(); onToggleHidden(); }}
          title={obj.hidden ? "Show" : "Hide"}
        >
          {obj.hidden ? <ViewOffIcon className="h-2.5 w-2.5" /> : <ViewIcon className="h-2.5 w-2.5" />}
        </button>
        <button
          type="button"
          className="p-0.5 rounded hover:bg-red-500/20 text-foreground/30 hover:text-red-400"
          onClick={(e) => { e.stopPropagation(); onDelete(); }}
          title="Delete"
        >
          <Delete02Icon className="h-2.5 w-2.5" />
        </button>
      </div>
    </div>
  );
}
