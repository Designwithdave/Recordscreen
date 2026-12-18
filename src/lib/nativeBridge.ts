/**
 * Native Bridge — IPC abstraction layer between the React UI and the
 * Electron main process (Windows native recorder service).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 *  Architecture
 * ─────────────────────────────────────────────────────────────────────────────
 *
 *   Electron main process
 *     ├── desktopCapturer          → video track selection
 *     ├── Windows Raw Input        → cursor coordinates + click events
 *     ├── SetProcessDpiAwarenessContext  → per-monitor DPI telemetry
 *     ├── multi-monitor topology   → monitor offset + scale per screen
 *     └── FFmpeg subprocess        → mux video + embed telemetry sidecar
 *
 *   React renderer process (this file)
 *     ├── detect Electron environment (window.electronBridge)
 *     ├── proxy IPC calls to main
 *     └── fall back to browser MediaRecorder when running in plain browser
 *
 * ─────────────────────────────────────────────────────────────────────────────
 *  IPC channel naming convention
 * ─────────────────────────────────────────────────────────────────────────────
 *
 *   recorder:start          → begin capture session
 *   recorder:stop           → end capture, flush dataset
 *   recorder:pause          → pause capture
 *   recorder:resume         → resume capture
 *   recorder:getSources     → list capturable windows/screens
 *   recorder:getMonitors    → list monitors with DPI info
 *   dataset:load            → read cursor.json + events.json from disk
 *   dataset:save            → persist dataset alongside recording
 */

// ---------------------------------------------------------------------------
// Types — shared between main and renderer
// ---------------------------------------------------------------------------

// `CursorInteractionType` is imported rather than redeclared: it is a closed
// union whose values are written by the main process into cursor.json, so the
// two definitions have to agree. The sample interfaces below remain separate
// hand-maintained mirrors of the ones in shared/types.ts — see the note there.
import type { CameraLayoutKind } from "@/lib/cameraLayouts";
import type { CursorInteractionType } from "../../shared/types";
import type { CursorSettings } from "./cursorSettings";

export interface MonitorInfo {
  id: string;
  label: string;
  /** Logical bounds in CSS pixels */
  bounds: { x: number; y: number; width: number; height: number };
  /** Windows DPI scale factor, e.g. 1.25 for 125% */
  scaleFactor: number;
  isPrimary: boolean;
}

export interface CaptureSource {
  id: string;
  name: string;
  type: "screen" | "window" | "region";
  thumbnailDataUrl?: string;
  appIconDataUrl?: string | null;
  /** For multi-monitor: which monitor this source lives on */
  monitorId?: string;
}

/** A rectangular region in logical CSS pixels, relative to the screen/viewport origin. */
export interface RegionBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface RecorderStartOptions {
  sourceId: string;
  /** Desired video dimensions (native output before any zoom processing) */
  width: number;
  height: number;
  frameRate: number;
  /** Include system audio */
  captureAudio: boolean;
  /** Microphone device id */
  micDeviceId?: string;
  /** Capture telemetry (cursor coords, clicks, scrolls) */
  captureTelemetry: boolean;
  captureRegion?: RegionBounds;
}

export interface RecorderSession {
  sessionId: string;
  startedAt: number; // unix ms
}

/**
 * A single cursor telemetry sample from the native recorder.
 *
 * Coordinate system:
 *   x, y  — percentage [0–100] within the captured recording region
 *           Already DPI-compensated by the native service.
 *   t     — seconds from recording start (monotonic, high-resolution)
 */
export interface NativeCursorSample {
  t: number;
  x: number;
  y: number;
  /** true if a primary button down occurred at this sample */
  click?: boolean;
  /**
   * Mouse button that produced a `click`: 1 = left, 2 = right, 3 = middle.
   *
   * Written by the main process but previously missing from this mirror, which
   * meant renderer code could not narrow on which button was pressed even when
   * the data was in the file it had just read.
   */
  button?: number;
  /** true if a scroll event occurred at this sample */
  scroll?: boolean;
  /** Scroll delta in logical pixels (positive = down) */
  scrollDelta?: number;
  /** DPI scale factor of the monitor the cursor was on */
  dpi?: number;
  /**
   * False when the OS cursor had left the captured frame. `x`/`y` on such a
   * sample are the clamped frame edge and carry no positional meaning.
   *
   * Not the OS pointer-visibility flag — see `CursorSample.visible` in
   * shared/types.ts.
   */
  visible?: boolean;
  /** Discrete input that produced this sample; absent on position-only samples. */
  interactionType?: CursorInteractionType;
  // ── Enriched by cursorPreprocessor ──────────────────────────────────────
  /** Instantaneous speed in %/sec (set by preprocessor) */
  velocity?: number;
  /** Instantaneous acceleration in %/sec² (set by preprocessor) */
  acceleration?: number;
  /** Cursor is in a low-velocity hover/dwell (set by preprocessor) */
  hover?: boolean;
  /** Cursor intent trigger: directional-change / approach-stop (set by preprocessor) */
  motionIntent?: "direction_change" | "approach_stop";
  /** Cursor type (e.g., "default", "pointer", "text") — preserves system cursor type */
  cursorType?: string;
}

/**
 * Full cursor dataset persisted alongside a recording.
 *
 * File: cursor.json   ← loaded by the editor after recording
 */
export interface CursorDataset {
  version: 2;
  sessionId: string;
  /** Total recording duration in seconds */
  duration: number;
  /** Frames per second of the telemetry capture */
  sampleRate: number;
  /** DPI scale factor in use during recording */
  dpi: number;
  /** Recording region in logical screen pixels */
  region: { x: number; y: number; width: number; height: number };
  /** Sorted array of cursor samples */
  samples: NativeCursorSample[];
  /** Click events extracted from samples for fast lookup */
  clicks: NativeCursorSample[];
  /** Scroll events */
  scrolls: NativeCursorSample[];
  /** Source metadata */
  source: {
    type: "screen" | "window" | "region";
    name: string;
    monitorId?: string;
  };
  /**
   * Cursor appearance settings recorded alongside the telemetry.
   *
   * Present on the shared `CursorDataset` since the format was introduced but
   * missing from this mirror, so renderer code could not see a recording's own
   * settings — including `smoothMotionEnabled`, which now decides whether the
   * replayed cursor is spring-smoothed. Typed by reference to the renderer's
   * `CursorSettings` rather than restated, so there is no third copy to drift.
   *
   * Absent on every dataset written so far: the writer can emit this field, but
   * nothing populates it yet. Treat absence as "use defaults".
   */
  cursorSettings?: Partial<CursorSettings>;
}

export interface RecordingArtifacts {
  sessionId: string;
  /** Absolute path to the recorded video */
  videoPath: string;
  /** Absolute path to cursor.json */
  cursorDatasetPath: string;
  /** Duration in seconds */
  duration: number;
  /** File size bytes */
  fileSizeBytes: number;
}

export type FloatingRecorderLayoutMode = "floating" | "top_docked";

export type RecordingPhase =
  | "idle"
  | "source-selection"
  | "countdown"
  | "recording"
  | "paused"
  | "processing"
  | "preview"
  | "editing"
  | "exporting";

export interface FloatingRecorderState {
  layoutMode: FloatingRecorderLayoutMode;
  recordingPhase: RecordingPhase;
  timer: string;
  elapsedSeconds: number;
  fileSizeBytes: number;
  hasSource: boolean;
  isMicEnabled: boolean;
  isCameraEnabled: boolean;
  sourceLabel?: string | null;
  liveSampleCount: number;
  /** Latest live caption line while live captions run; null/absent otherwise. */
  liveCaption?: string | null;
  /** Camera layout picked in the recorder (shown in the floating controls). */
  cameraLayout?: CameraLayoutKind;
}

export interface FloatingRecordingCompletedPayload {
  videoBuffer: ArrayBuffer;
  mimeType: string;
  fileName: string;
  durationSeconds: number;
  fileSizeBytes: number;
  sourceLabel?: string | null;
  audioLabel?: string | null;
  resolutionLabel?: string | null;
  sessionId?: string | null;
  videoPath?: string | null;
  cursorDatasetPath?: string | null;
  completedAt: number;
}

/** Status of the embedded MCP server (AI control). */
export interface McpStatus {
  enabled: boolean;
  running: boolean;
  port: number;
  url: string;
  error: string | null;
}

export type FloatingToolbarCommand =
  | { type: "open-source-picker" }
  | { type: "select-source"; sourceId: string; sourceName?: string; autoStart?: boolean }
  | { type: "toggle-mic" }
  | { type: "toggle-camera" }
  | { type: "start-recording" }
  | { type: "pause-recording" }
  | { type: "resume-recording" }
  | { type: "stop-recording" }
  | { type: "open-settings" }
  | { type: "expand-app" }
  | { type: "close-toolbar" }
  | { type: "change-recording-source" }
  | { type: "switch-scene"; sceneId: string }
  | { type: "set-camera-layout"; layout: CameraLayoutKind };

// ── Google Drive types ─────────────────────────────────────────────────────

export interface UploadProgressPayload {
  bytesUploaded: number;
  totalBytes: number;
  percentage: number;
  uploadSpeed: number;
  estimatedRemainingMs: number;
}

export interface UploadResultPayload {
  fileId: string;
  fileName: string;
  webViewLink?: string;
  webContentLink?: string;
  sizeBytes: number;
  folderId: string;
}

export interface RecentUploadEntry {
  fileName: string;
  driveLink: string;
  fileId: string;
  uploadedAt: number;
  sizeBytes: number;
}

// ---------------------------------------------------------------------------
// Native encode types (used by the Electron FFmpeg pipeline)
// ---------------------------------------------------------------------------

/** Options for the streaming encoding session */
export interface NativeStreamEncodeOptions {
  width: number;
  height: number;
  fps: number;
  inputFormat?: "rgba" | "mjpeg";
  /** libx264 CRF value. Lower = higher quality. Default 14. */
  crf?: number;
  /** libx264 preset string. Default "medium". */
  preset?: string;
  /** Optional audio source bytes (e.g. a WebM blob with audio track) */
  audioSource?: ArrayBuffer | null;
  audioSourceMimeType?: string | null;
  /** Trim offset in source-audio seconds before encoding. */
  audioStartTime?: number;
  /** Trim duration in source-audio seconds before encoding. */
  audioDuration?: number;
  /** Playback multiplier for speed-adjusted exports. */
  playbackRate?: number;
  /** Expected final duration after trims and playback-rate adjustment. */
  outputDuration?: number;
}

/** Result returned from finishEncoding */
export interface NativeEncodeResult {
  /** The encoded MP4 as raw bytes */
  mp4: ArrayBuffer;
  fileSizeBytes: number;
  /** Wall-clock encoding duration in ms */
  durationMs: number;
}

/**
 * @deprecated Use the streaming API (startStreamEncoding / encodeFrame / finishEncoding)
 *
 * Legacy single-shot payload — kept for any callers that haven't migrated yet.
 * The streaming API is preferred because it avoids allocating a multi-GB buffer.
 */
export interface NativeEncodePayload {
  /** Concatenated raw RGBA frames (width × height × 4 bytes per frame) */
  rawFrames: ArrayBuffer;
  width: number;
  height: number;
  fps: number;
  /** Optional audio source bytes (e.g. a WebM blob with audio track) */
  audioSource?: ArrayBuffer | null;
  /** libx264 CRF value. Lower = higher quality. Default 18. */
  crf?: number;
  /** libx264 preset string. Default "fast". */
  preset?: string;
}

// ---------------------------------------------------------------------------
// Electron IPC bridge interface
// ---------------------------------------------------------------------------

/**
 * Shape of window.electronBridge injected by the Electron preload script.
 *
 * In the Electron preload (preload.ts), expose this via contextBridge:
 *
 *   contextBridge.exposeInMainWorld('electronBridge', {
 *     getSources:   () => ipcRenderer.invoke('recorder:getSources'),
 *     getMonitors:  () => ipcRenderer.invoke('recorder:getMonitors'),
 *     startRecording:  (opts) => ipcRenderer.invoke('recorder:start', opts),
 *     stopRecording:   ()     => ipcRenderer.invoke('recorder:stop'),
 *     pauseRecording:  ()     => ipcRenderer.invoke('recorder:pause'),
 *     resumeRecording: ()     => ipcRenderer.invoke('recorder:resume'),
 *     loadDataset: (path)     => ipcRenderer.invoke('dataset:load', path),
 *     onTelemetryBatch: (cb)  => ipcRenderer.on('telemetry:batch', (_, data) => cb(data)),
 *     offTelemetryBatch: (cb) => ipcRenderer.off('telemetry:batch', cb),
 *   });
 */

/**
 * What the main process actually managed to do when applying a cursor theme.
 *
 * Mirrors `CursorApplyReport` in `electron/services/cursor-theme.ts`, which is
 * where it is produced.
 */
export interface CursorApplyReport {
  applied: string[];
  failed: Array<{ role: string; error: string }>;
  substituted: string[];
  skippedAliases: Array<{ role: string; keptFor: string }>;
  unknownRoles: string[];
  writtenValues: Record<string, string>;
}

/**
 * Result of `applyCursorTheme`.
 *
 * `ok` means the registry write and the Windows cursor reload both succeeded.
 * `degraded` means they did, but the theme is only partly the pack's art: some
 * roles fell back to a generic shape, collided with an alias, or were unknown.
 * Callers must not read `ok: true` alone as "the pack applied completely".
 */
export interface CursorThemeApplyResult {
  ok: boolean;
  error?: string;
  degraded?: boolean;
  report?: CursorApplyReport;
}

export interface Win32CursorDiagnostics {
  cursorFile: string;
  fileExists: boolean;
  fileSize: number;
  loadCursorHandle: string;
  loadCursorSuccess: boolean;
  loadLastError: number;
  copyCursorHandle: string;
  copyCursorSuccess: boolean;
  copyLastError: number;
  setSystemCursorSuccess: boolean;
  setSystemCursorLastError: number;
  refreshSuccess: boolean;
  refreshLastError: number;
}

export interface Win32CursorResult {
  ok: boolean;
  error?: string;
  category?: string;
  diagnostics: Win32CursorDiagnostics | Record<string, never>;
}

// ─────────────────────────────────────────────────────────────────────────
// Windows OCR (System Cursor) Role Constants
// https://learn.microsoft.com/windows/win32/api/winuser/nf-winuser-setsystemcursor
// ─────────────────────────────────────────────────────────────────────────

export const OCR_ROLES = {
  NORMAL:   32512, // Standard arrow
  IBEAM:    32513, // Text I-beam
  WAIT:     32514, // Hourglass
  CROSS:    32515, // Crosshair
  UP:       32516, // Vertical arrow (up)
  SIZE:     32640, // Obsolete
  ICON:     32641, // Obsolete
  SIZENWSE: 32642, // Diagonal resize (NW-SE)
  SIZENESW: 32643, // Diagonal resize (NE-SW)
  SIZEWE:   32644, // Horizontal resize (W-E)
  SIZENS:   32645, // Vertical resize (N-S)
  SIZEALL:  32646, // Four-pointed arrow (move)
  NO:       32648, // Slashed circle (not allowed)
  HAND:     32649, // Link select hand
  APPSTARTING: 32650, // Arrow + hourglass
  HELP:     32651, // Arrow + question mark
  PIN:      32671, // Pin
  PERSON:   32672, // Person
} as const;

export type OcrRoleName = keyof typeof OCR_ROLES;
export type OcrRoleValue = typeof OCR_ROLES[OcrRoleName];

export const OCR_ROLE_LABELS: Record<OcrRoleName, string> = {
  NORMAL:   "Arrow",
  IBEAM:    "Text (I-Beam)",
  WAIT:     "Wait (Hourglass)",
  CROSS:    "Crosshair",
  UP:       "Up Arrow",
  SIZE:     "Size",
  ICON:     "Icon",
  SIZENWSE: "Resize NW-SE",
  SIZENESW: "Resize NE-SW",
  SIZEWE:   "Resize W-E",
  SIZENS:   "Resize N-S",
  SIZEALL:  "Move",
  NO:       "Not Allowed",
  HAND:     "Hand (Link)",
  APPSTARTING: "App Starting",
  HELP:     "Help",
  PIN:      "Pin",
  PERSON:   "Person",
};

export interface JoinRecordingsRequest {
  clips: Array<{
    nativeSessionId: string;
    screenFile: string;
    cameraFile?: string | null;
    cursorDatasetPath?: string | null;
    trimStart?: number;
    trimEnd?: number | null;
  }>;
}

export type JoinRecordingsResult =
  | {
      ok: true;
      media: { nativeSessionId: string; screenFile: string; cameraFile: string | null; cursorDatasetPath: string | null };
      duration: number;
      offsets: number[];
      durations: number[];
      trimStarts: number[];
      joinedCamera: boolean;
    }
  | { ok: false; error: string };

export type InstantShareStartResult =
  | { ok: true; fileId: string; shareUrl: string }
  | { ok: false; error: string };

export type InstantShareFinishResult =
  | { ok: true; result: { fileId: string; fileName: string; shareUrl: string; sizeBytes: number } }
  | { ok: false; error: string; shareUrl?: string | null };

export interface InstantShareStatus {
  sessionId: string;
  state: "starting" | "uploading" | "finishing" | "done" | "error" | "cancelled";
  fileId: string | null;
  shareUrl: string | null;
  bytesUploaded: number;
  bytesRecorded: number;
  error?: string;
}

interface ElectronBridge {
  /** Captions: fetch a speech-model file through the main process (cached on disk). */
  captionFetchModelFile?(
    url: string,
    headOnly: boolean,
  ): Promise<{ status: number; size?: number; data?: ArrayBuffer; error?: string }>;
  onCaptionModelProgress?(cb: (payload: { url: string; loaded: number; total: number }) => void): void;
  offCaptionModelProgress?(cb: (payload: { url: string; loaded: number; total: number }) => void): void;
  getWindowMode(): "studio" | "floating" | "top_docked" | null;
  getFloatingRecorderState(): Promise<FloatingRecorderState | null>;
  getPendingCompletedRecording(): Promise<FloatingRecordingCompletedPayload | null>;
  notifySmokeReady(payload: unknown): void;
  getSources(): Promise<CaptureSource[]>;
  /** Returns all screen + window sources with thumbnail DataURLs for the picker UI */
  getAllSources(): Promise<CaptureSource[]>;
  getMonitors(): Promise<MonitorInfo[]>;
  /** Uses desktopCapturer in the main process to get the primary screen ID. */
  getScreenSourceId(): Promise<string | null>;
  /** Prepare a cursorless native stream when WGC is available, else Electron capture. */
  prepareDisplayCapture(sourceId: string): Promise<{
    captureRegion: { x: number; y: number; width: number; height: number } | null;
    nativeCapture: boolean;
    width?: number;
    height?: number;
    captureId?: number;
  }>;
  stopDisplayCapture(captureId?: number): Promise<void>;
  onNativeCaptureFrame(cb: (frame: NativeCaptureFrame) => void): void;
  offNativeCaptureFrame(cb: (frame: NativeCaptureFrame) => void): void;
  /**
   * Same as getScreenSourceId but semantically indicates region capture.
   * The actual crop is applied in the renderer using the bounds from the
   * RegionSelectorOverlay.
   */
  getScreenSourceIdForRegion(): Promise<string | null>;
  pickSource(): Promise<CaptureSource | null>;
  confirmSourcePickerSelection(source: CaptureSource | null): Promise<void>;
  startRecording(opts: RecorderStartOptions): Promise<RecorderSession>;
  beginCapture(videoStartedAtMs: number): Promise<void>;
  stopRecording(): Promise<RecordingArtifacts>;
  pauseRecording(): Promise<void>;
  resumeRecording(): Promise<void>;
  loadDataset(path: string): Promise<CursorDataset>;
  /**
   * Persist the WebM blob produced by the renderer's MediaRecorder.
   * Returns the final path and file size once written to disk.
   */
  saveBlob(sessionId: string, buffer: ArrayBuffer): Promise<{ videoPath: string; fileSizeBytes: number }>;
  saveNamedBlob(sessionId: string, fileName: string, buffer: ArrayBuffer): Promise<{ filePath: string; fileSizeBytes: number }>;
  /**
   * Append a single MediaRecorder chunk to <sessionDir>/<fileName> on disk.
   * Used to keep renderer memory flat during long recordings — chunks go
   * straight to disk instead of accumulating in screenChunksRef.
   */
  appendBlobChunk(sessionId: string, fileName: string, buffer: ArrayBuffer): Promise<{ ok: true; bytesWritten: number }>;
  /** Close the append stream and return the final file path + size. */
  finalizeChunkFile(sessionId: string, fileName: string): Promise<{ filePath: string; fileSizeBytes: number } | null>;
  /** Read a finalized recording file back as an ArrayBuffer (for the editor). */
  readRecordingBlob(sessionId: string, fileName: string): Promise<{ buffer: ArrayBuffer; fileSizeBytes: number } | null>;
  readRecordingBlobChunk(sessionId: string, fileName: string, offset: number, length: number): Promise<{ buffer: ArrayBuffer; fileSizeBytes: number } | null>;
  /** Return the absolute path + existence for a recording file. */
  getRecordingPath(sessionId: string, fileName: string): Promise<{ filePath: string; exists: boolean; fileSizeBytes: number }>;
  /** Free / total bytes for the recordings directory (null if unavailable). */
  getDiskInfo(): Promise<{ recordingsDir: string; freeBytes: number; totalBytes: number } | null>;
  selectProjectSavePath(defaultName: string): Promise<{ canceled: boolean; filePath?: string }>;
  saveProjectToPath(filePath: string, contents: string): Promise<{ filePath: string; fileSizeBytes: number }>;
  selectProjectOpenPath(): Promise<{ canceled: boolean; filePath?: string }>;
  readProjectFromPath(filePath: string): Promise<{ filePath: string; contents: string }>;
  getPendingProjectOpenPath(): Promise<string | null>;
  onProjectOpenPath(cb: (filePath: string) => void): void;
  offProjectOpenPath(cb: (filePath: string) => void): void;
  /** Called by main every ~8ms with a batch of telemetry samples */
  onTelemetryBatch(cb: (batch: NativeCursorSample[]) => void): void;
  offTelemetryBatch(cb: (batch: NativeCursorSample[]) => void): void;

  // —— Auto updater ———————————————————————————————————————————————————————————————
  onUpdateAvailable(cb: (payload: { version: string }) => void): void;
  offUpdateAvailable(cb: (payload: { version: string }) => void): void;
  onUpdateDownloaded(cb: (payload: { version: string }) => void): void;
  offUpdateDownloaded(cb: (payload: { version: string }) => void): void;
  onUpdateProgress(
    cb: (payload: { percent: number; transferred: number; total: number; bytesPerSecond: number }) => void
  ): void;
  offUpdateProgress(
    cb: (payload: { percent: number; transferred: number; total: number; bytesPerSecond: number }) => void
  ): void;
  onUpdateError(cb: (payload: { message: string }) => void): void;
  offUpdateError(cb: (payload: { message: string }) => void): void;
  restartToInstallUpdate(): Promise<{ ok: boolean; reason?: string }>;
  openStudioWindow(): void;
  minimizeToFloatingWindow(): void;
  minimizeFloatingWindow(): void;
  restoreMainWindow(): void;
  dockFloatingWindowToTop(): void;
  minimizeWindow(): void;
  closeWindow(): void;
  closeFloatingWindow(): void;
  capturePage(): Promise<string | null>;
  // ── Main window controls ──
  minimizeMainWindow(): void;
  maximizeMainWindow(): void;
  closeMainWindow(): void;
  isMainWindowMaximized(): Promise<boolean>;
  setUnsavedChanges?(hasChanges: boolean): void;
  setFloatingSourcePickerOpen(isOpen: boolean): void;
  moveFloatingWindow(bounds: { x: number; y: number }): void;
  endFloatingWindowDrag(bounds: { x: number; y: number; width: number; height: number }): void;
  onFloatingRecorderState(cb: (payload: FloatingRecorderState) => void): void;
  offFloatingRecorderState(cb: (payload: FloatingRecorderState) => void): void;
  reportFloatingRecorderState(payload: FloatingRecorderState): void;
  completeFloatingRecording(payload: FloatingRecordingCompletedPayload): void;
  onFloatingRecordingCompleted(cb: (payload: FloatingRecordingCompletedPayload) => void): void;
  offFloatingRecordingCompleted(cb: (payload: FloatingRecordingCompletedPayload) => void): void;
  sendFloatingToolbarCommand(payload: FloatingToolbarCommand): void;
  onFloatingToolbarCommand(cb: (payload: FloatingToolbarCommand) => void): void;
  offFloatingToolbarCommand(cb: (payload: FloatingToolbarCommand) => void): void;

  // ── MCP (AI control) ───────────────────────────────────────────────────────
  mcpGetStatus?(): Promise<McpStatus>;
  mcpSetEnabled?(enabled: boolean): Promise<McpStatus>;
  mcpResetToken?(): Promise<McpStatus>;
  mcpCopySetup?(): Promise<boolean>;
  onMcpStatus?(cb: (payload: McpStatus) => void): void;
  offMcpStatus?(cb: (payload: McpStatus) => void): void;

  // ── Native FFmpeg encoding ─────────────────────────────────────────────────
  /**
   * STREAMING API — preferred over encodeNative.
   *
   * Call order:
   *   1. startEncoding(opts)         — spawns FFmpeg with pipe:0 input
   *   2. encodeFrame(frame) × N      — writes one RGBA frame per call
   *   3. finishEncoding()            — flushes stdin, waits for MP4
   *   (abortEncoding() at any point to cancel)
   */
  startEncoding(opts: NativeStreamEncodeOptions): Promise<{ ok: true }>;
  encodeFrame(frameBuffer: ArrayBuffer): Promise<{ ok: boolean }>;
  startEncodedVideoEncoding(opts: NativeStreamEncodeOptions): Promise<{ ok: true }>;
  getH264Encoder(): Promise<"h264_qsv" | "h264_nvenc" | "h264_amf" | "libx264">;
  encodeVideoChunk(chunkBuffer: ArrayBuffer): Promise<{ ok: boolean }>;
  finishEncoding(): Promise<NativeEncodeResult>;
  abortEncoding(): Promise<{ ok: true }>;
  onEncodeProgress(cb: (data: { encodedFrame: number; outTimeMs: number; speed: number | null }) => void): void;
  offEncodeProgress(cb: (data: { encodedFrame: number; outTimeMs: number; speed: number | null }) => void): void;

  // ── Google Drive ───────────────────────────────────────────────────────────
  googleDriveConnect(): Promise<{ success: boolean; accountEmail?: string; error?: string }>;
  googleDriveDisconnect(): Promise<{ success: boolean }>;
  googleDriveGetStatus(): Promise<{ status: string; accountEmail: string | null }>;
  googleDriveUpload(payload: { filePath: string; fileName: string }): Promise<{ success: boolean; result?: UploadResultPayload; error?: string }>;
  googleDriveCancelUpload(): Promise<{ success: boolean }>;
  googleDriveOpenInDrive(fileId: string): Promise<{ success: boolean }>;
  googleDriveGetRecentUploads(): Promise<RecentUploadEntry[]>;
  onGoogleDriveAuthStatus(cb: (payload: { status: string; accountEmail: string | null }) => void): void;
  offGoogleDriveAuthStatus(cb: (payload: { status: string; accountEmail: string | null }) => void): void;
  onGoogleDriveUploadProgress(cb: (payload: UploadProgressPayload) => void): void;
  offGoogleDriveUploadProgress(cb: (payload: UploadProgressPayload) => void): void;

  // ── Join recordings ────────────────────────────────────────────────────────
  joinRecordings?(payload: JoinRecordingsRequest): Promise<JoinRecordingsResult>;
  onJoinRecordingsProgress?(cb: (payload: { fraction: number }) => void): void;
  offJoinRecordingsProgress?(cb: (payload: { fraction: number }) => void): void;

  // ── Instant share ──────────────────────────────────────────────────────────
  instantShareStart(payload: { sessionId: string; fileName?: string; title?: string }): Promise<InstantShareStartResult>;
  instantShareFinish(sessionId: string): Promise<InstantShareFinishResult>;
  instantShareCancel(sessionId: string): Promise<{ ok: true }>;
  instantShareCopyLink(link: string): Promise<{ ok: boolean }>;
  onInstantShareStatus(cb: (payload: InstantShareStatus) => void): void;
  offInstantShareStatus(cb: (payload: InstantShareStatus) => void): void;

  // ── Presenter Workspace API ─────────────────────────────────────────────────
  presenterOpenWindow(): Promise<{ ok: boolean }>;
  presenterCloseWindow(): Promise<{ ok: boolean }>;
  presenterIsOpen(): Promise<{ open: boolean }>;
  presenterGetDisplays(): Promise<Array<{ id: number; bounds: { x: number; y: number; width: number; height: number }; workArea: { x: number; y: number; width: number; height: number }; isPrimary: boolean }>>;

  // ── Cursor Theme API ────────────────────────────────────────────────────────
  captureCursorScheme(): Promise<{ ok: boolean; data?: { schemeName: string; values: Record<string, string>; timestamp: number }; error?: string }>;
  applyCursorTheme(assets: Record<string, { svg: string; width: number; height: number; hotspotX: number; hotspotY: number }>): Promise<CursorThemeApplyResult>;
  restoreCursorScheme(): Promise<{ ok: boolean; error?: string }>;
  applySingleCursor(role: string, asset: { svg: string; width: number; height: number; hotspotX: number; hotspotY: number }): Promise<{ ok: boolean; error?: string }>;
  hasCursorBackup(): Promise<{ exists: boolean }>;

  // ── Cursor Session (Crash Recovery) ──────────────────────────────────────────
  writeCursorSession(state: { recording: boolean; theme: string; backupExists: boolean }): Promise<{ ok: boolean }>;
  readCursorSession(): Promise<{ ok: boolean; data?: { recording: boolean; theme: string; backupExists: boolean } | null }>;
  deleteCursorSession(): Promise<{ ok: boolean }>;
  validateCursorTheme(assets: Record<string, unknown>): Promise<{ ok: boolean; valid: boolean; missing?: string[] }>;
  recoverCursorFromStartup(): Promise<{ ok: boolean; recovered: boolean }>;

  // ── POC: Minimal cursor test ─────────────────────────────────────────────────
  testApplyCursor(): Promise<Win32CursorResult>;
  testRestoreCursor(): Promise<Win32CursorResult>;
  testKnownGoodCursor(): Promise<Win32CursorResult>;
  testApplyToRole(ocrRole: number): Promise<Win32CursorResult>;
  testBackupCursor(): Promise<{ ok: boolean; arrowPath?: string; error?: string }>;
  testHasCursorBackup(): Promise<{ exists: boolean }>;

  // ── Crash Recovery File I/O ─────────────────────────────────────────────────
  writeCrashRecoveryFile(content: string, filename: string): void;
  readCrashRecoveryFileSync(filename: string): string | null;
  deleteCrashRecoveryFile(filename: string): void;
}

export interface NativeCaptureFrame {
  width: number;
  height: number;
  jpeg: Uint8Array;
}

declare global {
  interface Window {
    electronBridge?: ElectronBridge;
  }
}

// ---------------------------------------------------------------------------
// Capture mode
// ---------------------------------------------------------------------------

/**
 * Discriminated union describing the active capture pipeline.
 *
 *  "native"           — running inside Electron with the Windows native
 *                       recorder service. Full feature set available:
 *                       real cursor telemetry, DPI-aware coordinates,
 *                       system cursor suppression, zoom keyframe generation,
 *                       and frame-deterministic cursor replay for export.
 *
 *  "browser_fallback" — running in a plain browser via getDisplayMedia.
 *                       Preview-only mode: Smart Zoom, cursor replacement,
 *                       and zoom keyframe generation are disabled because
 *                       the browser cannot provide desktop-wide telemetry,
 *                       Windows DPI-aware coordinate mapping, real system
 *                       cursor suppression, or frame-deterministic replay.
 */
export type CaptureMode = "native" | "browser_fallback";

export function getCaptureMode(): CaptureMode {
  return isElectron() ? "native" : "browser_fallback";
}

// ---------------------------------------------------------------------------
// Capture capabilities — single source of truth for feature gating
// ---------------------------------------------------------------------------

/**
 * Describes what the current capture pipeline can actually do.
 *
 * ALL feature flags must be read from this object by the UI, capture pipeline,
 * and export pipeline to avoid capability mismatch between layers.
 *
 * In native (Electron + Windows) mode every flag is true.
 * In browser fallback mode only basic preview / DOM cursor tracking is available.
 */
export interface CaptureCapabilities {
  /** "native_windows" = Electron + Windows native service; "browser_fallback" = plain browser */
  mode: "native_windows" | "browser_fallback";
  /** Desktop-wide cursor telemetry via Windows Raw Input + WH_MOUSE_LL */
  hasDesktopTelemetry: boolean;
  /** Windows DPI-aware coordinate mapping (SetProcessDpiAwarenessContext) */
  hasDpiAwareCursorMapping: boolean;
  /** OS-level system cursor suppression (cursor: "never" constraint, Electron only) */
  supportsCursorSuppression: boolean;
  /**
   * Smart Zoom: generates export-grade zoom keyframes from native cursor
   * telemetry. Requires real Windows telemetry — DOM events are NOT sufficient.
   */
  supportsSmartZoom: boolean;
  /**
   * Cursor replacement: renders a custom cursor overlay composited inside the
   * video for export. Requires DPI-accurate telemetry for correct positioning.
   */
  supportsCursorReplacement: boolean;
  /**
   * Frame-deterministic cursor replay: guarantees preview == export by using
   * the same interpolation path for both. Requires native telemetry.
   */
  supportsDeterministicReplay: boolean;
}

/**
 * Returns the capability set for the active capture pipeline.
 * This is the SINGLE SOURCE OF TRUTH — always read capabilities from here
 * rather than checking `isElectron()` or `getCaptureMode()` directly.
 */
export function getCaptureCapabilities(): CaptureCapabilities {
  const isNative = isElectron();
  return {
    mode: isNative ? "native_windows" : "browser_fallback",
    hasDesktopTelemetry: isNative,
    hasDpiAwareCursorMapping: isNative,
    supportsCursorSuppression: isNative,
    supportsSmartZoom: isNative,
    supportsCursorReplacement: isNative,
    supportsDeterministicReplay: isNative,
  };
}

// ---------------------------------------------------------------------------
// Environment detection
// ---------------------------------------------------------------------------

export function isElectron(): boolean {
  const result =
    typeof window !== "undefined" &&
    typeof window.electronBridge !== "undefined";
  if (!result && typeof window !== "undefined" && !("_warnedNoElectronBridge" in window)) {
    // Warn once so the developer can see this in the console
    (window as any)._warnedNoElectronBridge = true;
    console.info(
      "[NativeBridge] window.electronBridge not found — running in browser fallback mode. " +
      "Smart Zoom and native cursor telemetry are disabled."
    );
  }
  return result;
}

// ---------------------------------------------------------------------------
// Native Bridge API
// ---------------------------------------------------------------------------

/**
 * NativeBridge wraps the Electron IPC calls with a clean async API and falls
 * back to browser-compatible stubs when running outside Electron.
 *
 * The browser fallback uses getDisplayMedia + DOM mouse events so the editor
 * works in the browser during development.
 */
export class NativeBridge {
  private static _instance: NativeBridge | null = null;

  static getInstance(): NativeBridge {
    if (!NativeBridge._instance) {
      NativeBridge._instance = new NativeBridge();
    }
    return NativeBridge._instance;
  }

  // ── Source / Monitor enumeration ──────────────────────────────────────────

  getWindowMode(): "studio" | "floating" | "top_docked" | null {
    if (isElectron()) {
      return window.electronBridge!.getWindowMode();
    }
    return null;
  }

  async getFloatingRecorderState(): Promise<FloatingRecorderState | null> {
    if (isElectron()) {
      return window.electronBridge!.getFloatingRecorderState();
    }
    return null;
  }

  async getPendingCompletedRecording(): Promise<FloatingRecordingCompletedPayload | null> {
    if (isElectron()) {
      return window.electronBridge!.getPendingCompletedRecording();
    }
    return null;
  }

  async getSources(): Promise<CaptureSource[]> {
    if (isElectron()) {
      return window.electronBridge!.getSources();
    }
    // Browser fallback — single "Screen" source
    return [
      { id: "browser:screen", name: "Full Screen", type: "screen" },
      { id: "browser:window", name: "Application Window", type: "window" },
    ];
  }

  /**
   * Get all screen + window sources with thumbnails for the source picker modal.
   * In Electron: calls desktopCapturer.getSources({ types: ["screen","window"] })
   * In browser: returns a single mock source (getDisplayMedia has no picker API).
   */
  async getAllSources(): Promise<CaptureSource[]> {
    if (isElectron()) {
      return (window.electronBridge as any).getAllSources();
    }
    // Browser: no real source list available — return single fallback
    return [
      { id: "browser:screen", name: "Entire Screen", type: "screen" as const },
    ];
  }

  /**
   * Get the desktopCapturer source ID for the primary screen.
   * Only meaningful in Electron — use it to arm the display-media handler.
   */
  async getScreenSourceId(): Promise<string | null> {
    if (isElectron()) {
      return window.electronBridge!.getScreenSourceId();
    }
    return null;
  }

  async prepareDisplayCapture(sourceId: string): Promise<{
    captureRegion: { x: number; y: number; width: number; height: number } | null;
    nativeCapture: boolean;
    width?: number;
    height?: number;
    captureId?: number;
  }> {
    if (!isElectron()) {
      throw new Error("Electron display capture is unavailable in browser mode");
    }
    return window.electronBridge!.prepareDisplayCapture(sourceId);
  }

  async stopDisplayCapture(captureId?: number): Promise<void> {
    if (isElectron()) await window.electronBridge!.stopDisplayCapture(captureId);
  }

  async beginCapture(videoStartedAtMs: number): Promise<void> {
    if (!isElectron()) return;
    await window.electronBridge!.beginCapture(videoStartedAtMs);
  }

  async pickSource(): Promise<CaptureSource | null> {
    if (isElectron()) {
      return window.electronBridge!.pickSource();
    }
    return null;
  }

  async getMonitors(): Promise<MonitorInfo[]> {
    if (isElectron()) {
      return window.electronBridge!.getMonitors();
    }
    // Browser: infer from window.screen
    return [
      {
        id: "primary",
        label: "Primary Display",
        bounds: { x: 0, y: 0, width: window.screen.width, height: window.screen.height },
        scaleFactor: window.devicePixelRatio || 1,
        isPrimary: true,
      },
    ];
  }

  // ── Recording session ─────────────────────────────────────────────────────

  async startRecording(opts: RecorderStartOptions): Promise<RecorderSession> {
    if (isElectron()) {
      return window.electronBridge!.startRecording(opts);
    }
    // Browser stub — callers should also start getDisplayMedia separately
    return { sessionId: `browser-${Date.now()}`, startedAt: Date.now() };
  }

  async stopRecording(): Promise<RecordingArtifacts | null> {
    if (isElectron()) {
      return window.electronBridge!.stopRecording();
    }
    return null;
  }

  async pauseRecording(): Promise<void> {
    if (isElectron()) return window.electronBridge!.pauseRecording();
  }

  async resumeRecording(): Promise<void> {
    if (isElectron()) return window.electronBridge!.resumeRecording();
  }

  // ── Dataset ───────────────────────────────────────────────────────────────

  async loadDataset(path: string): Promise<CursorDataset | null> {
    if (isElectron()) {
      return window.electronBridge!.loadDataset(path);
    }
    return null;
  }

  async appendBlobChunk(
    sessionId: string,
    fileName: string,
    buffer: ArrayBuffer
  ): Promise<{ ok: true; bytesWritten: number } | null> {
    if (isElectron()) {
      return window.electronBridge!.appendBlobChunk(sessionId, fileName, buffer);
    }
    return null;
  }

  async finalizeChunkFile(
    sessionId: string,
    fileName: string
  ): Promise<{ filePath: string; fileSizeBytes: number } | null> {
    if (isElectron()) {
      return window.electronBridge!.finalizeChunkFile(sessionId, fileName);
    }
    return null;
  }

  async readRecordingBlob(
    sessionId: string,
    fileName: string
  ): Promise<{ buffer: ArrayBuffer; fileSizeBytes: number } | null> {
    if (isElectron()) {
      return window.electronBridge!.readRecordingBlob(sessionId, fileName);
    }
    return null;
  }

  async readRecordingBlobChunk(
    sessionId: string,
    fileName: string,
    offset: number,
    length: number
  ): Promise<{ buffer: ArrayBuffer; fileSizeBytes: number } | null> {
    if (isElectron()) {
      return window.electronBridge!.readRecordingBlobChunk(sessionId, fileName, offset, length);
    }
    return null;
  }

  async getRecordingPath(
    sessionId: string,
    fileName: string
  ): Promise<{ filePath: string; exists: boolean; fileSizeBytes: number }> {
    if (isElectron()) {
      return window.electronBridge!.getRecordingPath(sessionId, fileName);
    }
    return { filePath: "", exists: false, fileSizeBytes: 0 };
  }

  async getDiskInfo(): Promise<{
    recordingsDir: string;
    freeBytes: number;
    totalBytes: number;
  } | null> {
    if (isElectron()) {
      return window.electronBridge!.getDiskInfo();
    }
    return null;
  }

  async confirmSourcePickerSelection(source: CaptureSource | null): Promise<void> {
    if (isElectron()) {
      await window.electronBridge!.confirmSourcePickerSelection(source);
    }
  }

  // ── Real-time telemetry streaming ─────────────────────────────────────────

  /**
   * Subscribe to live telemetry batches emitted by the native recorder.
   * The callback is invoked ~60 times/sec with arrays of NativeCursorSample.
   *
   * In Electron: wired through ipcRenderer.on('telemetry:batch').
   * In browser: no-op (browser mouse events are tracked separately).
   */
  onTelemetryBatch(cb: (batch: NativeCursorSample[]) => void): void {
    if (isElectron()) {
      window.electronBridge!.onTelemetryBatch(cb);
    }
  }

  offTelemetryBatch(cb: (batch: NativeCursorSample[]) => void): void {
    if (isElectron()) {
      window.electronBridge!.offTelemetryBatch(cb);
    }
  }

  onNativeCaptureFrame(cb: (frame: NativeCaptureFrame) => void): void {
    if (isElectron()) window.electronBridge!.onNativeCaptureFrame(cb);
  }

  offNativeCaptureFrame(cb: (frame: NativeCaptureFrame) => void): void {
    if (isElectron()) window.electronBridge!.offNativeCaptureFrame(cb);
  }

  // —— Auto updater ———————————————————————————————————————————————————————————————

  onUpdateAvailable(cb: (payload: { version: string }) => void): void {
    if (isElectron()) {
      window.electronBridge!.onUpdateAvailable(cb);
    }
  }

  offUpdateAvailable(cb: (payload: { version: string }) => void): void {
    if (isElectron()) {
      window.electronBridge!.offUpdateAvailable(cb);
    }
  }

  onUpdateDownloaded(cb: (payload: { version: string }) => void): void {
    if (isElectron()) {
      window.electronBridge!.onUpdateDownloaded(cb);
    }
  }

  offUpdateDownloaded(cb: (payload: { version: string }) => void): void {
    if (isElectron()) {
      window.electronBridge!.offUpdateDownloaded(cb);
    }
  }

  onUpdateProgress(
    cb: (payload: { percent: number; transferred: number; total: number; bytesPerSecond: number }) => void
  ): void {
    if (isElectron()) {
      window.electronBridge!.onUpdateProgress(cb);
    }
  }

  offUpdateProgress(
    cb: (payload: { percent: number; transferred: number; total: number; bytesPerSecond: number }) => void
  ): void {
    if (isElectron()) {
      window.electronBridge!.offUpdateProgress(cb);
    }
  }

  onUpdateError(cb: (payload: { message: string }) => void): void {
    if (isElectron()) {
      window.electronBridge!.onUpdateError(cb);
    }
  }

  offUpdateError(cb: (payload: { message: string }) => void): void {
    if (isElectron()) {
      window.electronBridge!.offUpdateError(cb);
    }
  }

  async restartToInstallUpdate(): Promise<{ ok: boolean; reason?: string }> {
    if (isElectron()) {
      return window.electronBridge!.restartToInstallUpdate();
    }
    return { ok: false, reason: "not-electron" };
  }

  openStudioWindow(): void {
    if (isElectron()) {
      window.electronBridge!.openStudioWindow();
    }
  }

  minimizeToFloatingWindow(): void {
    if (isElectron()) {
      window.electronBridge!.minimizeToFloatingWindow();
    }
  }

  minimizeFloatingWindow(): void {
    if (isElectron()) {
      window.electronBridge!.minimizeFloatingWindow();
    }
  }

  restoreMainWindow(): void {
    if (isElectron()) {
      window.electronBridge!.restoreMainWindow();
    }
  }

  dockFloatingWindowToTop(): void {
    if (isElectron()) {
      window.electronBridge!.dockFloatingWindowToTop();
    }
  }

  minimizeWindow(): void {
    if (isElectron()) {
      window.electronBridge!.minimizeMainWindow();
    }
  }

  maximizeWindow(): void {
    if (isElectron()) {
      window.electronBridge!.maximizeMainWindow();
    }
  }

  closeMainWindow(): void {
    if (isElectron()) {
      window.electronBridge!.closeMainWindow();
    }
  }

  /** Lets the main process warn before closing with unsaved edits. */
  setUnsavedChanges(hasChanges: boolean): void {
    if (isElectron()) {
      window.electronBridge!.setUnsavedChanges?.(hasChanges);
    }
  }

  async isMaximized(): Promise<boolean> {
    if (isElectron()) {
      return window.electronBridge!.isMainWindowMaximized();
    }
    return false;
  }

  closeWindow(): void {
    if (isElectron()) {
      window.electronBridge!.closeWindow();
    }
  }

  closeFloatingWindow(): void {
    if (isElectron()) {
      window.electronBridge!.closeFloatingWindow();
    }
  }

  async capturePage(): Promise<string | null> {
    if (isElectron()) {
      return window.electronBridge!.capturePage();
    }
    return null;
  }

  setFloatingSourcePickerOpen(isOpen: boolean): void {
    if (isElectron()) {
      window.electronBridge!.setFloatingSourcePickerOpen(isOpen);
    }
  }

  moveFloatingWindow(bounds: { x: number; y: number }): void {
    if (isElectron()) {
      window.electronBridge!.moveFloatingWindow(bounds);
    }
  }

  endFloatingWindowDrag(bounds: { x: number; y: number; width: number; height: number }): void {
    if (isElectron()) {
      window.electronBridge!.endFloatingWindowDrag(bounds);
    }
  }

  onFloatingRecorderState(cb: (payload: FloatingRecorderState) => void): void {
    if (isElectron()) {
      window.electronBridge!.onFloatingRecorderState(cb);
    }
  }

  offFloatingRecorderState(cb: (payload: FloatingRecorderState) => void): void {
    if (isElectron()) {
      window.electronBridge!.offFloatingRecorderState(cb);
    }
  }

  reportFloatingRecorderState(payload: FloatingRecorderState): void {
    if (isElectron()) {
      window.electronBridge!.reportFloatingRecorderState(payload);
    }
  }

  completeFloatingRecording(payload: FloatingRecordingCompletedPayload): void {
    if (isElectron()) {
      window.electronBridge!.completeFloatingRecording(payload);
    }
  }

  onFloatingRecordingCompleted(cb: (payload: FloatingRecordingCompletedPayload) => void): void {
    if (isElectron()) {
      window.electronBridge!.onFloatingRecordingCompleted(cb);
    }
  }

  offFloatingRecordingCompleted(cb: (payload: FloatingRecordingCompletedPayload) => void): void {
    if (isElectron()) {
      window.electronBridge!.offFloatingRecordingCompleted(cb);
    }
  }

  sendFloatingToolbarCommand(payload: FloatingToolbarCommand): void {
    if (isElectron()) {
      window.electronBridge!.sendFloatingToolbarCommand(payload);
    }
  }

  onFloatingToolbarCommand(cb: (payload: FloatingToolbarCommand) => void): void {
    if (isElectron()) {
      window.electronBridge!.onFloatingToolbarCommand(cb);
    }
  }

  offFloatingToolbarCommand(cb: (payload: FloatingToolbarCommand) => void): void {
    if (isElectron()) {
      window.electronBridge!.offFloatingToolbarCommand(cb);
    }
  }

  // ── MCP (AI control) ───────────────────────────────────────────────────────

  /** null when not running in Electron (browser fallback has no MCP server). */
  async mcpGetStatus(): Promise<McpStatus | null> {
    return isElectron() && window.electronBridge!.mcpGetStatus
      ? window.electronBridge!.mcpGetStatus()
      : null;
  }

  async mcpSetEnabled(enabled: boolean): Promise<McpStatus | null> {
    return isElectron() && window.electronBridge!.mcpSetEnabled
      ? window.electronBridge!.mcpSetEnabled(enabled)
      : null;
  }

  async mcpResetToken(): Promise<McpStatus | null> {
    return isElectron() && window.electronBridge!.mcpResetToken
      ? window.electronBridge!.mcpResetToken()
      : null;
  }

  async mcpCopySetup(): Promise<boolean> {
    return isElectron() && window.electronBridge!.mcpCopySetup
      ? window.electronBridge!.mcpCopySetup()
      : false;
  }

  onMcpStatus(cb: (payload: McpStatus) => void): void {
    if (isElectron()) window.electronBridge!.onMcpStatus?.(cb);
  }

  offMcpStatus(cb: (payload: McpStatus) => void): void {
    if (isElectron()) window.electronBridge!.offMcpStatus?.(cb);
  }

  // ── Native FFmpeg encoding ─────────────────────────────────────────────────

  /**
   * Returns true when native FFmpeg streaming encoding is available (i.e. we
   * are running inside Electron). Use this to choose between native and WASM.
   */
  canEncodeNative(): boolean {
    return isElectron();
  }

  canUseProjectFiles(): boolean {
    return isElectron();
  }

  async selectProjectSavePath(defaultName: string): Promise<{ canceled: boolean; filePath?: string }> {
    if (!isElectron()) {
      return { canceled: true };
    }
    return window.electronBridge!.selectProjectSavePath(defaultName);
  }

  async saveProjectToPath(
    filePath: string,
    contents: string
  ): Promise<{ filePath: string; fileSizeBytes: number }> {
    if (!isElectron()) {
      throw new Error("Project file saving is only available in Electron");
    }
    return window.electronBridge!.saveProjectToPath(filePath, contents);
  }

  async selectProjectOpenPath(): Promise<{ canceled: boolean; filePath?: string }> {
    if (!isElectron()) {
      return { canceled: true };
    }
    return window.electronBridge!.selectProjectOpenPath();
  }

  async readProjectFromPath(filePath: string): Promise<{ filePath: string; contents: string }> {
    if (!isElectron()) {
      throw new Error("Project file opening is only available in Electron");
    }
    return window.electronBridge!.readProjectFromPath(filePath);
  }

  async getPendingProjectOpenPath(): Promise<string | null> {
    if (!isElectron()) {
      return null;
    }
    return window.electronBridge!.getPendingProjectOpenPath();
  }

  onProjectOpenPath(cb: (filePath: string) => void): void {
    if (isElectron()) {
      window.electronBridge!.onProjectOpenPath(cb);
    }
  }

  offProjectOpenPath(cb: (filePath: string) => void): void {
    if (isElectron()) {
      window.electronBridge!.offProjectOpenPath(cb);
    }
  }

  /**
   * STEP 1 — Spawn an FFmpeg process with pipe:0 as the raw video input.
   * The process waits for frames to be piped in via encodeFrame().
   *
   * @param opts  Resolution, FPS, quality settings, and optional audio source.
   */
  async startStreamEncoding(
    opts: NativeStreamEncodeOptions
  ): Promise<void> {
    if (!isElectron()) {
      throw new Error("startStreamEncoding is only available in Electron");
    }
    await window.electronBridge!.startEncoding(opts);
  }

  /**
   * STEP 2 — Send a single raw RGBA frame to FFmpeg stdin.
   * Call this once per frame during the render loop.
   *
   * @param frame  Raw RGBA pixel data — exactly width × height × 4 bytes.
   */
  async encodeFrame(frame: Uint8Array): Promise<void> {
    if (!isElectron()) {
      throw new Error("encodeFrame is only available in Electron");
    }
    const buf = frameToArrayBuffer(frame);
    await window.electronBridge!.encodeFrame(buf);
  }

  /**
   * STEP 2 (status-aware variant) — Send a single raw RGBA frame to FFmpeg stdin.
   * Returns { ok: false } when the pipeline has died so the caller can stop
   * the frame loop without throwing.
   *
   * @param frame  Raw RGBA pixel data — exactly width × height × 4 bytes.
   */
  async encodeFrameWithStatus(frame: Uint8Array): Promise<{ ok: boolean }> {
    if (!isElectron()) {
      throw new Error("encodeFrameWithStatus is only available in Electron");
    }
    const buf = frameToArrayBuffer(frame);
    return window.electronBridge!.encodeFrame(buf);
  }

  async startEncodedVideoEncoding(
    opts: NativeStreamEncodeOptions
  ): Promise<void> {
    if (!isElectron()) {
      throw new Error("startEncodedVideoEncoding is only available in Electron");
    }
    await window.electronBridge!.startEncodedVideoEncoding(opts);
  }

  async encodeVideoChunkWithStatus(
    chunk: Uint8Array
  ): Promise<{ ok: boolean }> {
    if (!isElectron()) {
      throw new Error("encodeVideoChunkWithStatus is only available in Electron");
    }
    const buf = frameToArrayBuffer(chunk);
    return window.electronBridge!.encodeVideoChunk(buf);
  }

  /**
   * STEP 3 — Close FFmpeg stdin, wait for encoding to finish, and return
   * the encoded MP4 as a NativeEncodeResult.
   */
  async finishEncoding(): Promise<NativeEncodeResult> {
    if (!isElectron()) {
      throw new Error("finishEncoding is only available in Electron");
    }
    return window.electronBridge!.finishEncoding();
  }

  /**
   * Abort any in-progress streaming encode.
   * Safe to call even when no session is active.
   */
  async abortEncoding(): Promise<void> {
    if (isElectron()) {
      await window.electronBridge!.abortEncoding();
    }
  }

  /**
   * Subscribe to per-frame FFmpeg encode progress events.
   * Fires during finishEncoding() as FFmpeg encodes queued frames.
   */
  onEncodeProgress(cb: (data: { encodedFrame: number; outTimeMs: number; speed: number | null }) => void): void {
    if (isElectron()) {
      window.electronBridge!.onEncodeProgress(cb);
    }
  }

  offEncodeProgress(cb: (data: { encodedFrame: number; outTimeMs: number; speed: number | null }) => void): void {
    if (isElectron()) {
      window.electronBridge!.offEncodeProgress(cb);
    }
  }

  // ── Google Drive ───────────────────────────────────────────────────────────

  async googleDriveConnect(): Promise<{ success: boolean; accountEmail?: string; error?: string }> {
    if (isElectron()) {
      return window.electronBridge!.googleDriveConnect();
    }
    return { success: false, error: "Not available in browser" };
  }

  async googleDriveDisconnect(): Promise<{ success: boolean }> {
    if (isElectron()) {
      return window.electronBridge!.googleDriveDisconnect();
    }
    return { success: false };
  }

  async googleDriveGetStatus(): Promise<{ status: string; accountEmail: string | null }> {
    if (isElectron()) {
      return window.electronBridge!.googleDriveGetStatus();
    }
    return { status: "disconnected", accountEmail: null };
  }

  async googleDriveUpload(payload: {
    filePath: string;
    fileName: string;
  }): Promise<{ success: boolean; result?: UploadResultPayload; error?: string }> {
    if (isElectron()) {
      return window.electronBridge!.googleDriveUpload(payload);
    }
    return { success: false, error: "Not available in browser" };
  }

  async googleDriveCancelUpload(): Promise<{ success: boolean }> {
    if (isElectron()) {
      return window.electronBridge!.googleDriveCancelUpload();
    }
    return { success: false };
  }

  async googleDriveOpenInDrive(fileId: string): Promise<{ success: boolean }> {
    if (isElectron()) {
      return window.electronBridge!.googleDriveOpenInDrive(fileId);
    }
    return { success: false };
  }

  canJoinRecordings(): boolean {
    return isElectron() && typeof window.electronBridge!.joinRecordings === "function";
  }

  async joinRecordings(
    payload: JoinRecordingsRequest,
    onProgress?: (fraction: number) => void
  ): Promise<JoinRecordingsResult> {
    if (!this.canJoinRecordings()) {
      return { ok: false, error: "Joining recordings needs the desktop app" };
    }
    const listener = (p: { fraction: number }) => onProgress?.(p.fraction);
    window.electronBridge!.onJoinRecordingsProgress?.(listener);
    try {
      return await window.electronBridge!.joinRecordings!(payload);
    } finally {
      window.electronBridge!.offJoinRecordingsProgress?.(listener);
    }
  }

  async instantShareStart(payload: {
    sessionId: string;
    fileName?: string;
    title?: string;
  }): Promise<InstantShareStartResult> {
    if (isElectron() && window.electronBridge!.instantShareStart) {
      return window.electronBridge!.instantShareStart(payload);
    }
    return { ok: false, error: "Instant share needs the desktop app" };
  }

  async instantShareFinish(sessionId: string): Promise<InstantShareFinishResult> {
    if (isElectron() && window.electronBridge!.instantShareFinish) {
      return window.electronBridge!.instantShareFinish(sessionId);
    }
    return { ok: false, error: "Instant share needs the desktop app" };
  }

  async instantShareCancel(sessionId: string): Promise<void> {
    if (isElectron() && window.electronBridge!.instantShareCancel) {
      await window.electronBridge!.instantShareCancel(sessionId);
    }
  }

  async instantShareCopyLink(link: string): Promise<boolean> {
    if (isElectron() && window.electronBridge!.instantShareCopyLink) {
      return (await window.electronBridge!.instantShareCopyLink(link)).ok;
    }
    try {
      await navigator.clipboard.writeText(link);
      return true;
    } catch {
      return false;
    }
  }

  onInstantShareStatus(cb: (payload: InstantShareStatus) => void): void {
    if (isElectron() && window.electronBridge!.onInstantShareStatus) {
      window.electronBridge!.onInstantShareStatus(cb);
    }
  }

  offInstantShareStatus(cb: (payload: InstantShareStatus) => void): void {
    if (isElectron() && window.electronBridge!.offInstantShareStatus) {
      window.electronBridge!.offInstantShareStatus(cb);
    }
  }

  async googleDriveGetRecentUploads(): Promise<RecentUploadEntry[]> {
    if (isElectron()) {
      return window.electronBridge!.googleDriveGetRecentUploads();
    }
    return [];
  }

  onGoogleDriveAuthStatus(
    cb: (payload: { status: string; accountEmail: string | null }) => void
  ): void {
    if (isElectron()) {
      window.electronBridge!.onGoogleDriveAuthStatus(cb);
    }
  }

  offGoogleDriveAuthStatus(
    cb: (payload: { status: string; accountEmail: string | null }) => void
  ): void {
    if (isElectron()) {
      window.electronBridge!.offGoogleDriveAuthStatus(cb);
    }
  }

  onGoogleDriveUploadProgress(
    cb: (payload: UploadProgressPayload) => void
  ): void {
    if (isElectron()) {
      window.electronBridge!.onGoogleDriveUploadProgress(cb);
    }
  }

  offGoogleDriveUploadProgress(
    cb: (payload: UploadProgressPayload) => void
  ): void {
    if (isElectron()) {
      window.electronBridge!.offGoogleDriveUploadProgress(cb);
    }
  }

  // ── Cursor Theme API ────────────────────────────────────────────────────────

  async captureCurrentCursorScheme(): Promise<{
    ok: boolean;
    schemeName?: string;
    values?: Record<string, string>;
    error?: string;
  }> {
    if (!isElectron()) {
      return { ok: false, error: "Cursor theme API requires Electron" };
    }
    try {
      const result = await window.electronBridge!.captureCursorScheme();
      if (result.ok && result.data) {
        return {
          ok: true,
          schemeName: result.data.schemeName,
          values: result.data.values,
        };
      }
      return { ok: false, error: result.error ?? "Failed to capture scheme" };
    } catch (e) {
      return {
        ok: false,
        error: e instanceof Error ? e.message : "Unknown error capturing cursor scheme",
      };
    }
  }

  async applyCursorTheme(assets: Record<string, { svg: string; width: number; height: number; hotspotX: number; hotspotY: number }>): Promise<CursorThemeApplyResult> {
    if (!isElectron()) {
      return { ok: false, error: "Cursor theme API requires Electron" };
    }
    try {
      return await window.electronBridge!.applyCursorTheme(assets);
    } catch (e) {
      return {
        ok: false,
        error: e instanceof Error ? e.message : "Unknown error applying cursor theme",
      };
    }
  }

  async restoreOriginalCursorScheme(): Promise<{ ok: boolean; error?: string }> {
    if (!isElectron()) {
      return { ok: false, error: "Cursor theme API requires Electron" };
    }
    try {
      return await window.electronBridge!.restoreCursorScheme();
    } catch (e) {
      return {
        ok: false,
        error: e instanceof Error ? e.message : "Unknown error restoring cursor scheme",
      };
    }
  }

  async applySingleCursor(
    role: string,
    asset: { svg: string; width: number; height: number; hotspotX: number; hotspotY: number }
  ): Promise<{ ok: boolean; error?: string }> {
    if (!isElectron()) {
      return { ok: false, error: "Cursor theme API requires Electron" };
    }
    try {
      return await window.electronBridge!.applySingleCursor(role, asset);
    } catch (e) {
      return {
        ok: false,
        error: e instanceof Error ? e.message : "Unknown error applying single cursor",
      };
    }
  }

  async hasCursorBackup(): Promise<boolean> {
    if (!isElectron()) return false;
    try {
      const result = await window.electronBridge!.hasCursorBackup();
      return result.exists;
    } catch {
      return false;
    }
  }

  async writeCursorSessionState(state: { recording: boolean; theme: string; backupExists: boolean }): Promise<boolean> {
    if (!isElectron()) return false;
    try {
      const result = await window.electronBridge!.writeCursorSession(state);
      return result.ok;
    } catch {
      return false;
    }
  }

  async readCursorSessionState(): Promise<{ recording: boolean; theme: string; backupExists: boolean } | null> {
    if (!isElectron()) return null;
    try {
      const result = await window.electronBridge!.readCursorSession();
      if (result.ok && result.data) return result.data;
      return null;
    } catch {
      return null;
    }
  }

  async deleteCursorSessionState(): Promise<boolean> {
    if (!isElectron()) return false;
    try {
      const result = await window.electronBridge!.deleteCursorSession();
      return result.ok;
    } catch {
      return false;
    }
  }

  async validateCursorThemeAssets(assets: Record<string, unknown>): Promise<{ valid: boolean; missing: string[] }> {
    if (!isElectron()) return { valid: false, missing: ["No native bridge"] };
    try {
      const result = await window.electronBridge!.validateCursorTheme(assets);
      if (result.ok) return { valid: result.valid, missing: result.missing ?? [] };
      return { valid: false, missing: ["Validation request failed"] };
    } catch {
      return { valid: false, missing: ["Native validation error"] };
    }
  }

  async recoverCursorFromCrashStartup(): Promise<boolean> {
    if (!isElectron()) return false;
    try {
      const result = await window.electronBridge!.recoverCursorFromStartup();
      return result.ok && result.recovered;
    } catch {
      return false;
    }
  }

  // ── POC: Minimal cursor test ─────────────────────────────────────────────

  async testApplyCursor(): Promise<Win32CursorResult> {
    if (!isElectron()) return { ok: false, error: "Not in Electron", diagnostics: {} };
    try {
      return await window.electronBridge!.testApplyCursor();
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : "Unknown error", diagnostics: {} };
    }
  }

  async testRestoreCursor(): Promise<Win32CursorResult> {
    if (!isElectron()) return { ok: false, error: "Not in Electron", diagnostics: {} };
    try {
      return await window.electronBridge!.testRestoreCursor();
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : "Unknown error", diagnostics: {} };
    }
  }

  async testKnownGoodCursor(): Promise<Win32CursorResult> {
    if (!isElectron()) return { ok: false, error: "Not in Electron", diagnostics: {} };
    try {
      return await window.electronBridge!.testKnownGoodCursor();
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : "Unknown error", diagnostics: {} };
    }
  }

  async testApplyToRole(ocrRole: number): Promise<Win32CursorResult> {
    if (!isElectron()) return { ok: false, error: "Not in Electron", diagnostics: {} };
    try {
      return await window.electronBridge!.testApplyToRole(ocrRole);
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : "Unknown error", diagnostics: {} };
    }
  }

  async testBackupCursor(): Promise<{ ok: boolean; arrowPath?: string; error?: string }> {
    if (!isElectron()) return { ok: false, error: "Not in Electron" };
    try {
      return await window.electronBridge!.testBackupCursor();
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : "Unknown error" };
    }
  }

  async testHasCursorBackup(): Promise<boolean> {
    if (!isElectron()) return false;
    try {
      const result = await window.electronBridge!.testHasCursorBackup();
      return result.exists;
    } catch {
      return false;
    }
  }

  // ── Crash Recovery File I/O ───────────────────────────────────────────────

  writeCrashRecoveryFile(content: string, filename: string): void {
    if (!isElectron()) return;
    try {
      window.electronBridge!.writeCrashRecoveryFile(content, filename);
    } catch {
      // Silently fail — recovery files are best-effort
    }
  }

  readCrashRecoveryFileSync(filename: string): string | null {
    if (!isElectron()) return null;
    try {
      return window.electronBridge!.readCrashRecoveryFileSync(filename);
    } catch {
      return null;
    }
  }

  deleteCrashRecoveryFile(filename: string): void {
    if (!isElectron()) return;
    try {
      window.electronBridge!.deleteCrashRecoveryFile(filename);
    } catch {
      // Best-effort
    }
  }

  // ── Presenter Workspace API ─────────────────────────────────────────────────
  async presenterOpenWindow(): Promise<{ ok: boolean }> {
    if (isElectron()) {
      return window.electronBridge!.presenterOpenWindow();
    }
    return { ok: false };
  }

  async presenterCloseWindow(): Promise<{ ok: boolean }> {
    if (isElectron()) {
      return window.electronBridge!.presenterCloseWindow();
    }
    return { ok: false };
  }

  async presenterIsOpen(): Promise<{ open: boolean }> {
    if (isElectron()) {
      return window.electronBridge!.presenterIsOpen();
    }
    return { open: false };
  }

  async presenterGetDisplays(): Promise<Array<{ id: number; bounds: { x: number; y: number; width: number; height: number }; workArea: { x: number; y: number; width: number; height: number }; isPrimary: boolean }>> {
    if (isElectron()) {
      return window.electronBridge!.presenterGetDisplays();
    }
    return [];
  }
}

export const nativeBridge = NativeBridge.getInstance();

function frameToArrayBuffer(frame: Uint8Array): ArrayBuffer {
  if (
    frame.byteOffset === 0 &&
    frame.byteLength === frame.buffer.byteLength &&
    frame.buffer instanceof ArrayBuffer
  ) {
    return frame.buffer;
  }

  return frame.buffer.slice(
    frame.byteOffset,
    frame.byteOffset + frame.byteLength
  ) as ArrayBuffer;
}
