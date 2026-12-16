import { CameraLayoutGlyph } from "@/components/CameraLayoutGlyph";
import { cameraLayoutLabel } from "@/lib/cameraLayouts";
import { useRecordingLayoutStore } from "@/state/recordingLayoutStore";
import { useEffect, useRef } from "react";
import { Exchange01Icon, ComputerIcon, CropIcon, PictureInPictureOnIcon, WindowsNewIcon } from "hugeicons-react";
import PreviewWindow from "./PreviewWindow";
import type { RegionBounds } from "@/hooks/useHybridRecorder";
import type { RecorderUiState } from "./RecordingSessionBar";

type StudioCenterPanelProps = {
  screenStream: MediaStream | null | undefined;
  webcamStream: MediaStream | null | undefined;
  webcamOn: boolean;
  recordingStream: MediaStream | null | undefined;
  isRecording: boolean;
  isPaused: boolean;
  isCountdown: boolean;
  countdown: number;
  recorderUiState: RecorderUiState;
  timer: string;
  selectedScreen: string;
  currentSourceName: string;
  regionBounds: RegionBounds | null;
  onSelectScreen: (type: "screen" | "window") => void;
  onSelectRegion: () => void;
  onChangeSource: () => void;
  onFloating: () => void;
  onRecord: () => void;
  onStop: () => void;
};

export default function StudioCenterPanel({
  screenStream,
  webcamStream,
  webcamOn,
  recordingStream,
  isRecording,
  isPaused,
  isCountdown,
  countdown,
  recorderUiState,
  timer,
  selectedScreen,
  currentSourceName,
  regionBounds,
  onSelectScreen,
  onSelectRegion,
  onChangeSource,
  onFloating,
  onRecord,
  onStop,
}: StudioCenterPanelProps) {
  const cameraLayout = useRecordingLayoutStore((state) => state.layout);
  const hasSource = Boolean(screenStream);
  const isActive = isRecording || isPaused;
  const sourceType = selectedScreen.startsWith("window:") ? "window" : "screen";
  const sourceName = regionBounds
    ? `Region · ${currentSourceName || "Selected area"}`
    : `${sourceType === "window" ? "Window" : "Entire screen"} · ${currentSourceName || (sourceType === "window" ? "Selected app" : "Display 1")}`;

  const requestSource = (type: "screen" | "window") => onSelectScreen(type);
  const SourceIcon = regionBounds ? CropIcon : sourceType === "window" ? WindowsNewIcon : ComputerIcon;
  const canRecord = hasSource && !isCountdown;

  // Ctrl+R starts a take (the menu has always advertised it); again stops it.
  const hotkeyRef = useRef({ canRecord, isActive, onRecord, onStop });
  hotkeyRef.current = { canRecord, isActive, onRecord, onStop };
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey) return;
      if (event.key.toLowerCase() !== "r" || event.repeat) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest("input, textarea, select, [contenteditable='true'], [role='dialog']")) return;
      const state = hotkeyRef.current;
      event.preventDefault();
      if (state.isActive) state.onStop();
      else if (state.canRecord) state.onRecord();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <>
      <div className="studio-stage-toolbar">
        {hasSource ? (
          <>
            <span className="studio-source-pill" title={sourceName}>
              <SourceIcon size={15} aria-hidden="true" />
              <span>{sourceName}</span>
            </span>
            {webcamOn && (
              <span
                className="studio-source-pill studio-layout-pill"
                title="Camera layout. It's applied in the editor, where you can still change it."
              >
                <CameraLayoutGlyph kind={cameraLayout} size={16} />
                <span>{cameraLayoutLabel(cameraLayout)}</span>
              </span>
            )}
            <button type="button" className="studio-toolbar-button" onClick={onChangeSource}>
              <Exchange01Icon size={15} aria-hidden="true" /> Change source
            </button>
          </>
        ) : (
          <h1 className="studio-stage-title">New recording</h1>
        )}
      </div>

      <div className={`studio-stage${isActive ? " is-recording" : ""}${regionBounds ? " is-region" : ""}${hasSource ? " has-source" : ""}`}>
        {isCountdown ? (
          <div className="studio-countdown" role="status" aria-live="assertive">
            <span key={countdown}>{countdown}</span>
            <strong>Get ready</strong>
          </div>
        ) : hasSource ? (
          <div className={`studio-preview-live${isActive ? " is-recording" : ""}`}>
            <PreviewWindow
              studio
              isWebcamOn={webcamOn}
              screenStream={recordingStream ?? screenStream}
              webcamStream={webcamStream}
              cameraLayout={cameraLayout}
              rawScreenStream={screenStream}
              isRecording={isRecording}
              isPaused={isPaused}
              timer={timer}
              sessionState={recorderUiState}
            />
          </div>
        ) : (
          <div className="studio-empty-preview">
            <span className="studio-empty-mark" aria-hidden="true"><span /></span>
            <h2>What do you want to record?</h2>
            <p>Pick a source to see a live preview. Nothing is recorded until you press Record.</p>
            <div className="studio-empty-source-grid">
              <button type="button" className="studio-empty-source-card" onClick={() => requestSource("screen")}>
                <span className="studio-empty-source-icon"><ComputerIcon aria-hidden="true" /></span>
                <strong>Entire screen</strong>
                <span>Everything on a display</span>
              </button>
              <button type="button" className="studio-empty-source-card" onClick={() => requestSource("window")}>
                <span className="studio-empty-source-icon"><WindowsNewIcon aria-hidden="true" /></span>
                <strong>Window</strong>
                <span>Just one app</span>
              </button>
              <button type="button" className="studio-empty-source-card" onClick={onSelectRegion}>
                <span className="studio-empty-source-icon"><CropIcon aria-hidden="true" /></span>
                <strong>Region</strong>
                <span>Drag to select an area</span>
              </button>
            </div>
          </div>
        )}
      </div>

      <div className={`studio-transport${isActive ? " is-recording" : ""}`}>
        <div className="studio-transport-time">
          <span className={`studio-timer${isActive ? " is-recording" : ""}${isPaused ? " is-paused" : ""}`} aria-label={`Recording time ${timer}`}>
            {isActive && <span className="studio-timer-dot" aria-hidden="true" />}
            {timer}
          </span>
          <span className="studio-transport-hint">
            {!hasSource
              ? "Pick a source first"
              : isPaused
                ? "Paused"
                : isActive
                  ? "Recording"
                  : isCountdown
                    ? "Starting…"
                    : "Ready when you are"}
          </span>
        </div>
        <button type="button" className="studio-floating-button" onClick={onFloating} title="Hide this window and record with the small floating controls" aria-label="Floating controls">
          <PictureInPictureOnIcon size={16} aria-hidden="true" /> <span className="studio-floating-label">Floating controls</span>
        </button>
        <button
          type="button"
          className={`studio-record-button${isActive ? " is-stopping" : ""}`}
          onClick={isActive ? onStop : onRecord}
          disabled={!isActive && !canRecord}
          aria-keyshortcuts="Control+R"
        >
          {!isCountdown && <span className="studio-record-dot" aria-hidden="true" />}
          <span>{isActive ? "Stop recording" : isCountdown ? "Starting…" : "Start recording"}</span>
          {!isCountdown && <kbd className="studio-kbd" aria-hidden="true">Ctrl R</kbd>}
        </button>
      </div>
    </>
  );
}
