import { Switch } from "@/components/ui/switch";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { SplitRatioSlider } from "@/components/ui/split-ratio-slider";
import { cn } from "@/lib/utils";
import { ComputerIcon, Layout01Icon, Camera01Icon } from "../editorIcons";
import SidebarSection from "../SidebarSection";
import SliderRow from "../SliderRow";
import BackgroundPanel from "@/components/recorder/background/BackgroundPanel";
import type { AppearanceTabProps } from "./types";

const ASPECT_RATIO_OPTIONS = [
  { label: "16:9", value: "16:9" },
  { label: "4:3", value: "4:3" },
  { label: "1:1", value: "1:1" },
  { label: "9:16", value: "9:16" },
  { label: "21:9", value: "21:9" },
  { label: "Auto", value: "native" },
];

const WEBCAM_POSITIONS = ["bottom-right", "bottom-left", "top-right", "top-left"] as const;

export default function AppearanceTab({
  sections,
  theme,
  backgroundMode,
  backgroundFill,
  gradientType,
  shaderKind,
  shaderConfig,
  effects,
  cardShadow,
  glass,
  animation,
  onBackgroundModeChange,
  onBackgroundFillChange,
  onGradientTypeChange,
  onShaderKindChange,
  onShaderConfigChange,
  onEffectsChange,
  onCardShadowChange,
  onGlassChange,
  onAnimationChange,
  frameMix,
  onFrameMixChange,
  borderRadius,
  onBorderRadiusChange,
  shadow,
  onShadowChange,
  aspectRatio,
  onAspectRatioChange,
  autoFit,
  onAutoFitChange,
  showWebcam,
  onShowWebcamChange,
  webcamShape,
  onWebcamShapeChange,
  webcamPos,
  onWebcamPosChange,
  webcamSize,
  onWebcamSizeChange,
  isFreeFloatEnabled,
  onFreeFloatChange,
  isFreePanZoomEnabled,
  onFreePanZoomChange,
  cardEdgeMode,
  onCardEdgeModeChange,
}: AppearanceTabProps) {
  const { shouldShowSection, isSectionExpanded, toggleSection } = sections;

  return (
    <>
      {shouldShowSection("visual", ["background", "visual", "scene appearance", "color", "gradient", "customize your scene appearance"]) && (
      <SidebarSection
        sectionId="appearance-background"
        expanded={isSectionExpanded("appearance-background")}
        onToggle={toggleSection}
        icon={<Layout01Icon className="h-4 w-4 text-blue-400" />}
        title="Background"
        description="Customize your scene appearance"
      >
        <BackgroundPanel
          theme={theme}
          backgroundMode={backgroundMode}
          backgroundFill={backgroundFill}
          gradientType={gradientType}
          shaderKind={shaderKind}
          shaderConfig={shaderConfig}
          effects={effects}
          cardShadow={cardShadow}
          glass={glass}
          animation={animation}
          onBackgroundModeChange={onBackgroundModeChange}
          onBackgroundFillChange={onBackgroundFillChange}
          onGradientTypeChange={onGradientTypeChange}
          onShaderKindChange={onShaderKindChange}
          onShaderConfigChange={onShaderConfigChange}
          onEffectsChange={onEffectsChange}
          onCardShadowChange={onCardShadowChange}
          onGlassChange={onGlassChange}
          onAnimationChange={onAnimationChange}
        />
      </SidebarSection>
      )}

      {shouldShowSection("frame", ["frame style", "frame", "corner radius", "drop shadow", "aspect ratio", "spacing", "radius", "shadow", "free pan", "pan and zoom", "pan", "zoom", "move card", "card position"]) && (
      <SidebarSection
        sectionId="appearance-frame"
        expanded={isSectionExpanded("appearance-frame")}
        onToggle={toggleSection}
        icon={<ComputerIcon className="h-4 w-4 text-green-400" />}
        title="Frame Style"
        description="Adjust radius, shadow, and spacing"
      >
        <div className="space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className={cn("text-black/58 dark:text-foreground/65")}>Frame Balance</span>
            <span className={cn("text-black/38 dark:text-foreground/48")}>Radius and depth</span>
          </div>
          <SplitRatioSlider
            value={frameMix}
            onChange={onFrameMixChange}
            leftLabel="Radius"
            rightLabel="Depth"
            leftAccentClassName="bg-[linear-gradient(135deg,rgba(96,165,250,0.95),rgba(103,232,249,0.88))]"
          />
        </div>
        <SliderRow label="Corner Radius" value={borderRadius} onChange={onBorderRadiusChange} max={32} unit="px" fillVariant="cool" tickCount={9} />
        <SliderRow label="Drop Shadow" value={shadow} onChange={onShadowChange} max={100} unit="%" fillVariant="warm" tickCount={7} />
        {/* Aspect Ratio control */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between px-0.5">
            <span className={cn("text-[11px]", "text-black/40 dark:text-foreground/50")}>Aspect Ratio</span>
            <div className="flex items-center gap-1.5">
              <span className={cn("text-[10px] font-mono", "text-black/30 dark:text-foreground/45")}>{autoFit ? "auto" : aspectRatio}</span>
              <Switch
                checked={autoFit}
                onCheckedChange={onAutoFitChange}
                className="scale-90"
                title="Auto-detect from video"
              />
            </div>
          </div>
          <div className={cn(autoFit && "pointer-events-none opacity-50")}>
            <SegmentedControl
              value={aspectRatio}
              onChange={(nextRatio) => {
                onAspectRatioChange(nextRatio);
              }}
              options={ASPECT_RATIO_OPTIONS}
              className="grid grid-cols-3 gap-1.5 bg-transparent p-0 shadow-none"
            />
          </div>
        </div>
        {/*
          Free Pan & Zoom lives here rather than in Face Cam because it moves the
          card, not the facecam bubble. It is independent of Free Float, and the
          two compose: a free-floating bubble deliberately does not ride the card
          transform, since it is authored in scene coordinates.
        */}
        <div className={cn("mt-1 flex items-center justify-between rounded-xl bg-secondary p-3", "text-black dark:text-foreground")}>
          <div>
            <p className={cn("text-xs font-medium", "text-black/70 dark:text-foreground/80")}>Free Pan &amp; Zoom</p>
            <p className={cn("text-[10px] mt-0.5", "text-black/40 dark:text-foreground/50")}>Release the card from its frame</p>
          </div>
          <Switch checked={isFreePanZoomEnabled} onCheckedChange={onFreePanZoomChange} className="scale-90" />
        </div>
        {isFreePanZoomEnabled ? (
          <div className="mt-2 space-y-1.5">
            <p className={cn("text-[11px]", "text-black/40 dark:text-foreground/50")}>At canvas edges</p>
            <SegmentedControl
              value={cardEdgeMode}
              onChange={(value) => onCardEdgeModeChange(value as "contain" | "bleed")}
              options={[
                { label: "Free", value: "bleed" },
                { label: "Keep whole", value: "contain" },
              ]}
            />
            <p className={cn("text-[10px]", "text-black/35 dark:text-foreground/45")}>
              {cardEdgeMode === "bleed"
                ? "Card may crop against the canvas edge."
                : "Card is held fully inside the canvas."}
            </p>
          </div>
        ) : null}
      </SidebarSection>
      )}

      {shouldShowSection("camera", ["face cam", "camera", "webcam", "shape", "position", "size", "overlay face on video"]) && (
      <SidebarSection
        sectionId="appearance-camera"
        expanded={isSectionExpanded("appearance-camera")}
        onToggle={toggleSection}
        icon={<Camera01Icon className="h-4 w-4 text-pink-400" />}
        title="Face Cam"
        description="Control webcam overlay shape and placement"
      >
        <div className={cn("flex items-center justify-between rounded-xl bg-secondary p-3", "text-black dark:text-foreground")}>
          <div>
            <p className={cn("text-xs font-medium", "text-black/70 dark:text-foreground/80")}>Show Webcam</p>
            <p className={cn("text-[10px] mt-0.5", "text-black/40 dark:text-foreground/50")}>Overlay face on video</p>
          </div>
          <Switch checked={showWebcam} onCheckedChange={onShowWebcamChange} className="scale-90" />
        </div>
        {showWebcam && (
          <div className="space-y-3 mt-1">
            <div className={cn("flex items-center justify-between rounded-xl bg-secondary p-3", "text-black dark:text-foreground")}>
              <div>
                <p className={cn("text-xs font-medium", "text-black/70 dark:text-foreground/80")}>Free Float</p>
                <p className={cn("text-[10px] mt-0.5", "text-black/40 dark:text-foreground/50")}>Drag anywhere on the canvas</p>
              </div>
              <Switch checked={isFreeFloatEnabled} onCheckedChange={onFreeFloatChange} className="scale-90" />
            </div>
            <div className="space-y-1.5">
              <p className={cn("text-[11px]", "text-black/40 dark:text-foreground/50")}>Shape</p>
              <SegmentedControl
                value={webcamShape}
                onChange={(value) => onWebcamShapeChange(value as typeof webcamShape)}
                options={[
                  { label: "Circle", value: "ellipse" },
                  { label: "Rectangle", value: "rectangle" },
                ]}
              />
            </div>
            <div className="space-y-1.5">
              <p className={cn("text-[11px]", "text-black/40 dark:text-foreground/50")}>Position</p>
              <div className="grid grid-cols-2 gap-1.5">
                {WEBCAM_POSITIONS.map((pos) => (
                  <button
                    key={pos}
                    onClick={() => onWebcamPosChange(pos)}
                    className={cn(
                      "rounded-2xl bg-accent px-3 py-2 text-[11px] font-medium transition-all",
                      webcamPos === pos
                        ? "text-slate-950 shadow-[0_8px_24px_rgba(255,255,255,0.14)]"
                        : "text-black/45 hover:text-black/72 dark:text-foreground/55 dark:hover:text-foreground/80"
                    )}
                    style={webcamPos === pos ? { background: "rgba(255,255,255,0.88)" } : undefined}
                  >
                    {pos.replace("-", " ")}
                  </button>
                ))}
              </div>
            </div>
            <SliderRow label="Size" value={webcamSize} onChange={onWebcamSizeChange} min={80} max={280} step={10} unit="px" fillVariant="warm" tickCount={6} />
          </div>
        )}
      </SidebarSection>
      )}
    </>
  );
}
