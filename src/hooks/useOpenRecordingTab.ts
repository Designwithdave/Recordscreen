import { useCallback } from "react";
import { useNavigate } from "react-router-dom";
import { loadRecordingSessionFromDisk, type RecordingMediaRef } from "@/lib/recordingMedia";
import { useEditorSessionStore } from "@/state/editorSession";

/**
 * Opens a project tab's recording in the editor: straight away if its session
 * is still in memory, otherwise after reloading its files from disk.
 */
export function useOpenRecordingTab() {
  const navigate = useNavigate();
  return useCallback(
    async (target: { sessionId: string; media: RecordingMediaRef | null }): Promise<boolean> => {
      const inMemory = useEditorSessionStore.getState().sessions[target.sessionId];
      if (!inMemory) {
        if (!target.media) return false;
        try {
          await loadRecordingSessionFromDisk(target.sessionId, target.media);
        } catch (error) {
          console.warn("[Tabs] Couldn't load recording from disk:", error);
          return false;
        }
      }
      navigate(`/editor/${target.sessionId}`);
      return true;
    },
    [navigate]
  );
}
