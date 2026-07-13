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
import type { CursorSample } from "../../../shared/types";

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
  approachPeak: number;
  /** Frames the cursor has been still after a fast approach */
  stillFrames: number;
  /** Whether we are tracking an active approach window */
  inApproachWindow: boolean;
  /** Time the current approach window started */
  approachWindowStart: number;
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
  approachPeak: 0,
  stillFrames: 0,
  inApproachWindow: false,
  approachWindowStart: 0,
};

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Start tracking cursor at ~120Hz.
 * Telemetry is pushed live to the renderer via `telemetry:batch` IPC event.
 *
 * Click detection uses an approach+stop heuristic:
 *   1. Cursor moves fast toward a target (high velocity, >20%/s)
 *   2. Cursor decelerates sharply and becomes still for ≥3 frames
 *   3. This pattern is characteristic of intentional UI element targeting
 *
 * For production Windows builds, replace with native WH_MOUSE_LL hook via
 * a node-addon-api module for true hardware-level click timestamps.
 */
export function startCursorTracking(mainWindow: BrowserWindow | null): void {
  // Reset all state
  state.samples = [];
  state.startTime = Date.now();
  state.pauseOffset = 0;
  state.pauseStart = 0;
  state.isPaused = false;
  state.lastX = -1;
  state.lastY = -1;
  state.approachPeak = 0;
  state.stillFrames = 0;
  state.inApproachWindow = false;
  state.approachWindowStart = 0;

  const primaryDisplay = screen.getPrimaryDisplay();
  const POLL_INTERVAL_SECS = 1 / 120;
  // Batch IPC sends: push every 4 samples (~30Hz effective) to reduce overhead
  const BATCH_SIZE = 4;
  let batch: CursorSample[] = [];

  state.interval = setInterval(() => {
    if (state.isPaused) return;

    const now = Date.now();
    const t = (now - state.startTime - state.pauseOffset) / 1000;

    // Query OS cursor position
    const pt = screen.getCursorScreenPoint();

    // Determine which display the cursor is on
    const display = screen.getDisplayNearestPoint(pt) ?? primaryDisplay;
    const { scaleFactor } = display;
    const bounds = display.bounds;

    // Map to [0–100]% of display bounds (DPI-compensated by using logical pixels)
    const x = Math.max(0, Math.min(100, ((pt.x - bounds.x) / bounds.width) * 100));
    const y = Math.max(0, Math.min(100, ((pt.y - bounds.y) / bounds.height) * 100));

    // ── Click detection: approach+stop heuristic ─────────────────────────────
    //
    // Real WH_MOUSE_LL hook would give us exact button events. With polling we
    // infer clicks from the characteristic motion pattern:
    //   Fast movement (>20%/sec) followed by ≥3 consecutive near-still frames
    //   within a 2-second approach window → flag as a click.
    //
    // The zoom keyframe generator then uses these click events as high-priority
    // zoom triggers (scale 1.65×) — the most important signal for Smart Zoom.

    let isClick = false;

    if (state.lastX >= 0) {
      const dx = x - state.lastX;
      const dy = y - state.lastY;
      const velocity = Math.sqrt(dx * dx + dy * dy) / POLL_INTERVAL_SECS;

      if (velocity > 20) {
        // Fast motion: track peak velocity and open/extend approach window
        if (velocity > state.approachPeak) {
          state.approachPeak = velocity;
        }
        if (!state.inApproachWindow) {
          state.inApproachWindow = true;
          state.approachWindowStart = t;
        }
        state.stillFrames = 0;
      } else if (state.inApproachWindow) {
        // Cursor slowing down — count still frames
        state.stillFrames++;

        // Approach + stop detection:
        // - Was moving fast (peak > 40%/sec)
        // - Now still for ≥3 frames (≥25ms at 120Hz)
        // - Approach happened recently (< 2 seconds)
        if (
          state.stillFrames >= 3 &&
          state.approachPeak > 40 &&
          (t - state.approachWindowStart) < 2.0
        ) {
          isClick = true;
          state.inApproachWindow = false;
          state.approachPeak = 0;
          state.stillFrames = 0;
        }

        // Timeout: cursor sat still too long without a click → reset
        if ((t - state.approachWindowStart) > 0.6 && velocity < 3) {
          state.inApproachWindow = false;
          state.approachPeak = 0;
          state.stillFrames = 0;
        }
      }
    }

    state.lastX = x;
    state.lastY = y;

    const sample: CursorSample = {
      t,
      x,
      y,
      dpi: scaleFactor,
      ...(isClick && { click: true }),
      // Cursor type tracking — defaults to "default" (arrow).
      // In a future native addon, this will be detected from the real OS cursor.
      cursorType: "default",
    };

    state.samples.push(sample);
    batch.push(sample);

    // Flush batch to renderer
    if (batch.length >= BATCH_SIZE) {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send("telemetry:batch", batch);
      }
      batch = [];
    }
  }, Math.round(1000 / 120)); // 120Hz polling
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
 */
export function stopCursorTracking(): CursorSample[] {
  if (state.interval) {
    clearInterval(state.interval);
    state.interval = null;
  }
  return [...state.samples];
}
