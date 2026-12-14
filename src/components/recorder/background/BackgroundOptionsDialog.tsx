import React, { useEffect, useMemo, useRef, useState } from "react";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Slider as StudioSlider, SwitchRow } from "@/components/ui/studio-foundations";
import { cn } from "@/lib/utils";
import ColorPicker from "./ColorPicker";
import { SHADER_LIBRARY, ShaderControls } from "./shaderControls";
import {
  type AnimationKind,
  type BackgroundAnimationConfig,
  type BackgroundEffects,
  type BackgroundMode,
  type BackgroundPreset,
  type CardShadowConfig,
  type CardShadowPresetId,
  type GlassLayerConfig,
  type GradientStop,
  type GradientType,
  type SceneBackgroundFill,
  type SceneTheme,
  type ShaderConfig,
  type ShaderKind,
  BACKGROUND_PRESETS,
  BRAND_COLORS,
  CARD_SHADOW_PRESETS,
  DEFAULT_ANIMATION,
  DEFAULT_EFFECTS,
  DEFAULT_GLASS,
  DEFAULT_SCENE_BACKGROUND_ID,
  QUICK_GRADIENT_PRESETS,
  RADIAL_GRADIENT_PRESETS,
  SCENE_BACKGROUND_PRESETS,
  backgroundFillToCss,
  getSceneBackgroundPreset,
} from "@/lib/editorScene";

export interface BackgroundOptionsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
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

type TabId = "solid" | "gradient" | "shader" | "brand" | "presets";

const TABS: { label: string; value: TabId }[] = [
  { label: "Solid", value: "solid" },
  { label: "Gradient", value: "gradient" },
  { label: "Shader", value: "shader" },
  { label: "Brand", value: "brand" },
  { label: "Presets", value: "presets" },
];

const SOLID_SWATCHES = [
  { name: "Warm sand", color: "#F4E9D8" },
  { name: "Cloud blue", color: "#D7E5F3" },
  { name: "Soft mint", color: "#DDEEE4" },
  { name: "Blush", color: "#F2DDE3" },
  { name: "Lavender", color: "#E7E0F0" },
  { name: "Butter", color: "#F8E5C0" },
  { name: "Paper", color: "#FAFAFA" },
  { name: "White", color: "#FFFFFF" },
  { name: "Charcoal", color: "#292B30" },
  { name: "Ink", color: "#15171C" },
  { name: "Deep violet", color: "#30254F" },
  { name: "Forest", color: "#1F3A2E" },
  { name: "Coral", color: "#FF7268" },
  { name: "Cobalt", color: "#4075D8" },
  { name: "Sage", color: "#A7C4A0" },
  { name: "Stone", color: "#B9B7B2" },
] as const;

const DEFAULT_STOPS: GradientStop[] = [
  { offset: 0, color: "#6366F1" },
  { offset: 1, color: "#EC4899" },
];

const RADIAL_POSITIONS = [
  { label: "Top left", value: "top left" },
  { label: "Top right", value: "top right" },
  { label: "Center", value: "center" },
  { label: "Bottom left", value: "bottom left" },
  { label: "Bottom right", value: "bottom right" },
];

const SHADOW_PRESETS: { id: Exclude<CardShadowPresetId, "custom">; label: string }[] = [
  { id: "soft", label: "Soft" },
  { id: "medium", label: "Medium" },
  { id: "strong", label: "Strong" },
  { id: "floating", label: "Float" },
  { id: "cinematic", label: "Cinema" },
];

const ANIMATION_KINDS: { value: AnimationKind; label: string }[] = [
  { value: "gradient-shift", label: "Gradient shift" },
  { value: "aurora-flow", label: "Aurora flow" },
  { value: "particle-drift", label: "Particle drift" },
  { value: "liquid-flow", label: "Liquid flow" },
  { value: "wave-motion", label: "Wave motion" },
];

const PRESET_CATEGORY_LABELS: Record<BackgroundPreset["category"], string> = {
  minimal: "Minimal",
  modern: "Modern",
  presentation: "Presentation",
  creative: "Creative",
};

const HEX_RE = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;

function toColorInput(color: string): string {
  if (/^#[0-9a-f]{6}$/i.test(color)) return color;
  if (/^#[0-9a-f]{3}$/i.test(color)) {
    return `#${color.slice(1).split("").map((ch) => ch + ch).join("")}`;
  }
  return "#000000";
}

function sameFill(a: SceneBackgroundFill, b: SceneBackgroundFill): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function tabForMode(mode: BackgroundMode): TabId {
  if (mode === "shader") return "shader";
  if (mode === "gradient") return "gradient";
  return "solid";
}

function gradientStopsOf(fill: SceneBackgroundFill): GradientStop[] | null {
  if (fill.kind === "linear-gradient" || fill.kind === "multi-stop-gradient" || fill.kind === "radial-gradient") {
    return fill.stops;
  }
  return null;
}

function effectsChanged(effects: BackgroundEffects): number {
  return (Object.keys(DEFAULT_EFFECTS) as (keyof BackgroundEffects)[]).filter(
    (key) => key !== "noiseScale" && key !== "vignetteRadius" && effects[key] !== DEFAULT_EFFECTS[key],
  ).length;
}

/* ------------------------------------------------------------------ */
/* Small building blocks                                               */
/* ------------------------------------------------------------------ */

function Swatch({
  label,
  background,
  selected,
  onSelect,
  className,
  children,
}: {
  label: string;
  background: string;
  selected: boolean;
  onSelect: () => void;
  className?: string;
  children?: React.ReactNode;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      aria-label={label}
      title={label}
      data-selected={selected}
      className={cn("sr-bg-swatch", className)}
      style={{ background }}
      onClick={onSelect}
    >
      {children}
    </button>
  );
}

function Group({
  title,
  summary,
  defaultOpen = false,
  action,
  children,
}: {
  title: string;
  summary?: string;
  defaultOpen?: boolean;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const bodyId = React.useId();
  return (
    <section className="sr-bg-group" data-open={open}>
      <div className="sr-bg-group__head">
        <button type="button" className="sr-bg-group__toggle" aria-expanded={open} aria-controls={bodyId} onClick={() => setOpen((value) => !value)}>
          <svg className="sr-bg-group__chevron" width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M4.5 2.5L8 6l-3.5 3.5" />
          </svg>
          <span className="sr-bg-group__title">{title}</span>
          {summary && <span className="sr-bg-group__summary">{summary}</span>}
        </button>
        {open && action}
      </div>
      {open && (
        <div id={bodyId} className="sr-bg-group__body">
          {children}
        </div>
      )}
    </section>
  );
}

function FieldLabel({ children, action }: { children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="sr-bg-field-label">
      <span>{children}</span>
      {action}
    </div>
  );
}

function HexField({ value, onCommit, label }: { value: string; onCommit: (hex: string) => void; label: string }) {
  const [draft, setDraft] = useState(value.toUpperCase());
  useEffect(() => setDraft(value.toUpperCase()), [value]);
  const commit = () => {
    const next = draft.trim().startsWith("#") ? draft.trim() : `#${draft.trim()}`;
    if (HEX_RE.test(next)) onCommit(toColorInput(next));
    else setDraft(value.toUpperCase());
  };
  return (
    <div className="sr-bg-hex">
      <label className="sr-bg-hex__well" style={{ background: value }} title="Open colour picker">
        <input type="color" aria-label={`${label} colour`} value={toColorInput(value)} onChange={(event) => onCommit(event.currentTarget.value)} />
      </label>
      <input
        className="sr-bg-hex__input"
        aria-label={`${label} hex value`}
        value={draft}
        spellCheck={false}
        maxLength={7}
        onChange={(event) => setDraft(event.currentTarget.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === "Enter") commit();
        }}
      />
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Gradient stop bar                                                   */
/* ------------------------------------------------------------------ */

function StopBar({
  stops,
  active,
  onActiveChange,
  onChange,
}: {
  stops: GradientStop[];
  active: number;
  onActiveChange: (index: number) => void;
  onChange: (stops: GradientStop[]) => void;
}) {
  const barRef = useRef<HTMLDivElement>(null);
  const dragIndex = useRef<number | null>(null);
  const barCss = backgroundFillToCss({ kind: "multi-stop-gradient", angleDeg: 90, stops });

  const offsetFromPointer = (clientX: number) => {
    const rect = barRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0) return 0;
    return Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
  };

  return (
    <div ref={barRef} className="sr-bg-stopbar" style={{ background: barCss }}>
      {stops.map((stop, index) => (
        <button
          key={index}
          type="button"
          className="sr-bg-stopbar__handle"
          data-active={index === active}
          aria-label={`Colour stop ${index + 1} at ${Math.round(stop.offset * 100)}%`}
          style={{ left: `${stop.offset * 100}%`, background: stop.color }}
          onPointerDown={(event) => {
            onActiveChange(index);
            dragIndex.current = index;
            event.currentTarget.setPointerCapture(event.pointerId);
          }}
          onPointerMove={(event) => {
            if (dragIndex.current !== index) return;
            // Stops can't cross their neighbours while dragging, so the order stays stable.
            const min = stops[index - 1]?.offset ?? 0;
            const max = stops[index + 1]?.offset ?? 1;
            const offset = Math.min(max, Math.max(min, Math.round(offsetFromPointer(event.clientX) * 100) / 100));
            onChange(stops.map((entry, i) => (i === index ? { ...entry, offset } : entry)));
          }}
          onPointerUp={(event) => {
            dragIndex.current = null;
            event.currentTarget.releasePointerCapture(event.pointerId);
          }}
          onKeyDown={(event) => {
            if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
            event.preventDefault();
            const delta = (event.key === "ArrowLeft" ? -1 : 1) * (event.shiftKey ? 0.1 : 0.01);
            const min = stops[index - 1]?.offset ?? 0;
            const max = stops[index + 1]?.offset ?? 1;
            const offset = Math.min(max, Math.max(min, Math.round((stop.offset + delta) * 100) / 100));
            onChange(stops.map((entry, i) => (i === index ? { ...entry, offset } : entry)));
          }}
        />
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Dialog                                                              */
/* ------------------------------------------------------------------ */

export default function BackgroundOptionsDialog(props: BackgroundOptionsDialogProps) {
  const {
    open,
    onOpenChange,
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
  } = props;

  const [tab, setTab] = useState<TabId>(() => tabForMode(backgroundMode));
  const [pickerOpen, setPickerOpen] = useState(false);
  const [activeStop, setActiveStop] = useState(0);
  const [lastSolid, setLastSolid] = useState(() => (backgroundFill.kind === "solid" ? backgroundFill.color : "#F4E9D8"));

  // Open on the tab that matches what's in use now.
  useEffect(() => {
    if (open) setTab(tabForMode(backgroundMode));
  }, [open]); // only when the dialog opens, not on every mode change

  useEffect(() => {
    if (backgroundFill.kind === "solid") setLastSolid(backgroundFill.color);
  }, [backgroundFill]);

  const isShader = backgroundMode === "shader";
  const currentStops = gradientStopsOf(backgroundFill) ?? DEFAULT_STOPS;
  const currentAngle = backgroundFill.kind === "linear-gradient" || backgroundFill.kind === "multi-stop-gradient" ? backgroundFill.angleDeg : 135;
  const currentPosition = backgroundFill.kind === "radial-gradient" ? backgroundFill.position : "center";
  const gradientShape: "linear" | "radial" = gradientType === "radial" ? "radial" : "linear";
  const safeActiveStop = Math.min(activeStop, currentStops.length - 1);

  const solidOptions = useMemo(() => {
    const seen = new Set<string>();
    const fromTheme = SCENE_BACKGROUND_PRESETS[theme]
      .filter((preset) => preset.fill.kind === "solid")
      .map((preset) => ({ name: preset.label, color: (preset.fill as { color: string }).color }));
    return [...SOLID_SWATCHES, ...fromTheme].filter((swatch) => {
      const key = swatch.color.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    }).slice(0, 16);
  }, [theme]);

  const gradientOptions = useMemo(() => {
    const themed = SCENE_BACKGROUND_PRESETS[theme]
      .filter((preset) => (gradientShape === "radial" ? preset.fill.kind === "radial-gradient" : preset.fill.kind === "linear-gradient" || preset.fill.kind === "mesh-gradient"))
      .map((preset) => ({ name: preset.label, fill: preset.fill }));
    const quick = (gradientShape === "radial" ? RADIAL_GRADIENT_PRESETS : QUICK_GRADIENT_PRESETS).map((preset) => ({ name: preset.name, fill: preset.fill as SceneBackgroundFill }));
    return [...quick, ...themed].slice(0, 12);
  }, [theme, gradientShape]);

  const presetGroups = useMemo(() => {
    const groups = new Map<BackgroundPreset["category"], BackgroundPreset[]>();
    BACKGROUND_PRESETS.forEach((preset) => {
      groups.set(preset.category, [...(groups.get(preset.category) ?? []), preset]);
    });
    return Array.from(groups.entries());
  }, []);

  const shaderMeta = SHADER_LIBRARY.find((entry) => entry.kind === shaderKind) ?? SHADER_LIBRARY[0];

  /* ---------- apply helpers ---------- */

  const applySolid = (color: string) => {
    onBackgroundFillChange({ kind: "solid", color });
    onBackgroundModeChange("color");
  };

  const applyFill = (fill: SceneBackgroundFill) => {
    onBackgroundFillChange(fill);
    onBackgroundModeChange(fill.kind === "solid" ? "color" : "gradient");
    if (fill.kind === "linear-gradient") onGradientTypeChange("linear");
    if (fill.kind === "multi-stop-gradient") onGradientTypeChange("multi-stop");
    if (fill.kind === "radial-gradient") onGradientTypeChange("radial");
    if (fill.kind === "mesh-gradient") onGradientTypeChange("mesh");
  };

  const applyGradient = (
    stops: GradientStop[],
    options: { shape?: "linear" | "radial"; angle?: number; position?: string } = {},
  ) => {
    const shape = options.shape ?? gradientShape;
    const sorted = [...stops].sort((a, b) => a.offset - b.offset);
    if (shape === "radial") {
      applyFill({ kind: "radial-gradient", shape: "circle", position: options.position ?? currentPosition, stops: sorted });
      return;
    }
    const angleDeg = options.angle ?? currentAngle;
    applyFill(sorted.length > 2 ? { kind: "multi-stop-gradient", angleDeg, stops: sorted } : { kind: "linear-gradient", angleDeg, stops: sorted });
  };

  const updateStops = (stops: GradientStop[]) => {
    // Keep the handle being edited selected after re-sorting.
    const target = stops[safeActiveStop];
    const sorted = [...stops].sort((a, b) => a.offset - b.offset);
    setActiveStop(Math.max(0, sorted.indexOf(target)));
    applyGradient(sorted);
  };

  const addStop = () => {
    const a = currentStops[safeActiveStop];
    const b = currentStops[safeActiveStop + 1] ?? currentStops[safeActiveStop - 1];
    const offset = b ? Math.round(((a.offset + b.offset) / 2) * 100) / 100 : 0.5;
    const next = [...currentStops, { offset, color: a.color }].sort((x, y) => x.offset - y.offset);
    setActiveStop(next.findIndex((stop) => stop.offset === offset));
    applyGradient(next);
  };

  const removeStop = () => {
    if (currentStops.length <= 2) return;
    const next = currentStops.filter((_, index) => index !== safeActiveStop);
    setActiveStop(Math.max(0, safeActiveStop - 1));
    applyGradient(next);
  };

  const applyShader = (kind: ShaderKind) => {
    onShaderKindChange(kind);
    onBackgroundModeChange("shader");
  };

  const applyPreset = (preset: BackgroundPreset) => {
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
  };

  const resetAll = () => {
    const base = getSceneBackgroundPreset(theme, DEFAULT_SCENE_BACKGROUND_ID).fill;
    applyFill(base);
    onEffectsChange({ ...DEFAULT_EFFECTS });
    onGlassChange({ ...DEFAULT_GLASS });
    onAnimationChange({ ...DEFAULT_ANIMATION });
    setTab(tabForMode(base.kind === "solid" ? "color" : "gradient"));
  };

  /* ---------- preview ---------- */

  const previewBackground = isShader ? undefined : backgroundFillToCss(backgroundFill);
  const previewFilter = `blur(${Math.round(effects.blur / 6)}px) brightness(${effects.brightness}%) contrast(${effects.contrast}%) saturate(${effects.saturation}%)`;
  const cardBoxShadow = `0 ${Math.round(cardShadow.distance / 2)}px ${Math.round(cardShadow.blur / 2)}px ${cardShadow.color}${Math.round((cardShadow.opacity / 100) * 255).toString(16).padStart(2, "0")}`;

  let currentName = "Custom";
  let currentKind = "";
  if (isShader) {
    currentName = shaderMeta.label;
    currentKind = "Animated shader";
  } else if (backgroundFill.kind === "solid") {
    currentName = [...solidOptions, ...BRAND_COLORS].find((swatch) => swatch.color.toLowerCase() === backgroundFill.color.toLowerCase())?.name ?? "Custom colour";
    currentKind = `Solid · ${backgroundFill.color.toUpperCase()}`;
  } else {
    currentName = [...QUICK_GRADIENT_PRESETS, ...RADIAL_GRADIENT_PRESETS].find((preset) => sameFill(preset.fill as SceneBackgroundFill, backgroundFill))?.name
      ?? SCENE_BACKGROUND_PRESETS[theme].find((preset) => sameFill(preset.fill, backgroundFill))?.label
      ?? "Custom gradient";
    currentKind = backgroundFill.kind === "radial-gradient"
      ? "Radial gradient"
      : backgroundFill.kind === "mesh-gradient"
        ? "Mesh gradient"
        : `Linear gradient · ${currentAngle}°`;
  }

  const fxChanged = effectsChanged(effects);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showClose={false}
        data-theme={theme}
        className={cn("sr-theme screenrec-editor sr-bg-dialog", theme === "dark" && "dark")}
      >
        <header className="sr-bg-dialog__header">
          <div>
            <DialogTitle className="sr-bg-dialog__title">Background</DialogTitle>
            <DialogDescription className="sr-bg-dialog__subtitle">The canvas behind your recording</DialogDescription>
          </div>
          <DialogClose className="sr-bg-icon-button" aria-label="Close">
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
              <path d="M3.5 3.5l9 9M12.5 3.5l-9 9" />
            </svg>
          </DialogClose>
        </header>

        <div className="sr-bg-dialog__body">
          {/* Preview */}
          <aside className="sr-bg-dialog__preview" aria-label="Background preview">
            <div className="sr-bg-label">Preview</div>
            <div className="sr-bg-preview">
              <div
                className={cn("sr-bg-preview__fill", isShader && "bg-gradient-to-br", isShader && shaderMeta.gradient)}
                style={{ background: previewBackground, filter: previewFilter }}
              />
              {effects.vignetteStrength > 0 && (
                <div className="sr-bg-preview__vignette" style={{ opacity: Math.min(1, effects.vignetteStrength / 60) }} />
              )}
              {effects.noiseAmount > 0 && (
                <div className="sr-bg-preview__noise" style={{ opacity: Math.min(0.6, effects.noiseAmount / 100) }} />
              )}
              {glass.enabled && (
                <div
                  className="sr-bg-preview__glass"
                  style={{ backgroundColor: `${toColorInput(glass.tint)}${Math.round((glass.opacity / 100) * 255).toString(16).padStart(2, "0")}` }}
                />
              )}
              <div className="sr-bg-preview__card" style={{ boxShadow: cardBoxShadow }}>
                <div className="sr-bg-preview__chrome"><span /><span /><span /></div>
                <div className="sr-bg-preview__lines"><span /><span /><span /><i /></div>
              </div>
            </div>
            <div className="sr-bg-current">
              <span
                className={cn("sr-bg-current__chip", isShader && "bg-gradient-to-br", isShader && shaderMeta.gradient)}
                style={{ background: previewBackground }}
              />
              <span className="sr-bg-current__copy">
                <span className="sr-bg-current__name">{currentName}</span>
                <span className="sr-bg-current__kind">{currentKind}</span>
              </span>
            </div>
            <p className="sr-bg-note">Changes show in the editor straight away.</p>
          </aside>

          {/* Controls */}
          <div className="sr-bg-dialog__controls">
            <SegmentedControl<TabId> ariaLabel="Background type" value={tab} onChange={setTab} options={TABS} className="sr-bg-tabs" />

            {tab === "solid" && (
              <div className="sr-bg-pane">
                <FieldLabel>Colours</FieldLabel>
                <div className="sr-bg-grid sr-bg-grid--8" role="radiogroup" aria-label="Background colours">
                  {solidOptions.map((swatch) => (
                    <Swatch
                      key={swatch.color}
                      label={swatch.name}
                      background={swatch.color}
                      selected={backgroundMode === "color" && backgroundFill.kind === "solid" && backgroundFill.color.toLowerCase() === swatch.color.toLowerCase()}
                      onSelect={() => applySolid(swatch.color)}
                    />
                  ))}
                </div>
                <FieldLabel
                  action={(
                    <button type="button" className="sr-bg-link" aria-expanded={pickerOpen} onClick={() => setPickerOpen((value) => !value)}>
                      {pickerOpen ? "Hide picker" : "Show picker"}
                    </button>
                  )}
                >
                  Custom colour
                </FieldLabel>
                <HexField label="Background" value={lastSolid} onCommit={applySolid} />
                {pickerOpen && (
                  <div className="sr-bg-picker">
                    <ColorPicker color={toColorInput(lastSolid)} onChange={applySolid} onClose={() => setPickerOpen(false)} />
                  </div>
                )}
              </div>
            )}

            {tab === "gradient" && (
              <div className="sr-bg-pane">
                <FieldLabel
                  action={(
                    <SegmentedControl
                      ariaLabel="Gradient shape"
                      value={gradientShape}
                      onChange={(shape) => {
                        onGradientTypeChange(shape);
                        applyGradient(currentStops, { shape });
                      }}
                      options={[{ label: "Linear", value: "linear" }, { label: "Radial", value: "radial" }]}
                      className="sr-bg-mini-segmented"
                    />
                  )}
                >
                  Presets
                </FieldLabel>
                <div className="sr-bg-grid sr-bg-grid--4" role="radiogroup" aria-label="Gradient presets">
                  {gradientOptions.map((preset, index) => (
                    <Swatch
                      key={`${preset.name}-${index}`}
                      label={preset.name}
                      background={backgroundFillToCss(preset.fill)}
                      selected={backgroundMode === "gradient" && sameFill(preset.fill, backgroundFill)}
                      onSelect={() => applyFill(preset.fill)}
                      className="sr-bg-swatch--wide"
                    />
                  ))}
                </div>

                {backgroundFill.kind === "mesh-gradient" && backgroundMode === "gradient" ? (
                  <p className="sr-bg-note">Mesh gradients are edited as presets. Pick a linear or radial preset to edit its colours.</p>
                ) : (
                  <>
                    <FieldLabel
                      action={(
                        <span className="sr-bg-inline-actions">
                          <button type="button" className="sr-bg-link" onClick={addStop}>Add stop</button>
                          <button type="button" className="sr-bg-link" onClick={removeStop} disabled={currentStops.length <= 2}>Remove</button>
                        </span>
                      )}
                    >
                      Colour stops
                    </FieldLabel>
                    <StopBar stops={currentStops} active={safeActiveStop} onActiveChange={setActiveStop} onChange={updateStops} />
                    <div className="sr-bg-stop-row">
                      <HexField
                        label={`Stop ${safeActiveStop + 1}`}
                        value={currentStops[safeActiveStop].color}
                        onCommit={(color) => updateStops(currentStops.map((stop, index) => (index === safeActiveStop ? { ...stop, color } : stop)))}
                      />
                      <span className="sr-bg-stop-row__offset">{Math.round(currentStops[safeActiveStop].offset * 100)}%</span>
                    </div>

                    {gradientShape === "linear" ? (
                      <div className="sr-bg-angle">
                        <span className="sr-bg-angle__dial" aria-hidden="true" style={{ transform: `rotate(${currentAngle}deg)` }}>
                          <i />
                        </span>
                        <StudioSlider
                          label="Angle"
                          value={currentAngle}
                          min={0}
                          max={360}
                          step={1}
                          defaultValue={135}
                          formatValue={(value) => `${value}°`}
                          onChange={(angle) => applyGradient(currentStops, { angle })}
                        />
                      </div>
                    ) : (
                      <>
                        <FieldLabel>Centre</FieldLabel>
                        <div className="sr-bg-chips" role="radiogroup" aria-label="Radial centre">
                          {RADIAL_POSITIONS.map((pos) => (
                            <button
                              key={pos.value}
                              type="button"
                              role="radio"
                              aria-checked={currentPosition === pos.value}
                              className="sr-bg-chip"
                              onClick={() => applyGradient(currentStops, { position: pos.value })}
                            >
                              {pos.label}
                            </button>
                          ))}
                        </div>
                      </>
                    )}
                  </>
                )}
              </div>
            )}

            {tab === "shader" && (
              <div className="sr-bg-pane">
                <div className="sr-bg-grid sr-bg-grid--3" role="radiogroup" aria-label="Shader backgrounds">
                  {SHADER_LIBRARY.map((shader) => {
                    const selected = isShader && shaderKind === shader.kind;
                    return (
                      <button
                        key={shader.kind}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        data-selected={selected}
                        className="sr-bg-shader"
                        title={shader.description}
                        onClick={() => applyShader(shader.kind)}
                      >
                        <span className={cn("sr-bg-shader__art bg-gradient-to-br", shader.gradient)} />
                        <span className="sr-bg-shader__name">{shader.label}</span>
                      </button>
                    );
                  })}
                </div>
                {isShader ? (
                  <Group title={`${shaderMeta.label} settings`} summary={shaderMeta.description} defaultOpen>
                    <ShaderControls shaderKind={shaderKind} shaderConfig={shaderConfig} onShaderConfigChange={onShaderConfigChange} />
                  </Group>
                ) : (
                  <p className="sr-bg-note">Shaders are GPU-rendered and animate in the preview and export. Pick one to see its settings.</p>
                )}
              </div>
            )}

            {tab === "brand" && (
              <div className="sr-bg-pane">
                <FieldLabel>Brand colours</FieldLabel>
                <div className="sr-bg-brand" role="radiogroup" aria-label="Brand colours">
                  {BRAND_COLORS.map((brand) => {
                    const selected = backgroundMode === "color" && backgroundFill.kind === "solid" && backgroundFill.color.toLowerCase() === brand.color.toLowerCase();
                    return (
                      <button
                        key={brand.name}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        data-selected={selected}
                        className="sr-bg-brand__item"
                        onClick={() => applySolid(brand.color)}
                      >
                        <span className="sr-bg-brand__chip" style={{ background: brand.color }} />
                        <span className="sr-bg-brand__name">{brand.name}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {tab === "presets" && (
              <div className="sr-bg-pane">
                <p className="sr-bg-note">A preset sets the background, effects, card shadow, glass and motion together.</p>
                {presetGroups.map(([category, presets]) => (
                  <div key={category} className="sr-bg-pane">
                    <FieldLabel>{PRESET_CATEGORY_LABELS[category]}</FieldLabel>
                    <div className="sr-bg-grid sr-bg-grid--3">
                      {presets.map((preset) => (
                        <button key={preset.id} type="button" className="sr-bg-preset" onClick={() => applyPreset(preset)}>
                          <span className="sr-bg-preset__art" style={{ background: backgroundFillToCss(preset.fill) }} />
                          <span className="sr-bg-preset__name">{preset.name}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="sr-bg-groups">
              <Group
                title="Adjust"
                summary={fxChanged === 0 ? "Default" : `${fxChanged} changed`}
                action={fxChanged > 0 ? <button type="button" className="sr-bg-link" onClick={() => onEffectsChange({ ...DEFAULT_EFFECTS })}>Reset</button> : undefined}
              >
                <StudioSlider label="Blur" value={effects.blur} min={0} max={100} step={1} defaultValue={DEFAULT_EFFECTS.blur} formatValue={(v) => `${v}px`} onChange={(blur) => onEffectsChange({ blur })} />
                <StudioSlider label="Grain" value={effects.noiseAmount} min={0} max={100} step={1} defaultValue={DEFAULT_EFFECTS.noiseAmount} onChange={(noiseAmount) => onEffectsChange({ noiseAmount })} />
                {effects.noiseAmount > 0 && (
                  <StudioSlider className="sr-bg-sub" label="Grain size" value={effects.noiseScale} min={10} max={400} step={1} defaultValue={DEFAULT_EFFECTS.noiseScale} onChange={(noiseScale) => onEffectsChange({ noiseScale })} />
                )}
                <StudioSlider label="Vignette" value={effects.vignetteStrength} min={0} max={100} step={1} defaultValue={DEFAULT_EFFECTS.vignetteStrength} onChange={(vignetteStrength) => onEffectsChange({ vignetteStrength })} />
                {effects.vignetteStrength > 0 && (
                  <StudioSlider className="sr-bg-sub" label="Vignette radius" value={effects.vignetteRadius} min={10} max={300} step={1} defaultValue={DEFAULT_EFFECTS.vignetteRadius} onChange={(vignetteRadius) => onEffectsChange({ vignetteRadius })} />
                )}
                <StudioSlider label="Brightness" value={effects.brightness} min={0} max={200} step={1} defaultValue={DEFAULT_EFFECTS.brightness} formatValue={(v) => `${v}%`} onChange={(brightness) => onEffectsChange({ brightness })} />
                <StudioSlider label="Contrast" value={effects.contrast} min={0} max={200} step={1} defaultValue={DEFAULT_EFFECTS.contrast} formatValue={(v) => `${v}%`} onChange={(contrast) => onEffectsChange({ contrast })} />
                <StudioSlider label="Saturation" value={effects.saturation} min={0} max={200} step={1} defaultValue={DEFAULT_EFFECTS.saturation} formatValue={(v) => `${v}%`} onChange={(saturation) => onEffectsChange({ saturation })} />
              </Group>

              <Group title="Card shadow" summary={cardShadow.presetId === "custom" ? "Custom" : SHADOW_PRESETS.find((p) => p.id === cardShadow.presetId)?.label}>
                <div className="sr-bg-chips sr-bg-chips--5" role="radiogroup" aria-label="Shadow preset">
                  {SHADOW_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      role="radio"
                      aria-checked={cardShadow.presetId === preset.id}
                      className="sr-bg-chip"
                      onClick={() => onCardShadowChange({ ...CARD_SHADOW_PRESETS[preset.id], presetId: preset.id })}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
                <StudioSlider label="Blur" value={cardShadow.blur} min={0} max={80} step={1} formatValue={(v) => `${v}px`} onChange={(blur) => onCardShadowChange({ ...cardShadow, blur, presetId: "custom" })} />
                <StudioSlider label="Distance" value={cardShadow.distance} min={0} max={60} step={1} formatValue={(v) => `${v}px`} onChange={(distance) => onCardShadowChange({ ...cardShadow, distance, presetId: "custom" })} />
                <StudioSlider label="Opacity" value={cardShadow.opacity} min={0} max={60} step={1} formatValue={(v) => `${v}%`} onChange={(opacity) => onCardShadowChange({ ...cardShadow, opacity, presetId: "custom" })} />
              </Group>

              <Group title="Glass layer" summary={glass.enabled ? "On" : "Off"}>
                <SwitchRow title="Frosted glass" description="A blurred, tinted pane between background and recording" checked={glass.enabled} onCheckedChange={(enabled) => onGlassChange({ enabled })} />
                {glass.enabled && (
                  <>
                    <StudioSlider label="Blur" value={glass.blur} min={0} max={80} step={1} formatValue={(v) => `${v}px`} onChange={(blur) => onGlassChange({ blur })} />
                    <StudioSlider label="Opacity" value={glass.opacity} min={0} max={100} step={1} formatValue={(v) => `${v}%`} onChange={(opacity) => onGlassChange({ opacity })} />
                    <StudioSlider label="Border" value={glass.border} min={0} max={10} step={1} formatValue={(v) => `${v}px`} onChange={(border) => onGlassChange({ border })} />
                    <FieldLabel>Tint</FieldLabel>
                    <HexField label="Glass tint" value={toColorInput(glass.tint)} onCommit={(tint) => onGlassChange({ tint })} />
                  </>
                )}
              </Group>

              <Group title="Motion" summary={animation.enabled ? ANIMATION_KINDS.find((k) => k.value === animation.kind)?.label : "Off"}>
                <SwitchRow title="Animate background" description="Slow movement, exported with the video" checked={animation.enabled} onCheckedChange={(enabled) => onAnimationChange({ enabled })} />
                {animation.enabled && (
                  <>
                    <div className="sr-bg-chips sr-bg-chips--3" role="radiogroup" aria-label="Motion type">
                      {ANIMATION_KINDS.map((kind) => (
                        <button
                          key={kind.value}
                          type="button"
                          role="radio"
                          aria-checked={animation.kind === kind.value}
                          className="sr-bg-chip"
                          onClick={() => onAnimationChange({ kind: kind.value })}
                        >
                          {kind.label}
                        </button>
                      ))}
                    </div>
                    <StudioSlider label="Speed" value={animation.speed} min={1} max={100} step={1} onChange={(speed) => onAnimationChange({ speed })} />
                    <StudioSlider label="Intensity" value={animation.intensity} min={0} max={100} step={1} onChange={(intensity) => onAnimationChange({ intensity })} />
                    <SwitchRow title="Loop" description="Repeat the movement seamlessly" checked={animation.loop} onCheckedChange={(loop) => onAnimationChange({ loop })} />
                  </>
                )}
              </Group>
            </div>
          </div>
        </div>

        <footer className="sr-bg-dialog__footer">
          <button type="button" className="sr-bg-button sr-bg-button--ghost" onClick={resetAll}>Reset to default</button>
          <DialogClose className="sr-bg-button sr-bg-button--primary">Done</DialogClose>
        </footer>
      </DialogContent>
    </Dialog>
  );
}
