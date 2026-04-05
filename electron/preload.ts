/**
 * Electron Preload Script
 *
 * Runs in a privileged context with access to both Node.js and the DOM.
 * Uses contextBridge to safely expose `window.electronBridge` to the
 * React renderer without leaking Node.js APIs.
 *
 * The shape of electronBridge is documented in renderer/lib/ipc.ts.
 */

import { contextBridge, ipcRenderer } from "electron";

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
  onEncodeProgress: (cb: (data: { encodedFrame: number }) => void) =>
    ipcRenderer.on("export:encodeProgress", (_event, data) => cb(data)),
  offEncodeProgress: (cb: (data: { encodedFrame: number }) => void) =>
    ipcRenderer.off(
      "export:encodeProgress",
      cb as Parameters<typeof ipcRenderer.off>[1]
    ),

  // ── Cursor utilities ───────────────────────────────────────────────────────
  getCursorPosition: () => ipcRenderer.invoke("cursor:getPosition"),
  getMonitorDpi: () => ipcRenderer.invoke("cursor:getMonitorDpi"),

  // ── Live telemetry streaming ───────────────────────────────────────────────
  onTelemetryBatch: (cb: (batch: unknown[]) => void) =>
    ipcRenderer.on("telemetry:batch", (_event, data) => cb(data)),
  offTelemetryBatch: (cb: (batch: unknown[]) => void) =>
    ipcRenderer.off(
      "telemetry:batch",
      cb as Parameters<typeof ipcRenderer.off>[1]
    ),
});
