import type { Scene, ScenePartial, SceneValidationResult } from "@/types/scene";
import { useSceneStore } from "@/state/sceneStore";

export type SceneSwitchCallback = (scene: Scene) => Promise<boolean>;

export class SceneManager {
  private switchCallback: SceneSwitchCallback | null = null;

  onSceneSwitch(callback: SceneSwitchCallback): void {
    this.switchCallback = callback;
  }

  createScene(overrides?: ScenePartial): Scene {
    return useSceneStore.getState().createScene(overrides);
  }

  updateScene(id: string, updates: ScenePartial): void {
    useSceneStore.getState().updateScene(id, updates);
  }

  duplicateScene(id: string): Scene | null {
    return useSceneStore.getState().duplicateScene(id);
  }

  deleteScene(id: string): void {
    useSceneStore.getState().deleteScene(id);
  }

  reorderScenes(fromIndex: number, toIndex: number): void {
    useSceneStore.getState().reorderScenes(fromIndex, toIndex);
  }

  async activateScene(id: string): Promise<boolean> {
    const scene = useSceneStore.getState().getSceneById(id);
    if (!scene) return false;

    if (!scene.sourceAvailable || !scene.sourceId) {
      console.warn("[SceneManager] Scene source unavailable:", scene.name);
      return false;
    }

    if (this.switchCallback) {
      const success = await this.switchCallback(scene);
      if (success) {
        useSceneStore.getState().activateScene(id);
      }
      return success;
    }

    useSceneStore.getState().activateScene(id);
    return true;
  }

  getActiveScene(): Scene | null {
    return useSceneStore.getState().getActiveScene();
  }

  getScenes(): Scene[] {
    return useSceneStore.getState().scenes;
  }

  validateScenes(availableSourceIds: string[]): SceneValidationResult {
    return useSceneStore.getState().validateScenes(availableSourceIds);
  }

  preloadScenes(): void {
    useSceneStore.getState().hydrate();
  }

  persistScenes(): void {
    useSceneStore.getState().persist();
  }
}

let instance: SceneManager | null = null;

export function getSceneManager(): SceneManager {
  if (!instance) {
    instance = new SceneManager();
  }
  return instance;
}
