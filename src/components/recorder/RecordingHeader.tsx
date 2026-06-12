import { motion } from "framer-motion";
import { SparklesIcon, Bug01Icon } from "hugeicons-react";
import { cn } from "@/lib/utils";
import type { RecorderUiState } from "./RecordingSessionBar";

type RecordingHeaderProps = {
  isNative: boolean;
  isDeveloperMode: boolean;
  recorderUiState: RecorderUiState;
  liveSampleCount: number;
  isLiveSession: boolean;
};

export default function RecordingHeader({
  isNative,
  isDeveloperMode,
  recorderUiState,
  liveSampleCount,
  isLiveSession,
}: RecordingHeaderProps) {
  return (
    <motion.div
      initial={{ opacity: 0, y: -16 }}
      animate={{ opacity: 1, y: 0 }}
      className="flex items-center justify-between"
    >
      <div className="flex items-center gap-3">
        <div className="h-9 w-9 rounded-xl bg-gradient-to-br from-lime-500 to-blue-600 flex items-center justify-center shadow-lg shadow-lime-500/20">
          <SparklesIcon className="h-4 w-4 text-foreground" />
        </div>
        <div>
          <h1 className="text-xl font-bold tracking-tight">ScreenRec</h1>
          <p className="text-xs text-muted-foreground">
            {isDeveloperMode
              ? "Developer Recording Mode"
              : isNative
                ? "Native Windows · Smart Zoom"
                : "Browser mode · Preview only"}
          </p>
        </div>
      </div>

      {isDeveloperMode && !isLiveSession && (
        <div className="flex items-center gap-1.5 rounded-full border border-lime-400/20 bg-lime-500/10 px-3 py-1 text-xs text-lime-300">
          <Bug01Icon className="h-3 w-3" />
          Developer Mode
        </div>
      )}

      {isLiveSession && (
        <motion.div
          initial={{ opacity: 0, scale: 0.8 }}
          animate={{ opacity: 1, scale: 1 }}
          className={cn(
            "flex items-center gap-2 px-3 py-1.5 rounded-full border text-sm font-medium",
            recorderUiState === "paused"
              ? "bg-amber-500/10 border-amber-500/20 text-amber-200"
              : recorderUiState === "preparing"
                ? "bg-sky-500/10 border-sky-500/20 text-sky-200"
                : "bg-red-500/10 border-red-500/20 text-red-400"
          )}
        >
          <span
            className={cn(
              "h-2 w-2 rounded-full",
              recorderUiState === "recording" && "bg-red-500 animate-pulse",
              recorderUiState === "paused" && "bg-amber-400",
              recorderUiState === "preparing" && "bg-sky-400",
              recorderUiState === "stopping" && "bg-white/60"
            )}
          />
          {recorderUiState === "paused"
            ? "Paused"
            : recorderUiState === "preparing"
              ? "Preparing"
              : recorderUiState === "stopping"
                ? "Stopping"
                : "Recording"}
          {isNative && liveSampleCount > 0 && (
            <span className="text-xs text-red-400/60 ml-1">
              · {liveSampleCount.toLocaleString()} pts
            </span>
          )}
        </motion.div>
      )}
    </motion.div>
  );
}
