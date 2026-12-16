import { useRef } from "react";
import { Cancel01Icon, InformationCircleIcon, LockIcon, Tick01Icon } from "hugeicons-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { ZOOM_PRESETS, type ZoomPresetId, type ZoomSettings } from "@/lib/zoomSettings";
import { CURSOR_SIZE_PRESETS, type CursorSizePreset } from "@/lib/cursorNormalizer";
import { getPresetConfig, type CursorPreset } from "@/lib/cursorPresets";
import {
  CONTAINERS,
  FRAME_RATES,
  RESOLUTIONS,
  describeResolutionAvailability,
  getCodecProbe,
  getContainer,
  isContainerSupported,
  type CaptureSettings,
  type ContainerId,
  type FrameRateSetting,
  type ResolutionSetting,
  type ResolvedCaptureProfile,
  type SourceInfo,
} from "@/lib/captureSettings";
import type { CursorSourceMode } from "@/lib/cursorPack";
import { getCursorPackRegistry } from "@/lib/cursorPack";

export type StudioOptionTab = "recording" | "cursor" | "zoom" | "effects" | "export";

const TABS: Array<{ id: StudioOptionTab; label: string }> = [
  { id: "cursor", label: "Cursor" },
  { id: "zoom", label: "Zoom" },
  { id: "effects", label: "Effects" },
  { id: "export", label: "Export" },
];

type StudioOptionsPanelProps = {
  activeTab: StudioOptionTab;
  onTabChange: (tab: StudioOptionTab) => void;
  cursorSourceMode: CursorSourceMode;
  onCursorSourceModeChange: (mode: CursorSourceMode) => void;
  selectedPackId: string | null;
  onSelectPack: (packId: string) => void;
  themeCursorScale: CursorSizePreset;
  onThemeCursorScaleChange: (scale: CursorSizePreset) => void;
  cursorPreset: CursorPreset;
  onCursorPresetChange: (preset: CursorPreset) => void;
  zoomPreset: ZoomPresetId;
  onZoomPresetChange: (preset: ZoomPresetId) => void;
  zoomConfig: ZoomSettings;
  captureSettings: CaptureSettings;
  onCaptureSettingChange: <K extends keyof CaptureSettings>(key: K, value: CaptureSettings[K]) => void;
  captureProfile: ResolvedCaptureProfile;
  sourceInfo: SourceInfo | null;
  disabled?: boolean;
  /** An extra first tab (the recorder passes Instant share and Scenes). */
  extraTab?: { id: "recording"; label: string; content: ReactNode };
  /** Shown as a close button in the header when the panel is a drawer. */
  onClose?: () => void;
};

function SystemCursorPreview() {
  return (
    <svg viewBox="0 0 42 42" aria-hidden="true" className="studio-cursor-art">
      <path d="M12 7.5 28.5 23l-8 1.4 4.5 8.2-4.1 2.1-4.5-8.4-5.2 5.7L12 7.5Z" fill="white" stroke="#1A1A18" strokeWidth="1.8" strokeLinejoin="round" />
    </svg>
  );
}

function ThemedCursorPreview() {
  return (
    <span className="studio-themed-cursor-art" aria-hidden="true">
      <span />
      <SystemCursorPreview />
    </span>
  );
}

export default function StudioOptionsPanel(props: StudioOptionsPanelProps) {
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const tabs = props.extraTab ? [{ id: props.extraTab.id, label: props.extraTab.label }, ...TABS] : TABS;
  const handleTabKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const next = event.key === "Home" ? 0
      : event.key === "End" ? tabs.length - 1
      : (index + (event.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length;
    props.onTabChange(tabs[next].id);
    tabRefs.current[next]?.focus();
  };
  return (
    <aside className="studio-options-panel" aria-label="Recording settings">
      {props.onClose && (
        <div className="studio-options-header">
          <h2>Settings</h2>
          <button type="button" className="studio-options-close" onClick={props.onClose} aria-label="Close settings">
            <Cancel01Icon size={18} aria-hidden="true" />
          </button>
        </div>
      )}
      <div className="studio-options-tabs" role="tablist" aria-label="Recording settings" style={{ gridTemplateColumns: `repeat(${tabs.length}, minmax(0, 1fr))` }}>
        {tabs.map((tab, index) => (
          <button
            key={tab.id}
            ref={(element) => { tabRefs.current[index] = element; }}
            id={`studio-tab-${tab.id}`}
            type="button"
            role="tab"
            aria-selected={props.activeTab === tab.id}
            aria-controls="studio-options-content"
            tabIndex={props.activeTab === tab.id ? 0 : -1}
            className={cn("studio-option-tab", props.activeTab === tab.id && "is-active")}
            onClick={() => props.onTabChange(tab.id)}
            onKeyDown={(event) => handleTabKeyDown(event, index)}
          >
            {tab.label}
          </button>
        ))}
      </div>
      <div
        id="studio-options-content"
        role="tabpanel"
        aria-labelledby={`studio-tab-${props.activeTab}`}
        className="studio-options-scroll"
        tabIndex={0}
      >
        {props.activeTab === "recording" && props.extraTab?.content}
        {props.activeTab === "cursor" && <CursorPanel {...props} />}
        {props.activeTab === "zoom" && <ZoomPanel {...props} />}
        {props.activeTab === "effects" && <EffectsPanel {...props} />}
        {props.activeTab === "export" && <ExportPanel {...props} />}
      </div>
    </aside>
  );
}

function CursorPanel({
  cursorSourceMode, onCursorSourceModeChange, selectedPackId, onSelectPack, themeCursorScale,
  onThemeCursorScaleChange, cursorPreset,
}: StudioOptionsPanelProps) {
  const isTheme = cursorSourceMode === "theme";
  const packs = getCursorPackRegistry();
  const themeCaption = getPresetConfig(cursorPreset).settings.clickAnimationEnabled
    ? "Bigger, with click rings"
    : "Themed pointer for recordings";
  return (
    <div className="studio-options-content">
      <section className="studio-option-section">
        <h2 className="studio-option-heading">Cursor style</h2>
        <div className="studio-cursor-cards">
          <button
            type="button"
            aria-pressed={!isTheme}
            className={cn("studio-cursor-card", !isTheme && "is-selected")}
            onClick={() => onCursorSourceModeChange("system")}
          >
            <span className="studio-cursor-illustration"><SystemCursorPreview /></span>
            <span className="studio-cursor-card-title">System</span>
            <span className="studio-cursor-card-caption">Your Windows cursor, as-is</span>
          </button>
          <button
            type="button"
            aria-pressed={isTheme}
            className={cn("studio-cursor-card", isTheme && "is-selected")}
            onClick={() => {
              if (!selectedPackId) onSelectPack("presentation");
              onCursorSourceModeChange("theme");
            }}
          >
            <span className="studio-cursor-illustration"><ThemedCursorPreview /></span>
            <span className="studio-cursor-card-title">ScreenRec theme</span>
            <span className="studio-cursor-card-caption">{themeCaption}</span>
          </button>
        </div>
      </section>

      {isTheme && (
        <section className="studio-option-section studio-option-section-bordered">
          <label className="studio-field" htmlFor="studio-cursor-theme">
            <span>ScreenRec theme</span>
            <select
              id="studio-cursor-theme"
              value={selectedPackId ?? ""}
              onChange={(event) => onSelectPack(event.target.value)}
            >
              <option value="" disabled>Select a cursor theme</option>
              {packs.map((pack) => <option key={pack.id} value={pack.id}>{pack.name}</option>)}
            </select>
          </label>
          <div className="studio-field-heading">
            <label htmlFor="studio-cursor-size">Size</label>
            <output className="studio-number" htmlFor="studio-cursor-size">
              {Math.round(themeCursorScale * 100)}%
            </output>
          </div>
          <input
            id="studio-cursor-size"
            type="range"
            min={75}
            max={150}
            step={25}
            value={Math.round(themeCursorScale * 100)}
            onChange={(event) => onThemeCursorScaleChange((Number(event.target.value) / 100) as CursorSizePreset)}
            aria-label="Cursor size"
          />
          <div className="studio-range-limits"><span>75%</span><span>150%</span></div>
          <div className="studio-support-note">
            <InformationCircleIcon size={16} aria-hidden="true" />
            <span>Click rings are controlled by the selected recording cursor preset.</span>
          </div>
        </section>
      )}

      <div className="studio-info-note">
        <InformationCircleIcon size={16} aria-hidden="true" />
        <span>{isTheme
          ? "Applied only while recording. Your normal Windows cursor comes back as soon as you stop."
          : "Recorded exactly as it looks on your screen. Nothing to set up."}</span>
      </div>
    </div>
  );
}

function ZoomPanel({ zoomPreset, onZoomPresetChange }: StudioOptionsPanelProps) {
  const selected = ZOOM_PRESETS.find((preset) => preset.id === zoomPreset) ?? ZOOM_PRESETS[0];
  return (
    <div className="studio-options-content">
      <section className="studio-option-section">
        <h2 className="studio-option-heading">Smart Zoom</h2>
        <p className="studio-option-description">Choose how strongly ScreenRec follows important activity.</p>
        <div className="studio-zoom-grid" role="group" aria-label="Smart Zoom preset">
          {ZOOM_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              aria-pressed={zoomPreset === preset.id}
              className={cn("studio-zoom-choice", zoomPreset === preset.id && "is-selected")}
              onClick={() => onZoomPresetChange(preset.id)}
            >
              <span>{preset.label}</span>
              {zoomPreset === preset.id && <Tick01Icon size={15} aria-hidden="true" />}
            </button>
          ))}
        </div>
        <p className="studio-option-description studio-zoom-description">{selected.description}</p>
      </section>
    </div>
  );
}

function EffectsPanel({ cursorPreset, onCursorPresetChange }: StudioOptionsPanelProps) {
  const preset = getPresetConfig(cursorPreset);
  const clickRingsEnabled = preset.settings.clickAnimationEnabled;
  return (
    <div className="studio-options-content">
      <section className="studio-option-section">
        <h2 className="studio-option-heading">Recording effects</h2>
        <div className="studio-effect-row">
          <div className="studio-effect-copy">
            <span className="studio-effect-title">Click rings</span>
            <span className="studio-effect-caption">Uses the existing cursor preset that includes click rings.</span>
          </div>
          <button
            type="button"
            role="switch"
            aria-label="Click rings"
            aria-checked={clickRingsEnabled}
            className="studio-switch"
            onClick={() => onCursorPresetChange(clickRingsEnabled ? "normal" : "tutorial")}
          />
        </div>
      </section>
      <div className="studio-locked-effect-list" aria-label="Unsupported effects">
        {["Padding", "Corner radius", "Drop shadow"].map((effect) => (
          <div key={effect} className="studio-locked-effect" aria-disabled="true">
            <LockIcon size={15} aria-hidden="true" />
            <span>{effect}</span>
            <span className="studio-locked-effect-reason">Not available with the Native Windows pipeline</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function ExportPanel({
  captureSettings, onCaptureSettingChange, captureProfile, sourceInfo, disabled,
}: StudioOptionsPanelProps) {
  const codecProbe = getCodecProbe();
  return (
    <div className="studio-options-content">
      <section className="studio-option-section">
        <h2 className="studio-option-heading">Export settings</h2>
        <div className="studio-export-fields">
          <label className="studio-field" htmlFor="studio-resolution">
            <span>Resolution</span>
            <select
              id="studio-resolution"
              value={captureSettings.resolution}
              disabled={disabled}
              onChange={(event) => onCaptureSettingChange("resolution", event.target.value as ResolutionSetting)}
            >
              <option value="source">Source resolution</option>
              {RESOLUTIONS.map((resolution) => {
                const availability = describeResolutionAvailability(resolution.id, sourceInfo);
                return (
                  <option key={resolution.id} value={resolution.id} disabled={!availability.available}>
                    {resolution.label}
                  </option>
                );
              })}
            </select>
          </label>

          <fieldset className="studio-field studio-framerate-field">
            <legend>Frame rate</legend>
            <div className="studio-framerate-segmented" role="group" aria-label="Frame rate">
              <button
                type="button"
                aria-pressed={captureSettings.frameRate === "auto"}
                disabled={disabled}
                className={captureSettings.frameRate === "auto" ? "is-selected" : ""}
                onClick={() => onCaptureSettingChange("frameRate", "auto")}
              >Auto</button>
              {FRAME_RATES.map((rate) => (
                <button
                  key={rate.id}
                  type="button"
                  aria-pressed={captureSettings.frameRate === rate.id}
                  disabled={disabled}
                  className={captureSettings.frameRate === rate.id ? "is-selected" : ""}
                  onClick={() => onCaptureSettingChange("frameRate", rate.id as FrameRateSetting)}
                >{rate.id}</button>
              ))}
            </div>
          </fieldset>

          <label className="studio-field" htmlFor="studio-format">
            <span>Format</span>
            <select
              id="studio-format"
              value={captureSettings.container}
              disabled={disabled}
              onChange={(event) => onCaptureSettingChange("container", event.target.value as ContainerId)}
            >
              {CONTAINERS.map((container) => (
                <option key={container.id} value={container.id} disabled={!isContainerSupported(container.id, codecProbe)}>
                  {getContainer(container.id).label}
                </option>
              ))}
            </select>
          </label>
        </div>
        <p className="studio-option-description">
          Output: {captureProfile.outputWidth} × {captureProfile.outputHeight} at {captureProfile.frameRate} FPS.
        </p>
      </section>
    </div>
  );
}
