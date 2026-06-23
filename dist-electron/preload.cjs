"use strict";

// electron/preload.ts
var import_electron = require("electron");
var windowModeArg = process.argv.find((arg) => arg.startsWith("--window-mode="));
var windowMode = windowModeArg?.split("=")[1] ?? null;
var encodeProgressListeners = /* @__PURE__ */ new WeakMap();
var telemetryBatchListeners = /* @__PURE__ */ new WeakMap();
var updateAvailableListeners = /* @__PURE__ */ new WeakMap();
var updateDownloadedListeners = /* @__PURE__ */ new WeakMap();
var updateProgressListeners = /* @__PURE__ */ new WeakMap();
var updateErrorListeners = /* @__PURE__ */ new WeakMap();
var floatingStateListeners = /* @__PURE__ */ new WeakMap();
var floatingToolbarCommandListeners = /* @__PURE__ */ new WeakMap();
var floatingRecordingCompletedListeners = /* @__PURE__ */ new WeakMap();
var projectOpenPathListeners = /* @__PURE__ */ new WeakMap();
var googleDriveAuthStatusListeners = /* @__PURE__ */ new WeakMap();
var googleDriveUploadProgressListeners = /* @__PURE__ */ new WeakMap();
function reportRendererStartupError(type, payload) {
  try {
    import_electron.ipcRenderer.send("renderer:startup-error", {
      type,
      payload,
      href: window.location.href,
      userAgent: navigator.userAgent,
      ts: Date.now()
    });
  } catch {
  }
}
window.addEventListener("error", (event) => {
  reportRendererStartupError("error", {
    message: event.message,
    filename: event.filename,
    lineno: event.lineno,
    colno: event.colno,
    stack: event.error instanceof Error ? event.error.stack : void 0
  });
});
window.addEventListener("unhandledrejection", (event) => {
  const reason = event.reason;
  reportRendererStartupError("unhandledrejection", {
    message: reason instanceof Error ? reason.message : typeof reason === "string" ? reason : JSON.stringify(reason),
    stack: reason instanceof Error ? reason.stack : void 0
  });
});
import_electron.contextBridge.exposeInMainWorld("electronBridge", {
  getWindowMode: () => windowMode,
  getFloatingRecorderState: () => import_electron.ipcRenderer.invoke("floating:get-state"),
  getPendingCompletedRecording: () => import_electron.ipcRenderer.invoke("recording:get-pending-completed"),
  notifySmokeReady: (payload) => import_electron.ipcRenderer.send("smoke:ready", payload),
  // ── Source / monitor discovery ─────────────────────────────────────────────
  getSources: () => import_electron.ipcRenderer.invoke("recorder:getSources"),
  getAllSources: () => import_electron.ipcRenderer.invoke("recorder:getAllSources"),
  getMonitors: () => import_electron.ipcRenderer.invoke("recorder:getMonitors"),
  // ── Desktop capturer — returns the source ID for getUserMedia ─────────────
  getScreenSourceId: () => import_electron.ipcRenderer.invoke("recorder:getScreenSourceId"),
  /** Region capture: same source as full screen — crop is applied in renderer */
  getScreenSourceIdForRegion: () => import_electron.ipcRenderer.invoke("recorder:getScreenSourceIdForRegion"),
  pickSource: () => import_electron.ipcRenderer.invoke("recorder:pickSource"),
  confirmSourcePickerSelection: (source) => import_electron.ipcRenderer.invoke("recorder:confirmSourcePickerSelection", source),
  // ── Recording lifecycle ────────────────────────────────────────────────────
  startRecording: (opts) => import_electron.ipcRenderer.invoke("recorder:start", opts),
  stopRecording: () => import_electron.ipcRenderer.invoke("recorder:stop"),
  pauseRecording: () => import_electron.ipcRenderer.invoke("recorder:pause"),
  resumeRecording: () => import_electron.ipcRenderer.invoke("recorder:resume"),
  // ── Video blob persistence ─────────────────────────────────────────────────
  saveBlob: (sessionId, buffer) => import_electron.ipcRenderer.invoke("recorder:saveBlob", sessionId, buffer),
  saveNamedBlob: (sessionId, fileName, buffer) => import_electron.ipcRenderer.invoke("recorder:saveNamedBlob", sessionId, fileName, buffer),
  // ── Dataset I/O ────────────────────────────────────────────────────────────
  loadDataset: (filePath) => import_electron.ipcRenderer.invoke("dataset:load", filePath),
  // ── Native export dialog ───────────────────────────────────────────────────
  selectExportPath: (defaultName) => import_electron.ipcRenderer.invoke("export:selectPath", defaultName),
  saveToPath: (filePath, buffer) => import_electron.ipcRenderer.invoke("export:saveToPath", filePath, buffer),
  openFile: (filePath) => import_electron.ipcRenderer.invoke("export:openFile", filePath),
  selectProjectSavePath: (defaultName) => import_electron.ipcRenderer.invoke("project:selectSavePath", defaultName),
  saveProjectToPath: (filePath, contents) => import_electron.ipcRenderer.invoke("project:saveToPath", filePath, contents),
  selectProjectOpenPath: () => import_electron.ipcRenderer.invoke("project:selectOpenPath"),
  readProjectFromPath: (filePath) => import_electron.ipcRenderer.invoke("project:readFromPath", filePath),
  getPendingProjectOpenPath: () => import_electron.ipcRenderer.invoke("project:get-pending-open-path"),
  onProjectOpenPath: (cb) => {
    const wrapper = (_event, filePath) => cb(filePath);
    projectOpenPathListeners.set(cb, wrapper);
    import_electron.ipcRenderer.on("project:open-file", wrapper);
  },
  offProjectOpenPath: (cb) => {
    const wrapper = projectOpenPathListeners.get(cb);
    if (wrapper) {
      import_electron.ipcRenderer.off("project:open-file", wrapper);
      projectOpenPathListeners.delete(cb);
    }
  },
  // ── Native FFmpeg streaming encoding ──────────────────────────────────────
  //  Replaces the old buffer-based export:encodeNative with a true streaming
  //  pipeline: startEncoding → encodeFrame (×N) → finishEncoding.
  startEncoding: (payload) => import_electron.ipcRenderer.invoke("export:startEncoding", payload),
  encodeFrame: (frameBuffer) => import_electron.ipcRenderer.invoke("export:encodeFrame", frameBuffer),
  startEncodedVideoEncoding: (payload) => import_electron.ipcRenderer.invoke("export:startEncodedVideoEncoding", payload),
  encodeVideoChunk: (chunkBuffer) => import_electron.ipcRenderer.invoke("export:encodeVideoChunk", chunkBuffer),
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
  // ── Cursor Theme API ────────────────────────────────────────────────────────
  captureCursorScheme: () => import_electron.ipcRenderer.invoke("cursor:capture-scheme"),
  applyCursorTheme: (assets) => import_electron.ipcRenderer.invoke("cursor:apply-theme", assets),
  restoreCursorScheme: () => import_electron.ipcRenderer.invoke("cursor:restore-scheme"),
  applySingleCursor: (role, asset) => import_electron.ipcRenderer.invoke("cursor:apply-single-cursor", role, asset),
  hasCursorBackup: () => import_electron.ipcRenderer.invoke("cursor:has-backup"),
  // ── Cursor Session (Crash Recovery) ──────────────────────────────────────────
  writeCursorSession: (state) => import_electron.ipcRenderer.invoke("cursor:write-session", state),
  readCursorSession: () => import_electron.ipcRenderer.invoke("cursor:read-session"),
  deleteCursorSession: () => import_electron.ipcRenderer.invoke("cursor:delete-session"),
  validateCursorTheme: (assets) => import_electron.ipcRenderer.invoke("cursor:validate-theme", assets),
  recoverCursorFromStartup: () => import_electron.ipcRenderer.invoke("cursor:recover-startup"),
  // ── POC: Minimal cursor test ─────────────────────────────────────────────────
  testApplyCursor: () => import_electron.ipcRenderer.invoke("cursor:test-apply"),
  testRestoreCursor: () => import_electron.ipcRenderer.invoke("cursor:test-restore"),
  testBackupCursor: () => import_electron.ipcRenderer.invoke("cursor:test-backup"),
  testHasCursorBackup: () => import_electron.ipcRenderer.invoke("cursor:test-has-backup"),
  testKnownGoodCursor: () => import_electron.ipcRenderer.invoke("cursor:test-known-good"),
  testApplyToRole: (ocrRole) => import_electron.ipcRenderer.invoke("cursor:test-apply-role", ocrRole),
  // ── Crash Recovery File I/O ──────────────────────────────────────────────
  writeCrashRecoveryFile: (content, filename) => import_electron.ipcRenderer.invoke("recovery:write", content, filename),
  readCrashRecoveryFileSync: (filename) => import_electron.ipcRenderer.sendSync("recovery:read-sync", filename),
  deleteCrashRecoveryFile: (filename) => import_electron.ipcRenderer.invoke("recovery:delete", filename),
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
  },
  // —— Auto updater events ————————————————————————————————————————————————————————
  onUpdateAvailable: (cb) => {
    const wrapper = (_event, payload) => cb(payload);
    updateAvailableListeners.set(cb, wrapper);
    import_electron.ipcRenderer.on("updater:update-available", wrapper);
  },
  offUpdateAvailable: (cb) => {
    const wrapper = updateAvailableListeners.get(cb);
    if (wrapper) {
      import_electron.ipcRenderer.off("updater:update-available", wrapper);
      updateAvailableListeners.delete(cb);
    }
  },
  onUpdateDownloaded: (cb) => {
    const wrapper = (_event, payload) => cb(payload);
    updateDownloadedListeners.set(cb, wrapper);
    import_electron.ipcRenderer.on("updater:update-downloaded", wrapper);
  },
  offUpdateDownloaded: (cb) => {
    const wrapper = updateDownloadedListeners.get(cb);
    if (wrapper) {
      import_electron.ipcRenderer.off("updater:update-downloaded", wrapper);
      updateDownloadedListeners.delete(cb);
    }
  },
  onUpdateProgress: (cb) => {
    const wrapper = (_event, payload) => cb(payload);
    updateProgressListeners.set(cb, wrapper);
    import_electron.ipcRenderer.on("updater:download-progress", wrapper);
  },
  offUpdateProgress: (cb) => {
    const wrapper = updateProgressListeners.get(cb);
    if (wrapper) {
      import_electron.ipcRenderer.off("updater:download-progress", wrapper);
      updateProgressListeners.delete(cb);
    }
  },
  onUpdateError: (cb) => {
    const wrapper = (_event, payload) => cb(payload);
    updateErrorListeners.set(cb, wrapper);
    import_electron.ipcRenderer.on("updater:error", wrapper);
  },
  offUpdateError: (cb) => {
    const wrapper = updateErrorListeners.get(cb);
    if (wrapper) {
      import_electron.ipcRenderer.off("updater:error", wrapper);
      updateErrorListeners.delete(cb);
    }
  },
  restartToInstallUpdate: () => import_electron.ipcRenderer.invoke("updater:restart-app"),
  openStudioWindow: () => import_electron.ipcRenderer.send("open-studio"),
  minimizeToFloatingWindow: () => import_electron.ipcRenderer.send("minimize-to-floating"),
  minimizeFloatingWindow: () => import_electron.ipcRenderer.send("floating:minimize-window"),
  restoreMainWindow: () => import_electron.ipcRenderer.send("floating:restore-main-window"),
  dockFloatingWindowToTop: () => import_electron.ipcRenderer.send("dock-to-top"),
  minimizeWindow: () => import_electron.ipcRenderer.send("floating:minimize-window"),
  closeWindow: () => import_electron.ipcRenderer.send("floating:close-window"),
  closeFloatingWindow: () => import_electron.ipcRenderer.send("floating:close-window"),
  // ── Google Drive ─────────────────────────────────────────────────────────────
  googleDriveConnect: () => import_electron.ipcRenderer.invoke("google-drive:connect"),
  googleDriveDisconnect: () => import_electron.ipcRenderer.invoke("google-drive:disconnect"),
  googleDriveGetStatus: () => import_electron.ipcRenderer.invoke("google-drive:get-status"),
  googleDriveUpload: (payload) => import_electron.ipcRenderer.invoke("google-drive:upload", payload),
  googleDriveCancelUpload: () => import_electron.ipcRenderer.invoke("google-drive:cancel-upload"),
  googleDriveOpenInDrive: (fileId) => import_electron.ipcRenderer.invoke("google-drive:open-in-drive", fileId),
  googleDriveGetRecentUploads: () => import_electron.ipcRenderer.invoke("google-drive:get-recent-uploads"),
  // ── Main window controls ────────────────────────────────────────────────────
  minimizeMainWindow: () => import_electron.ipcRenderer.send("window:minimize"),
  maximizeMainWindow: () => import_electron.ipcRenderer.send("window:maximize"),
  closeMainWindow: () => import_electron.ipcRenderer.send("window:close"),
  isMainWindowMaximized: () => import_electron.ipcRenderer.invoke("window:is-maximized"),
  setFloatingSourcePickerOpen: (isOpen) => import_electron.ipcRenderer.send("floating:source-picker-open", isOpen),
  moveFloatingWindow: (bounds) => import_electron.ipcRenderer.send("floating:move-window", bounds),
  endFloatingWindowDrag: (bounds) => import_electron.ipcRenderer.send("floating:end-drag", bounds),
  sendFloatingToolbarCommand: (payload) => import_electron.ipcRenderer.send("floating:toolbar-command", payload),
  onFloatingRecorderState: (cb) => {
    const wrapper = (_event, payload) => cb(payload);
    floatingStateListeners.set(cb, wrapper);
    import_electron.ipcRenderer.on("floating:state", wrapper);
  },
  offFloatingRecorderState: (cb) => {
    const wrapper = floatingStateListeners.get(cb);
    if (wrapper) {
      import_electron.ipcRenderer.off("floating:state", wrapper);
      floatingStateListeners.delete(cb);
    }
  },
  reportFloatingRecorderState: (payload) => import_electron.ipcRenderer.send("recorder:floating-state", payload),
  completeFloatingRecording: (payload) => import_electron.ipcRenderer.send("recording:completed-from-floating", payload),
  onFloatingRecordingCompleted: (cb) => {
    const wrapper = (_event, payload) => cb(payload);
    floatingRecordingCompletedListeners.set(cb, wrapper);
    import_electron.ipcRenderer.on("recording:completed-from-floating", wrapper);
  },
  offFloatingRecordingCompleted: (cb) => {
    const wrapper = floatingRecordingCompletedListeners.get(cb);
    if (wrapper) {
      import_electron.ipcRenderer.off("recording:completed-from-floating", wrapper);
      floatingRecordingCompletedListeners.delete(cb);
    }
  },
  onFloatingToolbarCommand: (cb) => {
    const wrapper = (_event, payload) => cb(payload);
    floatingToolbarCommandListeners.set(cb, wrapper);
    import_electron.ipcRenderer.on("floating:toolbar-command", wrapper);
  },
  offFloatingToolbarCommand: (cb) => {
    const wrapper = floatingToolbarCommandListeners.get(cb);
    if (wrapper) {
      import_electron.ipcRenderer.off("floating:toolbar-command", wrapper);
      floatingToolbarCommandListeners.delete(cb);
    }
  },
  // ── Google Drive event listeners ────────────────────────────────────────────
  onGoogleDriveAuthStatus: (cb) => {
    const wrapper = (_event, payload) => cb(payload);
    googleDriveAuthStatusListeners.set(cb, wrapper);
    import_electron.ipcRenderer.on("google-drive:auth-status", wrapper);
  },
  offGoogleDriveAuthStatus: (cb) => {
    const wrapper = googleDriveAuthStatusListeners.get(cb);
    if (wrapper) {
      import_electron.ipcRenderer.off("google-drive:auth-status", wrapper);
      googleDriveAuthStatusListeners.delete(cb);
    }
  },
  onGoogleDriveUploadProgress: (cb) => {
    const wrapper = (_event, payload) => cb(payload);
    googleDriveUploadProgressListeners.set(cb, wrapper);
    import_electron.ipcRenderer.on("google-drive:upload-progress", wrapper);
  },
  offGoogleDriveUploadProgress: (cb) => {
    const wrapper = googleDriveUploadProgressListeners.get(cb);
    if (wrapper) {
      import_electron.ipcRenderer.off("google-drive:upload-progress", wrapper);
      googleDriveUploadProgressListeners.delete(cb);
    }
  }
});
//# sourceMappingURL=preload.cjs.map
