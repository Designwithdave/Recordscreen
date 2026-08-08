import { useEffect } from "react";
import type { Scene } from "@/types/scene";

export interface UseRecordingHotkeysOptions {
  scenes: readonly Scene[];
  isActiveSession: boolean;
  onActivateScene: (scene: Scene) => void;
  onOpenSourceChanger: () => void;
}

export function useRecordingHotkeys({
  scenes,
  isActiveSession,
  onActivateScene,
  onOpenSourceChanger,
}: UseRecordingHotkeysOptions): void {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key === "S") {
        e.preventDefault();
        if (isActiveSession) {
          onOpenSourceChanger();
        }
        return;
      }

      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey) {
        const num = parseInt(e.key, 10);
        if (num >= 1 && num <= 9) {
          const sceneIndex = num - 1;
          if (sceneIndex < scenes.length) {
            e.preventDefault();
            const scene = scenes[sceneIndex];
            if (scene && isActiveSession) {
              onActivateScene(scene);
            }
          }
        }
      }
    };

    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [scenes, isActiveSession, onActivateScene, onOpenSourceChanger]);
}
