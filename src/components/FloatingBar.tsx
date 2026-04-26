import { useCallback, useEffect, useMemo, useState, type PointerEvent as ReactPointerEvent } from "react";
import { FolderOpen, GripVertical, LogIn, Minus, Square, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Z_INDEX } from "@/lib/zIndex";

type FloatingBarProps = {
  isRecording: boolean;
  onRecordToggle: () => void;
  onOpenStudio: () => void;
  onSignIn: () => void;
  onOpenProject: () => void;
  onMinimizeWindow: () => void;
  onCloseWindow: () => void;
};

type Position = { x: number; y: number };

const POSITION_KEY = "floatingBarPosition";

function readInitialPosition(): Position {
  if (typeof window === "undefined") return { x: 0, y: 0 };
  const raw = localStorage.getItem(POSITION_KEY);
  if (!raw) return { x: 0, y: 0 };
  try {
    const parsed = JSON.parse(raw) as Partial<Position>;
    return {
      x: Number.isFinite(parsed.x) ? parsed.x : 0,
      y: Number.isFinite(parsed.y) ? parsed.y : 0,
    };
  } catch {
    return { x: 0, y: 0 };
  }
}

export default function FloatingBar({
  isRecording,
  onRecordToggle,
  onOpenStudio,
  onSignIn,
  onOpenProject,
  onMinimizeWindow,
  onCloseWindow,
}: FloatingBarProps) {
  const [position, setPosition] = useState<Position>(() => readInitialPosition());

  useEffect(() => {
    localStorage.setItem(POSITION_KEY, JSON.stringify(position));
  }, [position]);

  const handlePointerDown = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement).closest("[data-no-drag='true']")) return;

    const startX = event.clientX;
    const startY = event.clientY;
    const startPosition = { ...position };

    const onPointerMove = (moveEvent: PointerEvent) => {
      const deltaX = moveEvent.clientX - startX;
      const deltaY = moveEvent.clientY - startY;
      setPosition({
        x: startPosition.x + deltaX,
        y: startPosition.y + deltaY,
      });
    };

    const onPointerUp = () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
    };

    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
  }, [position]);

  const containerStyle = useMemo(
    () => ({
      position: "fixed" as const,
      bottom: "24px",
      left: "50%",
      transform: `translateX(-50%) translate(${position.x}px, ${position.y}px)`,
      zIndex: Z_INDEX.floatingBar,
      width: "fit-content",
      transition: "all 0.2s ease",
      WebkitAppRegion: "drag" as const,
    }),
    [position.x, position.y]
  );

  return (
    <div
      style={containerStyle}
      onPointerDown={handlePointerDown}
      className="pointer-events-auto flex w-fit select-none items-center gap-2 rounded-[18px] border border-white/20 bg-zinc-950/55 px-3 py-2 shadow-2xl shadow-black/40 backdrop-blur-xl"
    >
      <div className="text-zinc-300/90">
        <GripVertical className="h-4 w-4" />
      </div>

      <Button
        data-no-drag="true"
        type="button"
        variant="ghost"
        size="sm"
        className="h-8 px-2 text-zinc-100 hover:bg-white/10"
        style={{ WebkitAppRegion: "no-drag" }}
        onClick={onSignIn}
      >
        <LogIn className="mr-1.5 h-3.5 w-3.5" />
        Sign In
      </Button>

      <Button
        data-no-drag="true"
        type="button"
        size="sm"
        className={`h-8 px-3 text-white ${
          isRecording ? "bg-red-600 hover:bg-red-500" : "bg-emerald-600 hover:bg-emerald-500"
        }`}
        style={{ WebkitAppRegion: "no-drag" }}
        onClick={onRecordToggle}
      >
        {isRecording ? "Stop" : "Record"}
      </Button>

      <Button
        data-no-drag="true"
        type="button"
        variant="ghost"
        size="sm"
        className="h-8 px-2 text-zinc-100 hover:bg-white/10"
        style={{ WebkitAppRegion: "no-drag" }}
        onClick={onOpenProject}
      >
        <FolderOpen className="mr-1.5 h-3.5 w-3.5" />
        Open Project
      </Button>

      <Button
        data-no-drag="true"
        type="button"
        variant="outline"
        size="sm"
        className="h-8 border-white/20 bg-white/5 px-2 text-zinc-100 hover:bg-white/15"
        style={{ WebkitAppRegion: "no-drag" }}
        onClick={onOpenStudio}
      >
        <Square className="mr-1.5 h-3.5 w-3.5" />
        Open Studio
      </Button>

      <div className="mx-1 h-5 w-px bg-white/20" />

      <Button
        data-no-drag="true"
        type="button"
        variant="ghost"
        size="icon"
        className="h-7 w-7 text-zinc-300 hover:bg-white/10 hover:text-white"
        style={{ WebkitAppRegion: "no-drag" }}
        onClick={onMinimizeWindow}
      >
        <Minus className="h-3.5 w-3.5" />
      </Button>

      <Button
        data-no-drag="true"
        type="button"
        variant="ghost"
        size="icon"
        className="h-7 w-7 text-zinc-300 hover:bg-red-500/20 hover:text-red-300"
        style={{ WebkitAppRegion: "no-drag" }}
        onClick={onCloseWindow}
      >
        <X className="h-3.5 w-3.5" />
      </Button>
    </div>
  );
}
