import React from "react";
import { usePresentationStore } from "../store";
import type { PresentationToolId } from "../types";
import { PRESENTATION_TOOLS, TOOL_CATEGORIES } from "../tools/registry";
import { ToolbarDragSource } from "../dnd/ToolbarDragSource";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import { Tooltip, TooltipContent, TooltipTrigger, TooltipProvider } from "@/components/ui/tooltip";
import {
  ArrowUp01Icon,
  ArrowDown01Icon,
  LockIcon,
  Copy01Icon,
  Delete02Icon,
  Mouse01Icon,
  Group01Icon,
  UngroupItemsIcon,
  SquareUnlock01Icon,
} from "hugeicons-react";

interface PresentationToolbarProps {
  className?: string;
}

export const PresentationToolbar: React.FC<PresentationToolbarProps> = ({
  className,
}) => {
  const {
    activeTool,
    setActiveTool,
    selectedIds,
    objects,
    updateObject,
    removeObjects,
    duplicateObjects,
    addGroup,
    ungroup,
    lockSelection,
    unlockSelection,
    snapEnabled,
    setSnapEnabled,
    showAlignmentGuides,
    setShowAlignmentGuides,
    undo,
    redo,
  } = usePresentationStore();

  const hasSelection = selectedIds.length > 0;
  const selectedObj = hasSelection
    ? objects.find((o) => o.id === selectedIds[0])
    : null;
  const selectedGroupId = selectedObj?.groupId;
  const allLocked =
    hasSelection &&
    selectedIds.every((id) => objects.find((o) => o.id === id)?.locked);

  return (
    <TooltipProvider>
    <div
      className={cn(
        "flex flex-col gap-1 border-b bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/60",
        className
      )}
    >
      <div className="flex items-center gap-0.5 px-2 py-1.5 flex-wrap">
        <Button
          variant={activeTool === null ? "secondary" : "ghost"}
          size="sm"
          className="h-7 w-7 p-0"
          onClick={() => setActiveTool(null)}
        >
          <Mouse01Icon className="h-3.5 w-3.5" />
        </Button>

        {TOOL_CATEGORIES.map((cat) => {
          const tools = PRESENTATION_TOOLS.filter((t) => t.category === cat.key);
          return (
            <ToolButtonGroup key={cat.key} label={cat.label}>
              {tools.map((tool) => (
                <ToolbarDragSource
                  key={tool.id}
                  toolId={tool.id}
                  isActive={activeTool === tool.id}
                  onActivate={() =>
                    setActiveTool(
                      activeTool === tool.id ? null : tool.id
                    )
                  }
                >
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        variant={activeTool === tool.id ? "secondary" : "ghost"}
                        size="sm"
                        className="h-7 w-7 p-0 text-[13px] font-mono"
                        draggable
                        onDragStart={(e) => {
                          e.dataTransfer.setData("presentation-tool", tool.id);
                          e.dataTransfer.effectAllowed = "copy";
                          const preview = document.createElement("div");
                          preview.style.cssText =
                            "width:40px;height:40px;border-radius:8px;background:rgba(59,130,246,0.2);border:2px solid #3b82f6;display:flex;align-items:center;justify-content:center;font-size:20px;color:#3b82f6;pointer-events:none";
                          preview.textContent = tool.icon;
                          document.body.appendChild(preview);
                          e.dataTransfer.setDragImage(preview, 20, 20);
                          setTimeout(() => preview.remove(), 0);
                        }}
                        onClick={() =>
                          setActiveTool(
                            activeTool === tool.id ? null : tool.id
                          )
                        }
                      >
                        {tool.icon}
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent side="bottom" className="text-[10px]">
                      {tool.label}
                      {tool.shortcut ? ` (${tool.shortcut})` : ""}
                      <div className="text-foreground/50 mt-0.5">Drag to canvas</div>
                    </TooltipContent>
                  </Tooltip>
                </ToolbarDragSource>
              ))}
            </ToolButtonGroup>
          );
        })}

        <Separator orientation="vertical" className="h-6" />

        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="sm"
              className="h-7 px-1.5 text-[10px]"
              onClick={undo}
              disabled={false}
            >
              Undo
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom" className="text-[10px]">
            Ctrl+Z
          </TooltipContent>
        </Tooltip>

        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="sm"
              className="h-7 px-1.5 text-[10px]"
              onClick={redo}
              disabled={false}
            >
              Redo
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom" className="text-[10px]">
            Ctrl+Shift+Z
          </TooltipContent>
        </Tooltip>

        <Separator orientation="vertical" className="h-6" />

        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="sm"
              className="h-7 w-7 p-0"
              disabled={!hasSelection}
              onClick={() => duplicateObjects(selectedIds)}
            >
              <Copy01Icon className="h-3.5 w-3.5" />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom" className="text-[10px]">Duplicate (Ctrl+D)</TooltipContent>
        </Tooltip>

        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="sm"
              className="h-7 w-7 p-0"
              disabled={!hasSelection}
              onClick={() => removeObjects(selectedIds)}
            >
              <Delete02Icon className="h-3.5 w-3.5" />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom" className="text-[10px]">Delete (Del)</TooltipContent>
        </Tooltip>

        <Separator orientation="vertical" className="h-6" />

        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="sm"
              className="h-7 w-7 p-0"
              disabled={!hasSelection}
              onClick={() => {
                if (!hasSelection) return;
                const obj = objects.find((o) => o.id === selectedIds[0]);
                if (!obj) return;
                updateObject(obj.id, {
                  layerIndex: Math.min(
                    Math.max(...objects.map((o) => o.layerIndex)) + 1,
                    obj.layerIndex + 1
                  ),
                });
              }}
            >
              <ArrowUp01Icon className="h-3.5 w-3.5" />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom" className="text-[10px]">Bring Forward</TooltipContent>
        </Tooltip>

        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="sm"
              className="h-7 w-7 p-0"
              disabled={!hasSelection}
              onClick={() => {
                if (!hasSelection) return;
                const obj = objects.find((o) => o.id === selectedIds[0]);
                if (!obj) return;
                updateObject(obj.id, {
                  layerIndex: Math.max(0, obj.layerIndex - 1),
                });
              }}
            >
              <ArrowDown01Icon className="h-3.5 w-3.5" />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom" className="text-[10px]">Send Backward</TooltipContent>
        </Tooltip>

        <Separator orientation="vertical" className="h-6" />

        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="sm"
              className="h-7 w-7 p-0"
              disabled={!hasSelection || selectedIds.length < 2}
              onClick={() => addGroup([...selectedIds])}
            >
              <Group01Icon className="h-3.5 w-3.5" />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom" className="text-[10px]">Group (Ctrl+G)</TooltipContent>
        </Tooltip>

        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="sm"
              className="h-7 w-7 p-0"
              disabled={!selectedGroupId}
              onClick={() => selectedGroupId && ungroup(selectedGroupId)}
            >
              <UngroupItemsIcon className="h-3.5 w-3.5" />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom" className="text-[10px]">Ungroup (Ctrl+Shift+G)</TooltipContent>
        </Tooltip>

        <Separator orientation="vertical" className="h-6" />

        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="sm"
              className="h-7 w-7 p-0"
              disabled={!hasSelection}
              onClick={() => (allLocked ? unlockSelection() : lockSelection())}
            >
              {allLocked ? (
                <SquareUnlock01Icon className="h-3.5 w-3.5" />
              ) : (
                <LockIcon className="h-3.5 w-3.5" />
              )}
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom" className="text-[10px]">
            {allLocked ? "Unlock" : "Lock"} Selection
          </TooltipContent>
        </Tooltip>

        <div className="flex-1" />

        <div className="flex items-center gap-3 px-1">
          <div className="flex items-center gap-1.5">
            <Label className="text-[9px] text-foreground/50">Snap</Label>
            <Switch
              checked={snapEnabled}
              onCheckedChange={setSnapEnabled}
            />
          </div>
          <div className="flex items-center gap-1.5">
            <Label className="text-[9px] text-foreground/50">Guides</Label>
            <Switch
              checked={showAlignmentGuides}
              onCheckedChange={setShowAlignmentGuides}
            />
          </div>
        </div>
      </div>
    </div>
    </TooltipProvider>
  );
};

function ToolButtonGroup({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return <>{children}</>;
}
