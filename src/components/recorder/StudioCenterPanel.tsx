import { CameraLayoutGlyph } from "@/components/CameraLayoutGlyph";
import { cameraLayoutLabel } from "@/lib/cameraLayouts";
import { useRecordingLayoutStore } from "@/state/recordingLayoutStore";
import { useEffect, useRef, type ReactNode } from "react";
import { ComputerIcon, CropIcon, WindowsNewIcon } from "hugeicons-react";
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
  onChangeSource?: () => void;
  onFloating?: () => void;
  /** The record bar, docked at the bottom of the stage. */
  recordBar?: ReactNode;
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
  recordBar,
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
    <div className={`studio-stage${isActive ? " is-recording" : ""}${regionBounds ? " is-region" : ""}${hasSource ? " has-source" : ""}`}>
      {hasSource && !isCountdown && (
        <div className="studio-stage-chips">
          <span className="studio-source-pill" title={sourceName}>
            <SourceIcon size={14} aria-hidden="true" />
            <span>{sourceName}</span>
          </span>
          {webcamOn && (
            <span className="studio-source-pill studio-layout-pill" title="Camera layout. You can still change it in the editor.">
              <CameraLayoutGlyph kind={cameraLayout} size={15} />
              <span>{cameraLayoutLabel(cameraLayout)}</span>
            </span>
          )}
        </div>
      )}

      <div className="studio-stage-canvas">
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
            <h2>What do you want to record?</h2>
            <p>Pick a display, a window or an area. You'll see a live preview here before anything is recorded.</p>
            <div className="studio-empty-source-grid">
              <button type="button" className="studio-empty-source-card" onClick={() => requestSource("screen")}>
                <ComputerIcon aria-hidden="true" />
                <strong>Display</strong>
                <span>Everything on a screen</span>
              </button>
              <button type="button" className="studio-empty-source-card" onClick={() => requestSource("window")}>
                <WindowsNewIcon aria-hidden="true" />
                <strong>Window</strong>
                <span>Just one app</span>
              </button>
              <button type="button" className="studio-empty-source-card" onClick={onSelectRegion}>
                <CropIcon aria-hidden="true" />
                <strong>Area</strong>
                <span>Drag to select</span>
              </button>
            </div>
          </div>
        )}
      </div>

      <div className="studio-stage-dock">{recordBar}</div>
    </div>
  );
}
