import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { Bug01Icon, CircleIcon, Loading01Icon, PauseIcon, PlayIcon, Square01Icon, ChangeScreenModeIcon } from "hugeicons-react";
import { motion } from "framer-motion";
import SceneHUD from "./SceneHUD";
import type { Scene } from "@/types/scene";
import { useRecorderStatus, type RecorderUiState } from "@/hooks/useRecorderStatus";

export type { RecorderUiState };

type RecordingSessionBarProps = {
  state: RecorderUiState;
  timer: string;
  onPause: () => void;
  onResume: () => void;
  onStop: () => void;
  className?: string;
  liveSampleCount?: number;
  isNative?: boolean;
  isDeveloperMode?: boolean;
  onMarkIssue?: () => void;
  onChangeSource?: () => void;
  currentSourceName?: string;
  onActivateScene?: (scene: Scene) => void;
};

export default function RecordingSessionBar({
  state,
  timer,
  onPause,
  onResume,
  onStop,
  className,
  liveSampleCount,
  isNative = false,
  isDeveloperMode = false,
  onMarkIssue,
  onChangeSource,
  currentSourceName,
  onActivateScene,
}: RecordingSessionBarProps) {
  const isPreparing = state === "preparing";
  const isRecording = state === "recording";
  const isPaused = state === "paused";
  const isStopping = state === "stopping";
  const status = useRecorderStatus(state);

  return (
    <motion.div
      initial={{ opacity: 0, y: -8, scale: 0.985 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ type: "spring", stiffness: 380, damping: 34, mass: 0.8 }}
      className={cn(
        "rounded-2xl border bg-card/70 backdrop-blur-md shadow-[0_16px_48px_rgba(0,0,0,0.28)] overflow-hidden",
        isPaused && "border-amber-500/25",
        isRecording && "border-red-500/30 shadow-[0_0_0_1px_rgba(239,68,68,0.16),0_18px_48px_rgba(0,0,0,0.3)]",
        isPreparing && "border-sky-500/25",
        isStopping && "border-border/10",
        className
      )}
    >
      <div
        role="status"
        aria-live="polite"
        className={cn(
          "flex items-center justify-between gap-3 px-4 py-3",
          status.gradientClass
        )}
      >
        <div className="flex min-w-0 items-center gap-3">
          <span className={cn("flex h-3.5 w-3.5 shrink-0 rounded-full", status.indicatorClass)} />
          <div className="min-w-0">
            <p className={cn("text-[11px] font-semibold uppercase tracking-[0.28em]", status.tone)}>
              {status.label}
            </p>
            <div className="flex min-w-0 items-center gap-2 text-sm text-foreground/80">
              <span className="font-mono tabular-nums text-base font-semibold text-foreground">
                {isStopping ? "Saving session..." : timer}
              </span>
              {isNative && liveSampleCount ? (
                <span className="truncate text-xs text-foreground/45">
                  · {liveSampleCount.toLocaleString()} live samples
                </span>
              ) : null}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 text-xs text-foreground/45">
          <span className={cn("inline-flex items-center gap-1 rounded-full border px-2.5 py-1", status.badgeClass)}>
            {status.badgeIcon === "record" && <CircleIcon className="h-2.5 w-2.5 fill-current" />}
            {status.badgeIcon === "paused" && <PauseIcon className="h-2.5 w-2.5" />}
            {status.badgeIcon === "preparing" && <Loading01Icon className="h-2.5 w-2.5 animate-spin" />}
            {status.badgeIcon === "session" && <Square01Icon className="h-2.5 w-2.5" />}
            {status.badgeLabel}
          </span>
        </div>
      </div>

      {(isRecording || isPaused) && onActivateScene && (
        <div className="border-t border-border/6 px-4 py-2">
          <SceneHUD
            isRecording={isRecording}
            isPaused={isPaused}
            onActivateScene={onActivateScene}
          />
        </div>
      )}

      <div className="flex items-center gap-2 border-t border-border/6 px-4 py-3">
        {isRecording ? (
          <>
            <Button
              type="button"
              variant="secondary"
              className="h-9 rounded-xl border border-border/10 bg-white/5 text-foreground/85 hover:bg-secondary/10"
              onClick={onPause}
            >
              <PauseIcon className="mr-2 h-4 w-4" />
              Pause
            </Button>
            {isDeveloperMode && onMarkIssue && (
              <Button
                type="button"
                variant="secondary"
                className="h-9 rounded-xl border border-orange-500/25 bg-orange-500/10 text-orange-300 hover:bg-orange-500/20"
                onClick={onMarkIssue}
              >
                <Bug01Icon className="mr-2 h-4 w-4" />
                Mark Issue
              </Button>
            )}
            {onChangeSource && (
              <Button
                type="button"
                variant="secondary"
                className="h-9 rounded-xl border border-primary/25 bg-primary/10 text-primary hover:bg-primary/20"
                onClick={onChangeSource}
              >
                <ChangeScreenModeIcon className="mr-2 h-4 w-4" />
                Change Source
              </Button>
            )}
            <Button
              type="button"
              className="h-9 rounded-xl bg-red-500 text-foreground hover:bg-red-600"
              onClick={onStop}
            >
              <Square01Icon className="mr-2 h-3.5 w-3.5" />
              Stop
            </Button>
          </>
        ) : isPaused ? (
          <>
            <Button
              type="button"
              variant="secondary"
              className="h-9 rounded-xl border border-border/10 bg-white/5 text-foreground/85 hover:bg-secondary/10"
              onClick={onResume}
            >
              <PlayIcon className="mr-2 h-4 w-4" />
              Resume
            </Button>
            {onChangeSource && (
              <Button
                type="button"
                variant="secondary"
                className="h-9 rounded-xl border border-primary/25 bg-primary/10 text-primary hover:bg-primary/20"
                onClick={onChangeSource}
              >
                <ChangeScreenModeIcon className="mr-2 h-4 w-4" />
                Change Source
              </Button>
            )}
            <Button
              type="button"
              className="h-9 rounded-xl bg-red-500 text-foreground hover:bg-red-600"
              onClick={onStop}
            >
              <Square01Icon className="mr-2 h-3.5 w-3.5" />
              Stop
            </Button>
          </>
        ) : (
          <div className="flex items-center gap-2 text-xs text-foreground/45">
            <Loading01Icon className={cn("h-3.5 w-3.5", isPreparing && "animate-spin")} />
            <span>{isStopping ? "Ending session" : "Session controls will appear once recording starts"}</span>
          </div>
        )}
      </div>
    </motion.div>
  );
}
