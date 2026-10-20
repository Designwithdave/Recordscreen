import { ComputerIcon, ComputerScreenShareIcon } from "hugeicons-react";
import { cn } from "@/lib/utils";
import type { CaptureSettingsPanelProps } from "./CaptureSettingsPanel";
import CaptureSettingsPanel from "./CaptureSettingsPanel";
import PreviewWindow from "./PreviewWindow";
import type { RecordingCursorOverlayConfig } from "./preview/RecordingCursorOverlay";
import type { RecorderUiState } from "./RecordingSessionBar";

type RecordingTabPanelProps = {
  /** Capture quality state, owned by the capture settings store. */
  captureSettings: CaptureSettingsPanelProps["settings"];
  onSettingChange: CaptureSettingsPanelProps["onSettingChange"];
  onApplyPreset: CaptureSettingsPanelProps["onApplyPreset"];
  captureProfile: CaptureSettingsPanelProps["captureProfile"];
  sourceInfo: CaptureSettingsPanelProps["sourceInfo"];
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
  /** Preview-only cursor config — see `RecordingCursorOverlay`. */
  cursorOverlay?: RecordingCursorOverlayConfig | null;
  cursorSvg?: string | null;
};

const CARD = "rounded-lg border border-border bg-card p-4 shadow-[var(--shadow-sm)]";

export default function RecordingTabPanel({
  captureSettings,
  onSettingChange,
  onApplyPreset,
  captureProfile,
  sourceInfo,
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
  cursorOverlay,
  cursorSvg,
}: RecordingTabPanelProps) {
  const isLocked = isRecording || isPaused;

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
            cursorOverlay={cursorOverlay}
            cursorSvg={cursorSvg}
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

      {/* Capture quality — the same panel the Settings modal renders, so the two
          can never offer different options or disagree about a value. */}
      <div className={CARD}>
        <div className="mb-3 flex items-center gap-3">
          <ComputerScreenShareIcon className="h-4 w-4 shrink-0 text-primary" />
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
              Capture Quality
            </p>
            <p className="text-xs text-muted-foreground/60">
              Output size, frame rate, and encoding
            </p>
          </div>
        </div>
        <CaptureSettingsPanel
          settings={captureSettings}
          onSettingChange={onSettingChange}
          onApplyPreset={onApplyPreset}
          captureProfile={captureProfile}
          sourceInfo={sourceInfo}
          disabled={isLocked}
          disabledReason={
            isLocked
              ? "Capture settings lock once a recording starts — stop it to change them."
              : undefined
          }
        />
        {isNative && captureMode && (
          <div className="mt-3 flex items-center justify-between border-t border-border/8 pt-3">
            <span className="text-xs text-muted-foreground">Capture Mode</span>
            <span className="font-mono text-xs text-muted-foreground">{captureMode}</span>
          </div>
        )}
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
              type="button"
              role="radio"
              aria-checked={webcamPosition === pos}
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