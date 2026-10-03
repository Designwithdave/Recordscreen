/**
 * Shared Types — used by both the Electron main process and the React renderer.
 *
 * Import from this file in both:
 *   - electron/src/**  (main process / preload)
 *   - renderer/        (React features)
 *
 * Keep this file free of Node.js-only or browser-only imports.
 */

// ---------------------------------------------------------------------------
// Cursor telemetry
// ---------------------------------------------------------------------------

/**
 * A single cursor telemetry sample.
 *
 * Coordinate system:
 *   x, y  — percentage [0–100] within the captured recording region
 *           DPI-compensated by the native service in Electron mode.
 *   t     — seconds from recording start (monotonic, high-resolution)
 */
export interface CursorSample {
  /** Seconds from recording start */
  t: number;
  /** X position [0–100]% of capture region */
  x: number;
  /** Y position [0–100]% of capture region */
  y: number;
  /** Primary button down at this sample */
  click?: boolean;
  /** Scroll event at this sample */
  scroll?: boolean;
  /** Scroll delta in logical pixels (positive = down) */
  scrollDelta?: number;
  /** DPI scale factor of the monitor the cursor was on */
  dpi?: number;
  // ── Enriched by cursorPreprocessor ──────────────────────────────────────
  /** Instantaneous speed in %/sec */
  velocity?: number;
  /** Instantaneous acceleration in %/sec² */
  acceleration?: number;
  /** Cursor is in a low-velocity hover/dwell */
  hover?: boolean;
  /** Cursor intent trigger */
  motionIntent?: "direction_change" | "approach_stop";
  /** Cursor type (e.g., "default", "pointer", "text") — preserves system cursor type */
  cursorType?: string;
}

/**
 * Full cursor dataset — saved as cursor.json alongside the video.
 */
export interface CursorDataset {
  version: 2;
  sessionId: string;
  /** Total recording duration in seconds */
  duration: number;
  /** Telemetry sample rate in Hz */
  sampleRate: number;
  /** DPI scale factor during recording */
  dpi: number;
  /** Recording region in logical screen pixels */
  region: { x: number; y: number; width: number; height: number };
  /** Sorted cursor samples */
  samples: CursorSample[];
  /** Click events extracted for fast lookup */
  clicks: CursorSample[];
  /** Scroll events */
  scrolls: CursorSample[];
  /** Source metadata */
  source: {
    type: "screen" | "window" | "region";
    name: string;
    monitorId?: string;
  };
  /**
   * Optional cursor appearance settings applied at export time.
   * When absent, defaults are used.
   */
  cursorSettings?: {
    visible?: boolean;
    scale?: number;
    shadowEnabled?: boolean;
    spotlightEnabled?: boolean;
    clickAnimationEnabled?: boolean;
    smoothMotionEnabled?: boolean;
  };
  /**
   * Optional map of captured cursor images keyed by cursor type.
   * Base64-encoded PNG/SVG images captured from the real system cursor.
   */
  cursorImages?: Record<string, string>;
}

// ---------------------------------------------------------------------------
// Zoom
// ---------------------------------------------------------------------------

export type ZoomEasing = "easeInOut" | "easeOut" | "easeIn" | "linear";

export interface ZoomKeyframe {
  /** Seconds from recording start */
  time: number;
  /** Zoom center X [0–100]% */
  originX: number;
  /** Zoom center Y [0–100]% */
  originY: number;
  /** Scale factor (1.0 = no zoom) */
  scale: number;
  /** Transition duration in seconds */
  duration: number;
  /** Easing curve */
  easing: ZoomEasing;
  /** Trigger type */
  source:
    | "click"
    | "scroll"
    | "dwell"
    | "hover"
    | "motionIntent"
    | "follow"
    | "return"
    | "initial";
  label?: string;
}

export interface ZoomSession {
  id: string;
  keyframes: ZoomKeyframe[];
  /** Derived from cursor dataset — stored alongside recording */
  generatedAt: number;
  /** Options used to generate this session */
  options: ZoomSessionOptions;
}

export interface ZoomSessionOptions {
  clickScale?: number;
  scrollScale?: number;
  dwellScale?: number;
  hoverScale?: number;
  motionIntentScale?: number;
  followScale?: number;
  clickHoldSecs?: number;
  scrollHoldSecs?: number;
  hoverMinSecs?: number;
  hoverHoldSecs?: number;
  dwellThresholdSecs?: number;
  dwellRadiusPct?: number;
  zoomInDuration?: number;
  zoomOutDuration?: number;
  enableDwell?: boolean;
  enableHover?: boolean;
  enableMotionIntent?: boolean;
  enableFollow?: boolean;
  enableScroll?: boolean;
  followSampleInterval?: number;
}

// ---------------------------------------------------------------------------
// Recording session / artifacts
// ---------------------------------------------------------------------------

export interface RecordingSession {
  sessionId: string;
  startedAt: number; // unix ms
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

export interface RecordingMetadata {
  sessionId: string;
  startedAt: number;
  duration: number;
  resolution: { width: number; height: number };
  frameRate: number;
  source: {
    type: "screen" | "window" | "region";
    name: string;
  };
  videoPath: string;
  cursorDatasetPath: string;
  zoomSessionPath?: string;
}

// ---------------------------------------------------------------------------
// Capture sources / monitors
// ---------------------------------------------------------------------------

export interface CaptureSource {
  id: string;
  name: string;
  type: "screen" | "window" | "region";
  thumbnailDataUrl?: string;
  monitorId?: string;
}

export interface MonitorInfo {
  id: string;
  label: string;
  bounds: { x: number; y: number; width: number; height: number };
  scaleFactor: number;
  isPrimary: boolean;
}

// ---------------------------------------------------------------------------
// Recorder options
// ---------------------------------------------------------------------------

export interface RecorderStartOptions {
  sourceId: string;
  width: number;
  height: number;
  frameRate: number;
  captureAudio: boolean;
  micDeviceId?: string;
  captureTelemetry: boolean;
  captureRegion?: { x: number; y: number; width: number; height: number };
}
