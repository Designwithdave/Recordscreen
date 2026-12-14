/**
 * Cursor Tracker Service — Electron main process
 *
 * Polls the OS cursor position using Electron's `screen.getCursorScreenPoint()`
 * at 60Hz and emits batched telemetry to the renderer.
 *
 * ── Timeline ───────────────────────────────────────────────────────────────
 * Sample timestamps come from `performance.now()`, not `Date.now()`.
 *
 * `t` is a *duration*, so it must be measured with a clock that cannot jump.
 * `Date.now()` is wall-clock: an NTP correction, a daylight-saving change, or a
 * user setting the clock by hand moves it mid-recording. A backward step makes
 * `t` decrease, and since the downstream `normalizeTimestamps` sorts by `t`,
 * the samples recorded before the jump are reordered to the front — a recorded
 * cursor path that is scrambled but still perfectly valid, so nothing reports
 * it. `performance.now()` is monotonic and immune to all of that, and carries
 * sub-millisecond resolution that `Date.now()`'s whole-millisecond clock cannot.
 *
 * Input events arrive stamped in wall-clock milliseconds (from the OS hook), so
 * `eventToSessionSeconds` maps them onto the monotonic timeline through a single
 * epoch anchor captured at session start, then clamps the result into the
 * session window.
 *
 * ── Ordering guarantee ─────────────────────────────────────────────────────
 * `nextTimestamp` enforces strictly increasing `t`. This is load-bearing, not
 * tidiness: `normalizeTimestamps` in cursorPreprocessor.ts *drops* any sample
 * whose `t` is not greater than its predecessor. Two clicks landing in the same
 * whole millisecond — which integer-millisecond hardware timestamps make likely
 * for a fast double-click — would produce two samples with equal `t`, and one of
 * them would be silently deleted from the dataset. Nudging duplicates forward by
 * a microsecond preserves both, at a cost far below the precision anything
 * downstream cares about.
 *
 * Click Detection:
 *   Clicks and scrolls arrive as real hardware events from `cursorInputEvents.ts`,
 *   which prefers the native uIOhook hook (all platforms) and falls back to the
 *   Windows WH_MOUSE_LL child. There is no motion heuristic: an earlier
 *   approach+stop heuristic ran on every poll tick and could not record a click
 *   even when every one of its thresholds matched, so it produced no events
 *   while costing a velocity computation per tick.
 *
 * Sample shape — `visible` and `interactionType`:
 *   `interactionType` restates what `click`/`scroll` already encode, so that a
 *   consumer can branch on one field instead of three. `visible` is new
 *   information: it is false when the OS cursor has left the frozen capture
 *   rectangle, which on a multi-monitor setup is the common case of reaching for
 *   a second screen. Previously those samples were silently clamped to the frame
 *   edge, so a recording contained a run of fake positions pinned to the border
 *   that replay drew as the cursor sliding along it.
 *
 *   `visible` deliberately does NOT claim to be the OS cursor-visibility flag.
 *   See `isPointInsideBounds` for why that is not obtainable portably and is not
 *   faked. Both fields are optional and additive: datasets recorded before them
 *   have neither, and every reader must tolerate their absence.
 *
 * Architecture Rule:
 *   Electron records. Tempo Lab edits.
 *   Cursor telemetry (including clicks) drives zoom session generation.
 *   Browser fallback does NOT own Smart Zoom.
 */

import { screen, BrowserWindow } from "electron";
import type { CursorSample } from "../../shared/types";
import { startCursorInputEvents, type CursorInputEvent } from "./cursorInputEvents";
import {
  RECORDED_CURSOR_TYPES,
  startWindowsCursorTypeTracking,
  type RecordedCursorType,
} from "./windowsCursorTypeTracker";
import { createLogger } from "./logger";

const log = createLogger("cursor-tracker");

// ---------------------------------------------------------------------------
// Cadence
// ---------------------------------------------------------------------------

/**
 * OS cursor poll rate, in Hz.
 *
 * 120Hz captures fast cursor movement more faithfully on high-refresh displays.
 * Monotonic sample timestamps let replay interpolate at the video frame rate
 * without changing how quickly the original pointer moved.
 */
const POLL_HZ = 120;

export const POLL_INTERVAL_MS = Math.round(1000 / POLL_HZ);

/**
 * Samples accumulated before a batch is pushed over IPC. At 120Hz polling a
 * batch size of 2 yields ~60 messages/sec: frequent enough that the overlay
 * never lags a visible frame, sparse enough to keep IPC traffic off the
 * renderer's critical path.
 */
const BATCH_SIZE = 2;

/** Consecutive failed ticks before the tracker escalates its warning once. */
const TICK_FAILURE_LOG_THRESHOLD = 10;

// ---------------------------------------------------------------------------
// Timeline
// ---------------------------------------------------------------------------

/**
 * Gap inserted when a candidate timestamp would tie or precede the previous one.
 *
 * One microsecond. Large enough to be a distinct `t` under float64 arithmetic,
 * small enough that it cannot move a click by a frame or change any downstream
 * comparison meaningfully.
 */
const TIMESTAMP_NUDGE_SECONDS = 1e-6;

/**
 * The monotonic clock every session timestamp is measured against.
 *
 * `performance.now()` exists as a global in Node 16+ and in the Electron main
 * process. It is monotonic: it does not track the system clock, so NTP steps,
 * daylight-saving changes and manual clock adjustments cannot move it.
 */
function monotonicNowMs(): number {
  return performance.now();
}

/**
 * Session-relative seconds for a position sample, excluding paused time.
 *
 * Pure so the timeline can be tested without driving timers.
 */
export function elapsedToSeconds(elapsedMs: number, pausedMs: number): number {
  return Math.max(0, elapsedMs - pausedMs) / 1000;
}

/**
 * Place a wall-clock-stamped input event onto the monotonic session timeline.
 *
 * The event's own timestamp is epoch milliseconds from the OS hook, which is
 * not the clock the timeline is measured against. The difference against the
 * anchor captured at session start converts one to the other.
 *
 * The result is clamped into `[0, elapsedNowSec]` because that conversion is the
 * one place a wall-clock jump can still leak in: if the clock steps backwards
 * mid-session, `eventEpochMs - epochAnchorMs` goes negative. Clamping pins such
 * an event to the start of the session rather than letting it reorder the
 * recorded path, which is the failure this whole module moved off `Date.now()`
 * to avoid.
 */
export function eventToSessionSeconds(params: {
  eventEpochMs: number;
  epochAnchorMs: number;
  pausedMs: number;
  elapsedNowSec: number;
}): number {
  const raw = (params.eventEpochMs - params.epochAnchorMs - params.pausedMs) / 1000;
  if (!Number.isFinite(raw)) return params.elapsedNowSec;
  return Math.max(0, Math.min(params.elapsedNowSec, raw));
}

/**
 * Guarantee a strictly increasing timestamp.
 *
 * `previous` is the last `t` emitted this session (`-1` before any sample).
 * Returns `candidate` when it is already later, otherwise nudges it just past
 * `previous`. Never moves a timestamp backwards, so the recorded order and the
 * sample array's order cannot disagree.
 */
export function nextTimestamp(previous: number, candidate: number): number {
  if (!Number.isFinite(candidate)) return previous < 0 ? 0 : previous;
  if (previous < 0 || candidate > previous) return Math.max(0, candidate);
  return previous + TIMESTAMP_NUDGE_SECONDS;
}

// ---------------------------------------------------------------------------
// Sample store
// ---------------------------------------------------------------------------

/**
 * Initial position capacity, in samples — one minute at 60Hz.
 *
 * Doubles from here. Sized so the common case (a short recording) never
 * reallocates, while a long one reaches its final capacity after a handful of
 * growth steps rather than thousands of array copies.
 */
export const INITIAL_POSITION_CAPACITY = 3600;

/**
 * Position samples in columnar typed arrays rather than as objects.
 *
 * ── Why ────────────────────────────────────────────────────────────────────
 * A position sample is four numbers. As a JS object it costs roughly 90–100
 * bytes once V8's shape, property slots and the backing array slot are counted
 * — about 20MB for a one-hour recording at 60Hz, 60MB for three hours, all of
 * it live for the entire session and all of it collected afterwards for the
 * single purpose of being serialized.
 *
 * As four parallel `Float64Array`s the same sample costs 32 bytes: ~6.9MB per
 * hour, a ~3x reduction, with no per-sample object for the GC to trace and no
 * allocation churn across 216,000 appends. Since the samples are only ever read
 * in order and only ever serialized, there is nothing an object buys here.
 *
 * `Float64` rather than `Float32` for every column, including the 0–100
 * coordinates: `Float32` would save a further 12 bytes per sample but round
 * coordinates to ~7 significant digits. Given that the JSON this produces is
 * compared against exact values in tests and re-read by the replay compositor,
 * spending 2.6MB per hour to remove an entire class of rounding surprise is the
 * better trade.
 *
 * Discrete input events are *not* stored here. They are rare (a few per minute)
 * and carry optional fields, so they stay as objects in `eventSamples`.
 */
interface PositionColumns {
  /** Seconds from recording start. */
  t: Float64Array;
  /** X as [0–100]% of the capture region. */
  x: Float64Array;
  /** Y as [0–100]% of the capture region. */
  y: Float64Array;
  /** Scale factor of the display the cursor was on. */
  dpi: Float64Array;
  /**
   * 1 when the cursor was over the captured frame, 0 when it had left it.
   *
   * `Uint8Array` rather than another `Float64Array`: this is a flag, and 8 bytes
   * per sample to store a bit is 1.7MB per hour of recording spent on precision
   * the value cannot have.
   */
  visible: Uint8Array;
  /** Index into RECORDED_CURSOR_TYPES for the active Windows cursor role. */
  cursorType: Uint8Array;
  /** Number of samples written; the arrays may be longer than this. */
  length: number;
}

function createPositionColumns(capacity: number): PositionColumns {
  return {
    t: new Float64Array(capacity),
    x: new Float64Array(capacity),
    y: new Float64Array(capacity),
    dpi: new Float64Array(capacity),
    visible: new Uint8Array(capacity),
    cursorType: new Uint8Array(capacity),
    length: 0,
  };
}

/** Bytes retained by the position store, for the stop-time diagnostic. */
function positionStoreBytes(p: PositionColumns): number {
  return (
    p.t.byteLength +
    p.x.byteLength +
    p.y.byteLength +
    p.dpi.byteLength +
    p.visible.byteLength +
    p.cursorType.byteLength
  );
}

/**
 * Append one position sample, growing the columns when full.
 *
 * Doubling keeps total copy work amortized O(n): a three-hour recording grows
 * about eleven times, copying less than twice the final size in total.
 */
function appendPositionSample(
  p: PositionColumns,
  t: number,
  x: number,
  y: number,
  dpi: number,
  visible: boolean,
  cursorType: RecordedCursorType,
): void {
  if (p.length === p.t.length) {
    const grown = createPositionColumns(p.t.length * 2);
    grown.t.set(p.t);
    grown.x.set(p.x);
    grown.y.set(p.y);
    grown.dpi.set(p.dpi);
    grown.visible.set(p.visible);
    grown.cursorType.set(p.cursorType);
    grown.length = p.length;
    Object.assign(p, grown);
  }

  const i = p.length;
  p.t[i] = t;
  p.x[i] = x;
  p.y[i] = y;
  p.dpi[i] = dpi;
  p.visible[i] = visible ? 1 : 0;
  const cursorTypeIndex = RECORDED_CURSOR_TYPES.indexOf(cursorType);
  p.cursorType[i] = cursorTypeIndex < 0 ? 0 : cursorTypeIndex;
  p.length = i + 1;
}

/**
 * Rehydrate one stored position into the object shape consumers expect.
 *
 * `visible: true` and `interactionType: "move"` are left off rather than
 * written: they are the overwhelmingly common case, and at 60Hz an explicit
 * `"visible":true,"interactionType":"move"` on every sample roughly doubles the
 * size of cursor.json to say nothing. Absence means visible-and-moving, which is
 * what every reader already assumes.
 */
function positionSampleAt(p: PositionColumns, i: number): CursorSample {
  const hidden = p.visible[i] === 0;
  return {
    t: p.t[i],
    x: p.x[i],
    y: p.y[i],
    dpi: p.dpi[i],
    ...(hidden
      ? // A cursor outside the captured frame still has to be recorded, or the
        // path would have a hole in it and interpolation would bridge the gap
        // with a straight line across the frame. x/y are the clamped edge and
        // carry no positional meaning, hence visible: false.
        { visible: false, interactionType: "none" as const }
      : { interactionType: "move" as const }),
    cursorType: RECORDED_CURSOR_TYPES[p.cursorType[i]] ?? "default",
  };
}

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
 * Is a raw OS point inside the capture rectangle?
 *
 * This is what `visible` on a sample means. It is a geometric comparison against
 * the frozen capture bounds, which costs nothing beyond the arithmetic already
 * being done to normalize the point — no extra syscall, no native helper.
 *
 * Deliberately *not* the OS "is the pointer hidden" flag. Reporting that would
 * need `GetCursorInfo` on Windows, a private CoreGraphics path on macOS, and on
 * Linux there is no portable API at all; the only cross-platform route is a
 * native helper, which is a dependency and a per-platform code path for a
 * signal that changes almost never mid-recording. The tracker records what it
 * can know for certain and leaves the rest absent, so a reader can tell the
 * difference between "the cursor was over the frame" and "we were never able to
 * tell".
 *
 * Half-open on the far edge (`<`), matching how a pixel-indexed frame treats its
 * own width and height: a cursor exactly on the right border of a 1920-wide
 * capture is at x=100% and belongs to the neighbouring display, not this one.
 *
 * A degenerate zero-area rectangle contains nothing. `isUsableRect` rejects that
 * upstream, so this cannot be reached with a real session's bounds; returning
 * `false` keeps it from reporting a point as visible inside a rectangle of zero
 * size.
 */
export function isPointInsideBounds(
  px: number,
  py: number,
  bounds: { x: number; y: number; width: number; height: number },
): boolean {
  if (!(bounds.width > 0 && bounds.height > 0)) return false;
  if (!Number.isFinite(px) || !Number.isFinite(py)) return false;
  return px >= bounds.x && px < bounds.x + bounds.width && py >= bounds.y && py < bounds.y + bounds.height;
}

/**
 * Turn a discrete input event into a persistable sample.
 *
 * Shared by the poll tick and by `stopCursorTracking`, which both fold pending
 * events into the sample store. They were duplicated, and when `button` was added
 * to the native path there were two places to remember to add it — the shape a
 * click takes in cursor.json must not depend on which of the two drained the
 * queue.
 *
 * `button` is spread conditionally: the native path always supplies it, the
 * Windows fallback cannot, and emitting `button: undefined` would write an
 * explicit key into the dataset that no consumer asked for.
 *
 * `dpi` is resolved from the event's own coordinates rather than taken from the
 * poll tick. On a multi-monitor setup the cursor can move onto a display with a
 * different scale factor and click there between two ticks, in which case the
 * tick's DPI describes the wrong monitor. One extra `getDisplayNearestPoint`
 * call per click is a rounding error next to getting the metadata wrong.
 */
function buildEventSample(
  event: CursorInputEvent,
  bounds: { x: number; y: number; width: number; height: number },
  fallbackDpi: number,
): CursorSample {
  const { x, y } = normalizeToBounds(event.x, event.y, bounds);
  const dpi = screen.getDisplayNearestPoint({ x: event.x, y: event.y })?.scaleFactor ?? fallbackDpi;
  const visible = isPointInsideBounds(event.x, event.y, bounds);

  const seconds = eventToSessionSeconds({
    eventEpochMs: event.timestamp,
    epochAnchorMs: state.epochStartMs,
    pausedMs: state.pausedMs,
    elapsedNowSec: currentElapsedSeconds(),
  });

  return {
    t: nextTimestamp(state.lastTimestamp, seconds),
    x,
    y,
    ...(event.type === "click"
      ? { click: true, ...(event.button !== undefined ? { button: event.button } : {}) }
      : { scroll: true, scrollDelta: event.delta ?? 0 }),
    dpi,
    // Always written, unlike on position samples: this is the one place the
    // event type is known rather than inferred, and consumers that branch on
    // `click`/`scroll` should not have to also handle the flag being absent.
    interactionType: event.type,
    ...(visible ? {} : { visible: false }),
    cursorType: state.cursorType,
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

function matchDisplayByBounds(region: { x: number; y: number; width: number; height: number }): Electron.Display | null {
  const matches = screen.getAllDisplays().filter((display) =>
    display.bounds.x === region.x &&
    display.bounds.y === region.y &&
    display.bounds.width === region.width &&
    display.bounds.height === region.height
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
  const exactDisplay = matchDisplayByBounds(region);
  if (exactDisplay) {
    return {
      region: { ...exactDisplay.bounds },
      displayId: exactDisplay.id,
      scaleFactor: exactDisplay.scaleFactor,
      isRegion: false,
    };
  }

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
  /**
   * Wall-clock anchor for converting input-event timestamps onto the monotonic
   * timeline. Captured once, alongside `monoStartMs`.
   */
  epochStartMs: number;
  /** Monotonic anchor. Every position sample's `t` is measured from here. */
  monoStartMs: number;
  /** Total time spent paused, in ms, on the monotonic clock. */
  pausedMs: number;
  /** Monotonic reading when the current pause began. */
  pauseStartMonoMs: number;
  isPaused: boolean;
  /** Position samples, columnar. See PositionColumns. */
  positions: PositionColumns;
  /** Discrete input events — rare, so kept as objects. */
  eventSamples: CursorSample[];
  /** Frozen capture target for this session — the only normalization reference. */
  captureBounds: ResolvedCaptureBounds | null;
  pendingEvents: CursorInputEvent[];
  hookStop: (() => void) | null;
  /** Last `t` emitted, so timestamps stay strictly increasing. See nextTimestamp. */
  lastTimestamp: number;
  /** Samples queued for the renderer but not yet flushed. */
  batch: CursorSample[];
  /** Window that receives `telemetry:batch`, or null once it is gone. */
  batchTarget: BrowserWindow | null;
  /** Consecutive ticks that threw, for the escalation warning. */
  tickFailures: number;
  /** Latest semantic cursor state reported by the Windows shape sampler. */
  cursorType: RecordedCursorType;
  stopCursorTypeTracking: (() => void) | null;
  cursorTypeGeneration: number;
}

const state: TrackerState = {
  interval: null,
  epochStartMs: 0,
  monoStartMs: 0,
  pausedMs: 0,
  pauseStartMonoMs: 0,
  isPaused: false,
  positions: createPositionColumns(INITIAL_POSITION_CAPACITY),
  eventSamples: [],
  captureBounds: null,
  pendingEvents: [],
  hookStop: null,
  lastTimestamp: -1,
  batch: [],
  batchTarget: null,
  tickFailures: 0,
  cursorType: "default",
  stopCursorTypeTracking: null,
  cursorTypeGeneration: 0,
};

/**
 * Reassemble every recorded sample in chronological order.
 *
 * Positions and events are stored separately, so emission order is recovered by
 * merging the two sequences on `t`. That merge is exact rather than approximate:
 * `nextTimestamp` guarantees every emitted timestamp is strictly greater than
 * the one before it, which makes both sequences individually increasing *and*
 * means no two samples can share a `t` — so the merge has no ties to break and
 * reproduces the original emission order precisely.
 *
 * Single pass into a pre-sized array: no intermediate array is built and then
 * copied, which matters when the result is a few hundred thousand elements.
 */
function collectAllSamples(): CursorSample[] {
  const positions = state.positions;
  const events = state.eventSamples;
  const out: CursorSample[] = new Array(positions.length + events.length);

  let i = 0;
  let j = 0;
  let k = 0;

  while (i < positions.length && j < events.length) {
    if (events[j].t < positions.t[i]) {
      out[k++] = events[j++];
    } else {
      out[k++] = positionSampleAt(positions, i++);
    }
  }
  while (i < positions.length) out[k++] = positionSampleAt(positions, i++);
  while (j < events.length) out[k++] = events[j++];

  return out;
}

/**
 * Elapsed session seconds right now, excluding paused time.
 *
 * Read through this rather than `performance.now()` arithmetic at each call
 * site so the "minus paused time" rule is applied in exactly one place.
 */
function currentElapsedSeconds(): number {
  return elapsedToSeconds(monotonicNowMs() - state.monoStartMs, state.pausedMs);
}

/**
 * Ship queued samples to the renderer.
 *
 * Held at module scope rather than closed over `startCursorTracking` because
 * `stopCursorTracking` has to flush the trailing partial batch, and it runs long
 * after the closure that owned `batch` would otherwise have been unreachable.
 *
 * `force` sends whatever is queued regardless of BATCH_SIZE, which is what the
 * final flush needs. A window that has been destroyed drops the batch silently:
 * one lost final frame is not worth throwing over, and the samples are in the
 * store for persistence regardless.
 */
function flushBatch(force = false): void {
  if (state.batch.length === 0) return;
  if (!force && state.batch.length < BATCH_SIZE) return;

  const payload = state.batch;
  state.batch = [];

  try {
    if (state.batchTarget && !state.batchTarget.isDestroyed()) {
      state.batchTarget.webContents.send("telemetry:batch", payload);
    }
  } catch (err) {
    log.debug("Batch send failed — renderer will resume on the next batch", err);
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
 * Clicks and scrolls are real hardware events from `cursorInputEvents.ts`:
 * the native uIOhook hook where available (all platforms, with the button that
 * was pressed and a hardware timestamp), otherwise the Windows WH_MOUSE_LL child.
 * When neither is available the recording still captures position — only the
 * discrete events are missing.
 */
export function startCursorTracking(
  mainWindow: BrowserWindow | null,
  captureRegion: { x: number; y: number; width: number; height: number } | null = null,
  timelineStartTimeMs = Date.now(),
): void {
  if (state.interval) clearInterval(state.interval);
  state.hookStop?.();
  state.hookStop = null;
  // Reset all state
  // Fresh columns rather than clearing the old ones: the previous session's
  // buffers are released here, so a long recording is not held alive by the
  // next start call, and the new session begins from the small initial capacity
  // instead of inheriting a large one.
  state.positions = createPositionColumns(INITIAL_POSITION_CAPACITY);
  state.eventSamples = [];
  // Both anchors are captured together so input events can be converted from
  // wall-clock to the monotonic timeline with a single subtraction.
  state.epochStartMs = timelineStartTimeMs;
  // The IPC that starts telemetry arrives shortly after MediaRecorder.start().
  // Back-date the monotonic anchor by that IPC delay so the first cursor sample
  // shares the video timeline instead of appearing late in review.
  const elapsedBeforeTrackerStartMs = Math.max(0, Date.now() - timelineStartTimeMs);
  state.monoStartMs = monotonicNowMs() - elapsedBeforeTrackerStartMs;
  state.pausedMs = 0;
  state.pauseStartMonoMs = 0;
  state.isPaused = false;
  state.captureBounds = resolveCaptureBounds(captureRegion);
  state.cursorType = "default";
  const cursorTypeGeneration = ++state.cursorTypeGeneration;
  state.stopCursorTypeTracking = startWindowsCursorTypeTracking((cursorType) => {
    if (state.cursorTypeGeneration === cursorTypeGeneration) {
      state.cursorType = cursorType;
    }
  });
  state.pendingEvents = [];
  state.lastTimestamp = -1;
  state.batch = [];
  state.batchTarget = mainWindow;
  state.tickFailures = 0;

  log.debug(
    "Tracking started",
    `${JSON.stringify(state.captureBounds)} | polling at ${POLL_HZ}Hz`
  );

  const primaryDisplay = screen.getPrimaryDisplay();

  const normalize = normalizeToBounds;

  // Discrete input. The subscription reports which backend it actually got, so a
  // session that silently loses its clicks is visible in the log rather than
  // only discoverable by inspecting cursor.json afterwards.
  const inputSubscription = startCursorInputEvents((event) => {
    if (state.isPaused) return;
    // The low-level hook supplies precise event type/timing, but its point can
    // use a different DPI coordinate space from Electron's screen poller (the
    // Windows PowerShell fallback is especially prone to this). Keep one
    // position authority for both the cursor path and click/scroll markers.
    const point = screen.getCursorScreenPoint();
    state.pendingEvents.push({ ...event, x: point.x, y: point.y });
  });
  state.hookStop = inputSubscription.stop;

  if (inputSubscription.source !== "uiohook") {
    log.warn("Cursor input degraded — clicks may be missing from this recording", {
      source: inputSubscription.source,
      impact:
        inputSubscription.source === "windows-hook"
          ? "working, but without button identity"
          : "no discrete input source; position tracking unaffected",
    });
  }

  /**
   * One poll tick: sample the OS cursor, fold in pending input events, queue and
   * ship the position sample.
   *
   * Extracted so the interval below can wrap the whole tick in a single
   * try/catch — an uncaught throw inside a `setInterval` callback leaves the
   * interval alive while every tick dies at the same line.
   */
  const pollOnce = () => {
    const elapsedSec = currentElapsedSeconds();

    // Query OS cursor position
    const pt = screen.getCursorScreenPoint();

    // Normalize against the frozen capture target. The display the cursor
    // currently sits on is deliberately NOT used here: when it differs from the
    // captured display the cursor is simply outside the recorded frame, and
    // remapping into that other display's space would put every subsequent
    // sample in a different coordinate system from cursor.json's `region`.
    const bounds = state.captureBounds!;
    const { x, y } = normalizeToBounds(pt.x, pt.y, bounds.region);

    // Whether the cursor is actually over the recorded frame. Recorded either
    // way: dropping off-frame samples would leave a hole in the path that the
    // spline would bridge with a straight line across the frame, which reads as
    // a teleport rather than as the cursor having left.
    const visible = isPointInsideBounds(pt.x, pt.y, bounds.region);

    // The scale factor stays per-sample and reflects the display the cursor is
    // actually on — that is genuinely useful metadata even when it differs from
    // the captured display's DPI.
    const dpi = (screen.getDisplayNearestPoint(pt) ?? primaryDisplay).scaleFactor;

    // Insert discrete desktop input events with their own timestamps. The
    // position poller remains the source of continuous movement samples.
    //
    // Events are emitted before the position sample so a click keeps its true
    // ordering relative to the movement around it; `nextTimestamp` keeps that
    // ordering strictly increasing even when the event and the tick land in the
    // same millisecond.
    const pending = state.pendingEvents.splice(0);
    for (const event of pending) {
      const eventSample = buildEventSample(event, bounds.region, dpi);
      state.lastTimestamp = eventSample.t;
      state.eventSamples.push(eventSample);
      state.batch.push(eventSample);
    }

    // ── Position sample ─────────────────────────────────────────────────────
    //
    // Recorded and shipped BEFORE anything else in this tick. The compositor
    // repaints the replacement cursor from this stream, so it is the one thing
    // that must never be skipped: any throw further down used to abort the tick
    // before the sample was queued, which left the compositor drawing a single
    // frozen position for the remainder of the recording.
    const sample: CursorSample = {
      t: nextTimestamp(state.lastTimestamp, elapsedSec),
      x,
      y,
      dpi,
      ...(visible ? {} : { visible: false, interactionType: "none" as const }),
      cursorType: state.cursorType,
    };

    state.lastTimestamp = sample.t;
    appendPositionSample(state.positions, sample.t, x, y, dpi, visible, state.cursorType);
    state.batch.push(sample);
    flushBatch();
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
  state.pauseStartMonoMs = monotonicNowMs();
}

/**
 * Resume telemetry collection after a pause.
 */
export function resumeCursorTracking(): void {
  if (!state.isPaused) return;
  // Measured on the monotonic clock, so a system clock change during the pause
  // cannot inflate or invert the amount of time dropped from the timeline.
  state.pausedMs += monotonicNowMs() - state.pauseStartMonoMs;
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
  state.cursorTypeGeneration += 1;
  state.stopCursorTypeTracking?.();
  state.stopCursorTypeTracking = null;

  // Flush any partial batch before the samples are read back.
  //
  // Batches are emitted once they reach BATCH_SIZE, so an odd final sample would
  // otherwise sit in the closure, never reach the renderer, and be invisible —
  // the live cursor would freeze on its second-to-last position for the last
  // frame of the recording. Flushing here also means the persisted samples and
  // the live stream the compositor saw describe the same path.
  flushBatch(true);

  // The input source can deliver an event after the last polling tick. Persist
  // those events instead of dropping the tail of the recording.
  const bounds = state.captureBounds;
  if (bounds && state.pendingEvents.length > 0) {
    const pt = screen.getCursorScreenPoint();
    const dpi = (screen.getDisplayNearestPoint(pt) ?? screen.getPrimaryDisplay()).scaleFactor;
    for (const event of state.pendingEvents.splice(0)) {
      const tailSample = buildEventSample(event, bounds.region, dpi);
      state.lastTimestamp = tailSample.t;
      state.eventSamples.push(tailSample);
    }
  }
  state.hookStop?.();
  state.hookStop = null;
  state.pendingEvents = [];

  log.debug("Cursor tracking stopped", {
    samples: state.positions.length + state.eventSamples.length,
    positions: state.positions.length,
    events: state.eventSamples.length,
    // Reported so a long-recording memory problem shows up in the log rather
    // than having to be inferred from the machine running slowly.
    // 32 bytes per position sample.
    retainedKB: Math.round(positionStoreBytes(state.positions) / 1024),
  });

  const samples = collectAllSamples();

  // Release the store now that the caller owns the result. `captureBounds` is
  // deliberately retained (see above); the columns are the largest allocation
  // this module holds and nothing reads them past this point.
  state.positions = createPositionColumns(0);
  state.eventSamples = [];

  return samples;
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
