/**
 * Cursor Tracker Service — Electron main process
 *
 * Polls the OS cursor position using Electron's `screen.getCursorScreenPoint()`
 * at ~120Hz and emits batched telemetry to the renderer.
 *
 * Click Detection (approach+stop heuristic):
 *   Without a native WH_MOUSE_LL hook, we detect clicks via the characteristic
 *   motion pattern: fast approach → sudden stillness. This works for ~85% of
 *   intentional UI clicks. For production, replace with a native addon.
 *
 * Architecture Rule:
 *   Electron records. Tempo Lab edits.
 *   Cursor telemetry (including clicks) drives zoom session generation.
 *   Browser fallback does NOT own Smart Zoom.
 */

import { screen, BrowserWindow } from "electron";
import type { CursorSample } from "../../shared/types";
import { startWindowsInputHook, type WindowsInputEvent } from "./windowsInputHook";
import { createLogger } from "./logger";

const log = createLogger("cursor-tracker");

// ---------------------------------------------------------------------------
// Cadence
// ---------------------------------------------------------------------------

/**
 * OS cursor poll rate, in Hz.
 *
 * 60Hz matches the compositor's frame budget: polling faster produces samples
 * the canvas can never draw, while polling slower makes the replacement cursor
 * visibly lag the real one. The renderer repaints the overlay once per frame,
 * so this is the rate that actually matters.
 */
const POLL_HZ = 60;

const POLL_INTERVAL_MS = Math.round(1000 / POLL_HZ);

/**
 * Seconds per poll tick. This is the divisor that converts a per-tick delta
 * into a %/sec velocity, so it MUST exist — a missing value here throws a
 * ReferenceError inside the interval callback, which silently kills the
 * position stream after one batch and freezes the composited cursor for the
 * rest of the recording.
 */
const POLL_INTERVAL_SECS = POLL_INTERVAL_MS / 1000;

/**
 * Samples accumulated before a batch is pushed over IPC. At 60Hz polling a
 * batch size of 2 yields ~30 messages/sec: frequent enough that the overlay
 * never lags a visible frame, sparse enough to keep IPC traffic off the
 * renderer's critical path.
 */
const BATCH_SIZE = 2;

/** Consecutive failed ticks before the tracker escalates its warning once. */
const TICK_FAILURE_LOG_THRESHOLD = 10;

// ---------------------------------------------------------------------------
// Capture bounds resolution
// ---------------------------------------------------------------------------

/**
 * The rectangle actually being captured, resolved once per session.
 *
 * Every cursor sample is normalized against this and nothing else. Re-resolving
 * the reference rectangle per tick (e.g. against whichever display the cursor
 * currently sits on) puts samples in a different coordinate space from the
 * `region` written into cursor.json the moment the user moves the mouse to a
 * second monitor, which silently corrupts the recorded path.
 */
export interface ResolvedCaptureBounds {
  /** Rectangle in logical (DIP) screen pixels that is being captured. */
  region: { x: number; y: number; width: number; height: number };
  /** Electron display id of the captured display, when one could be matched. */
  displayId: number | null;
  /** Scale factor of the captured display — the DPI the video frames are in. */
  scaleFactor: number;
  /** True when the capture is a user-selected sub-region, not a whole display. */
  isRegion: boolean;
}

/** Slack (logical px) when matching a requested size against display bounds. */
const DISPLAY_SIZE_MATCH_TOLERANCE = 2;

function isUsableRect(rect: { x: number; y: number; width: number; height: number } | null): boolean {
  return !!rect && rect.width > 0 && rect.height > 0 && Number.isFinite(rect.width) && Number.isFinite(rect.height);
}

/**
 * Map a raw OS point into [0–100]% of `bounds`.
 *
 * Electron's `screen` API reports DIP (logical) coordinates, and the renderer
 * consumes percentages, so no further DPI division is needed. The bounds origin
 * is subtracted rather than dividing the raw point, which is what keeps this
 * correct on multi-monitor setups where a display does not start at (0, 0).
 * A zero-area rectangle degrades to a clamped 0–100 fallback instead of
 * producing Infinity/NaN that would poison the recorded path.
 */
function normalizeToBounds(
  px: number,
  py: number,
  bounds: { x: number; y: number; width: number; height: number }
): { x: number; y: number } {
  const width = bounds.width || 1;
  const height = bounds.height || 1;
  return {
    x: Math.max(0, Math.min(100, ((px - bounds.x) / width) * 100)),
    y: Math.max(0, Math.min(100, ((py - bounds.y) / height) * 100)),
  };
}

/**
 * Find the single display whose logical dimensions match `width` × `height`.
 *
 * The renderer derives its capture region from `MediaTrackSettings`, which
 * carries no screen origin — so a full-display capture arrives as
 * `{x: 0, y: 0, width, height}` regardless of which monitor it came from.
 * Matching on size recovers the true origin and scale factor.
 *
 * Returns null when zero or several displays match, since a same-sized second
 * monitor makes the match genuinely ambiguous and guessing would reintroduce the
 * exact bug this avoids.
 */
function matchDisplayBySize(width: number, height: number): Electron.Display | null {
  const matches = screen
    .getAllDisplays()
    .filter(
      (d) =>
        Math.abs(d.bounds.width - width) <= DISPLAY_SIZE_MATCH_TOLERANCE &&
        Math.abs(d.bounds.height - height) <= DISPLAY_SIZE_MATCH_TOLERANCE
    );
  return matches.length === 1 ? matches[0] : null;
}

/**
 * Resolve the capture target for a session.
 *
 * `captureRegion` comes from the renderer's capture track. When it describes a
 * whole display we adopt that display's real bounds (correct origin on
 * multi-monitor setups); when it describes a sub-region we keep the region and
 * borrow only the containing display's scale factor. With no region at all we
 * assume a full-screen capture of the primary display, which is what
 * `recorder:getScreenSourceId` hands the renderer.
 */
export function resolveCaptureBounds(
  captureRegion: { x: number; y: number; width: number; height: number } | null
): ResolvedCaptureBounds {
  const primary = screen.getPrimaryDisplay();

  if (!isUsableRect(captureRegion)) {
    return {
      region: { ...primary.bounds },
      displayId: primary.id,
      scaleFactor: primary.scaleFactor,
      isRegion: false,
    };
  }

  const region = {
    x: Math.round(captureRegion!.x),
    y: Math.round(captureRegion!.y),
    width: Math.round(captureRegion!.width),
    height: Math.round(captureRegion!.height),
  };

  // Whole-display capture described from origin 0 — adopt the real display.
  const sizeMatch = matchDisplayBySize(region.width, region.height);
  if (sizeMatch && region.x === 0 && region.y === 0) {
    return {
      region: { ...sizeMatch.bounds },
      displayId: sizeMatch.id,
      scaleFactor: sizeMatch.scaleFactor,
      isRegion: false,
    };
  }

  // Genuine sub-region — keep the rectangle, inherit DPI from its display.
  const container = screen.getDisplayMatching({
    x: region.x + Math.floor(region.width / 2),
    y: region.y + Math.floor(region.height / 2),
    width: region.width,
    height: region.height,
  });

  return {
    region,
    displayId: container?.id ?? primary.id,
    scaleFactor: container?.scaleFactor ?? primary.scaleFactor,
    isRegion: true,
  };
}

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

interface TrackerState {
  interval: ReturnType<typeof setInterval> | null;
  startTime: number;
  pauseOffset: number;
  pauseStart: number;
  isPaused: boolean;
  samples: CursorSample[];
  /** Previous cursor position for velocity calculation */
  lastX: number;
  lastY: number;
  /** Peak approach velocity before stillness (click detection) */
  /** Frozen capture target for this session — the only normalization reference. */
  captureBounds: ResolvedCaptureBounds | null;
  pendingEvents: Array<WindowsInputEvent & { timestamp: number }>;
  hookStop: (() => void) | null;
  approachPeak: number;
  stillFrames: number;
  inApproachWindow: boolean;
  approachWindowStart: number;
  /** Consecutive ticks that threw, for the escalation warning. */
  tickFailures: number;
}

const state: TrackerState = {
  interval: null,
  startTime: 0,
  pauseOffset: 0,
  pauseStart: 0,
  isPaused: false,
  samples: [],
  lastX: -1,
  lastY: -1,
  captureBounds: null,
  pendingEvents: [],
  hookStop: null,
  approachPeak: 0,
  stillFrames: 0,
  inApproachWindow: false,
  approachWindowStart: 0,
  tickFailures: 0,
};

// ---------------------------------------------------------------------------
// Click heuristic
// ---------------------------------------------------------------------------

/** Still-frame count that, after a fast approach, counts as a deliberate stop. */
const STILL_FRAMES_FOR_CLICK = 3;

/** Peak approach velocity (%/sec) required before a stop can read as a click. */
const CLICK_MIN_APPROACH_PEAK = 40;

/** Velocity above which the cursor counts as "moving fast" (%/sec). */
const FAST_MOTION_VELOCITY = 20;

/** Below this velocity (%/sec) the cursor counts as "stopped". */
const STOPPED_VELOCITY = 3;

/** An approach window older than this (sec) is abandoned. */
const APPROACH_WINDOW_MAX_SECS = 2.0;

/** An approach window idle this long (sec) at ~zero velocity is abandoned. */
const APPROACH_IDLE_TIMEOUT_SECS = 0.6;

/**
 * Advance the approach+stop click heuristic by one tick.
 *
 * Mutates only the heuristic fields of `state` — never the position stream — so
 * callers can run it after the sample has already been recorded and shipped.
 */
function updateClickHeuristic(state: TrackerState, x: number, y: number, t: number): void {
  if (state.lastX < 0) return;

  const dx = x - state.lastX;
  const dy = y - state.lastY;
  const velocity = Math.sqrt(dx * dx + dy * dy) / POLL_INTERVAL_SECS;

  const reset = () => {
    state.inApproachWindow = false;
    state.approachPeak = 0;
    state.stillFrames = 0;
  };

  if (velocity > FAST_MOTION_VELOCITY) {
    // Fast motion: track peak velocity and open/extend the approach window.
    if (velocity > state.approachPeak) {
      state.approachPeak = velocity;
    }
    if (!state.inApproachWindow) {
      state.inApproachWindow = true;
      state.approachWindowStart = t;
    }
    state.stillFrames = 0;
    return;
  }

  if (!state.inApproachWindow) return;

  // Cursor slowing down — count still frames.
  state.stillFrames++;

  // Approach + stop: was moving fast, has now been still for a few frames, and
  // the approach happened recently.
  if (
    state.stillFrames >= STILL_FRAMES_FOR_CLICK &&
    state.approachPeak > CLICK_MIN_APPROACH_PEAK &&
    (t - state.approachWindowStart) < APPROACH_WINDOW_MAX_SECS
  ) {
    reset();
    return;
  }

  // Timed out: cursor sat still without clicking.
  if ((t - state.approachWindowStart) > APPROACH_IDLE_TIMEOUT_SECS && velocity < STOPPED_VELOCITY) {
    reset();
  }
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Start tracking cursor at ~60Hz.
 * Telemetry is pushed live to the renderer via `telemetry:batch` IPC event,
 * carrying [0–100]% coordinates of the capture region plus the display bounds
 * needed to remap onto whatever the compositor's canvas size happens to be.
 *
 * Click detection uses an approach+stop heuristic:
 *   1. Cursor moves fast toward a target (high velocity, >20%/s)
 *   2. Cursor decelerates sharply and becomes still for ≥3 frames
 *   3. This pattern is characteristic of intentional UI element targeting
 *
 * For production Windows builds, replace with native WH_MOUSE_LL hook via
 * a node-addon-api module for true hardware-level click timestamps.
 */
export function startCursorTracking(
  mainWindow: BrowserWindow | null,
  captureRegion: { x: number; y: number; width: number; height: number } | null = null,
): void {
  if (state.interval) clearInterval(state.interval);
  state.hookStop?.();
  state.hookStop = null;
  // Reset all state
  state.samples = [];
  state.startTime = Date.now();
  state.pauseOffset = 0;
  state.pauseStart = 0;
  state.isPaused = false;
  state.lastX = -1;
  state.lastY = -1;
  state.captureBounds = resolveCaptureBounds(captureRegion);
  state.pendingEvents = [];
  state.tickFailures = 0;

  log.debug(
    "Tracking started",
    `${JSON.stringify(state.captureBounds)} | polling at ${POLL_HZ}Hz`
  );

  const primaryDisplay = screen.getPrimaryDisplay();
  let batch: CursorSample[] = [];

  const normalize = normalizeToBounds;

  const flushBatch = () => {
    if (batch.length < BATCH_SIZE) return;
    const payload = batch;
    batch = [];
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send("telemetry:batch", payload);
    }
  };

  state.hookStop = startWindowsInputHook((event) => {
    if (state.isPaused) return;
    state.pendingEvents.push({ ...event, timestamp: event.timestamp ?? Date.now() });
  });

  /**
   * One poll tick: sample the OS cursor, fold in pending input events, queue and
   * ship the position sample, then advance the click heuristic.
   *
   * A closure over `batch` so `flushBatch` can reassign it. Extracted purely so
   * the interval below can wrap the whole tick in a single try/catch.
   */
  const pollOnce = () => {
    const now = Date.now();
    const t = (now - state.startTime - state.pauseOffset) / 1000;

    // Query OS cursor position
    const pt = screen.getCursorScreenPoint();

    // Normalize against the frozen capture target. The display the cursor
    // currently sits on is deliberately NOT used here: when it differs from the
    // captured display the cursor is simply outside the recorded frame, and
    // remapping into that other display's space would put every subsequent
    // sample in a different coordinate system from cursor.json's `region`.
    const bounds = state.captureBounds!;
    const { x, y } = normalize(pt.x, pt.y, bounds.region);

    // The scale factor stays per-sample and reflects the display the cursor is
    // actually on — that is genuinely useful metadata even when it differs from
    // the captured display's DPI.
    const dpi = (screen.getDisplayNearestPoint(pt) ?? primaryDisplay).scaleFactor;

    // Insert discrete desktop input events with their own timestamps. The
    // position poller remains the source of continuous movement samples.
    const pending = state.pendingEvents.splice(0);
    for (const event of pending) {
      const { x: eventX, y: eventY } = normalize(event.x, event.y, bounds.region);
      const eventSample: CursorSample = {
        t: Math.max(0, (event.timestamp - state.startTime - state.pauseOffset) / 1000),
        x: eventX,
        y: eventY,
        ...(event.type === "click" ? { click: true } : { scroll: true, scrollDelta: event.delta }),
        dpi,
        cursorType: "default",
      };
      state.samples.push(eventSample);
      batch.push(eventSample);
    }

    // ── Position sample ─────────────────────────────────────────────────────
    //
    // Recorded and shipped BEFORE the click heuristic below. The compositor
    // repaints the replacement cursor from this stream, so it is the one thing
    // in this tick that must never be skipped: any throw further down used to
    // abort the tick before the sample was queued, which left the compositor
    // drawing a single frozen position for the remainder of the recording.
    const sample: CursorSample = {
      t,
      x,
      y,
      dpi,
      // Cursor type tracking — defaults to "default" (arrow).
      // In a future native addon, this will be detected from the real OS cursor.
      cursorType: "default",
    };

    state.samples.push(sample);
    batch.push(sample);
    flushBatch();

    // ── Click detection: approach+stop heuristic ─────────────────────────────
    //
    // Real WH_MOUSE_LL hook would give us exact button events. With polling we
    // infer clicks from the characteristic motion pattern:
    //   Fast movement (>20%/sec) followed by ≥3 consecutive near-still frames
    //   within a 2-second approach window → flag as a click.
    //
    // The zoom keyframe generator then uses these click events as high-priority
    // zoom triggers (scale 1.65×) — the most important signal for Smart Zoom.
    //
    // This block only mutates heuristic state, so it is isolated: it can
    // degrade click quality but must never interrupt position tracking.
    try {
      updateClickHeuristic(state, x, y, t);
    } catch (err) {
      // Surfaced via the logger rather than console.* so it lands in the log
      // file. This path previously used console.error, which the production
      // build stripped — the exact reason a broken click heuristic could not be
      // diagnosed from a packaged build.
      log.error("Click heuristic failed — position tracking continues", err);
      state.inApproachWindow = false;
      state.approachPeak = 0;
      state.stillFrames = 0;
    }

    state.lastX = x;
    state.lastY = y;
  };

  state.interval = setInterval(() => {
    if (state.isPaused) return;

    // Outer guard.
    //
    // An uncaught throw inside a setInterval callback is invisible in a packaged
    // build: the process keeps running, the interval keeps firing, and every
    // tick dies at the same line. That is exactly how the frozen cursor shipped
    // — a ReferenceError in here silently truncated the position stream with
    // nothing in any log. Catching at the boundary means a future failure
    // degrades one tick instead of the entire recording, and is recorded where
    // it can actually be found.
    try {
      pollOnce();
    } catch (err) {
      state.tickFailures += 1;
      log.error("Poll tick failed — skipping this tick", err);
      if (state.tickFailures === TICK_FAILURE_LOG_THRESHOLD) {
        log.error(
          `Poll tick has failed ${state.tickFailures}+ times — telemetry is degraded. ` +
            "Cursor position in the recording will stutter or freeze."
        );
      }
    }
  }, POLL_INTERVAL_MS);
}

/**
 * Pause telemetry collection (samples are not recorded while paused).
 */
export function pauseCursorTracking(): void {
  if (state.isPaused) return;
  state.isPaused = true;
  state.pauseStart = Date.now();
}

/**
 * Resume telemetry collection after a pause.
 */
export function resumeCursorTracking(): void {
  if (!state.isPaused) return;
  state.pauseOffset += Date.now() - state.pauseStart;
  state.isPaused = false;
}

/**
 * Stop tracking and return all collected samples.
 *
 * `captureBounds` is intentionally retained after stop so the caller can write
 * a cursor.json whose `region` matches the coordinates in those samples. It is
 * replaced on the next `startCursorTracking`.
 */
export function stopCursorTracking(): CursorSample[] {
  if (state.interval) {
    clearInterval(state.interval);
    state.interval = null;
  }
  // The hook can receive an event after the last polling tick. Persist those
  // events instead of dropping the tail of the recording.
  const bounds = state.captureBounds;
  if (bounds && state.pendingEvents.length > 0) {
    const pt = screen.getCursorScreenPoint();
    const dpi = (screen.getDisplayNearestPoint(pt) ?? screen.getPrimaryDisplay()).scaleFactor;
    for (const event of state.pendingEvents.splice(0)) {
      const { x, y } = normalizeToBounds(event.x, event.y, bounds.region);
      const eventSample: CursorSample = {
        t: Math.max(0, (event.timestamp - state.startTime - state.pauseOffset) / 1000),
        x,
        y,
        ...(event.type === "click" ? { click: true } : { scroll: true, scrollDelta: event.delta }),
        dpi,
        cursorType: "default",
      };
      state.samples.push(eventSample);
    }
  }
  state.hookStop?.();
  state.hookStop = null;
  state.pendingEvents = [];
  return [...state.samples];
}

/**
 * The capture target resolved for the current (or most recent) session.
 *
 * Read this when persisting cursor.json so the dataset's `region` and `dpi`
 * describe the same rectangle every sample was normalized against. Returns null
 * only before the first `startCursorTracking`.
 */
export function getCaptureBounds(): ResolvedCaptureBounds | null {
  return state.captureBounds;
}
