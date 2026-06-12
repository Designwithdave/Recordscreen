import React, { useState, useCallback, useMemo } from "react";
import { cn } from "@/lib/utils";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Button } from "@/components/ui/button";
import ColorPicker from "./ColorPicker";
import {
  type SceneTheme,
  type SceneBackgroundFill,
  type BackgroundMode,
  type GradientType,
  type ShaderKind,
  type BackgroundEffects,
  type CardShadowConfig,
  type CardShadowPresetId,
  type GlassLayerConfig,
  type BackgroundAnimationConfig,
  type AnimationKind,
  type GradientStop,
  SCENE_BACKGROUND_PRESETS,
  QUICK_GRADIENT_PRESETS,
  RADIAL_GRADIENT_PRESETS,
  BACKGROUND_PRESETS,
  CARD_SHADOW_PRESETS,
  DEFAULT_EFFECTS,
  DEFAULT_SHADER_CONFIG,
  DEFAULT_GLASS,
  DEFAULT_ANIMATION,
  BRAND_COLORS,
  backgroundFillToCss,
} from "@/lib/editorScene";
import { PlusSignIcon, Cancel01Icon } from "hugeicons-react";

interface BackgroundPanelProps {
  theme: SceneTheme;
  backgroundMode: BackgroundMode;
  backgroundFill: SceneBackgroundFill;
  gradientType: GradientType;
  shaderKind: ShaderKind;
  effects: BackgroundEffects;
  cardShadow: CardShadowConfig;
  glass: GlassLayerConfig;
  animation: BackgroundAnimationConfig;
  onBackgroundModeChange: (mode: BackgroundMode) => void;
  onBackgroundFillChange: (fill: SceneBackgroundFill) => void;
  onGradientTypeChange: (type: GradientType) => void;
  onShaderKindChange: (kind: ShaderKind) => void;
  onEffectsChange: (effects: Partial<BackgroundEffects>) => void;
  onCardShadowChange: (shadow: CardShadowConfig) => void;
  onGlassChange: (glass: Partial<GlassLayerConfig>) => void;
  onAnimationChange: (anim: Partial<BackgroundAnimationConfig>) => void;
}

const SHADER_LIBRARY: { kind: ShaderKind; label: string; description: string; gradient: string }[] = [
  { kind: "aurora", label: "Aurora", description: "Northern Lights flowing colors", gradient: "from-emerald-400 via-purple-500 to-pink-400" },
  { kind: "liquid", label: "Liquid", description: "Organic moving blobs", gradient: "from-blue-400 via-purple-500 to-pink-500" },
  { kind: "waves", label: "Waves", description: "Smooth flowing waves", gradient: "from-cyan-400 to-blue-500" },
  { kind: "noise", label: "Noise", description: "Subtle animated texture", gradient: "from-zinc-600 to-zinc-800" },
  { kind: "glass", label: "Glass Glow", description: "Modern UI glass effect", gradient: "from-white/20 to-white/5" },
  { kind: "particles", label: "Particles", description: "Floating particle field", gradient: "from-blue-500 via-purple-500 to-pink-500" },
  { kind: "abstract", label: "Abstract Flow", description: "Generative background", gradient: "from-orange-400 via-pink-500 to-purple-600" },
];

const SHADOW_PRESET_NAMES: Record<CardShadowPresetId, string> = {
  soft: "Soft",
  medium: "Medium",
  strong: "Strong",
  floating: "Floating",
  cinematic: "Cinematic",
  custom: "Custom",
};

const ANIMATION_NAMES: Record<AnimationKind, string> = {
  "gradient-shift": "Gradient Shift",
  "aurora-flow": "Aurora Flow",
  "particle-drift": "Particle Drift",
  "liquid-flow": "Liquid Flow",
  "wave-motion": "Wave Motion",
};

interface GradientStopEditorProps {
  stops: GradientStop[];
  onChange: (stops: GradientStop[]) => void;
}

const GradientStopEditor: React.FC<GradientStopEditorProps> = ({ stops, onChange }) => {
  const addStop = () => {
    const midOffset = 0.5;
    const newStop: GradientStop = { offset: midOffset, color: "#A855F7" };
    onChange([...stops.slice(0, 1), newStop, ...stops.slice(1)].sort((a, b) => a.offset - b.offset));
  };

  const removeStop = (index: number) => {
    if (stops.length <= 2) return;
    onChange(stops.filter((_, i) => i !== index));
  };

  const updateStop = (index: number, updates: Partial<GradientStop>) => {
    onChange(stops.map((s, i) => (i === index ? { ...s, ...updates } : s)));
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <div className="text-[10px] font-semibold uppercase tracking-[0.14em] text-foreground/50">Stops</div>
        <button
          onClick={addStop}
          className="text-[10px] font-medium text-foreground/50 hover:text-foreground/80 transition flex items-center gap-1"
        >
          <PlusSignIcon className="h-3 w-3" /> Add Stop
        </button>
      </div>
      <div className="relative h-8 rounded-lg overflow-hidden border border-white/10" style={{ background: backgroundFillToCss({ kind: "multi-stop-gradient", angleDeg: 90, stops }) }}>
        {stops.map((stop, i) => (
          <div
            key={i}
            className="absolute top-0 bottom-0 flex flex-col items-center cursor-pointer group"
            style={{ left: `${stop.offset * 100}%`, transform: "translateX(-50%)" }}
          >
            <div className="w-3 h-3 rounded-full border-2 border-white shadow-md mt-0.5 z-10" style={{ background: stop.color }} />
            {stops.length > 2 && (
              <button
                className="absolute -top-1 -right-1 w-3 h-3 rounded-full bg-red-500 text-white opacity-0 group-hover:opacity-100 transition"
                onClick={() => removeStop(i)}
              >
                <Cancel01Icon className="h-2 w-2" />
              </button>
            )}
          </div>
        ))}
      </div>
      <div className="space-y-1 max-h-32 overflow-y-auto">
        {stops.map((stop, i) => (
          <div key={i} className="flex items-center gap-2 text-xs">
            <span className="text-foreground/40 w-8 tabular-nums">{Math.round(stop.offset * 100)}%</span>
            <input
              type="color"
              value={stop.color}
              onChange={(e) => updateStop(i, { color: e.target.value })}
              className="w-6 h-6 rounded cursor-pointer border-0 bg-transparent"
            />
            <input
              type="range"
              min={0}
              max={100}
              value={Math.round(stop.offset * 100)}
              onChange={(e) => updateStop(i, { offset: Number(e.target.value) / 100 })}
              className="flex-1 h-1"
            />
          </div>
        ))}
      </div>
    </div>
  );
};

const BackgroundPanel: React.FC<BackgroundPanelProps> = ({
  theme,
  backgroundMode,
  backgroundFill,
  gradientType,
  shaderKind,
  effects,
  cardShadow,
  glass,
  animation,
  onBackgroundModeChange,
  onBackgroundFillChange,
  onGradientTypeChange,
  onShaderKindChange,
  onEffectsChange,
  onCardShadowChange,
  onGlassChange,
  onAnimationChange,
}) => {
  const [customColorOpen, setCustomColorOpen] = useState(false);
  const [customColor, setCustomColor] = useState(() => backgroundFill.kind === "solid" ? backgroundFill.color : "#6366F1");
  const [gradientAngle, setGradientAngle] = useState(() =>
    backgroundFill.kind === "linear-gradient" || backgroundFill.kind === "multi-stop-gradient"
      ? backgroundFill.angleDeg
      : 135
  );
  const [gradientStops, setGradientStops] = useState<GradientStop[]>(() =>
    backgroundFill.kind === "linear-gradient" || backgroundFill.kind === "multi-stop-gradient"
      ? [...backgroundFill.stops]
      : backgroundFill.kind === "radial-gradient"
        ? [...backgroundFill.stops]
        : [{ offset: 0, color: "#6366F1" }, { offset: 1, color: "#EC4899" }]
  );
  const [radialPosition, setRadialPosition] = useState(() =>
    backgroundFill.kind === "radial-gradient" ? backgroundFill.position : "center"
  );

  const colorPresets = SCENE_BACKGROUND_PRESETS[theme];

  const applyCustomColor = useCallback((color: string) => {
    setCustomColor(color);
    onBackgroundFillChange({ kind: "solid", color });
    onBackgroundModeChange("color");
  }, [onBackgroundFillChange, onBackgroundModeChange]);

  const applyLinearGradient = useCallback(
    (stops: GradientStop[], angle: number) => {
      setGradientStops(stops);
      setGradientAngle(angle);
      onBackgroundFillChange({ kind: "linear-gradient", angleDeg: angle, stops });
      onBackgroundModeChange("gradient");
      onGradientTypeChange("linear");
    },
    [onBackgroundFillChange, onBackgroundModeChange, onGradientTypeChange]
  );

  const applyRadialGradient = useCallback(
    (stops: GradientStop[], position: string) => {
      setGradientStops(stops);
      setRadialPosition(position);
      onBackgroundFillChange({ kind: "radial-gradient", shape: "circle", position, stops });
      onBackgroundModeChange("gradient");
      onGradientTypeChange("radial");
    },
    [onBackgroundFillChange, onBackgroundModeChange, onGradientTypeChange]
  );

  const applyPreset = useCallback((preset: typeof BACKGROUND_PRESETS[number]) => {
    onBackgroundModeChange(preset.mode);
    onBackgroundFillChange(preset.fill);
    if (preset.gradientType) onGradientTypeChange(preset.gradientType);
    if (preset.shaderKind) onShaderKindChange(preset.shaderKind);
    onEffectsChange(preset.effects);
    if (preset.cardShadow !== "custom") {
      onCardShadowChange({ ...CARD_SHADOW_PRESETS[preset.cardShadow], presetId: preset.cardShadow });
    }
    onGlassChange(preset.glass);
    onAnimationChange(preset.animation);
  }, [onBackgroundModeChange, onBackgroundFillChange, onGradientTypeChange, onShaderKindChange, onEffectsChange, onCardShadowChange, onGlassChange, onAnimationChange]);

  const presetCategories = useMemo(() => {
    const cats = new Map<string, typeof BACKGROUND_PRESETS>();
    BACKGROUND_PRESETS.forEach((p) => {
      const existing = cats.get(p.category) || [];
      existing.push(p);
      cats.set(p.category, existing);
    });
    return cats;
  }, []);

  return (
    <div className="background-panel space-y-2">
      {/* Mode tabs */}
      <SegmentedControl
        value={backgroundMode}
        onChange={(v) => onBackgroundModeChange(v as BackgroundMode)}
        options={[
          { label: "Colors", value: "color" },
          { label: "Gradients", value: "gradient" },
          { label: "Shaders", value: "shader" },
        ]}
        className="grid grid-cols-3 gap-1 bg-transparent p-0 shadow-none text-[11px]"
      />

      <div className="h-px bg-white/5" />

      {/* COLOR MODE */}
      {backgroundMode === "color" && (
        <div className="space-y-3">
          {/* Preset swatches */}
          <div className="grid grid-cols-6 gap-2">
            {colorPresets.map((preset) => (
              <button
                key={preset.id}
                title={preset.label}
                className={cn(
                  "w-8 h-8 rounded-full ring-2 ring-offset-2 transition-all hover:scale-110",
                  "ring-offset-[#0d0d14]",
                  preset.swatchClass,
                  backgroundFill.kind === preset.fill.kind &&
                    JSON.stringify(backgroundFill) === JSON.stringify(preset.fill)
                    ? "ring-lime-500"
                    : "ring-transparent"
                )}
                onClick={() => onBackgroundFillChange(preset.fill)}
              />
            ))}
          </div>

          {/* Custom color button */}
          <button
            className="w-full flex items-center gap-2 rounded-lg border border-dashed border-foreground/15 px-3 py-2.5 text-[11px] font-medium text-foreground/50 hover:text-foreground/80 hover:border-foreground/30 transition"
            onClick={() => setCustomColorOpen(true)}
          >
            <PlusSignIcon className="h-3.5 w-3.5" />
            Custom Color
          </button>

          {/* Brand colors */}
          <div>
            <div className="text-[10px] font-semibold uppercase tracking-[0.14em] text-foreground/40 mb-2">Brand Colors</div>
            <div className="grid grid-cols-5 gap-2">
              {BRAND_COLORS.map((bc) => (
                <button
                  key={bc.name}
                  className="w-8 h-8 rounded-md ring-1 ring-white/10 hover:scale-110 hover:ring-white/30 transition-all"
                  style={{ background: bc.color }}
                  title={bc.name}
                  onClick={() => applyCustomColor(bc.color)}
                />
              ))}
            </div>
          </div>
        </div>
      )}

      {/* GRADIENT MODE */}
      {backgroundMode === "gradient" && (
        <div className="space-y-3">
          {/* Gradient type selector */}
          <SegmentedControl
            value={gradientType}
            onChange={(v) => onGradientTypeChange(v as GradientType)}
            options={[
              { label: "Linear", value: "linear" },
              { label: "Radial", value: "radial" },
              ...(gradientType === "mesh" || gradientType === "multi-stop" ? [{ label: gradientType === "mesh" ? "Mesh" : "Stops", value: "multi-stop" as const }] : []),
            ]}
            className="grid grid-cols-2 gap-1 bg-transparent p-0 shadow-none text-[11px]"
          />

          {/* Linear Quick Presets */}
          {gradientType === "linear" && (
            <>
              <div className="grid grid-cols-3 gap-2">
                {QUICK_GRADIENT_PRESETS.map((qg, i) => {
                  const fill = qg.fill as { kind: "linear-gradient"; angleDeg: number; stops: GradientStop[] };
                  return (
                    <button
                      key={i}
                      className="h-10 rounded-lg border border-white/10 hover:border-white/30 transition-all overflow-hidden"
                      style={{ background: backgroundFillToCss(fill) }}
                      title={qg.name}
                      onClick={() => applyLinearGradient(fill.stops, fill.angleDeg)}
                    />
                  );
                })}
              </div>

              {/* Angle */}
              <div>
                <div className="text-[10px] font-semibold uppercase tracking-[0.14em] text-foreground/40 mb-1.5">Angle</div>
                <div className="flex items-center gap-2">
                  <Slider
                    value={[gradientAngle]}
                    onValueChange={([v]) => {
                      setGradientAngle(v);
                      applyLinearGradient(gradientStops, v);
                    }}
                    min={0} max={360} step={1}
                  />
                  <span className="text-xs font-mono text-foreground/60 w-8 tabular-nums">{gradientAngle}deg</span>
                </div>
              </div>

              {/* Start/End color */}
              <div className="flex gap-2">
                <div className="flex-1">
                  <div className="text-[10px] text-foreground/40 mb-0.5">Start</div>
                  <input
                    type="color"
                    value={gradientStops[0]?.color ?? "#6366F1"}
                    onChange={(e) => {
                      const next = [...gradientStops];
                      next[0] = { ...next[0], color: e.target.value };
                      applyLinearGradient(next, gradientAngle);
                    }}
                    className="w-full h-8 rounded-md cursor-pointer border border-white/10 bg-transparent"
                  />
                </div>
                <div className="flex-1">
                  <div className="text-[10px] text-foreground/40 mb-0.5">End</div>
                  <input
                    type="color"
                    value={gradientStops[gradientStops.length - 1]?.color ?? "#EC4899"}
                    onChange={(e) => {
                      const next = [...gradientStops];
                      next[next.length - 1] = { ...next[next.length - 1], color: e.target.value };
                      applyLinearGradient(next, gradientAngle);
                    }}
                    className="w-full h-8 rounded-md cursor-pointer border border-white/10 bg-transparent"
                  />
                </div>
              </div>
            </>
          )}

          {/* Radial */}
          {gradientType === "radial" && (
            <>
              <div className="grid grid-cols-3 gap-2">
                {RADIAL_GRADIENT_PRESETS.map((rg, i) => {
                  const fill = rg.fill as { kind: "radial-gradient"; shape: "circle"; position: string; stops: GradientStop[] };
                  return (
                    <button
                      key={i}
                      className="h-10 rounded-lg border border-white/10 hover:border-white/30 transition-all overflow-hidden"
                      style={{ background: backgroundFillToCss(fill) }}
                      title={rg.name}
                      onClick={() => applyRadialGradient(fill.stops, fill.position)}
                    />
                  );
                })}
              </div>
              <div>
                <div className="text-[10px] font-semibold uppercase tracking-[0.14em] text-foreground/40 mb-1.5">Position</div>
                <div className="grid grid-cols-3 gap-1">
                  {["top left", "top right", "bottom left", "bottom right", "center"].map((pos) => (
                    <button
                      key={pos}
                      className={cn(
                        "px-2 py-1.5 rounded-md text-[10px] font-medium border border-white/10 hover:border-white/30 transition",
                        radialPosition === pos ? "bg-foreground/10 text-foreground/80" : "text-foreground/50"
                      )}
                      onClick={() => {
                        setRadialPosition(pos);
                        onBackgroundFillChange({ kind: "radial-gradient", shape: "circle", position: pos, stops: gradientStops });
                      }}
                    >
                      {pos}
                    </button>
                  ))}
                </div>
              </div>
            </>
          )}

          {/* Multi-stop gradient */}
          <button
            className={cn(
              "w-full px-2 py-1.5 rounded-md text-[10px] font-medium border border-white/10 hover:border-white/30 transition text-foreground/50",
              gradientType === "multi-stop" && "bg-foreground/10 text-foreground/80"
            )}
            onClick={() => {
              onGradientTypeChange("multi-stop");
              const multiStops = gradientStops.length <= 2
                ? [...gradientStops, { offset: 0.5, color: "#A855F7" }]
                : gradientStops;
              onBackgroundFillChange({ kind: "multi-stop-gradient", angleDeg: gradientAngle, stops: multiStops });
            }}
          >
            Multi-stop Gradient
          </button>

          {gradientType === "multi-stop" && (
            <GradientStopEditor
              stops={gradientStops}
              onChange={(stops) => {
                setGradientStops(stops);
                onBackgroundFillChange({ kind: "multi-stop-gradient", angleDeg: gradientAngle, stops });
              }}
            />
          )}
        </div>
      )}

      {/* SHADER MODE */}
      {backgroundMode === "shader" && (
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-2">
            {SHADER_LIBRARY.map((shader) => (
              <button
                key={shader.kind}
                className={cn(
                  "relative h-20 rounded-xl border overflow-hidden transition group",
                  shaderKind === shader.kind
                    ? "border-lime-500/60 ring-2 ring-lime-500/30"
                    : "border-white/10 hover:border-white/30"
                )}
                onClick={() => onShaderKindChange(shader.kind)}
              >
                <div className={cn("absolute inset-0 bg-gradient-to-br opacity-40", shader.gradient)} />
                <div className="absolute inset-0 flex flex-col items-center justify-center p-2">
                  <div className={cn(
                    "text-xs font-semibold",
                    shaderKind === shader.kind ? "text-lime-400" : "text-foreground/70"
                  )}>{shader.label}</div>
                  <div className="text-[9px] text-foreground/40 mt-0.5 leading-tight text-center">{shader.description}</div>
                </div>
              </button>
            ))}
          </div>
          <div className="rounded-xl bg-foreground/[0.025] border border-foreground/[0.06] px-3 py-2">
            <div className="text-[9px] text-foreground/35">
              GPU-accelerated WebGL shader. Preview renders at 60 FPS. Performance varies by GPU.
            </div>
          </div>
        </div>
      )}

      <div className="h-px bg-white/5" />

      {/* PRESETS */}
      <div>
        <div className="text-[10px] font-semibold uppercase tracking-[0.14em] text-foreground/40 mb-2">Presets</div>
        <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
          {Array.from(presetCategories.entries()).map(([category, presets]) => (
            <div key={category}>
              <div className="text-[9px] font-medium uppercase tracking-[0.1em] text-foreground/30 mb-1.5 ml-0.5">
                {category}
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {presets.map((preset) => (
                  <button
                    key={preset.id}
                    className="relative h-12 rounded-lg border border-white/10 hover:border-white/30 transition-all overflow-hidden group"
                    onClick={() => applyPreset(preset)}
                  >
                    <div
                      className="absolute inset-0"
                      style={{ background: backgroundFillToCss(preset.fill) }}
                    />
                    {preset.glass.enabled && (
                      <div
                        className="absolute inset-0"
                        style={{
                          background: `rgba(${parseInt(preset.glass.tint.slice(1, 3), 16)}, ${parseInt(preset.glass.tint.slice(3, 5), 16)}, ${parseInt(preset.glass.tint.slice(5, 7), 16)}, ${preset.glass.opacity / 100})`,
                          backdropFilter: `blur(${preset.glass.blur}px)`,
                        }}
                      />
                    )}
                    <div className="absolute inset-0 flex items-center justify-center bg-black/20 group-hover:bg-black/10 transition">
                      <span className="text-[10px] font-semibold text-white/90">{preset.name}</span>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="h-px bg-white/5" />

      {/* EFFECTS */}
      <div>
        <div className="text-[10px] font-semibold uppercase tracking-[0.14em] text-foreground/40 mb-2">Effects</div>
        <div className="space-y-2">
          {/* Blur */}
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-foreground/50">Blur</span>
              <span className="font-mono text-foreground/70">{effects.blur}px</span>
            </div>
            <Slider value={[effects.blur]} onValueChange={([v]) => onEffectsChange({ blur: v })} min={0} max={100} />
          </div>

          {/* Noise */}
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-foreground/50">Noise</span>
              <span className="font-mono text-foreground/70">{effects.noiseAmount}</span>
            </div>
            <Slider value={[effects.noiseAmount]} onValueChange={([v]) => onEffectsChange({ noiseAmount: v })} min={0} max={100} />
            {effects.noiseAmount > 0 && (
              <div className="space-y-1 pl-2">
                <div className="flex items-center justify-between text-[10px]">
                  <span className="text-foreground/35">Scale</span>
                  <span className="font-mono text-foreground/60">{effects.noiseScale}</span>
                </div>
                <Slider value={[effects.noiseScale]} onValueChange={([v]) => onEffectsChange({ noiseScale: v })} min={10} max={400} />
              </div>
            )}
          </div>

          {/* Vignette */}
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-foreground/50">Vignette</span>
              <span className="font-mono text-foreground/70">{effects.vignetteStrength}</span>
            </div>
            <Slider value={[effects.vignetteStrength]} onValueChange={([v]) => onEffectsChange({ vignetteStrength: v })} min={0} max={100} />
            {effects.vignetteStrength > 0 && (
              <div className="space-y-1 pl-2">
                <div className="flex items-center justify-between text-[10px]">
                  <span className="text-foreground/35">Radius</span>
                  <span className="font-mono text-foreground/60">{effects.vignetteRadius}</span>
                </div>
                <Slider value={[effects.vignetteRadius]} onValueChange={([v]) => onEffectsChange({ vignetteRadius: v })} min={10} max={300} />
              </div>
            )}
          </div>

          {/* Brightness */}
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-foreground/50">Brightness</span>
              <span className="font-mono text-foreground/70">{effects.brightness}%</span>
            </div>
            <Slider value={[effects.brightness]} onValueChange={([v]) => onEffectsChange({ brightness: v })} min={0} max={200} />
          </div>

          {/* Contrast */}
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-foreground/50">Contrast</span>
              <span className="font-mono text-foreground/70">{effects.contrast}%</span>
            </div>
            <Slider value={[effects.contrast]} onValueChange={([v]) => onEffectsChange({ contrast: v })} min={0} max={200} />
          </div>

          {/* Saturation */}
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-foreground/50">Saturation</span>
              <span className="font-mono text-foreground/70">{effects.saturation}%</span>
            </div>
            <Slider value={[effects.saturation]} onValueChange={([v]) => onEffectsChange({ saturation: v })} min={0} max={200} />
          </div>
        </div>
      </div>

      <div className="h-px bg-white/5" />

      {/* CARD SHADOW */}
      <div>
        <div className="text-[10px] font-semibold uppercase tracking-[0.14em] text-foreground/40 mb-2">Card Shadow</div>
        <div className="grid grid-cols-5 gap-1 mb-2">
          {(Object.keys(CARD_SHADOW_PRESETS) as CardShadowPresetId[]).filter(k => k !== "custom").map((key) => (
            <button
              key={key}
              className={cn(
                "px-1.5 py-1.5 rounded-md text-[9px] font-medium border transition",
                cardShadow.presetId === key
                  ? "border-lime-500/50 bg-lime-500/10 text-lime-400"
                  : "border-white/10 text-foreground/50 hover:border-white/30"
              )}
              onClick={() => onCardShadowChange({ ...CARD_SHADOW_PRESETS[key], presetId: key })}
            >
              {SHADOW_PRESET_NAMES[key]}
            </button>
          ))}
        </div>
        <div className="space-y-2">
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-foreground/50">Blur</span>
              <span className="font-mono text-foreground/70">{cardShadow.blur}px</span>
            </div>
            <Slider value={[cardShadow.blur]} onValueChange={([v]) => onCardShadowChange({ ...cardShadow, blur: v, presetId: "custom" })} min={0} max={80} />
          </div>
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-foreground/50">Distance</span>
              <span className="font-mono text-foreground/70">{cardShadow.distance}px</span>
            </div>
            <Slider value={[cardShadow.distance]} onValueChange={([v]) => onCardShadowChange({ ...cardShadow, distance: v, presetId: "custom" })} min={0} max={60} />
          </div>
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-foreground/50">Opacity</span>
              <span className="font-mono text-foreground/70">{cardShadow.opacity}%</span>
            </div>
            <Slider value={[cardShadow.opacity]} onValueChange={([v]) => onCardShadowChange({ ...cardShadow, opacity: v, presetId: "custom" })} min={0} max={60} />
          </div>
        </div>
      </div>

      <div className="h-px bg-white/5" />

      {/* GLASS LAYER */}
      <div>
        <div className="flex items-center justify-between mb-2">
          <span className="text-[10px] font-semibold uppercase tracking-[0.14em] text-foreground/40">Glass Layer</span>
          <Switch checked={glass.enabled} onCheckedChange={(v) => onGlassChange({ enabled: v })} />
        </div>
        {glass.enabled && (
          <div className="space-y-2">
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-foreground/50">Blur</span>
                <span className="font-mono text-foreground/70">{glass.blur}px</span>
              </div>
              <Slider value={[glass.blur]} onValueChange={([v]) => onGlassChange({ blur: v })} min={0} max={80} />
            </div>
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-foreground/50">Opacity</span>
                <span className="font-mono text-foreground/70">{glass.opacity}%</span>
              </div>
              <Slider value={[glass.opacity]} onValueChange={([v]) => onGlassChange({ opacity: v })} min={0} max={100} />
            </div>
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-foreground/50">Tint</span>
              </div>
              <input
                type="color"
                value={glass.tint}
                onChange={(e) => onGlassChange({ tint: e.target.value })}
                className="w-full h-8 rounded-md cursor-pointer border border-white/10 bg-transparent"
              />
            </div>
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-foreground/50">Border</span>
                <span className="font-mono text-foreground/70">{glass.border}px</span>
              </div>
              <Slider value={[glass.border]} onValueChange={([v]) => onGlassChange({ border: v })} min={0} max={10} />
            </div>
          </div>
        )}
      </div>

      <div className="h-px bg-white/5" />

      {/* ANIMATION */}
      <div>
        <div className="flex items-center justify-between mb-2">
          <span className="text-[10px] font-semibold uppercase tracking-[0.14em] text-foreground/40">Animation</span>
          <Switch checked={animation.enabled} onCheckedChange={(v) => onAnimationChange({ enabled: v })} />
        </div>
        {animation.enabled && (
          <div className="space-y-2">
            <div>
              <div className="text-[10px] text-foreground/40 mb-1">Type</div>
              <SegmentedControl
                value={animation.kind}
                onChange={(v) => onAnimationChange({ kind: v as AnimationKind })}
                options={Object.entries(ANIMATION_NAMES).map(([value, label]) => ({ value, label }))}
                className="grid grid-cols-2 gap-1 bg-transparent p-0 shadow-none text-[10px]"
              />
            </div>
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-foreground/50">Speed</span>
                <span className="font-mono text-foreground/70">{animation.speed}</span>
              </div>
              <Slider value={[animation.speed]} onValueChange={([v]) => onAnimationChange({ speed: v })} min={1} max={100} />
            </div>
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-foreground/50">Intensity</span>
                <span className="font-mono text-foreground/70">{animation.intensity}</span>
              </div>
              <Slider value={[animation.intensity]} onValueChange={([v]) => onAnimationChange({ intensity: v })} min={0} max={100} />
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[11px] text-foreground/50">Loop</span>
              <Switch checked={animation.loop} onCheckedChange={(v) => onAnimationChange({ loop: v })} />
            </div>
          </div>
        )}
      </div>

      {/* Custom Color Dialog */}
      <Dialog open={customColorOpen} onOpenChange={setCustomColorOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="text-sm font-semibold">Custom Color</DialogTitle>
          </DialogHeader>
          <ColorPicker
            color={customColor}
            onChange={applyCustomColor}
            onClose={() => setCustomColorOpen(false)}
          />
          <Button
            variant="ghost"
            className="button-primary h-9 rounded-xl mt-2"
            onClick={() => setCustomColorOpen(false)}
          >
            Done
          </Button>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default BackgroundPanel;
