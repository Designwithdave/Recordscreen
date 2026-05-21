import { type CSSProperties } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  Camera,
  Circle,
  GripVertical,
  Mic,
  Monitor,
  ChevronDown,
  Pause,
  Play,
  Settings2,
  Minus,
  Square,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import type { ToolbarState } from "@/lib/toolbarRecordingState";

type FloatingBarProps = {
  toolbarState: ToolbarState;
  timer: string;
  hasSource?: boolean;
  sourceLabel?: string;
  isMicEnabled?: boolean;
  isCameraEnabled?: boolean;
  onDragStart: (event: React.PointerEvent<HTMLButtonElement>) => void;
  onDragMove: (event: React.PointerEvent<HTMLButtonElement>) => void;
  onDragEnd: (event: React.PointerEvent<HTMLButtonElement>) => void;
  onSourceSelect: () => void;
  onMicToggle: () => void;
  onCameraToggle: () => void;
  onRecord: () => void;
  onPause: () => void;
  onResume: () => void;
  onStop: () => void;
  onCloseWindow: () => void;
  onSettings?: () => void;
  onMinimize?: () => void;
};

const noDragRegionStyle = { WebkitAppRegion: "no-drag" as const } as CSSProperties;

const MotionButton = motion.button as unknown as React.ComponentType<any>;

function ActionButton({
  className,
  children,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <MotionButton
      type="button"
      className={cn("control-btn", className)}
      style={noDragRegionStyle}
      whileTap={{ scale: 0.95 }}
      {...props}
    >
      {children}
    </MotionButton>
  );
}

export default function FloatingBar({
  toolbarState,
  timer,
  hasSource = false,
  sourceLabel,
  isMicEnabled = true,
  isCameraEnabled = false,
  onDragStart,
  onDragMove,
  onDragEnd,
  onSourceSelect,
  onMicToggle,
  onCameraToggle,
  onRecord,
  onPause,
  onResume,
  onStop,
  onCloseWindow,
  onSettings,
  onMinimize,
}: FloatingBarProps) {
  const isIdle = toolbarState === "idle";
  const isReady = toolbarState === "ready";
  const isRecording = toolbarState === "recording";
  const isPaused = toolbarState === "paused";
  const isStopped = toolbarState === "stopped";
  const isReadyOrIdle = isIdle || isReady;
  const showState = isRecording || isPaused || isStopped;
  const statusLabel = isRecording ? "REC" : isPaused ? "PAUSED" : isStopped ? "STOPPED" : isReady ? "READY" : "IDLE";
  const sourceLabelCopy = hasSource ? sourceLabel ?? "Selected source" : "Screen select";

  return (
    <motion.div
      layout
      className={cn(
        "floating-toolbar",
        isRecording && "floating-toolbar--live",
        isPaused && "floating-toolbar--paused",
        isStopped && "floating-toolbar--stopped"
      )}
      initial={{ opacity: 0, scale: 0.965, y: 10 }}
      animate={{ opacity: 1, scale: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.975, y: 8 }}
      transition={{ type: "spring", stiffness: 420, damping: 34, mass: 0.82 }}
      whileTap={{ scale: 0.994 }}
    >
      <div className="floating-toolbar__group floating-toolbar__group--left">
        <ActionButton
          className="control-btn--drag"
          onPointerDown={onDragStart}
          onPointerMove={onDragMove}
          onPointerUp={onDragEnd}
          onPointerCancel={onDragEnd}
          title="Drag toolbar"
        >
          <GripVertical className="h-4 w-4" />
        </ActionButton>

        <AnimatePresence mode="wait" initial={false}>
          {isReadyOrIdle ? (
            <motion.div
              key="idle-source"
              className="floating-toolbar__idle-controls"
              initial={{ opacity: 0, x: -6 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -6 }}
              transition={{ duration: 0.14 }}
            >
              <ActionButton
                className="control-btn--wide control-btn--source"
                onClick={onSourceSelect}
                title="Choose screen source"
              >
                <Monitor className="h-4 w-4" />
                <span>{sourceLabelCopy}</span>
                <ChevronDown className="h-3.5 w-3.5 opacity-70" />
              </ActionButton>
              <ActionButton
                className={cn(isMicEnabled && "control-btn--active")}
                onClick={onMicToggle}
                title={isMicEnabled ? "Mute microphone" : "Enable microphone"}
              >
                <Mic className="h-4 w-4" />
              </ActionButton>
              <ActionButton
                className={cn(isCameraEnabled && "control-btn--active")}
                onClick={onCameraToggle}
                title={isCameraEnabled ? "Disable camera" : "Enable camera"}
              >
                <Camera className="h-4 w-4" />
              </ActionButton>
              {onSettings ? (
                <ActionButton onClick={onSettings} title="Open settings">
                  <Settings2 className="h-4 w-4" />
                </ActionButton>
              ) : null}
              {onMinimize ? (
                <ActionButton onClick={onMinimize} title="Minimize toolbar">
                  <Minus className="h-4 w-4" />
                </ActionButton>
              ) : null}
            </motion.div>
          ) : (
            <motion.div
              key="active-source"
              className="floating-toolbar__active-left"
              initial={{ opacity: 0, x: -6 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -6 }}
              transition={{ duration: 0.14 }}
            >
              <ActionButton
                className="control-btn--wide control-btn--source"
                onClick={onSourceSelect}
                title="Change screen source"
              >
                <Monitor className="h-4 w-4" />
                <span>{sourceLabelCopy}</span>
                <ChevronDown className="h-3.5 w-3.5 opacity-70" />
              </ActionButton>
              <ActionButton
                className={cn(isMicEnabled && "control-btn--active")}
                onClick={onMicToggle}
                title={isMicEnabled ? "Mute microphone" : "Enable microphone"}
              >
                <Mic className="h-4 w-4" />
              </ActionButton>
              <ActionButton
                className={cn(isCameraEnabled && "control-btn--active")}
                onClick={onCameraToggle}
                title={isCameraEnabled ? "Disable camera" : "Enable camera"}
              >
                <Camera className="h-4 w-4" />
              </ActionButton>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {showState ? <div className="divider" /> : null}

      {showState ? (
        <div className="floating-toolbar__group floating-toolbar__group--state">
          <span className={cn("status-dot", isRecording && "status-dot--live", isPaused && "status-dot--paused")} />
          <div className="floating-toolbar__state-copy">
            <span className="floating-toolbar__status">{statusLabel}</span>
            {(isRecording || isPaused) && (
              <span className={cn("floating-toolbar__timer", isRecording && "floating-toolbar__timer--live")}>
                {timer}
              </span>
            )}
            {isStopped && <span className="floating-toolbar__status-subtle">Complete</span>}
          </div>
        </div>
      ) : null}

      {showState ? <div className="divider" /> : null}

      <div className="floating-toolbar__group floating-toolbar__group--actions">
        {isIdle || isReady ? (
          <>
            <ActionButton className="control-btn--record" onClick={onRecord} title="Start recording">
              <Circle className="h-3.5 w-3.5 fill-current" />
              <span>Record</span>
            </ActionButton>
            <ActionButton className="control-btn--close" onClick={onCloseWindow} title="Close">
              <X className="h-4 w-4" />
            </ActionButton>
          </>
        ) : isStopped ? (
          <>
            <ActionButton className="control-btn--record" onClick={onRecord} title="Record again">
              <Circle className="h-3.5 w-3.5 fill-current" />
              <span>Record</span>
            </ActionButton>
            <ActionButton className="control-btn--close" onClick={onCloseWindow} title="Close">
              <X className="h-4 w-4" />
            </ActionButton>
          </>
        ) : isPaused ? (
          <>
            <ActionButton onClick={onResume} title="Resume recording">
              <Play className="h-4 w-4" />
            </ActionButton>
            <ActionButton className="control-btn--danger" onClick={onStop} title="Stop recording">
              <Square className="h-3.5 w-3.5" />
            </ActionButton>
          </>
        ) : (
          <>
            <ActionButton onClick={onPause} title="Pause recording">
              <Pause className="h-4 w-4" />
            </ActionButton>
            <ActionButton className="control-btn--danger" onClick={onStop} title="Stop recording">
              <Square className="h-3.5 w-3.5" />
            </ActionButton>
          </>
        )}
      </div>
    </motion.div>
  );
}
