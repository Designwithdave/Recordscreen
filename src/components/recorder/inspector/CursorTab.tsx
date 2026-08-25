import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { clamp } from "@/lib/timeUtils";
import { getCursorPack } from "@/lib/cursorPack";
import {
  CursorPointer01Icon,
  Film01Icon,
  ZoomInAreaIcon,
  LockIcon,
} from "../editorIcons";
import SidebarSection from "../SidebarSection";
import type { CursorTabProps, CursorZoomProfile } from "./types";

export const ZOOM_PROFILES: CursorZoomProfile[] = [
  { label: "Subtle", click: 1.35, idle: 1.05, hold: 1.6 },
  { label: "Focus", click: 1.85, idle: 1.12, hold: 2.2 },
  { label: "Dramatic", click: 2.35, idle: 1.2, hold: 2.8 },
];

export default function CursorTab({
  sections,
  isBrowserFallback,
  cursorSourceMode,
  cursorPackId,
  showCursor,
  onShowCursorChange,
  cursorScale,
  onCursorScaleChange,
  cursorShadowEnabled,
  onCursorShadowEnabledChange,
  cursorSpotlightEnabled,
  onCursorSpotlightEnabledChange,
  cursorClickAnimationEnabled,
  onCursorClickAnimationEnabledChange,
  cursorSmoothMotionEnabled,
  onCursorSmoothMotionEnabledChange,
  smoothCursor,
  onSmoothCursorChange,
  cursorSmoothingStrength,
  onCursorSmoothingStrengthChange,
  autoZoom,
  onAutoZoomChange,
  followCursorZoom,
  onFollowCursorZoomChange,
  zoomProfiles = ZOOM_PROFILES,
  onZoomProfileSelect,
  clickZoomStrength,
  onClickZoomStrengthChange,
  hoverZoomStrength,
  onHoverZoomStrengthChange,
  clickZoomHold,
  onClickZoomHoldChange,
  cursorSmoothingAlgorithm,
  onCursorSmoothingAlgorithmChange,
  cursorMaxLagPixels,
  onCursorMaxLagPixelsChange,
  cursorVelocityAwareness,
  onCursorVelocityAwarenessChange,
  cursorShowTrail,
  onCursorShowTrailChange,
}: CursorTabProps) {
  const { shouldShowSection, isSectionExpanded, toggleSection } = sections;

  return (
    <>
      {shouldShowSection("pointer", ["cursor", "pointer", "overlay cursor", "cursor size", "highlight clicks", "click pulse", "replace the os cursor", "cursor magnification"]) && (
      <SidebarSection
        sectionId="cursor-pointer"
        expanded={isSectionExpanded("cursor-pointer")}
        onToggle={toggleSection}
        icon={<CursorPointer01Icon className="h-4 w-4 text-amber-400" />}
        title="Pointer"
        description="Style the cursor overlay and click treatment"
      >
        {isBrowserFallback && (
          <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-[11px] text-amber-400/90">
            Cursor magnification is only available in native capture mode.
          </div>
        )}
        {cursorSourceMode === "theme" && cursorPackId && (
          <div className="rounded-xl border border-lime-500/30 bg-lime-500/10 p-3 text-[11px]">
            <p className="text-lime-400/80 font-medium">Recorded With</p>
            <p className="text-lime-400/60 mt-0.5">
              {(() => {
                const pack = getCursorPack(cursorPackId);
                return pack ? pack.name : cursorPackId;
              })()}
            </p>
            <p className="text-foreground/30 mt-0.5 text-[10px]">
              Cursor theme applied. You can change it below.
            </p>
          </div>
        )}
        <div className="flex items-center justify-between">
          <div>
            <Label className={cn("text-[11px]", "text-black/50 dark:text-foreground/58")}>Show Cursor</Label>
            <p className={cn("text-[10px] mt-0.5", "text-black/30 dark:text-foreground/45")}>Display the cursor in exported video.</p>
          </div>
          <Switch checked={showCursor} onCheckedChange={onShowCursorChange} className="scale-90" />
        </div>
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <span className={cn("text-[11px]", "text-black/50 dark:text-foreground/58")}>Cursor Size</span>
            <span className={cn("font-medium tabular-nums text-[11px]", "text-black/70 dark:text-foreground/80")}>{Math.round((cursorScale[0] ?? 1) * 100)}%</span>
          </div>
          <Slider
            value={cursorScale}
            onValueChange={onCursorScaleChange}
            min={1}
            max={3}
            step={0.1}
            fillVariant="warm"
            tickCount={5}
          />
          <div className="flex justify-between text-[10px] text-foreground/40 px-0.5">
            <span>100%</span>
            <span>150%</span>
            <span>200%</span>
            <span>250%</span>
            <span>300%</span>
          </div>
        </div>
        <div className="space-y-2 pt-1">
          <div className="flex items-center justify-between">
            <div>
              <Label className={cn("text-[11px]", "text-black/50 dark:text-foreground/58")}>Shadow</Label>
              <p className={cn("text-[10px] mt-0.5", "text-black/30 dark:text-foreground/45")}>Soft shadow behind cursor.</p>
            </div>
            <Switch checked={cursorShadowEnabled} onCheckedChange={onCursorShadowEnabledChange} className="scale-90" />
          </div>
          <div className="flex items-center justify-between">
            <div>
              <Label className={cn("text-[11px]", "text-black/50 dark:text-foreground/58")}>Spotlight</Label>
              <p className={cn("text-[10px] mt-0.5", "text-black/30 dark:text-foreground/45")}>Glow behind cursor for visibility.</p>
            </div>
            <Switch checked={cursorSpotlightEnabled} onCheckedChange={onCursorSpotlightEnabledChange} className="scale-90" />
          </div>
          <div className="flex items-center justify-between">
            <div>
              <Label className={cn("text-[11px]", "text-black/50 dark:text-foreground/58")}>Click Animation</Label>
              <p className={cn("text-[10px] mt-0.5", "text-black/30 dark:text-foreground/45")}>Ripple effect on click.</p>
            </div>
            <Switch checked={cursorClickAnimationEnabled} onCheckedChange={onCursorClickAnimationEnabledChange} className="scale-90" />
          </div>
          <div className="flex items-center justify-between">
            <div>
              <Label className={cn("text-[11px]", "text-black/50 dark:text-foreground/58")}>Smooth Motion</Label>
              <p className={cn("text-[10px] mt-0.5", "text-black/30 dark:text-foreground/45")}>Interpolate cursor movement.</p>
            </div>
            <Switch checked={cursorSmoothMotionEnabled} onCheckedChange={onCursorSmoothMotionEnabledChange} className="scale-90" />
          </div>
        </div>
      </SidebarSection>
      )}
      {shouldShowSection("animation", ["animation", "smooth motion", "cursor motion", "smoothing"]) && (
      <SidebarSection
        sectionId="cursor-animation"
        expanded={isSectionExpanded("cursor-animation")}
        onToggle={toggleSection}
        icon={<Film01Icon className="h-4 w-4 text-lime-400" />}
        title="Animation"
        description="Control cursor motion smoothing"
      >
        <div className="flex items-center justify-between">
          <Label className={cn("text-[11px]", "text-black/50 dark:text-foreground/58")}>Smooth Motion</Label>
          <Switch checked={smoothCursor} onCheckedChange={onSmoothCursorChange} className="scale-90" />
        </div>
        <div className="space-y-1.5 pt-2">
          <div className="flex items-center justify-between text-xs">
            <span className={cn("text-[11px]", "text-black/50 dark:text-foreground/58")}>Path Smoothing</span>
            <span className={cn("font-medium tabular-nums text-[11px]", "text-black/70 dark:text-foreground/80")}>{cursorSmoothingStrength}%</span>
          </div>
          <Slider
            value={[cursorSmoothingStrength]}
            onValueChange={([v]) => onCursorSmoothingStrengthChange(v ?? 50)}
            min={0}
            max={100}
            step={1}
            fillVariant="cool"
            tickCount={5}
          />
          <div className="flex justify-between text-[10px] text-foreground/40 px-0.5">
            <span>Raw</span>
            <span>25%</span>
            <span>50%</span>
            <span>75%</span>
            <span>Max</span>
          </div>
        </div>
      </SidebarSection>
      )}
      {shouldShowSection("zoom", ["zoom", "follow cursor", "track during zoom", "keep attention on motion and clicks"]) && (
      <SidebarSection
        sectionId="cursor-zoom"
        expanded={isSectionExpanded("cursor-zoom")}
        onToggle={toggleSection}
        icon={<ZoomInAreaIcon className="h-4 w-4 text-sky-400" />}
        title="Zoom"
        description="Link camera movement to cursor attention"
      >
        <div className={cn(
          "flex items-center justify-between rounded-xl bg-secondary p-3",
          isBrowserFallback && "opacity-50"
        )}>
          <div>
            <div className="flex items-center gap-1.5">
              <p className={cn("text-xs font-medium", "text-black/70 dark:text-foreground/80")}>Follow Cursor</p>
              {isBrowserFallback && <LockIcon size={10} className="text-amber-400/70" />}
            </div>
            <p className={cn("text-[10px] mt-0.5", "text-black/40 dark:text-foreground/50")}>Keep attention on motion and clicks.</p>
          </div>
          <Switch checked={autoZoom} onCheckedChange={onAutoZoomChange} className="scale-90" disabled={isBrowserFallback} />
        </div>
        <div className="flex items-center justify-between">
          <Label className={cn("text-[11px]", "text-black/50 dark:text-foreground/58")}>Track During Zoom</Label>
          <Switch checked={followCursorZoom} onCheckedChange={onFollowCursorZoomChange} className="scale-90" disabled={!autoZoom || isBrowserFallback} />
        </div>
        <div className="mt-3 space-y-3 border-t border-border/20 pt-3">
          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <span className={cn("text-[11px]", "text-black/50 dark:text-foreground/58")}>Zoom profile</span>
              <span className={cn("text-[10px]", "text-black/35 dark:text-foreground/35")}>Start with Focus</span>
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {zoomProfiles.map((profile) => (
                <button
                  key={profile.label}
                  type="button"
                  onClick={() => onZoomProfileSelect(profile)}
                  className={cn(
                    "rounded-lg border px-2 py-1.5 text-[10px] font-medium transition-colors active:scale-[0.98]",
                    "border-black/10 bg-black/[0.02] text-black/55 hover:bg-black/[0.06] dark:border-white/10 dark:bg-white/[0.03] dark:text-foreground/60 dark:hover:bg-white/[0.08]"
                  )}
                >
                  {profile.label}
                </button>
              ))}
            </div>
          </div>
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className={cn("text-[11px]", "text-black/50 dark:text-foreground/58")}>Click zoom</span>
              <span className={cn("font-medium tabular-nums text-[11px]", "text-black/70 dark:text-foreground/80")}>{clickZoomStrength[0]?.toFixed(2)}x</span>
            </div>
            <Slider value={clickZoomStrength} onValueChange={onClickZoomStrengthChange} min={1.1} max={3.2} step={0.05} fillVariant="cool" tickCount={5} />
          </div>
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className={cn("text-[11px]", "text-black/50 dark:text-foreground/58")}>Idle zoom</span>
              <span className={cn("font-medium tabular-nums text-[11px]", "text-black/70 dark:text-foreground/80")}>{hoverZoomStrength[0]?.toFixed(2)}x</span>
            </div>
            <Slider value={hoverZoomStrength} onValueChange={onHoverZoomStrengthChange} min={1.0} max={1.6} step={0.05} fillVariant="cool" tickCount={4} />
          </div>
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className={cn("text-[11px]", "text-black/50 dark:text-foreground/58")}>Click hold</span>
              <span className={cn("font-medium tabular-nums text-[11px]", "text-black/70 dark:text-foreground/80")}>{clickZoomHold[0]?.toFixed(1)}s</span>
            </div>
            <Slider value={clickZoomHold} onValueChange={onClickZoomHoldChange} min={0.8} max={4.0} step={0.1} fillVariant="cool" tickCount={5} />
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2 pt-3">
          <label className="space-y-1">
            <span className={cn("text-[10px]", "text-black/45 dark:text-foreground/50")}>Algorithm</span>
            <select
              value={cursorSmoothingAlgorithm}
              onChange={(event) => onCursorSmoothingAlgorithmChange(event.target.value as typeof cursorSmoothingAlgorithm)}
              className="h-8 w-full rounded-lg border border-black/10 bg-secondary px-2 text-[11px] text-foreground outline-none dark:border-white/10"
            >
              <option value="catmull-rom">Catmull-Rom</option>
              <option value="bezier">Bezier</option>
              <option value="mass-spring">Mass spring</option>
              <option value="kalman">Kalman</option>
            </select>
          </label>
          <label className="space-y-1">
            <span className={cn("text-[10px]", "text-black/45 dark:text-foreground/50")}>Max lag</span>
            <input
              type="number" min={0} max={100} value={cursorMaxLagPixels}
              onChange={(event) => onCursorMaxLagPixelsChange(clamp(Number(event.target.value) || 0, 0, 100))}
              className="h-8 w-full rounded-lg border border-black/10 bg-secondary px-2 text-[11px] text-foreground outline-none dark:border-white/10"
            />
          </label>
        </div>
        <div className="space-y-1.5 pt-2">
          <div className="flex items-center justify-between text-xs">
            <span className={cn("text-[11px]", "text-black/50 dark:text-foreground/58")}>Velocity awareness</span>
            <span className="text-[11px] tabular-nums">{cursorVelocityAwareness}%</span>
          </div>
          <Slider value={[cursorVelocityAwareness]} onValueChange={([v]) => onCursorVelocityAwarenessChange(v ?? 80)} min={0} max={100} step={1} fillVariant="cool" />
          <p className={cn("text-[10px]", "text-black/35 dark:text-foreground/40")}>Fast movement stays responsive; fine movement glides.</p>
        </div>
        <div className="flex items-center justify-between pt-2">
          <div>
            <Label className={cn("text-[11px]", "text-black/50 dark:text-foreground/58")}>Ghost trail</Label>
            <p className={cn("text-[10px] mt-0.5", "text-black/35 dark:text-foreground/40")}>Subtle motion history behind the cursor.</p>
          </div>
          <Switch checked={cursorShowTrail} onCheckedChange={onCursorShowTrailChange} className="scale-90" />
        </div>
      </SidebarSection>
      )}
    </>
  );
}
