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
  /** true if a scroll event occurred at this sample */
  scroll?: boolean;
  /** Scroll delta in logical pixels (positive = down) */
  scrollDelta?: number;
  /** DPI scale factor of the monitor the cursor was on */
  dpi?: number;
  // ── Enriched by cursorPreprocessor ──────────────────────────────────────
  /** Instantaneous speed in %/sec (set by preprocessor) */
  velocity?: number;
  /** Instantaneous acceleration in %/sec² (set by preprocessor) */
  acceleration?: number;
  /** Cursor is in a low-velocity hover/dwell (set by preprocessor) */
  hover?: boolean;
  /** Cursor intent trigger: directional-change / approach-stop (set by preprocessor) */
  motionIntent?: "direction_change" | "approach_stop";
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

// ---------------------------------------------------------------------------
// Native encode types (used by the Electron FFmpeg pipeline)
// ---------------------------------------------------------------------------

/** Payload sent from renderer → main for native ffmpeg-static encoding */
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

/** Result returned from main → renderer after native FFmpeg encoding */
export interface NativeEncodeResult {
  /** The encoded MP4 as raw bytes */
  mp4: ArrayBuffer;
  fileSizeBytes: number;
  /** Wall-clock encoding duration in ms */
  durationMs: number;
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
interface ElectronBridge {
  getSources(): Promise<CaptureSource[]>;
  /** Returns all screen + window sources with thumbnail DataURLs for the picker UI */
  getAllSources(): Promise<CaptureSource[]>;
  getMonitors(): Promise<MonitorInfo[]>;
  /**
   * Uses desktopCapturer in the main process to get the primary screen's
   * source ID. Pass this to getUserMedia({ video: { chromeMediaSourceId } })
   * instead of calling getDisplayMedia() which fails in Electron.
   */
  getScreenSourceId(): Promise<string | null>;
  /**
   * Same as getScreenSourceId but semantically indicates region capture.
   * The actual crop is applied in the renderer using the bounds from the
   * RegionSelectorOverlay.
   */
  getScreenSourceIdForRegion(): Promise<string | null>;
  startRecording(opts: RecorderStartOptions): Promise<RecorderSession>;
  stopRecording(): Promise<RecordingArtifacts>;
  pauseRecording(): Promise<void>;
  resumeRecording(): Promise<void>;
  loadDataset(path: string): Promise<CursorDataset>;
  /**
   * Persist the WebM blob produced by the renderer's MediaRecorder.
   * Returns the final path and file size once written to disk.
   */
  saveBlob(sessionId: string, buffer: ArrayBuffer): Promise<{ videoPath: string; fileSizeBytes: number }>;
  /** Called by main every ~8ms with a batch of telemetry samples */
  onTelemetryBatch(cb: (batch: NativeCursorSample[]) => void): void;
  offTelemetryBatch(cb: (batch: NativeCursorSample[]) => void): void;

  // ── Native FFmpeg encoding ─────────────────────────────────────────────────
  /**
   * Encode raw RGBA frames into an MP4 using the native ffmpeg-static binary
   * in the main process. Returns the encoded MP4 as an ArrayBuffer.
   */
  encodeNative(payload: NativeEncodePayload): Promise<NativeEncodeResult>;
  onEncodeProgress(cb: (data: { encodedFrame: number }) => void): void;
  offEncodeProgress(cb: (data: { encodedFrame: number }) => void): void;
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
   * Only meaningful in Electron — use with getUserMedia chromeMediaSourceId.
   */
  async getScreenSourceId(): Promise<string | null> {
    if (isElectron()) {
      return window.electronBridge!.getScreenSourceId();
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

  // ── Native FFmpeg encoding ─────────────────────────────────────────────────

  /**
   * Returns true when native FFmpeg encoding is available (i.e. we are
   * running inside Electron). Use this to choose between native and WASM.
   */
  canEncodeNative(): boolean {
    return isElectron();
  }

  /**
   * Encode raw RGBA frames into an MP4 using the native ffmpeg-static binary
   * running in the Electron main process.
   *
   * Only call this when `canEncodeNative()` returns true.
   */
  async encodeNative(
    payload: NativeEncodePayload,
    onProgress?: (encodedFrame: number) => void
  ): Promise<NativeEncodeResult> {
    if (!isElectron()) {
      throw new Error("encodeNative is only available in Electron");
    }

    const bridge = window.electronBridge!;

    // Subscribe to per-frame progress events from the main process
    const progressHandler = onProgress
      ? (data: { encodedFrame: number }) => onProgress(data.encodedFrame)
      : null;

    if (progressHandler) {
      bridge.onEncodeProgress(progressHandler);
    }

    try {
      const result = await bridge.encodeNative(payload);
      return result;
    } finally {
      if (progressHandler) {
        bridge.offEncodeProgress(progressHandler);
      }
    }
  }
}

export const nativeBridge = NativeBridge.getInstance();
