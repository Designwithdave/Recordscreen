import { create } from "zustand";
import { produce } from "immer";
import type {
  PresentationState,
  PresentationObject,
  PresentationGroup,
  PresentationToolId,
  PresentationAnimation,
  AnimationKeyframe,
  PresentationSnapshot,
} from "./types";
import {
  createDefaultObject,
  generateGroupId,
  generateKeyframeId,
} from "./constants";

const MAX_UNDO = 50;

const MIN_ZOOM = 0.1;
const MAX_ZOOM = 8;
function clampZoom(z: number): number {
  if (!Number.isFinite(z)) return 1;
  return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, z));
}

function snapshot(state: PresentationState): PresentationSnapshot {
  return {
    objects: state.objects.map((o) => ({ ...o })),
    groups: state.groups.map((g) => ({ ...g, objectIds: [...g.objectIds] })),
  };
}

export interface MarqueeRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface ContextMenuState {
  x: number;
  y: number;
  objectId?: string;
}

export interface SnapGuide {
  orientation: "vertical" | "horizontal";
  position: number;
  from: number;
  to: number;
  label?: string;
}

export type InteractionPhase =
  | "idle"
  | "dragging-tool"
  | "hovering-canvas"
  | "placed"
  | "selected"
  | "moving-object"
  | "resizing";

export interface PresentationEditorState {
  hoveredObjectId: string | null;
  marqueeRect: MarqueeRect | null;
  contextMenu: ContextMenuState | null;
  isPanning: boolean;
  canvasOffset: { x: number; y: number };
  canvasZoom: number;
  canvasViewportSize: { width: number; height: number };
  gridEnabled: boolean;
  gridSize: number;
  smartGuides: SnapGuide[];
  dropIndicator: { index: number } | null;
  creatingTool: PresentationToolId | null;
  creatingPos: { x: number; y: number } | null;
  interactionPhase: InteractionPhase;
  isDragOverCanvas: boolean;
}

interface PresentationActions {
  setObjects: (objects: PresentationObject[]) => void;
  addObject: (object: PresentationObject) => void;
  addObjects: (objects: PresentationObject[]) => void;
  updateObject: (id: string, patch: Partial<PresentationObject>) => void;
  updateObjects: (patches: { id: string; patch: Partial<PresentationObject> }[]) => void;
  removeObject: (id: string) => void;
  removeObjects: (ids: string[]) => void;
  duplicateObject: (id: string) => PresentationObject | null;
  duplicateObjects: (ids: string[]) => PresentationObject[];

  selectObject: (id: string, multi?: boolean) => void;
  selectObjects: (ids: string[]) => void;
  clearSelection: () => void;
  selectAll: () => void;
  selectInRect: (rect: { x: number; y: number; w: number; h: number }) => void;

  setActiveTool: (tool: PresentationToolId | null) => void;

  moveObject: (id: string, dx: number, dy: number) => void;
  moveObjects: (ids: string[], dx: number, dy: number) => void;
  nudgeSelection: (dx: number, dy: number) => void;
  resizeObject: (id: string, width: number, height: number) => void;
  rotateObject: (id: string, rotation: number) => void;
  commitUndoSnapshot: () => void;

  setObjectTimeRange: (id: string, startTime: number, endTime: number) => void;
  setObjectLayer: (id: string, layerIndex: number) => void;
  reorderLayers: (fromIndex: number, toIndex: number) => void;
  sendBackward: (id: string) => void;
  bringForward: (id: string) => void;
  sendToBack: (id: string) => void;
  bringToFront: (id: string) => void;

  toggleLock: (id: string) => void;
  toggleHidden: (id: string) => void;
  lockSelection: () => void;
  unlockSelection: () => void;

  addGroup: (objectIds: string[]) => PresentationGroup;
  ungroup: (groupId: string) => void;
  addToGroup: (groupId: string, objectIds: string[]) => void;
  removeFromGroup: (objectIds: string[]) => void;

  addKeyframe: (objectId: string, keyframe: AnimationKeyframe) => void;
  updateKeyframe: (
    objectId: string,
    keyframeId: string,
    patch: Partial<AnimationKeyframe>
  ) => void;
  removeKeyframe: (objectId: string, keyframeId: string) => void;
  setAnimationPreset: (
    objectId: string,
    preset: PresentationAnimation["preset"],
    duration?: number
  ) => void;

  cutSelection: () => void;
  copySelection: () => void;
  pasteObjects: () => void;

  undo: () => void;
  redo: () => void;

  setSnapEnabled: (enabled: boolean) => void;
  setShowAlignmentGuides: (show: boolean) => void;
  setGridEnabled: (enabled: boolean) => void;

  setHoveredObjectId: (id: string | null) => void;
  setMarqueeRect: (rect: MarqueeRect | null) => void;
  setContextMenu: (menu: ContextMenuState | null) => void;
  setIsPanning: (panning: boolean) => void;
  setCanvasOffset: (offset: { x: number; y: number }) => void;
  setCanvasZoom: (zoom: number) => void;
  setCanvasViewportSize: (size: { width: number; height: number }) => void;
  zoomBy: (factor: number, center: { x: number; y: number }) => void;
  panBy: (dx: number, dy: number) => void;
  resetView: () => void;
  setSmartGuides: (guides: SnapGuide[]) => void;
  setDropIndicator: (indicator: { index: number } | null) => void;
  setCreatingTool: (toolId: PresentationToolId | null) => void;
  setCreatingPos: (pos: { x: number; y: number } | null) => void;
  setInteractionPhase: (phase: InteractionPhase) => void;
  setIsDragOverCanvas: (over: boolean) => void;

  resetPresentation: () => void;
  loadPresentation: (objects: PresentationObject[], groups?: PresentationGroup[]) => void;
}

export type PresentationStore = PresentationState & PresentationEditorState & PresentationActions;

const initialEditorState: PresentationEditorState = {
  hoveredObjectId: null,
  marqueeRect: null,
  contextMenu: null,
  isPanning: false,
  canvasOffset: { x: 0, y: 0 },
  canvasZoom: 1,
  canvasViewportSize: { width: 0, height: 0 },
  gridEnabled: false,
  gridSize: 20,
  smartGuides: [],
  dropIndicator: null,
  creatingTool: null,
  creatingPos: null,
  interactionPhase: "idle",
  isDragOverCanvas: false,
};

const initialState: PresentationState = {
  objects: [],
  groups: [],
  selectedIds: [],
  activeTool: null,
  clipboard: [],
  undoStack: [],
  redoStack: [],
  snapEnabled: true,
  snapThreshold: 8,
  showAlignmentGuides: true,
};

function pushUndo(set: any, get: any) {
  const state = get() as PresentationStore;
  set({ undoStack: [...state.undoStack.slice(-MAX_UNDO + 1), snapshot(state)], redoStack: [] });
}

/** Snapshot state BEFORE mutation, then apply mutation and push undo. */
function withUndo(set: any, get: any, mutate: () => void) {
  const state = get() as PresentationStore;
  const snap = snapshot(state);
  mutate();
  set({ undoStack: [...state.undoStack.slice(-MAX_UNDO + 1), snap], redoStack: [] });
}

export const usePresentationStore = create<PresentationStore>((set, get) => ({
  ...initialState,
  ...initialEditorState,

  // ── Object CRUD ────────────────────────────────────────────────

  setObjects: (objects) => set({ objects }),

  addObject: (object) => {
    withUndo(set, get, () => {
      set((s) => produce(s, (draft) => {
        draft.objects.push(object);
        draft.selectedIds = [object.id];
      }));
    });
  },

  addObjects: (objects) => {
    withUndo(set, get, () => {
      set((s) => produce(s, (draft) => {
        draft.objects.push(...objects);
        draft.selectedIds = objects.map((o) => o.id);
      }));
    });
  },

  updateObject: (id, patch) =>
    set((s) => produce(s, (draft) => {
      const obj = draft.objects.find((o) => o.id === id);
      if (obj) Object.assign(obj, patch);
    })),

  updateObjects: (patches) =>
    set((s) => produce(s, (draft) => {
      for (const { id, patch } of patches) {
        const obj = draft.objects.find((o) => o.id === id);
        if (obj) Object.assign(obj, patch);
      }
    })),

  removeObject: (id) => {
    withUndo(set, get, () => {
      set((s) => produce(s, (draft) => {
        draft.objects = draft.objects.filter((o) => o.id !== id);
        draft.selectedIds = draft.selectedIds.filter((sid) => sid !== id);
        draft.groups = draft.groups
          .map((g) => ({ ...g, objectIds: g.objectIds.filter((oid) => oid !== id) }))
          .filter((g) => g.objectIds.length > 0);
      }));
    });
  },

  removeObjects: (ids) => {
    const idSet = new Set(ids);
    set((s) => produce(s, (draft) => {
      draft.objects = draft.objects.filter((o) => !idSet.has(o.id));
      draft.selectedIds = draft.selectedIds.filter((sid) => !idSet.has(sid));
      draft.groups = draft.groups
        .map((g) => ({ ...g, objectIds: g.objectIds.filter((oid) => !idSet.has(oid)) }))
        .filter((g) => g.objectIds.length > 0);
    }));
    pushUndo(set, get);
  },

  duplicateObject: (id) => {
    const state = get();
    const original = state.objects.find((o) => o.id === id);
    if (!original) return null;
    const dup = createDefaultObject(original.type, {
      ...original,
      id: undefined as unknown as string,
      x: original.x + 0.02,
      y: original.y + 0.02,
      name: `${original.name} (copy)`,
      animation: {
        ...original.animation,
        keyframes: original.animation.keyframes.map((kf) => ({
          ...kf, id: generateKeyframeId(),
        })),
      },
    });
    set((s) => produce(s, (draft) => {
      draft.objects.push(dup);
      draft.selectedIds = [dup.id];
    }));
    pushUndo(set, get);
    return dup;
  },

  duplicateObjects: (ids) => {
    const state = get();
    const idSet = new Set(ids);
    const toDup = state.objects.filter((o) => idSet.has(o.id));
    if (toDup.length === 0) return [];
    const duplicates = toDup.map((original) =>
      createDefaultObject(original.type, {
        ...original,
        id: undefined as unknown as string,
        x: original.x + 0.02,
        y: original.y + 0.02,
        name: `${original.name} (copy)`,
        animation: {
          ...original.animation,
          keyframes: original.animation.keyframes.map((kf) => ({
            ...kf, id: generateKeyframeId(),
          })),
        },
      })
    );
    set((s) => produce(s, (draft) => {
      draft.objects.push(...duplicates);
      draft.selectedIds = duplicates.map((d) => d.id);
    }));
    pushUndo(set, get);
    return duplicates;
  },

  // ── Selection ──────────────────────────────────────────────────

  selectObject: (id, multi = false) =>
    set((s) => produce(s, (draft) => {
      if (multi) {
        const idx = draft.selectedIds.indexOf(id);
        if (idx >= 0) draft.selectedIds.splice(idx, 1);
        else draft.selectedIds.push(id);
      } else {
        const obj = draft.objects.find((o) => o.id === id);
        if (obj && !obj.locked) draft.selectedIds = [id];
      }
    })),

  selectObjects: (ids) => set({ selectedIds: ids }),

  clearSelection: () => set({ selectedIds: [] }),

  selectAll: () => {
    const state = get();
    set({ selectedIds: state.objects.filter((o) => !o.locked && !o.hidden).map((o) => o.id) });
  },

  selectInRect: (rect) =>
    set((s) => produce(s, (draft) => {
      const vw = s.canvasViewportSize.width || 1;
      const vh = s.canvasViewportSize.height || 1;
      const hits = draft.objects.filter((o) => {
        if (o.locked || o.hidden) return false;
        // o.x/o.y are normalized [0..1]; o.width/o.height are px, so convert
        // the half-extents to normalized before intersecting with the rect.
        const ow = (o.width / 2) / vw;
        const oh = (o.height / 2) / vh;
        return (
          o.x - ow < rect.x + rect.w &&
          o.x + ow > rect.x &&
          o.y - oh < rect.y + rect.h &&
          o.y + oh > rect.y
        );
      });
      draft.selectedIds = hits.map((o) => o.id);
    })),

  setActiveTool: (tool) => set({ activeTool: tool, creatingTool: null }),

  // ── Move / Resize / Rotate ────────────────────────────────────

  moveObject: (id, dx, dy) =>
    set((s) => produce(s, (draft) => {
      const obj = draft.objects.find((o) => o.id === id);
      if (obj) { obj.x += dx; obj.y += dy; }
    })),

  moveObjects: (ids, dx, dy) => {
    const idSet = new Set(ids);
    set((s) => produce(s, (draft) => {
      for (const obj of draft.objects) {
        if (idSet.has(obj.id)) { obj.x += dx; obj.y += dy; }
      }
    }));
  },

  nudgeSelection: (dx, dy) => {
    withUndo(set, get, () => {
      set((s) => produce(s, (draft) => {
        const idSet = new Set(draft.selectedIds);
        for (const obj of draft.objects) {
          if (idSet.has(obj.id) && !obj.locked) {
            obj.x = Math.max(0, Math.min(1, obj.x + dx));
            obj.y = Math.max(0, Math.min(1, obj.y + dy));
          }
        }
      }));
    });
  },

  resizeObject: (id, width, height) =>
    set((s) => produce(s, (draft) => {
      const obj = draft.objects.find((o) => o.id === id);
      if (obj) { obj.width = Math.max(10, width); obj.height = Math.max(10, height); }
    })),

  rotateObject: (id, rotation) =>
    set((s) => produce(s, (draft) => {
      const obj = draft.objects.find((o) => o.id === id);
      if (obj) obj.rotation = rotation;
    })),

  setObjectTimeRange: (id, startTime, endTime) =>
    set((s) => produce(s, (draft) => {
      const obj = draft.objects.find((o) => o.id === id);
      if (obj) { obj.startTime = startTime; obj.endTime = endTime; }
    })),

  setObjectLayer: (id, layerIndex) =>
    set((s) => produce(s, (draft) => {
      const obj = draft.objects.find((o) => o.id === id);
      if (obj) obj.layerIndex = layerIndex;
    })),

  reorderLayers: (fromIndex, toIndex) =>
    set((s) => produce(s, (draft) => {
      const sorted = [...draft.objects].sort((a, b) => a.layerIndex - b.layerIndex);
      if (fromIndex < 0 || fromIndex >= sorted.length || toIndex < 0 || toIndex >= sorted.length) return;
      const [moved] = sorted.splice(fromIndex, 1);
      sorted.splice(toIndex, 0, moved);
      sorted.forEach((o, i) => {
        const obj = draft.objects.find((d) => d.id === o.id);
        if (obj) obj.layerIndex = i;
      });
    })),

  sendBackward: (id) =>
    set((s) => produce(s, (draft) => {
      const obj = draft.objects.find((o) => o.id === id);
      if (!obj) return;
      const others = draft.objects
        .filter((o) => o.id !== id)
        .sort((a, b) => b.layerIndex - a.layerIndex);
      const swapper = others.find((o) => o.layerIndex < obj.layerIndex);
      if (swapper) {
        const tmp = obj.layerIndex;
        obj.layerIndex = swapper.layerIndex;
        swapper.layerIndex = tmp;
      }
    })),

  bringForward: (id) =>
    set((s) => produce(s, (draft) => {
      const obj = draft.objects.find((o) => o.id === id);
      if (!obj) return;
      const others = draft.objects
        .filter((o) => o.id !== id)
        .sort((a, b) => a.layerIndex - b.layerIndex);
      const swapper = others.find((o) => o.layerIndex > obj.layerIndex);
      if (swapper) {
        const tmp = obj.layerIndex;
        obj.layerIndex = swapper.layerIndex;
        swapper.layerIndex = tmp;
      }
    })),

  sendToBack: (id) =>
    set((s) => produce(s, (draft) => {
      const obj = draft.objects.find((o) => o.id === id);
      if (!obj) return;
      const minLayer = Math.min(...draft.objects.map((o) => o.layerIndex));
      obj.layerIndex = minLayer - 1;
    })),

  bringToFront: (id) =>
    set((s) => produce(s, (draft) => {
      const obj = draft.objects.find((o) => o.id === id);
      if (!obj) return;
      const maxLayer = Math.max(...draft.objects.map((o) => o.layerIndex));
      obj.layerIndex = maxLayer + 1;
    })),

  toggleLock: (id) =>
    set((s) => produce(s, (draft) => {
      const obj = draft.objects.find((o) => o.id === id);
      if (obj) obj.locked = !obj.locked;
    })),

  toggleHidden: (id) =>
    set((s) => produce(s, (draft) => {
      const obj = draft.objects.find((o) => o.id === id);
      if (obj) obj.hidden = !obj.hidden;
    })),

  lockSelection: () =>
    set((s) => produce(s, (draft) => {
      const idSet = new Set(draft.selectedIds);
      for (const obj of draft.objects) {
        if (idSet.has(obj.id)) obj.locked = true;
      }
    })),

  unlockSelection: () =>
    set((s) => produce(s, (draft) => {
      const idSet = new Set(draft.selectedIds);
      for (const obj of draft.objects) {
        if (idSet.has(obj.id)) obj.locked = false;
      }
    })),

  // ── Groups ────────────────────────────────────────────────────

  addGroup: (objectIds) => {
    const state = get();
    const group: PresentationGroup = {
      id: generateGroupId(),
      name: `Group ${state.groups.length + 1}`,
      objectIds: [...objectIds],
      locked: false,
      hidden: false,
    };
    set((s) => produce(s, (draft) => {
      draft.groups.push(group);
      draft.selectedIds = [];
    }));
    return group;
  },

  ungroup: (groupId) =>
    set((s) => produce(s, (draft) => {
      draft.groups = draft.groups.filter((g) => g.id !== groupId);
    })),

  addToGroup: (groupId, objectIds) =>
    set((s) => produce(s, (draft) => {
      const group = draft.groups.find((g) => g.id === groupId);
      if (group) group.objectIds = [...new Set([...group.objectIds, ...objectIds])];
    })),

  removeFromGroup: (objectIds) => {
    const idSet = new Set(objectIds);
    set((s) => produce(s, (draft) => {
      draft.groups = draft.groups
        .map((g) => ({ ...g, objectIds: g.objectIds.filter((oid) => !idSet.has(oid)) }))
        .filter((g) => g.objectIds.length > 0);
    }));
  },

  // ── Keyframes ─────────────────────────────────────────────────

  addKeyframe: (objectId, keyframe) =>
    set((s) => produce(s, (draft) => {
      const obj = draft.objects.find((o) => o.id === objectId);
      if (obj) {
        obj.animation.keyframes = [...obj.animation.keyframes, keyframe]
          .sort((a, b) => a.time - b.time);
      }
    })),

  updateKeyframe: (objectId, keyframeId, patch) =>
    set((s) => produce(s, (draft) => {
      const obj = draft.objects.find((o) => o.id === objectId);
      if (obj) {
        obj.animation.keyframes = obj.animation.keyframes.map((kf) =>
          kf.id === keyframeId ? { ...kf, ...patch } : kf
        );
      }
    })),

  removeKeyframe: (objectId, keyframeId) =>
    set((s) => produce(s, (draft) => {
      const obj = draft.objects.find((o) => o.id === objectId);
      if (obj) {
        obj.animation.keyframes = obj.animation.keyframes.filter(
          (kf) => kf.id !== keyframeId
        );
      }
    })),

  setAnimationPreset: (objectId, preset, duration = 0.5) =>
    set((s) => produce(s, (draft) => {
      const obj = draft.objects.find((o) => o.id === objectId);
      if (obj) {
        obj.animation.enabled = preset !== "none";
        obj.animation.preset = preset;
        obj.animation.presetDuration = duration;
        if (preset === "none") obj.animation.keyframes = [];
      }
    })),

  // ── Clipboard ─────────────────────────────────────────────────

  cutSelection: () => {
    const state = get();
    const idSet = new Set(state.selectedIds);
    const cutObjects = state.objects.filter((o) => idSet.has(o.id));
    set((s) => produce(s, (draft) => {
      draft.clipboard = cutObjects.map((o) => ({ ...o }));
      draft.objects = draft.objects.filter((o) => !idSet.has(o.id));
      draft.selectedIds = [];
      draft.groups = draft.groups
        .map((g) => ({ ...g, objectIds: g.objectIds.filter((oid) => !idSet.has(oid)) }))
        .filter((g) => g.objectIds.length > 0);
    }));
    pushUndo(set, get);
  },

  copySelection: () => {
    const state = get();
    const idSet = new Set(state.selectedIds);
    set({ clipboard: state.objects.filter((o) => idSet.has(o.id)).map((o) => ({ ...o })) });
  },

  pasteObjects: () => {
    const state = get();
    if (state.clipboard.length === 0) return;
    const pasted = state.clipboard.map((c) =>
      createDefaultObject(c.type, {
        ...c,
        id: undefined as unknown as string,
        x: c.x + 0.03,
        y: c.y + 0.03,
        name: `${c.name} (copy)`,
        animation: {
          ...c.animation,
          keyframes: c.animation.keyframes.map((kf) => ({
            ...kf, id: generateKeyframeId(),
          })),
        },
      })
    );
    set((s) => produce(s, (draft) => {
      draft.objects.push(...pasted);
      draft.selectedIds = pasted.map((p) => p.id);
    }));
    pushUndo(set, get);
  },

  // ── Undo / Redo ───────────────────────────────────────────────

  commitUndoSnapshot: () => {
    pushUndo(set, get);
  },

  undo: () => {
    const state = get();
    if (state.undoStack.length === 0) return;
    const prev = state.undoStack[state.undoStack.length - 1];
    set((s) => produce(s, (draft) => {
      draft.objects = prev.objects;
      draft.groups = prev.groups;
      draft.selectedIds = [];
      draft.undoStack = draft.undoStack.slice(0, -1);
      draft.redoStack = [...draft.redoStack, snapshot(state)].slice(-MAX_UNDO);
    }));
  },

  redo: () => {
    const state = get();
    if (state.redoStack.length === 0) return;
    const next = state.redoStack[state.redoStack.length - 1];
    set((s) => produce(s, (draft) => {
      draft.objects = next.objects;
      draft.groups = next.groups;
      draft.selectedIds = [];
      draft.undoStack = [...draft.undoStack, snapshot(state)].slice(-MAX_UNDO);
      draft.redoStack = draft.redoStack.slice(0, -1);
    }));
  },

  // ── Settings ──────────────────────────────────────────────────

  setSnapEnabled: (enabled) => set({ snapEnabled: enabled }),
  setShowAlignmentGuides: (show) => set({ showAlignmentGuides: show }),
  setGridEnabled: (enabled) => set({ gridEnabled: enabled }),

  // ── Editor Interaction State ───────────────────────────────────

  setHoveredObjectId: (id) => set({ hoveredObjectId: id }),
  setMarqueeRect: (rect) => set({ marqueeRect: rect }),
  setContextMenu: (menu) => set({ contextMenu: menu }),
  setIsPanning: (panning) => set({ isPanning: panning }),
  setCanvasOffset: (offset) => set({ canvasOffset: offset }),
  setCanvasZoom: (zoom) => set({ canvasZoom: clampZoom(zoom) }),
  setCanvasViewportSize: (size) => set({ canvasViewportSize: size }),
  zoomBy: (factor, center) =>
    set((s) => {
      const cur = s.canvasZoom || 1;
      const nextZoom = clampZoom(cur * factor);
      const ratio = nextZoom / cur;
      return {
        canvasZoom: nextZoom,
        canvasOffset: {
          x: center.x - (center.x - s.canvasOffset.x) * ratio,
          y: center.y - (center.y - s.canvasOffset.y) * ratio,
        },
      };
    }),
  panBy: (dx, dy) =>
    set((s) => ({
      canvasOffset: { x: s.canvasOffset.x + dx, y: s.canvasOffset.y + dy },
    })),
  resetView: () => set({ canvasZoom: 1, canvasOffset: { x: 0, y: 0 } }),
  setSmartGuides: (guides) => set({ smartGuides: guides }),
  setDropIndicator: (indicator) => set({ dropIndicator: indicator }),
  setCreatingTool: (toolId) => set({ creatingTool: toolId }),
  setCreatingPos: (pos) => set((s) => produce(s, (draft) => {
    draft.creatingPos = pos;
    if (pos === null) draft.creatingTool = null;
  })),
  setInteractionPhase: (phase) => set({ interactionPhase: phase }),
  setIsDragOverCanvas: (over) => set({ isDragOverCanvas: over }),

  // ── Reset ─────────────────────────────────────────────────────

  resetPresentation: () => set({ ...initialState, ...initialEditorState }),

  loadPresentation: (objects, groups = []) => {
    set({
      ...initialState, ...initialEditorState,
      objects, groups,
      undoStack: [], redoStack: [],
    });
  },
}));

export function getVisibleObjects(
  objects: PresentationObject[],
  currentTime: number
): PresentationObject[] {
  return objects
    .filter((o) => !o.hidden && o.startTime <= currentTime && o.endTime >= currentTime)
    .sort((a, b) => a.layerIndex - b.layerIndex);
}

export function getSelectedObjects(
  objects: PresentationObject[],
  selectedIds: string[]
): PresentationObject[] {
  const idSet = new Set(selectedIds);
  return objects.filter((o) => idSet.has(o.id));
}
