import { useEffect, useMemo, useState } from "react";
import { motion, type PanInfo } from "framer-motion";
import { GripVertical, Maximize2, Minus, Pause, Play, Square, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Z_INDEX } from "@/lib/zIndex";

type FloatingBarProps = {
  timer: string;
  isRecording: boolean;
  isPaused: boolean;
  onRecord: () => void;
  onPause: () => void;
  onStop: () => void;
  onExpand: () => void;
  onMinimizeWindow: () => void;
  onCloseWindow: () => void;
};

type Position = { x: number; y: number };

const POSITION_KEY = "floatingBarPosition";
const BAR_WIDTH = 312;
const BAR_HEIGHT = 52;
const SNAP_MARGIN = 20;

function readInitialPosition(): Position {
  if (typeof window === "undefined") return { x: SNAP_MARGIN, y: SNAP_MARGIN };
  const raw = localStorage.getItem(POSITION_KEY);
  if (!raw) {
    return {
      x: Math.max(SNAP_MARGIN, window.innerWidth - BAR_WIDTH - SNAP_MARGIN),
      y: Math.max(SNAP_MARGIN, window.innerHeight - BAR_HEIGHT - SNAP_MARGIN),
    };
  }
  try {
    const parsed = JSON.parse(raw) as Partial<Position>;
    return {
      x: Number.isFinite(parsed.x) ? parsed.x : SNAP_MARGIN,
      y: Number.isFinite(parsed.y) ? parsed.y : SNAP_MARGIN,
    };
  } catch {
    return {
      x: Math.max(SNAP_MARGIN, window.innerWidth - BAR_WIDTH - SNAP_MARGIN),
      y: Math.max(SNAP_MARGIN, window.innerHeight - BAR_HEIGHT - SNAP_MARGIN),
    };
  }
}

export default function FloatingBar({
  timer,
  isRecording,
  isPaused,
  onRecord,
  onPause,
  onStop,
  onExpand,
  onMinimizeWindow,
  onCloseWindow,
}: FloatingBarProps) {
  const [position, setPosition] = useState<Position>(() => readInitialPosition());

  useEffect(() => {
    localStorage.setItem(POSITION_KEY, JSON.stringify(position));
  }, [position]);

  const containerStyle = useMemo(
    () => ({
      position: "fixed" as const,
      left: position.x,
      top: position.y,
      zIndex: Z_INDEX.floatingBar,
      width: "fit-content",
      WebkitAppRegion: "drag" as const,
    }),
    [position]
  );

  const handleSnap = (_event: MouseEvent | TouchEvent | PointerEvent, info: PanInfo) => {
    const x = info.point.x;
    const y = info.point.y;
    const nextX =
      x < window.innerWidth / 2
        ? SNAP_MARGIN
        : Math.max(SNAP_MARGIN, window.innerWidth - BAR_WIDTH - SNAP_MARGIN);
    const nextY = Math.max(
      SNAP_MARGIN,
      Math.min(window.innerHeight - BAR_HEIGHT - SNAP_MARGIN, y)
    );

    setPosition({ x: nextX, y: nextY });
  };

  return (
    <motion.div
      style={containerStyle}
      drag
      dragMomentum={false}
      dragElastic={0.1}
      layout={false}
      onDragEnd={handleSnap}
      className="fixed z-[100] select-none"
    >
      <div className="pointer-events-auto flex items-center gap-2.5 rounded-full border border-white/10 bg-black/72 px-3 py-2 shadow-md backdrop-blur-md">
        <div className="text-zinc-300/90">
          <GripVertical className="h-4 w-4" />
        </div>

        <span className="min-w-[82px] text-center font-mono text-sm text-zinc-100" style={{ WebkitAppRegion: "no-drag" }}>
          {timer}
        </span>

        <Button
          data-no-drag="true"
          type="button"
          size="icon"
          className={`h-8 w-8 rounded-full text-white ${
            isRecording ? "bg-amber-600 hover:bg-amber-500" : "bg-emerald-600 hover:bg-emerald-500"
          }`}
          style={{ WebkitAppRegion: "no-drag" }}
          onClick={isRecording ? onPause : onRecord}
          title={isRecording ? (isPaused ? "Resume recording" : "Pause recording") : "Start recording"}
        >
          {isRecording ? (
            isPaused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />
          ) : (
            <div className="h-3 w-3 rounded-full bg-white" />
          )}
        </Button>

        <Button
          data-no-drag="true"
          type="button"
          variant="outline"
          size="icon"
          className="h-8 w-8 rounded-full border-white/20 bg-white/5 text-zinc-100 hover:bg-red-500/20"
          style={{ WebkitAppRegion: "no-drag" }}
          onClick={onStop}
          disabled={!isRecording}
          title="Stop recording"
        >
          <Square className="h-3.5 w-3.5" />
        </Button>

        <Button
          data-no-drag="true"
          type="button"
          variant="ghost"
          size="icon"
          className="h-7 w-7 text-zinc-300 hover:bg-white/10 hover:text-white"
          style={{ WebkitAppRegion: "no-drag" }}
          onClick={onExpand}
          title="Open main window"
        >
          <Maximize2 className="h-3.5 w-3.5" />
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
    </motion.div>
  );
}
