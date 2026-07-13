import type { ToolConfig, PresentationToolId } from "../types";

export const PRESENTATION_TOOLS: ToolConfig[] = [
  {
    id: "text",
    label: "Text",
    icon: "T",
    shortcut: "T",
    category: "annotation",
    defaultObject: { type: "text", width: 200, height: 50 },
  },
  {
    id: "arrow",
    label: "Arrow",
    icon: "\u2192",
    shortcut: "A",
    category: "annotation",
    defaultObject: { type: "arrow", width: 200, height: 4 },
  },
  {
    id: "line",
    label: "Line",
    icon: "\u2014",
    shortcut: "L",
    category: "shape",
    defaultObject: { type: "line", width: 200, height: 4 },
  },
  {
    id: "rectangle",
    label: "Rectangle",
    icon: "\u25AD",
    shortcut: "R",
    category: "shape",
    defaultObject: { type: "rectangle", width: 200, height: 120 },
  },
  {
    id: "rounded-rectangle",
    label: "Rounded Rect",
    icon: "\u25A2",
    shortcut: "Shift+R",
    category: "shape",
    defaultObject: { type: "rounded-rectangle", width: 200, height: 120 },
  },
  {
    id: "circle",
    label: "Circle",
    icon: "\u25CB",
    shortcut: "C",
    category: "shape",
    defaultObject: { type: "circle", width: 120, height: 120 },
  },
  {
    id: "ellipse",
    label: "Ellipse",
    icon: "\u2B2D",
    shortcut: "E",
    category: "shape",
    defaultObject: { type: "ellipse", width: 180, height: 100 },
  },
  {
    id: "freehand",
    label: "Freehand",
    icon: "\u270E",
    shortcut: "D",
    category: "annotation",
    defaultObject: { type: "freehand" },
  },
  {
    id: "highlight",
    label: "Highlight",
    icon: "\u2606",
    shortcut: "H",
    category: "annotation",
    defaultObject: { type: "highlight", width: 300, height: 30 },
  },
  {
    id: "blur",
    label: "Blur/Pixelate",
    icon: "\u2591",
    shortcut: "B",
    category: "mask",
    defaultObject: { type: "blur", width: 200, height: 150 },
  },
  {
    id: "spotlight",
    label: "Spotlight",
    icon: "\u2600",
    shortcut: "S",
    category: "effect",
    defaultObject: { type: "spotlight", width: 300, height: 300 },
  },
  {
    id: "magnifier",
    label: "Magnifier",
    icon: "\u2315",
    shortcut: "M",
    category: "effect",
    defaultObject: { type: "magnifier", width: 240, height: 240 },
  },
  {
    id: "callout",
    label: "Callout",
    icon: "\u{1F4AC}",
    shortcut: "O",
    category: "annotation",
    defaultObject: { type: "callout", width: 180, height: 60 },
  },
  {
    id: "sticker",
    label: "Sticker",
    icon: "\u{1F389}",
    shortcut: "K",
    category: "annotation",
    defaultObject: { type: "sticker", width: 80, height: 80 },
  },
  {
    id: "redaction",
    label: "Redaction",
    icon: "\u2588",
    shortcut: "X",
    category: "mask",
    defaultObject: { type: "redaction", width: 200, height: 40 },
  },
];

export function getToolConfig(id: PresentationToolId): ToolConfig | undefined {
  return PRESENTATION_TOOLS.find((t) => t.id === id);
}

export function getToolsByCategory(category: ToolConfig["category"]): ToolConfig[] {
  return PRESENTATION_TOOLS.filter((t) => t.category === category);
}

export const TOOL_CATEGORIES: { key: ToolConfig["category"]; label: string }[] = [
  { key: "shape", label: "Shapes" },
  { key: "annotation", label: "Annotations" },
  { key: "effect", label: "Effects" },
  { key: "mask", label: "Masks" },
];
