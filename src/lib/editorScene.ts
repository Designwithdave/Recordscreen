export type SceneTheme = "dark" | "light";

export type SceneBackgroundId =
  | "indigo"
  | "rose"
  | "ocean"
  | "forest"
  | "neutral"
  | "amber";

export type SceneBackgroundFill =
  | {
      kind: "solid";
      color: string;
    }
  | {
      kind: "linear-gradient";
      angleDeg: number;
      stops: Array<{
        offset: number;
        color: string;
      }>;
    };

export interface SceneBackgroundPreset {
  id: SceneBackgroundId;
  label: string;
  swatchClass: string;
  fill: SceneBackgroundFill;
}

export interface EditorSceneConfig {
  backgroundId: SceneBackgroundId;
  backgroundFill: SceneBackgroundFill;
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

export const DEFAULT_SCENE_BACKGROUND_ID: SceneBackgroundId = "indigo";
export const DEFAULT_SCENE_CARD_PADDING_PX = 24;

const DARK_SCENE_BACKGROUNDS: readonly SceneBackgroundPreset[] = [
  {
    id: "indigo",
    label: "Indigo",
    swatchClass: "bg-gradient-to-br from-purple-900 to-indigo-900",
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
    swatchClass: "bg-zinc-900",
    fill: {
      kind: "solid",
      color: "#18181b",
    },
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
    swatchClass: "bg-gradient-to-br from-purple-200 to-indigo-200",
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
    fill: {
      kind: "solid",
      color: "#f4f4f5",
    },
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
  if (fill.kind === "solid") {
    return fill.color;
  }

  const stops = fill.stops
    .map((stop) => `${stop.color} ${Math.round(stop.offset * 100)}%`)
    .join(", ");
  return `linear-gradient(${fill.angleDeg}deg, ${stops})`;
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

  const angleRad = ((fill.angleDeg - 90) * Math.PI) / 180;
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
  return {
    backgroundId,
    backgroundFill: getSceneBackgroundPreset(theme, backgroundId).fill,
    cardPaddingPx: Math.max(0, cardPaddingPx),
    borderRadiusPx: Math.max(0, Number.isFinite(borderRadiusPx) ? borderRadiusPx : 0),
    shadowStrength: clampSceneShadowStrength(shadowStrength),
  };
}
