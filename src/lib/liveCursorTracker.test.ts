/**
 * LiveCursorTracker tests
 *
 * The bug these guard is perceptual, not a crash: feeding raw 60Hz telemetry
 * straight to a 144Hz compositor makes the cursor visibly step, and a late IPC
 * batch parks it for a frame. What matters is therefore the *shape of the
 * rendered path*, not any single returned value.
 */

import { describe, expect, it } from "vitest";
import { LiveCursorTracker } from "./liveCursorTracker";
import {
  CLICK_ANIMATION_DURATION,
  SPEED_SCALE,
  computeSpeedCursorScale,
} from "./cursorSettings";

/** Telemetry cadence in the main process. */
const TELEMETRY_HZ = 60;
const TELEMETRY_DT = 1000 / TELEMETRY_HZ;

/**
 * Replay a linear move through the tracker, rendering at `renderHz`.
 * Returns the rendered path.
 */
function renderLinearMove(opts: {
  renderHz: number;
  durationMs: number;
  from?: { x: number; y: number };
  to?: { x: number; y: number };
  clickAtMs?: number;
  maxExtrapolationMs?: number;
}): number[] {
  const {
    renderHz,
    durationMs,
    from = { x: 0, y: 0 },
    to = { x: 100, y: 100 },
    clickAtMs,
    maxExtrapolationMs,
  } = opts;

  const tracker = new LiveCursorTracker(
    maxExtrapolationMs === undefined ? {} : { maxExtrapolationMs }
  );

  // Telemetry and rendering share one clock; feed samples as they "arrive".
  const renderDt = 1000 / renderHz;
  const samples: Array<{ t: number; x: number; y: number; click?: boolean }> = [];
  for (let t = 0; t <= durationMs; t += TELEMETRY_DT) {
    const p = Math.min(1, t / durationMs);
    samples.push({
      t,
      x: from.x + (to.x - from.x) * p,
      y: from.y + (to.y - from.y) * p,
      click: clickAtMs !== undefined && Math.abs(t - clickAtMs) < TELEMETRY_DT / 2,
    });
  }

  const path: number[] = [];
  let next = 0;
  for (let frameAt = 0; frameAt <= durationMs; frameAt += renderDt) {
    while (next < samples.length && samples[next].t <= frameAt) {
      const s = samples[next++];
      tracker.push({ x: s.x, y: s.y, at: s.t, click: s.click });
    }
    path.push(tracker.sample(frameAt).x);
  }
  return path;
}

function distinct(values: number[], epsilon = 0.01): number {
  let count = 0;
  for (let i = 0; i < values.length; i++) {
    if (i === 0 || Math.abs(values[i] - values[i - 1]) > epsilon) count++;
  }
  return count;
}

describe("LiveCursorTracker", () => {
  it("reports no target until the first sample arrives", () => {
    const tracker = new LiveCursorTracker();
    const frame = tracker.sample(0);
    expect(frame.hasTarget).toBe(false);
    expect(frame.clickProgress).toBe(-1);
    expect(tracker.hasTarget).toBe(false);
  });

  it("seats exactly on the first sample instead of easing in from nowhere", () => {
    const tracker = new LiveCursorTracker();
    tracker.push({ x: 42, y: 17, at: 0 });
    const frame = tracker.sample(0);
    expect(frame.x).toBeCloseTo(42, 5);
    expect(frame.y).toBeCloseTo(17, 5);
  });

  it("keeps producing distinct positions between telemetry samples", () => {
    // 144Hz display fed by 60Hz telemetry: 2.4 render frames per sample.
    const path = renderLinearMove({ renderHz: 144, durationMs: 600 });

    const telemetrySamples = Math.floor(600 / TELEMETRY_DT) + 1;
    const renderedFrames = path.length;
    expect(renderedFrames).toBeGreaterThan(telemetrySamples);

    // Raw telemetry would repeat the same value for ~2.4 consecutive frames.
    const distinctPositions = distinct(path);
    expect(distinctPositions).toBeGreaterThan(telemetrySamples * 1.5);
  });

  it("renders a monotonic path with no backward jitter", () => {
    const path = renderLinearMove({ renderHz: 144, durationMs: 600 });
    for (let i = 1; i < path.length; i++) {
      expect(path[i]).toBeGreaterThanOrEqual(path[i - 1] - 1e-6);
    }
  });

  it("reaches a given position in the same wall-clock time at 30fps and 144fps", () => {
    // The discriminating measurement. A fixed `lerp(a, b, 0.3)` would cross the
    // halfway point after ~67ms at 30fps but ~7ms at 144fps — responsiveness
    // that changes with the user's monitor. A true time constant crosses at
    // tau*ln(2) regardless of how often you sample.
    const tauMs = 45;
    const analyticCrossMs = tauMs * Math.LN2; // ≈31.2ms
    const toleranceMs = 1000 / 60; // one 60fps frame

    const crossAt = (renderHz: number): number => {
      const tracker = new LiveCursorTracker({ tauMs });
      tracker.push({ x: 0, y: 0, at: 0 });
      // Seat the tracker before the step, otherwise the first `sample()` snaps
      // straight onto the prediction and "crosses" at t=0, measuring nothing.
      tracker.sample(0);
      tracker.push({ x: 100, y: 0, at: 0 }); // step change, then hold

      const renderDt = 1000 / renderHz;
      for (let frameAt = renderDt; frameAt <= 500; frameAt += renderDt) {
        if (tracker.sample(frameAt).x >= 50) return frameAt;
      }
      return Number.POSITIVE_INFINITY;
    };

    const at30 = crossAt(30);
    const at144 = crossAt(144);

    // Both land within a frame of the analytic crossing time, and therefore
    // agree with each other. A fixed lerp misses this at BOTH rates.
    expect(Math.abs(at30 - analyticCrossMs)).toBeLessThan(toleranceMs);
    expect(Math.abs(at144 - analyticCrossMs)).toBeLessThan(toleranceMs);
    expect(Math.abs(at30 - at144)).toBeLessThan(toleranceMs);
  });

  it("settles to the same resting position at any refresh rate", () => {
    const settle = (renderHz: number): number => {
      const path = renderLinearMove({ renderHz, durationMs: 900 });
      return path.at(-1)!;
    };
    expect(Math.abs(settle(30) - settle(144))).toBeLessThan(2.5);
  });

  it("keeps up with a fast move instead of trailing it", () => {
    // Steady-state lag of a first-order smoother is its time constant, so the
    // cursor trails by `tau * speed`. At 600 %/sec the old 45ms default drifted
    // 27% of the screen width — visibly losing the pointer on any quick gesture.
    const speedPctPerSec = 600;
    const arrivalLagMs = (1000 / TELEMETRY_HZ) * 1.5;
    const tracker = new LiveCursorTracker();
    const telemetryDt = 1000 / TELEMETRY_HZ;
    const renderDt = 1000 / 144;
    const durationMs = 150; // 90% of the capture region at this speed

    // Telemetry is arrival-stamped, exactly as useHybridRecorder feeds it: the
    // sample's real age is hidden, so the tracker has to add it back itself.
    let pushed = 0;
    let worstLagMs = 0;
    for (let frameAt = renderDt; frameAt <= durationMs; frameAt += renderDt) {
      while (pushed * telemetryDt + arrivalLagMs <= frameAt) {
        const trueAt = pushed * telemetryDt;
        tracker.push({ x: (trueAt / 1000) * speedPctPerSec, y: 0, at: trueAt + arrivalLagMs });
        pushed++;
      }
      const frame = tracker.sample(frameAt);
      // Skip spin-up: the first samples have no velocity to extrapolate with.
      if (frameAt < 40) continue;
      const drawnTrueTime = (frame.x / speedPctPerSec) * 1000;
      worstLagMs = Math.max(worstLagMs, frameAt - arrivalLagMs - drawnTrueTime);
    }

    // Under two 60Hz frames behind the pointer.
    expect(worstLagMs).toBeLessThan((1000 / 60) * 2);
  });

  it("does not overshoot when the move stops dead", () => {
    // The latency compensation predicts ahead; a cursor that keeps travelling
    // after the pointer stops would read as drift rather than as responsiveness.
    const tracker = new LiveCursorTracker();
    tracker.push({ x: 0, y: 0, at: 0 });
    tracker.push({ x: 20, y: 0, at: 16 });
    tracker.push({ x: 40, y: 0, at: 32 });
    // Pointer stops here; telemetry keeps repeating the same position.
    for (let at = 48; at <= 400; at += 16) {
      tracker.push({ x: 40, y: 0, at });
    }
    const settled = tracker.sample(400);
    expect(settled.x).toBeGreaterThanOrEqual(39.5);
    expect(settled.x).toBeLessThan(45);
  });

  it("parks the cursor when telemetry stalls instead of drifting off", () => {
    const tracker = new LiveCursorTracker({ maxExtrapolationMs: 50 });
    tracker.push({ x: 0, y: 0, at: 0 });
    tracker.push({ x: 50, y: 0, at: 16 }); // implies +3125 %/sec

    // No further telemetry. Sampling far into the future must not launch the
    // cursor across the screen on stale velocity.
    const far = tracker.sample(5000);
    expect(far.x).toBeGreaterThanOrEqual(50);
    expect(far.x).toBeLessThanOrEqual(100);
    // Bounded by target + velocity * maxExtrapolation horizon.
    expect(far.x).toBeLessThanOrEqual(50 + (3125 * 50) / 1000);
  });

  it("settles on the last confirmed position when telemetry stalls", () => {
    // The previous test only bounds the stall; it cannot tell "parked in the
    // right place" from "parked somewhere plausible". A stall used to leave the
    // cursor at a permanent velocity x horizon offset — a large, silent
    // misplacement — because the prediction never stopped trusting the last
    // velocity it had seen.
    const tracker = new LiveCursorTracker({ maxExtrapolationMs: 50, stallDecayMs: 200 });
    for (let i = 0; i <= 30; i++) {
      tracker.push({ x: (i / 30) * 60, y: 0, at: i * 16 });
    }
    const lastFrame = 30 * 16;
    let x = 0;
    for (let at = lastFrame; at <= lastFrame + 600; at += 16) {
      x = tracker.sample(at).x;
    }
    // Converges onto where the pointer actually stopped, not near it.
    expect(x).toBeCloseTo(60, 3);
  });

  it("is idempotent within a single frame timestamp", () => {
    // The compositor redraws held frames (source switch). Re-sampling the same
    // timestamp must not advance the cursor.
    const tracker = new LiveCursorTracker();
    tracker.push({ x: 10, y: 10, at: 0 });
    tracker.push({ x: 20, y: 10, at: 16 });
    const a = tracker.sample(32);
    const b = tracker.sample(32);
    const c = tracker.sample(32);
    expect(b.x).toBeCloseTo(a.x, 10);
    expect(c.x).toBeCloseTo(a.x, 10);
  });

  it("is idempotent for a held frame that follows ordinary playback", () => {
    // The case above only samples before any real frame has been integrated, so
    // it never reaches the spring. A held frame *after* normal playback used to
    // re-seat the cursor onto the raw prediction, popping it by the whole
    // current error (~1.8% of the region) on every repaint.
    const tracker = new LiveCursorTracker();
    for (let i = 0; i <= 20; i++) tracker.push({ x: i * 4, y: 0, at: i * 16 });
    tracker.sample(300);
    const a = tracker.sample(316);
    const b = tracker.sample(316);
    const c = tracker.sample(316);
    expect(b.x).toBe(a.x);
    expect(c.x).toBe(a.x);
  });

  it("ignores a replayed earlier timestamp", () => {
    const tracker = new LiveCursorTracker();
    for (let i = 0; i <= 20; i++) tracker.push({ x: i * 4, y: 0, at: i * 16 });
    const latest = tracker.sample(316);
    const rewound = tracker.sample(200);
    expect(rewound.x).toBe(latest.x);
  });

  it("ignores out-of-order samples instead of rewinding", () => {
    const tracker = new LiveCursorTracker();
    tracker.push({ x: 80, y: 80, at: 100 });
    tracker.push({ x: 10, y: 10, at: 50 }); // stale
    const frame = tracker.sample(100);
    expect(frame.x).toBeCloseTo(80, 5);
  });

  it("re-seats on an implausible jump rather than animating across frame", () => {
    const tracker = new LiveCursorTracker({ maxStepPct: 30 });
    tracker.push({ x: 10, y: 10, at: 0 });
    tracker.push({ x: 90, y: 90, at: 16 }); // 80% jump in one tick
    const frame = tracker.sample(16);
    expect(frame.x).toBeCloseTo(90, 5);
  });

  it("ignores non-finite samples", () => {
    const tracker = new LiveCursorTracker();
    tracker.push({ x: Number.NaN, y: 0, at: 0 });
    expect(tracker.hasTarget).toBe(false);
    tracker.push({ x: 30, y: 40, at: 0 });
    tracker.push({ x: Number.POSITIVE_INFINITY, y: 0, at: 10 });
    const frame = tracker.sample(10);
    expect(frame.x).toBeCloseTo(30, 5);
  });

  it("clamps coordinates into the capture region", () => {
    const tracker = new LiveCursorTracker();
    tracker.push({ x: -40, y: 400, at: 0 });
    const frame = tracker.sample(0);
    expect(frame.x).toBe(0);
    expect(frame.y).toBe(100);
  });

  it("resets completely between sessions", () => {
    const tracker = new LiveCursorTracker();
    tracker.push({ x: 60, y: 60, at: 0 });
    expect(tracker.hasTarget).toBe(true);
    tracker.reset();
    expect(tracker.hasTarget).toBe(false);
    expect(tracker.sample(1000).hasTarget).toBe(false);
  });
});

describe("LiveCursorTracker settle behaviour", () => {
  /**
   * Drive a step input and return the rendered path, so settle quality can be
   * asserted rather than assumed.
   */
  function stepResponse(tauMs: number, durationMs = 600): number[] {
    const tracker = new LiveCursorTracker({ tauMs });
    tracker.push({ x: 0, y: 0, at: 0 });
    tracker.sample(0); // seat before the step, else frame 0 snaps onto it
    tracker.push({ x: 100, y: 0, at: 0 });
    const path: number[] = [];
    for (let at = 1000 / 60; at <= durationMs; at += 1000 / 60) {
      path.push(tracker.sample(at).x);
    }
    return path;
  }

  const errorAt = (path: number[], ms: number): number => 100 - path[Math.round(ms / (1000 / 60))];

  it("arrives at the target instead of creeping toward it forever", () => {
    // The distinction between the spring and the exponential filter it replaced.
    // An exponential follower's error decays as (1-α)ⁿ and never reaches zero,
    // so the cursor visibly kept drifting long after it had "arrived".
    for (const tauMs of [12, 18, 45]) {
      const path = stepResponse(tauMs);
      expect(errorAt(path, 400)).toBeLessThan(0.05);
    }
  });

  it("reaches within a pixel-scale tolerance in bounded time", () => {
    const path = stepResponse(18);
    const firstOk = path.findIndex((x) => 100 - x <= 0.01);
    expect(firstOk).toBeGreaterThan(0);
    // Generous upper bound; the point is that it terminates at all.
    expect(firstOk * (1000 / 60)).toBeLessThan(250);
  });

  it("never overshoots a step input", () => {
    // Critically damped by construction: a step is approached monotonically.
    for (const tauMs of [12, 18, 45, 90]) {
      for (const x of stepResponse(tauMs)) {
        expect(x).toBeLessThanOrEqual(100 + 1e-9);
      }
    }
  });

  it("settles monotonically — no ringing around the target", () => {
    const path = stepResponse(18);
    for (let i = 1; i < path.length; i++) {
      expect(path[i]).toBeGreaterThanOrEqual(path[i - 1] - 1e-9);
    }
  });
});

describe("click ripple", () => {
  it("ramps 0 -> 1 across the animation window, then stops", () => {
    const tracker = new LiveCursorTracker();
    tracker.push({ x: 50, y: 50, at: 0, click: true });

    const durationMs = CLICK_ANIMATION_DURATION * 1000;
    expect(tracker.sample(0).clickProgress).toBeCloseTo(0, 5);
    expect(tracker.sample(durationMs / 2).clickProgress).toBeCloseTo(0.5, 5);
    expect(tracker.sample(durationMs).clickProgress).toBeCloseTo(1, 5);
    // Past the window: no ripple, so the painter skips it entirely.
    expect(tracker.sample(durationMs + 16).clickProgress).toBe(-1);
    expect(tracker.sample(durationMs * 3).clickProgress).toBe(-1);
  });

  it("stays inactive before the click timestamp", () => {
    const tracker = new LiveCursorTracker();
    tracker.push({ x: 50, y: 50, at: 100, click: true });
    expect(tracker.sample(50).clickProgress).toBe(-1);
  });

  it("reports no ripple for ordinary movement samples", () => {
    const tracker = new LiveCursorTracker();
    tracker.push({ x: 10, y: 10, at: 0 });
    tracker.push({ x: 20, y: 20, at: 16 });
    expect(tracker.sample(20).clickProgress).toBe(-1);
  });

  it("rejects a click stamped on a different clock than the frame clock", () => {
    // The guard against the browser-path bug: `Date.now()` (epoch ms) pushed as
    // `at` while frames arrive on `performance.now()` makes every click look
    // like it happened far in the future, so `push` drops it as out-of-order
    // and the ripple never plays.
    const tracker = new LiveCursorTracker();
    tracker.push({ x: 10, y: 10, at: Date.now() });
    tracker.push({ x: 10, y: 10, at: Date.now() + 1, click: true });
    expect(tracker.sample(performance.now()).clickProgress).toBe(-1);
  });

  it("plays a click pushed on the frame clock", () => {
    const tracker = new LiveCursorTracker();
    const now = performance.now();
    tracker.push({ x: 10, y: 10, at: now });
    tracker.push({ x: 10, y: 10, at: now + 1, click: true });
    expect(tracker.sample(now + 1).clickProgress).toBeCloseTo(0, 5);
  });

  it("restarts the ripple when a second click lands", () => {
    const tracker = new LiveCursorTracker();
    tracker.push({ x: 10, y: 10, at: 0, click: true });
    tracker.push({ x: 12, y: 10, at: 100, click: true });
    // The new click replaces the in-flight ripple rather than letting the old
    // one finish, which would look like a double-pulse.
    expect(tracker.sample(100).clickProgress).toBeCloseTo(0, 5);
  });
});

describe("off-frame samples", () => {
  /**
   * The bug these guard: an off-frame sample carries the clamped frame edge as
   * its position. Treating that as real slides the cursor along the border for
   * as long as the user is on a second monitor — a position the recorded video
   * never shows.
   */
  it("reports the cursor as not visible for a visible:false sample", () => {
    const tracker = new LiveCursorTracker();
    tracker.push({ x: 50, y: 50, at: 0 });
    tracker.push({ x: 50, y: 50, at: 16, visible: false });
    expect(tracker.sample(16).visible).toBe(false);
  });

  it("treats an absent visible flag as visible", () => {
    const tracker = new LiveCursorTracker();
    tracker.push({ x: 50, y: 50, at: 0 });
    expect(tracker.sample(0).visible).toBe(true);
  });

  it("holds its position while off-frame instead of following the clamped edge", () => {
    const tracker = new LiveCursorTracker();
    tracker.push({ x: 20, y: 30, at: 0 });
    tracker.sample(0);

    // Cursor leaves through the right edge; x is clamped to 100 by the producer.
    for (let i = 1; i <= 5; i++) {
      tracker.push({ x: 100, y: 30 + i * 10, at: i * 16, visible: false });
    }

    const frame = tracker.sample(80);
    expect(frame.visible).toBe(false);
    expect(frame.x).toBeCloseTo(20, 5);
    expect(frame.y).toBeCloseTo(30, 5);
  });

  it("does not let clamped edge positions poison the velocity estimate", () => {
    const tracker = new LiveCursorTracker();
    tracker.push({ x: 20, y: 30, at: 0 });
    tracker.push({ x: 20, y: 30, at: 16, visible: false });
    tracker.push({ x: 20, y: 30, at: 32, visible: false });

    // The samples are 16ms apart but each moved 10% vertically on the clamped
    // axis; that must not read as ~625 %/sec.
    expect(tracker.sample(32).speed).toBe(0);
  });

  it("re-enters where the cursor actually is rather than springing from the border", () => {
    const tracker = new LiveCursorTracker();
    tracker.push({ x: 20, y: 30, at: 0 });
    tracker.sample(0);
    tracker.push({ x: 100, y: 80, at: 16, visible: false });
    tracker.sample(16);

    // Back inside the frame, well away from the clamped edge.
    tracker.push({ x: 40, y: 60, at: 32 });
    const frame = tracker.sample(32);
    expect(frame.visible).toBe(true);
    expect(frame.x).toBeCloseTo(40, 5);
    expect(frame.y).toBeCloseTo(60, 5);
  });

  it("recovers visibility after a run of off-frame samples", () => {
    const tracker = new LiveCursorTracker();
    tracker.push({ x: 50, y: 50, at: 0 });
    tracker.push({ x: 100, y: 50, at: 16, visible: false });
    tracker.sample(16);
    tracker.push({ x: 100, y: 50, at: 32, visible: false });
    expect(tracker.sample(32).visible).toBe(false);

    tracker.push({ x: 55, y: 50, at: 48 });
    expect(tracker.sample(48).visible).toBe(true);
  });

  it("resets visibility between sessions", () => {
    const tracker = new LiveCursorTracker();
    tracker.push({ x: 50, y: 50, at: 0 });
    tracker.push({ x: 100, y: 50, at: 16, visible: false });
    expect(tracker.sample(16).visible).toBe(false);

    tracker.reset();
    tracker.push({ x: 10, y: 10, at: 100 });
    expect(tracker.sample(100).visible).toBe(true);
    expect(tracker.sample(100).x).toBeCloseTo(10, 5);
  });

  it("still plays a click ripple registered while off-frame", () => {
    // The click is real hardware input; suppressing the cursor must not
    // swallow it, or the ripple would pop in on re-entry at the wrong time.
    const tracker = new LiveCursorTracker();
    tracker.push({ x: 50, y: 50, at: 0 });
    tracker.push({ x: 100, y: 50, at: 16, visible: false, click: true });
    const frame = tracker.sample(16);
    expect(frame.visible).toBe(false);
    expect(frame.clickProgress).toBeCloseTo(0, 5);
  });
});

/**
 * The configuration `useEventDrivenCursor` builds for the live DOM pointer path.
 *
 * Duplicated here rather than imported because the hook is not directly testable
 * (React + jsdom, no testing-library in this repo). If the hook's construction
 * changes, this needs to follow — that divergence is exactly the failure these
 * guard against: the preview silently reverting to a different cursor model than
 * the recording compositor.
 */
function domPointerTracker(smoothing01 = 0.5) {
  return new LiveCursorTracker({
    smoothing01,
    smoothingDisabled: smoothing01 <= 0,
    // DOM events have no IPC hop, so there is no unobservable latency to add.
    upstreamLatencyMs: 0,
  });
}

/** Feed a move as DOM pointer events would arrive: bursty, irregular, frame-clock. */
function pushPointerEvents(
  tracker: LiveCursorTracker,
  from: { x: number; y: number },
  to: { x: number; y: number },
  durationMs: number,
  hz: number
): void {
  const dt = 1000 / hz;
  for (let t = 0; t <= durationMs; t += dt) {
    const p = Math.min(1, t / durationMs);
    tracker.push({
      x: from.x + (to.x - from.x) * p,
      y: from.y + (to.y - from.y) * p,
      at: t,
    });
  }
}

describe("live DOM pointer path", () => {
  /**
   * The regression: the overlay used to write raw DOM positions straight into a
   * MotionValue, so it had no spring at all. At a display refresh rate above the
   * pointer's event rate this shows up as a stepped cursor — distinct positions
   * per rendered frame, with flat runs between them.
   */
  it("renders a continuous path rather than one step per pointer event", () => {
    // 30Hz pointer events, 144Hz rendering — the mismatch that made this visible.
    for (const renderHz of [60, 144]) {
      const tracker = domPointerTracker();
      const renderDt = 1000 / renderHz;
      const durationMs = 400;

      const path: number[] = [];
      let next = 0;
      const dt = 1000 / 30;
      for (let frameAt = 0; frameAt <= durationMs; frameAt += renderDt) {
        while (next * dt <= frameAt) {
          const p = Math.min(1, (next * dt) / durationMs);
          tracker.push({ x: 20 + 60 * p, y: 20 + 60 * p, at: next * dt });
          next++;
        }
        path.push(tracker.sample(frameAt).x);
      }

      // A stepped path repeats values; a sprung one keeps moving between frames.
      // Compare against the 30Hz event rate, not 1, to leave headroom.
      expect(distinct(path, 0.01)).toBeGreaterThan(durationMs / dt);
    }
  });

  it("lands on the pointer rather than trailing behind it", () => {
    const tracker = domPointerTracker();
    pushPointerEvents(tracker, { x: 20, y: 20 }, { x: 80, y: 80 }, 400, 60);
    const frame = tracker.sample(400);
    expect(frame.x).toBeCloseTo(80, 0);
    expect(frame.y).toBeCloseTo(80, 0);
  });

  it("reports a speed the export's shrink function can consume", () => {
    // `computeSpeedCursorScale` reads %/sec, and the live path now feeds it the
    // tracker's velocity. The ranges must match or the preview shrinks at a
    // different rate than the export.
    const tracker = domPointerTracker();
    // Cross the full width in 200ms = 500 %/sec, a brisk flick.
    pushPointerEvents(tracker, { x: 0, y: 50 }, { x: 100, y: 50 }, 200, 60);
    const frame = tracker.sample(200);
    expect(frame.speed).toBeGreaterThan(SPEED_SCALE.minSpeed);
    expect(frame.speed).toBeLessThan(SPEED_SCALE.maxSpeed * 1.5);
    // Which means it actually engages the shrink rather than returning 1.
    expect(computeSpeedCursorScale(frame.speed, true)).toBeLessThan(1);
  });

  it("holds instead of drifting when the pointer stops sending events", () => {
    // DOM events stop when the pointer is still, so silence is the normal idle
    // case, not a stall. The cursor must settle, not extrapolate off-screen.
    const tracker = domPointerTracker();
    pushPointerEvents(tracker, { x: 0, y: 50 }, { x: 60, y: 50 }, 200, 60);

    const before = tracker.sample(200).x;
    const after = tracker.sample(600).x;
    expect(after).toBeCloseTo(before, 1);
    expect(after).toBeCloseTo(60, 0);
  });

  it("honours smoothing strength 0 as genuinely off", () => {
    // The slider has to mean off, matching the offline path's `enabled: strength > 0`.
    const tracker = domPointerTracker(0);
    tracker.push({ x: 0, y: 0, at: 0 });
    tracker.sample(0);
    tracker.push({ x: 100, y: 0, at: 16 });
    // Seated on the prediction, no spring lag between the two.
    expect(tracker.sample(32).x).toBeCloseTo(100, 5);
  });

  it("re-seats rather than springing across the canvas after a smoothing change", () => {
    // What the hook does on a strength change: reset, then push the next sample.
    const tracker = domPointerTracker(0.5);
    pushPointerEvents(tracker, { x: 10, y: 10 }, { x: 20, y: 20 }, 200, 60);
    tracker.reset();

    tracker.push({ x: 70, y: 70, at: 200 });
    const frame = tracker.sample(200);
    expect(frame.x).toBeCloseTo(70, 5);
    expect(frame.y).toBeCloseTo(70, 5);
  });

  it("treats pointerleave as off-canvas rather than a jump to centre", () => {
    // The old leave handler snapped the cursor to 50/50, which the recorded video
    // never shows. The tracker holds the last real position and reports invisible.
    const tracker = domPointerTracker();
    pushPointerEvents(tracker, { x: 80, y: 20 }, { x: 80, y: 20 }, 100, 60);
    const before = tracker.sample(100);

    tracker.push({ x: 80, y: 20, at: 116, visible: false });
    const after = tracker.sample(116);
    expect(after.visible).toBe(false);
    expect(after.x).toBeCloseTo(before.x, 5);
    expect(after.y).toBeCloseTo(before.y, 5);
  });

  it("does not overshoot while chasing a fast flick", () => {
    const tracker = domPointerTracker();
    const path: number[] = [];
    let next = 0;
    const dt = 1000 / 60;
    for (let frameAt = 0; frameAt <= 300; frameAt += 1000 / 144) {
      while (next * dt <= frameAt) {
        const p = Math.min(1, (next * dt) / 300);
        tracker.push({ x: 100 * p, y: 50, at: next * dt });
        next++;
      }
      path.push(tracker.sample(frameAt).x);
    }
    for (const x of path) expect(x).toBeLessThanOrEqual(100 + 1e-9);
  });
});

describe("velocity estimate", () => {
  it("reports speed in %/sec for a known rate of travel", () => {
    const tracker = new LiveCursorTracker();
    // 10% per 100ms = 100 %/sec.
    tracker.push({ x: 0, y: 0, at: 0 });
    tracker.push({ x: 10, y: 0, at: 100 });
    tracker.push({ x: 20, y: 0, at: 200 });
    tracker.push({ x: 30, y: 0, at: 300 });
    const frame = tracker.sample(300);
    expect(frame.speed).toBeGreaterThan(70);
    expect(frame.speed).toBeLessThan(110);
  });

  it("reports no speed for a stationary cursor", () => {
    const tracker = new LiveCursorTracker();
    tracker.push({ x: 50, y: 50, at: 0 });
    tracker.push({ x: 50, y: 50, at: 16 });
    tracker.push({ x: 50, y: 50, at: 32 });
    expect(tracker.sample(32).speed).toBeLessThan(1);
  });
});
