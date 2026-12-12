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
  type ShaderConfig,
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
  shaderConfig: ShaderConfig;
  effects: BackgroundEffects;
  cardShadow: CardShadowConfig;
  glass: GlassLayerConfig;
  animation: BackgroundAnimationConfig;
  onBackgroundModeChange: (mode: BackgroundMode) => void;
  onBackgroundFillChange: (fill: SceneBackgroundFill) => void;
  onGradientTypeChange: (type: GradientType) => void;
  onShaderKindChange: (kind: ShaderKind) => void;
  onShaderConfigChange: (config: Partial<ShaderConfig>) => void;
  onEffectsChange: (effects: Partial<BackgroundEffects>) => void;
  onCardShadowChange: (shadow: CardShadowConfig) => void;
  onGlassChange: (glass: Partial<GlassLayerConfig>) => void;
  onAnimationChange: (anim: Partial<BackgroundAnimationConfig>) => void;
}

const SHADER_LIBRARY: { kind: ShaderKind; label: string; description: string; gradient: string }[] = [
  { kind: "linewaves", label: "Line Waves", description: "Colorful undulating lines", gradient: "from-cyan-400 via-blue-500 to-purple-500" },
  { kind: "waves", label: "Waves", description: "Smooth flowing waves", gradient: "from-cyan-400 to-blue-500" },
  { kind: "dotfield", label: "Dot Field", description: "Flowing grid of dots", gradient: "from-purple-400 to-pink-400" },
  { kind: "liquidchrome", label: "Liquid Chrome", description: "Reflective liquid metal", gradient: "from-zinc-300 to-zinc-600" },
  { kind: "balatro", label: "Balatro", description: "Psychedelic spin pattern", gradient: "from-red-500 via-blue-500 to-slate-900" },
  { kind: "iridescence", label: "Iridescence", description: "Shimmering color interference", gradient: "from-violet-400 via-fuchsia-400 to-cyan-400" },
  { kind: "threads", label: "Threads", description: "Flowing thread lines", gradient: "from-purple-500 via-pink-500 to-indigo-500" },
  { kind: "faultyterminal", label: "Faulty Terminal", description: "Retro CRT terminal glitch", gradient: "from-green-500 via-black to-green-900" },
  { kind: "dither", label: "Dither", description: "Retro dithered wave field", gradient: "from-zinc-700 via-purple-600 to-zinc-900" },
  { kind: "galaxy", label: "Galaxy", description: "Deep space star field", gradient: "from-indigo-900 via-purple-900 to-black" },
  { kind: "beams", label: "Beams", description: "Vertical light beams", gradient: "from-white/30 via-white/10 to-transparent" },
  { kind: "gradientblinds", label: "Gradient Blinds", description: "Animated gradient blinds", gradient: "from-pink-400 via-purple-500 to-indigo-500" },
  { kind: "rbAurora", label: "RB Aurora", description: "React Bits aurora bands", gradient: "from-violet-500 via-lime-400 to-violet-500" },
  { kind: "softaurora", label: "Soft Aurora", description: "Soft glowing aurora", gradient: "from-white via-fuchsia-500 to-purple-500" },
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

const SliderRow = ({
  label,
  value,
  onChange,
  min = 0,
  max = 100,
  step = 1,
  unit = "",
}: {
  label: string;
  value: number[];
  onChange: (v: number[]) => void;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
}) => (
  <div className="space-y-1.5">
    <div className="flex items-center justify-between text-xs">
      <span className="text-foreground/58">{label}</span>
      <span className="font-medium tabular-nums text-foreground/88">{value[0]}{unit}</span>
    </div>
    <Slider value={value} onValueChange={onChange} min={min} max={max} step={step} />
  </div>
);

const BackgroundPanel: React.FC<BackgroundPanelProps> = ({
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
        ]}
        className="grid grid-cols-2 gap-1 bg-transparent p-0 shadow-none text-[11px]"
      />

      <details className="editor-background-advanced" open={backgroundMode === "shader"}>
        <summary>Shader backgrounds</summary>
        <button
          type="button"
          className="editor-background-advanced__action"
          aria-pressed={backgroundMode === "shader"}
          onClick={() => onBackgroundModeChange(backgroundMode === "shader" ? "color" : "shader")}
        >
          {backgroundMode === "shader" ? "Using shader background" : "Choose a shader background"}
        </button>
      </details>

      <div className="h-px bg-black/10 dark:bg-white/10" />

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

          {/* Optional brand swatches stay available without competing with the frame controls. */}
          <details className="editor-background-advanced">
            <summary>Brand colors</summary>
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
          </details>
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
                    className="w-full h-8 rounded-md cursor-pointer border border-black/10 bg-transparent dark:border-white/10"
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
                    className="w-full h-8 rounded-md cursor-pointer border border-black/10 bg-transparent dark:border-white/10"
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
                        "px-2 py-1.5 rounded-md text-[10px] font-medium border border-black/10 hover:border-black/25 transition dark:border-white/10 dark:hover:border-white/30",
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
              "w-full px-2 py-1.5 rounded-md text-[10px] font-medium border border-black/10 hover:border-black/25 transition text-foreground/50 dark:border-white/10 dark:hover:border-white/30",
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
                    : "border-black/10 hover:border-black/25 dark:border-white/10 dark:hover:border-white/30"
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

          {/* Shader-specific parameter controls */}
          <div className="space-y-2 pt-1">
            {shaderKind === "linewaves" && (
              <>
                <SliderRow label="Inner Lines" value={[shaderConfig.linewaves.innerLineCount]} onChange={([v]) => onShaderConfigChange({ linewaves: { ...shaderConfig.linewaves, innerLineCount: v } })} min={4} max={64} />
                <SliderRow label="Outer Lines" value={[shaderConfig.linewaves.outerLineCount]} onChange={([v]) => onShaderConfigChange({ linewaves: { ...shaderConfig.linewaves, outerLineCount: v } })} min={4} max={64} />
                <SliderRow label="Warp" value={[shaderConfig.linewaves.warpIntensity]} onChange={([v]) => onShaderConfigChange({ linewaves: { ...shaderConfig.linewaves, warpIntensity: v } })} min={0} max={200} unit="%" />
                <SliderRow label="Speed" value={[shaderConfig.linewaves.speed]} onChange={([v]) => onShaderConfigChange({ linewaves: { ...shaderConfig.linewaves, speed: v } })} min={0} max={100} />
                <SliderRow label="Color Cycle" value={[shaderConfig.linewaves.colorCycleSpeed]} onChange={([v]) => onShaderConfigChange({ linewaves: { ...shaderConfig.linewaves, colorCycleSpeed: v } })} min={0} max={200} unit="%" />
                <SliderRow label="Brightness" value={[shaderConfig.linewaves.brightness]} onChange={([v]) => onShaderConfigChange({ linewaves: { ...shaderConfig.linewaves, brightness: v } })} min={0} max={100} unit="%" />
                <SliderRow label="Rotation" value={[Math.round(shaderConfig.linewaves.rotation + 180)]} onChange={([v]) => onShaderConfigChange({ linewaves: { ...shaderConfig.linewaves, rotation: v - 180 } })} min={-180} max={180} unit="deg" />
                <div className="grid grid-cols-3 gap-2">
                  {[shaderConfig.linewaves.color1, shaderConfig.linewaves.color2, shaderConfig.linewaves.color3].map((c, i) => (
                    <div key={i}>
                      <div className="text-[10px] text-foreground/40 mb-0.5">Color {i + 1}</div>
                      <input
                        type="color"
                        value={c}
                        onChange={(e) => {
                          const key = `color${i + 1}` as "color1" | "color2" | "color3";
                          onShaderConfigChange({ linewaves: { ...shaderConfig.linewaves, [key]: e.target.value } });
                        }}
                        className="w-full h-8 rounded-md cursor-pointer border border-black/10 bg-transparent dark:border-white/10"
                      />
                    </div>
                  ))}
                </div>
              </>
            )}
            {shaderKind === "dotfield" && (
              <>
                <SliderRow label="Dot Radius" value={[shaderConfig.dotfield.dotRadius]} onChange={([v]) => onShaderConfigChange({ dotfield: { ...shaderConfig.dotfield, dotRadius: v } })} min={0} max={100} />
                <SliderRow label="Dot Spacing" value={[shaderConfig.dotfield.dotSpacing]} onChange={([v]) => onShaderConfigChange({ dotfield: { ...shaderConfig.dotfield, dotSpacing: v } })} min={0} max={100} />
                <SliderRow label="Wave" value={[shaderConfig.dotfield.waveAmplitude]} onChange={([v]) => onShaderConfigChange({ dotfield: { ...shaderConfig.dotfield, waveAmplitude: v } })} min={0} max={100} />
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <div className="text-[10px] text-foreground/40 mb-0.5">From</div>
                    <input
                      type="color"
                      value={shaderConfig.dotfield.gradientFrom}
                      onChange={(e) => onShaderConfigChange({ dotfield: { ...shaderConfig.dotfield, gradientFrom: e.target.value } })}
                      className="w-full h-8 rounded-md cursor-pointer border border-black/10 bg-transparent dark:border-white/10"
                    />
                  </div>
                  <div>
                    <div className="text-[10px] text-foreground/40 mb-0.5">To</div>
                    <input
                      type="color"
                      value={shaderConfig.dotfield.gradientTo}
                      onChange={(e) => onShaderConfigChange({ dotfield: { ...shaderConfig.dotfield, gradientTo: e.target.value } })}
                      className="w-full h-8 rounded-md cursor-pointer border border-black/10 bg-transparent dark:border-white/10"
                    />
                  </div>
                </div>
              </>
            )}
            {shaderKind === "liquidchrome" && (
              <>
                <SliderRow label="Speed" value={[shaderConfig.liquidchrome.speed]} onChange={([v]) => onShaderConfigChange({ liquidchrome: { ...shaderConfig.liquidchrome, speed: v } })} min={0} max={100} />
                <SliderRow label="Amplitude" value={[shaderConfig.liquidchrome.amplitude]} onChange={([v]) => onShaderConfigChange({ liquidchrome: { ...shaderConfig.liquidchrome, amplitude: v } })} min={0} max={100} />
                <SliderRow label="Frequency X" value={[shaderConfig.liquidchrome.frequencyX]} onChange={([v]) => onShaderConfigChange({ liquidchrome: { ...shaderConfig.liquidchrome, frequencyX: v } })} min={0} max={100} />
                <SliderRow label="Frequency Y" value={[shaderConfig.liquidchrome.frequencyY]} onChange={([v]) => onShaderConfigChange({ liquidchrome: { ...shaderConfig.liquidchrome, frequencyY: v } })} min={0} max={100} />
                <div>
                  <div className="text-[10px] text-foreground/40 mb-0.5">Base Color</div>
                  <input
                    type="color"
                    value={shaderConfig.liquidchrome.baseColor}
                    onChange={(e) => onShaderConfigChange({ liquidchrome: { ...shaderConfig.liquidchrome, baseColor: e.target.value } })}
                    className="w-full h-8 rounded-md cursor-pointer border border-black/10 bg-transparent dark:border-white/10"
                  />
                </div>
              </>
            )}
            {shaderKind === "balatro" && (
              <>
                <SliderRow label="Spin Rotation" value={[shaderConfig.balatro.spinRotation]} onChange={([v]) => onShaderConfigChange({ balatro: { ...shaderConfig.balatro, spinRotation: v } })} min={-100} max={100} />
                <SliderRow label="Spin Speed" value={[shaderConfig.balatro.spinSpeed]} onChange={([v]) => onShaderConfigChange({ balatro: { ...shaderConfig.balatro, spinSpeed: v } })} min={0} max={100} />
                <SliderRow label="Contrast" value={[shaderConfig.balatro.contrast]} onChange={([v]) => onShaderConfigChange({ balatro: { ...shaderConfig.balatro, contrast: v } })} min={0} max={100} />
                <SliderRow label="Lighting" value={[shaderConfig.balatro.lighting]} onChange={([v]) => onShaderConfigChange({ balatro: { ...shaderConfig.balatro, lighting: v } })} min={0} max={100} />
                <SliderRow label="Spin Amount" value={[shaderConfig.balatro.spinAmount]} onChange={([v]) => onShaderConfigChange({ balatro: { ...shaderConfig.balatro, spinAmount: v } })} min={0} max={100} />
                <SliderRow label="Pixel Filter" value={[shaderConfig.balatro.pixelFilter]} onChange={([v]) => onShaderConfigChange({ balatro: { ...shaderConfig.balatro, pixelFilter: v } })} min={0} max={100} />
                <SliderRow label="Spin Ease" value={[shaderConfig.balatro.spinEase]} onChange={([v]) => onShaderConfigChange({ balatro: { ...shaderConfig.balatro, spinEase: v } })} min={0} max={200} />
                <div className="flex items-center justify-between">
                  <span className="text-[11px] text-foreground/50">Auto Rotate</span>
                  <Switch
                    checked={shaderConfig.balatro.isRotate}
                    onCheckedChange={(v) => onShaderConfigChange({ balatro: { ...shaderConfig.balatro, isRotate: v } })}
                  />
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {[shaderConfig.balatro.color1, shaderConfig.balatro.color2, shaderConfig.balatro.color3].map((c, i) => (
                    <div key={i}>
                      <div className="text-[10px] text-foreground/40 mb-0.5">Color {i + 1}</div>
                      <input
                        type="color"
                        value={c}
                        onChange={(e) => {
                          const key = `color${i + 1}` as "color1" | "color2" | "color3";
                          onShaderConfigChange({ balatro: { ...shaderConfig.balatro, [key]: e.target.value } });
                        }}
                        className="w-full h-8 rounded-md cursor-pointer border border-black/10 bg-transparent dark:border-white/10"
                      />
                    </div>
                  ))}
                </div>
              </>
            )}
            {shaderKind === "waves" && (
              <>
                <SliderRow label="Wave Speed X" value={[shaderConfig.waves.waveSpeedX]} onChange={([v]) => onShaderConfigChange({ waves: { ...shaderConfig.waves, waveSpeedX: v } })} min={0} max={100} />
                <SliderRow label="Wave Speed Y" value={[shaderConfig.waves.waveSpeedY]} onChange={([v]) => onShaderConfigChange({ waves: { ...shaderConfig.waves, waveSpeedY: v } })} min={0} max={100} />
                <SliderRow label="Amplitude X" value={[shaderConfig.waves.waveAmpX]} onChange={([v]) => onShaderConfigChange({ waves: { ...shaderConfig.waves, waveAmpX: v } })} min={0} max={100} />
                <SliderRow label="Amplitude Y" value={[shaderConfig.waves.waveAmpY]} onChange={([v]) => onShaderConfigChange({ waves: { ...shaderConfig.waves, waveAmpY: v } })} min={0} max={100} />
                <SliderRow label="X Gap" value={[shaderConfig.waves.xGap]} onChange={([v]) => onShaderConfigChange({ waves: { ...shaderConfig.waves, xGap: v } })} min={0} max={100} />
                <SliderRow label="Y Gap" value={[shaderConfig.waves.yGap]} onChange={([v]) => onShaderConfigChange({ waves: { ...shaderConfig.waves, yGap: v } })} min={0} max={100} />
                <SliderRow label="Friction" value={[shaderConfig.waves.friction]} onChange={([v]) => onShaderConfigChange({ waves: { ...shaderConfig.waves, friction: v } })} min={0} max={100} />
                <SliderRow label="Tension" value={[shaderConfig.waves.tension]} onChange={([v]) => onShaderConfigChange({ waves: { ...shaderConfig.waves, tension: v } })} min={0} max={100} />
                <SliderRow label="Cursor Move" value={[shaderConfig.waves.maxCursorMove]} onChange={([v]) => onShaderConfigChange({ waves: { ...shaderConfig.waves, maxCursorMove: v } })} min={0} max={200} />
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <div className="text-[10px] text-foreground/40 mb-0.5">Line Color</div>
                    <input
                      type="color"
                      value={shaderConfig.waves.lineColor}
                      onChange={(e) => onShaderConfigChange({ waves: { ...shaderConfig.waves, lineColor: e.target.value } })}
                      className="w-full h-8 rounded-md cursor-pointer border border-black/10 bg-transparent dark:border-white/10"
                    />
                  </div>
                  <div>
                    <div className="text-[10px] text-foreground/40 mb-0.5">Background</div>
                    <input
                      type="color"
                      value={shaderConfig.waves.backgroundColor === "transparent" ? "#000000" : shaderConfig.waves.backgroundColor}
                      onChange={(e) => onShaderConfigChange({ waves: { ...shaderConfig.waves, backgroundColor: e.target.value } })}
                      className="w-full h-8 rounded-md cursor-pointer border border-black/10 bg-transparent dark:border-white/10"
                    />
                  </div>
                </div>
              </>
            )}
            {shaderKind === "iridescence" && (
              <>
                <SliderRow label="Speed" value={[shaderConfig.iridescence.speed]} onChange={([v]) => onShaderConfigChange({ iridescence: { ...shaderConfig.iridescence, speed: v } })} min={0} max={100} />
                <SliderRow label="Amplitude" value={[shaderConfig.iridescence.amplitude]} onChange={([v]) => onShaderConfigChange({ iridescence: { ...shaderConfig.iridescence, amplitude: v } })} min={0} max={100} />
                <div>
                  <div className="text-[10px] text-foreground/40 mb-0.5">Color</div>
                  <input
                    type="color"
                    value={shaderConfig.iridescence.color}
                    onChange={(e) => onShaderConfigChange({ iridescence: { ...shaderConfig.iridescence, color: e.target.value } })}
                    className="w-full h-8 rounded-md cursor-pointer border border-black/10 bg-transparent dark:border-white/10"
                  />
                </div>
              </>
            )}
            {shaderKind === "threads" && (
              <>
                <SliderRow label="Amplitude" value={[shaderConfig.threads.amplitude]} onChange={([v]) => onShaderConfigChange({ threads: { ...shaderConfig.threads, amplitude: v } })} min={0} max={100} />
                <SliderRow label="Distance" value={[shaderConfig.threads.distance]} onChange={([v]) => onShaderConfigChange({ threads: { ...shaderConfig.threads, distance: v } })} min={0} max={100} />
                <div>
                  <div className="text-[10px] text-foreground/40 mb-0.5">Color</div>
                  <input
                    type="color"
                    value={shaderConfig.threads.color}
                    onChange={(e) => onShaderConfigChange({ threads: { ...shaderConfig.threads, color: e.target.value } })}
                    className="w-full h-8 rounded-md cursor-pointer border border-black/10 bg-transparent dark:border-white/10"
                  />
                </div>
              </>
            )}
            {shaderKind === "faultyterminal" && (
              <>
                <SliderRow label="Scale" value={[shaderConfig.faultyterminal.scale]} onChange={([v]) => onShaderConfigChange({ faultyterminal: { ...shaderConfig.faultyterminal, scale: v } })} min={0} max={100} />
                <SliderRow label="Digit Size" value={[shaderConfig.faultyterminal.digitSize]} onChange={([v]) => onShaderConfigChange({ faultyterminal: { ...shaderConfig.faultyterminal, digitSize: v } })} min={0} max={100} />
                <SliderRow label="Scanlines" value={[shaderConfig.faultyterminal.scanlineIntensity]} onChange={([v]) => onShaderConfigChange({ faultyterminal: { ...shaderConfig.faultyterminal, scanlineIntensity: v } })} min={0} max={100} />
                <SliderRow label="Glitch" value={[shaderConfig.faultyterminal.glitchAmount]} onChange={([v]) => onShaderConfigChange({ faultyterminal: { ...shaderConfig.faultyterminal, glitchAmount: v } })} min={0} max={100} />
                <SliderRow label="Flicker" value={[shaderConfig.faultyterminal.flickerAmount]} onChange={([v]) => onShaderConfigChange({ faultyterminal: { ...shaderConfig.faultyterminal, flickerAmount: v } })} min={0} max={100} />
                <SliderRow label="Noise" value={[shaderConfig.faultyterminal.noiseAmp]} onChange={([v]) => onShaderConfigChange({ faultyterminal: { ...shaderConfig.faultyterminal, noiseAmp: v } })} min={0} max={100} />
                <SliderRow label="Chromatic" value={[shaderConfig.faultyterminal.chromaticAberration]} onChange={([v]) => onShaderConfigChange({ faultyterminal: { ...shaderConfig.faultyterminal, chromaticAberration: v } })} min={0} max={100} />
                <SliderRow label="Dither" value={[shaderConfig.faultyterminal.dither]} onChange={([v]) => onShaderConfigChange({ faultyterminal: { ...shaderConfig.faultyterminal, dither: v } })} min={0} max={100} />
                <SliderRow label="Curvature" value={[shaderConfig.faultyterminal.curvature]} onChange={([v]) => onShaderConfigChange({ faultyterminal: { ...shaderConfig.faultyterminal, curvature: v } })} min={0} max={100} />
                <SliderRow label="Brightness" value={[shaderConfig.faultyterminal.brightness]} onChange={([v]) => onShaderConfigChange({ faultyterminal: { ...shaderConfig.faultyterminal, brightness: v } })} min={0} max={200} />
                <SliderRow label="Time Scale" value={[shaderConfig.faultyterminal.timeScale]} onChange={([v]) => onShaderConfigChange({ faultyterminal: { ...shaderConfig.faultyterminal, timeScale: v } })} min={0} max={100} />
                <div>
                  <div className="text-[10px] text-foreground/40 mb-0.5">Tint</div>
                  <input
                    type="color"
                    value={shaderConfig.faultyterminal.tint}
                    onChange={(e) => onShaderConfigChange({ faultyterminal: { ...shaderConfig.faultyterminal, tint: e.target.value } })}
                    className="w-full h-8 rounded-md cursor-pointer border border-black/10 bg-transparent dark:border-white/10"
                  />
                </div>
              </>
            )}
            {shaderKind === "dither" && (
              <>
                <SliderRow label="Wave Speed" value={[shaderConfig.dither.waveSpeed]} onChange={([v]) => onShaderConfigChange({ dither: { ...shaderConfig.dither, waveSpeed: v } })} min={0} max={100} />
                <SliderRow label="Wave Frequency" value={[shaderConfig.dither.waveFrequency]} onChange={([v]) => onShaderConfigChange({ dither: { ...shaderConfig.dither, waveFrequency: v } })} min={0} max={100} />
                <SliderRow label="Wave Amplitude" value={[shaderConfig.dither.waveAmplitude]} onChange={([v]) => onShaderConfigChange({ dither: { ...shaderConfig.dither, waveAmplitude: v } })} min={0} max={100} />
                <SliderRow label="Colors" value={[shaderConfig.dither.colorNum]} onChange={([v]) => onShaderConfigChange({ dither: { ...shaderConfig.dither, colorNum: v } })} min={2} max={16} />
                <SliderRow label="Pixel Size" value={[shaderConfig.dither.pixelSize]} onChange={([v]) => onShaderConfigChange({ dither: { ...shaderConfig.dither, pixelSize: v } })} min={1} max={100} />
                <div>
                  <div className="text-[10px] text-foreground/40 mb-0.5">Wave Color</div>
                  <input
                    type="color"
                    value={shaderConfig.dither.waveColor}
                    onChange={(e) => onShaderConfigChange({ dither: { ...shaderConfig.dither, waveColor: e.target.value } })}
                    className="w-full h-8 rounded-md cursor-pointer border border-black/10 bg-transparent dark:border-white/10"
                  />
                </div>
              </>
            )}
            {shaderKind === "galaxy" && (
              <>
                <SliderRow label="Star Speed" value={[shaderConfig.galaxy.starSpeed]} onChange={([v]) => onShaderConfigChange({ galaxy: { ...shaderConfig.galaxy, starSpeed: v } })} min={0} max={100} />
                <SliderRow label="Density" value={[shaderConfig.galaxy.density]} onChange={([v]) => onShaderConfigChange({ galaxy: { ...shaderConfig.galaxy, density: v } })} min={0} max={100} />
                <SliderRow label="Hue Shift" value={[shaderConfig.galaxy.hueShift]} onChange={([v]) => onShaderConfigChange({ galaxy: { ...shaderConfig.galaxy, hueShift: v } })} min={0} max={360} />
                <SliderRow label="Speed" value={[shaderConfig.galaxy.speed]} onChange={([v]) => onShaderConfigChange({ galaxy: { ...shaderConfig.galaxy, speed: v } })} min={0} max={100} />
                <SliderRow label="Glow" value={[shaderConfig.galaxy.glowIntensity]} onChange={([v]) => onShaderConfigChange({ galaxy: { ...shaderConfig.galaxy, glowIntensity: v } })} min={0} max={100} />
                <SliderRow label="Saturation" value={[shaderConfig.galaxy.saturation]} onChange={([v]) => onShaderConfigChange({ galaxy: { ...shaderConfig.galaxy, saturation: v } })} min={0} max={100} />
                <SliderRow label="Twinkle" value={[shaderConfig.galaxy.twinkleIntensity]} onChange={([v]) => onShaderConfigChange({ galaxy: { ...shaderConfig.galaxy, twinkleIntensity: v } })} min={0} max={100} />
                <SliderRow label="Rotation" value={[shaderConfig.galaxy.rotationSpeed]} onChange={([v]) => onShaderConfigChange({ galaxy: { ...shaderConfig.galaxy, rotationSpeed: v } })} min={0} max={100} />
                <SliderRow label="Repulsion" value={[shaderConfig.galaxy.repulsionStrength]} onChange={([v]) => onShaderConfigChange({ galaxy: { ...shaderConfig.galaxy, repulsionStrength: v } })} min={0} max={100} />
                <div className="flex items-center justify-between">
                  <span className="text-[11px] text-foreground/50">Transparent</span>
                  <Switch
                    checked={shaderConfig.galaxy.transparent}
                    onCheckedChange={(v) => onShaderConfigChange({ galaxy: { ...shaderConfig.galaxy, transparent: v } })}
                  />
                </div>
              </>
            )}
            {shaderKind === "beams" && (
              <>
                <SliderRow label="Beam Width" value={[shaderConfig.beams.beamWidth]} onChange={([v]) => onShaderConfigChange({ beams: { ...shaderConfig.beams, beamWidth: v } })} min={1} max={100} />
                <SliderRow label="Beam Count" value={[shaderConfig.beams.beamNumber]} onChange={([v]) => onShaderConfigChange({ beams: { ...shaderConfig.beams, beamNumber: v } })} min={1} max={32} />
                <SliderRow label="Speed" value={[shaderConfig.beams.speed]} onChange={([v]) => onShaderConfigChange({ beams: { ...shaderConfig.beams, speed: v } })} min={0} max={100} />
                <SliderRow label="Noise" value={[shaderConfig.beams.noiseIntensity]} onChange={([v]) => onShaderConfigChange({ beams: { ...shaderConfig.beams, noiseIntensity: v } })} min={0} max={100} />
                <SliderRow label="Scale" value={[shaderConfig.beams.scale]} onChange={([v]) => onShaderConfigChange({ beams: { ...shaderConfig.beams, scale: v } })} min={0} max={100} />
                <SliderRow label="Rotation" value={[Math.round(shaderConfig.beams.rotation + 180)]} onChange={([v]) => onShaderConfigChange({ beams: { ...shaderConfig.beams, rotation: v - 180 } })} min={0} max={360} unit="deg" />
                <div>
                  <div className="text-[10px] text-foreground/40 mb-0.5">Light Color</div>
                  <input
                    type="color"
                    value={shaderConfig.beams.lightColor}
                    onChange={(e) => onShaderConfigChange({ beams: { ...shaderConfig.beams, lightColor: e.target.value } })}
                    className="w-full h-8 rounded-md cursor-pointer border border-black/10 bg-transparent dark:border-white/10"
                  />
                </div>
              </>
            )}
            {shaderKind === "gradientblinds" && (
              <>
                <SliderRow label="Blind Count" value={[shaderConfig.gradientblinds.blindCount]} onChange={([v]) => onShaderConfigChange({ gradientblinds: { ...shaderConfig.gradientblinds, blindCount: v } })} min={1} max={64} />
                <SliderRow label="Angle" value={[Math.round(shaderConfig.gradientblinds.angle + 180)]} onChange={([v]) => onShaderConfigChange({ gradientblinds: { ...shaderConfig.gradientblinds, angle: v - 180 } })} min={0} max={360} unit="deg" />
                <SliderRow label="Noise" value={[shaderConfig.gradientblinds.noise]} onChange={([v]) => onShaderConfigChange({ gradientblinds: { ...shaderConfig.gradientblinds, noise: v } })} min={0} max={100} />
                <SliderRow label="Spotlight Radius" value={[shaderConfig.gradientblinds.spotlightRadius]} onChange={([v]) => onShaderConfigChange({ gradientblinds: { ...shaderConfig.gradientblinds, spotlightRadius: v } })} min={0} max={100} />
                <SliderRow label="Spotlight Softness" value={[shaderConfig.gradientblinds.spotlightSoftness]} onChange={([v]) => onShaderConfigChange({ gradientblinds: { ...shaderConfig.gradientblinds, spotlightSoftness: v } })} min={1} max={100} />
                <SliderRow label="Spotlight Opacity" value={[shaderConfig.gradientblinds.spotlightOpacity]} onChange={([v]) => onShaderConfigChange({ gradientblinds: { ...shaderConfig.gradientblinds, spotlightOpacity: v } })} min={0} max={100} />
                <SliderRow label="Distort" value={[shaderConfig.gradientblinds.distortAmount]} onChange={([v]) => onShaderConfigChange({ gradientblinds: { ...shaderConfig.gradientblinds, distortAmount: v } })} min={0} max={100} />
                <div className="flex items-center justify-between">
                  <span className="text-[11px] text-foreground/50">Mirror Gradient</span>
                  <Switch
                    checked={shaderConfig.gradientblinds.mirrorGradient}
                    onCheckedChange={(v) => onShaderConfigChange({ gradientblinds: { ...shaderConfig.gradientblinds, mirrorGradient: v } })}
                  />
                </div>
                <div>
                  <div className="text-[10px] text-foreground/40 mb-1">Shine Direction</div>
                  <div className="grid grid-cols-2 gap-1">
                    {(["left", "right"] as const).map((dir) => (
                      <button
                        key={dir}
                        className={cn(
                          "px-2 py-1.5 rounded-md text-[10px] font-medium border border-black/10 hover:border-black/25 transition dark:border-white/10 dark:hover:border-white/30",
                          shaderConfig.gradientblinds.shineDirection === dir ? "bg-foreground/10 text-foreground/80" : "text-foreground/50"
                        )}
                        onClick={() => onShaderConfigChange({ gradientblinds: { ...shaderConfig.gradientblinds, shineDirection: dir } })}
                      >
                        {dir.charAt(0).toUpperCase() + dir.slice(1)}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {(shaderConfig.gradientblinds.gradientColors.length < 3
                    ? [...shaderConfig.gradientblinds.gradientColors, "#000000"]
                    : shaderConfig.gradientblinds.gradientColors
                  ).slice(0, 3).map((c, i) => (
                    <div key={i}>
                      <div className="text-[10px] text-foreground/40 mb-0.5">Color {i + 1}</div>
                      <input
                        type="color"
                        value={c}
                        onChange={(e) => {
                          const next = [...shaderConfig.gradientblinds.gradientColors];
                          next[i] = e.target.value;
                          onShaderConfigChange({ gradientblinds: { ...shaderConfig.gradientblinds, gradientColors: next } });
                        }}
                        className="w-full h-8 rounded-md cursor-pointer border border-black/10 bg-transparent dark:border-white/10"
                      />
                    </div>
                  ))}
                </div>
              </>
            )}
            {shaderKind === "rbAurora" && (
              <>
                <SliderRow label="Amplitude" value={[shaderConfig.rbAurora.amplitude]} onChange={([v]) => onShaderConfigChange({ rbAurora: { ...shaderConfig.rbAurora, amplitude: v } })} min={0} max={100} />
                <SliderRow label="Blend" value={[shaderConfig.rbAurora.blend]} onChange={([v]) => onShaderConfigChange({ rbAurora: { ...shaderConfig.rbAurora, blend: v } })} min={0} max={100} />
                <SliderRow label="Speed" value={[shaderConfig.rbAurora.speed]} onChange={([v]) => onShaderConfigChange({ rbAurora: { ...shaderConfig.rbAurora, speed: v } })} min={0} max={100} />
                <div className="grid grid-cols-3 gap-2">
                  {shaderConfig.rbAurora.colorStops.slice(0, 3).map((c, i) => (
                    <div key={i}>
                      <div className="text-[10px] text-foreground/40 mb-0.5">Stop {i + 1}</div>
                      <input
                        type="color"
                        value={c}
                        onChange={(e) => {
                          const next = [...shaderConfig.rbAurora.colorStops];
                          next[i] = e.target.value;
                          onShaderConfigChange({ rbAurora: { ...shaderConfig.rbAurora, colorStops: next } });
                        }}
                        className="w-full h-8 rounded-md cursor-pointer border border-black/10 bg-transparent dark:border-white/10"
                      />
                    </div>
                  ))}
                </div>
              </>
            )}
            {shaderKind === "softaurora" && (
              <>
                <SliderRow label="Speed" value={[shaderConfig.softaurora.speed]} onChange={([v]) => onShaderConfigChange({ softaurora: { ...shaderConfig.softaurora, speed: v } })} min={0} max={100} />
                <SliderRow label="Scale" value={[shaderConfig.softaurora.scale]} onChange={([v]) => onShaderConfigChange({ softaurora: { ...shaderConfig.softaurora, scale: v } })} min={0} max={100} />
                <SliderRow label="Brightness" value={[shaderConfig.softaurora.brightness]} onChange={([v]) => onShaderConfigChange({ softaurora: { ...shaderConfig.softaurora, brightness: v } })} min={0} max={200} />
                <SliderRow label="Noise Freq" value={[shaderConfig.softaurora.noiseFrequency]} onChange={([v]) => onShaderConfigChange({ softaurora: { ...shaderConfig.softaurora, noiseFrequency: v } })} min={0} max={100} />
                <SliderRow label="Noise Amp" value={[shaderConfig.softaurora.noiseAmplitude]} onChange={([v]) => onShaderConfigChange({ softaurora: { ...shaderConfig.softaurora, noiseAmplitude: v } })} min={0} max={100} />
                <SliderRow label="Band Height" value={[shaderConfig.softaurora.bandHeight]} onChange={([v]) => onShaderConfigChange({ softaurora: { ...shaderConfig.softaurora, bandHeight: v } })} min={0} max={100} />
                <SliderRow label="Band Spread" value={[shaderConfig.softaurora.bandSpread]} onChange={([v]) => onShaderConfigChange({ softaurora: { ...shaderConfig.softaurora, bandSpread: v } })} min={0} max={100} />
                <SliderRow label="Octave Decay" value={[shaderConfig.softaurora.octaveDecay]} onChange={([v]) => onShaderConfigChange({ softaurora: { ...shaderConfig.softaurora, octaveDecay: v } })} min={0} max={100} />
                <SliderRow label="Layer Offset" value={[shaderConfig.softaurora.layerOffset]} onChange={([v]) => onShaderConfigChange({ softaurora: { ...shaderConfig.softaurora, layerOffset: v } })} min={0} max={100} />
                <SliderRow label="Color Speed" value={[shaderConfig.softaurora.colorSpeed]} onChange={([v]) => onShaderConfigChange({ softaurora: { ...shaderConfig.softaurora, colorSpeed: v } })} min={0} max={100} />
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <div className="text-[10px] text-foreground/40 mb-0.5">Color 1</div>
                    <input
                      type="color"
                      value={shaderConfig.softaurora.color1}
                      onChange={(e) => onShaderConfigChange({ softaurora: { ...shaderConfig.softaurora, color1: e.target.value } })}
                      className="w-full h-8 rounded-md cursor-pointer border border-black/10 bg-transparent dark:border-white/10"
                    />
                  </div>
                  <div>
                    <div className="text-[10px] text-foreground/40 mb-0.5">Color 2</div>
                    <input
                      type="color"
                      value={shaderConfig.softaurora.color2}
                      onChange={(e) => onShaderConfigChange({ softaurora: { ...shaderConfig.softaurora, color2: e.target.value } })}
                      className="w-full h-8 rounded-md cursor-pointer border border-black/10 bg-transparent dark:border-white/10"
                    />
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      <div className="h-px bg-black/10 dark:bg-white/10" />

      {/* Preset collections remain available as an optional disclosure. */}
      <details className="editor-background-advanced">
        <summary>Preset styles</summary>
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
      </details>

      <div className="h-px bg-black/10 dark:bg-white/10" />

      {/* Preserve the existing detailed controls while keeping the reference's
          background and frame choices at the top of the inspector. */}
      <details className="editor-background-advanced">
        <summary>Effects, shadow and animation</summary>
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

      <div className="h-px bg-black/10 dark:bg-white/10" />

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
                  : "border-black/10 text-foreground/50 hover:border-black/25 dark:border-white/10 dark:hover:border-white/30"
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

      <div className="h-px bg-black/10 dark:bg-white/10" />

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
                className="w-full h-8 rounded-md cursor-pointer border border-black/10 bg-transparent dark:border-white/10"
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

      <div className="h-px bg-black/10 dark:bg-white/10" />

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

      </details>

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
