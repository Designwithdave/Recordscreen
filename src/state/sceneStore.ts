import { create } from "zustand";
import type { Scene, ScenePartial, SceneValidationResult } from "@/types/scene";
import { SCENE_DEFAULTS } from "@/types/scene";
import {
  loadScenes,
  saveScenes,
  loadActiveSceneId,
  saveActiveSceneId,
} from "@/lib/scenePersistence";

function generateId(): string {
  return `scene-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

interface SceneStoreState {
  scenes: Scene[];
  activeSceneId: string | null;
  selectedSceneId: string | null;

  createScene: (overrides?: ScenePartial) => Scene;
  updateScene: (id: string, updates: ScenePartial) => void;
  duplicateScene: (id: string) => Scene | null;
  deleteScene: (id: string) => void;
  reorderScenes: (fromIndex: number, toIndex: number) => void;
  activateScene: (id: string | null) => void;
  selectScene: (id: string | null) => void;
  getActiveScene: () => Scene | null;
  getSceneById: (id: string) => Scene | null;
  validateScenes: (availableSourceIds: string[]) => SceneValidationResult;
  markSourceUnavailable: (sourceId: string) => void;
  updateSceneSource: (sceneId: string, sourceId: string, sourceName: string) => void;
  persist: () => void;
  hydrate: () => void;
  reset: () => void;
}

export const useSceneStore = create<SceneStoreState>((set, get) => ({
  scenes: [],
  activeSceneId: null,
  selectedSceneId: null,

  createScene: (overrides?: ScenePartial) => {
    const now = Date.now();
    const scenes = get().scenes;
    const scene = {
      ...SCENE_DEFAULTS,
      id: generateId(),
      name: (overrides?.name as string | undefined) ?? `Scene ${scenes.length + 1}`,
      order: scenes.length,
      createdAt: now,
      updatedAt: now,
      ...overrides,
    } as Scene;
    set((state) => ({
      scenes: [...state.scenes, scene],
    }));
    get().persist();
    return scene;
  },

  updateScene: (id, updates) => {
    set((state) => ({
      scenes: state.scenes.map((s) =>
        s.id === id ? { ...s, ...updates, updatedAt: Date.now() } : s
      ),
    }));
    get().persist();
  },

  duplicateScene: (id) => {
    const source = get().scenes.find((s) => s.id === id);
    if (!source) return null;
    const now = Date.now();
    const scenes = get().scenes;
    const duplicate: Scene = {
      ...source,
      id: generateId(),
      name: `${source.name} Copy`,
      order: scenes.length,
      createdAt: now,
      updatedAt: now,
    };
    set((state) => ({
      scenes: [...state.scenes, duplicate],
    }));
    get().persist();
    return duplicate;
  },

  deleteScene: (id) => {
    set((state) => {
      const filtered = state.scenes.filter((s) => s.id !== id);
      const reordered = filtered.map((s, i) => ({ ...s, order: i }));
      return {
        scenes: reordered,
        activeSceneId: state.activeSceneId === id ? null : state.activeSceneId,
        selectedSceneId: state.selectedSceneId === id ? null : state.selectedSceneId,
      };
    });
    get().persist();
  },

  reorderScenes: (fromIndex, toIndex) => {
    set((state) => {
      const scenes = [...state.scenes];
      const [moved] = scenes.splice(fromIndex, 1);
      scenes.splice(toIndex, 0, moved);
      const reordered = scenes.map((s, i) => ({ ...s, order: i }));
      return { scenes: reordered };
    });
    get().persist();
  },

  activateScene: (id) => {
    set({ activeSceneId: id });
    saveActiveSceneId(id);
  },

  selectScene: (id) => {
    set({ selectedSceneId: id });
  },

  getActiveScene: () => {
    const { scenes, activeSceneId } = get();
    return scenes.find((s) => s.id === activeSceneId) ?? null;
  },

  getSceneById: (id) => {
    return get().scenes.find((s) => s.id === id) ?? null;
  },

  validateScenes: (availableSourceIds) => {
    const { scenes } = get();
    const errors: SceneValidationResult["errors"] = [];
    for (const scene of scenes) {
      if (scene.sourceId && !availableSourceIds.includes(scene.sourceId)) {
        errors.push({
          sceneId: scene.id,
          field: "sourceId",
          message: `"${scene.sourceName ?? scene.name}" source is no longer available`,
        });
      }
    }
    return { valid: errors.length === 0, errors };
  },

  markSourceUnavailable: (sourceId) => {
    set((state) => ({
      scenes: state.scenes.map((s) =>
        s.sourceId === sourceId
          ? { ...s, sourceAvailable: false, updatedAt: Date.now() }
          : s
      ),
    }));
    get().persist();
  },

  updateSceneSource: (sceneId, sourceId, sourceName) => {
    set((state) => ({
      scenes: state.scenes.map((s) =>
        s.id === sceneId
          ? {
              ...s,
              sourceId,
              sourceName,
              sourceAvailable: true,
              updatedAt: Date.now(),
            }
          : s
      ),
    }));
    get().persist();
  },

  persist: () => {
    saveScenes(get().scenes);
  },

  hydrate: () => {
    const scenes = loadScenes();
    const activeSceneId = loadActiveSceneId();
    const validActive = activeSceneId && scenes.some((s) => s.id === activeSceneId);
    set({
      scenes,
      activeSceneId: validActive ? activeSceneId : null,
    });
  },

  reset: () => {
    set({ scenes: [], activeSceneId: null, selectedSceneId: null });
  },
}));
