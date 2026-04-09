"use strict";

// electron/preload.ts
var import_electron = require("electron");
var encodeProgressListeners = /* @__PURE__ */ new WeakMap();
var telemetryBatchListeners = /* @__PURE__ */ new WeakMap();
import_electron.contextBridge.exposeInMainWorld("electronBridge", {
  // ── Source / monitor discovery ─────────────────────────────────────────────
  getSources: () => import_electron.ipcRenderer.invoke("recorder:getSources"),
  getAllSources: () => import_electron.ipcRenderer.invoke("recorder:getAllSources"),
  getMonitors: () => import_electron.ipcRenderer.invoke("recorder:getMonitors"),
  // ── Desktop capturer — returns the source ID for getUserMedia ─────────────
  getScreenSourceId: () => import_electron.ipcRenderer.invoke("recorder:getScreenSourceId"),
  /** Region capture: same source as full screen — crop is applied in renderer */
  getScreenSourceIdForRegion: () => import_electron.ipcRenderer.invoke("recorder:getScreenSourceIdForRegion"),
  // ── Recording lifecycle ────────────────────────────────────────────────────
  startRecording: (opts) => import_electron.ipcRenderer.invoke("recorder:start", opts),
  stopRecording: () => import_electron.ipcRenderer.invoke("recorder:stop"),
  pauseRecording: () => import_electron.ipcRenderer.invoke("recorder:pause"),
  resumeRecording: () => import_electron.ipcRenderer.invoke("recorder:resume"),
  // ── Video blob persistence ─────────────────────────────────────────────────
  saveBlob: (sessionId, buffer) => import_electron.ipcRenderer.invoke("recorder:saveBlob", sessionId, buffer),
  // ── Dataset I/O ────────────────────────────────────────────────────────────
  loadDataset: (filePath) => import_electron.ipcRenderer.invoke("dataset:load", filePath),
  // ── Native export dialog ───────────────────────────────────────────────────
  selectExportPath: (defaultName) => import_electron.ipcRenderer.invoke("export:selectPath", defaultName),
  saveToPath: (filePath, buffer) => import_electron.ipcRenderer.invoke("export:saveToPath", filePath, buffer),
  openFile: (filePath) => import_electron.ipcRenderer.invoke("export:openFile", filePath),
  // ── Native FFmpeg streaming encoding ──────────────────────────────────────
  //  Replaces the old buffer-based export:encodeNative with a true streaming
  //  pipeline: startEncoding → encodeFrame (×N) → finishEncoding.
  startEncoding: (payload) => import_electron.ipcRenderer.invoke("export:startEncoding", payload),
  encodeFrame: (frameBuffer) => import_electron.ipcRenderer.invoke("export:encodeFrame", frameBuffer),
  finishEncoding: () => import_electron.ipcRenderer.invoke("export:finishEncoding"),
  abortEncoding: () => import_electron.ipcRenderer.invoke("export:abortEncoding"),
  onEncodeProgress: (cb) => {
    const wrapper = (_event, data) => cb(data);
    encodeProgressListeners.set(cb, wrapper);
    import_electron.ipcRenderer.on("export:encodeProgress", wrapper);
  },
  offEncodeProgress: (cb) => {
    const wrapper = encodeProgressListeners.get(cb);
    if (wrapper) {
      import_electron.ipcRenderer.off("export:encodeProgress", wrapper);
      encodeProgressListeners.delete(cb);
    }
  },
  // ── Cursor utilities ───────────────────────────────────────────────────────
  getCursorPosition: () => import_electron.ipcRenderer.invoke("cursor:getPosition"),
  getMonitorDpi: () => import_electron.ipcRenderer.invoke("cursor:getMonitorDpi"),
  // ── Live telemetry streaming ───────────────────────────────────────────────
  onTelemetryBatch: (cb) => {
    const wrapper = (_event, batch) => cb(batch);
    telemetryBatchListeners.set(cb, wrapper);
    import_electron.ipcRenderer.on("telemetry:batch", wrapper);
  },
  offTelemetryBatch: (cb) => {
    const wrapper = telemetryBatchListeners.get(cb);
    if (wrapper) {
      import_electron.ipcRenderer.off("telemetry:batch", wrapper);
      telemetryBatchListeners.delete(cb);
    }
  }
});
