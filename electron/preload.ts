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

const windowModeArg = process.argv.find((arg) => arg.startsWith("--window-mode="));
const windowMode = windowModeArg?.split("=")[1] ?? null;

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

const updateAvailableListeners = new WeakMap<
  (payload: { version: string }) => void,
  (event: IpcRendererEvent, payload: { version: string }) => void
>();

const updateDownloadedListeners = new WeakMap<
  (payload: { version: string }) => void,
  (event: IpcRendererEvent, payload: { version: string }) => void
>();

const updateProgressListeners = new WeakMap<
  (
    payload: {
      percent: number;
      transferred: number;
      total: number;
      bytesPerSecond: number;
    }
  ) => void,
  (
    event: IpcRendererEvent,
    payload: {
      percent: number;
      transferred: number;
      total: number;
      bytesPerSecond: number;
    }
  ) => void
>();

const updateErrorListeners = new WeakMap<
  (payload: { message: string }) => void,
  (event: IpcRendererEvent, payload: { message: string }) => void
>();

const floatingStateListeners = new WeakMap<
  (payload: unknown) => void,
  (event: IpcRendererEvent, payload: unknown) => void
>();

const floatingToolbarCommandListeners = new WeakMap<
  (payload: unknown) => void,
  (event: IpcRendererEvent, payload: unknown) => void
>();

const floatingRecordingCompletedListeners = new WeakMap<
  (payload: unknown) => void,
  (event: IpcRendererEvent, payload: unknown) => void
>();

const projectOpenPathListeners = new WeakMap<
  (filePath: string) => void,
  (event: IpcRendererEvent, filePath: string) => void
>();

const googleDriveAuthStatusListeners = new WeakMap<
  (payload: { status: string; accountEmail: string | null }) => void,
  (event: IpcRendererEvent, payload: { status: string; accountEmail: string | null }) => void
>();

const googleDriveUploadProgressListeners = new WeakMap<
  (payload: { bytesUploaded: number; totalBytes: number; percentage: number; uploadSpeed: number; estimatedRemainingMs: number }) => void,
  (event: IpcRendererEvent, payload: { bytesUploaded: number; totalBytes: number; percentage: number; uploadSpeed: number; estimatedRemainingMs: number }) => void
>();

function reportRendererStartupError(type: "error" | "unhandledrejection", payload: Record<string, unknown>): void {
  try {
    ipcRenderer.send("renderer:startup-error", {
      type,
      payload,
      href: window.location.href,
      userAgent: navigator.userAgent,
      ts: Date.now(),
    });
  } catch {
    // Do not throw from global error handlers.
  }
}

window.addEventListener("error", (event: ErrorEvent) => {
  reportRendererStartupError("error", {
    message: event.message,
    filename: event.filename,
    lineno: event.lineno,
    colno: event.colno,
    stack: event.error instanceof Error ? event.error.stack : undefined,
  });
});

window.addEventListener("unhandledrejection", (event: PromiseRejectionEvent) => {
  const reason = event.reason;
  reportRendererStartupError("unhandledrejection", {
    message:
      reason instanceof Error
        ? reason.message
        : typeof reason === "string"
          ? reason
          : JSON.stringify(reason),
    stack: reason instanceof Error ? reason.stack : undefined,
  });
});

contextBridge.exposeInMainWorld("electronBridge", {
  getWindowMode: () => windowMode,
  getFloatingRecorderState: () => ipcRenderer.invoke("floating:get-state"),
  getPendingCompletedRecording: () => ipcRenderer.invoke("recording:get-pending-completed"),
  notifySmokeReady: (payload: unknown) => ipcRenderer.send("smoke:ready", payload),
  // ── Source / monitor discovery ─────────────────────────────────────────────
  getSources: () => ipcRenderer.invoke("recorder:getSources"),
  getAllSources: () => ipcRenderer.invoke("recorder:getAllSources"),
  getMonitors: () => ipcRenderer.invoke("recorder:getMonitors"),

  // ── Desktop capturer — returns the source ID for getUserMedia ─────────────
  getScreenSourceId: () => ipcRenderer.invoke("recorder:getScreenSourceId"),
  /** Region capture: same source as full screen — crop is applied in renderer */
  getScreenSourceIdForRegion: () => ipcRenderer.invoke("recorder:getScreenSourceIdForRegion"),
  pickSource: () => ipcRenderer.invoke("recorder:pickSource"),
  confirmSourcePickerSelection: (source: unknown) =>
    ipcRenderer.invoke("recorder:confirmSourcePickerSelection", source),

  // ── Recording lifecycle ────────────────────────────────────────────────────
  startRecording: (opts: unknown) => ipcRenderer.invoke("recorder:start", opts),
  stopRecording: () => ipcRenderer.invoke("recorder:stop"),
  pauseRecording: () => ipcRenderer.invoke("recorder:pause"),
  resumeRecording: () => ipcRenderer.invoke("recorder:resume"),

  // ── Video blob persistence ─────────────────────────────────────────────────
  saveBlob: (sessionId: string, buffer: ArrayBuffer) =>
    ipcRenderer.invoke("recorder:saveBlob", sessionId, buffer),
  saveNamedBlob: (sessionId: string, fileName: string, buffer: ArrayBuffer) =>
    ipcRenderer.invoke("recorder:saveNamedBlob", sessionId, fileName, buffer),
  // ── Streaming chunk append (long-recording memory fix) ─────────────────────
  appendBlobChunk: (sessionId: string, fileName: string, buffer: ArrayBuffer) =>
    ipcRenderer.invoke("recorder:appendBlobChunk", sessionId, fileName, buffer),
  finalizeChunkFile: (sessionId: string, fileName: string) =>
    ipcRenderer.invoke("recorder:finalizeChunkFile", sessionId, fileName),
  readRecordingBlob: (sessionId: string, fileName: string) =>
    ipcRenderer.invoke("recorder:readRecordingBlob", sessionId, fileName),
  readRecordingBlobChunk: (sessionId: string, fileName: string, offset: number, length: number) =>
    ipcRenderer.invoke("recorder:readRecordingBlobChunk", sessionId, fileName, offset, length),
  getRecordingPath: (sessionId: string, fileName: string) =>
    ipcRenderer.invoke("recorder:getRecordingPath", sessionId, fileName),
  // ── Disk space info ────────────────────────────────────────────────────────
  getDiskInfo: () => ipcRenderer.invoke("recorder:getDiskInfo"),

  // ── Dataset I/O ────────────────────────────────────────────────────────────
  loadDataset: (filePath: string) => ipcRenderer.invoke("dataset:load", filePath),

  // ── Native export dialog ───────────────────────────────────────────────────
  selectExportPath: (defaultName: string) =>
    ipcRenderer.invoke("export:selectPath", defaultName),
  saveToPath: (filePath: string, buffer: ArrayBuffer) =>
    ipcRenderer.invoke("export:saveToPath", filePath, buffer),
  openFile: (filePath: string) => ipcRenderer.invoke("export:openFile", filePath),
  selectProjectSavePath: (defaultName: string) =>
    ipcRenderer.invoke("project:selectSavePath", defaultName),
  saveProjectToPath: (filePath: string, contents: string) =>
    ipcRenderer.invoke("project:saveToPath", filePath, contents),
  selectProjectOpenPath: () => ipcRenderer.invoke("project:selectOpenPath"),
  readProjectFromPath: (filePath: string) =>
    ipcRenderer.invoke("project:readFromPath", filePath),
  getPendingProjectOpenPath: () => ipcRenderer.invoke("project:get-pending-open-path"),
  onProjectOpenPath: (cb: (filePath: string) => void) => {
    const wrapper = (_event: IpcRendererEvent, filePath: string) => cb(filePath);
    projectOpenPathListeners.set(cb, wrapper);
    ipcRenderer.on("project:open-file", wrapper);
  },
  offProjectOpenPath: (cb: (filePath: string) => void) => {
    const wrapper = projectOpenPathListeners.get(cb);
    if (wrapper) {
      ipcRenderer.off("project:open-file", wrapper);
      projectOpenPathListeners.delete(cb);
    }
  },

  // ── Native FFmpeg streaming encoding ──────────────────────────────────────
  //  Replaces the old buffer-based export:encodeNative with a true streaming
  //  pipeline: startEncoding → encodeFrame (×N) → finishEncoding.
  startEncoding: (payload: unknown) =>
    ipcRenderer.invoke("export:startEncoding", payload),
  encodeFrame: (frameBuffer: ArrayBuffer) =>
    ipcRenderer.invoke("export:encodeFrame", frameBuffer),
  startEncodedVideoEncoding: (payload: unknown) =>
    ipcRenderer.invoke("export:startEncodedVideoEncoding", payload),
  encodeVideoChunk: (chunkBuffer: ArrayBuffer) =>
    ipcRenderer.invoke("export:encodeVideoChunk", chunkBuffer),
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

  // ── Cursor Theme API ────────────────────────────────────────────────────────
  captureCursorScheme: () => ipcRenderer.invoke("cursor:capture-scheme"),
  applyCursorTheme: (assets: Record<string, unknown>) =>
    ipcRenderer.invoke("cursor:apply-theme", assets),
  restoreCursorScheme: () => ipcRenderer.invoke("cursor:restore-scheme"),
  applySingleCursor: (role: string, asset: unknown) =>
    ipcRenderer.invoke("cursor:apply-single-cursor", role, asset),
  hasCursorBackup: () => ipcRenderer.invoke("cursor:has-backup"),

  // ── Cursor Session (Crash Recovery) ──────────────────────────────────────────
  writeCursorSession: (state: { recording: boolean; theme: string; backupExists: boolean }) =>
    ipcRenderer.invoke("cursor:write-session", state),
  readCursorSession: () => ipcRenderer.invoke("cursor:read-session"),
  deleteCursorSession: () => ipcRenderer.invoke("cursor:delete-session"),
  validateCursorTheme: (assets: Record<string, unknown>) =>
    ipcRenderer.invoke("cursor:validate-theme", assets),
  recoverCursorFromStartup: () => ipcRenderer.invoke("cursor:recover-startup"),

  // ── POC: Minimal cursor test ─────────────────────────────────────────────────
  testApplyCursor: () => ipcRenderer.invoke("cursor:test-apply"),
  testRestoreCursor: () => ipcRenderer.invoke("cursor:test-restore"),
  testBackupCursor: () => ipcRenderer.invoke("cursor:test-backup"),
  testHasCursorBackup: () => ipcRenderer.invoke("cursor:test-has-backup"),
  testKnownGoodCursor: () => ipcRenderer.invoke("cursor:test-known-good"),
  testApplyToRole: (ocrRole: number) => ipcRenderer.invoke("cursor:test-apply-role", ocrRole),

  // ── Crash Recovery File I/O ──────────────────────────────────────────────
  writeCrashRecoveryFile: (content: string, filename: string) =>
    ipcRenderer.invoke("recovery:write", content, filename),
  readCrashRecoveryFileSync: (filename: string) =>
    ipcRenderer.sendSync("recovery:read-sync", filename),
  deleteCrashRecoveryFile: (filename: string) =>
    ipcRenderer.invoke("recovery:delete", filename),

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

  // —— Auto updater events ————————————————————————————————————————————————————————
  onUpdateAvailable: (cb: (payload: { version: string }) => void) => {
    const wrapper = (_event: IpcRendererEvent, payload: { version: string }) => cb(payload);
    updateAvailableListeners.set(cb, wrapper);
    ipcRenderer.on("updater:update-available", wrapper);
  },
  offUpdateAvailable: (cb: (payload: { version: string }) => void) => {
    const wrapper = updateAvailableListeners.get(cb);
    if (wrapper) {
      ipcRenderer.off("updater:update-available", wrapper);
      updateAvailableListeners.delete(cb);
    }
  },
  onUpdateDownloaded: (cb: (payload: { version: string }) => void) => {
    const wrapper = (_event: IpcRendererEvent, payload: { version: string }) => cb(payload);
    updateDownloadedListeners.set(cb, wrapper);
    ipcRenderer.on("updater:update-downloaded", wrapper);
  },
  offUpdateDownloaded: (cb: (payload: { version: string }) => void) => {
    const wrapper = updateDownloadedListeners.get(cb);
    if (wrapper) {
      ipcRenderer.off("updater:update-downloaded", wrapper);
      updateDownloadedListeners.delete(cb);
    }
  },
  onUpdateProgress: (
    cb: (payload: { percent: number; transferred: number; total: number; bytesPerSecond: number }) => void
  ) => {
    const wrapper = (
      _event: IpcRendererEvent,
      payload: { percent: number; transferred: number; total: number; bytesPerSecond: number }
    ) => cb(payload);
    updateProgressListeners.set(cb, wrapper);
    ipcRenderer.on("updater:download-progress", wrapper);
  },
  offUpdateProgress: (
    cb: (payload: { percent: number; transferred: number; total: number; bytesPerSecond: number }) => void
  ) => {
    const wrapper = updateProgressListeners.get(cb);
    if (wrapper) {
      ipcRenderer.off("updater:download-progress", wrapper);
      updateProgressListeners.delete(cb);
    }
  },
  onUpdateError: (cb: (payload: { message: string }) => void) => {
    const wrapper = (_event: IpcRendererEvent, payload: { message: string }) => cb(payload);
    updateErrorListeners.set(cb, wrapper);
    ipcRenderer.on("updater:error", wrapper);
  },
  offUpdateError: (cb: (payload: { message: string }) => void) => {
    const wrapper = updateErrorListeners.get(cb);
    if (wrapper) {
      ipcRenderer.off("updater:error", wrapper);
      updateErrorListeners.delete(cb);
    }
  },
  restartToInstallUpdate: () => ipcRenderer.invoke("updater:restart-app"),
  openStudioWindow: () => ipcRenderer.send("open-studio"),
  minimizeToFloatingWindow: () => ipcRenderer.send("minimize-to-floating"),
  minimizeFloatingWindow: () => ipcRenderer.send("floating:minimize-window"),
  restoreMainWindow: () => ipcRenderer.send("floating:restore-main-window"),
  dockFloatingWindowToTop: () => ipcRenderer.send("dock-to-top"),
  minimizeWindow: () => ipcRenderer.send("floating:minimize-window"),
  closeWindow: () => ipcRenderer.send("floating:close-window"),
  closeFloatingWindow: () => ipcRenderer.send("floating:close-window"),
  capturePage: () => ipcRenderer.invoke("recorder:capture-page"),

  // ── Google Drive ─────────────────────────────────────────────────────────────
  googleDriveConnect: () => ipcRenderer.invoke("google-drive:connect"),
  googleDriveDisconnect: () => ipcRenderer.invoke("google-drive:disconnect"),
  googleDriveGetStatus: () => ipcRenderer.invoke("google-drive:get-status"),
  googleDriveUpload: (payload: { filePath: string; fileName: string }) =>
    ipcRenderer.invoke("google-drive:upload", payload),
  googleDriveCancelUpload: () => ipcRenderer.invoke("google-drive:cancel-upload"),
  googleDriveOpenInDrive: (fileId: string) =>
    ipcRenderer.invoke("google-drive:open-in-drive", fileId),
  googleDriveGetRecentUploads: () =>
    ipcRenderer.invoke("google-drive:get-recent-uploads"),

  // ── Main window controls ────────────────────────────────────────────────────
  minimizeMainWindow: () => ipcRenderer.send("window:minimize"),
  maximizeMainWindow: () => ipcRenderer.send("window:maximize"),
  closeMainWindow: () => ipcRenderer.send("window:close"),
  isMainWindowMaximized: () => ipcRenderer.invoke("window:is-maximized"),
  setFloatingSourcePickerOpen: (isOpen: boolean) => ipcRenderer.send("floating:source-picker-open", isOpen),
  moveFloatingWindow: (bounds: { x: number; y: number }) =>
    ipcRenderer.send("floating:move-window", bounds),
  endFloatingWindowDrag: (bounds: { x: number; y: number; width: number; height: number }) =>
    ipcRenderer.send("floating:end-drag", bounds),
  sendFloatingToolbarCommand: (payload: unknown) => ipcRenderer.send("floating:toolbar-command", payload),
  onFloatingRecorderState: (cb: (payload: unknown) => void) => {
    const wrapper = (_event: IpcRendererEvent, payload: unknown) => cb(payload);
    floatingStateListeners.set(cb, wrapper);
    ipcRenderer.on("floating:state", wrapper);
  },
  offFloatingRecorderState: (cb: (payload: unknown) => void) => {
    const wrapper = floatingStateListeners.get(cb);
    if (wrapper) {
      ipcRenderer.off("floating:state", wrapper);
      floatingStateListeners.delete(cb);
    }
  },
  reportFloatingRecorderState: (payload: unknown) => ipcRenderer.send("recorder:floating-state", payload),
  completeFloatingRecording: (payload: unknown) => ipcRenderer.send("recording:completed-from-floating", payload),
  onFloatingRecordingCompleted: (cb: (payload: unknown) => void) => {
    const wrapper = (_event: IpcRendererEvent, payload: unknown) => cb(payload);
    floatingRecordingCompletedListeners.set(cb, wrapper);
    ipcRenderer.on("recording:completed-from-floating", wrapper);
  },
  offFloatingRecordingCompleted: (cb: (payload: unknown) => void) => {
    const wrapper = floatingRecordingCompletedListeners.get(cb);
    if (wrapper) {
      ipcRenderer.off("recording:completed-from-floating", wrapper);
      floatingRecordingCompletedListeners.delete(cb);
    }
  },
  onFloatingToolbarCommand: (cb: (payload: unknown) => void) => {
    const wrapper = (_event: IpcRendererEvent, payload: unknown) => cb(payload);
    floatingToolbarCommandListeners.set(cb, wrapper);
    ipcRenderer.on("floating:toolbar-command", wrapper);
  },
  offFloatingToolbarCommand: (cb: (payload: unknown) => void) => {
    const wrapper = floatingToolbarCommandListeners.get(cb);
    if (wrapper) {
      ipcRenderer.off("floating:toolbar-command", wrapper);
      floatingToolbarCommandListeners.delete(cb);
    }
  },

  // ── Google Drive event listeners ────────────────────────────────────────────
  onGoogleDriveAuthStatus: (cb: (payload: { status: string; accountEmail: string | null }) => void) => {
    const wrapper = (_event: IpcRendererEvent, payload: { status: string; accountEmail: string | null }) => cb(payload);
    googleDriveAuthStatusListeners.set(cb, wrapper);
    ipcRenderer.on("google-drive:auth-status", wrapper);
  },
  offGoogleDriveAuthStatus: (cb: (payload: { status: string; accountEmail: string | null }) => void) => {
    const wrapper = googleDriveAuthStatusListeners.get(cb);
    if (wrapper) {
      ipcRenderer.off("google-drive:auth-status", wrapper);
      googleDriveAuthStatusListeners.delete(cb);
    }
  },
  onGoogleDriveUploadProgress: (cb: (payload: { bytesUploaded: number; totalBytes: number; percentage: number; uploadSpeed: number; estimatedRemainingMs: number }) => void) => {
    const wrapper = (_event: IpcRendererEvent, payload: { bytesUploaded: number; totalBytes: number; percentage: number; uploadSpeed: number; estimatedRemainingMs: number }) => cb(payload);
    googleDriveUploadProgressListeners.set(cb, wrapper);
    ipcRenderer.on("google-drive:upload-progress", wrapper);
  },
  offGoogleDriveUploadProgress: (cb: (payload: { bytesUploaded: number; totalBytes: number; percentage: number; uploadSpeed: number; estimatedRemainingMs: number }) => void) => {
    const wrapper = googleDriveUploadProgressListeners.get(cb);
    if (wrapper) {
      ipcRenderer.off("google-drive:upload-progress", wrapper);
      googleDriveUploadProgressListeners.delete(cb);
    }
  },

  // ── Presenter Workspace API ──────────────────────────────────────────────────
  presenterOpenWindow: () => ipcRenderer.invoke("presenter:open-window"),
  presenterCloseWindow: () => ipcRenderer.invoke("presenter:close-window"),
  presenterIsOpen: () => ipcRenderer.invoke("presenter:is-open"),
  presenterGetDisplays: () => ipcRenderer.invoke("presenter:get-displays"),
});
