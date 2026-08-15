import React from "react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Label } from "@/components/ui/label";
import { ComputerScreenShareIcon, Settings02Icon } from "hugeicons-react";
import { cn } from "@/lib/utils";

interface QuickSettingsProps {
  resolution: string;
  onResolutionChange: (value: string) => void;
  frameRate: string;
  onFrameRateChange: (value: string) => void;
  webcamPosition: "corner" | "side" | "pip";
  onWebcamPositionChange: (value: "corner" | "side" | "pip") => void;
  /** Locks interactive settings while recording is active. */
  disabled?: boolean;
}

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

const layoutLabels = {
  corner: "Corner",
  side: "Side",
  pip: "PiP",
};

const QuickSettings = ({
  resolution,
  onResolutionChange,
  frameRate,
  onFrameRateChange,
  webcamPosition,
  onWebcamPositionChange,
  disabled = false,
}: QuickSettingsProps) => {
  return (
    <div
      className={cn(
        "rounded-2xl overflow-hidden backdrop-blur-sm transition-[background-color,border-color,box-shadow,opacity] duration-300 ease-out",
        disabled && "pointer-events-none opacity-50 saturate-50"
      )}
      style={{
        background: "linear-gradient(145deg, rgba(28,24,56,0.97) 0%, rgba(20,16,44,0.98) 50%, rgba(14,11,32,1) 100%)",
        border: "1px solid rgba(139,92,246,0.18)",
        boxShadow: "0 20px 48px rgba(0,0,0,0.4), 0 0 0 1px rgba(255,255,255,0.02), inset 0 1px 0 rgba(255,255,255,0.06)",
      }}
    >
      <div
        className="px-4 py-3 flex items-center gap-2"
        style={{
          borderBottom: "1px solid rgba(255,255,255,0.06)",
          background: "linear-gradient(90deg, rgba(139,92,246,0.06), transparent)",
        }}
      >
        <Settings02Icon className="h-3.5 w-3.5 text-muted-foreground/60" />
        <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground/70">Quick Settings</p>
      </div>

      <div className="p-4 grid grid-cols-3 gap-4">
        {disabled && (
          <div className="col-span-3 flex items-center justify-between rounded-xl border border-border/8 bg-secondary px-3 py-2 text-xs text-foreground/55">
            <span>Layout and capture settings are frozen during recording</span>
            <span className="font-medium text-red-300/80">Locked</span>
          </div>
        )}

        {/* Resolution */}
        <div className="space-y-1.5">
          <Label className="text-[11px] uppercase tracking-wider text-muted-foreground">Resolution</Label>
          <Select value={resolution} onValueChange={onResolutionChange}>
            <SelectTrigger className="h-8 text-xs bg-secondary/40 border-border/40 hover:border-border">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="720p">720p</SelectItem>
              <SelectItem value="1080p">1080p</SelectItem>
              <SelectItem value="4k">4K</SelectItem>
            </SelectContent>
          </Select>
        </div>

        {/* Frame rate */}
        <div className="space-y-1.5">
          <Label className="text-[11px] uppercase tracking-wider text-muted-foreground">Frame Rate</Label>
          <Select value={frameRate} onValueChange={onFrameRateChange}>
            <SelectTrigger className="h-8 text-xs bg-secondary/40 border-border/40 hover:border-border">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="30">30 fps</SelectItem>
              <SelectItem value="60">60 fps</SelectItem>
            </SelectContent>
          </Select>
        </div>

        {/* Webcam Layout */}
        <div className="space-y-1.5">
          <Label className="text-[11px] uppercase tracking-wider text-muted-foreground">Layout</Label>
          <div className="flex gap-1">
            {(["corner", "side", "pip"] as const).map((pos) => (
              <button
                key={pos}
                onClick={() => onWebcamPositionChange(pos)}
                title={layoutLabels[pos]}
                className={cn(
                  "flex-1 h-8 rounded-lg flex items-center justify-center transition-[color,background-color,border-color,box-shadow,transform] duration-150 ease-out border active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1",
                  webcamPosition === pos
                    ? "bg-primary text-primary-foreground border-primary/50 shadow-sm shadow-primary/20"
                    : "bg-secondary/40 text-muted-foreground border-border/40 hover:border-border hover:text-foreground"
                )}
              >
                <LayoutIcon type={pos} />
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};

export default QuickSettings;
