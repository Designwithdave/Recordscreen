import { type CSSProperties } from "react";
import { Maximize2, Minus, Minimize2, Pause, Play, Square, X } from "lucide-react";
import { Button } from "@/components/ui/button";

type FloatingBarProps = {
  timer: string;
  isRecording: boolean;
  isPaused: boolean;
  isFloating: boolean;
  onRecord: () => void;
  onPause: () => void;
  onStop: () => void;
  onExpand: () => void;
  onCollapse: () => void;
  onMinimizeWindow: () => void;
  onCloseWindow: () => void;
};

const dragRegionStyle = { WebkitAppRegion: "drag" as const } as CSSProperties;
const noDragRegionStyle = { WebkitAppRegion: "no-drag" as const } as CSSProperties;

export default function FloatingBar({
  timer,
  isRecording,
  isPaused,
  isFloating,
  onRecord,
  onPause,
  onStop,
  onExpand,
  onCollapse,
  onMinimizeWindow,
  onCloseWindow,
}: FloatingBarProps) {
  return (
    <div
      style={isFloating ? dragRegionStyle : undefined}
      className="pointer-events-auto flex w-full max-w-[360px] items-center gap-2 rounded-full border border-white/10 bg-black/78 px-3 py-2 shadow-[0_22px_60px_rgba(0,0,0,0.4)] backdrop-blur-xl"
    >
      <span
        className="min-w-[82px] flex-1 text-center font-mono text-sm text-zinc-100"
        style={isFloating ? noDragRegionStyle : undefined}
      >
        {timer}
      </span>

      <Button
        type="button"
        size="icon"
        className={`h-8 w-8 rounded-full text-white ${
          isRecording ? "bg-amber-600 hover:bg-amber-500" : "bg-emerald-600 hover:bg-emerald-500"
        }`}
        style={isFloating ? noDragRegionStyle : undefined}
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
        type="button"
        variant="outline"
        size="icon"
        className="h-8 w-8 rounded-full border-white/20 bg-white/5 text-zinc-100 hover:bg-red-500/20"
        style={isFloating ? noDragRegionStyle : undefined}
        onClick={onStop}
        disabled={!isRecording}
        title="Stop recording"
      >
        <Square className="h-3.5 w-3.5" />
      </Button>

      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="h-7 w-7 text-zinc-300 hover:bg-white/10 hover:text-white"
        style={isFloating ? noDragRegionStyle : undefined}
        onClick={isFloating ? onExpand : onCollapse}
        title={isFloating ? "Expand recorder" : "Collapse recorder"}
      >
        {isFloating ? <Maximize2 className="h-3.5 w-3.5" /> : <Minimize2 className="h-3.5 w-3.5" />}
      </Button>

      <div className="mx-1 h-5 w-px bg-white/20" />

      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="h-7 w-7 text-zinc-300 hover:bg-white/10 hover:text-white"
        style={isFloating ? noDragRegionStyle : undefined}
        onClick={onMinimizeWindow}
        title="Minimize window"
      >
        <Minus className="h-3.5 w-3.5" />
      </Button>

      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="h-7 w-7 text-zinc-300 hover:bg-red-500/20 hover:text-red-300"
        style={isFloating ? noDragRegionStyle : undefined}
        onClick={onCloseWindow}
        title="Close window"
      >
        <X className="h-3.5 w-3.5" />
      </Button>
    </div>
  );
}
