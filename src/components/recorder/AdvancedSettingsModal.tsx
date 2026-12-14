import * as React from "react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Camera01Icon,
  CodeIcon,
  ComputerScreenShareIcon,
  Settings01Icon,
  ZoomInAreaIcon,
  Cancel01Icon,
  ArrowReloadHorizontalIcon,
  Copy01Icon,
} from "hugeicons-react";
import { cn } from "@/lib/utils";
import CaptureSettingsPanel from "./CaptureSettingsPanel";
import ZoomSettingsPanel from "./ZoomSettingsPanel";
import type { ZoomPresetId, ZoomSettings } from "@/lib/zoomSettings";
import { DEFAULT_ZOOM_SETTINGS } from "@/lib/zoomSettings";
import type { CaptureSettingsPanelProps } from "./CaptureSettingsPanel";
import "./settings-modal.css";

type SettingsTab = "recording" | "camera" | "zoom" | "developer";

type AdvancedSettingsModalProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Capture quality state and its setters — owned by the capture settings store. */
  captureSettings: CaptureSettingsPanelProps["settings"];
  onSettingChange: CaptureSettingsPanelProps["onSettingChange"];
  onApplyPreset: CaptureSettingsPanelProps["onApplyPreset"];
  onResetCaptureSettings: () => void;
  captureProfile: CaptureSettingsPanelProps["captureProfile"];
  sourceInfo: CaptureSettingsPanelProps["sourceInfo"];
  webcamPosition: "corner" | "side" | "pip";
  onWebcamPositionChange: (v: "corner" | "side" | "pip") => void;
  backgroundBlur: boolean;
  onBlurToggle: (enabled: boolean) => void;
  isNative: boolean;
  features: {
    smartZoom: boolean;
    cursorTelemetry: boolean;
  };
  liveSampleCount: number;
  captureMode: string | undefined;
  isDisabled?: boolean;
  zoomConfig: ZoomSettings;
  onZoomConfigChange: (config: ZoomSettings) => void;
  onZoomPresetChange: (preset: ZoomPresetId) => void;
};

const sectionClass = "settings-info-card";
const settingRowClass = "settings-info-row";
const labelClass = "settings-label";
const valueClass = "settings-value";
const ON_VALUE_CLASS = "settings-value-on";
const OFF_VALUE_CLASS = "settings-value-off";

const CAMERA_LAYOUTS = [
  { id: "corner", label: "Corner", description: "Small bubble over your video" },
  { id: "side", label: "Side by side", description: "Camera beside your screen" },
  { id: "pip", label: "Inset frame", description: "Camera in a framed inset" },
] as const;

function CameraLayoutPreview({ layout }: { layout: "corner" | "side" | "pip" }) {
  return (
    <span className={cn("settings-camera-preview", `is-${layout}`)} aria-hidden="true">
      <span className="settings-camera-preview-lines">
        <i />
        <i />
      </span>
      <span className="settings-camera-preview-camera" />
    </span>
  );
}

/** Settings modal for the capture, camera, zoom and diagnostic controls already supported by ScreenRec. */
export default function AdvancedSettingsModal({
  open,
  onOpenChange,
  captureSettings,
  onSettingChange,
  onApplyPreset,
  onResetCaptureSettings,
  captureProfile,
  sourceInfo,
  webcamPosition,
  onWebcamPositionChange,
  backgroundBlur,
  onBlurToggle,
  isNative,
  features,
  liveSampleCount,
  captureMode,
  isDisabled = false,
  zoomConfig,
  onZoomConfigChange,
  onZoomPresetChange,
}: AdvancedSettingsModalProps) {
  const [activeTab, setActiveTab] = React.useState<SettingsTab>("recording");
  const [copyStatus, setCopyStatus] = React.useState("");

  const resetToDefaults = () => {
    if (activeTab === "recording") {
      onResetCaptureSettings();
    } else if (activeTab === "camera") {
      onWebcamPositionChange("corner");
      onBlurToggle(false);
    } else if (activeTab === "zoom") {
      onZoomPresetChange("balanced");
      onZoomConfigChange({ ...DEFAULT_ZOOM_SETTINGS });
    }
  };

  const copyDiagnostics = async () => {
    const lines = [
      `Capture mode: ${captureMode ? (isNative ? "Native Windows (Electron)" : "Browser fallback") : "Not active"}`,
      `Platform: ${isNative ? "Windows (Native)" : "Browser"}`,
      `Electron: ${isNative ? "Yes" : "No"}`,
      `Smart Zoom: ${features.smartZoom ? "Enabled" : "Disabled"}`,
      `Cursor telemetry: ${features.cursorTelemetry ? `${liveSampleCount} samples @ 120 Hz` : "DOM events only"}`,
      `Blur engine: MediaPipe ${backgroundBlur ? "active" : "idle"}`,
      `Output: ${captureProfile.outputWidth}x${captureProfile.outputHeight} at ${captureProfile.frameRate} fps`,
      `Video bitrate: ${captureProfile.videoBitrate}`,
      `Audio bitrate: ${captureProfile.audioBitrate}`,
      `Format: ${captureProfile.container}`,
      `User agent: ${navigator.userAgent}`,
    ];

    try {
      await navigator.clipboard.writeText(lines.join("\n"));
      setCopyStatus("Details copied to clipboard.");
    } catch {
      setCopyStatus("Could not access the clipboard. Select and copy the details manually.");
    }
  };

  const footerNote: Record<SettingsTab, string> = {
    recording: "Recording changes apply to your next capture.",
    camera: "Camera changes show in the preview right away.",
    zoom: "Smart Zoom applies to your next recording.",
    developer: "Include these details when you report a bug.",
  };

  const settingTabs = [
    { id: "recording" as const, icon: ComputerScreenShareIcon, label: "Recording" },
    { id: "camera" as const, icon: Camera01Icon, label: "Camera" },
    { id: "zoom" as const, icon: ZoomInAreaIcon, label: "Zoom" },
    { id: "developer" as const, icon: CodeIcon, label: "Developer" },
  ];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="screenrec-settings-dialog"
        overlayClassName="screenrec-settings-overlay"
        showClose={false}
      >
        <div className="settings-modal-shell">
          <DialogHeader className="settings-modal-header">
            <DialogTitle className="settings-modal-title">
              <Settings01Icon className="settings-title-icon" aria-hidden="true" />
              Settings
            </DialogTitle>
            <button
              type="button"
              className="settings-close-button"
              aria-label="Close settings"
              onClick={() => onOpenChange(false)}
            >
              <Cancel01Icon aria-hidden="true" />
            </button>
          </DialogHeader>

          <Tabs
            value={activeTab}
            onValueChange={(value) => setActiveTab(value as SettingsTab)}
            orientation="vertical"
            className="settings-modal-body"
          >
            <TabsList
              className="settings-modal-nav"
              aria-label="Settings categories"
              onKeyDown={(event) => {
                const selectedIndex = settingTabs.findIndex((tab) => tab.id === activeTab);
                let nextIndex = selectedIndex;
                if (event.key === "ArrowDown") nextIndex = (selectedIndex + 1) % settingTabs.length;
                else if (event.key === "ArrowUp") nextIndex = (selectedIndex - 1 + settingTabs.length) % settingTabs.length;
                else if (event.key === "Home") nextIndex = 0;
                else if (event.key === "End") nextIndex = settingTabs.length - 1;
                else return;

                event.preventDefault();
                setActiveTab(settingTabs[nextIndex].id);
                event.currentTarget.querySelectorAll<HTMLButtonElement>("[role=tab]")[nextIndex]?.focus();
              }}
            >
              {settingTabs.map(({ id, icon: Icon, label }) => (
                <TabsTrigger key={id} value={id} className="settings-nav-item">
                  <Icon aria-hidden="true" />
                  <span>{label}</span>
                </TabsTrigger>
              ))}
            </TabsList>

            <main className="settings-modal-main">
              <TabsContent value="recording" className="settings-tab-content">
                <div className="settings-page-heading">
                  <h2>Quality preset</h2>
                  <p>Pick a starting point. Fine-tune it under Advanced.</p>
                </div>
                <CaptureSettingsPanel
                  settings={captureSettings}
                  onSettingChange={onSettingChange}
                  onApplyPreset={onApplyPreset}
                  captureProfile={captureProfile}
                  sourceInfo={sourceInfo}
                  disabled={isDisabled}
                  disabledReason={
                    isDisabled
                      ? "Capture settings lock once a recording starts — stop it to change them."
                      : undefined
                  }
                  className="settings-capture-settings"
                />
              </TabsContent>

              <TabsContent value="camera" className="settings-tab-content">
                <div className="settings-page-heading">
                  <h2>Webcam position</h2>
                  <p>Where your camera sits in the recording.</p>
                </div>
                <div className="settings-camera-grid" role="group" aria-label="Webcam position">
                  {CAMERA_LAYOUTS.map((layout) => (
                    <button
                      key={layout.id}
                      type="button"
                      aria-pressed={webcamPosition === layout.id}
                      onClick={() => onWebcamPositionChange(layout.id)}
                      className={cn(
                        "settings-camera-option",
                        webcamPosition === layout.id && "is-selected"
                      )}
                    >
                      <CameraLayoutPreview layout={layout.id} />
                      <span className="settings-camera-option-title">{layout.label}</span>
                      <span className="settings-camera-option-description">{layout.description}</span>
                    </button>
                  ))}
                </div>
                <section className="settings-effects-section" aria-labelledby="settings-effects-heading">
                  <h3 id="settings-effects-heading">Effects</h3>
                  <div className="settings-blur-row">
                    <div>
                      <Label className="settings-blur-title">Background blur</Label>
                      <p>Softens what’s behind you on camera</p>
                    </div>
                    <Switch
                      checked={backgroundBlur}
                      onCheckedChange={onBlurToggle}
                      aria-label="Background blur"
                      disabled={isDisabled}
                      className="settings-switch"
                    />
                  </div>
                </section>
              </TabsContent>

              <TabsContent value="zoom" className="settings-tab-content">
                <div className="settings-page-heading">
                  <h2>Smart zoom</h2>
                  <p>Every zoom eases back to full screen when it ends.</p>
                </div>
                <ZoomSettingsPanel config={zoomConfig} onChange={onZoomConfigChange} />
              </TabsContent>

              <TabsContent value="developer" className="settings-tab-content">
                <div className="settings-page-heading">
                  <h2>Diagnostics</h2>
                  <p>Read-only details about how ScreenRec is capturing on this machine.</p>
                </div>
                <section className={sectionClass}>
                  <h3 className="settings-card-kicker">Advanced features</h3>
                  <div className={settingRowClass}>
                    <span className={labelClass}>Capture mode</span>
                    <span className={valueClass}>
                      {captureMode
                        ? isNative
                          ? "Native Windows (Electron)"
                          : "Browser fallback"
                        : "Not active"}
                    </span>
                  </div>
                  <div className={settingRowClass}>
                    <span className={labelClass}>Smart Zoom</span>
                    <span className={cn(valueClass, features.smartZoom ? ON_VALUE_CLASS : OFF_VALUE_CLASS)}>
                      {features.smartZoom ? "Native telemetry · Enabled" : "Disabled · requires Electron"}
                    </span>
                  </div>
                  <div className={settingRowClass}>
                    <span className={labelClass}>Cursor telemetry</span>
                    <span className={valueClass}>
                      {features.cursorTelemetry
                        ? `${liveSampleCount.toLocaleString()} samples @ 120 Hz`
                        : "DOM events only"}
                    </span>
                  </div>
                  <div className={settingRowClass}>
                    <span className={labelClass}>Background blur engine</span>
                    <span className={valueClass}>{backgroundBlur ? "MediaPipe · active" : "MediaPipe · idle"}</span>
                  </div>
                </section>
                <section className={sectionClass}>
                  <h3 className="settings-card-kicker">Platform</h3>
                  <div className={settingRowClass}>
                    <span className={labelClass}>Platform</span>
                    <span className={valueClass}>{isNative ? "Windows (Native)" : "Browser"}</span>
                  </div>
                  <div className={settingRowClass}>
                    <span className={labelClass}>Electron</span>
                    <span className={valueClass}>{isNative ? "Yes" : "No · browser only"}</span>
                  </div>
                  <div className={settingRowClass}>
                    <span className={labelClass}>120 Hz cursor</span>
                    <span className={cn(valueClass, isNative ? ON_VALUE_CLASS : OFF_VALUE_CLASS)}>
                      {isNative ? "Available" : "Unavailable"}
                    </span>
                  </div>
                  <div className="settings-copy-details-row">
                    <button type="button" className="settings-copy-details-button" onClick={() => void copyDiagnostics()}>
                      <Copy01Icon aria-hidden="true" />
                      Copy details
                    </button>
                    <span role="status" aria-live="polite">{copyStatus}</span>
                  </div>
                </section>
              </TabsContent>
            </main>
          </Tabs>

          <footer className="settings-modal-footer">
            <p>{footerNote[activeTab]}</p>
            <div className="settings-footer-actions">
              <button
                type="button"
                className="settings-reset-button"
                onClick={resetToDefaults}
                disabled={isDisabled || activeTab === "developer"}
              >
                <ArrowReloadHorizontalIcon aria-hidden="true" />
                Reset
              </button>
              <button
                type="button"
                className="settings-done-button"
                onClick={() => onOpenChange(false)}
              >
                Done
              </button>
            </div>
          </footer>
        </div>
      </DialogContent>
    </Dialog>
  );
}
