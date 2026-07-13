import type {
  PresentationObject,
  PresentationToolId,
  PresentationFill,
  PresentationStroke,
  PresentationShadow,
  PresentationBlur,
  PresentationAnimation,
  PresentationBlurMask,
  PresentationSpotlight,
  PresentationTypography,
} from "./types";

let objectCounter = 0;

export function generateObjectId(): string {
  objectCounter++;
  return `po-${Date.now()}-${objectCounter}-${Math.random().toString(36).slice(2, 7)}`;
}

export function generateGroupId(): string {
  return `pg-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

export function generateKeyframeId(): string {
  return `kf-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

export const DEFAULT_FILL: PresentationFill = {
  type: "solid",
  color: "#3b82f6",
  opacity: 1,
};

export const DEFAULT_STROKE: PresentationStroke = {
  color: "#1e40af",
  width: 2,
  style: "solid",
  opacity: 1,
};

export const DEFAULT_SHADOW: PresentationShadow = {
  enabled: false,
  color: "#000000",
  blur: 10,
  offsetX: 3,
  offsetY: 3,
  opacity: 0.3,
};

export const DEFAULT_BLUR: PresentationBlur = {
  enabled: false,
  radius: 0,
};

export const DEFAULT_ANIMATION: PresentationAnimation = {
  enabled: false,
  preset: "none",
  presetDuration: 0.5,
  presetEasing: "easeOut",
  keyframes: [],
};

export const DEFAULT_BLUR_MASK: PresentationBlurMask = {
  enabled: true,
  radius: 10,
  mode: "blur",
};

export const DEFAULT_SPOTLIGHT: PresentationSpotlight = {
  enabled: true,
  intensity: 0.7,
  feather: 0.3,
};

export const DEFAULT_TYPOGRAPHY: PresentationTypography = {
  fontSize: 24,
  fontFamily: "Inter, system-ui, sans-serif",
  fontWeight: "normal",
  fontStyle: "normal",
  textAlign: "left",
  lineHeight: 1.4,
  letterSpacing: 0,
  color: "#ffffff",
};

export function createDefaultObject(
  type: PresentationToolId,
  overrides: Partial<PresentationObject> = {}
): PresentationObject {
  const base: PresentationObject = {
    id: generateObjectId(),
    type,
    startTime: 0,
    endTime: 5,
    x: 0.5,
    y: 0.5,
    width: 200,
    height: 100,
    rotation: 0,
    opacity: 1,
    layerIndex: 0,
    locked: false,
    hidden: false,
    visible: true,
    name: type,
    fill: { ...DEFAULT_FILL },
    stroke: { ...DEFAULT_STROKE },
    shadow: { ...DEFAULT_SHADOW },
    blur: { ...DEFAULT_BLUR },
    animation: { ...DEFAULT_ANIMATION, keyframes: [] },
  };

  switch (type) {
    case "text":
      return {
        ...base,
        typography: { ...DEFAULT_TYPOGRAPHY },
        text: "Text",
        width: 200,
        height: 50,
        fill: { ...DEFAULT_FILL, type: "transparent" },
        stroke: { ...DEFAULT_STROKE, width: 0 },
        ...overrides,
      };
    case "arrow":
      return {
        ...base,
        arrowDirection: 0,
        arrowHeadSize: 12,
        doubleHeaded: false,
        width: 200,
        height: 4,
        fill: { ...DEFAULT_FILL, type: "transparent" },
        ...overrides,
      };
    case "line":
      return {
        ...base,
        lineCap: "round",
        width: 200,
        height: 4,
        fill: { ...DEFAULT_FILL, type: "transparent" },
        ...overrides,
      };
    case "rectangle":
      return {
        ...base,
        width: 200,
        height: 120,
        ...overrides,
      };
    case "rounded-rectangle":
      return {
        ...base,
        borderRadius: 12,
        width: 200,
        height: 120,
        ...overrides,
      };
    case "circle":
      return {
        ...base,
        width: 120,
        height: 120,
        ...overrides,
      };
    case "ellipse":
      return {
        ...base,
        width: 180,
        height: 100,
        ...overrides,
      };
    case "freehand":
      return {
        ...base,
        freehandPath: { points: [], brushSize: 4, brushColor: "#ff0000", smoothing: 0.5 },
        width: 0,
        height: 0,
        fill: { ...DEFAULT_FILL, type: "transparent" },
        ...overrides,
      };
    case "highlight":
      return {
        ...base,
        width: 300,
        height: 30,
        fill: { ...DEFAULT_FILL, color: "#fbbf24", opacity: 0.4 },
        stroke: { ...DEFAULT_STROKE, width: 0 },
        borderRadius: 4,
        ...overrides,
      };
    case "blur":
      return {
        ...base,
        blurMask: { ...DEFAULT_BLUR_MASK },
        width: 200,
        height: 150,
        fill: { ...DEFAULT_FILL, type: "transparent" },
        stroke: { ...DEFAULT_STROKE, color: "#ef4444", width: 2, style: "dashed" },
        ...overrides,
      };
    case "spotlight":
      return {
        ...base,
        spotlight: { ...DEFAULT_SPOTLIGHT },
        width: 300,
        height: 300,
        fill: { ...DEFAULT_FILL, type: "transparent" },
        stroke: { ...DEFAULT_STROKE, width: 0 },
        ...overrides,
      };
    case "magnifier":
      return {
        ...base,
        magnifierZoom: 2,
        magnifierRadius: 120,
        width: 240,
        height: 240,
        fill: { ...DEFAULT_FILL, type: "transparent" },
        stroke: { ...DEFAULT_STROKE, color: "#6366f1", width: 3 },
        ...overrides,
      };
    case "callout":
      return {
        ...base,
        calloutAnchor: { x: 0.5, y: 1.2, side: "bottom", length: 30 },
        text: "Callout text",
        typography: { ...DEFAULT_TYPOGRAPHY, fontSize: 16, textAlign: "center" },
        width: 180,
        height: 60,
        fill: { ...DEFAULT_FILL, color: "#1e293b", opacity: 0.95 },
        stroke: { ...DEFAULT_STROKE, color: "#475569", width: 1 },
        borderRadius: 8,
        ...overrides,
      };
    case "sticker":
      return {
        ...base,
        stickerData: { emoji: "\u{1F389}", size: 64 },
        width: 80,
        height: 80,
        fill: { ...DEFAULT_FILL, type: "transparent" },
        stroke: { ...DEFAULT_STROKE, width: 0 },
        ...overrides,
      };
    case "redaction":
      return {
        ...base,
        width: 200,
        height: 40,
        fill: { ...DEFAULT_FILL, color: "#000000", opacity: 1 },
        stroke: { ...DEFAULT_STROKE, width: 0 },
        borderRadius: 0,
        ...overrides,
      };
    default:
      return { ...base, ...overrides };
  }
}

export const FONT_FAMILIES = [
  "Inter, system-ui, sans-serif",
  "Georgia, serif",
  "Courier New, monospace",
  "Comic Sans MS, cursive",
  "Impact, sans-serif",
];

export const COLOR_PRESETS = [
  "#ef4444", "#f97316", "#f59e0b", "#84cc16", "#22c55e",
  "#06b6d4", "#3b82f6", "#6366f1", "#8b5cf6", "#d946ef",
  "#ec4899", "#64748b", "#ffffff", "#000000",
];
