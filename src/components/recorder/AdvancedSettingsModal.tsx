import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { ComputerScreenShareIcon, Camera01Icon, Wrench01Icon, DashboardSpeed01Icon, Chip02Icon, Layout01Icon, Settings02Icon } from "hugeicons-react";
import { cn } from "@/lib/utils";
import ZoomSettingsPanel from "./ZoomSettingsPanel";
import type { ZoomEngineConfig } from "@/zoom-engine";

type AdvancedSettingsModalProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  resolution: string;
  onResolutionChange: (v: string) => void;
  frameRate: string;
  onFrameRateChange: (v: string) => void;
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
  zoomConfig: ZoomEngineConfig;
  onZoomConfigChange: (config: ZoomEngineConfig) => void;
};

const sectionClass = "rounded-2xl border border-border/8 bg-secondary p-4 space-y-3";

const settingRowClass = "flex items-center justify-between gap-4";

const labelClass = "text-xs text-foreground/60";

const valueClass = "text-xs font-medium text-foreground/80";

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
  resolution,
  onResolutionChange,
  frameRate,
  onFrameRateChange,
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
            <Settings02Icon className="h-4 w-4 text-lime-400" />
            Settings
          </DialogTitle>
        </DialogHeader>

        <Tabs defaultValue="recording" className="px-6 pb-6">
          <TabsList className="w-full bg-secondary border border-border/8 rounded-2xl p-1 h-auto mb-4">
            {[
              { id: "recording", icon: ComputerScreenShareIcon, label: "Recording" },
              { id: "camera", icon: Camera01Icon, label: "Camera" },
              { id: "developer", icon: Wrench01Icon, label: "Developer" },
              { id: "zoom", icon: DashboardSpeed01Icon, label: "Zoom" },
            ].map(({ id, icon: Icon, label }) => (
              <TabsTrigger
                key={id}
                value={id}
                className="flex-1 h-8 rounded-xl text-xs gap-1.5 data-[state=active]:bg-white/10 data-[state=active]:text-foreground"
              >
                <Icon className="h-3.5 w-3.5" />
                {label}
              </TabsTrigger>
            ))}
          </TabsList>

          <TabsContent value="recording" className="space-y-3 mt-0">
            <div className={sectionClass}>
              <div className="flex items-center gap-2 text-[11px] uppercase tracking-[0.22em] text-foreground/40 mb-1">
                <ComputerScreenShareIcon className="h-3.5 w-3.5" />
                Capture Settings
              </div>
              <div className={settingRowClass}>
                <Label className={labelClass}>Resolution</Label>
              <Select value={resolution} onValueChange={onResolutionChange} disabled={isDisabled}>
                  <SelectTrigger className="h-8 w-28 text-xs bg-white/5 border-border/8 rounded-xl">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="720p">720p</SelectItem>
                    <SelectItem value="1080p">1080p</SelectItem>
                    <SelectItem value="4K">4K</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className={settingRowClass}>
                <Label className={labelClass}>Frame Rate</Label>
              <Select value={frameRate} onValueChange={onFrameRateChange} disabled={isDisabled}>
                  <SelectTrigger className="h-8 w-28 text-xs bg-white/5 border-border/8 rounded-xl">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="24">24 fps</SelectItem>
                    <SelectItem value="30">30 fps</SelectItem>
                    <SelectItem value="60">60 fps</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className={settingRowClass}>
                <span className={labelClass}>Output Format</span>
                <span className={valueClass}>WebM (VP9)</span>
              </div>
              <div className={settingRowClass}>
                <span className={labelClass}>Bitrate</span>
                <span className={valueClass}>{resolution === "4K" ? "16 Mbps" : "8 Mbps"}</span>
              </div>
              <div className={settingRowClass}>
                <span className={labelClass}>Audio Sample Rate</span>
                <span className={valueClass}>48 kHz</span>
              </div>
            </div>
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
                      onClick={() => onWebcamPositionChange(pos)}
                      title={layoutLabels[pos]}
                      className={cn(
                        "h-8 w-10 rounded-lg flex items-center justify-center transition-all border",
                        webcamPosition === pos
                          ? "bg-lime-500/20 text-lime-300 border-lime-500/30"
                          : "bg-white/5 text-foreground/40 border-border/8 hover:border-border/15 hover:text-foreground/60"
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
                  className="data-[state=checked]:bg-lime-500"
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
                  features.smartZoom ? "text-emerald-400" : "text-foreground/40"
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
                  features.cursorTelemetry ? "text-emerald-400" : "text-foreground/40"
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
                <span className={cn(valueClass, isNative ? "text-emerald-400" : "text-foreground/40")}>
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
