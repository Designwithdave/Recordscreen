import { useState, useCallback, useRef } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  PlusSignIcon,
  MoreHorizontalCircle01Icon,
  Copy01Icon,
  Delete02Icon,
  PencilEdit01Icon,
  ComputerScreenShareIcon,
} from "hugeicons-react";
import { Button } from "@/components/ui/button";
import { useSceneStore } from "@/state/sceneStore";
import type { Scene } from "@/types/scene";
import { cn } from "@/lib/utils";
import SceneCard from "./SceneCard";

interface SceneListPanelProps {
  isRecording: boolean;
  onActivateScene: (scene: Scene) => void;
  onSelectSource: (sceneId: string) => void;
  previewStream?: MediaStream | null;
  isDisabled?: boolean;
  className?: string;
}

export default function SceneListPanel({
  isRecording,
  onActivateScene,
  onSelectSource,
  previewStream,
  isDisabled,
  className,
}: SceneListPanelProps) {
  const scenes = useSceneStore((s) => s.scenes);
  const activeSceneId = useSceneStore((s) => s.activeSceneId);
  const selectedSceneId = useSceneStore((s) => s.selectedSceneId);
  const createScene = useSceneStore((s) => s.createScene);
  const duplicateScene = useSceneStore((s) => s.duplicateScene);
  const deleteScene = useSceneStore((s) => s.deleteScene);
  const reorderScenes = useSceneStore((s) => s.reorderScenes);
  const selectScene = useSceneStore((s) => s.selectScene);

  const [contextMenu, setContextMenu] = useState<string | null>(null);
  const dragIndexRef = useRef<number | null>(null);

  const handleAddScene = useCallback(() => {
    createScene();
  }, [createScene]);

  const handleDragStart = useCallback((index: number) => {
    return (e: React.DragEvent) => {
      dragIndexRef.current = index;
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("text/plain", String(index));
    };
  }, []);

  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
  }, []);

  const handleDrop = useCallback(
    (toIndex: number) => {
      return (e: React.DragEvent) => {
        e.preventDefault();
        const fromIndex = dragIndexRef.current;
        if (fromIndex !== null && fromIndex !== toIndex) {
          reorderScenes(fromIndex, toIndex);
        }
        dragIndexRef.current = null;
      };
    },
    [reorderScenes]
  );

  const handleDragEnd = useCallback(() => {
    dragIndexRef.current = null;
  }, []);

  return (
    <div className={cn("space-y-2", className)}>
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-1.5">
          <ComputerScreenShareIcon className="h-3.5 w-3.5 text-primary/70" />
          <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-foreground/50">
            Scenes
          </p>
          {scenes.length > 0 && (
            <span className="text-[9px] font-mono text-foreground/30 bg-foreground/5 px-1 py-0.5 rounded">
              {scenes.length}
            </span>
          )}
        </div>
        <Button
          variant="ghost"
          size="sm"
          onClick={handleAddScene}
          disabled={isDisabled}
          className="h-6 px-2 text-[10px] gap-1 rounded-lg"
        >
          <PlusSignIcon className="h-3 w-3" />
          Add
        </Button>
      </div>

      <div className="space-y-1">
        <AnimatePresence mode="popLayout">
          {scenes.map((scene, index) => (
            <div key={scene.id} className="relative">
              <SceneCard
                scene={scene}
                index={index}
                isActive={activeSceneId === scene.id}
                isSelected={selectedSceneId === scene.id}
                isRecording={isRecording}
                onSelect={() => selectScene(scene.id)}
                onActivate={() => onActivateScene(scene)}
                onDragStart={handleDragStart(index)}
                onDragOver={handleDragOver}
                onDrop={handleDrop(index)}
                onDragEnd={handleDragEnd}
                previewStream={
                  activeSceneId === scene.id ? previewStream : null
                }
              />

              <button
                onClick={(e) => {
                  e.stopPropagation();
                  setContextMenu(
                    contextMenu === scene.id ? null : scene.id
                  );
                }}
                className="absolute top-1 right-1 h-5 w-5 rounded flex items-center justify-center opacity-0 group-hover:opacity-100 hover:bg-foreground/10 transition-all"
              >
                <MoreHorizontalCircle01Icon className="h-3 w-3 text-foreground/50" />
              </button>

              <AnimatePresence>
                {contextMenu === scene.id && (
                  <motion.div
                    initial={{ opacity: 0, scale: 0.95, y: -4 }}
                    animate={{ opacity: 1, scale: 1, y: 0 }}
                    exit={{ opacity: 0, scale: 0.95, y: -4 }}
                    transition={{ duration: 0.1 }}
                    className="absolute right-0 top-7 z-50 min-w-[140px] rounded-lg border border-border/15 bg-card shadow-lg overflow-hidden"
                  >
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        onSelectSource(scene.id);
                        setContextMenu(null);
                      }}
                      className="flex w-full items-center gap-2 px-3 py-1.5 text-xs text-foreground/80 hover:bg-foreground/5 transition-colors"
                    >
                      <ComputerScreenShareIcon className="h-3 w-3" />
                      Choose Source
                    </button>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        selectScene(scene.id);
                        setContextMenu(null);
                      }}
                      className="flex w-full items-center gap-2 px-3 py-1.5 text-xs text-foreground/80 hover:bg-foreground/5 transition-colors"
                    >
                      <PencilEdit01Icon className="h-3 w-3" />
                      Edit
                    </button>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        duplicateScene(scene.id);
                        setContextMenu(null);
                      }}
                      className="flex w-full items-center gap-2 px-3 py-1.5 text-xs text-foreground/80 hover:bg-foreground/5 transition-colors"
                    >
                      <Copy01Icon className="h-3 w-3" />
                      Duplicate
                    </button>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        deleteScene(scene.id);
                        setContextMenu(null);
                      }}
                      className="flex w-full items-center gap-2 px-3 py-1.5 text-xs text-red-400 hover:bg-red-500/10 transition-colors"
                    >
                      <Delete02Icon className="h-3 w-3" />
                      Delete
                    </button>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          ))}
        </AnimatePresence>

        {scenes.length === 0 && (
          <div className="flex flex-col items-center justify-center py-6 gap-2 rounded-xl border border-dashed border-border/15 bg-secondary/30">
            <ComputerScreenShareIcon className="h-5 w-5 text-foreground/20" />
            <p className="text-[10px] text-foreground/35">
              No scenes yet
            </p>
            <Button
              variant="ghost"
              size="sm"
              onClick={handleAddScene}
              disabled={isDisabled}
              className="h-6 text-[10px] gap-1"
            >
              <PlusSignIcon className="h-3 w-3" />
              Add Scene
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
