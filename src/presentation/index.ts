export { PresentationCanvas } from "./canvas/PresentationCanvas";
export { PresentationShapeRenderer } from "./canvas/PresentationShapeRenderer";
export { PresentationToolbar } from "./components/PresentationToolbar";
export { InspectorPanel } from "./inspector/InspectorPanel";
export { PresentationWorkspace } from "./PresentationWorkspace";
export { usePresentationStore, getVisibleObjects, getSelectedObjects } from "./store";
export { PRESENTATION_TOOLS, TOOL_CATEGORIES, getToolConfig, getToolsByCategory } from "./tools/registry";
export { createDefaultObject, generateObjectId } from "./constants";
export { evaluateKeyframes, evaluatePreset } from "./animation/engine";
export { compositePresentationObjects } from "./export/compositor";

export { default as DndProvider } from "./dnd/DndProvider";
export { ToolbarDragSource } from "./dnd/ToolbarDragSource";
export { CanvasDropZone } from "./dnd/CanvasDropZone";
export { SortableLayers } from "./dnd/SortableLayers";
export { MarqueeSelection } from "./canvas/MarqueeSelection";
export { ContextMenu } from "./interaction/ContextMenu";
export { usePresentationKeyboardShortcuts } from "./interaction/useKeyboardShortcuts";
export { useFreehand } from "./drawing/useFreehand";

export type { SnapGuide } from "./store";
export type { MarqueeRect, ContextMenuState } from "./store";

export type {
  PresentationObject,
  PresentationObjectType,
  PresentationToolId,
  PresentationFill,
  PresentationStroke,
  PresentationShadow,
  PresentationBlur,
  PresentationAnimation,
  AnimationKeyframe,
  AnimationPreset,
  PresentationGroup,
  PresentationState,
  ToolConfig,
} from "./types";
export {
  PRESENTATION_TRACK_ID,
  PRESENTATION_TRACK_TYPE,
} from "./types";
