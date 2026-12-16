import { useEffect, useState } from "react";
import {
  ArrowDown01Icon,
  Camera01Icon,
  ClosedCaptionIcon,
  ComputerIcon,
  CropIcon,
  Layers01Icon,
  Mic01Icon,
  PlusSignIcon,
  WindowsNewIcon,
} from "hugeicons-react";
import { cn } from "@/lib/utils";
import type { RegionBounds } from "@/hooks/useHybridRecorder";
import type { Scene } from "@/types/scene";
import SceneListPanel from "./SceneListPanel";
import InstantShareToggle from "@/components/share/InstantShareToggle";
import SceneInspector from "./SceneInspector";
import { useSceneStore } from "@/state/sceneStore";
import { updateCaptionSettings, useCaptionEngineStatus, useCaptionSettings } from "@/captions/captionSettings";
import { useLiveCaptionStore } from "@/captions/useLiveCaptions";
import { CameraLayoutGlyph } from "@/components/CameraLayoutGlyph";
import { CAMERA_LAYOUT_OPTIONS, cameraLayoutLabel, type CameraLayoutKind } from "@/lib/cameraLayouts";
import { setRecordingLayout, useRecordingLayoutStore } from "@/state/recordingLayoutStore";

type RecordingSetupPanelProps = {
  selectedScreen: string;
  selectedMic: string;
  onMicChange: (value: string) => void;
  isWebcamOn: boolean;
  onWebcamToggle: (checked: boolean) => void;
  audioLevel: number;
  onSelectScreen: (type: "screen" | "window") => void;
  onSelectRegion: () => void;
  screenStream: MediaStream | null | undefined;
  regionBounds: RegionBounds | null;
  isDisabled: boolean;
  onActivateScene?: (scene: Scene) => void;
  onSelectSceneSource?: (sceneId: string) => void;
  isRecording?: boolean;
  backgroundBlur?: boolean;
  /** True once the blur model is running on the camera feed. */
  blurReady?: boolean;
  onBlurToggle?: (enabled: boolean) => void;
  /** "extras": only Instant share and Scenes (the record bar has the rest). */
  variant?: "full" | "extras";
};

function Switch({ checked, onChange, label, disabled }: {
  checked: boolean;
  onChange: (value: boolean) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-label={label}
      aria-checked={checked}
      disabled={disabled}
      className="studio-switch"
      onClick={() => onChange(!checked)}
    />
  );
}

const SHORT_LAYOUT_LABELS: Record<CameraLayoutKind, string> = {
  "camera-full": "Camera",
  split: "Split",
  overlay: "Overlay",
  "screen-only": "Screen",
  "camera-cutout": "Cutout",
};

export default function RecordingSetupPanel({
  selectedScreen,
  selectedMic,
  onMicChange,
  isWebcamOn,
  onWebcamToggle,
  audioLevel,
  onSelectScreen,
  onSelectRegion,
  screenStream,
  regionBounds,
  isDisabled,
  onActivateScene,
  onSelectSceneSource,
  isRecording,
  backgroundBlur = false,
  blurReady = false,
  onBlurToggle,
  variant = "full",
}: RecordingSetupPanelProps) {
  // Not disabled while recording: switching layouts mid-take is the point.
  const cameraLayout = useRecordingLayoutStore((state) => state.layout);
  const [microphones, setMicrophones] = useState<MediaDeviceInfo[]>([]);
  const selectedSceneId = useSceneStore((state) => state.selectedSceneId);
  const selectScene = useSceneStore((state) => state.selectScene);
  const sourceType = selectedScreen.startsWith("window:") ? "window" : "screen";
  const hasSource = Boolean(screenStream);

  useEffect(() => {
    let active = true;
    const refresh = async () => {
      try {
        const devices = await navigator.mediaDevices?.enumerateDevices();
        if (active) setMicrophones((devices ?? []).filter((device) => device.kind === "audioinput"));
      } catch {
        if (active) setMicrophones([]);
      }
    };
    void refresh();
    navigator.mediaDevices?.addEventListener?.("devicechange", refresh);
    return () => {
      active = false;
      navigator.mediaDevices?.removeEventListener?.("devicechange", refresh);
    };
  }, []);

  return (
    <div className="studio-setup-content">
      {variant === "full" && (<>
      <section className="studio-setup-section">
        <div className="studio-setup-heading">
          <span className="studio-section-icon" aria-hidden="true"><ComputerIcon size={16} /></span>
          <span className="studio-setup-title">Source</span>
          <span className={cn("studio-setup-state", hasSource ? "is-ready" : "is-required")}>
            {hasSource ? "Ready" : "Pick one"}
          </span>
        </div>
        <div className="studio-source-grid" aria-label="Recording source">
          <button
            type="button"
            aria-pressed={hasSource && !regionBounds && sourceType === "screen"}
            className={cn("studio-source-button", hasSource && !regionBounds && sourceType === "screen" && "is-selected")}
            onClick={() => onSelectScreen("screen")}
            disabled={isDisabled}
          >
            <ComputerIcon aria-hidden="true" />
            <span>Entire screen</span>
          </button>
          <button
            type="button"
            aria-pressed={hasSource && !regionBounds && sourceType === "window"}
            className={cn("studio-source-button", hasSource && !regionBounds && sourceType === "window" && "is-selected")}
            onClick={() => onSelectScreen("window")}
            disabled={isDisabled}
          >
            <WindowsNewIcon aria-hidden="true" />
            <span>Window</span>
          </button>
          <button
            type="button"
            aria-pressed={Boolean(regionBounds)}
            className={cn("studio-source-button", Boolean(regionBounds) && "is-selected")}
            onClick={onSelectRegion}
            disabled={isDisabled}
          >
            <CropIcon aria-hidden="true" />
            <span>Region</span>
          </button>
        </div>
      </section>

      <section className="studio-setup-section">
        <div className="studio-setup-heading">
          <span className="studio-section-icon" aria-hidden="true"><Mic01Icon size={16} /></span>
          <label className="studio-setup-title" htmlFor="studio-microphone">Microphone</label>
          <span className="studio-setup-state">{selectedMic === "none" ? "Muted" : null}</span>
        </div>
        <div className="studio-field-stack">
          <span className="studio-select">
          <select
            id="studio-microphone"
            className="studio-native-select"
            value={selectedMic}
            disabled={isDisabled}
            onChange={(event) => onMicChange(event.target.value)}
          >
            <option value="default">Default Microphone</option>
            {microphones.filter((device) => device.deviceId && device.deviceId !== "default").map((device, index) => (
              <option key={device.deviceId} value={device.deviceId}>
                {device.label || `Microphone ${index + 1}`}
              </option>
            ))}
            <option value="none">No Audio</option>
          </select>
          <ArrowDown01Icon className="studio-select-chevron" size={16} aria-hidden="true" />
          </span>
          <div className="studio-meter" role="meter" aria-label="Microphone input level" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(audioLevel)}>
            {Array.from({ length: 32 }, (_, index) => {
              const level = ((index + 1) / 32) * 100;
              const lit = selectedMic !== "none" && level <= audioLevel;
              return <span
                key={index}
                className={cn("studio-meter-bar", lit && (index >= 28 ? "is-amber" : "is-green"))}
              />;
            })}
          </div>
        </div>
      </section>

      <section className="studio-setup-section">
        <div className="studio-setting-row">
          <div className="studio-setting-copy">
            <span className="studio-camera-heading">
              <span className="studio-section-icon" aria-hidden="true"><Camera01Icon size={16} /></span>
              <span className="studio-setting-title">Camera</span>
            </span>
            <span className="studio-setting-caption">{isWebcamOn ? cameraLayoutLabel(cameraLayout) : "Off"}</span>
          </div>
          <Switch checked={isWebcamOn} onChange={onWebcamToggle} label="Camera" disabled={isDisabled} />
        </div>
        {isWebcamOn ? (
          <div className="studio-camera-layouts">
            <span className="studio-camera-layouts__label">Camera layout</span>
            <div className="studio-camera-layouts__options" role="radiogroup" aria-label="Camera layout">
              {CAMERA_LAYOUT_OPTIONS.map((option, index) => (
                <button
                  key={option.kind}
                  type="button"
                  role="radio"
                  aria-checked={cameraLayout === option.kind}
                  className={cameraLayout === option.kind ? "is-active" : undefined}
                  title={`${option.label} (Alt+${index + 1})`}
                  onClick={() => setRecordingLayout(option.kind)}
                >
                  <CameraLayoutGlyph kind={option.kind} size={22} />
                  <span>{SHORT_LAYOUT_LABELS[option.kind]}</span>
                </button>
              ))}
            </div>
            <span className="studio-camera-layouts__hint">
              {isRecording
                ? "Switch any time while recording (Alt+1…5). Each switch shows up on the editor's Layout lane."
                : "You can switch while recording too (Alt+1…5 or the floating controls)."}
            </span>
          </div>
        ) : null}
        {isWebcamOn && onBlurToggle ? (
          <div className="studio-setting-row studio-camera-blur">
            <div className="studio-setting-copy">
              <span className="studio-setting-title">Background blur</span>
              <span className="studio-setting-caption" aria-live="polite">
                {backgroundBlur && !blurReady ? "Starting blur…" : "Softens what’s behind you"}
              </span>
            </div>
            <Switch
              checked={backgroundBlur}
              onChange={onBlurToggle}
              label="Background blur"
              disabled={isDisabled}
            />
          </div>
        ) : null}
      </section>

      </>)}
      <InstantShareToggle disabled={isDisabled} />
      {variant === "full" && <LiveCaptionsSetting micOff={selectedMic === "none"} isDisabled={isDisabled} />}

      <section className="studio-setup-section studio-scenes-section">
        <div className="studio-scenes-heading">
          <h2><span className="studio-section-icon" aria-hidden="true"><Layers01Icon size={16} /></span>Scenes</h2>
          <button
            type="button"
            className="studio-ghost-button"
            onClick={() => useSceneStore.getState().createScene()}
            disabled={isDisabled}
          >
          <PlusSignIcon size={16} aria-hidden="true" /> Add
          </button>
        </div>
        <SceneListPanel
          isRecording={Boolean(isRecording)}
          onActivateScene={onActivateScene ?? (() => undefined)}
          onSelectSource={onSelectSceneSource ?? (() => undefined)}
          previewStream={screenStream}
          isDisabled={isDisabled}
          hideHeader
          className="studio-scenes-list"
        />
      </section>

      <SceneInspector
        open={Boolean(selectedSceneId)}
        onClose={() => selectScene(null)}
        isDisabled={isDisabled}
        className="studio-scene-inspector"
      />
    </div>
  );
}

/**
 * Live captions toggle. The setting is saved across sessions; the caption
 * line shows model download progress before a take and the latest
 * transcribed sentence during one.
 */
export function useLiveCaptionsRow(micOff: boolean) {
  const { liveCaptions } = useCaptionSettings();
  const engine = useCaptionEngineStatus();
  const active = useLiveCaptionStore((state) => state.active);
  const latestText = useLiveCaptionStore((state) => state.latestText);
  const error = useLiveCaptionStore((state) => state.error);

  let caption = "Off";
  if (micOff) caption = "Needs a microphone";
  else if (liveCaptions) {
    if (error) caption = error;
    else if (engine.state === "loading") {
      caption = engine.progress !== null
        ? `Downloading speech model… ${Math.round(engine.progress * 100)}%`
        : "Loading speech model…";
    } else if (active && latestText) caption = `“${latestText}”`;
    else if (active) caption = "Listening…";
    else caption = "Captions your voice as you record, on this computer";
  }

  return {
    caption,
    checked: liveCaptions && !micOff,
    locked: micOff || active,
    toggle: (checked: boolean) => updateCaptionSettings({ liveCaptions: checked }),
  };
}

function LiveCaptionsSetting({ micOff, isDisabled }: { micOff: boolean; isDisabled: boolean }) {
  const { caption, checked, locked, toggle } = useLiveCaptionsRow(micOff);

  return (
    <section className="studio-setup-section">
      <div className="studio-setting-row">
        <div className="studio-setting-copy">
          <span className="studio-camera-heading">
            <span className="studio-section-icon" aria-hidden="true"><ClosedCaptionIcon size={16} /></span>
            <span className="studio-setting-title">Live captions</span>
          </span>
          <span className="studio-setting-caption" title={caption} aria-live="polite">{caption}</span>
        </div>
        <Switch
          checked={checked}
          onChange={toggle}
          label="Live captions"
          disabled={isDisabled || locked}
        />
      </div>
    </section>
  );
}
