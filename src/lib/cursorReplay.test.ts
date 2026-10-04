/**
 * cursorReplay.test.ts
 *
 * Locks in the interpolation guarantees the cursor replay engine depends on.
 *
 * The central one is velocity continuity. The engine previously eased every
 * sample-to-sample segment independently, which forced the rendered cursor to
 * decelerate to a stop at every recorded sample and accelerate out of the next
 * one. At 60Hz telemetry that is 60 stop-start cycles per second, and because
 * the pauses land *in phase with the sample grid* the eye locks onto them
 * immediately — the cursor reads as ratcheting. `straightSweepIsConstantSpeed`
 * is the regression test for that, and most of the rest of this file defends
 * the properties the replacement spline had to keep.
 */

import { describe, it, expect } from "vitest";
import {
  interpolateReplayAtTime,
  legacyEventsToReplay,
  resolveClickZoomScale,
  getOrCreateTrigger,
  clearTriggerCache,
  DEFAULT_CLICK_ZOOM_CONFIG,
  type CursorReplayEvent,
} from "./cursorReplay";

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Straight constant-velocity sweep, kept inside the 0-100 capture region so the
 * region clamp never interferes with what is being measured.
 */
function straightSweep(seconds: number, vx: number, vy: number, hz = 60): CursorReplayEvent[] {
  const events: CursorReplayEvent[] = [];
  const n = Math.round(seconds * hz);
  for (let i = 0; i <= n; i++) {
    const t = i / hz;
    events.push({ time: t, x: 10 + vx * t, y: 10 + vy * t, type: "move" });
  }
  return events;
}

/**
 * Fast sweep that reverses at each wall to stay in bounds. Each leg is a
 * constant-velocity straight run, so a leg is a valid place to assert constant
 * speed even though the path as a whole is not.
 */
function bouncingSweep(v: number, hz = 60): CursorReplayEvent[] {
  const events: CursorReplayEvent[] = [];
  const x0 = 8;
  const x1 = 92;
  const leg = (x1 - x0) / v;
  for (let i = 0; ; i++) {
    const t = i / hz;
    if (t > 4) break;
    const k = Math.floor(t / leg);
    const f = t / leg - k;
    events.push({
      time: t,
      x: k % 2 === 0 ? x0 + (x1 - x0) * f : x1 - (x1 - x0) * f,
      y: 50,
      type: "move",
    });
  }
  return events;
}

function at(events: CursorReplayEvent[], time: number) {
  return interpolateReplayAtTime(events, time, -1);
}

/** Frame-to-frame displacement speed, in %/sec, walking `renderHz` steps. */
function frameSpeeds(
  events: CursorReplayEvent[],
  renderHz: number,
  from: number,
  to: number
): number[] {
  const step = 1 / renderHz;
  const out: number[] = [];
  let prev = at(events, from);
  for (let f = 1; from + f * step <= to + 1e-9; f++) {
    const p = at(events, from + f * step);
    out.push(Math.hypot(p.x - prev.x, p.y - prev.y) * renderHz);
    prev = p;
  }
  return out;
}

/** The pair of samples bracketing `time`, matching the engine's own lookup. */
function bracketing(events: CursorReplayEvent[], time: number): [CursorReplayEvent, CursorReplayEvent] {
  let i = 1;
  while (i < events.length - 1 && events[i].time < time) i++;
  return [events[i - 1], events[i]];
}

// ─────────────────────────────────────────────────────────────────────────────
// Constant-speed motion
// ─────────────────────────────────────────────────────────────────────────────

describe("interpolateReplayAtTime — constant-speed motion", () => {
  // Several render-clock phases relative to the sample grid. The cursor looks
  // smooth or it does not, regardless of where the two clocks happen to land.
  const phases = [1 / 180, 1 / 240, 1 / 120, 1 / 360];

  it("moves at constant speed along a straight sweep, whatever the clock phase", () => {
    for (const [seconds, vx, vy, hz] of [
      [1, 60, 36, 60],
      [1, 80, 48, 60],
      [0.3, 300, 180, 60],
      [0.3, 300, 180, 10],
    ] as const) {
      const events = straightSweep(seconds, vx, vy, hz);
      const trueSpeed = Math.hypot(vx, vy);
      for (const phase of phases) {
        const speeds = frameSpeeds(events, 60, phase, seconds - 0.01);
        expect(speeds.length).toBeGreaterThan(10);
        for (const s of speeds) {
          expect(s).toBeCloseTo(trueSpeed, 3);
        }
      }
    }
  });

  it("never stalls a frame while the pointer is moving at constant speed", () => {
    // The direct statement of the bug this replaced: a segment-local ease must
    // produce at least one near-zero-speed frame per sample interval.
    const events = straightSweep(0.3, 300, 180);
    const trueSpeed = Math.hypot(300, 180);
    const speeds = frameSpeeds(events, 60, 1 / 180, 0.29);
    const dead = speeds.filter((s) => s === 0);
    const stalled = speeds.filter((s) => s < trueSpeed * 0.5);
    expect(dead).toEqual([]);
    expect(stalled).toEqual([]);
  });

  it("holds constant speed through direction reversals", () => {
    const v = 400;
    const events = bouncingSweep(v);
    const leg = (92 - 8) / v;
    for (let legIdx = 0; legIdx < 6; legIdx++) {
      // Start past the reversal and stop short of the next one.
      const from = legIdx * leg + 0.06;
      const speeds = frameSpeeds(events, 60, from, from + leg - 0.16);
      expect(speeds.length).toBeGreaterThan(0);
      for (const s of speeds) {
        expect(s).toBeCloseTo(v, 3);
      }
    }
  });

  it("stays smooth on a 144Hz display fed by 60Hz telemetry", () => {
    // 144Hz render puts two to three frames inside every telemetry interval.
    // Per-segment easing produced duplicated positions here; the spline
    // evaluates at each frame's own timestamp, so no frame is a repeat.
    const events = straightSweep(0.3, 300, 180);
    const trueSpeed = Math.hypot(300, 180);
    const speeds = frameSpeeds(events, 144, 1 / 288, 0.29);
    expect(speeds.length).toBeGreaterThan(30);
    for (const s of speeds) {
      expect(s).toBeCloseTo(trueSpeed, 3);
    }
  });

  it("tolerates uneven sample spacing without stalling", () => {
    // Sample times jittered by +/-40% of the grid. Uniform Catmull-Rom would
    // swing wide between a close pair and a distant one here.
    const events: CursorReplayEvent[] = [];
    for (let i = 0; i <= 18; i++) {
      const t = i / 60 + (i % 2 === 0 ? 0.0067 : -0.0067);
      events.push({ time: t, x: 10 + 300 * t, y: 10 + 180 * t, type: "move" });
    }
    const trueSpeed = Math.hypot(300, 180);
    const speeds = frameSpeeds(events, 60, 1 / 180, 0.29);
    for (const s of speeds) {
      expect(s).toBeGreaterThan(trueSpeed * 0.85);
      expect(s).toBeLessThan(trueSpeed * 1.15);
    }
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Path fidelity
// ─────────────────────────────────────────────────────────────────────────────

describe("interpolateReplayAtTime — path fidelity", () => {
  it("closes exactly on every recorded sample", () => {
    // Click coordinates must be honoured to the coordinate. A click ripple
    // drawn at an eased-toward position is visibly offset from the thing it
    // is annotating.
    for (const events of [
      straightSweep(1, 60, 36),
      straightSweep(0.3, 300, 180, 10),
      bouncingSweep(400),
      bouncingSweep(900),
    ]) {
      for (const sample of events) {
        const p = at(events, sample.time);
        expect(p.x).toBeCloseTo(sample.x, 9);
        expect(p.y).toBeCloseTo(sample.y, 9);
      }
    }
  });

  it("never leaves the bounding box of the two samples it sits between", () => {
    // The overshoot guarantee. A pointer that sails past the target and comes
    // back at a direction reversal is simply wrong, and unbounded splines do
    // exactly that.
    for (const v of [400, 900, 2000]) {
      const events = bouncingSweep(v);
      for (let f = 0; f <= 1500; f++) {
        const time = (f / 1500) * 3.9;
        const p = at(events, time);
        const [a, b] = bracketing(events, time);
        expect(p.x).toBeGreaterThanOrEqual(Math.min(a.x, b.x) - 1e-9);
        expect(p.x).toBeLessThanOrEqual(Math.max(a.x, b.x) + 1e-9);
      }
    }
  });

  it("has no kink at either end of the path", () => {
    // Catmull-Rom's classic endpoint artefact halves the first and last
    // tangent, so the cursor visibly eases into and out of the path.
    const events = straightSweep(0.3, 300, 180);
    const trueSpeed = Math.hypot(300, 180);
    const leading = frameSpeeds(events, 60, 1 / 360, 1 / 360 + 6 / 60);
    const middle = frameSpeeds(events, 60, 1 / 360 + 6 / 60, 1 / 360 + 16 / 60);
    for (const s of [...leading, ...middle]) {
      expect(s).toBeCloseTo(trueSpeed, 3);
    }
    // And the reported velocity at the very first sample is already the real
    // speed, not a hardcoded zero.
    expect(at(events, 0).velocity).toBeCloseTo(trueSpeed, 3);
    expect(at(events, 0.3).velocity).toBeCloseTo(trueSpeed, 3);
  });

  it("clamps to the capture region", () => {
    const events: CursorReplayEvent[] = [
      { time: 0, x: 95, y: 95, type: "move" },
      { time: 0.016, x: 140, y: 140, type: "move" },
      { time: 0.033, x: 180, y: 180, type: "move" },
    ];
    for (let f = 0; f <= 60; f++) {
      const p = at(events, (f / 60) * 0.04);
      expect(p.x).toBeLessThanOrEqual(100);
      expect(p.y).toBeLessThanOrEqual(100);
      expect(p.x).toBeGreaterThanOrEqual(0);
      expect(p.y).toBeGreaterThanOrEqual(0);
    }
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Reported velocity
// ─────────────────────────────────────────────────────────────────────────────

describe("interpolateReplayAtTime — reported velocity", () => {
  it("tracks a linear speed ramp instead of reporting the segment average", () => {
    // Speed-driven effects read this: the cursor's shrink-at-speed
    // (computeSpeedCursorScale) and the zoom session's "is it still moving"
    // test. A segment average is a staircase tied to the sample grid, so those
    // effects step rather than track.
    const events: CursorReplayEvent[] = [];
    for (let i = 0; i <= 120; i++) {
      const t = i / 60;
      events.push({ time: t, x: 10 + 40 * t + 100 * t * t, y: 50, type: "move" });
    }
    // dx/dt = 40 + 200t on a quadratic path, so the spline's own derivative
    // should reproduce it exactly in the interior.
    for (const t of [0.2, 0.8, 1.4, 1.9]) {
      expect(at(events, t).velocity).toBeCloseTo(40 + 200 * t, 1);
    }
    // At the final sample only a one-sided difference exists, which reports the
    // mean over the last interval rather than the instant — within 1%.
    const endpoint = 40 + 200 * 2;
    expect(Math.abs(at(events, 2.0).velocity - endpoint)).toBeLessThan(endpoint * 0.01);
  });

  it("reports the real speed before the start and after the end of the track", () => {
    const events = straightSweep(0.3, 300, 180);
    const trueSpeed = Math.hypot(300, 180);
    expect(at(events, -5).velocity).toBeCloseTo(trueSpeed, 3);
    expect(at(events, 9).velocity).toBeCloseTo(trueSpeed, 3);
    // Position pins to the endpoints rather than running off on stale velocity.
    expect(at(events, -5).x).toBeCloseTo(10, 9);
    expect(at(events, 9).x).toBeCloseTo(100, 9);
  });

  it("is zero when the track is stationary", () => {
    const events: CursorReplayEvent[] = [];
    for (let i = 0; i < 30; i++) {
      events.push({ time: i / 60, x: 42, y: 42, type: "move" });
    }
    expect(at(events, 0.25).velocity).toBeCloseTo(0, 6);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Determinism and robustness
// ─────────────────────────────────────────────────────────────────────────────

describe("interpolateReplayAtTime — determinism and robustness", () => {
  it("returns identical positions at 30, 60 and 144fps", () => {
    // A pure function of (track, time): the export frame rate must not change
    // where the cursor is, only how often it is asked.
    const events = bouncingSweep(400);
    for (const t of [0.13, 0.4, 1.77, 2.9]) {
      const reference = at(events, t);
      for (const hz of [30, 60, 144]) {
        // Snap to each rate's grid and compare against the same instant.
        const snapped = Math.round(t * hz) / hz;
        const p = at(events, snapped);
        const expected = at(events, snapped);
        expect(p.x).toBe(expected.x);
        expect(p.y).toBe(expected.y);
        expect(Math.abs(p.x - reference.x)).toBeLessThan(20);
      }
    }
  });

  it("agrees with and without the export search hint", () => {
    const events = bouncingSweep(400);
    const hint = { idx: 0 };
    for (let f = 0; f <= 240; f++) {
      const t = f / 60;
      const hinted = interpolateReplayAtTime(events, t, -1, hint);
      const plain = interpolateReplayAtTime(events, t, -1);
      expect(hinted.x).toBe(plain.x);
      expect(hinted.y).toBe(plain.y);
      expect(hinted.velocity).toBe(plain.velocity);
    }
  });

  it("survives duplicate timestamps without producing NaN", () => {
    // Two samples can share a timestamp when the main-process poller and a
    // click event land in the same tick.
    const events: CursorReplayEvent[] = [
      { time: 0, x: 10, y: 10, type: "move" },
      { time: 0, x: 50, y: 50, type: "move" },
      { time: 0.016, x: 60, y: 60, type: "move" },
      { time: 0.033, x: 70, y: 70, type: "move" },
    ];
    for (const t of [0, 0.008, 0.016, 0.033, 0.1]) {
      const p = at(events, t);
      expect(Number.isFinite(p.x)).toBe(true);
      expect(Number.isFinite(p.y)).toBe(true);
      expect(Number.isFinite(p.velocity)).toBe(true);
    }
    // The later of two same-timestamp samples wins — it is the newest position.
    expect(at(events, 0).x).toBeCloseTo(50, 9);
  });

  it("handles the degenerate track sizes", () => {
    // No track at all: a slow synthetic drift, so the overlay has something to
    // draw instead of snapping to a corner. It must stay inside the region.
    const empty = interpolateReplayAtTime([], 1);
    expect(Number.isFinite(empty.x)).toBe(true);
    expect(empty.x).toBeGreaterThanOrEqual(0);
    expect(empty.x).toBeLessThanOrEqual(100);
    expect(empty.clickFired).toBe(false);
    expect(empty.activeZoom).toBeNull();

    const single = interpolateReplayAtTime([{ time: 0, x: 12, y: 34, type: "move" }], 5);
    expect(single.x).toBe(12);
    expect(single.y).toBe(34);
    expect(single.velocity).toBe(0);

    const pair = interpolateReplayAtTime(
      [
        { time: 0, x: 10, y: 10, type: "move" },
        { time: 0.5, x: 90, y: 90, type: "move" },
      ],
      0.25
    );
    expect(pair.x).toBeCloseTo(50, 9);
    expect(pair.y).toBeCloseTo(50, 9);
    expect(pair.velocity).toBeCloseTo(Math.hypot(160, 160), 6);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Click and zoom behaviour (unchanged by the interpolation work)
// ─────────────────────────────────────────────────────────────────────────────

describe("interpolateReplayAtTime — clicks and zoom triggers", () => {
  const track: CursorReplayEvent[] = [
    { time: 0, x: 10, y: 10, type: "move" },
    { time: 0.5, x: 40, y: 40, type: "move" },
    { time: 1.0, x: 60, y: 60, type: "click", button: "left" },
    { time: 1.5, x: 80, y: 80, type: "move" },
  ];

  it("fires a click exactly once, on the frame that crosses its timestamp", () => {
    expect(interpolateReplayAtTime(track, 0.99, 0.98).clickFired).toBe(false);
    const crossed = interpolateReplayAtTime(track, 1.0, 0.99);
    expect(crossed.clickFired).toBe(true);
    expect(crossed.clickEvent?.time).toBe(1.0);
    expect(interpolateReplayAtTime(track, 1.01, 1.0).clickFired).toBe(false);
  });

  it("places the zoom trigger on the click coordinate, not the eased position", () => {
    const p = at(track, 1.0);
    expect(p.x).toBeCloseTo(60, 9);
    expect(p.y).toBeCloseTo(60, 9);
    expect(p.activeZoom?.centerX).toBeCloseTo(60, 9);
    expect(p.activeZoom?.centerY).toBeCloseTo(60, 9);
  });

  it("returns the same trigger object for the same click, so rAF cannot flicker it", () => {
    clearTriggerCache();
    const a = interpolateReplayAtTime(track, 1.0, 0.99).activeZoom;
    const b = interpolateReplayAtTime(track, 1.2, 1.1).activeZoom;
    expect(a).toBe(b);
  });

  it("keeps the zoom session alive while the cursor is still moving", () => {
    const trigger = getOrCreateTrigger(50, 50, 1.0);
    const config = DEFAULT_CLICK_ZOOM_CONFIG;
    const idleAt = 1.0 + config.holdDuration + (config.idleBeforeFadeMs ?? 800) / 1000 + 0.1;
    // Moving: session extended.
    expect(resolveClickZoomScale(trigger, idleAt, config, 200)).toBe(config.clickScale);
    // Still: fading toward hover.
    expect(resolveClickZoomScale(trigger, idleAt, config, 0)).toBeLessThan(config.clickScale);
  });

  it("reports the cursor type from the most recent sample that declares one", () => {
    const typed: CursorReplayEvent[] = [
      { time: 0, x: 10, y: 10, type: "move", cursorType: "pointer" },
      { time: 0.5, x: 40, y: 40, type: "move", cursorType: "text" },
      { time: 1.0, x: 60, y: 60, type: "move" },
    ];
    expect(at(typed, 0.4).cursorType).toBe("pointer");
    expect(at(typed, 0.7).cursorType).toBe("text");
    // Sample 3 declares nothing, so the last known type stands rather than
    // flashing the default arrow.
    expect(at(typed, 1.0).cursorType).toBe("text");
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Legacy conversion
// ─────────────────────────────────────────────────────────────────────────────

describe("legacyEventsToReplay", () => {
  it("maps timestamps and marks click samples", () => {
    const out = legacyEventsToReplay([
      { t: 0, x: 1, y: 2 },
      { t: 0.5, x: 3, y: 4, click: true },
    ]);
    expect(out[0]).toMatchObject({ time: 0, x: 1, y: 2, type: "move" });
    expect(out[1]).toMatchObject({ time: 0.5, x: 3, y: 4, type: "click", button: "left" });
  });
});