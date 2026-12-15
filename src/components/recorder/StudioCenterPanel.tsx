import { CameraLayoutGlyph } from "@/components/CameraLayoutGlyph";
import { cameraLayoutLabel } from "@/lib/cameraLayouts";
import { useRecordingLayoutStore } from "@/state/recordingLayoutStore";
import { ArrowUpRight01Icon, ComputerIcon, CropIcon, PictureInPictureOnIcon, WindowsNewIcon } from "hugeicons-react";
import PreviewWindow from "./PreviewWindow";
import type { RegionBounds } from "@/hooks/useHybridRecorder";
import type { RecorderUiState } from "./RecordingSessionBar";

type StudioCenterPanelProps = {
  screenStream: MediaStream | null | undefined;
  webcamStream: MediaStream | null | undefined;
  webcamOn: boolean;
  webcamPosition: "corner" | "side" | "pip";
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
  webcamPosition,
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

  return (
    <>
      <div className="studio-preview-heading">
        <h1>Preview</h1>
        {hasSource && <span className="studio-source-pill" title={sourceName}>{sourceName}</span>}
        {webcamOn && hasSource && (
          <span
            className="studio-source-pill studio-layout-pill"
            title="Camera layout. It's applied in the editor, where you can still change it."
          >
            <CameraLayoutGlyph kind={cameraLayout} size={16} />
            {cameraLayoutLabel(cameraLayout)}
          </span>
        )}
        {hasSource && (
          <div className="studio-preview-heading-actions">
            <button type="button" className="studio-outline-button" onClick={onChangeSource}>
              Change source <ArrowUpRight01Icon size={15} aria-hidden="true" />
            </button>
          </div>
        )}
      </div>

      <div className={`studio-stage${isActive ? " is-recording" : ""}${regionBounds ? " is-region" : ""}`}>
        {isCountdown ? (
          <div className="studio-countdown" role="status" aria-live="assertive">
            <span>{countdown}</span>
            <strong>Get ready</strong>
          </div>
        ) : hasSource ? (
          <div className={`studio-preview-live${isActive ? " is-recording" : ""}`}>
            <PreviewWindow
              studio
              isWebcamOn={webcamOn}
              webcamPosition={webcamPosition}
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
            <p>Pick a source to see a live preview here.</p>
            <div className="studio-empty-source-grid">
              <button type="button" className="studio-empty-source-card" onClick={() => requestSource("screen")}>
                <ComputerIcon aria-hidden="true" />
                <strong>Entire screen</strong>
                <span>Display 1</span>
              </button>
              <button type="button" className="studio-empty-source-card" onClick={() => requestSource("window")}>
                <WindowsNewIcon aria-hidden="true" />
                <strong>Window</strong>
                <span>Pick an app</span>
              </button>
              <button type="button" className="studio-empty-source-card" onClick={onSelectRegion}>
                <CropIcon aria-hidden="true" />
                <strong>Region</strong>
                <span>Drag to select</span>
              </button>
            </div>
          </div>
        )}
      </div>

      <div className="studio-transport">
        <span className={`studio-timer${isActive ? " is-recording" : ""}`} aria-label={`Recording time ${timer}`}>
          {timer}
        </span>
        <span className="studio-transport-hint">
          {!hasSource
            ? "Choose a source to enable recording."
            : isActive
              ? "Recording. Use floating controls to keep this window out of the shot."
              : "Ready when you are."}
        </span>
        <button type="button" className="studio-floating-button" onClick={onFloating}>
          <PictureInPictureOnIcon size={16} aria-hidden="true" /> Floating controls
        </button>
        <button
          type="button"
          className={`studio-record-button${isActive ? " is-stopping" : ""}`}
          onClick={isActive ? onStop : onRecord}
          disabled={!hasSource || isCountdown}
        >
          {!isCountdown && <span className="studio-record-dot" aria-hidden="true" />}
          {isActive ? "Stop recording" : isCountdown ? "Starting…" : "Start recording"}
        </button>
      </div>
    </>
  );
}
