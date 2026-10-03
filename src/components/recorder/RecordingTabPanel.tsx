import { ComputerIcon, ComputerScreenShareIcon } from "hugeicons-react";
import { cn } from "@/lib/utils";
import PreviewWindow from "./PreviewWindow";
import type { RecorderUiState } from "./RecordingSessionBar";

type RecordingTabPanelProps = {
  resolution: "1080p" | "4K";
  onResolutionChange: (v: "1080p" | "4K") => void;
  frameRate: string;
  onFrameRateChange: (v: string) => void;
  webcamPosition: "corner" | "side" | "pip";
  onWebcamPositionChange: (v: "corner" | "side" | "pip") => void;
  isNative: boolean;
  features: { smartZoom: boolean; cursorTelemetry: boolean };
  captureMode: string | undefined;
  screenStream: MediaStream | null | undefined;
  webcamStream: MediaStream | null | undefined;
  isWebcamOn: boolean;
  isRecording: boolean;
  isPaused: boolean;
  timer: string;
  sessionState: RecorderUiState;
};

const CARD = "rounded-lg border border-border bg-card p-4 shadow-[var(--shadow-sm)]";

export default function RecordingTabPanel({
  resolution,
  onResolutionChange,
  frameRate,
  onFrameRateChange,
  webcamPosition,
  onWebcamPositionChange,
  isNative,
  features,
  captureMode,
  screenStream,
  webcamStream,
  isWebcamOn,
  isRecording,
  isPaused,
  timer,
  sessionState,
}: RecordingTabPanelProps) {
  return (
    <div className="space-y-3">
      {/* Preview Window — hero card */}
      <div className="overflow-hidden rounded-lg border border-border bg-card shadow-[var(--shadow-md)]">
        {screenStream ? (
          <PreviewWindow
            isWebcamOn={isWebcamOn}
            webcamPosition={webcamPosition}
            screenStream={screenStream}
            webcamStream={webcamStream}
            isRecording={isRecording}
            isPaused={isPaused}
            timer={timer}
            sessionState={sessionState}
          />
        ) : (
          <div className="flex aspect-video w-full items-center justify-center bg-secondary">
            <div className="flex flex-col items-center gap-3 text-muted-foreground">
              <ComputerIcon className="h-12 w-12 opacity-30" />
              <p className="text-sm font-medium">Select a screen source to preview</p>
              <p className="text-xs opacity-50">Your recording preview will appear here</p>
            </div>
          </div>
        )}
      </div>

      {/* Recording settings */}
      <div className={CARD}>
        <div className="mb-3 flex items-center gap-3">
          <ComputerScreenShareIcon className="h-4 w-4 shrink-0 text-primary" />
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
              Recording Settings
            </p>
            <p className="text-xs text-muted-foreground/60">Configure output quality and performance</p>
          </div>
        </div>
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <label className="text-sm font-medium text-foreground">Resolution</label>
            <div className="flex rounded-lg border border-border bg-secondary p-0.5">
              {(["1080p", "4K"] as const).map((opt) => (
                <button
                  key={opt}
                  onClick={() => onResolutionChange(opt)}
                  className={cn(
                    "rounded-md px-3 py-1 text-xs font-medium transition-[color,background-color,box-shadow,transform] duration-150 ease-out active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1",
                    resolution === opt
                      ? "bg-card text-foreground shadow-[var(--shadow-sm)]"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {opt}
                </button>
              ))}
            </div>
          </div>
          <div className="flex items-center justify-between">
            <label className="text-sm font-medium text-foreground">Frame Rate</label>
            <div className="flex rounded-lg border border-border bg-secondary p-0.5">
              {(["30", "60"]).map((fps) => (
                <button
                  key={fps}
                  onClick={() => onFrameRateChange(fps)}
                  className={cn(
                    "rounded-md px-3 py-1 text-xs font-medium transition-[color,background-color,box-shadow,transform] duration-150 ease-out active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1",
                    frameRate === fps
                      ? "bg-card text-foreground shadow-[var(--shadow-sm)]"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {fps} fps
                </button>
              ))}
            </div>
          </div>
          {isNative && (
            <div className="flex items-center justify-between">
              <label className="text-sm font-medium text-foreground">Capture Mode</label>
              <span className="font-mono text-sm text-muted-foreground">{captureMode ?? "Screen"}</span>
            </div>
          )}
        </div>
      </div>

      {/* Webcam layout */}
      <div className={CARD}>
        <div className="mb-4 flex items-center gap-3">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border bg-secondary">
            <svg viewBox="0 0 16 16" fill="none" className="h-3.5 w-3.5 text-emerald-600">
              <rect x="1" y="3" width="14" height="10" rx="2" stroke="currentColor" strokeWidth="1.2" />
              <circle cx="8" cy="8" r="2" fill="currentColor" opacity="0.8" />
            </svg>
          </div>
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
              Webcam Layout
            </p>
            <p className="text-xs text-muted-foreground/60">Position the webcam overlay</p>
          </div>
        </div>
        <div className="grid grid-cols-3 gap-2">
          {(["corner", "side", "pip"] as const).map((pos) => (
            <button
              key={pos}
              onClick={() => onWebcamPositionChange(pos)}
              className={cn(
                "flex flex-col items-center gap-1.5 rounded-lg border p-3 transition-[color,background-color,border-color,box-shadow,transform] duration-150 ease-out active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1",
                webcamPosition === pos
                  ? "border-primary/40 bg-primary/5"
                  : "border-border bg-secondary hover:border-primary/20",
              )}
            >
              <div className="relative flex h-8 w-10 items-center justify-center rounded border border-border bg-background">
                <div
                  className={cn(
                    "rounded",
                    pos === "corner" ? "absolute bottom-0.5 right-0.5 h-2.5 w-3" :
                    pos === "side" ? "absolute right-0 h-6 w-2.5" :
                    "absolute bottom-0 left-1 h-3 w-4",
                  )}
                  style={{ background: "var(--primary)" }}
                />
              </div>
              <span className="text-xs font-medium capitalize text-muted-foreground">{pos}</span>
            </button>
          ))}
        </div>
      </div>

      {/* System info */}
      <div className={cn(CARD, "opacity-60")}>
        <div className="space-y-2">
          <div className="flex justify-between text-xs">
            <span className="text-muted-foreground">Smart Zoom</span>
            <span className={features.smartZoom ? "font-semibold text-green-600" : "text-muted-foreground/50"}>
              {features.smartZoom ? "Available" : "Unavailable"}
            </span>
          </div>
          <div className="flex justify-between text-xs">
            <span className="text-muted-foreground">Cursor Telemetry</span>
            <span className={features.cursorTelemetry ? "font-semibold text-green-600" : "text-muted-foreground/50"}>
              {features.cursorTelemetry ? "Active" : "Inactive"}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}