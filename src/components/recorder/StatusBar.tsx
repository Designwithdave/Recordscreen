import { cn } from "@/lib/utils";
import { formatDimensions, type ResolvedCaptureProfile } from "@/lib/captureSettings";

type StatusBarProps = {
  isNative: boolean;
  /** Resolved against the live source, so the label is what will be recorded. */
  captureProfile: ResolvedCaptureProfile;
  features: {
    smartZoom: boolean;
    cursorTelemetry: boolean;
  };
  recordingState: string;
  className?: string;
};

export default function StatusBar({
  isNative,
  captureProfile,
  features,
  recordingState,
  className,
}: StatusBarProps) {
  const resolutionLabel = formatDimensions(
    captureProfile.outputWidth,
    captureProfile.outputHeight
  );
  const statusLabel = recordingState === "idle"
    ? "Ready"
    : recordingState === "recording"
      ? "Recording"
      : recordingState === "paused"
        ? "Paused"
        : recordingState === "countdown"
          ? "Preparing"
          : recordingState === "processing"
            ? "Processing"
            : recordingState === "preview"
              ? "Preview"
              : recordingState === "editing"
                ? "Editing"
                : "Ready";

  return (
    <div
      className={cn(
        "h-7 flex items-center justify-between px-4 text-[10px] text-foreground/40",
        "bg-background/90 backdrop-blur-xl border-t border-border/8",
        "select-none",
        className
      )}
    >
      <div className="flex items-center gap-4">
        <span className={cn(
          "flex items-center gap-1.5",
          recordingState === "recording" && "text-red-400/60",
          recordingState === "paused" && "text-amber-400/60"
        )}>
          <span className={cn(
            "h-1.5 w-1.5 rounded-full",
            recordingState === "recording" && "bg-red-500 animate-pulse",
            recordingState === "paused" && "bg-amber-400",
            recordingState === "idle" && "bg-emerald-400",
            recordingState === "processing" && "bg-blue-400 animate-pulse"
          )} />
          {statusLabel}
        </span>
        {isNative && <span>Native Windows</span>}
      </div>
      <div className="flex items-center gap-4">
        <span>{resolutionLabel}</span>
        <span>{captureProfile.frameRate} FPS</span>
        {features.smartZoom && <span>Smart Zoom</span>}
        {!isNative && <span>Browser mode</span>}
      </div>
    </div>
  );
}
