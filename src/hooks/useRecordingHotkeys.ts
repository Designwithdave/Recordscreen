import { useEffect } from "react";
import type { Scene } from "@/types/scene";
import { CAMERA_LAYOUT_OPTIONS, type CameraLayoutKind } from "@/lib/cameraLayouts";

export interface UseRecordingHotkeysOptions {
  scenes: readonly Scene[];
  isActiveSession: boolean;
  onActivateScene: (scene: Scene) => void;
  onOpenSourceChanger: () => void;
  /** Alt+1…5 picks a camera layout (before or during a take). */
  onSetCameraLayout?: (layout: CameraLayoutKind) => void;
}

export function useRecordingHotkeys({
  scenes,
  isActiveSession,
  onActivateScene,
  onOpenSourceChanger,
  onSetCameraLayout,
}: UseRecordingHotkeysOptions): void {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (onSetCameraLayout && e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
        const target = e.target as HTMLElement | null;
        const typing = !!target?.closest("input, textarea, select, [contenteditable='true']");
        const index = parseInt(e.code.replace("Digit", ""), 10) - 1;
        const option = CAMERA_LAYOUT_OPTIONS[index];
        if (option && !typing) {
          e.preventDefault();
          onSetCameraLayout(option.kind);
          return;
        }
      }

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
  }, [scenes, isActiveSession, onActivateScene, onOpenSourceChanger, onSetCameraLayout]);
}
