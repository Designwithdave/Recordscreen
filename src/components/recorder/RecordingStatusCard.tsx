import { motion } from "framer-motion";
import { cn } from "@/lib/utils";
import { CircleIcon } from "hugeicons-react";
import type { RecorderUiState } from "./RecordingSessionBar";

type RecordingStatusCardProps = {
  recorderUiState: RecorderUiState;
  timer: string;
  liveSampleCount: number;
  isNative: boolean;
};

export default function RecordingStatusCard({
  recorderUiState,
  timer,
  liveSampleCount,
  isNative,
}: RecordingStatusCardProps) {
  const statusLabel =
    recorderUiState === "paused"
      ? "Paused"
      : recorderUiState === "preparing"
        ? "Preparing"
        : recorderUiState === "stopping"
          ? "Stopping"
          : "Recording";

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
          <p className="text-[10px] uppercase tracking-[0.2em] text-foreground/40">Recording</p>
          <p className="mt-0.5 text-[11px] text-foreground/55">
            Use the session bar to pause, resume, or stop.
          </p>
        </div>
      </div>
    </div>
  );
}
