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
 * What the cursor was doing at a sample.
 *
 * `move` and `scroll` describe a single instant; `click` is recorded on the
 * button-*down* edge (there is no separate press/release pair — see
 * `cursorInputEvents.ts`), so a click is not held for the duration of the press.
 *
 * `none` means the sample carries position only and no discrete input occurred.
 */
export type CursorInteractionType = "click" | "scroll" | "move" | "none";

/**
 * A single cursor telemetry sample.
 *
 * Coordinate system:
 *   x, y  — percentage [0–100] within the captured recording region
 *           DPI-compensated by the native service in Electron mode.
 *   t     — seconds from recording start (monotonic, high-resolution)
 *
 * Every field below `dpi` is optional, and the file format has grown additively:
 * a reader must tolerate their absence. Datasets recorded before they existed
 * simply do not have them.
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
  /**
   * Mouse button that produced a `click`, per the standard numbering:
   * 1 = left, 2 = right, 3 = middle.
   *
   * Absent when the input source cannot report it — notably the Windows
   * `WH_MOUSE_LL` fallback, which reports that a button went down but not which.
   */
  button?: number;
  /** Scroll event at this sample */
  scroll?: boolean;
  /** Scroll delta in logical pixels (positive = down) */
  scrollDelta?: number;
  /** DPI scale factor of the monitor the cursor was on */
  dpi?: number;
  /**
   * Whether the OS cursor was over the captured frame when this sample was
   * taken.
   *
   * Omitted (or `true`) means it was. `false` means the cursor had left the
   * capture region — typically dragged onto a second monitor, or parked outside
   * a region capture — and **`x`/`y` are the clamped frame edge, not a real
   * position**. Replay must treat a hidden sample's coordinates as meaningless
   * rather than as the cursor having flown to the border.
   *
   * This is a geometric fact about the cursor against the frozen capture
   * rectangle, which the tracker already knows and costs nothing to record. It
   * is *not* the OS cursor-visibility flag: no portable API reports "the user has
   * hidden the pointer" on Windows, macOS and Linux alike, so a recording made
   * while the system pointer is hidden still reports `visible: true`. See
   * `electron/services/cursorTracker.ts` for why that is not faked.
   */
  visible?: boolean;
  /**
   * Discrete input that produced this sample.
   *
   * Omitted means position-only, which is what every sample in the 60Hz
   * position stream is unless it also coincides with an input event.
   */
  interactionType?: CursorInteractionType;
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
    monitorId?: number;
    /** Electron's Display.id, which is a number. Was typed string, which no value ever matched. */
  };
  /**
   * Did the recorded frames already contain a cursor?
   *
   * A cursor drawn into the pixels cannot be removed — only replaced by drawing
   * over it. So this decides whether the export is allowed to composite a cursor
   * at all, and it has to live *with the recording* rather than in session state:
   * a project reopened next month must not guess.
   *
   * Backward compatibility is the whole subtlety. Recordings written before
   * this field existed did bake the cursor in, so **an absent flag resolves to
   * `true`**. Defaulting it to `false` would paint a second pointer on top of
   * every existing recording — the worst possible failure, and one that looks
   * like a rendering bug rather than a missing field.
   */
  cursorBurnedIn?: boolean;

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
// Live mouse telemetry (Electron main → renderer)
// ---------------------------------------------------------------------------

/**
 * One live cursor position, pushed over the `telemetry:mouse-move` IPC channel.
 *
 * Deliberately source-agnostic: the payload is byte-identical whether the
 * position came from the native uIOhook hook or from the Electron `screen`
 * poller, so the renderer never branches on which path is active.
 *
 * Coordinate system: percentage [0–100] of the primary display's bounds, with
 * values outside the display clamped to the edge.
 */
export interface MouseMoveTelemetry {
  /** X position [0–100]% of the primary display bounds. */
  x: number;
  /** Y position [0–100]% of the primary display bounds. */
  y: number;
}

/**
 * IPC channel names for the global input pipeline.
 *
 * Lives here rather than in `electron/services/globalInput.ts` because it is the
 * one piece of that module the *preload* bridge needs, and preload must not
 * import the service itself: `globalInput.ts` pulls in `electron`'s `screen`
 * module and the file logger, neither of which belongs in a preload bundle.
 *
 * Both sides import this object instead of hardcoding the strings, so a channel
 * rename cannot compile on one side and silently fail on the other.
 */
export const GLOBAL_INPUT_CHANNELS = {
  /** Live cursor position, ~60Hz while a recording is running. */
  mouseMove: "telemetry:mouse-move",
  /** Global chord `Ctrl/Cmd+Shift+R` — start or stop recording. */
  toggleRecord: "shortcut:toggle-record",
  /** Global chord `Ctrl/Cmd+Shift+P` — pause or resume recording. */
  togglePause: "shortcut:toggle-pause",
} as const;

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
  monitorId?: number;
    /** Electron's Display.id, which is a number. Was typed string, which no value ever matched. */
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
  /**
   * Whether the OS cursor is being captured into the frames.
   *
   * The renderer is the only party that knows, because it chose the
   * `cursor: "never" | "always"` constraint. Recording it here — rather than
   * leaving the editor to infer it from session state — is what lets a project
   * reopened months later still know whether its cursor can be restyled.
   *
   * Omitted means `true` (baked in), matching how a missing `cursorBurnedIn`
   * is read back. See `isCursorBurnedIn`.
   */
cursorBurnedIn?: boolean;
  /**
   * Hide the Windows pointer for the duration of the recording.
   *
   * Distinct from `cursorBurnedIn`, and the field that actually decides whether
   * the pointer stays out of the footage: the cursor is composited by DWM, so
   * hiding the *system* cursor removes it from the frame outright. Chromium
   * ignores the capture-side `cursor` constraint, so a `cursorBurnedIn: false`
   * value says only what the renderer asked for.
   *
   * Absent means false, so a caller predating this field behaves as before rather
   * than having its pointer hidden behind an opt-in it never made.
   */
  hideSystemCursor?: boolean;
}
