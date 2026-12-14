import { useRef, useEffect } from "react";
import { motion } from "framer-motion";
import {
  ComputerIcon,
  WindowsNewIcon,
  AlertCircleIcon,
  Camera01Icon,
  Mic01Icon,
  Drag01Icon,
} from "hugeicons-react";
import { cn } from "@/lib/utils";
import type { Scene } from "@/types/scene";

interface SceneCardProps {
  scene: Scene;
  index: number;
  isActive: boolean;
  isSelected: boolean;
  isRecording: boolean;
  onSelect: () => void;
  onActivate: () => void;
  onDragStart: (e: React.DragEvent) => void;
  onDragOver: (e: React.DragEvent) => void;
  onDrop: (e: React.DragEvent) => void;
  onDragEnd: () => void;
  previewStream?: MediaStream | null;
  className?: string;
}

export default function SceneCard({
  scene,
  index,
  isActive,
  isSelected,
  isRecording,
  onSelect,
  onActivate,
  onDragStart,
  onDragOver,
  onDrop,
  onDragEnd,
  previewStream,
  className,
}: SceneCardProps) {
  const videoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    if (previewStream && !isRecording) {
      video.srcObject = previewStream;
      video.play().catch(() => {});
    } else {
      video.srcObject = null;
    }
    return () => {
      video.srcObject = null;
    };
  }, [previewStream, isRecording]);

  const isUnavailable = !scene.sourceAvailable;
  const shortcutLabel = scene.shortcut ?? (index < 9 ? `Ctrl+${index + 1}` : null);

  return (
    <motion.div
      layout
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -8 }}
      transition={{ duration: 0.15 }}
      draggable
      onDragStart={onDragStart as any}
      onDragOver={onDragOver}
      onDrop={onDrop}
      onDragEnd={onDragEnd}
      onClick={onSelect}
      onDoubleClick={onActivate}
      className={cn(
        "group relative flex items-center gap-2.5 rounded-[5px] border px-2.5 py-2 cursor-pointer transition-all duration-150",
        isActive && isRecording
          ? "border-red-500/40 bg-red-500/10 shadow-[0_0_0_1px_rgba(239,68,68,0.2)]"
          : isActive
            ? "border-primary/40 bg-primary/10 shadow-[0_0_0_1px_rgba(139,92,246,0.15)]"
            : isSelected
              ? "border-primary/25 bg-primary/5"
              : "border-border/8 bg-secondary/50 hover:bg-secondary hover:border-border/20",
        isUnavailable && "opacity-50",
        className
      )}
    >
      <div
        className="flex items-center justify-center opacity-0 group-hover:opacity-60 cursor-grab active:cursor-grabbing transition-opacity"
        data-scene-drag-handle
      >
        <Drag01Icon className="h-3 w-3 text-foreground/50" />
      </div>

      <div className="relative h-10 w-16 rounded-md bg-accent border border-border/8 overflow-hidden shrink-0">
        {previewStream && !isRecording ? (
          <video
            ref={videoRef}
            autoPlay
            playsInline
            muted
            className="h-full w-full object-cover"
          />
        ) : scene.thumbnailDataUrl ? (
          <img
            src={scene.thumbnailDataUrl}
            alt=""
            className="h-full w-full object-cover"
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center">
            {scene.sourceType === "screen" ? (
              <ComputerIcon className="h-4 w-4 text-foreground/30" />
            ) : (
              <WindowsNewIcon className="h-4 w-4 text-foreground/30" />
            )}
          </div>
        )}
        {isActive && isRecording && (
          <div className="absolute top-0.5 right-0.5 h-1.5 w-1.5 rounded-full bg-red-500 animate-pulse" />
        )}
      </div>

      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-1.5">
          <span className="text-[10px] font-mono text-foreground/30 tabular-nums">
            {index + 1}
          </span>
          <p className="text-xs font-medium text-foreground truncate">
            {scene.name}
          </p>
        </div>
        <div className="flex items-center gap-1.5 mt-0.5">
          {isUnavailable ? (
            <span className="flex items-center gap-0.5 text-[9px] text-amber-400">
              <AlertCircleIcon className="h-2.5 w-2.5" />
              Missing Source
            </span>
          ) : (
            <span className="flex items-center gap-1 text-[9px] text-foreground/40 truncate">
              {scene.sourceName ? (
                <>
                  {scene.sourceType === "screen" ? (
                    <ComputerIcon className="h-2.5 w-2.5 text-foreground/30 shrink-0" />
                  ) : (
                    <WindowsNewIcon className="h-2.5 w-2.5 text-foreground/30 shrink-0" />
                  )}
                  <span className="truncate">{scene.sourceName}</span>
                </>
              ) : (
                "No source"
              )}
            </span>
          )}
          {scene.cameraEnabled && (
            <Camera01Icon className="h-2.5 w-2.5 text-foreground/30 shrink-0" />
          )}
          {scene.microphoneEnabled && (
            <Mic01Icon className="h-2.5 w-2.5 text-foreground/30 shrink-0" />
          )}
        </div>
      </div>

      {shortcutLabel && (
        <span className="text-[8px] font-mono text-foreground/25 bg-foreground/5 px-1 py-0.5 rounded shrink-0">
          {shortcutLabel}
        </span>
      )}
    </motion.div>
  );
}
