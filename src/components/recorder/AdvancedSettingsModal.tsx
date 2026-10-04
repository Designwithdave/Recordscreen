import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Camera01Icon, ComputerScreenShareIcon, Wrench01Icon, DashboardSpeed01Icon, Chip02Icon, Layout01Icon, Settings02Icon } from "hugeicons-react";
import { cn } from "@/lib/utils";
import CaptureSettingsPanel from "./CaptureSettingsPanel";
import ZoomSettingsPanel from "./ZoomSettingsPanel";
import type { ZoomSettings } from "@/lib/zoomSettings";
import type { CaptureSettingsPanelProps } from "./CaptureSettingsPanel";

type AdvancedSettingsModalProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Capture quality state and its setters — owned by the capture settings store. */
  captureSettings: CaptureSettingsPanelProps["settings"];
  onSettingChange: CaptureSettingsPanelProps["onSettingChange"];
  onApplyPreset: CaptureSettingsPanelProps["onApplyPreset"];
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
};

const sectionClass = "rounded-2xl border border-border/8 bg-secondary p-4 space-y-3";

const settingRowClass = "flex items-center justify-between gap-4";

const labelClass = "text-xs text-foreground/60";

const valueClass = "text-xs font-medium text-foreground/80";

/** Enabled-state accent for capability readouts. */
const ON_VALUE_CLASS = "text-emerald-500";
const OFF_VALUE_CLASS = "text-foreground/40";

const LayoutIcon = ({ type }: { type: "corner" | "side" | "pip" }) => {
  if (type === "corner") return (
    <svg viewBox="0 0 16 16" fill="none" className="h-4 w-4">
      <rect x="1" y="1" width="14" height="14" rx="2" stroke="currentColor" strokeWidth="1.2" />
      <circle cx="12.5" cy="12.5" r="2.5" fill="currentColor" />
    </svg>
  );
  if (type === "side") return (
    <svg viewBox="0 0 16 16" fill="none" className="h-4 w-4">
      <rect x="1" y="1" width="9" height="14" rx="1.5" stroke="currentColor" strokeWidth="1.2" />
      <rect x="11.5" y="1" width="3.5" height="14" rx="1" fill="currentColor" opacity="0.7" />
    </svg>
  );
  return (
    <svg viewBox="0 0 16 16" fill="none" className="h-4 w-4">
      <rect x="1" y="1" width="14" height="14" rx="2" stroke="currentColor" strokeWidth="1.2" />
      <rect x="8" y="8" width="6" height="4" rx="1" fill="currentColor" opacity="0.8" />
    </svg>
  );
};

export default function AdvancedSettingsModal({
  open,
  onOpenChange,
  captureSettings,
  onSettingChange,
  onApplyPreset,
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
}: AdvancedSettingsModalProps) {
  const layoutLabels = {
    corner: "Corner",
    side: "Side",
    pip: "PiP",
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="max-w-lg border-border/10 bg-background/95 backdrop-blur-xl rounded-3xl p-0 gap-0"
        showClose
      >
        <DialogHeader className="px-6 pt-6 pb-2">
          <DialogTitle className="flex items-center gap-2 text-base">
            <Settings02Icon className="h-4 w-4 text-primary" />
            Settings
          </DialogTitle>
        </DialogHeader>

<Tabs defaultValue="recording" className="px-6 pb-6">
          <TabsList className="w-full bg-secondary border border-border/8 rounded-2xl p-1 h-auto mb-4">
            {[
              { id: "recording", icon: ComputerScreenShareIcon, label: "Recording" },
              { id: "camera",    icon: Camera01Icon,           label: "Camera" },
              { id: "developer", icon: Wrench01Icon,            label: "Developer" },
              { id: "zoom",      icon: DashboardSpeed01Icon,     label: "Zoom"      },
            ].map(({ id, icon: Icon, label }) => (
              <TabsTrigger
                key={id}
                value={id}
                className="flex-1 h-8 rounded-xl text-xs gap-1.5 data-[state=active]:bg-background data-[state=active]:text-foreground data-[state=active]:shadow-[var(--shadow-sm)]"
              >
                <Icon className="h-3.5 w-3.5" />
                {label}
              </TabsTrigger>
            ))}
          </TabsList>

          <TabsContent value="recording" className="mt-0">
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
            />
          </TabsContent>

          <TabsContent value="camera" className="space-y-3 mt-0">
            <div className={sectionClass}>
              <div className="flex items-center gap-2 text-[11px] uppercase tracking-[0.22em] text-foreground/40 mb-1">
                <Camera01Icon className="h-3.5 w-3.5" />
                Camera Layout
              </div>
              <div className={settingRowClass}>
                <Label className={labelClass}>Webcam Position</Label>
                <div className="flex gap-1">
                  {(["corner", "side", "pip"] as const).map((pos) => (
                    <button
                      key={pos}
                      type="button"
                      role="radio"
                      aria-checked={webcamPosition === pos}
                      aria-label={layoutLabels[pos]}
                      onClick={() => onWebcamPositionChange(pos)}
                      title={layoutLabels[pos]}
                      className={cn(
                        "h-8 w-10 rounded-lg flex items-center justify-center transition-colors border",
                        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background",
                        webcamPosition === pos
                          ? "bg-primary/10 text-foreground border-primary/30"
                          : "bg-background/40 text-foreground/40 border-border/8 hover:border-border/15 hover:text-foreground/60"
                      )}
                    >
                      <LayoutIcon type={pos} />
                    </button>
                  ))}
                </div>
              </div>
            </div>
            <div className={sectionClass}>
              <div className="flex items-center gap-2 text-[11px] uppercase tracking-[0.22em] text-foreground/40 mb-1">
                <DashboardSpeed01Icon className="h-3.5 w-3.5" />
                Effects
              </div>
              <div className={settingRowClass}>
                <Label className={labelClass}>Background Blur</Label>
                <Switch
                  checked={backgroundBlur}
                  onCheckedChange={onBlurToggle}
                  className="data-[state=checked]:bg-primary"
                  disabled={isDisabled}
                />
              </div>
            </div>
          </TabsContent>

          <TabsContent value="zoom" className="space-y-3 mt-0">
            <ZoomSettingsPanel config={zoomConfig} onChange={onZoomConfigChange} />
          </TabsContent>

          <TabsContent value="developer" className="space-y-3 mt-0">
            <div className={sectionClass}>
              <div className="flex items-center gap-2 text-[11px] uppercase tracking-[0.22em] text-foreground/40 mb-1">
                <Wrench01Icon className="h-3.5 w-3.5" />
                Advanced Features
              </div>
              <div className={settingRowClass}>
                <span className={labelClass}>Capture Mode</span>
                <span className={valueClass}>
                  {captureMode
                    ? isNative
                      ? "Native Windows (Electron)"
                      : "Browser Fallback"
                    : "Not active"}
                </span>
              </div>
              <div className={settingRowClass}>
                <span className={labelClass}>Smart Zoom</span>
                <span className={cn(
                  valueClass,
                  features.smartZoom ? ON_VALUE_CLASS : OFF_VALUE_CLASS
                )}>
                  {features.smartZoom
                    ? "Enabled (native telemetry)"
                    : "Disabled — requires Electron"}
                </span>
              </div>
              <div className={settingRowClass}>
                <span className={labelClass}>Cursor Telemetry</span>
                <span className={cn(
                  valueClass,
                  features.cursorTelemetry ? ON_VALUE_CLASS : OFF_VALUE_CLASS
                )}>
                  {features.cursorTelemetry
                    ? `${liveSampleCount.toLocaleString()} samples @ 120Hz`
                    : "DOM events only"}
                </span>
              </div>
              <div className={settingRowClass}>
                <span className={labelClass}>Background Blur Engine</span>
                <span className={valueClass}>
                  {backgroundBlur ? "MediaPipe (active)" : "MediaPipe (idle)"}
                </span>
              </div>
            </div>
            <div className={sectionClass}>
              <div className="flex items-center gap-2 text-[11px] uppercase tracking-[0.22em] text-foreground/40 mb-1">
                <Chip02Icon className="h-3.5 w-3.5" />
                Platform
              </div>
              <div className={settingRowClass}>
                <span className={labelClass}>Platform</span>
                <span className={valueClass}>{isNative ? "Windows (Native)" : "Browser"}</span>
              </div>
              <div className={settingRowClass}>
                <span className={labelClass}>Electron</span>
                <span className={valueClass}>{isNative ? "Yes" : "No — browser only"}</span>
              </div>
              <div className={settingRowClass}>
                <span className={labelClass}>120Hz Cursor</span>
                <span className={cn(valueClass, isNative ? ON_VALUE_CLASS : OFF_VALUE_CLASS)}>
                  {isNative ? "Available" : "Unavailable"}
                </span>
              </div>
            </div>
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}
