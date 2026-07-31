import { type CSSProperties, useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Camera01Icon, CameraOff01Icon, ArrowDown01Icon, CircleIcon, Copy01Icon, Drag01Icon, Maximize01Icon, Mic01Icon, MicOff01Icon, Minimize02Icon, PauseIcon, PlayIcon, Square01Icon, Cancel01Icon, ChangeScreenModeIcon, ComputerScreenShareIcon } from "hugeicons-react";
import { cn } from "@/lib/utils";
import type { RecordingPhase } from "@/hooks/useHybridRecorder";
import { useSceneStore } from "@/state/sceneStore";
import type { Scene } from "@/types/scene";

type FloatingBarProps = {
  recordingPhase: RecordingPhase;
  timer: string;
  hasSource?: boolean;
  sourceLabel?: string;
  isMicEnabled?: boolean;
  isCameraEnabled?: boolean;
  liveSampleCount?: number;
  onDragStart: (event: React.PointerEvent<HTMLDivElement>) => void;
  onDragMove: (event: React.PointerEvent<HTMLDivElement>) => void;
  onDragEnd: (event: React.PointerEvent<HTMLDivElement>) => void;
  onSourceSelect: () => void;
  onMicToggle: () => void;
  onCameraToggle: () => void;
  onRecord: () => void;
  onPause: () => void;
  onResume: () => void;
  onStop: () => void;
  onCloseWindow: () => void;
  onMinimize: () => void;
  onExpand: () => void;
  onChangeSource?: () => void;
  onActivateScene?: (scene: Scene) => void;
  onRestoreByDoubleClick?: () => void;
};

const noDragRegionStyle = { WebkitAppRegion: "no-drag" as const } as CSSProperties;
const MotionButton = motion.button as unknown as React.ComponentType<any>;

function IconButton({
  className,
  children,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <MotionButton
      type="button"
      className={cn(
        "flex items-center justify-center rounded-full p-2",
        "bg-white/5 text-white/80 hover:bg-white/15 hover:text-white",
        "transition-all duration-150",
        "focus:outline-none focus:ring-1 focus:ring-white/30",
        "cursor-pointer select-none",
        className
      )}
      style={noDragRegionStyle}
      whileHover={{ scale: 1.05 }}
      whileTap={{ scale: 0.95 }}
      transition={{ duration: 0.15, ease: [0.23, 1, 0.32, 1] }}
      data-floating-toolbar-nodrag="true"
      {...props}
    >
      {children}
    </MotionButton>
  );
}

function HiddenSlot({ children, active }: { children: React.ReactNode; active: boolean }) {
  return (
    <AnimatePresence mode="popLayout">
      {active && (
        <motion.div
          initial={{ opacity: 0, scale: 0.95 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: 0.95 }}
          transition={{ duration: 0.12, ease: [0.23, 1, 0.32, 1] }}
        >
          {children}
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export default function FloatingBar({
  recordingPhase,
  timer,
  hasSource = false,
  sourceLabel,
  isMicEnabled = true,
  isCameraEnabled = false,
  liveSampleCount = 0,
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
  onMinimize,
  onExpand,
  onChangeSource,
  onActivateScene,
  onRestoreByDoubleClick,
}: FloatingBarProps) {
  // 85% opacity while recording keeps the HUD unobtrusive over the captured
  // content; full opacity on hover so controls stay legible when the user reaches for them.
  const [hovered, setHovered] = useState(false);
  const isIdle = recordingPhase === "idle";
  const isSourceSelection = recordingPhase === "source-selection";
  const isRecording = recordingPhase === "recording";
  const isPaused = recordingPhase === "paused";
  const isProcessing = recordingPhase === "processing";
  const isPreview = recordingPhase === "preview";
  const isEditing = recordingPhase === "editing";
  const isExporting = recordingPhase === "exporting";

  const sourceCopy = hasSource ? sourceLabel ?? "Screen" : "Screen";
  const audioIsLive = liveSampleCount > 0;
  const scenes = useSceneStore((s) => s.scenes);
  const activeSceneId = useSceneStore((s) => s.activeSceneId);
  const [showScenes, setShowScenes] = useState(false);

  // First-time restore hint: pulse the restore button until used a few times.
  const [restoreHintCount, setRestoreHintCount] = useState(() => {
    if (typeof window === "undefined") return 0;
    const raw = window.localStorage.getItem("screenrec.floatingRestoreHintCount");
    return raw ? parseInt(raw, 10) || 0 : 0;
  });
  const showRestoreHint = restoreHintCount < 3;

  const handleExpand = () => {
    if (showRestoreHint) {
      const next = restoreHintCount + 1;
      setRestoreHintCount(next);
      window.localStorage.setItem("screenrec.floatingRestoreHintCount", String(next));
    }
    onExpand();
  };

  useEffect(() => {
    if (typeof window === "undefined") return;
    const raw = window.localStorage.getItem("screenrec.floatingRestoreHintCount");
    setRestoreHintCount(raw ? parseInt(raw, 10) || 0 : 0);
  }, []);

  return (
    <motion.div
      className={cn(
        "fixed top-6 left-0 right-0 z-50 mx-auto",
        "pointer-events-auto flex w-fit min-w-[520px] flex-nowrap items-center gap-1 px-2 py-1.5",
        "bg-black/70 backdrop-blur-xl rounded-2xl",
        "border border-white/10 shadow-xl",
        "whitespace-nowrap overflow-visible"
      )}
      style={{ left: 0, right: 0, marginLeft: "auto", marginRight: "auto", overflow: "visible" }}
      data-recording-phase={recordingPhase}
      onPointerDown={onDragStart}
      onPointerMove={onDragMove}
      onPointerUp={onDragEnd}
      onPointerCancel={onDragEnd}
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      onDoubleClick={(event) => {
        // Double-click empty chrome (not a control) to restore the main window.
        const target = event.target as HTMLElement | null;
        if (target?.closest("button, a, input, textarea, select, [role='button'], [data-floating-toolbar-nodrag='true']")) {
          return;
        }
        onRestoreByDoubleClick?.();
      }}
      initial={{ opacity: 0, y: -10, scale: 0.95 }}
      animate={{ opacity: (isRecording || isPaused) && !hovered ? 0.85 : 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: -10, scale: 0.95 }}
      transition={{ type: "spring", stiffness: 400, damping: 30 }}
    >
      {/* App icon + name */}
      <div className="flex items-center gap-1.5 mr-1" style={noDragRegionStyle}>
        <img src="./images/icon.ico" alt="ScreenRec" className="h-4 w-4" />
        <span className="text-[10px] font-semibold text-white/50 tracking-tight">ScreenRec</span>
      </div>

      {/* Drag handle + Source (icon + source name + chevron - no "Source" label) */}
      <div className="flex items-center gap-1">
        <IconButton className="cursor-grab active:cursor-grabbing p-1.5" data-floating-toolbar-drag-handle="true" title="Drag toolbar">
          <Drag01Icon className="h-3.5 w-3.5 text-white/60" />
        </IconButton>
        <IconButton onClick={onSourceSelect} className="gap-1 pr-2" title={`Source: ${sourceCopy}`}>
          <span className="max-w-[100px] truncate font-mono text-xs text-white/80">{sourceCopy}</span>
          <ArrowDown01Icon className="h-2.5 w-2.5 opacity-70" />
        </IconButton>
      </div>

      <div className="mx-1 h-5 w-px bg-white/10" />

      {/* Mic & Camera toggles - icon only */}
      <div className="flex items-center gap-1">
        <IconButton onClick={onMicToggle} className={cn("p-1.5", isMicEnabled && "bg-white/15 text-white")} title={isMicEnabled ? "Disable microphone" : "Enable microphone"}>
          {isMicEnabled ? <Mic01Icon className="h-3.5 w-3.5" /> : <MicOff01Icon className="h-3.5 w-3.5" />}
        </IconButton>
        <IconButton onClick={onCameraToggle} className={cn("p-1.5", isCameraEnabled && "bg-white/15 text-white")} title={isCameraEnabled ? "Disable camera" : "Enable camera"}>
          {isCameraEnabled ? <Camera01Icon className="h-3.5 w-3.5" /> : <CameraOff01Icon className="h-3.5 w-3.5" />}
        </IconButton>
      </div>

      {(isRecording || isPaused) && onChangeSource ? (
        <>
          <div className="mx-1 h-5 w-px bg-white/10" />
          <IconButton onClick={onChangeSource} className="p-1.5" title="Change recording source (Ctrl+Shift+S)">
            <ChangeScreenModeIcon className="h-3.5 w-3.5" />
          </IconButton>
        </>
      ) : null}

      {(isRecording || isPaused) && onActivateScene && scenes.length > 0 ? (
        <>
          <div className="mx-1 h-5 w-px bg-white/10" />
          <div className="relative" style={noDragRegionStyle}>
            <IconButton
              onClick={() => setShowScenes(!showScenes)}
              className={cn("p-1.5 gap-0.5", showScenes && "bg-white/15")}
              title="Switch scene"
            >
              <ComputerScreenShareIcon className="h-3.5 w-3.5" />
            </IconButton>
            <AnimatePresence>
              {showScenes && (
                <motion.div
                  initial={{ opacity: 0, y: 4, scale: 0.95 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: 4, scale: 0.95 }}
                  transition={{ duration: 0.1, ease: [0.23, 1, 0.32, 1] }}
                  style={{ transformOrigin: "top left" }}
                  className="absolute top-full left-0 mt-2 min-w-[140px] rounded-xl bg-black/80 backdrop-blur-xl border border-white/10 shadow-xl overflow-hidden z-50"
                >
                  {scenes.map((scene, index) => (
                    <button
                      key={scene.id}
                      onClick={() => {
                        onActivateScene(scene);
                        setShowScenes(false);
                      }}
                      disabled={!scene.sourceAvailable}
                      className={cn(
                        "flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs transition-colors",
                        activeSceneId === scene.id
                          ? "bg-primary/20 text-white"
                          : "text-white/70 hover:bg-white/10 hover:text-white",
                        !scene.sourceAvailable && "opacity-40 cursor-not-allowed"
                      )}
                    >
                      <span className="text-[9px] font-mono text-white/30 w-3 tabular-nums">
                        {index + 1}
                      </span>
                      {activeSceneId === scene.id && (
                        <span className="h-1.5 w-1.5 rounded-full bg-red-500 animate-pulse shrink-0" />
                      )}
                      <span className="truncate">{scene.name}</span>
                    </button>
                  ))}
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </>
      ) : null}

      <div className="mx-1 h-5 w-px bg-white/10" />

      {/* Audio status - icon only with live dot */}
      <IconButton className="relative cursor-default p-1.5 hover:bg-transparent" title={audioIsLive ? "Audio live" : "Audio ready"}>
        <Mic01Icon className="h-3.5 w-3.5" />
        <span
          className={cn(
            "absolute -top-0.5 -right-0.5 h-1.5 w-1.5 rounded-full",
            audioIsLive ? "bg-green-500 animate-pulse" : "bg-white/40"
          )}
        />
      </IconButton>

      <div className="mx-1 h-5 w-px bg-white/10" />

      {/* Timer + status dot */}
      <div className="flex items-center gap-1.5 px-1">
        <div
          className={cn(
            "h-1.5 w-1.5 rounded-full",
            isRecording && "bg-red-500 animate-pulse",
            isPaused && "bg-yellow-500",
            isProcessing && "bg-blue-500",
            !isRecording && !isPaused && !isProcessing && "bg-white/40"
          )}
        />
        <span className="font-mono text-xs tracking-wide text-white/90">{timer}</span>
      </div>

      <div className="mx-1 h-5 w-px bg-white/10" />

      {/* Record controls - icon only (dynamic) */}
      <div className="flex items-center gap-1">
        <HiddenSlot active={isIdle || isSourceSelection || isPreview}>
          <IconButton onClick={onRecord} className="bg-red-500/80 p-1.5 hover:bg-red-500" title="Start recording">
            <CircleIcon className="h-3.5 w-3.5 fill-current" />
          </IconButton>
        </HiddenSlot>
        <HiddenSlot active={isRecording}>
          <IconButton onClick={onPause} className="p-1.5" title="Pause recording">
            <PauseIcon className="h-3.5 w-3.5" />
          </IconButton>
        </HiddenSlot>
        <HiddenSlot active={isPaused}>
          <IconButton onClick={onResume} className="p-1.5" title="Resume recording">
            <PlayIcon className="h-3.5 w-3.5" />
          </IconButton>
        </HiddenSlot>
        <HiddenSlot active={isRecording || isPaused || isProcessing}>
          <IconButton onClick={onStop} className="bg-red-500/20 p-1.5 text-red-300 hover:bg-red-500/30" title="Stop recording">
            <Square01Icon className="h-3.5 w-3.5" />
          </IconButton>
        </HiddenSlot>
      </div>

      <div className="mx-1 h-5 w-px bg-white/10" />

      {/* Window controls - always visible, icon only */}
      <div className="flex items-center gap-1">
        <IconButton onClick={onMinimize} className="p-1.5" title="Minimize floating HUD">
          <Minimize02Icon className="h-3 w-3" />
        </IconButton>
        <div className="relative">
          <IconButton onClick={handleExpand} className="p-1.5 relative z-10" title="Restore main window (double-click widget)">
            <Maximize01Icon className="h-3 w-3" />
          </IconButton>
          {showRestoreHint && (
            <>
              <motion.span
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                className="absolute inset-0 rounded-full border border-lime-400/70"
              />
              <motion.span
                className="absolute inset-0 rounded-full border border-lime-400/50"
                animate={{ scale: [1, 1.6], opacity: [0.8, 0] }}
                transition={{ duration: 1.5, repeat: Infinity, ease: "easeOut" }}
              />
              <span className="absolute -bottom-5 left-1/2 -translate-x-1/2 whitespace-nowrap text-[9px] text-lime-300 bg-black/80 px-1.5 py-0.5 rounded-full border border-lime-500/30">
                Restore
              </span>
            </>
          )}
        </div>
        <IconButton onClick={onCloseWindow} className="p-1.5 hover:bg-red-500/80 hover:text-white" title="Close floating HUD">
          <Cancel01Icon className="h-3 w-3" />
        </IconButton>
      </div>
    </motion.div>
  );
}
