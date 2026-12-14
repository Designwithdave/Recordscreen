/**
 * Cursor tracker regression tests.
 *
 * The bug this guards: `cursorTracker.ts` referenced an undeclared identifier
 * (`POLL_INTERVAL_SECS`) inside its 120Hz `setInterval` callback. The
 * `ReferenceError` fired on the second tick — before the position sample was
 * queued and the IPC batch flushed — so exactly one batch was ever delivered
 * and the composited cursor froze on its first position for the rest of the
 * recording.
 *
 * Typechecking now catches an undeclared identifier, but the invariant worth
 * locking down is behavioural: a failure anywhere in the tick must never stop
 * the position stream, and samples must stay in the coordinate space of the
 * frozen capture target rather than whichever display the cursor drifted onto.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// ── Electron surface the tracker touches ──────────────────────────────────
type Rect = { x: number; y: number; width: number; height: number };
type FakeDisplay = { id: number; bounds: Rect; scaleFactor: number };

const PRIMARY: FakeDisplay = {
  id: 1,
  bounds: { x: 0, y: 0, width: 1920, height: 1080 },
  scaleFactor: 1,
};
const SECONDARY: FakeDisplay = {
  id: 2,
  bounds: { x: 1920, y: 0, width: 1280, height: 720 },
  scaleFactor: 1,
};

/** Mutable cursor position the fake `screen.getCursorScreenPoint()` returns. */
let cursorPoint = { x: 0, y: 0 };

/**
 * The callback the tracker handed to `startCursorInputEvents`, captured so tests
 * can inject hardware events. Null while no session is running.
 */
let emitInputEvent: ((event: unknown) => void) | null = null;

/** Push a synthetic hardware event into the running session. */
function pushInputEvent(event: Record<string, unknown>): void {
  if (!emitInputEvent) throw new Error("no active session — call startCursorTracking first");
  emitInputEvent(event);
}

function displayNearestPoint(pt: { x: number; y: number }): FakeDisplay {
  return pt.x >= SECONDARY.bounds.x ? SECONDARY : PRIMARY;
}

vi.mock("electron", () => ({
  screen: {
    getPrimaryDisplay: () => PRIMARY,
    getAllDisplays: () => [PRIMARY, SECONDARY],
    getCursorScreenPoint: () => cursorPoint,
    getDisplayNearestPoint: displayNearestPoint,
    getDisplayMatching: (rect: Rect) =>
      rect.x >= SECONDARY.bounds.x ? SECONDARY : PRIMARY,
  },
}));

// The tracker no longer talks to the Windows hook directly — it goes through
// cursorInputEvents, which owns backend selection (native uIOhook first, the
// Windows WH_MOUSE_LL child as fallback). Mocked at that boundary so these tests
// stay focused on tracking behaviour rather than on which input backend won.
vi.mock("../cursorInputEvents", () => ({
  startCursorInputEvents: (cb: (event: unknown) => void) => {
    emitInputEvent = cb;
    return {
      stop: () => {
        emitInputEvent = null;
      },
      source: "uiohook",
    };
  },
}));

// Imported after the mocks so the tracker binds to the faked `electron`.
import {
  startCursorTracking,
  stopCursorTracking,
  pauseCursorTracking,
  resumeCursorTracking,
  getCaptureBounds,
  resolveCaptureBounds,
  isPointInsideBounds,
  elapsedToSeconds,
  eventToSessionSeconds,
  nextTimestamp,
  INITIAL_POSITION_CAPACITY,
  POLL_INTERVAL_MS,
  type ResolvedCaptureBounds,
} from "../cursorTracker";

// ── Helpers ───────────────────────────────────────────────────────────────

type SentBatch = {
  t: number;
  x: number;
  y: number;
  visible?: boolean;
  click?: boolean;
}[];

/** Minimal stand-in for the BrowserWindow the main process hands the tracker. */
function makeFakeWindow() {
  const batches: SentBatch[] = [];
  return {
    batches,
    isDestroyed: () => false,
    webContents: {
      send: (_channel: string, batch: SentBatch) => {
        batches.push(batch);
      },
    },
  };
}

/** Every (x, y) the tracker actually pushed to the renderer, in order. */
function deliveredPositions(win: ReturnType<typeof makeFakeWindow>) {
  return win.batches.flat().map((s) => ({ x: s.x, y: s.y }));
}

beforeEach(() => {
  vi.useFakeTimers();
  cursorPoint = { x: 0, y: 0 };
});

afterEach(() => {
  stopCursorTracking();
  vi.useRealTimers();
  vi.clearAllMocks();
});

// ── Tests ─────────────────────────────────────────────────────────────────

describe("cursorTracker telemetry stream", () => {
  it("keeps delivering positions long after the first batch", () => {
    const win = makeFakeWindow();
    startCursorTracking(win as never, null);

    // First tick establishes a position; later ticks must continue.
    vi.advanceTimersByTime(100);
    const afterFirst = win.batches.length;
    expect(afterFirst).toBeGreaterThan(0);

    // ~1s of polling at 60Hz. The old bug delivered exactly one batch here.
    vi.advanceTimersByTime(1000);

    expect(win.batches.length).toBeGreaterThan(afterFirst);
    expect(deliveredPositions(win).length).toBeGreaterThan(20);

    // And it is genuinely tracking, not repeating one frozen point.
    cursorPoint = { x: 960, y: 540 };
    vi.advanceTimersByTime(200);
    const last = deliveredPositions(win).at(-1)!;
    expect(last.x).toBeCloseTo(50, 1);
    expect(last.y).toBeCloseTo(50, 1);
  });

  it("stops emitting once the session stops", () => {
    const win = makeFakeWindow();
    startCursorTracking(win as never, null);
    vi.advanceTimersByTime(300);

    // Counted *after* the stop call: stopping flushes one final partial batch,
    // and the invariant under test is that nothing further arrives once the
    // session is over.
    stopCursorTracking();
    const delivered = win.batches.length;
    expect(delivered).toBeGreaterThan(0);

    vi.advanceTimersByTime(1000);

    expect(win.batches.length).toBe(delivered);
  });

  it("emits nothing while paused, then resumes", () => {
    const win = makeFakeWindow();
    startCursorTracking(win as never, null);
    vi.advanceTimersByTime(200);

    pauseCursorTracking();
    const beforePause = win.batches.length;
    cursorPoint = { x: 480, y: 270 };
    vi.advanceTimersByTime(500);
    expect(win.batches.length).toBe(beforePause);

    resumeCursorTracking();
    vi.advanceTimersByTime(200);
    expect(win.batches.length).toBeGreaterThan(beforePause);
  });
});

describe("capture bounds resolution", () => {
  it("defaults to the full primary display when no region is given", () => {
    const resolved: ResolvedCaptureBounds = resolveCaptureBounds(null);
    expect(resolved.region).toEqual({ x: 0, y: 0, width: 1920, height: 1080 });
    expect(resolved.displayId).toBe(PRIMARY.id);
    expect(resolved.isRegion).toBe(false);
  });

  it("adopts the real display origin when a full-display capture reports origin 0", () => {
    // The renderer derives its region from MediaTrackSettings, which carries no
    // screen origin — a secondary display arrives as {0, 0, 1280, 720}.
    const resolved = resolveCaptureBounds({ x: 0, y: 0, width: 1280, height: 720 });
    expect(resolved.region).toEqual(SECONDARY.bounds);
    expect(resolved.displayId).toBe(SECONDARY.id);
  });

  it("keeps an explicit sub-region and inherits its display DPI", () => {
    const resolved = resolveCaptureBounds({ x: 2000, y: 100, width: 640, height: 480 });
    expect(resolved.region).toEqual({ x: 2000, y: 100, width: 640, height: 480 });
    expect(resolved.isRegion).toBe(true);
    expect(resolved.displayId).toBe(SECONDARY.id);
  });

  it("ignores a degenerate zero-area region", () => {
    const resolved = resolveCaptureBounds({ x: 0, y: 0, width: 0, height: 0 });
    expect(resolved.region).toEqual(PRIMARY.bounds);
    expect(resolved.isRegion).toBe(false);
  });
});

describe("multi-monitor coordinate consistency", () => {
  it("normalizes against the frozen capture target, not the cursor's display", () => {
    const win = makeFakeWindow();
    // Capture the primary display only.
    startCursorTracking(win as never, null);

    // Cursor leaves the captured display for the secondary one.
    cursorPoint = { x: 2000, y: 500 };
    vi.advanceTimersByTime(200);

    const bounds = getCaptureBounds()!;
    expect(bounds.region).toEqual(PRIMARY.bounds);

    const last = deliveredPositions(win).at(-1)!;
    // Clamped at the right edge of the PRIMARY display (2000/1920 → >100%), not
    // remapped into the secondary display's space where it would read as ~6%.
    expect(last.x).toBe(100);
    expect(last.y).toBeCloseTo((500 / 1080) * 100, 1);
  });

  it("keeps samples inside the region it reports after the cursor moves monitors", () => {
    const win = makeFakeWindow();
    startCursorTracking(win as never, null);

    cursorPoint = { x: 5000, y: 4000 };
    vi.advanceTimersByTime(300);

    const bounds = getCaptureBounds()!;
    const samples = stopCursorTracking();

    expect(samples.length).toBeGreaterThan(0);
    for (const s of samples) {
      expect(s.x).toBeGreaterThanOrEqual(0);
      expect(s.x).toBeLessThanOrEqual(100);
      expect(s.y).toBeGreaterThanOrEqual(0);
      expect(s.y).toBeLessThanOrEqual(100);
      expect(Number.isFinite(s.x)).toBe(true);
      expect(Number.isFinite(s.y)).toBe(true);
    }
    expect(bounds.region).toEqual(PRIMARY.bounds);
  });
});

// ── Timeline ───────────────────────────────────────────────────────────────

describe("elapsedToSeconds", () => {
  it("converts monotonic elapsed time to seconds", () => {
    expect(elapsedToSeconds(2000, 0)).toBeCloseTo(2, 6);
  });

  it("subtracts paused time so pauses do not inflate the timeline", () => {
    expect(elapsedToSeconds(5000, 2000)).toBeCloseTo(3, 6);
  });

  it("never reports negative time", () => {
    // A pause longer than the elapsed time must not produce a negative `t`,
    // which would sort before the session start.
    expect(elapsedToSeconds(1000, 5000)).toBe(0);
  });
});

describe("eventToSessionSeconds", () => {
  const anchor = 1_700_000_000_000;

  it("places a wall-clock event stamp onto the session timeline", () => {
    const seconds = eventToSessionSeconds({
      eventEpochMs: anchor + 1500,
      epochAnchorMs: anchor,
      pausedMs: 0,
      elapsedNowSec: 2,
    });
    expect(seconds).toBeCloseTo(1.5, 6);
  });

  it("subtracts paused time from the event's own offset", () => {
    const seconds = eventToSessionSeconds({
      eventEpochMs: anchor + 5000,
      epochAnchorMs: anchor,
      pausedMs: 2000,
      elapsedNowSec: 3,
    });
    expect(seconds).toBeCloseTo(3, 6);
  });

  it("clamps an event from before the session to zero", () => {
    // The wall-clock jump this module moved off Date.now() to avoid: a backwards
    // step makes the event's offset negative, and an unclamped value would
    // reorder the recorded path.
    const seconds = eventToSessionSeconds({
      eventEpochMs: anchor - 3_600_000,
      epochAnchorMs: anchor,
      pausedMs: 0,
      elapsedNowSec: 10,
    });
    expect(seconds).toBe(0);
  });

  it("clamps an event from the future to the current elapsed time", () => {
    const seconds = eventToSessionSeconds({
      eventEpochMs: anchor + 60_000,
      epochAnchorMs: anchor,
      pausedMs: 0,
      elapsedNowSec: 4,
    });
    expect(seconds).toBe(4);
  });

  it("falls back to elapsed time when the stamp is not usable", () => {
    for (const bad of [NaN, Infinity, -Infinity]) {
      expect(
        eventToSessionSeconds({
          eventEpochMs: bad,
          epochAnchorMs: anchor,
          pausedMs: 0,
          elapsedNowSec: 7,
        }),
      ).toBe(7);
    }
  });
});

describe("nextTimestamp", () => {
  it("passes a later candidate through unchanged", () => {
    expect(nextTimestamp(1, 2)).toBe(2);
  });

  it("accepts the first timestamp of a session", () => {
    expect(nextTimestamp(-1, 0)).toBe(0);
    expect(nextTimestamp(-1, 1.5)).toBe(1.5);
  });

  it("keeps a duplicate strictly increasing instead of tying", () => {
    // This is the data-loss guard: normalizeTimestamps drops any sample whose
    // `t` is not greater than its predecessor, so two clicks in the same
    // millisecond would otherwise cost one of them from the dataset.
    const nudged = nextTimestamp(1.5, 1.5);
    expect(nudged).toBeGreaterThan(1.5);
  });

  it("never moves a timestamp backwards", () => {
    // An out-of-order or clock-skewed candidate must not rewind the timeline.
    expect(nextTimestamp(2, 1)).toBeGreaterThan(2);
  });

  it("holds position when the candidate is unusable", () => {
    expect(nextTimestamp(3, NaN)).toBe(3);
    expect(nextTimestamp(3, Infinity)).toBe(3);
  });

  it("starts from zero rather than a negative value when unset", () => {
    expect(nextTimestamp(-1, NaN)).toBe(0);
  });
});

// ── Ordering ───────────────────────────────────────────────────────────────

describe("sample ordering", () => {
  it("emits timestamps that strictly increase across a whole session", () => {
    // The invariant the downstream sort-and-dedup depends on: a non-increasing
    // `t` is not reordered, it is deleted.
    const win = makeFakeWindow();
    startCursorTracking(win as never, null);
    vi.advanceTimersByTime(500);

    const samples = stopCursorTracking();
    expect(samples.length).toBeGreaterThan(2);

    for (let i = 1; i < samples.length; i++) {
      expect(samples[i].t).toBeGreaterThan(samples[i - 1].t);
    }
  });

  it("keeps timestamps non-negative and within the session", () => {
    const win = makeFakeWindow();
    startCursorTracking(win as never, null);
    vi.advanceTimersByTime(300);

    for (const s of stopCursorTracking()) {
      expect(s.t).toBeGreaterThanOrEqual(0);
      expect(Number.isFinite(s.t)).toBe(true);
    }
  });

  it("does not advance the timeline while paused", () => {
    const win = makeFakeWindow();
    startCursorTracking(win as never, null);
    vi.advanceTimersByTime(200);

    pauseCursorTracking();
    const beforePause = win.batches.length;
    vi.advanceTimersByTime(2000);
    resumeCursorTracking();
    vi.advanceTimersByTime(100);

    const samples = stopCursorTracking();
    const last = samples[samples.length - 1].t;

    // Two seconds of wall time were skipped, so the timeline must not have
    // jumped by two seconds when tracking resumed.
    expect(last).toBeLessThan(1);
    expect(win.batches.length).toBeGreaterThan(beforePause);
  });
});

// ── Shutdown ───────────────────────────────────────────────────────────────

describe("stopCursorTracking", () => {
  it("delivers every recorded sample, including the final partial batch", () => {
    // Batches normally ship at BATCH_SIZE, so without a forced flush on stop the
    // last odd sample would never reach the renderer and the live cursor would
    // freeze a frame early. Asserted as "nothing recorded is lost" rather than
    // by counting batches, so it does not depend on tick parity.
    const win = makeFakeWindow();
    startCursorTracking(win as never, null);
    vi.advanceTimersByTime(137); // deliberately not a whole number of batches

    const samples = stopCursorTracking();

    expect(samples.length).toBeGreaterThan(0);
    expect(win.batches.flat().length).toBe(samples.length);
  });

  it("returns the samples only once, so a second call cannot duplicate them", () => {
    const win = makeFakeWindow();
    startCursorTracking(win as never, null);
    vi.advanceTimersByTime(200);

    const first = stopCursorTracking();
    const second = stopCursorTracking();

    expect(first.length).toBeGreaterThan(0);
    expect(second).toEqual([]);
  });
});

// ── Long-recording storage ─────────────────────────────────────────────────

describe("columnar position store", () => {
  it("records a long session intact after growing past its initial capacity", () => {
    // Initial capacity is one minute at 60Hz, so crossing it by a few hundred
    // samples is the minimum that exercises the grow-and-copy path. Deliberately
    // not driven much further: each tick is a real poll plus an IPC send, and
    // this suite runs in parallel with the others.
    const win = makeFakeWindow();
    startCursorTracking(win as never, null);

    const TICKS = INITIAL_POSITION_CAPACITY + 250;
    vi.advanceTimersByTime(TICKS * POLL_INTERVAL_MS);

    const samples = stopCursorTracking();

    // Timer granularity means the exact tick count is approximate; what matters
    // is that the store grew and nothing was lost or corrupted.
    expect(samples.length).toBeGreaterThan(INITIAL_POSITION_CAPACITY);
    for (const s of samples) {
      expect(Number.isFinite(s.t)).toBe(true);
      expect(Number.isFinite(s.x)).toBe(true);
      expect(Number.isFinite(s.y)).toBe(true);
      expect(s.x).toBeGreaterThanOrEqual(0);
      expect(s.x).toBeLessThanOrEqual(100);
      expect(s.y).toBeGreaterThanOrEqual(0);
      expect(s.y).toBeLessThanOrEqual(100);
    }
  }, 20_000);

  it("keeps values exact through growth rather than degrading precision", () => {
    // Float64 was chosen over Float32 specifically so coordinates are not
    // rounded. A value that is not representable in Float32 makes that visible.
    const win = makeFakeWindow();
    startCursorTracking(win as never, null);

    cursorPoint = { x: 1234, y: 567 };
    vi.advanceTimersByTime((INITIAL_POSITION_CAPACITY + 100) * POLL_INTERVAL_MS);

    const samples = stopCursorTracking();
    const last = samples[samples.length - 1];
    expect(last.x).toBeCloseTo((1234 / 1920) * 100, 10);
    expect(last.y).toBeCloseTo((567 / 1080) * 100, 10);
  }, 20_000);

  it("does not grow the store while paused", () => {
    const win = makeFakeWindow();
    startCursorTracking(win as never, null);
    vi.advanceTimersByTime(300);

    pauseCursorTracking();
    const before = win.batches.length;
    vi.advanceTimersByTime(5000);
    resumeCursorTracking();
    vi.advanceTimersByTime(50);

    const samples = stopCursorTracking();

    // Five seconds of paused time must not have produced ~300 samples.
    expect(samples.length).toBeLessThan(200);
    expect(win.batches.length).toBeGreaterThan(before);
  });

  it("starts each session from an empty store", () => {
    const win = makeFakeWindow();

    startCursorTracking(win as never, null);
    vi.advanceTimersByTime(500);
    const first = stopCursorTracking();
    expect(first.length).toBeGreaterThan(0);

    // A second session must not inherit the first one's samples or its capacity.
    startCursorTracking(win as never, null);
    vi.advanceTimersByTime(100);
    const second = stopCursorTracking();

    expect(second.length).toBeGreaterThan(0);
    expect(second.length).toBeLessThan(first.length);
    expect(second[0].t).toBeLessThan(1);
  });
});

// ── Capture-region visibility ───────────────────────────────────────────────

describe("isPointInsideBounds", () => {
  const BOUNDS = { x: 0, y: 0, width: 1920, height: 1080 };

  it("accepts points inside the rectangle", () => {
    expect(isPointInsideBounds(0, 0, BOUNDS)).toBe(true);
    expect(isPointInsideBounds(960, 540, BOUNDS)).toBe(true);
    expect(isPointInsideBounds(1919, 1079, BOUNDS)).toBe(true);
  });

  it("includes the near edges and excludes the far edges", () => {
    // Half-open on the far edge: a cursor exactly on the right border of a
    // 1920-wide capture belongs to the neighbouring display, not this one.
    expect(isPointInsideBounds(1920, 540, BOUNDS)).toBe(false);
    expect(isPointInsideBounds(960, 1080, BOUNDS)).toBe(false);
    expect(isPointInsideBounds(960, -1, BOUNDS)).toBe(false);
    expect(isPointInsideBounds(-1, 540, BOUNDS)).toBe(false);
  });

  it("offsets by the bounds origin for a display that does not start at 0,0", () => {
    const secondary = { x: 1920, y: 0, width: 1280, height: 720 };
    expect(isPointInsideBounds(1920, 0, secondary)).toBe(true);
    expect(isPointInsideBounds(3199, 719, secondary)).toBe(true);
    expect(isPointInsideBounds(3200, 719, secondary)).toBe(false);
    expect(isPointInsideBounds(1919, 719, secondary)).toBe(false);
  });

  it("rejects a degenerate zero-area rectangle", () => {
    expect(isPointInsideBounds(0, 0, { x: 0, y: 0, width: 0, height: 0 })).toBe(false);
    expect(isPointInsideBounds(5, 5, { x: 5, y: 5, width: 0, height: 100 })).toBe(false);
  });

  it("rejects non-finite coordinates rather than propagating them", () => {
    for (const bad of [NaN, Infinity, -Infinity]) {
      expect(isPointInsideBounds(bad, 0, BOUNDS)).toBe(false);
      expect(isPointInsideBounds(0, bad, BOUNDS)).toBe(false);
    }
  });
});

describe("sample visibility", () => {
  it("omits `visible` for a cursor over the captured frame", () => {
    // Absent means visible. At 60Hz an explicit "visible":true on every sample
    // roughly doubles cursor.json to say nothing.
    const win = makeFakeWindow();
    startCursorTracking(win as never, null);

    cursorPoint = { x: 960, y: 540 };
    vi.advanceTimersByTime(200);

    const samples = stopCursorTracking();
    expect(samples.length).toBeGreaterThan(0);
    for (const s of samples) {
      expect(s.visible).toBeUndefined();
    }
  });

  it("carries `visible: false` through the live telemetry batches", () => {
    // The renderer paints from these batches, not from the returned samples. If
    // the flag were stripped on the IPC path the live cursor would keep drawing
    // at the clamped edge while the persisted dataset correctly said otherwise.
    const win = makeFakeWindow();
    startCursorTracking(win as never, null);

    cursorPoint = { x: 4000, y: 3000 };
    vi.advanceTimersByTime(200);

    const live = win.batches.flat();
    expect(live.length).toBeGreaterThan(0);
    expect(live.some((s) => s.visible === false)).toBe(true);

    stopCursorTracking();
  });

  it("flags samples taken while the cursor is on another display", () => {
    const win = makeFakeWindow();
    startCursorTracking(win as never, null);

    cursorPoint = { x: 960, y: 540 };
    vi.advanceTimersByTime(200);
    cursorPoint = { x: 2400, y: 400 }; // second monitor
    vi.advanceTimersByTime(200);

    const samples = stopCursorTracking();

    expect(samples.some((s) => s.visible === false)).toBe(true);
    expect(samples.some((s) => s.visible === undefined)).toBe(true);
  });

  it("still records off-frame samples so the path has no hole", () => {
    // Dropping them would leave a gap that the replay spline bridges with a
    // straight line across the frame, which reads as a teleport.
    const win = makeFakeWindow();
    startCursorTracking(win as never, null);

    cursorPoint = { x: 2400, y: 400 };
    vi.advanceTimersByTime(300);

    const samples = stopCursorTracking();
    const hidden = samples.filter((s) => s.visible === false);

    expect(hidden.length).toBeGreaterThan(10);
    // Coordinates stay clamped and finite so nothing downstream sees NaN.
    for (const s of hidden) {
      expect(Number.isFinite(s.x)).toBe(true);
      expect(s.x).toBe(100);
      expect(s.interactionType).toBe("none");
    }
  });

  it("flags samples outside a region capture, not just a whole display", () => {
    const win = makeFakeWindow();
    // Region well inside the primary display; the cursor sits outside it.
    startCursorTracking(win as never, { x: 400, y: 300, width: 200, height: 200 });

    cursorPoint = { x: 1500, y: 900 };
    vi.advanceTimersByTime(200);

    const samples = stopCursorTracking();
    expect(samples.every((s) => s.visible === false)).toBe(true);
  });
});

describe("interactionType", () => {
  /** A click on the captured frame, as uIOhook would report it. */
  function clickEvent(over: { x: number; y: number }, button = 1) {
    return {
      type: "click",
      x: over.x,
      y: over.y,
      button,
      timestamp: Date.now(),
    };
  }

  it("marks position samples as `move`", () => {
    const win = makeFakeWindow();
    startCursorTracking(win as never, null);

    cursorPoint = { x: 960, y: 540 };
    vi.advanceTimersByTime(200);

    for (const s of stopCursorTracking()) {
      expect(s.interactionType).toBe("move");
    }
  });

  it("marks click samples as `click`", () => {
    const win = makeFakeWindow();
    startCursorTracking(win as never, null);

    cursorPoint = { x: 960, y: 540 };
    vi.advanceTimersByTime(100);
    pushInputEvent(clickEvent({ x: 960, y: 540 }, 1));
    vi.advanceTimersByTime(100);

    const clicks = stopCursorTracking().filter((s) => s.click);

    expect(clicks.length).toBe(1);
    expect(clicks[0].interactionType).toBe("click");
    expect(clicks[0].button).toBe(1);
  });

  it("marks scroll samples as `scroll`", () => {
    const win = makeFakeWindow();
    startCursorTracking(win as never, null);

    vi.advanceTimersByTime(100);
    pushInputEvent({
      type: "scroll",
      x: 800,
      y: 600,
      delta: -100,
      timestamp: Date.now(),
    });
    vi.advanceTimersByTime(100);

    const scrolls = stopCursorTracking().filter((s) => s.scroll);

    expect(scrolls.length).toBe(1);
    expect(scrolls[0].interactionType).toBe("scroll");
  });

  it("flags a click that landed off the captured frame", () => {
    // A user clicking on a second monitor produces a real hardware click that
    // must not be replayed as a click inside the recording.
    const win = makeFakeWindow();
    startCursorTracking(win as never, null);

    vi.advanceTimersByTime(100);
    pushInputEvent(clickEvent({ x: 2400, y: 400 }, 2));
    vi.advanceTimersByTime(100);

    const offFrame = stopCursorTracking().filter((s) => s.click);

    expect(offFrame.length).toBe(1);
    expect(offFrame[0].visible).toBe(false);
    // Still typed as a click — the press happened; it just did not happen on
    // the recorded frame.
    expect(offFrame[0].interactionType).toBe("click");
  });
});
