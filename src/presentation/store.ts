import { create } from "zustand";
import type {
  PresentationState,
  PresentationObject,
  PresentationGroup,
  PresentationToolId,
  PresentationAnimation,
  AnimationKeyframe,
} from "./types";
import {
  createDefaultObject,
  generateGroupId,
  generateKeyframeId,
} from "./constants";

const MAX_UNDO = 50;

function snapshot(
  objects: PresentationObject[],
  groups: PresentationGroup[]
) {
  return {
    objects: objects.map((o) => ({ ...o })),
    groups: groups.map((g) => ({ ...g, objectIds: [...g.objectIds] })),
  };
}

interface PresentationActions {
  setObjects: (objects: PresentationObject[]) => void;
  addObject: (object: PresentationObject) => void;
  updateObject: (id: string, patch: Partial<PresentationObject>) => void;
  removeObject: (id: string) => void;
  removeObjects: (ids: string[]) => void;
  duplicateObject: (id: string) => PresentationObject | null;
  duplicateObjects: (ids: string[]) => PresentationObject[];

  selectObject: (id: string, multi?: boolean) => void;
  clearSelection: () => void;
  selectAll: () => void;

  setActiveTool: (tool: PresentationToolId | null) => void;

  moveObject: (id: string, dx: number, dy: number) => void;
  resizeObject: (id: string, width: number, height: number) => void;
  rotateObject: (id: string, rotation: number) => void;

  setObjectTimeRange: (id: string, startTime: number, endTime: number) => void;
  setObjectLayer: (id: string, layerIndex: number) => void;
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

  resetPresentation: () => void;
  loadPresentation: (objects: PresentationObject[], groups?: PresentationGroup[]) => void;
}

type PresentationStore = PresentationState & PresentationActions;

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

export const usePresentationStore = create<PresentationStore>((set, get) => ({
  ...initialState,

  setObjects: (objects) => set({ objects }),

  addObject: (object) => {
    const { objects, groups, undoStack } = get();
    set({
      objects: [...objects, object],
      selectedIds: [object.id],
      undoStack: [...undoStack.slice(-MAX_UNDO + 1), snapshot(objects, groups)],
      redoStack: [],
    });
  },

  updateObject: (id, patch) => {
    const { objects, groups } = get();
    const newObjects = objects.map((o) =>
      o.id === id ? { ...o, ...patch } : o
    );
    set({ objects: newObjects });
  },

  removeObject: (id) => {
    const { objects, groups, selectedIds, undoStack } = get();
    const filtered = objects.filter((o) => o.id !== id);
    const newGroups = groups
      .map((g) => ({
        ...g,
        objectIds: g.objectIds.filter((oid) => oid !== id),
      }))
      .filter((g) => g.objectIds.length > 0);
    set({
      objects: filtered,
      groups: newGroups,
      selectedIds: selectedIds.filter((sid) => sid !== id),
      undoStack: [...undoStack.slice(-MAX_UNDO + 1), snapshot(objects, groups)],
      redoStack: [],
    });
  },

  removeObjects: (ids) => {
    const idSet = new Set(ids);
    const { objects, groups, selectedIds, undoStack } = get();
    const filtered = objects.filter((o) => !idSet.has(o.id));
    const newGroups = groups
      .map((g) => ({
        ...g,
        objectIds: g.objectIds.filter((oid) => !idSet.has(oid)),
      }))
      .filter((g) => g.objectIds.length > 0);
    set({
      objects: filtered,
      groups: newGroups,
      selectedIds: selectedIds.filter((sid) => !idSet.has(sid)),
      undoStack: [...undoStack.slice(-MAX_UNDO + 1), snapshot(objects, groups)],
      redoStack: [],
    });
  },

  duplicateObject: (id) => {
    const { objects, groups, undoStack } = get();
    const original = objects.find((o) => o.id === id);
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
          ...kf,
          id: generateKeyframeId(),
        })),
      },
    });
    set({
      objects: [...objects, dup],
      selectedIds: [dup.id],
      undoStack: [...undoStack.slice(-MAX_UNDO + 1), snapshot(objects, groups)],
      redoStack: [],
    });
    return dup;
  },

  duplicateObjects: (ids) => {
    const { objects, groups, undoStack } = get();
    const idSet = new Set(ids);
    const toDup = objects.filter((o) => idSet.has(o.id));
    if (toDup.length === 0) return [];
    const duplicates: PresentationObject[] = toDup.map((original) =>
      createDefaultObject(original.type, {
        ...original,
        id: undefined as unknown as string,
        x: original.x + 0.02,
        y: original.y + 0.02,
        name: `${original.name} (copy)`,
        animation: {
          ...original.animation,
          keyframes: original.animation.keyframes.map((kf) => ({
            ...kf,
            id: generateKeyframeId(),
          })),
        },
      })
    );
    set({
      objects: [...objects, ...duplicates],
      selectedIds: duplicates.map((d) => d.id),
      undoStack: [...undoStack.slice(-MAX_UNDO + 1), snapshot(objects, groups)],
      redoStack: [],
    });
    return duplicates;
  },

  selectObject: (id, multi = false) => {
    const { selectedIds, objects } = get();
    if (multi) {
      const isSelected = selectedIds.includes(id);
      if (isSelected) {
        set({ selectedIds: selectedIds.filter((sid) => sid !== id) });
      } else {
        set({ selectedIds: [...selectedIds, id] });
      }
    } else {
      const obj = objects.find((o) => o.id === id);
      if (!obj || obj.locked) return;
      set({ selectedIds: [id] });
    }
  },

  clearSelection: () => set({ selectedIds: [] }),

  selectAll: () => {
    const { objects } = get();
    const selectable = objects.filter((o) => !o.locked && !o.hidden).map((o) => o.id);
    set({ selectedIds: selectable });
  },

  setActiveTool: (tool) => set({ activeTool: tool }),

  moveObject: (id, dx, dy) => {
    const { objects } = get();
    set({
      objects: objects.map((o) =>
        o.id === id ? { ...o, x: o.x + dx, y: o.y + dy } : o
      ),
    });
  },

  resizeObject: (id, width, height) => {
    const { objects } = get();
    set({
      objects: objects.map((o) =>
        o.id === id ? { ...o, width: Math.max(10, width), height: Math.max(10, height) } : o
      ),
    });
  },

  rotateObject: (id, rotation) => {
    const { objects } = get();
    set({
      objects: objects.map((o) => (o.id === id ? { ...o, rotation } : o)),
    });
  },

  setObjectTimeRange: (id, startTime, endTime) => {
    const { objects } = get();
    set({
      objects: objects.map((o) =>
        o.id === id ? { ...o, startTime, endTime } : o
      ),
    });
  },

  setObjectLayer: (id, layerIndex) => {
    const { objects } = get();
    set({
      objects: objects.map((o) =>
        o.id === id ? { ...o, layerIndex } : o
      ),
    });
  },

  sendBackward: (id) => {
    const { objects } = get();
    const target = objects.find((o) => o.id === id);
    if (!target) return;
    const newObjects = objects.map((o) => {
      if (o.id === id) return { ...o, layerIndex: Math.max(0, o.layerIndex - 1) };
      if (o.layerIndex === target.layerIndex - 1) return { ...o, layerIndex: o.layerIndex + 1 };
      return o;
    });
    set({ objects: newObjects });
  },

  bringForward: (id) => {
    const { objects } = get();
    const target = objects.find((o) => o.id === id);
    if (!target) return;
    const maxLayer = Math.max(...objects.map((o) => o.layerIndex));
    const newObjects = objects.map((o) => {
      if (o.id === id) return { ...o, layerIndex: Math.min(maxLayer, o.layerIndex + 1) };
      if (o.layerIndex === target.layerIndex + 1) return { ...o, layerIndex: o.layerIndex - 1 };
      return o;
    });
    set({ objects: newObjects });
  },

  sendToBack: (id) => {
    const { objects } = get();
    const target = objects.find((o) => o.id === id);
    if (!target) return;
    const newObjects = objects.map((o) => {
      if (o.id === id) return { ...o, layerIndex: 0 };
      if (o.layerIndex < target.layerIndex) return { ...o, layerIndex: o.layerIndex + 1 };
      return o;
    });
    set({ objects: newObjects });
  },

  bringToFront: (id) => {
    const { objects } = get();
    const maxLayer = Math.max(...objects.map((o) => o.layerIndex));
    const target = objects.find((o) => o.id === id);
    if (!target) return;
    const newObjects = objects.map((o) => {
      if (o.id === id) return { ...o, layerIndex: maxLayer + 1 };
      if (o.layerIndex > target.layerIndex) return { ...o, layerIndex: o.layerIndex - 1 };
      return o;
    });
    set({ objects: newObjects });
  },

  toggleLock: (id) => {
    const { objects } = get();
    set({
      objects: objects.map((o) =>
        o.id === id ? { ...o, locked: !o.locked } : o
      ),
    });
  },

  toggleHidden: (id) => {
    const { objects } = get();
    set({
      objects: objects.map((o) =>
        o.id === id ? { ...o, hidden: !o.hidden } : o
      ),
    });
  },

  lockSelection: () => {
    const { objects, selectedIds } = get();
    const idSet = new Set(selectedIds);
    set({ objects: objects.map((o) => (idSet.has(o.id) ? { ...o, locked: true } : o)) });
  },

  unlockSelection: () => {
    const { objects, selectedIds } = get();
    const idSet = new Set(selectedIds);
    set({ objects: objects.map((o) => (idSet.has(o.id) ? { ...o, locked: false } : o)) });
  },

  addGroup: (objectIds) => {
    const { groups } = get();
    const group: PresentationGroup = {
      id: generateGroupId(),
      name: `Group ${groups.length + 1}`,
      objectIds: [...objectIds],
      locked: false,
      hidden: false,
    };
    set({ groups: [...groups, group], selectedIds: [] });
    return group;
  },

  ungroup: (groupId) => {
    const { groups } = get();
    set({
      groups: groups.filter((g) => g.id !== groupId),
    });
  },

  addToGroup: (groupId, objectIds) => {
    const { groups } = get();
    set({
      groups: groups.map((g) =>
        g.id === groupId
          ? { ...g, objectIds: [...new Set([...g.objectIds, ...objectIds])] }
          : g
      ),
    });
  },

  removeFromGroup: (objectIds) => {
    const { groups } = get();
    const idSet = new Set(objectIds);
    set({
      groups: groups
        .map((g) => ({
          ...g,
          objectIds: g.objectIds.filter((oid) => !idSet.has(oid)),
        }))
        .filter((g) => g.objectIds.length > 0),
    });
  },

  addKeyframe: (objectId, keyframe) => {
    const { objects } = get();
    set({
      objects: objects.map((o) =>
        o.id === objectId
          ? {
              ...o,
              animation: {
                ...o.animation,
                keyframes: [...o.animation.keyframes, keyframe].sort(
                  (a, b) => a.time - b.time
                ),
              },
            }
          : o
      ),
    });
  },

  updateKeyframe: (objectId, keyframeId, patch) => {
    const { objects } = get();
    set({
      objects: objects.map((o) =>
        o.id === objectId
          ? {
              ...o,
              animation: {
                ...o.animation,
                keyframes: o.animation.keyframes.map((kf) =>
                  kf.id === keyframeId ? { ...kf, ...patch } : kf
                ),
              },
            }
          : o
      ),
    });
  },

  removeKeyframe: (objectId, keyframeId) => {
    const { objects } = get();
    set({
      objects: objects.map((o) =>
        o.id === objectId
          ? {
              ...o,
              animation: {
                ...o.animation,
                keyframes: o.animation.keyframes.filter(
                  (kf) => kf.id !== keyframeId
                ),
              },
            }
          : o
      ),
    });
  },

  setAnimationPreset: (objectId, preset, duration = 0.5) => {
    const { objects } = get();
    set({
      objects: objects.map((o) =>
        o.id === objectId
          ? {
              ...o,
              animation: {
                ...o.animation,
                enabled: preset !== "none",
                preset,
                presetDuration: duration,
                keyframes: preset === "none" ? [] : o.animation.keyframes,
              },
            }
          : o
      ),
    });
  },

  cutSelection: () => {
    const { objects, selectedIds, groups, undoStack } = get();
    const idSet = new Set(selectedIds);
    const cutObjects = objects.filter((o) => idSet.has(o.id));
    set({
      clipboard: cutObjects.map((o) => ({ ...o })),
      objects: objects.filter((o) => !idSet.has(o.id)),
      groups: groups
        .map((g) => ({ ...g, objectIds: g.objectIds.filter((oid) => !idSet.has(oid)) }))
        .filter((g) => g.objectIds.length > 0),
      selectedIds: [],
      undoStack: [...undoStack.slice(-MAX_UNDO + 1), snapshot(objects, groups)],
      redoStack: [],
    });
  },

  copySelection: () => {
    const { objects, selectedIds } = get();
    const idSet = new Set(selectedIds);
    set({ clipboard: objects.filter((o) => idSet.has(o.id)).map((o) => ({ ...o })) });
  },

  pasteObjects: () => {
    const { clipboard, objects, groups, undoStack } = get();
    if (clipboard.length === 0) return;
    const pasted = clipboard.map((c) =>
      createDefaultObject(c.type, {
        ...c,
        id: undefined as unknown as string,
        x: c.x + 0.03,
        y: c.y + 0.03,
        name: `${c.name} (copy)`,
        animation: {
          ...c.animation,
          keyframes: c.animation.keyframes.map((kf) => ({
            ...kf,
            id: generateKeyframeId(),
          })),
        },
      })
    );
    set({
      objects: [...objects, ...pasted],
      selectedIds: pasted.map((p) => p.id),
      undoStack: [...undoStack.slice(-MAX_UNDO + 1), snapshot(objects, groups)],
      redoStack: [],
    });
  },

  undo: () => {
    const { undoStack, objects, groups } = get();
    if (undoStack.length === 0) return;
    const prev = undoStack[undoStack.length - 1];
    set({
      objects: prev.objects,
      groups: prev.groups,
      selectedIds: [],
      undoStack: undoStack.slice(0, -1),
      redoStack: [...get().redoStack, snapshot(objects, groups)].slice(-MAX_UNDO),
    });
  },

  redo: () => {
    const { redoStack, objects, groups } = get();
    if (redoStack.length === 0) return;
    const next = redoStack[redoStack.length - 1];
    set({
      objects: next.objects,
      groups: next.groups,
      selectedIds: [],
      undoStack: [...get().undoStack, snapshot(objects, groups)].slice(-MAX_UNDO),
      redoStack: redoStack.slice(0, -1),
    });
  },

  setSnapEnabled: (enabled) => set({ snapEnabled: enabled }),
  setShowAlignmentGuides: (show) => set({ showAlignmentGuides: show }),

  resetPresentation: () => {
    set({ ...initialState });
  },

  loadPresentation: (objects, groups = []) => {
    set({
      objects,
      groups,
      selectedIds: [],
      undoStack: [],
      redoStack: [],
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
