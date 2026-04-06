/**
 * Electron Preload Script
 *
 * Runs in a privileged context with access to both Node.js and the DOM.
 * Uses contextBridge to safely expose `window.electronBridge` to the
 * React renderer without leaking Node.js APIs.
 *
 * The shape of electronBridge is documented in renderer/lib/ipc.ts.
 */

import { contextBridge, ipcRenderer, IpcRendererEvent } from "electron";

// Maps user-supplied callbacks to the IPC-compatible wrapper that was registered
// with ipcRenderer.on. This ensures ipcRenderer.off receives the exact same
// function reference that was passed to ipcRenderer.on.
const encodeProgressListeners = new WeakMap<
  (data: { encodedFrame: number }) => void,
  (event: IpcRendererEvent, data: { encodedFrame: number }) => void
>();

const telemetryBatchListeners = new WeakMap<
  (batch: unknown[]) => void,
  (event: IpcRendererEvent, batch: unknown[]) => void
>();

contextBridge.exposeInMainWorld("electronBridge", {
  // ── Source / monitor discovery ─────────────────────────────────────────────
  getSources: () => ipcRenderer.invoke("recorder:getSources"),
  getAllSources: () => ipcRenderer.invoke("recorder:getAllSources"),
  getMonitors: () => ipcRenderer.invoke("recorder:getMonitors"),

  // ── Desktop capturer — returns the source ID for getUserMedia ─────────────
  getScreenSourceId: () => ipcRenderer.invoke("recorder:getScreenSourceId"),
  /** Region capture: same source as full screen — crop is applied in renderer */
  getScreenSourceIdForRegion: () => ipcRenderer.invoke("recorder:getScreenSourceIdForRegion"),

  // ── Recording lifecycle ────────────────────────────────────────────────────
  startRecording: (opts: unknown) => ipcRenderer.invoke("recorder:start", opts),
  stopRecording: () => ipcRenderer.invoke("recorder:stop"),
  pauseRecording: () => ipcRenderer.invoke("recorder:pause"),
  resumeRecording: () => ipcRenderer.invoke("recorder:resume"),

  // ── Video blob persistence ─────────────────────────────────────────────────
  saveBlob: (sessionId: string, buffer: ArrayBuffer) =>
    ipcRenderer.invoke("recorder:saveBlob", sessionId, buffer),

  // ── Dataset I/O ────────────────────────────────────────────────────────────
  loadDataset: (filePath: string) => ipcRenderer.invoke("dataset:load", filePath),

  // ── Native export dialog ───────────────────────────────────────────────────
  selectExportPath: (defaultName: string) =>
    ipcRenderer.invoke("export:selectPath", defaultName),
  saveToPath: (filePath: string, buffer: ArrayBuffer) =>
    ipcRenderer.invoke("export:saveToPath", filePath, buffer),
  openFile: (filePath: string) => ipcRenderer.invoke("export:openFile", filePath),

  // ── Native FFmpeg streaming encoding ──────────────────────────────────────
  //  Replaces the old buffer-based export:encodeNative with a true streaming
  //  pipeline: startEncoding → encodeFrame (×N) → finishEncoding.
  startEncoding: (payload: unknown) =>
    ipcRenderer.invoke("export:startEncoding", payload),
  encodeFrame: (frameBuffer: ArrayBuffer) =>
    ipcRenderer.invoke("export:encodeFrame", frameBuffer),
  finishEncoding: () =>
    ipcRenderer.invoke("export:finishEncoding"),
  abortEncoding: () =>
    ipcRenderer.invoke("export:abortEncoding"),
  onEncodeProgress: (cb: (data: { encodedFrame: number }) => void) => {
    const wrapper = (_event: IpcRendererEvent, data: { encodedFrame: number }) => cb(data);
    encodeProgressListeners.set(cb, wrapper);
    ipcRenderer.on("export:encodeProgress", wrapper);
  },
  offEncodeProgress: (cb: (data: { encodedFrame: number }) => void) => {
    const wrapper = encodeProgressListeners.get(cb);
    if (wrapper) {
      ipcRenderer.off("export:encodeProgress", wrapper);
      encodeProgressListeners.delete(cb);
    }
  },

  // ── Cursor utilities ───────────────────────────────────────────────────────
  getCursorPosition: () => ipcRenderer.invoke("cursor:getPosition"),
  getMonitorDpi: () => ipcRenderer.invoke("cursor:getMonitorDpi"),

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
