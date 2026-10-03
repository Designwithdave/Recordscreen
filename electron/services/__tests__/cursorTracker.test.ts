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

vi.mock("../windowsInputHook", () => ({
  startWindowsInputHook: () => () => {},
}));

// Imported after the mocks so the tracker binds to the faked `electron`.
import {
  startCursorTracking,
  stopCursorTracking,
  pauseCursorTracking,
  resumeCursorTracking,
  getCaptureBounds,
  resolveCaptureBounds,
  type ResolvedCaptureBounds,
} from "../cursorTracker";

// ── Helpers ───────────────────────────────────────────────────────────────

type SentBatch = { t: number; x: number; y: number }[];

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
    const delivered = win.batches.length;
    expect(delivered).toBeGreaterThan(0);

    stopCursorTracking();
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
