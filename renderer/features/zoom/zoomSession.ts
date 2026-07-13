/**
 * Zoom Session — renderer feature
 *
 * Manages the lifecycle of a zoom keyframe session:
 *   - Generation from a cursor dataset
 *   - Persistence to disk (via IPC → fileWriter)
 *   - Editing (add, remove, modify keyframes)
 *   - Evaluation at a given video time
 *
 * A ZoomSession is the "project file" for zoom data.
 * It is saved as zoom.json alongside video.webm + cursor.json.
 */

import { useState, useCallback, useRef } from "react";
import type { ZoomKeyframe, ZoomSession, ZoomSessionOptions, CursorDataset } from "../../../../shared/types";
import { generateZoomKeyframes, evaluateZoomAtTime } from "./zoomEngine";

// ---------------------------------------------------------------------------
// Hook
// ---------------------------------------------------------------------------

export function useZoomSession() {
  const [session, setSession] = useState<ZoomSession | null>(null);
  const [isDirty, setIsDirty] = useState(false);

  // ── Generate from dataset ────────────────────────────────────────────────

  const createFromDataset = useCallback(
    (dataset: CursorDataset, opts?: ZoomSessionOptions): ZoomSession => {
      const keyframes = generateZoomKeyframes(dataset, opts);
      const newSession: ZoomSession = {
        id: `zoom-${Date.now()}`,
        keyframes,
        generatedAt: Date.now(),
        options: opts ?? {},
      };
      setSession(newSession);
      setIsDirty(false);
      return newSession;
    },
    []
  );

  // ── Keyframe editing ─────────────────────────────────────────────────────

  const addKeyframe = useCallback((kf: ZoomKeyframe) => {
    setSession((prev) => {
      if (!prev) return prev;
      const updated = [...prev.keyframes, kf].sort((a, b) => a.time - b.time);
      return { ...prev, keyframes: updated };
    });
    setIsDirty(true);
  }, []);

  const removeKeyframe = useCallback((time: number) => {
    setSession((prev) => {
      if (!prev) return prev;
      return { ...prev, keyframes: prev.keyframes.filter((k) => k.time !== time) };
    });
    setIsDirty(true);
  }, []);

  const updateKeyframe = useCallback(
    (time: number, updates: Partial<ZoomKeyframe>) => {
      setSession((prev) => {
        if (!prev) return prev;
        const keyframes = prev.keyframes.map((k) =>
          k.time === time ? { ...k, ...updates } : k
        );
        return { ...prev, keyframes };
      });
      setIsDirty(true);
    },
    []
  );

  const moveKeyframe = useCallback((oldTime: number, newTime: number) => {
    setSession((prev) => {
      if (!prev) return prev;
      const keyframes = prev.keyframes
        .map((k) => (k.time === oldTime ? { ...k, time: newTime } : k))
        .sort((a, b) => a.time - b.time);
      return { ...prev, keyframes };
    });
    setIsDirty(true);
  }, []);

  // ── Evaluation ───────────────────────────────────────────────────────────

  const evaluate = useCallback(
    (time: number) => {
      if (!session) return { scale: 1, originX: 50, originY: 50 };
      return evaluateZoomAtTime(session.keyframes, time);
    },
    [session]
  );

  // ── Serialization ────────────────────────────────────────────────────────

  const toJSON = useCallback((): string | null => {
    if (!session) return null;
    return JSON.stringify(session, null, 2);
  }, [session]);

  const fromJSON = useCallback((json: string): ZoomSession => {
    const parsed = JSON.parse(json) as ZoomSession;
    setSession(parsed);
    setIsDirty(false);
    return parsed;
  }, []);

  // ── Reset ────────────────────────────────────────────────────────────────

  const reset = useCallback(() => {
    setSession(null);
    setIsDirty(false);
  }, []);

  return {
    session,
    isDirty,
    keyframes: session?.keyframes ?? [],
    createFromDataset,
    addKeyframe,
    removeKeyframe,
    updateKeyframe,
    moveKeyframe,
    evaluate,
    toJSON,
    fromJSON,
    reset,
  };
}
