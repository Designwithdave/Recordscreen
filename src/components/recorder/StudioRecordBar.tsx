/**
 * The recorder's control bar, after Screen Studio's recording toolbar:
 * source (Display / Window / Area), Camera and Microphone menus, settings,
 * and the record button, in one dark bar under the preview.
 */
import { useEffect, useState } from "react";
import {
  ArrowDown01Icon,
  Camera01Icon,
  ComputerIcon,
  CropIcon,
  Mic01Icon,
  MicOff01Icon,
  PauseIcon,
  PictureInPictureOnIcon,
  PlayIcon,
  Settings02Icon,
  Tick02Icon,
  WindowsNewIcon,
} from "hugeicons-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { CameraLayoutGlyph } from "@/components/CameraLayoutGlyph";
import { CAMERA_LAYOUT_OPTIONS, cameraLayoutLabel, type CameraLayoutKind } from "@/lib/cameraLayouts";
import {
  setRecordingBubbleShape,
  setRecordingLayout,
  useRecordingLayoutStore,
  type RecordingBubbleShape,
} from "@/state/recordingLayoutStore";
import { CAMERA_SHAPES } from "@/lib/cameraStyle";
import type { RegionBounds } from "@/hooks/useHybridRecorder";
import { cn } from "@/lib/utils";
import { useLiveCaptionsRow } from "./RecordingSetupPanel";

const BUBBLE_SHAPES: ReadonlyArray<{ value: RecordingBubbleShape; label: string }> = CAMERA_SHAPES;

const SHORT_LAYOUT_LABELS: Record<CameraLayoutKind, string> = {
  "camera-full": "Camera",
  split: "Split",
  overlay: "Overlay",
  "screen-only": "Screen",
  "camera-cutout": "Cutout",
};

type StudioRecordBarProps = {
  selectedScreen: string;
  hasSource: boolean;
  regionBounds: RegionBounds | null;
  onSelectScreen: (type: "screen" | "window") => void;
  onSelectRegion: () => void;
  onChangeSource: () => void;
  isWebcamOn: boolean;
  onWebcamToggle: (checked: boolean) => void;
  backgroundBlur: boolean;
  blurReady: boolean;
  onBlurToggle: (enabled: boolean) => void;
  selectedMic: string;
  onMicChange: (value: string) => void;
  audioLevel: number;
  isRecording: boolean;
  isPaused: boolean;
  isCountdown: boolean;
  /** Setup is locked (countdown, recording, processing). */
  isLocked: boolean;
  timer: string;
  onRecord: () => void;
  onStop: () => void;
  onPause: () => void;
  onResume: () => void;
  onFloating: () => void;
  settingsOpen: boolean;
  onToggleSettings: () => void;
};

function useMicrophones() {
  const [microphones, setMicrophones] = useState<MediaDeviceInfo[]>([]);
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
  return microphones.filter((device) => device.deviceId && device.deviceId !== "default");
}

/**
 * Level of the chosen microphone while no take is running, so the meter moves
 * before you press Record (the recorder only measures during a take).
 */
function useIdleMicLevel(deviceId: string, enabled: boolean) {
  const [level, setLevel] = useState(0);
  useEffect(() => {
    if (!enabled || deviceId === "none" || !navigator.mediaDevices?.getUserMedia) {
      setLevel(0);
      return;
    }
    let cancelled = false;
    let stream: MediaStream | null = null;
    let ctx: AudioContext | null = null;
    let timer: ReturnType<typeof setInterval> | null = null;
    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: deviceId === "default" ? true : { deviceId: { exact: deviceId } },
        });
        if (cancelled) { stream.getTracks().forEach((track) => track.stop()); return; }
        ctx = new AudioContext();
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 512;
        ctx.createMediaStreamSource(stream).connect(analyser);
        const data = new Uint8Array(analyser.fftSize);
        // Interval, not rAF: keeps working while the window is in the background.
        timer = setInterval(() => {
          analyser.getByteTimeDomainData(data);
          let peak = 0;
          for (const value of data) peak = Math.max(peak, Math.abs(value - 128));
          setLevel(Math.min(100, Math.round((peak / 128) * 160)));
        }, 80);
      } catch {
        if (!cancelled) setLevel(0);
      }
    })();
    return () => {
      cancelled = true;
      if (timer) clearInterval(timer);
      stream?.getTracks().forEach((track) => track.stop());
      void ctx?.close().catch(() => {});
      setLevel(0);
    };
  }, [deviceId, enabled]);
  return level;
}

/** "Microphone (Realtek High Definition Audio)" → "Microphone"; keeps the
 *  full name for the menu's tooltip. */
export function shortDeviceLabel(label: string): string {
  const trimmed = label.replace(/^(Default|Communications)\s*-\s*/i, "").replace(/\s*\([^)]*\)\s*$/, "").trim();
  // "Microphone" alone says nothing; keep the full name (it ellipsizes).
  if (!trimmed || /^(microphone|mic|headset|line in)$/i.test(trimmed)) return label.replace(/^Communications\s*-\s*/i, "");
  return trimmed;
}

function BarSwitch({ checked, onChange, label, disabled }: {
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
      className="srb-switch"
      onClick={() => onChange(!checked)}
    />
  );
}

function LevelMeter({ level, muted, bars = 5 }: { level: number; muted: boolean; bars?: number }) {
  return (
    <span className="srb-level" aria-hidden="true">
      {Array.from({ length: bars }, (_, index) => {
        const lit = !muted && ((index + 1) / bars) * 100 <= Math.max(level, 0) + 100 / bars / 2;
        return <span key={index} className={cn(lit && "is-lit")} />;
      })}
    </span>
  );
}

export default function StudioRecordBar(props: StudioRecordBarProps) {
  const {
    selectedScreen, hasSource, regionBounds, onSelectScreen, onSelectRegion, onChangeSource,
    isWebcamOn, onWebcamToggle, backgroundBlur, blurReady, onBlurToggle,
    selectedMic, onMicChange, audioLevel,
    isRecording, isPaused, isCountdown, isLocked, timer,
    onRecord, onStop, onPause, onResume, onFloating, settingsOpen, onToggleSettings,
  } = props;
  const cameraLayout = useRecordingLayoutStore((state) => state.layout);
  const bubbleShape = useRecordingLayoutStore((state) => state.bubbleShape);
  const microphones = useMicrophones();
  const micOff = selectedMic === "none";
  const captions = useLiveCaptionsRow(micOff);
  const isActive = isRecording || isPaused;
  const idleLevel = useIdleMicLevel(selectedMic, !isLocked);
  const micLevel = isLocked ? audioLevel : idleLevel;
  const sourceType = regionBounds ? "region" : selectedScreen.startsWith("window:") ? "window" : "screen";
  const micLabel = micOff
    ? "No microphone"
    : selectedMic === "default"
      ? "Default"
      : shortDeviceLabel(microphones.find((device) => device.deviceId === selectedMic)?.label || "Microphone");

  const sourceButtons = [
    { id: "screen" as const, label: "Display", icon: ComputerIcon, onClick: () => onSelectScreen("screen") },
    { id: "window" as const, label: "Window", icon: WindowsNewIcon, onClick: () => onSelectScreen("window") },
    { id: "region" as const, label: "Area", icon: CropIcon, onClick: onSelectRegion },
  ];

  return (
    <div className={cn("srb", isActive && "is-live", isPaused && "is-paused")} role="toolbar" aria-label="Recording controls">
      {isActive ? (
        <div className="srb-live">
          <span className="srb-live-dot" aria-hidden="true" />
          <span className="srb-live-label">{isPaused ? "Paused" : "Recording"}</span>
          <span className="srb-live-timer" aria-label={`Recording time ${timer}`}>{timer}</span>
          <button type="button" className="srb-chip" onClick={onChangeSource} title="Switch to another screen or window without stopping">
            Switch source
          </button>
        </div>
      ) : (
        <div className="srb-sources" role="group" aria-label="What to record">
          {sourceButtons.map(({ id, label, icon: Icon, onClick }) => {
            const selected = hasSource && sourceType === id;
            return (
              <button
                key={id}
                type="button"
                className={cn("srb-source", selected && "is-selected")}
                aria-pressed={selected}
                onClick={onClick}
                disabled={isLocked}
              >
                <Icon size={20} aria-hidden="true" />
                <span>{label}</span>
              </button>
            );
          })}
        </div>
      )}

      <span className="srb-divider" aria-hidden="true" />

      <Popover>
        <PopoverTrigger asChild>
          <button type="button" className={cn("srb-device", isWebcamOn && "is-on")} aria-label={`Camera: ${isWebcamOn ? cameraLayoutLabel(cameraLayout) : "off"}`}>
            <span className="srb-device-icon">
              {isWebcamOn ? <CameraLayoutGlyph kind={cameraLayout} size={18} /> : <Camera01Icon size={18} aria-hidden="true" />}
            </span>
            <span className="srb-device-copy">
              <span className="srb-device-kind">Camera</span>
              <span className="srb-device-value">{isWebcamOn ? cameraLayoutLabel(cameraLayout) : "Off"}</span>
            </span>
            <ArrowDown01Icon className="srb-device-chevron" size={14} aria-hidden="true" />
          </button>
        </PopoverTrigger>
        <PopoverContent side="top" align="center" sideOffset={12} className="srb-pop">
          <div className="srb-pop-row">
            <span className="srb-pop-title">Camera</span>
            <BarSwitch checked={isWebcamOn} onChange={onWebcamToggle} label="Camera" disabled={isLocked} />
          </div>
          {isWebcamOn ? (
            <>
              <span className="srb-pop-label">Layout</span>
              <div className="srb-layouts" role="radiogroup" aria-label="Camera layout">
                {CAMERA_LAYOUT_OPTIONS.map((option, index) => (
                  <button
                    key={option.kind}
                    type="button"
                    role="radio"
                    aria-checked={cameraLayout === option.kind}
                    className={cn(cameraLayout === option.kind && "is-active")}
                    title={`${option.label} (Alt+${index + 1})`}
                    onClick={() => setRecordingLayout(option.kind)}
                  >
                    <CameraLayoutGlyph kind={option.kind} size={24} />
                    <span>{SHORT_LAYOUT_LABELS[option.kind]}</span>
                  </button>
                ))}
              </div>
              {cameraLayout === "overlay" ? (
                <>
                  <span className="srb-pop-label">Shape</span>
                  <div className="srb-shapes" role="radiogroup" aria-label="Camera overlay shape">
                    {BUBBLE_SHAPES.map((shape) => (
                      <button
                        key={shape.value}
                        type="button"
                        role="radio"
                        aria-checked={bubbleShape === shape.value}
                        className={cn(bubbleShape === shape.value && "is-active")}
                        onClick={() => setRecordingBubbleShape(shape.value)}
                        title={shape.label}
                        aria-label={shape.label}
                      >
                        <span className={cn("srb-shape-swatch", `srb-shape-swatch--${shape.value}`)} aria-hidden="true" />
                        <span>{shape.label}</span>
                      </button>
                    ))}
                  </div>
                </>
              ) : null}
              <p className="srb-pop-hint">Switch any time while recording with Alt+1…5. Each switch lands on the editor's Layout lane.</p>
              <div className="srb-pop-row srb-pop-row--sep">
                <span className="srb-pop-copy">
                  <span className="srb-pop-title">Background blur</span>
                  <span className="srb-pop-caption" aria-live="polite">{backgroundBlur && !blurReady ? "Starting blur…" : "Softens what’s behind you"}</span>
                </span>
                <BarSwitch checked={backgroundBlur} onChange={onBlurToggle} label="Background blur" disabled={isLocked} />
              </div>
            </>
          ) : (
            <p className="srb-pop-hint">Turn the camera on to pick a layout: overlay bubble, split screen, full camera or cutout.</p>
          )}
        </PopoverContent>
      </Popover>

      <Popover>
        <PopoverTrigger asChild>
          <button type="button" className={cn("srb-device", !micOff && "is-on")} aria-label={`Microphone: ${micLabel}`}>
            <span className="srb-device-icon">
              {micOff ? <MicOff01Icon size={18} aria-hidden="true" /> : <Mic01Icon size={18} aria-hidden="true" />}
            </span>
            <span className="srb-device-copy">
              <span className="srb-device-kind">
                Microphone
                {!micOff && <LevelMeter level={micLevel} muted={false} />}
              </span>
              <span className="srb-device-value" title={micLabel}>{micOff ? "Off" : micLabel}</span>
            </span>
            <ArrowDown01Icon className="srb-device-chevron" size={14} aria-hidden="true" />
          </button>
        </PopoverTrigger>
        <PopoverContent side="top" align="center" sideOffset={12} className="srb-pop">
          <span className="srb-pop-label">Microphone</span>
          <div className="srb-menu" role="radiogroup" aria-label="Microphone">
            {[{ id: "default", label: "Default microphone" }, ...microphones.map((device, index) => ({ id: device.deviceId, label: device.label || `Microphone ${index + 1}` })), { id: "none", label: "No microphone" }].map((option) => (
              <button
                key={option.id}
                type="button"
                role="radio"
                aria-checked={selectedMic === option.id}
                className={cn("srb-menu-item", selectedMic === option.id && "is-active")}
                disabled={isLocked}
                onClick={() => onMicChange(option.id)}
              >
                <span title={option.label}>{option.label}</span>
                {selectedMic === option.id && <Tick02Icon size={16} aria-hidden="true" />}
              </button>
            ))}
          </div>
          {!micOff && (
            <div className="srb-pop-meter" role="meter" aria-label="Microphone input level" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(micLevel)}>
              <LevelMeter level={micLevel} muted={false} bars={28} />
            </div>
          )}
          <div className="srb-pop-row srb-pop-row--sep">
            <span className="srb-pop-copy">
              <span className="srb-pop-title">Live captions</span>
              <span className="srb-pop-caption" title={captions.caption} aria-live="polite">{captions.caption}</span>
            </span>
            <BarSwitch checked={captions.checked} onChange={captions.toggle} label="Live captions" disabled={isLocked || captions.locked} />
          </div>
        </PopoverContent>
      </Popover>

      <span className="srb-divider" aria-hidden="true" />

      <button
        type="button"
        className={cn("srb-icon", settingsOpen && "is-active")}
        onClick={onToggleSettings}
        aria-pressed={settingsOpen}
        aria-label="Recording settings"
        title="Cursor, zoom, effects, export, scenes"
      >
        <Settings02Icon size={19} aria-hidden="true" />
      </button>
      <button type="button" className="srb-icon" onClick={onFloating} aria-label="Floating controls" title="Hide this window and record with the small floating controls">
        <PictureInPictureOnIcon size={19} aria-hidden="true" />
      </button>

      {isActive ? (
        <>
          <button type="button" className="srb-icon" onClick={isPaused ? onResume : onPause} aria-label={isPaused ? "Resume" : "Pause"} title={isPaused ? "Resume" : "Pause"}>
            {isPaused ? <PlayIcon size={19} aria-hidden="true" /> : <PauseIcon size={19} aria-hidden="true" />}
          </button>
          <button type="button" className="srb-record is-stop" onClick={onStop} aria-keyshortcuts="Control+R">
            <span className="srb-record-glyph" aria-hidden="true" />
            Stop
          </button>
        </>
      ) : (
        <button
          type="button"
          className="srb-record"
          onClick={onRecord}
          disabled={!hasSource || isCountdown}
          aria-keyshortcuts="Control+R"
          title={hasSource ? "Start recording (Ctrl+R)" : "Pick Display, Window or Area first"}
        >
          <span className="srb-record-glyph" aria-hidden="true" />
          {isCountdown ? "Starting…" : "Record"}
          {!isCountdown && <kbd>Ctrl R</kbd>}
        </button>
      )}
    </div>
  );
}
