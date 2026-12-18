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

import { GLOBAL_INPUT_CHANNELS } from "../shared/types";

const windowModeArg = process.argv.find((arg) => arg.startsWith("--window-mode="));
const windowMode = windowModeArg?.split("=")[1] ?? null;

// Maps user-supplied callbacks to the IPC-compatible wrapper that was registered
// with ipcRenderer.on. This ensures ipcRenderer.off receives the exact same
// function reference that was passed to ipcRenderer.on.
const encodeProgressListeners = new WeakMap<
  (data: { encodedFrame: number; outTimeMs: number; speed: number | null }) => void,
  (event: IpcRendererEvent, data: { encodedFrame: number; outTimeMs: number; speed: number | null }) => void
>();

const telemetryBatchListeners = new WeakMap<
  (batch: unknown[]) => void,
  (event: IpcRendererEvent, batch: unknown[]) => void
>();

type NativeCaptureFrame = { width: number; height: number; jpeg: Uint8Array };
const nativeCaptureFrameListeners = new WeakMap<
  (frame: NativeCaptureFrame) => void,
  (event: IpcRendererEvent, frame: NativeCaptureFrame) => void
>();

/** Listener type for the "start/stop recording" global chord. */
export type ToggleRecordListener = () => void;

/** Listener type for the "pause/resume recording" global chord. */
export type TogglePauseListener = () => void;

/**
 * Per-callback wrappers for each shortcut channel, so a listener can be
 * detached with the exact function reference that was registered.
 *
 * The wrapper deliberately drops the `IpcRendererEvent` argument. That object
 * carries a `sender` reference into the main process; forwarding it into
 * renderer code would hand the React layer a live privileged handle it has no
 * business touching. Only the zero-argument signal crosses the bridge.
 */
const toggleRecordListeners = new WeakMap<
  ToggleRecordListener,
  (event: IpcRendererEvent) => void
>();

const togglePauseListeners = new WeakMap<
  TogglePauseListener,
  (event: IpcRendererEvent) => void
>();

/** Commands the two global shortcuts resolve to. */
type GlobalShortcutCommand = "toggle-record" | "toggle-pause";

/** One wrapper per shortcut channel, so both can be detached together. */
type GlobalShortcutWrappers = {
  record: () => void;
  pause: () => void;
};

const shortcutListeners = new WeakMap<
  (command: GlobalShortcutCommand) => void,
  GlobalShortcutWrappers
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

const captionModelProgressListeners = new WeakMap<
  (payload: { url: string; loaded: number; total: number }) => void,
  (event: IpcRendererEvent, payload: { url: string; loaded: number; total: number }) => void
>();

const floatingStateListeners = new WeakMap<
  (payload: unknown) => void,
  (event: IpcRendererEvent, payload: unknown) => void
>();

const floatingToolbarCommandListeners = new WeakMap<
  (payload: unknown) => void,
  (event: IpcRendererEvent, payload: unknown) => void
>();

const agentEventListeners = new WeakMap<
  (payload: unknown) => void,
  (event: IpcRendererEvent, payload: unknown) => void
>();
const agentAppCommandListeners = new WeakMap<
  (payload: unknown) => void,
  (event: IpcRendererEvent, payload: unknown) => void
>();

const mcpStatusListeners = new WeakMap<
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

const joinProgressListeners = new WeakMap<
  (payload: { fraction: number }) => void,
  (event: IpcRendererEvent, payload: { fraction: number }) => void
>();
const instantShareStatusListeners = new WeakMap<(payload: any) => void, (event: IpcRendererEvent, payload: any) => void>();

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
  prepareDisplayCapture: (sourceId: string) =>
    ipcRenderer.invoke("recorder:prepareDisplayCapture", sourceId),
  stopDisplayCapture: (captureId?: number) =>
    ipcRenderer.invoke("recorder:stopDisplayCapture", captureId),
  pickSource: () => ipcRenderer.invoke("recorder:pickSource"),
  confirmSourcePickerSelection: (source: unknown) =>
    ipcRenderer.invoke("recorder:confirmSourcePickerSelection", source),

  // ── Recording lifecycle ────────────────────────────────────────────────────
  startRecording: (opts: unknown) => ipcRenderer.invoke("recorder:start", opts),
  beginCapture: (videoStartedAtMs: number) =>
    ipcRenderer.invoke("recorder:beginCapture", videoStartedAtMs),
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
  selectExportPath: (defaultName: string, demoMode?: boolean) =>
    ipcRenderer.invoke("export:selectPath", defaultName, demoMode),
  saveToPath: (filePath: string, buffer: ArrayBuffer) =>
    ipcRenderer.invoke("export:saveToPath", filePath, buffer),
  openFile: (filePath: string) => ipcRenderer.invoke("export:openFile", filePath),
  showInFolder: (filePath: string) => ipcRenderer.invoke("export:showInFolder", filePath),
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
  getH264Encoder: () => ipcRenderer.invoke("export:getH264Encoder"),
  encodeVideoChunk: (chunkBuffer: ArrayBuffer) =>
    ipcRenderer.invoke("export:encodeVideoChunk", chunkBuffer),
  finishEncoding: () =>
    ipcRenderer.invoke("export:finishEncoding"),
  abortEncoding: () =>
    ipcRenderer.invoke("export:abortEncoding"),
  onEncodeProgress: (cb: (data: { encodedFrame: number; outTimeMs: number; speed: number | null }) => void) => {
    const wrapper = (_event: IpcRendererEvent, data: { encodedFrame: number; outTimeMs: number; speed: number | null }) => cb(data);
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
  onNativeCaptureFrame: (cb: (frame: NativeCaptureFrame) => void) => {
    const wrapper = (_event: IpcRendererEvent, frame: NativeCaptureFrame) => cb(frame);
    nativeCaptureFrameListeners.set(cb, wrapper);
    ipcRenderer.on("recorder:native-capture-frame", wrapper);
  },
  offNativeCaptureFrame: (cb: (frame: NativeCaptureFrame) => void) => {
    const wrapper = nativeCaptureFrameListeners.get(cb);
    if (wrapper) {
      ipcRenderer.off("recorder:native-capture-frame", wrapper);
      nativeCaptureFrameListeners.delete(cb);
    }
  },

  /**
   * Global chord `Ctrl/Cmd+Shift+R` — start or stop recording.
   *
   * Fires on the key-down edge only, never on auto-repeat, so holding the chord
   * toggles exactly once. See `firedCombos` in globalInput.ts.
   */
  onToggleRecord: (cb: ToggleRecordListener) => {
    const wrapper = (_event: IpcRendererEvent) => cb();
    toggleRecordListeners.set(cb, wrapper);
    ipcRenderer.on(GLOBAL_INPUT_CHANNELS.toggleRecord, wrapper);
  },
  offToggleRecord: (cb: ToggleRecordListener) => {
    const wrapper = toggleRecordListeners.get(cb);
    if (wrapper) {
      ipcRenderer.off(GLOBAL_INPUT_CHANNELS.toggleRecord, wrapper);
      toggleRecordListeners.delete(cb);
    }
  },
  /**
   * Global chord `Ctrl/Cmd+Shift+P` — pause or resume recording.
   *
   * Same edge-triggered, single-fire semantics as `onToggleRecord`.
   */
  onTogglePause: (cb: TogglePauseListener) => {
    const wrapper = (_event: IpcRendererEvent) => cb();
    togglePauseListeners.set(cb, wrapper);
    ipcRenderer.on(GLOBAL_INPUT_CHANNELS.togglePause, wrapper);
  },
  offTogglePause: (cb: TogglePauseListener) => {
    const wrapper = togglePauseListeners.get(cb);
    if (wrapper) {
      ipcRenderer.off(GLOBAL_INPUT_CHANNELS.togglePause, wrapper);
      togglePauseListeners.delete(cb);
    }
  },
  // Combined form of the two shortcuts: one callback receives the command name.
  // Convenience for callers that route both chords through a single switch;
  // prefer the specific listeners above when only one chord is needed.
  onGlobalShortcut: (cb: (command: GlobalShortcutCommand) => void) => {
    const wrappers: GlobalShortcutWrappers = {
      record: () => cb("toggle-record"),
      pause: () => cb("toggle-pause"),
    };
    shortcutListeners.set(cb, wrappers);
    ipcRenderer.on(GLOBAL_INPUT_CHANNELS.toggleRecord, wrappers.record);
    ipcRenderer.on(GLOBAL_INPUT_CHANNELS.togglePause, wrappers.pause);
  },
  offGlobalShortcut: (cb: (command: GlobalShortcutCommand) => void) => {
    const wrappers = shortcutListeners.get(cb);
    if (wrappers) {
      ipcRenderer.off(GLOBAL_INPUT_CHANNELS.toggleRecord, wrappers.record);
      ipcRenderer.off(GLOBAL_INPUT_CHANNELS.togglePause, wrappers.pause);
      shortcutListeners.delete(cb);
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

  // ── Join recordings end to end ─────────────────────────────────────────────
  joinRecordings: (payload: unknown) => ipcRenderer.invoke("recordings:join", payload),
  onJoinRecordingsProgress: (cb: (payload: { fraction: number }) => void) => {
    const wrapper = (_event: IpcRendererEvent, payload: { fraction: number }) => cb(payload);
    joinProgressListeners.set(cb, wrapper);
    ipcRenderer.on("recordings:join-progress", wrapper);
  },
  offJoinRecordingsProgress: (cb: (payload: { fraction: number }) => void) => {
    const wrapper = joinProgressListeners.get(cb);
    if (wrapper) {
      ipcRenderer.off("recordings:join-progress", wrapper);
      joinProgressListeners.delete(cb);
    }
  },

  // ── Instant share (upload to Drive while recording) ─────────────────────────
  instantShareStart: (payload: { sessionId: string; fileName?: string; title?: string }) =>
    ipcRenderer.invoke("instant-share:start", payload),
  instantShareFinish: (sessionId: string) => ipcRenderer.invoke("instant-share:finish", sessionId),
  instantShareCancel: (sessionId: string) => ipcRenderer.invoke("instant-share:cancel", sessionId),
  instantShareCopyLink: (link: string) => ipcRenderer.invoke("instant-share:copy-link", link),
  onInstantShareStatus: (cb: (payload: any) => void) => {
    const wrapper = (_event: IpcRendererEvent, payload: any) => cb(payload);
    instantShareStatusListeners.set(cb, wrapper);
    ipcRenderer.on("instant-share:status", wrapper);
  },
  offInstantShareStatus: (cb: (payload: any) => void) => {
    const wrapper = instantShareStatusListeners.get(cb);
    if (wrapper) {
      ipcRenderer.off("instant-share:status", wrapper);
      instantShareStatusListeners.delete(cb);
    }
  },

  // ── Main window controls ────────────────────────────────────────────────────
  minimizeMainWindow: () => ipcRenderer.send("window:minimize"),
  maximizeMainWindow: () => ipcRenderer.send("window:maximize"),
  closeMainWindow: () => ipcRenderer.send("window:close"),
  isMainWindowMaximized: () => ipcRenderer.invoke("window:is-maximized"),
  setUnsavedChanges: (hasChanges: boolean) => ipcRenderer.send("window:unsaved-changes", hasChanges === true),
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

  // ── Captions (speech-to-text model files) ─────────────────────────────────
  captionFetchModelFile: (url: string, headOnly: boolean) =>
    ipcRenderer.invoke("captions:fetchModelFile", url, headOnly),
  onCaptionModelProgress: (cb: (payload: { url: string; loaded: number; total: number }) => void) => {
    const wrapper = (_event: IpcRendererEvent, payload: { url: string; loaded: number; total: number }) => cb(payload);
    captionModelProgressListeners.set(cb, wrapper);
    ipcRenderer.on("captions:model-progress", wrapper);
  },
  offCaptionModelProgress: (cb: (payload: { url: string; loaded: number; total: number }) => void) => {
    const wrapper = captionModelProgressListeners.get(cb);
    if (wrapper) {
      ipcRenderer.off("captions:model-progress", wrapper);
      captionModelProgressListeners.delete(cb);
    }
  },

  // ── In-app agent ─────────────────────────────────────────────────────────────
  agentGetSettings: () => ipcRenderer.invoke("agent:get-settings"),
  agentUpdateSettings: (update: unknown) => ipcRenderer.invoke("agent:update-settings", update),
  agentTest: (update: unknown) => ipcRenderer.invoke("agent:test", update),
  agentListModels: (update: unknown) => ipcRenderer.invoke("agent:list-models", update),
  agentSend: (text: string) => ipcRenderer.invoke("agent:send", text),
  agentStop: () => ipcRenderer.invoke("agent:stop"),
  agentReset: () => ipcRenderer.invoke("agent:reset"),
  agentConfirm: (confirmId: string, approved: boolean) => ipcRenderer.invoke("agent:confirm", confirmId, approved),
  agentIsRunning: () => ipcRenderer.invoke("agent:is-running"),
  onAgentEvent: (cb: (payload: unknown) => void) => {
    const wrapper = (_event: IpcRendererEvent, payload: unknown) => cb(payload);
    agentEventListeners.set(cb, wrapper);
    ipcRenderer.on("agent:event", wrapper);
  },
  offAgentEvent: (cb: (payload: unknown) => void) => {
    const wrapper = agentEventListeners.get(cb);
    if (wrapper) {
      ipcRenderer.off("agent:event", wrapper);
      agentEventListeners.delete(cb);
    }
  },
  onAgentAppCommand: (cb: (payload: unknown) => void) => {
    const wrapper = (_event: IpcRendererEvent, payload: unknown) => cb(payload);
    agentAppCommandListeners.set(cb, wrapper);
    ipcRenderer.on("agent:app-command", wrapper);
  },
  offAgentAppCommand: (cb: (payload: unknown) => void) => {
    const wrapper = agentAppCommandListeners.get(cb);
    if (wrapper) {
      ipcRenderer.off("agent:app-command", wrapper);
      agentAppCommandListeners.delete(cb);
    }
  },
  agentAppResult: (payload: unknown) => ipcRenderer.send("agent:app-result", payload),

  // ── MCP (AI control) ─────────────────────────────────────────────────────────
  mcpGetStatus: () => ipcRenderer.invoke("mcp:get-status"),
  mcpSetEnabled: (enabled: boolean) => ipcRenderer.invoke("mcp:set-enabled", enabled),
  mcpResetToken: () => ipcRenderer.invoke("mcp:reset-token"),
  mcpCopySetup: () => ipcRenderer.invoke("mcp:copy-setup"),
  onMcpStatus: (cb: (payload: unknown) => void) => {
    const wrapper = (_event: IpcRendererEvent, payload: unknown) => cb(payload);
    mcpStatusListeners.set(cb, wrapper);
    ipcRenderer.on("mcp:status", wrapper);
  },
  offMcpStatus: (cb: (payload: unknown) => void) => {
    const wrapper = mcpStatusListeners.get(cb);
    if (wrapper) {
      ipcRenderer.off("mcp:status", wrapper);
      mcpStatusListeners.delete(cb);
    }
  },
});
