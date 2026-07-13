import type { ZoomEasing } from "@/lib/zoomKeyframes";

export const PRESENTATION_TRACK_ID = "presentation-track";
export const PRESENTATION_TRACK_TYPE = "presentation" as const;

export type PresentationObjectType =
  | "text"
  | "arrow"
  | "line"
  | "rectangle"
  | "rounded-rectangle"
  | "circle"
  | "ellipse"
  | "freehand"
  | "highlight"
  | "blur"
  | "spotlight"
  | "magnifier"
  | "callout"
  | "sticker"
  | "redaction";

export type PresentationToolId = PresentationObjectType;

export type PresentationFillType = "solid" | "gradient" | "transparent";

export type PresentationStrokeStyle = "solid" | "dashed" | "dotted";

export type PresentationLineCap = "butt" | "round" | "square";

export type PresentationFontWeight = "normal" | "bold";

export type PresentationFontStyle = "normal" | "italic";

export type PresentationTextAlign = "left" | "center" | "right";

export type AnimationPreset =
  | "none"
  | "fadeIn"
  | "fadeOut"
  | "slideInLeft"
  | "slideInRight"
  | "slideInUp"
  | "slideInDown"
  | "pop"
  | "bounce"
  | "drawOn"
  | "reveal";

export interface PresentationFill {
  type: PresentationFillType;
  color: string;
  opacity: number;
  gradientColors?: string[];
  gradientAngle?: number;
}

export interface PresentationStroke {
  color: string;
  width: number;
  style: PresentationStrokeStyle;
  opacity: number;
}

export interface PresentationShadow {
  enabled: boolean;
  color: string;
  blur: number;
  offsetX: number;
  offsetY: number;
  opacity: number;
}

export interface PresentationBlur {
  enabled: boolean;
  radius: number;
}

export interface PresentationTypography {
  fontSize: number;
  fontFamily: string;
  fontWeight: PresentationFontWeight;
  fontStyle: PresentationFontStyle;
  textAlign: PresentationTextAlign;
  lineHeight: number;
  letterSpacing: number;
  color: string;
}

export interface AnimationKeyframe {
  id: string;
  time: number;
  x?: number;
  y?: number;
  scaleX?: number;
  scaleY?: number;
  rotation?: number;
  opacity?: number;
  fillColor?: string;
  strokeColor?: string;
  blurRadius?: number;
  strokeWidth?: number;
  easing?: ZoomEasing;
}

export interface PresentationAnimation {
  enabled: boolean;
  preset: AnimationPreset;
  presetDuration: number;
  presetEasing: ZoomEasing;
  keyframes: AnimationKeyframe[];
}

export interface PresentationBlurMask {
  enabled: boolean;
  radius: number;
  mode: "blur" | "pixelate";
}

export interface PresentationSpotlight {
  enabled: boolean;
  intensity: number;
  feather: number;
}

export interface PresentationCalloutAnchor {
  x: number;
  y: number;
  side: "top" | "bottom" | "left" | "right";
  length: number;
}

export interface PresentationStickerData {
  emoji: string;
  size: number;
}

export interface PresentationFreehandPath {
  points: number[];
  brushSize: number;
  brushColor: string;
  smoothing: number;
}

export interface PresentationObject {
  id: string;
  type: PresentationObjectType;
  /** Time range in seconds when this object is visible */
  startTime: number;
  endTime: number;
  /** Position (x, y) in normalized coordinates (0-1 relative to canvas size) */
  x: number;
  y: number;
  /** Size in pixels */
  width: number;
  height: number;
  /** Rotation in degrees */
  rotation: number;
  /** Opacity 0-1 */
  opacity: number;
  /** Z-order for layering */
  layerIndex: number;
  /** Whether this object is locked (cannot be selected/moved) */
  locked: boolean;
  /** Whether this object is hidden */
  hidden: boolean;
  /** Whether this object is currently visible based on time */
  visible: boolean;
  /** Group identifier for grouped objects */
  groupId?: string;
  /** User-assigned name */
  name: string;
  /** Fill configuration */
  fill: PresentationFill;
  /** Stroke configuration */
  stroke: PresentationStroke;
  /** Shadow configuration */
  shadow: PresentationShadow;
  /** Blur effect */
  blur: PresentationBlur;
  /** Typography settings (text objects) */
  typography?: PresentationTypography;
  /** Text content */
  text?: string;
  /** Animation configuration */
  animation: PresentationAnimation;
  /** Blur/pixelation mask (blur tool) */
  blurMask?: PresentationBlurMask;
  /** Spotlight configuration */
  spotlight?: PresentationSpotlight;
  /** Arrow direction in degrees */
  arrowDirection?: number;
  /** Arrow head size */
  arrowHeadSize?: number;
  /** Freehand drawing path */
  freehandPath?: PresentationFreehandPath;
  /** Callout anchor */
  calloutAnchor?: PresentationCalloutAnchor;
  /** Sticker data */
  stickerData?: PresentationStickerData;
  /** Border radius for rounded rectangle */
  borderRadius?: number;
  /** Magnifier zoom level */
  magnifierZoom?: number;
  /** Magnifier radius */
  magnifierRadius?: number;
  /** Line cap style */
  lineCap?: PresentationLineCap;
  /** Whether the arrow is double-headed */
  doubleHeaded?: boolean;
}

export interface PresentationGroup {
  id: string;
  name: string;
  objectIds: string[];
  locked: boolean;
  hidden: boolean;
}

export interface PresentationState {
  objects: PresentationObject[];
  groups: PresentationGroup[];
  selectedIds: string[];
  activeTool: PresentationToolId | null;
  clipboard: PresentationObject[];
  /** History for undo/redo */
  undoStack: PresentationSnapshot[];
  redoStack: PresentationSnapshot[];
  /** Snapping config */
  snapEnabled: boolean;
  snapThreshold: number;
  showAlignmentGuides: boolean;
}

export interface PresentationSnapshot {
  objects: PresentationObject[];
  groups: PresentationGroup[];
}

export interface ToolConfig {
  id: PresentationToolId;
  label: string;
  icon: string;
  shortcut?: string;
  category: "shape" | "annotation" | "effect" | "mask";
  defaultObject: Partial<PresentationObject>;
}

export interface PresentationToolContext {
  isActive: boolean;
  stageWidth: number;
  stageHeight: number;
  currentTime: number;
  onObjectCreated: (obj: PresentationObject) => void;
}
