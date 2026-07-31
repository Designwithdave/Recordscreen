import React, { useState, useRef } from "react";
import { usePresentationStore } from "../store";
import type { PresentationObject } from "../types";
import { cn } from "@/lib/utils";
import {
  EyeIcon,
  ViewOffIcon,
  LockIcon,
  SquareUnlock01Icon,
  Delete02Icon,
  Delete01Icon,
  Copy01Icon,
  ArrowUp01Icon,
  ArrowDown01Icon,
  TextIcon,
  ArrowRight01Icon,
  SquareIcon,
  CircleIcon,
  Image01Icon,
  Mouse01Icon,
  PencilIcon,
  BlurIcon,
  Sun01Icon,
  SearchAddIcon,
  Chat01Icon,
  StarIcon,
  CheckmarkCircle02Icon,
} from "hugeicons-react";

const TYPE_ICONS: Record<PresentationObject["type"], React.ElementType> = {
  text: TextIcon,
  arrow: ArrowRight01Icon,
  line: ArrowRight01Icon,
  rectangle: SquareIcon,
  "rounded-rectangle": SquareIcon,
  circle: CircleIcon,
  ellipse: CircleIcon,
  freehand: Mouse01Icon,
  highlight: PencilIcon,
  blur: BlurIcon,
  spotlight: Sun01Icon,
  magnifier: SearchAddIcon,
  callout: Chat01Icon,
  sticker: StarIcon,
  redaction: Image01Icon,
};

const TYPE_LABELS: Record<PresentationObject["type"], string> = {
  text: "Text",
  arrow: "Arrow",
  line: "Line",
  rectangle: "Rectangle",
  "rounded-rectangle": "Rounded Rect",
  circle: "Circle",
  ellipse: "Ellipse",
  freehand: "Freehand",
  highlight: "Highlight",
  blur: "Blur",
  spotlight: "Spotlight",
  magnifier: "Magnifier",
  callout: "Callout",
  sticker: "Sticker",
  redaction: "Redaction",
};

interface LayersPanelProps {
  className?: string;
}

export const LayersPanel: React.FC<LayersPanelProps> = ({ className }) => {
  const {
    objects,
    selectedIds,
    selectObject,
    selectObjects,
    clearSelection,
    updateObject,
    toggleHidden,
    toggleLock,
    removeObjects,
    duplicateObjects,
    bringToFront,
    sendToBack,
    bringForward,
    sendBackward,
  } = usePresentationStore();

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editValue, setEditValue] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  // Sort by layer index descending so top layers appear at the top of the list.
  const sortedObjects = React.useMemo(
    () => [...objects].sort((a, b) => b.layerIndex - a.layerIndex),
    [objects]
  );

  const hasSelection = selectedIds.length > 0;
  const allSelected = selectedIds.length === sortedObjects.length && sortedObjects.length > 0;

  const startRename = (obj: PresentationObject) => {
    setEditingId(obj.id);
    setEditValue(obj.name || TYPE_LABELS[obj.type]);
    requestAnimationFrame(() => inputRef.current?.focus());
  };

  const commitRename = () => {
    if (editingId) {
      const trimmed = editValue.trim();
      if (trimmed) {
        updateObject(editingId, { name: trimmed });
      }
    }
    setEditingId(null);
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter") commitRename();
    if (e.key === "Escape") setEditingId(null);
  };

  const handleSelectAll = () => {
    if (allSelected) clearSelection();
    else selectObjects(sortedObjects.map((o) => o.id));
  };

  const handleClearAll = () => {
    if (objects.length === 0) return;
    if (window.confirm(`Delete all ${objects.length} annotation layers? This cannot be undone.`)) {
      removeObjects(objects.map((o) => o.id));
    }
  };

  const handleDeleteSelected = () => {
    if (selectedIds.length === 0) return;
    removeObjects(selectedIds);
  };

  const handleDuplicateSelected = () => {
    if (selectedIds.length === 0) return;
    duplicateObjects(selectedIds);
  };

  if (objects.length === 0) {
    return (
      <div
        className={cn(
          "flex flex-col items-center justify-center gap-2 p-4 text-center text-foreground/40 text-xs",
          className
        )}
      >
        <div className="h-8 w-8 rounded-xl bg-secondary flex items-center justify-center">
          <LayersIcon className="h-4 w-4" />
        </div>
        <p>No annotation layers yet.</p>
        <p className="text-[10px] text-foreground/30">
          Select a tool above and draw on the canvas.
        </p>
      </div>
    );
  }

  return (
    <div className={cn("flex flex-col h-full", className)}>
      {/* Toolbar */}
      <div className="flex items-center justify-between px-3 py-2 border-b border-border/30">
        <div className="flex items-center gap-2">
          <span className="text-[10px] font-semibold uppercase tracking-[0.14em] text-foreground/50">
            Layers
          </span>
          <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-secondary text-muted-foreground">
            {objects.length}
          </span>
        </div>
        <div className="flex items-center gap-1">
          <LayerActionButton
            icon={allSelected ? CheckmarkCircle02Icon : TextIcon}
            title={allSelected ? "Deselect all" : "Select all"}
            onClick={handleSelectAll}
          />
          <LayerActionButton
            icon={Copy01Icon}
            title="Duplicate selected"
            onClick={handleDuplicateSelected}
            disabled={!hasSelection}
          />
          <LayerActionButton
            icon={ArrowUp01Icon}
            title="Bring to front"
            onClick={() => selectedIds.forEach(bringToFront)}
            disabled={!hasSelection}
          />
          <LayerActionButton
            icon={ArrowDown01Icon}
            title="Send to back"
            onClick={() => selectedIds.forEach(sendToBack)}
            disabled={!hasSelection}
          />
          <LayerActionButton
            icon={Delete01Icon}
            title="Delete selected"
            onClick={handleDeleteSelected}
            disabled={!hasSelection}
            destructive
          />
        </div>
      </div>

      {/* List */}
      <div className="flex-1 overflow-y-auto py-1">
        {sortedObjects.map((obj) => {
          const selected = selectedIds.includes(obj.id);
          const Icon = TYPE_ICONS[obj.type];
          return (
            <div
              key={obj.id}
              onClick={() => selectObject(obj.id)}
              onDoubleClick={() => startRename(obj)}
              className={cn(
                "group flex items-center gap-2 px-3 py-1.5 text-xs cursor-pointer transition-colors",
                selected ? "bg-primary/10 text-primary" : "hover:bg-secondary/40 text-foreground/80"
              )}
            >
              <Icon className="h-3.5 w-3.5 shrink-0 text-foreground/40" />
              <div className="flex-1 min-w-0">
                {editingId === obj.id ? (
                  <input
                    ref={inputRef}
                    value={editValue}
                    onChange={(e) => setEditValue(e.target.value)}
                    onBlur={commitRename}
                    onKeyDown={handleKeyDown}
                    onClick={(e) => e.stopPropagation()}
                    className="w-full h-6 px-1.5 rounded bg-background border border-primary/40 text-xs focus:outline-none"
                  />
                ) : (
                  <span className="block truncate">
                    {obj.name || TYPE_LABELS[obj.type]}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity">
                <LayerActionButton
                  icon={obj.hidden ? ViewOffIcon : EyeIcon}
                  title={obj.hidden ? "Show" : "Hide"}
                  onClick={(e) => {
                    e.stopPropagation();
                    toggleHidden(obj.id);
                  }}
                />
                <LayerActionButton
                  icon={obj.locked ? LockIcon : SquareUnlock01Icon}
                  title={obj.locked ? "Unlock" : "Lock"}
                  onClick={(e) => {
                    e.stopPropagation();
                    toggleLock(obj.id);
                  }}
                />
              </div>
            </div>
          );
        })}
      </div>

      {/* Footer */}
      <div className="px-3 py-2 border-t border-border/30">
        <button
          onClick={handleClearAll}
          className="w-full h-7 rounded-lg text-[10px] font-medium text-foreground/50 hover:text-red-400 hover:bg-red-500/8 transition-colors"
        >
          Clear All Layers
        </button>
      </div>
    </div>
  );
};

function LayerActionButton({
  icon: Icon,
  title,
  onClick,
  disabled,
  destructive,
}: {
  icon: React.ElementType;
  title: string;
  onClick: (e: React.MouseEvent) => void;
  disabled?: boolean;
  destructive?: boolean;
}) {
  return (
    <button
      title={title}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "h-6 w-6 rounded-md flex items-center justify-center transition-colors",
        disabled
          ? "opacity-30 cursor-not-allowed"
          : destructive
          ? "hover:text-red-400 hover:bg-red-500/10 text-foreground/40"
          : "hover:bg-secondary hover:text-foreground text-foreground/40"
      )}
    >
      <Icon className="h-3 w-3" />
    </button>
  );
}

// Simple stacked-layers icon for the empty state.
function LayersIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      className={className}
    >
      <path d="M12 4L4 9l8 5 8-5-8-5z" />
      <path d="M4 14l8 5 8-5" />
      <path d="M4 19l8 5 8-5" />
    </svg>
  );
}

export default LayersPanel;
