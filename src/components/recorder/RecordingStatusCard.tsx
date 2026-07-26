import { cn } from "@/lib/utils";
import { CircleIcon, AlertCircleIcon, HardDriveIcon } from "hugeicons-react";
import type { RecorderUiState } from "./RecordingSessionBar";

type RecordingStatusCardProps = {
  recorderUiState: RecorderUiState;
  timer: string;
  liveSampleCount: number;
  isNative: boolean;
  fileSizeLabel?: string;
  estimateLabel?: string;
  diskLow?: boolean;
  autoStopWarning?: boolean;
  autoStopReason?: string | null;
  recorderStalled?: boolean;
};

export default function RecordingStatusCard({
  recorderUiState,
  timer,
  liveSampleCount,
  isNative,
  fileSizeLabel,
  estimateLabel,
  diskLow,
  autoStopWarning,
  autoStopReason,
  recorderStalled,
}: RecordingStatusCardProps) {
  const statusLabel =
    recorderUiState === "paused"
      ? "Paused"
      : recorderUiState === "preparing"
        ? "Preparing"
        : recorderUiState === "stopping"
          ? "Stopping"
          : "Recording";

  const showWarnings = diskLow || autoStopWarning || !!autoStopReason || recorderStalled;

  return (
    <div
      className={cn(
        "rounded-2xl border bg-card/60 p-3 shadow-[0_8px_20px_rgba(0,0,0,0.25)] backdrop-blur-md",
        recorderUiState === "recording" && "border-red-500/15",
        recorderUiState === "paused" && "border-amber-500/15",
        recorderUiState === "preparing" && "border-sky-500/15",
        recorderUiState === "stopping" && "border-border/8"
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="text-[10px] font-semibold uppercase tracking-[0.24em] text-foreground/50">
            Recording Session
          </p>
          <p className="mt-0.5 text-base font-semibold text-foreground">
            {statusLabel}
          </p>
        </div>
        <div
          className={cn(
            "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold shrink-0",
            recorderUiState === "paused"
              ? "border-amber-500/15 bg-amber-500/8 text-amber-100"
              : recorderUiState === "preparing"
                ? "border-sky-500/15 bg-sky-500/8 text-sky-100"
                : "border-red-500/15 bg-red-500/8 text-red-200"
          )}
        >
          <CircleIcon
            className={cn(
              "h-2 w-2 fill-current",
              recorderUiState === "recording" && "animate-pulse"
            )}
          />
          {recorderUiState === "paused"
            ? "Paused"
            : recorderUiState === "preparing"
              ? "Preparing"
              : recorderUiState === "stopping"
                ? "Stopping"
                : "REC"}
        </div>
      </div>

      <div className="mt-3 grid gap-2 sm:grid-cols-2">
        <div className="rounded-xl border border-border/6 bg-secondary p-2.5">
          <p className="text-[10px] uppercase tracking-[0.2em] text-foreground/40">Timer</p>
          <p className="mt-0.5 font-mono text-xl font-semibold tabular-nums text-foreground">
            {timer}
          </p>
          {isNative && liveSampleCount > 0 && (
            <p className="mt-0.5 text-[10px] text-foreground/35">
              {liveSampleCount.toLocaleString()} samples
            </p>
          )}
        </div>
        <div className="rounded-xl border border-border/6 bg-secondary p-2.5">
          <p className="text-[10px] uppercase tracking-[0.2em] text-foreground/40">File size</p>
          <p className="mt-0.5 font-mono text-xl font-semibold tabular-nums text-foreground">
            {fileSizeLabel ?? "—"}
          </p>
          {estimateLabel && (
            <p className="mt-0.5 text-[10px] text-foreground/35">
              ≈ {estimateLabel} at 4h limit
            </p>
          )}
        </div>
      </div>

      {showWarnings && (
        <div className="mt-2 space-y-1.5">
          {autoStopReason && (
            <div className="flex items-start gap-1.5 rounded-lg border border-amber-500/20 bg-amber-500/10 px-2 py-1.5 text-[11px] text-amber-200">
              <AlertCircleIcon className="mt-0.5 h-3 w-3 shrink-0" />
              <span>{autoStopReason}</span>
            </div>
          )}
          {autoStopWarning && !autoStopReason && (
            <div className="flex items-start gap-1.5 rounded-lg border border-amber-500/20 bg-amber-500/10 px-2 py-1.5 text-[11px] text-amber-200">
              <AlertCircleIcon className="mt-0.5 h-3 w-3 shrink-0" />
              <span>Approaching auto-stop limit — wrap up soon.</span>
            </div>
          )}
          {recorderStalled && (
            <div className="flex items-start gap-1.5 rounded-lg border border-amber-500/20 bg-amber-500/10 px-2 py-1.5 text-[11px] text-amber-200">
              <AlertCircleIcon className="mt-0.5 h-3 w-3 shrink-0" />
              <span>Recorder stalled — forcing a keyframe to recover.</span>
            </div>
          )}
          {diskLow && (
            <div className="flex items-start gap-1.5 rounded-lg border border-red-500/20 bg-red-500/10 px-2 py-1.5 text-[11px] text-red-200">
              <HardDriveIcon className="mt-0.5 h-3 w-3 shrink-0" />
              <span>Low disk space on the recordings volume — long sessions may fail.</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
