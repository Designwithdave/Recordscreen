import React, { useCallback } from "react";
import { usePresentationStore } from "../store";
import type { PresentationToolId } from "../types";
import { PRESENTATION_TOOLS, TOOL_CATEGORIES } from "../tools/registry";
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
  SearchMinusIcon,
  SearchAddIcon,
  Refresh01Icon,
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
    setCreatingTool,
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
    canvasZoom,
    canvasViewportSize,
    zoomBy,
    resetView,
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
                <Tooltip key={tool.id}>
                  <TooltipTrigger asChild>
                    <Button
                      variant={activeTool === tool.id ? "secondary" : "ghost"}
                      size="sm"
                      className="h-7 w-7 p-0 text-[13px] font-mono"
                      onPointerDown={(e) => {
                        // Start creation mode: drag this tool onto canvas
                        setCreatingTool(tool.id);
                        e.preventDefault();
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

        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="sm"
              className="h-7 w-7 p-0"
              onClick={() =>
                zoomBy(1 / 1.2, {
                  x: canvasViewportSize.width / 2,
                  y: canvasViewportSize.height / 2,
                })
              }
              title="Zoom out (Ctrl+-)"
            >
              <SearchMinusIcon className="h-3.5 w-3.5" />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom" className="text-[10px]">Zoom Out (Ctrl+-)</TooltipContent>
        </Tooltip>

        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="sm"
              className="h-7 px-1.5 text-[10px] tabular-nums"
              onClick={resetView}
              title="Reset view (Ctrl+0)"
            >
              {Math.round(canvasZoom * 100)}%
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom" className="text-[10px]">Reset View (Ctrl+0)</TooltipContent>
        </Tooltip>

        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="sm"
              className="h-7 w-7 p-0"
              onClick={() =>
                zoomBy(1.2, {
                  x: canvasViewportSize.width / 2,
                  y: canvasViewportSize.height / 2,
                })
              }
              title="Zoom in (Ctrl+=)"
            >
              <SearchAddIcon className="h-3.5 w-3.5" />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom" className="text-[10px]">Zoom In (Ctrl+=)</TooltipContent>
        </Tooltip>

        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="sm"
              className="h-7 w-7 p-0"
              onClick={resetView}
            >
              <Refresh01Icon className="h-3.5 w-3.5" />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom" className="text-[10px]">Reset View (Ctrl+0)</TooltipContent>
        </Tooltip>

        <Separator orientation="vertical" className="h-6" />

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
