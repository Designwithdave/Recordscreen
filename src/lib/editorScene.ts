export type SceneTheme = "dark" | "light";

export type SceneBackgroundId =
  | "indigo"
  | "rose"
  | "ocean"
  | "forest"
  | "neutral"
  | "amber"
  | "custom-solid"
  | "custom-gradient";

export type GradientStop = {
  offset: number;
  color: string;
};

export type MeshGradientNode = {
  x: number;
  y: number;
  color: string;
};

export type BackgroundMode =
  | "color"
  | "gradient"
  | "shader";

export type GradientType = "linear" | "radial" | "mesh" | "multi-stop";

export type ShaderKind =
  | "linewaves"
  | "dotfield"
  | "liquidchrome"
  | "balatro"
  | "waves"
  | "iridescence"
  | "threads"
  | "faultyterminal"
  | "dither"
  | "galaxy"
  | "beams"
  | "gradientblinds"
  | "rbAurora"
  | "softaurora";

export type CardShadowPresetId =
  | "soft"
  | "medium"
  | "strong"
  | "floating"
  | "cinematic"
  | "custom";

export type AnimationKind =
  | "gradient-shift"
  | "aurora-flow"
  | "particle-drift"
  | "liquid-flow"
  | "wave-motion";

export type SceneBackgroundFill =
  | { kind: "solid"; color: string }
  | { kind: "linear-gradient"; angleDeg: number; stops: GradientStop[] }
  | { kind: "radial-gradient"; shape: "circle" | "ellipse"; position: string; stops: GradientStop[] }
  | { kind: "mesh-gradient"; nodes: MeshGradientNode[] }
  | { kind: "multi-stop-gradient"; angleDeg: number; stops: GradientStop[] };

export interface SceneBackgroundPreset {
  id: SceneBackgroundId;
  label: string;
  swatchClass: string;
  fill: SceneBackgroundFill;
}

export interface ShaderConfig {
  kind: ShaderKind;
  waves: { lineColor: string; backgroundColor: string; waveSpeedX: number; waveSpeedY: number; waveAmpX: number; waveAmpY: number; xGap: number; yGap: number; friction: number; tension: number; maxCursorMove: number };
  linewaves: { amplitude: number; frequency: number; speed: number; thickness: number; count: number; innerLineCount: number; outerLineCount: number; warpIntensity: number; rotation: number; edgeFadeWidth: number; colorCycleSpeed: number; brightness: number; color1: string; color2: string; color3: string; enableMouseInteraction: boolean; mouseInfluence: number };
  dotfield: { dotRadius: number; dotSpacing: number; waveAmplitude: number; gradientFrom: string; gradientTo: string; glowColor: string };
  liquidchrome: { speed: number; amplitude: number; frequencyX: number; frequencyY: number; baseColor: string };
  balatro: { spinRotation: number; spinSpeed: number; contrast: number; lighting: number; spinAmount: number; pixelFilter: number; spinEase: number; isRotate: boolean; color1: string; color2: string; color3: string };
  iridescence: { color: string; speed: number; amplitude: number };
  threads: { color: string; amplitude: number; distance: number };
  faultyterminal: { scale: number; digitSize: number; scanlineIntensity: number; glitchAmount: number; flickerAmount: number; noiseAmp: number; chromaticAberration: number; dither: number; curvature: number; tint: string; brightness: number; timeScale: number };
  dither: { waveSpeed: number; waveFrequency: number; waveAmplitude: number; waveColor: string; colorNum: number; pixelSize: number };
  galaxy: { starSpeed: number; density: number; hueShift: number; speed: number; glowIntensity: number; saturation: number; twinkleIntensity: number; rotationSpeed: number; repulsionStrength: number; transparent: boolean };
  beams: { beamWidth: number; beamHeight: number; beamNumber: number; lightColor: string; speed: number; noiseIntensity: number; scale: number; rotation: number };
  gradientblinds: { gradientColors: string[]; angle: number; noise: number; blindCount: number; spotlightRadius: number; spotlightSoftness: number; spotlightOpacity: number; mirrorGradient: boolean; distortAmount: number; shineDirection: "left" | "right" };
  rbAurora: { colorStops: string[]; amplitude: number; blend: number; speed: number };
  softaurora: { speed: number; scale: number; brightness: number; color1: string; color2: string; noiseFrequency: number; noiseAmplitude: number; bandHeight: number; bandSpread: number; octaveDecay: number; layerOffset: number; colorSpeed: number };
}

export interface BackgroundEffects {
  blur: number;
  noiseAmount: number;
  noiseScale: number;
  vignetteStrength: number;
  vignetteRadius: number;
  brightness: number;
  contrast: number;
  saturation: number;
}

export interface CardShadowConfig {
  presetId: CardShadowPresetId;
  size: number;
  blur: number;
  distance: number;
  opacity: number;
  color: string;
}

export interface GlassLayerConfig {
  enabled: boolean;
  blur: number;
  opacity: number;
  tint: string;
  border: number;
}

export interface BackgroundAnimationConfig {
  enabled: boolean;
  kind: AnimationKind;
  speed: number;
  direction: number;
  intensity: number;
  loop: boolean;
}

export interface BackgroundPreset {
  id: string;
  name: string;
  category: "minimal" | "modern" | "presentation" | "creative";
  mode: BackgroundMode;
  fill: SceneBackgroundFill;
  gradientType?: GradientType;
  shaderKind?: ShaderKind;
  effects: BackgroundEffects;
  cardShadow: CardShadowPresetId;
  glass: GlassLayerConfig;
  animation: BackgroundAnimationConfig;
}

export interface EditorSceneConfig {
  backgroundId: SceneBackgroundId;
  backgroundFill: SceneBackgroundFill;
  backgroundMode: BackgroundMode;
  gradientType: GradientType;
  shaderConfig: ShaderConfig;
  effects: BackgroundEffects;
  cardShadow: CardShadowConfig;
  glass: GlassLayerConfig;
  animation: BackgroundAnimationConfig;
  cardPaddingPx: number;
  borderRadiusPx: number;
  shadowStrength: number;
}

export interface SceneCardShadow {
  color: string;
  blur: number;
  offsetX: number;
  offsetY: number;
  previewBoxShadow: string;
}

export const DEFAULT_SCENE_BACKGROUND_ID: SceneBackgroundId = "neutral";
export const DEFAULT_SCENE_CARD_PADDING_PX = 24;

export const DEFAULT_EFFECTS: BackgroundEffects = {
  blur: 0,
  noiseAmount: 0,
  noiseScale: 50,
  vignetteStrength: 0,
  vignetteRadius: 50,
  brightness: 100,
  contrast: 100,
  saturation: 100,
};

export const DEFAULT_SHADER_CONFIG: ShaderConfig = {
  kind: "linewaves",
  waves: { lineColor: "#000000", backgroundColor: "transparent", waveSpeedX: 25, waveSpeedY: 10, waveAmpX: 32, waveAmpY: 16, xGap: 10, yGap: 32, friction: 93, tension: 1, maxCursorMove: 100 },
  linewaves: { amplitude: 30, frequency: 50, speed: 50, thickness: 40, count: 8, innerLineCount: 32, outerLineCount: 36, warpIntensity: 100, rotation: -45, edgeFadeWidth: 0, colorCycleSpeed: 100, brightness: 20, color1: "#ffffff", color2: "#ffffff", color3: "#ffffff", enableMouseInteraction: false, mouseInfluence: 200 },
  dotfield: { dotRadius: 15, dotSpacing: 20, waveAmplitude: 20, gradientFrom: "#a855f7", gradientTo: "#b497cf", glowColor: "#120F17" },
  liquidchrome: { speed: 20, amplitude: 30, frequencyX: 30, frequencyY: 30, baseColor: "#1a1a1a" },
  balatro: { spinRotation: -20, spinSpeed: 70, contrast: 35, lighting: 40, spinAmount: 25, pixelFilter: 75, spinEase: 10, isRotate: false, color1: "#DE443B", color2: "#006BB4", color3: "#162325" },
  iridescence: { color: "#7c3aed", speed: 50, amplitude: 10 },
  threads: { color: "#a855f7", amplitude: 50, distance: 50 },
  faultyterminal: { scale: 50, digitSize: 50, scanlineIntensity: 30, glitchAmount: 50, flickerAmount: 50, noiseAmp: 0, chromaticAberration: 0, dither: 0, curvature: 20, tint: "#00ff41", brightness: 100, timeScale: 30 },
  dither: { waveSpeed: 5, waveFrequency: 30, waveAmplitude: 30, waveColor: "#8b5cf6", colorNum: 4, pixelSize: 10 },
  galaxy: { starSpeed: 50, density: 50, hueShift: 140, speed: 50, glowIntensity: 30, saturation: 0, twinkleIntensity: 30, rotationSpeed: 10, repulsionStrength: 20, transparent: true },
  beams: { beamWidth: 20, beamHeight: 80, beamNumber: 12, lightColor: "#ffffff", speed: 20, noiseIntensity: 50, scale: 20, rotation: 0 },
  gradientblinds: { gradientColors: ["#FF9FFC", "#5227FF"], angle: 0, noise: 30, blindCount: 16, spotlightRadius: 50, spotlightSoftness: 50, spotlightOpacity: 80, mirrorGradient: false, distortAmount: 0, shineDirection: "left" },
  rbAurora: { colorStops: ["#5227FF", "#7cff67", "#5227FF"], amplitude: 50, blend: 50, speed: 50 },
  softaurora: { speed: 60, scale: 50, brightness: 80, color1: "#f7f7f7", color2: "#e100ff", noiseFrequency: 25, noiseAmplitude: 50, bandHeight: 50, bandSpread: 50, octaveDecay: 10, layerOffset: 0, colorSpeed: 50 },
};

export const DEFAULT_GLASS: GlassLayerConfig = {
  enabled: false,
  blur: 20,
  opacity: 15,
  tint: "#ffffff",
  border: 1,
};

export const DEFAULT_ANIMATION: BackgroundAnimationConfig = {
  enabled: false,
  kind: "gradient-shift",
  speed: 30,
  direction: 0,
  intensity: 50,
  loop: true,
};

export const CARD_SHADOW_PRESETS: Record<CardShadowPresetId, Omit<CardShadowConfig, "presetId">> = {
  soft: { size: 2, blur: 8, distance: 2, opacity: 10, color: "#000000" },
  medium: { size: 4, blur: 16, distance: 4, opacity: 18, color: "#000000" },
  strong: { size: 8, blur: 32, distance: 8, opacity: 28, color: "#000000" },
  floating: { size: 6, blur: 40, distance: 16, opacity: 22, color: "#000000" },
  cinematic: { size: 0, blur: 60, distance: 24, opacity: 35, color: "#000000" },
  custom: { size: 4, blur: 16, distance: 4, opacity: 18, color: "#000000" },
};

export const BRAND_COLORS = [
  { name: "Linear Purple", color: "#5E6AD2" },
  { name: "Notion Black", color: "#000000" },
  { name: "Arc Purple", color: "#6C5EE6" },
  { name: "GitHub Dark", color: "#0D1117" },
  { name: "Discord Blue", color: "#5865F2" },
  { name: "Stripe Indigo", color: "#635BFF" },
  { name: "Vercel Black", color: "#000000" },
  { name: "Raycast Purple", color: "#FF6363" },
  { name: "Figma Black", color: "#121212" },
  { name: "Spotify Green", color: "#1DB954" },
];

export const QUICK_GRADIENT_PRESETS = [
  {
    name: "Purple → Blue",
    fill: { kind: "linear-gradient" as const, angleDeg: 135, stops: [{ offset: 0, color: "#A855F7" }, { offset: 1, color: "#3B82F6" }] },
  },
  {
    name: "Pink → Orange",
    fill: { kind: "linear-gradient" as const, angleDeg: 135, stops: [{ offset: 0, color: "#EC4899" }, { offset: 1, color: "#F97316" }] },
  },
  {
    name: "Green → Cyan",
    fill: { kind: "linear-gradient" as const, angleDeg: 135, stops: [{ offset: 0, color: "#10B981" }, { offset: 1, color: "#06B6D4" }] },
  },
  {
    name: "Sunset",
    fill: { kind: "linear-gradient" as const, angleDeg: 135, stops: [{ offset: 0, color: "#EF4444" }, { offset: 1, color: "#F59E0B" }] },
  },
  {
    name: "Midnight",
    fill: { kind: "linear-gradient" as const, angleDeg: 135, stops: [{ offset: 0, color: "#1E1B4B" }, { offset: 1, color: "#312E81" }] },
  },
  {
    name: "Ocean Blue",
    fill: { kind: "linear-gradient" as const, angleDeg: 135, stops: [{ offset: 0, color: "#0EA5E9" }, { offset: 1, color: "#2563EB" }] },
  },
];

export const RADIAL_GRADIENT_PRESETS = [
  {
    name: "Center Glow",
    fill: { kind: "radial-gradient" as const, shape: "circle" as const, position: "center", stops: [{ offset: 0, color: "#7C3AED" }, { offset: 1, color: "#1E1B4B" }] },
  },
  {
    name: "Corner Glow",
    fill: { kind: "radial-gradient" as const, shape: "circle" as const, position: "top right", stops: [{ offset: 0, color: "#F43F5E" }, { offset: 1, color: "#1A1A2E" }] },
  },
  {
    name: "Spotlight",
    fill: { kind: "radial-gradient" as const, shape: "circle" as const, position: "center", stops: [{ offset: 0, color: "#ffffff" }, { offset: 30, color: "#E2E8F0" }, { offset: 1, color: "#94A3B8" }] },
  },
];

const DARK_SCENE_BACKGROUNDS: readonly SceneBackgroundPreset[] = [
  {
    id: "indigo",
    label: "Indigo",
    swatchClass: "bg-gradient-to-br from-lime-900 to-indigo-900",
    fill: {
      kind: "linear-gradient",
      angleDeg: 135,
      stops: [
        { offset: 0, color: "#581c87" },
        { offset: 1, color: "#312e81" },
      ],
    },
  },
  {
    id: "rose",
    label: "Rose",
    swatchClass: "bg-gradient-to-br from-rose-900 to-pink-900",
    fill: {
      kind: "linear-gradient",
      angleDeg: 135,
      stops: [
        { offset: 0, color: "#881337" },
        { offset: 1, color: "#831843" },
      ],
    },
  },
  {
    id: "ocean",
    label: "Ocean",
    swatchClass: "bg-gradient-to-br from-blue-900 to-cyan-900",
    fill: {
      kind: "linear-gradient",
      angleDeg: 135,
      stops: [
        { offset: 0, color: "#1e3a8a" },
        { offset: 1, color: "#164e63" },
      ],
    },
  },
  {
    id: "forest",
    label: "Forest",
    swatchClass: "bg-gradient-to-br from-emerald-900 to-teal-900",
    fill: {
      kind: "linear-gradient",
      angleDeg: 135,
      stops: [
        { offset: 0, color: "#064e3b" },
        { offset: 1, color: "#134e4a" },
      ],
    },
  },
  {
    id: "neutral",
    label: "Dark",
    swatchClass: "bg-card",
    fill: { kind: "solid", color: "#18181b" },
  },
  {
    id: "amber",
    label: "Amber",
    swatchClass: "bg-gradient-to-br from-amber-900 to-orange-900",
    fill: {
      kind: "linear-gradient",
      angleDeg: 135,
      stops: [
        { offset: 0, color: "#78350f" },
        { offset: 1, color: "#7c2d12" },
      ],
    },
  },
];

const LIGHT_SCENE_BACKGROUNDS: readonly SceneBackgroundPreset[] = [
  {
    id: "indigo",
    label: "Indigo",
    swatchClass: "bg-gradient-to-br from-lime-200 to-indigo-200",
    fill: {
      kind: "linear-gradient",
      angleDeg: 135,
      stops: [
        { offset: 0, color: "#e9d5ff" },
        { offset: 1, color: "#c7d2fe" },
      ],
    },
  },
  {
    id: "rose",
    label: "Rose",
    swatchClass: "bg-gradient-to-br from-rose-200 to-pink-200",
    fill: {
      kind: "linear-gradient",
      angleDeg: 135,
      stops: [
        { offset: 0, color: "#fecdd3" },
        { offset: 1, color: "#fbcfe8" },
      ],
    },
  },
  {
    id: "ocean",
    label: "Ocean",
    swatchClass: "bg-gradient-to-br from-blue-200 to-cyan-200",
    fill: {
      kind: "linear-gradient",
      angleDeg: 135,
      stops: [
        { offset: 0, color: "#bfdbfe" },
        { offset: 1, color: "#bae6fd" },
      ],
    },
  },
  {
    id: "forest",
    label: "Forest",
    swatchClass: "bg-gradient-to-br from-emerald-200 to-teal-200",
    fill: {
      kind: "linear-gradient",
      angleDeg: 135,
      stops: [
        { offset: 0, color: "#a7f3d0" },
        { offset: 1, color: "#99f6e4" },
      ],
    },
  },
  {
    id: "neutral",
    label: "Light",
    swatchClass: "bg-zinc-100",
    fill: { kind: "solid", color: "#f4f4f5" },
  },
  {
    id: "amber",
    label: "Amber",
    swatchClass: "bg-gradient-to-br from-amber-200 to-orange-200",
    fill: {
      kind: "linear-gradient",
      angleDeg: 135,
      stops: [
        { offset: 0, color: "#fde68a" },
        { offset: 1, color: "#fed7aa" },
      ],
    },
  },
];

export const SCENE_BACKGROUND_PRESETS: Record<
  SceneTheme,
  readonly SceneBackgroundPreset[]
> = {
  dark: DARK_SCENE_BACKGROUNDS,
  light: LIGHT_SCENE_BACKGROUNDS,
};

export const BACKGROUND_PRESETS: BackgroundPreset[] = [
  {
    id: "minimal-light",
    name: "Minimal Light",
    category: "minimal",
    mode: "color",
    fill: { kind: "solid", color: "#FAFAFA" },
    effects: { blur: 0, noiseAmount: 0, noiseScale: 50, vignetteStrength: 4, vignetteRadius: 150, brightness: 100, contrast: 100, saturation: 100 },
    cardShadow: "soft",
    glass: { ...DEFAULT_GLASS },
    animation: { ...DEFAULT_ANIMATION, enabled: false },
  },
  {
    id: "minimal-dark",
    name: "Minimal Dark",
    category: "minimal",
    mode: "color",
    fill: { kind: "solid", color: "#0A0A0A" },
    effects: { blur: 0, noiseAmount: 0, noiseScale: 50, vignetteStrength: 10, vignetteRadius: 150, brightness: 100, contrast: 100, saturation: 100 },
    cardShadow: "soft",
    glass: { ...DEFAULT_GLASS },
    animation: { ...DEFAULT_ANIMATION, enabled: false },
  },
  {
    id: "linear",
    name: "Linear",
    category: "modern",
    mode: "gradient",
    gradientType: "linear",
    fill: { kind: "linear-gradient", angleDeg: 135, stops: [{ offset: 0, color: "#5E6AD2" }, { offset: 1, color: "#1A1B2E" }] },
    effects: { blur: 4, noiseAmount: 6, noiseScale: 200, vignetteStrength: 12, vignetteRadius: 130, brightness: 100, contrast: 105, saturation: 110 },
    cardShadow: "medium",
    glass: { enabled: true, blur: 24, opacity: 8, tint: "#5E6AD2", border: 1 },
    animation: { ...DEFAULT_ANIMATION, enabled: false },
  },
  {
    id: "arc",
    name: "Arc",
    category: "modern",
    mode: "gradient",
    gradientType: "radial",
    fill: { kind: "radial-gradient", shape: "circle", position: "center", stops: [{ offset: 0, color: "#6C5EE6" }, { offset: 1, color: "#0D0D1A" }] },
    effects: { blur: 8, noiseAmount: 3, noiseScale: 200, vignetteStrength: 8, vignetteRadius: 120, brightness: 100, contrast: 100, saturation: 105 },
    cardShadow: "floating",
    glass: { enabled: true, blur: 32, opacity: 6, tint: "#6C5EE6", border: 1 },
    animation: { ...DEFAULT_ANIMATION, enabled: false },
  },
  {
    id: "stripe",
    name: "Stripe",
    category: "modern",
    mode: "color",
    fill: { kind: "solid", color: "#635BFF" },
    effects: { blur: 16, noiseAmount: 4, noiseScale: 180, vignetteStrength: 20, vignetteRadius: 100, brightness: 95, contrast: 110, saturation: 120 },
    cardShadow: "strong",
    glass: { enabled: true, blur: 48, opacity: 12, tint: "#635BFF", border: 1 },
    animation: { ...DEFAULT_ANIMATION, enabled: false },
  },
  {
    id: "notion",
    name: "Notion",
    category: "modern",
    mode: "color",
    fill: { kind: "solid", color: "#191919" },
    effects: { blur: 0, noiseAmount: 8, noiseScale: 100, vignetteStrength: 6, vignetteRadius: 150, brightness: 100, contrast: 100, saturation: 100 },
    cardShadow: "soft",
    glass: { ...DEFAULT_GLASS },
    animation: { ...DEFAULT_ANIMATION, enabled: false },
  },
  {
    id: "raycast",
    name: "Raycast",
    category: "modern",
    mode: "gradient",
    gradientType: "linear",
    fill: { kind: "linear-gradient", angleDeg: 180, stops: [{ offset: 0, color: "#1A1A2E" }, { offset: 1, color: "#16213E" }] },
    effects: { blur: 2, noiseAmount: 2, noiseScale: 200, vignetteStrength: 4, vignetteRadius: 160, brightness: 100, contrast: 105, saturation: 100 },
    cardShadow: "medium",
    glass: { ...DEFAULT_GLASS },
    animation: { ...DEFAULT_ANIMATION, enabled: false },
  },
  {
    id: "professional",
    name: "Professional",
    category: "presentation",
    mode: "gradient",
    gradientType: "linear",
    fill: { kind: "linear-gradient", angleDeg: 135, stops: [{ offset: 0, color: "#1E3A5F" }, { offset: 1, color: "#0F172A" }] },
    effects: { blur: 0, noiseAmount: 0, noiseScale: 50, vignetteStrength: 16, vignetteRadius: 130, brightness: 100, contrast: 100, saturation: 100 },
    cardShadow: "soft",
    glass: { ...DEFAULT_GLASS },
    animation: { ...DEFAULT_ANIMATION, enabled: false },
  },
  {
    id: "conference",
    name: "Conference",
    category: "presentation",
    mode: "color",
    fill: { kind: "solid", color: "#0F172A" },
    effects: { blur: 0, noiseAmount: 0, noiseScale: 50, vignetteStrength: 0, vignetteRadius: 150, brightness: 100, contrast: 100, saturation: 100 },
    cardShadow: "medium",
    glass: { ...DEFAULT_GLASS },
    animation: { ...DEFAULT_ANIMATION, enabled: false },
  },
  {
    id: "corporate",
    name: "Corporate",
    category: "presentation",
    mode: "gradient",
    gradientType: "linear",
    fill: { kind: "linear-gradient", angleDeg: 135, stops: [{ offset: 0, color: "#1E293B" }, { offset: 1, color: "#0F172A" }] },
    effects: { blur: 0, noiseAmount: 0, noiseScale: 50, vignetteStrength: 8, vignetteRadius: 140, brightness: 100, contrast: 100, saturation: 100 },
    cardShadow: "soft",
    glass: { ...DEFAULT_GLASS },
    animation: { ...DEFAULT_ANIMATION, enabled: false },
  },
  {
    id: "education",
    name: "Education",
    category: "presentation",
    mode: "gradient",
    gradientType: "linear",
    fill: { kind: "linear-gradient", angleDeg: 135, stops: [{ offset: 0, color: "#3B82F6" }, { offset: 1, color: "#1E40AF" }] },
    effects: { blur: 0, noiseAmount: 0, noiseScale: 50, vignetteStrength: 4, vignetteRadius: 150, brightness: 100, contrast: 100, saturation: 105 },
    cardShadow: "soft",
    glass: { ...DEFAULT_GLASS },
    animation: { ...DEFAULT_ANIMATION, enabled: false },
  },
  {
    id: "cyberpunk",
    name: "Cyberpunk",
    category: "creative",
    mode: "gradient",
    gradientType: "linear",
    fill: { kind: "linear-gradient", angleDeg: 180, stops: [{ offset: 0, color: "#FF0080" }, { offset: 50, color: "#7928CA" }, { offset: 1, color: "#00DFD8" }] },
    effects: { blur: 1, noiseAmount: 12, noiseScale: 80, vignetteStrength: 30, vignetteRadius: 80, brightness: 110, contrast: 120, saturation: 150 },
    cardShadow: "floating",
    glass: { enabled: true, blur: 16, opacity: 10, tint: "#FF0080", border: 1 },
    animation: { enabled: true, kind: "gradient-shift", speed: 20, direction: 0, intensity: 60, loop: true },
  },
  {
    id: "neon",
    name: "Neon",
    category: "creative",
    mode: "gradient",
    gradientType: "linear",
    fill: { kind: "linear-gradient", angleDeg: 45, stops: [{ offset: 0, color: "#00F5FF" }, { offset: 1, color: "#FF00E5" }] },
    effects: { blur: 2, noiseAmount: 4, noiseScale: 160, vignetteStrength: 20, vignetteRadius: 100, brightness: 115, contrast: 110, saturation: 140 },
    cardShadow: "floating",
    glass: { enabled: true, blur: 24, opacity: 8, tint: "#00F5FF", border: 1 },
    animation: { enabled: true, kind: "gradient-shift", speed: 30, direction: 90, intensity: 70, loop: true },
  },
  {
    id: "glass-preset",
    name: "Glass",
    category: "creative",
    mode: "color",
    fill: { kind: "solid", color: "#0F172A" },
    effects: { blur: 24, noiseAmount: 2, noiseScale: 200, vignetteStrength: 10, vignetteRadius: 120, brightness: 100, contrast: 100, saturation: 100 },
    cardShadow: "cinematic",
    glass: { enabled: true, blur: 40, opacity: 15, tint: "#38BDF8", border: 1 },
    animation: { ...DEFAULT_ANIMATION, enabled: false },
  },
  {
    id: "developer",
    name: "Developer",
    category: "creative",
    mode: "color",
    fill: { kind: "solid", color: "#0D1117" },
    effects: { blur: 0, noiseAmount: 4, noiseScale: 120, vignetteStrength: 8, vignetteRadius: 140, brightness: 100, contrast: 100, saturation: 100 },
    cardShadow: "soft",
    glass: { ...DEFAULT_GLASS },
    animation: { ...DEFAULT_ANIMATION, enabled: false },
  },
];

export function getSceneBackgroundPreset(
  theme: SceneTheme,
  id: SceneBackgroundId
): SceneBackgroundPreset {
  const presets = SCENE_BACKGROUND_PRESETS[theme];
  return (
    presets.find((preset) => preset.id === id) ??
    presets.find((preset) => preset.id === DEFAULT_SCENE_BACKGROUND_ID) ??
    presets[0]
  );
}

export function backgroundFillToCss(fill: SceneBackgroundFill): string {
  switch (fill.kind) {
    case "solid":
      return fill.color;
    case "linear-gradient": {
      const stops = fill.stops
        .map((stop) => `${stop.color} ${Math.round(stop.offset * 100)}%`)
        .join(", ");
      return `linear-gradient(${fill.angleDeg}deg, ${stops})`;
    }
    case "radial-gradient": {
      const stops = fill.stops
        .map((stop) => `${stop.color} ${Math.round(stop.offset * 100)}%`)
        .join(", ");
      const shape = fill.shape === "circle" ? "circle" : "ellipse";
      return `radial-gradient(${shape} at ${fill.position}, ${stops})`;
    }
    case "multi-stop-gradient": {
      const stops = fill.stops
        .map((stop) => `${stop.color} ${Math.round(stop.offset * 100)}%`)
        .join(", ");
      return `linear-gradient(${fill.angleDeg}deg, ${stops})`;
    }
    case "mesh-gradient":
      return meshGradientToCss(fill.nodes);
    default:
      return "#0A0A0A";
  }
}

function meshGradientToCss(nodes: MeshGradientNode[]): string {
  if (nodes.length === 0) return "#0A0A0A";
  if (nodes.length === 1) return nodes[0].color;
  const backgrounds = nodes
    .map((node) => `radial-gradient(circle at ${node.x}% ${node.y}%, ${node.color} 0%, transparent 60%)`)
    .join(", ");
  return backgrounds;
}

export function createCanvasBackgroundFill(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  width: number,
  height: number,
  fill: SceneBackgroundFill
): string | CanvasGradient {
  if (fill.kind === "solid") {
    return fill.color;
  }

  if (fill.kind === "linear-gradient" || fill.kind === "multi-stop-gradient") {
    const angleDeg = fill.kind === "linear-gradient" ? fill.angleDeg : fill.angleDeg;
    const angleRad = ((angleDeg - 90) * Math.PI) / 180;
    const halfDiagonal = Math.sqrt(width * width + height * height) / 2;
    const cx = width / 2;
    const cy = height / 2;
    const dx = Math.cos(angleRad) * halfDiagonal;
    const dy = Math.sin(angleRad) * halfDiagonal;
    const gradient = ctx.createLinearGradient(cx - dx, cy - dy, cx + dx, cy + dy);
    fill.stops.forEach((stop) => {
      gradient.addColorStop(stop.offset, stop.color);
    });
    return gradient;
  }

  if (fill.kind === "radial-gradient") {
    let cx = width / 2;
    let cy = height / 2;
    const parts = fill.position.split(" ");
    if (parts.includes("left")) cx = 0;
    if (parts.includes("right")) cx = width;
    if (parts.includes("top")) cy = 0;
    if (parts.includes("bottom")) cy = height;
    const radius = Math.sqrt(width * width + height * height) / 2;
    const gradient = ctx.createRadialGradient(cx, cy, 0, cx, cy, radius);
    fill.stops.forEach((stop) => {
      gradient.addColorStop(stop.offset, stop.color);
    });
    return gradient;
  }

  if (fill.kind === "mesh-gradient") {
    return fill.nodes[0]?.color ?? "#0A0A0A";
  }

  return (fill as Extract<SceneBackgroundFill, { kind: "linear-gradient" | "multi-stop-gradient" }>).stops[0]?.color ?? "#0A0A0A";
}

export function effectsToCssFilter(effects: BackgroundEffects): string {
  const filters: string[] = [];
  if (effects.blur > 0) filters.push(`blur(${effects.blur}px)`);
  if (effects.brightness !== 100) filters.push(`brightness(${effects.brightness}%)`);
  if (effects.contrast !== 100) filters.push(`contrast(${effects.contrast}%)`);
  if (effects.saturation !== 100) filters.push(`saturate(${effects.saturation}%)`);
  return filters.join(" ");
}

export function getCardShadowCss(config: CardShadowConfig): string {
  const { blur, distance, opacity, color } = config;
  const alpha = Math.max(0, Math.min(1, opacity / 100));
  const rgba = hexToRgba(color, alpha);
  return `0 ${distance}px ${blur}px ${rgba}`;
}

function hexToRgba(hex: string, alpha: number): string {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha.toFixed(2)})`;
}

export function clampSceneShadowStrength(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, value));
}

export function getSceneCardShadow(strength: number): SceneCardShadow {
  const normalized = clampSceneShadowStrength(strength) / 100;
  const alpha = 0.12 + normalized * 0.24;
  const blur = 12 + normalized * 34;
  const offsetY = 6 + normalized * 14;
  const color = `rgba(0, 0, 0, ${alpha.toFixed(3)})`;

  return {
    color,
    blur,
    offsetX: 0,
    offsetY,
    previewBoxShadow:
      normalized <= 0
        ? "none"
        : `0 ${offsetY.toFixed(1)}px ${(blur * 1.75).toFixed(1)}px ${color}`,
  };
}

export function buildEditorSceneConfig(
  theme: SceneTheme,
  backgroundId: SceneBackgroundId,
  borderRadiusPx: number,
  shadowStrength: number,
  cardPaddingPx: number = DEFAULT_SCENE_CARD_PADDING_PX
): EditorSceneConfig {
  const fill = getSceneBackgroundPreset(theme, backgroundId).fill;
  return {
    backgroundId,
    backgroundFill: fill,
    backgroundMode: "color",
    gradientType: "linear",
    shaderConfig: { ...DEFAULT_SHADER_CONFIG },
    effects: { ...DEFAULT_EFFECTS },
    cardShadow: { ...CARD_SHADOW_PRESETS.medium, presetId: "medium" as CardShadowPresetId },
    glass: { ...DEFAULT_GLASS },
    animation: { ...DEFAULT_ANIMATION },
    cardPaddingPx: Math.max(0, cardPaddingPx),
    borderRadiusPx: Math.max(0, Number.isFinite(borderRadiusPx) ? borderRadiusPx : 0),
    shadowStrength: clampSceneShadowStrength(shadowStrength),
  };
}

export function hexToRgb(hex: string): { r: number; g: number; b: number } | null {
  const result = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
  return result
    ? { r: parseInt(result[1], 16), g: parseInt(result[2], 16), b: parseInt(result[3], 16) }
    : null;
}

export function rgbToHex(r: number, g: number, b: number): string {
  return `#${[r, g, b].map((x) => x.toString(16).padStart(2, "0")).join("")}`;
}

export function rgbToHsl(r: number, g: number, b: number): { h: number; s: number; l: number } {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;

  if (max === min) return { h: 0, s: 0, l: Math.round(l * 100) };

  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;

  switch (max) {
    case rn: h = ((gn - bn) / d + (gn < bn ? 6 : 0)) / 6; break;
    case gn: h = ((bn - rn) / d + 2) / 6; break;
    case bn: h = ((rn - gn) / d + 4) / 6; break;
  }

  return { h: Math.round(h * 360), s: Math.round(s * 100), l: Math.round(l * 100) };
}

export function hslToRgb(h: number, s: number, l: number): { r: number; g: number; b: number } {
  const sn = s / 100;
  const ln = l / 100;
  const hue2rgb = (p: number, q: number, t: number) => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };

  if (sn === 0) {
    const v = Math.round(ln * 255);
    return { r: v, g: v, b: v };
  }

  const q = ln < 0.5 ? ln * (1 + sn) : ln + sn - ln * sn;
  const p = 2 * ln - q;
  const hn = h / 360;

  return {
    r: Math.round(hue2rgb(p, q, hn + 1 / 3) * 255),
    g: Math.round(hue2rgb(p, q, hn) * 255),
    b: Math.round(hue2rgb(p, q, hn - 1 / 3) * 255),
  };
}

export function formatRgbString(r: number, g: number, b: number): string {
  return `rgb(${r},${g},${b})`;
}

export function formatHslString(h: number, s: number, l: number): string {
  return `hsl(${h},${s}%,${l}%)`;
}

export function parseColor(color: string): { r: number; g: number; b: number; hex: string } | null {
  let r: number, g: number, b: number;

  if (color.startsWith("#")) {
    const result = hexToRgb(color);
    if (!result) return null;
    r = result.r; g = result.g; b = result.b;
    return { r, g, b, hex: rgbToHex(r, g, b) };
  }

  const rgbMatch = color.match(/rgb\((\d+),\s*(\d+),\s*(\d+)\)/);
  if (rgbMatch) {
    r = parseInt(rgbMatch[1]);
    g = parseInt(rgbMatch[2]);
    b = parseInt(rgbMatch[3]);
    return { r, g, b, hex: rgbToHex(r, g, b) };
  }

  const hslMatch = color.match(/hsl\((\d+),\s*(\d+)%,\s*(\d+)%\)/);
  if (hslMatch) {
    const h = parseInt(hslMatch[1]);
    const s = parseInt(hslMatch[2]);
    const l = parseInt(hslMatch[3]);
    const result = hslToRgb(h, s, l);
    return { ...result, hex: rgbToHex(result.r, result.g, result.b) };
  }

  return null;
}

export function getRecentColors(): string[] {
  try {
    const stored = localStorage.getItem("screenrec-recent-colors");
    return stored ? JSON.parse(stored) : [];
  } catch {
    return [];
  }
}

export function addRecentColor(color: string): void {
  try {
    const recent = getRecentColors();
    const filtered = recent.filter((c) => c !== color);
    filtered.unshift(color);
    localStorage.setItem("screenrec-recent-colors", JSON.stringify(filtered.slice(0, 10)));
  } catch {
    // localStorage unavailable
  }
}
