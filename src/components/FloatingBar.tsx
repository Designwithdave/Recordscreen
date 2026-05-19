import { type CSSProperties } from "react";
import { motion } from "framer-motion";
import { Maximize2, PanelTop, Pause, Play, Square, X } from "lucide-react";
import { cn } from "@/lib/utils";

type FloatingBarProps = {
  timer: string;
  isRecording: boolean;
  isPaused: boolean;
  mode: "floating" | "top_docked";
  hasSource?: boolean;
  onRecord: () => void;
  onPause: () => void;
  onStop: () => void;
  onExpand: () => void;
  onCollapse: () => void;
  onUndock: () => void;
  onMinimizeWindow: () => void;
  onCloseWindow: () => void;
};

const noDragRegionStyle = { WebkitAppRegion: "no-drag" as const } as CSSProperties;
const dragRegionStyle = { WebkitAppRegion: "drag" as const } as CSSProperties;

export default function FloatingBar({
  timer,
  isRecording,
  isPaused,
  mode,
  hasSource = false,
  onRecord,
  onPause,
  onStop,
  onExpand,
  onCollapse,
  onUndock,
  onCloseWindow,
}: FloatingBarProps) {
  const isTopDocked = mode === "top_docked";
  const isActive = isRecording && !isPaused;
  const status = isActive ? "REC" : isPaused ? "PAUSED" : hasSource ? "READY" : "IDLE";

  return (
    <motion.div
      layout
      drag={isTopDocked ? false : true}
      dragElastic={0.08}
      className={cn(
        "floating-hud",
        isTopDocked ? "floating-hud--top-docked" : "floating-hud--free",
        isActive && "floating-hud--recording",
        isPaused && "floating-hud--paused"
      )}
      initial={{ opacity: 0, scale: 0.92, y: isTopDocked ? -10 : 8 }}
      animate={{ opacity: 1, scale: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.96 }}
      transition={{ type: "spring", stiffness: 430, damping: 32, mass: 0.75 }}
      whileHover={{ y: isTopDocked ? 0 : -2 }}
      whileTap={{ scale: 0.98 }}
      style={dragRegionStyle as any}
    >
      <div className="floating-hud__status">
        <span className={cn("floating-hud__dot", isActive && "floating-hud__dot--recording")} />
        <span className="floating-hud__label">{status}</span>
      </div>

      <span className="floating-hud__timer">{timer}</span>

      <div className="floating-hud__divider" />

      <motion.button
        type="button"
        className="floating-hud__button"
        style={noDragRegionStyle as any}
        onClick={isRecording ? onPause : onRecord}
        title={isRecording ? (isPaused ? "Resume recording" : "Pause recording") : "Start recording"}
        whileTap={{ scale: 0.92 }}
      >
        {isRecording ? (
          isPaused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />
        ) : (
          <span className="h-2.5 w-2.5 rounded-full bg-white" />
        )}
      </motion.button>

      <motion.button
        type="button"
        className="floating-hud__button floating-hud__button--stop"
        style={noDragRegionStyle as any}
        onClick={onStop}
        disabled={!isRecording}
        title="Stop recording"
        whileTap={{ scale: 0.92 }}
      >
        <Square className="h-3.5 w-3.5" />
      </motion.button>

      <motion.button
        type="button"
        className="floating-hud__button"
        style={noDragRegionStyle as any}
        onClick={isTopDocked ? onUndock : onCollapse}
        title={isTopDocked ? "Undock floating HUD" : "Dock to top"}
        whileTap={{ scale: 0.92 }}
      >
        <PanelTop className="h-3.5 w-3.5" />
      </motion.button>

      <motion.button
        type="button"
        className="floating-hud__button"
        style={noDragRegionStyle as any}
        onClick={onExpand}
        title="Expand recorder"
        whileTap={{ scale: 0.92 }}
      >
        <Maximize2 className="h-3.5 w-3.5" />
      </motion.button>

      <motion.button
        type="button"
        className="floating-hud__button floating-hud__button--close"
        style={noDragRegionStyle as any}
        onClick={onCloseWindow}
        title="Close recorder"
        whileTap={{ scale: 0.92 }}
      >
        <X className="h-3.5 w-3.5" />
      </motion.button>
    </motion.div>
  );
}
