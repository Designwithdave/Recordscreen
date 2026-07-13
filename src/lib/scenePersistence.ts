import type { Scene } from "@/types/scene";

const STORAGE_KEY = "screenrec-scenes";
const ACTIVE_SCENE_KEY = "screenrec-active-scene";

export function loadScenes(): Scene[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed;
  } catch {
    return [];
  }
}

export function saveScenes(scenes: Scene[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(scenes));
  } catch (e) {
    console.warn("[ScenePersistence] Failed to save scenes:", e);
  }
}

export function loadActiveSceneId(): string | null {
  try {
    return localStorage.getItem(ACTIVE_SCENE_KEY);
  } catch {
    return null;
  }
}

export function saveActiveSceneId(id: string | null): void {
  try {
    if (id) {
      localStorage.setItem(ACTIVE_SCENE_KEY, id);
    } else {
      localStorage.removeItem(ACTIVE_SCENE_KEY);
    }
  } catch (e) {
    console.warn("[ScenePersistence] Failed to save active scene:", e);
  }
}

export function clearSceneStorage(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
    localStorage.removeItem(ACTIVE_SCENE_KEY);
  } catch (e) {
    console.warn("[ScenePersistence] Failed to clear storage:", e);
  }
}
