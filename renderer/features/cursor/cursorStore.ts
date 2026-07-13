/**
 * Cursor Store — renderer feature
 *
 * In-memory store for live and post-recording cursor telemetry.
 * Designed to be used with React state via the `useCursorStore` hook.
 *
 * In Electron (native) mode:
 *   - Samples stream in via `ipc.onTelemetryBatch` at ~120Hz
 *   - After recording stops, the full dataset is loaded from cursor.json
 *
 * In browser fallback mode:
 *   - Samples are collected from DOM mouse events + rAF
 *   - The dataset is built in memory from `CursorDatasetBuilder`
 */

import { useRef, useState, useCallback, useEffect } from "react";
import type { CursorSample, CursorDataset } from "../../../../shared/types";
import { ipc, isElectron } from "../../lib/ipc";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface CursorStoreState {
  /** All collected samples (may be partial during recording) */
  samples: CursorSample[];
  /** Total sample count — cheaper to read than samples.length */
  sampleCount: number;
  /** Whether native telemetry is being streamed */
  isStreaming: boolean;
  /** Full loaded dataset (set after recording stops) */
  dataset: CursorDataset | null;
}

// ---------------------------------------------------------------------------
// Hook
// ---------------------------------------------------------------------------

/**
 * `useCursorStore` manages cursor telemetry for a single recording session.
 *
 * Usage:
 *   const store = useCursorStore();
 *   store.startStreaming();        // during recording
 *   store.stopStreaming();         // on stop
 *   store.loadDataset(path);       // after stop (Electron)
 *   const samples = store.samples; // read-only access
 */
export function useCursorStore() {
  const [state, setState] = useState<CursorStoreState>({
    samples: [],
    sampleCount: 0,
    isStreaming: false,
    dataset: null,
  });

  // Internal buffer — avoid state updates on every sample during recording
  const bufferRef = useRef<CursorSample[]>([]);
  // Flush timer — batch state updates at ~10Hz for UI performance
  const flushTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // ── Telemetry streaming ────────────────────────────────────────────────────

  const batchHandler = useCallback((batch: CursorSample[]) => {
    bufferRef.current.push(...batch);
  }, []);

  const startStreaming = useCallback(() => {
    if (!isElectron()) return;

    bufferRef.current = [];
    setState((prev) => ({ ...prev, samples: [], sampleCount: 0, isStreaming: true }));

    ipc.onTelemetryBatch(batchHandler);

    // Flush buffer to state at ~10Hz
    flushTimerRef.current = setInterval(() => {
      if (bufferRef.current.length === 0) return;
      const newSamples = [...bufferRef.current];
      bufferRef.current = [];
      setState((prev) => ({
        ...prev,
        samples: [...prev.samples, ...newSamples],
        sampleCount: prev.sampleCount + newSamples.length,
      }));
    }, 100);
  }, [batchHandler]);

  const stopStreaming = useCallback(() => {
    if (!isElectron()) return;

    ipc.offTelemetryBatch(batchHandler);

    if (flushTimerRef.current) {
      clearInterval(flushTimerRef.current);
      flushTimerRef.current = null;
    }

    // Final flush
    if (bufferRef.current.length > 0) {
      const remaining = [...bufferRef.current];
      bufferRef.current = [];
      setState((prev) => ({
        ...prev,
        samples: [...prev.samples, ...remaining],
        sampleCount: prev.sampleCount + remaining.length,
        isStreaming: false,
      }));
    } else {
      setState((prev) => ({ ...prev, isStreaming: false }));
    }
  }, [batchHandler]);

  // ── Browser (DOM) tracking ─────────────────────────────────────────────────

  const startingTimeRef = useRef(0);

  const addSample = useCallback((sample: CursorSample) => {
    bufferRef.current.push(sample);
  }, []);

  const startBrowserTracking = useCallback((startTime: number) => {
    startingTimeRef.current = startTime;
    bufferRef.current = [];
    setState((prev) => ({ ...prev, samples: [], sampleCount: 0, isStreaming: true }));

    flushTimerRef.current = setInterval(() => {
      if (bufferRef.current.length === 0) return;
      const newSamples = [...bufferRef.current];
      bufferRef.current = [];
      setState((prev) => ({
        ...prev,
        samples: [...prev.samples, ...newSamples],
        sampleCount: prev.sampleCount + newSamples.length,
      }));
    }, 100);
  }, []);

  const stopBrowserTracking = useCallback(() => {
    if (flushTimerRef.current) {
      clearInterval(flushTimerRef.current);
      flushTimerRef.current = null;
    }
    const remaining = [...bufferRef.current];
    bufferRef.current = [];
    setState((prev) => ({
      ...prev,
      samples: [...prev.samples, ...remaining],
      sampleCount: prev.sampleCount + remaining.length,
      isStreaming: false,
    }));
  }, []);

  // ── Dataset ────────────────────────────────────────────────────────────────

  const loadDataset = useCallback(async (filePath: string) => {
    const dataset = await ipc.loadDataset(filePath);
    if (dataset) {
      setState((prev) => ({ ...prev, dataset, samples: dataset.samples, sampleCount: dataset.samples.length }));
    }
  }, []);

  const setDataset = useCallback((dataset: CursorDataset) => {
    setState((prev) => ({ ...prev, dataset, samples: dataset.samples, sampleCount: dataset.samples.length }));
  }, []);

  // ── Reset ──────────────────────────────────────────────────────────────────

  const reset = useCallback(() => {
    bufferRef.current = [];
    if (flushTimerRef.current) {
      clearInterval(flushTimerRef.current);
      flushTimerRef.current = null;
    }
    setState({ samples: [], sampleCount: 0, isStreaming: false, dataset: null });
  }, []);

  // ── Cleanup on unmount ─────────────────────────────────────────────────────

  useEffect(() => {
    return () => {
      ipc.offTelemetryBatch(batchHandler);
      if (flushTimerRef.current) clearInterval(flushTimerRef.current);
    };
  }, [batchHandler]);

  return {
    ...state,
    startStreaming,
    stopStreaming,
    addSample,
    startBrowserTracking,
    stopBrowserTracking,
    loadDataset,
    setDataset,
    reset,
  };
}
