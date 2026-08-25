import { Slider } from "@/components/ui/slider";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import type { CameraTrackingMode } from "@/features/editor/camera/cameraMotionTypes";
import {
  Camera01Icon,
  ZoomInAreaIcon,
  Chip02Icon,
  RotateLeft01Icon,
} from "../editorIcons";
import SidebarSection from "../SidebarSection";
import type { CameraTabProps } from "./types";

const TRACKING_MODES = ["smart-focus", "follow", "action-focus"] as const;

export default function CameraTab({
  sections,
  motionEnabled,
  onMotionEnabledChange,
  trackingMode,
  onTrackingModeChange,
  zoomAmount,
  onZoomAmountChange,
  followSpeed,
  onFollowSpeedChange,
  clickZoomStrength,
  onClickZoomStrengthChange,
  clickAnimDuration,
  onClickAnimDurationChange,
  safeZoneWidth,
  onSafeZoneWidthChange,
  safeZoneHeight,
  onSafeZoneHeightChange,
  smoothing,
  onSmoothingChange,
  onReset,
}: CameraTabProps) {
  const { shouldShowSection, isSectionExpanded, toggleSection } = sections;

  return (
    <>
      {shouldShowSection("tracking", ["camera motion", "auto focus", "tracking mode", "smart focus", "follow mode", "action focus", "cursor tracking"]) && (
      <SidebarSection
        sectionId="camera-tracking"
        expanded={isSectionExpanded("camera-tracking")}
        onToggle={toggleSection}
        icon={<Camera01Icon className="h-4 w-4 text-lime-400" />}
        title="Camera Motion"
        description="Auto-focus camera follows cursor movement"
      >
        <div className="flex items-center justify-between">
          <div>
            <Label className={cn("text-[11px]", "text-black/50 dark:text-foreground/58")}>Enable Auto Focus</Label>
            <p className={cn("text-[10px] mt-0.5", "text-black/30 dark:text-foreground/45")}>Automatically track cursor with camera.</p>
          </div>
          <Switch checked={motionEnabled} onCheckedChange={onMotionEnabledChange} className="scale-90" />
        </div>
        <div className="space-y-1.5 pt-1">
          <Label className={cn("text-[11px]", "text-black/50 dark:text-foreground/58")}>Tracking Mode</Label>
          <div className="flex gap-1">
            {TRACKING_MODES.map((mode) => (
              <button
                key={mode}
                onClick={() => onTrackingModeChange(mode)}
                className={cn(
                  "flex-1 rounded-lg px-2 py-1.5 text-[10px] font-medium transition-colors",
                  trackingMode === mode
                    ? "bg-primary/20 text-primary"
                    : "bg-secondary text-black/50 hover:text-black/80 dark:bg-secondary dark:text-foreground/50 dark:hover:text-foreground/80"
                )}
              >
                {mode === "smart-focus" ? "Smart" : mode === "follow" ? "Follow" : "Action"}
              </button>
            ))}
          </div>
        </div>
      </SidebarSection>
      )}
      {shouldShowSection("zoom", ["zoom amount", "zoom strength", "camera zoom"]) && (
      <SidebarSection
        sectionId="camera-zoom"
        expanded={isSectionExpanded("camera-zoom")}
        onToggle={toggleSection}
        icon={<ZoomInAreaIcon className="h-4 w-4 text-sky-400" />}
        title="Zoom"
        description="Configure camera zoom behavior"
      >
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <span className={cn("text-[11px]", "text-black/50 dark:text-foreground/58")}>Zoom Amount</span>
            <span className={cn("font-medium tabular-nums text-[11px]", "text-black/70 dark:text-foreground/80")}>{zoomAmount[0]?.toFixed(1)}x</span>
          </div>
          <Slider
            value={zoomAmount}
            onValueChange={onZoomAmountChange}
            min={1.0}
            max={4.0}
            step={0.1}
            fillVariant="cool"
            tickCount={5}
          />
        </div>
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <span className={cn("text-[11px]", "text-black/50 dark:text-foreground/58")}>Follow Speed</span>
            <span className={cn("font-medium tabular-nums text-[11px]", "text-black/70 dark:text-foreground/80")}>{followSpeed[0]?.toFixed(2)}</span>
          </div>
          <Slider
            value={followSpeed}
            onValueChange={onFollowSpeedChange}
            min={0.01}
            max={0.30}
            step={0.01}
            fillVariant="cool"
            tickCount={5}
          />
        </div>
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <span className={cn("text-[11px]", "text-black/50 dark:text-foreground/58")}>Click Zoom Strength</span>
            <span className={cn("font-medium tabular-nums text-[11px]", "text-black/70 dark:text-foreground/80")}>{clickZoomStrength[0]?.toFixed(1)}x</span>
          </div>
          <Slider
            value={clickZoomStrength}
            onValueChange={onClickZoomStrengthChange}
            min={1.0}
            max={4.0}
            step={0.1}
            fillVariant="warm"
            tickCount={5}
          />
        </div>
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <span className={cn("text-[11px]", "text-black/50 dark:text-foreground/58")}>Click Duration</span>
            <span className={cn("font-medium tabular-nums text-[11px]", "text-black/70 dark:text-foreground/80")}>{clickAnimDuration[0]}ms</span>
          </div>
          <Slider
            value={clickAnimDuration}
            onValueChange={onClickAnimDurationChange}
            min={100}
            max={800}
            step={10}
            fillVariant="warm"
            tickCount={5}
          />
        </div>
      </SidebarSection>
      )}
      {shouldShowSection("advanced", ["safe zone", "smoothing", "advanced camera"]) && (
      <SidebarSection
        sectionId="camera-advanced"
        expanded={isSectionExpanded("camera-advanced")}
        onToggle={toggleSection}
        icon={<Chip02Icon className="h-4 w-4 text-blue-400" />}
        title="Advanced"
        description="Fine-tune camera behavior"
      >
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <span className={cn("text-[11px]", "text-black/50 dark:text-foreground/58")}>Safe Zone Width</span>
            <span className={cn("font-medium tabular-nums text-[11px]", "text-black/70 dark:text-foreground/80")}>{safeZoneWidth[0]}px</span>
          </div>
          <Slider
            value={safeZoneWidth}
            onValueChange={onSafeZoneWidthChange}
            min={100}
            max={800}
            step={10}
            fillVariant="cool"
            tickCount={5}
          />
        </div>
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <span className={cn("text-[11px]", "text-black/50 dark:text-foreground/58")}>Safe Zone Height</span>
            <span className={cn("font-medium tabular-nums text-[11px]", "text-black/70 dark:text-foreground/80")}>{safeZoneHeight[0]}px</span>
          </div>
          <Slider
            value={safeZoneHeight}
            onValueChange={onSafeZoneHeightChange}
            min={100}
            max={600}
            step={10}
            fillVariant="cool"
            tickCount={5}
          />
        </div>
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <span className={cn("text-[11px]", "text-black/50 dark:text-foreground/58")}>Smoothing</span>
            <span className={cn("font-medium tabular-nums text-[11px]", "text-black/70 dark:text-foreground/80")}>{smoothing[0]?.toFixed(2)}</span>
          </div>
          <Slider
            value={smoothing}
            onValueChange={onSmoothingChange}
            min={0.01}
            max={0.30}
            step={0.01}
            fillVariant="cool"
            tickCount={5}
          />
        </div>
        <Button
          variant="ghost"
          size="sm"
          className="w-full mt-2 h-7 rounded-xl text-[10px]"
          onClick={onReset}
        >
          <RotateLeft01Icon className="h-3 w-3 mr-1" />
          Reset Settings
        </Button>
      </SidebarSection>
      )}
    </>
  );
}
