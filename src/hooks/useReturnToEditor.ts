import { useCallback, useEffect, useState } from "react";
import { useOpenRecordingTab } from "@/hooks/useOpenRecordingTab";
import type { RecordingMediaRef } from "@/lib/recordingMedia";

/**
 * "New recording" from the editor sends you to the recorder. This remembers
 * which tab you came from so the recorder can offer a way back to it.
 */
const RETURN_KEY = "recordscreen.returnToEditor";

export interface ReturnTarget {
  sessionId: string;
  media: RecordingMediaRef | null;
  name: string;
}

export function rememberReturnToEditor(target: ReturnTarget): void {
  try {
    window.sessionStorage.setItem(RETURN_KEY, JSON.stringify(target));
  } catch {
    // storage unavailable — no back button
  }
}

export function clearReturnToEditor(): void {
  try {
    window.sessionStorage.removeItem(RETURN_KEY);
  } catch {
    // ignore
  }
}

function readReturnTarget(): ReturnTarget | null {
  try {
    const raw = window.sessionStorage.getItem(RETURN_KEY);
    return raw ? (JSON.parse(raw) as ReturnTarget) : null;
  } catch {
    return null;
  }
}

export function useReturnToEditor() {
  const openRecordingTab = useOpenRecordingTab();
  const [target, setTarget] = useState<ReturnTarget | null>(() => readReturnTarget());
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setTarget(readReturnTarget());
  }, []);

  const goBack = useCallback(async () => {
    if (!target) return;
    setError(null);
    const ok = await openRecordingTab({ sessionId: target.sessionId, media: target.media });
    if (ok) {
      clearReturnToEditor();
    } else {
      setError(`Couldn't reopen "${target.name}". Its video file may have been moved or deleted.`);
    }
  }, [openRecordingTab, target]);

  return { target, goBack, error };
}
