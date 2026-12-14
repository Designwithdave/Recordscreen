import { useMemo, useState } from "react";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Slider as StudioSlider, SectionLabel, SwitchRow } from "@/components/ui/studio-foundations";
import { Button } from "@/components/ui/button";
import { backgroundFillToCss, QUICK_GRADIENT_PRESETS, RADIAL_GRADIENT_PRESETS, SCENE_BACKGROUND_PRESETS, type SceneBackgroundFill } from "@/lib/editorScene";
import BackgroundOptionsDialog from "@/components/recorder/background/BackgroundOptionsDialog";
import type { AppearanceTabProps, WebcamPos } from "./types";

const WEBCAM_POSITIONS: { value: WebcamPos; label: string }[] = [
  { value: "top-left", label: "Top left" },
  { value: "top-right", label: "Top right" },
  { value: "bottom-left", label: "Bottom left" },
  { value: "bottom-right", label: "Bottom right" },
];

function firstFillColor(fill: SceneBackgroundFill): string {
  if (fill.kind === "solid") return fill.color;
  if (fill.kind === "mesh-gradient") return fill.nodes[0]?.color ?? "transparent";
  return fill.stops[0]?.color ?? "transparent";
}

const STYLE_SWATCHES = [
  { name: "Warm sand", color: "#F4E9D8" },
  { name: "Cloud blue", color: "#D7E5F3" },
  { name: "Soft mint", color: "#DDEEE4" },
  { name: "Blush", color: "#F2DDE3" },
  { name: "Lavender", color: "#E7E0F0" },
  { name: "Butter", color: "#F8E5C0" },
  { name: "Charcoal", color: "#292B30" },
  { name: "Ink", color: "#15171C" },
  { name: "Deep violet", color: "#30254F" },
  { name: "Coral", color: "#FF7268" },
  { name: "Cobalt", color: "#4075D8" },
] as const;

export default function AppearanceTab({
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
  borderRadius,
  onBorderRadiusChange,
  shadow,
  onShadowChange,
  cardPaddingPx,
  onCardPaddingChange,
  showWebcam,
  hasCameraTrack = true,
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
  const [moreOpen, setMoreOpen] = useState(false);
  const [customColor, setCustomColor] = useState(() => firstFillColor(backgroundFill));
  const colors = STYLE_SWATCHES;
  const gradients = useMemo(() => [
    ...QUICK_GRADIENT_PRESETS.map((preset) => ({ name: preset.name, fill: preset.fill })),
    ...RADIAL_GRADIENT_PRESETS.map((preset) => ({ name: preset.name, fill: preset.fill })),
    ...SCENE_BACKGROUND_PRESETS[theme]
      .filter((preset) => preset.fill.kind !== "solid")
      .slice(0, 3)
      .map((preset) => ({ name: preset.label, fill: preset.fill })),
  ].slice(0, 12), [theme]);
  const colorNames = useMemo(() => new Set(colors.map((swatch) => swatch.color.toLowerCase())), [colors]);
  const customSelected = backgroundFill.kind === "solid" && !colorNames.has(backgroundFill.color.toLowerCase());

  const applyFill = (fill: SceneBackgroundFill) => {
    onBackgroundFillChange(fill);
    onBackgroundModeChange(fill.kind === "solid" ? "color" : "gradient");
    if (fill.kind === "linear-gradient") onGradientTypeChange("linear");
    if (fill.kind === "radial-gradient") onGradientTypeChange("radial");
  };

  return (
    <section className="editor-inspector-flow sr-style-tab">
      <div className="sr-style-section">
        <div className="sr-style-section__heading">
          <SectionLabel>Background</SectionLabel>
          <Button type="button" variant="ghost" size="sm" className="sr-style-more" aria-haspopup="dialog" onClick={() => setMoreOpen(true)}>
            More
          </Button>
        </div>
        <SegmentedControl
          ariaLabel="Background type"
          value={backgroundMode === "color" ? "color" : "gradient"}
          onChange={(value) => onBackgroundModeChange(value === "color" ? "color" : "gradient")}
          options={[{ label: "Colors", value: "color" }, { label: "Gradients", value: "gradient" }]}
          className="sr-style-segmented"
        />
        {backgroundMode === "color" ? (
          <div className="sr-style-swatches" role="radiogroup" aria-label="Background colors">
            {colors.map((swatch, index) => {
              const selected = backgroundFill.kind === "solid" && backgroundFill.color.toLowerCase() === swatch.color.toLowerCase();
              return (
                <button
                  key={`${swatch.name}-${index}`}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  aria-label={swatch.name}
                  title={swatch.name}
                  className="sr-style-swatch"
                  data-selected={selected}
                  style={{ background: swatch.color }}
                  onClick={() => applyFill({ kind: "solid", color: swatch.color })}
                />
              );
            })}
            <label className="sr-style-swatch sr-style-swatch--custom" data-selected={customSelected} title="Custom color">
              <span aria-hidden="true">+</span>
              <input
                type="color"
                aria-label="Choose custom background color"
                value={customColor}
                onChange={(event) => {
                  setCustomColor(event.currentTarget.value);
                  applyFill({ kind: "solid", color: event.currentTarget.value });
                }}
              />
            </label>
          </div>
        ) : (
          <div className="sr-style-swatches" role="radiogroup" aria-label="Background gradients">
            {gradients.map((preset, index) => {
              const selected = JSON.stringify(backgroundFill) === JSON.stringify(preset.fill);
              return (
                <button
                  key={`${preset.name}-${index}`}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  aria-label={preset.name}
                  title={preset.name}
                  className="sr-style-swatch"
                  data-selected={selected}
                  style={{ background: backgroundFillToCss(preset.fill) }}
                  onClick={() => applyFill(preset.fill)}
                />
              );
            })}
          </div>
        )}
      </div>

      <div className="sr-style-section">
        <SectionLabel>Frame</SectionLabel>
        <StudioSlider label="Padding" value={cardPaddingPx} min={0} max={120} step={1} formatValue={(value) => `${value}px`} onChange={onCardPaddingChange} />
        <StudioSlider label="Corner radius" value={borderRadius[0] ?? 0} min={0} max={32} step={1} formatValue={(value) => `${value}px`} onChange={(value) => onBorderRadiusChange([value])} />
        <StudioSlider label="Shadow" value={shadow[0] ?? 0} min={0} max={100} step={1} formatValue={(value) => `${value}%`} onChange={(value) => onShadowChange([value])} />
        <SwitchRow title="Free pan and zoom" description="Move and zoom the recording freely on the canvas" checked={isFreePanZoomEnabled} onCheckedChange={onFreePanZoomChange} />
        {isFreePanZoomEnabled && (
          <SegmentedControl
            ariaLabel="Card edges"
            value={cardEdgeMode}
            onChange={(value) => onCardEdgeModeChange(value as typeof cardEdgeMode)}
            options={[{ label: "Free", value: "bleed" }, { label: "Keep whole", value: "contain" }]}
            className="sr-style-segmented"
          />
        )}
      </div>

      <div className="sr-style-section">
        <SectionLabel>Webcam</SectionLabel>
        <SwitchRow
          title="Show webcam"
          description={hasCameraTrack ? "Overlay your camera on the recording" : "This recording has no camera clip"}
          checked={hasCameraTrack && showWebcam}
          disabled={!hasCameraTrack}
          onCheckedChange={onShowWebcamChange}
        />
        {hasCameraTrack && showWebcam && (
          <>
            <SegmentedControl
              ariaLabel="Webcam shape"
              value={webcamShape}
              onChange={(value) => onWebcamShapeChange(value as typeof webcamShape)}
              options={[{ label: "Circle", value: "ellipse" }, { label: "Rectangle", value: "rectangle" }]}
              className="sr-style-segmented"
            />
            <div className="sr-webcam-positions" role="radiogroup" aria-label="Webcam position">
              {WEBCAM_POSITIONS.map((pos) => (
                <button
                  key={pos.value}
                  type="button"
                  role="radio"
                  aria-checked={webcamPos === pos.value}
                  className="sr-webcam-position"
                  data-pos={pos.value}
                  disabled={isFreeFloatEnabled}
                  onClick={() => onWebcamPosChange(pos.value)}
                >
                  <span className="sr-webcam-position__dot" aria-hidden="true" />
                  {pos.label}
                </button>
              ))}
            </div>
            <StudioSlider label="Size" value={webcamSize[0] ?? 0} min={80} max={280} step={10} formatValue={(value) => `${value}px`} onChange={(value) => onWebcamSizeChange([value])} />
            <SwitchRow title="Free float" description="Drag the webcam anywhere on the canvas" checked={isFreeFloatEnabled} onCheckedChange={onFreeFloatChange} />
          </>
        )}
      </div>

      <BackgroundOptionsDialog
        open={moreOpen}
        onOpenChange={setMoreOpen}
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
    </section>
  );
}
