/**
 * Electron Preload Script
 *
 * Runs in a special context that has access to both Node.js APIs and the
 * browser DOM. Uses contextBridge to safely expose electronBridge to the
 * renderer (React app) without enabling full Node.js access.
 *
 * The shape of electronBridge MUST match the ElectronBridge interface in
 * src/lib/nativeBridge.ts in the React app.
 */

import { contextBridge, ipcRenderer, IpcRendererEvent } from "electron";

// ─────────────────────────────────────────────────────────────────────────────
// Listener maps — store the IPC-compatible wrapper for each user callback so
// that ipcRenderer.off receives the exact same function reference as .on.
// WeakMap ensures entries are garbage-collected when the callback is released.
// ─────────────────────────────────────────────────────────────────────────────

const telemetryBatchListeners = new WeakMap<
  (batch: unknown[]) => void,
  (event: IpcRendererEvent, batch: unknown[]) => void
>();

// ─────────────────────────────────────────────────────────────────────────────
// Expose electronBridge to the renderer
// ─────────────────────────────────────────────────────────────────────────────

contextBridge.exposeInMainWorld("electronBridge", {
  // ── Source / Monitor discovery ─────────────────────────────────────────────
  getSources: () => ipcRenderer.invoke("recorder:getSources"),
  getAllSources: () => ipcRenderer.invoke("recorder:getAllSources"),
  getMonitors: () => ipcRenderer.invoke("recorder:getMonitors"),
  getScreenSourceId: () => ipcRenderer.invoke("recorder:getScreenSourceId"),
  getScreenSourceIdForRegion: () => ipcRenderer.invoke("recorder:getScreenSourceIdForRegion"),

  // ── Recording lifecycle ────────────────────────────────────────────────────
  startRecording: (opts: unknown) =>
    ipcRenderer.invoke("recorder:start", opts),
  stopRecording: () => ipcRenderer.invoke("recorder:stop"),
  pauseRecording: () => ipcRenderer.invoke("recorder:pause"),
  resumeRecording: () => ipcRenderer.invoke("recorder:resume"),

  // ── Video blob persistence ─────────────────────────────────────────────────
  // Call this after stopRecording to persist the WebM blob from MediaRecorder
  saveBlob: (sessionId: string, buffer: ArrayBuffer) =>
    ipcRenderer.invoke("recorder:saveBlob", sessionId, buffer),

  // ── Dataset I/O ────────────────────────────────────────────────────────────
  loadDataset: (filePath: string) =>
    ipcRenderer.invoke("dataset:load", filePath),

  // ── Live telemetry streaming ───────────────────────────────────────────────
  onTelemetryBatch: (cb: (batch: unknown[]) => void) => {
    const wrapper = (_event: IpcRendererEvent, batch: unknown[]) => cb(batch);
    telemetryBatchListeners.set(cb, wrapper);
    ipcRenderer.on("telemetry:batch", wrapper);
  },
  offTelemetryBatch: (cb: (batch: unknown[]) => void) => {
    const wrapper = telemetryBatchListeners.get(cb);
    if (wrapper) {
      ipcRenderer.off("telemetry:batch", wrapper);
      telemetryBatchListeners.delete(cb);
    }
  },
});
