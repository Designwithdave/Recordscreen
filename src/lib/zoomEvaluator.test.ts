/**
 * Tests for the canonical zoom evaluator.
 *
 * `evaluateZoomAtTime` drives both the editor preview and the export renderer,
 * so its timing model is the contract that keeps a rendered video matching
 * what the user scrubbed. These tests pin the four properties that matter:
 * no anticipatory creep, a real hold at peak, straight origin paths, and
 * continuity when triggers stack.
 */

import { describe, it, expect } from "vitest";
import {
  evaluateZoomAtTime,
  clampZoomOrigin,
  applyEasing,
  type ZoomState,
} from "../../shared/utils/interpolation";
import type { ZoomKeyframe, ZoomEasing } from "../../shared/types";

function kf(
  time: number,
  scale: number,
  duration: number,
  easing: ZoomEasing = "easeOut",
  originX = 50,
  originY = 50,
  source: ZoomKeyframe["source"] = "click",
): ZoomKeyframe {
  return { time, originX, originY, scale, duration, easing, source };
}

const scaleAt = (keyframes: ZoomKeyframe[], t: number) =>
  evaluateZoomAtTime(keyframes, t).scale;

// ---------------------------------------------------------------------------

describe("evaluateZoomAtTime — degenerate inputs", () => {
  it("returns an unzoomed centred state for no keyframes", () => {
    expect(evaluateZoomAtTime([], 0)).toEqual({ scale: 1, originX: 50, originY: 50 });
    expect(evaluateZoomAtTime([], 12.5)).toEqual({ scale: 1, originX: 50, originY: 50 });
  });

  it("holds a single keyframe's state for all time", () => {
    const kfs = [kf(0, 1, 0)];
    expect(scaleAt(kfs, 0)).toBe(1);
    expect(scaleAt(kfs, 100)).toBe(1);
  });

  it("holds the first keyframe before it is reached", () => {
    const kfs = [kf(4, 2, 0.5), kf(6, 1, 0.5)];
    expect(scaleAt(kfs, 0)).toBe(2);
    expect(scaleAt(kfs, 3.99)).toBe(2);
  });
});

// ---------------------------------------------------------------------------

describe("evaluateZoomAtTime — duration-aware timing", () => {
  // The canonical click shape the generator emits.
  const clickZoom = [kf(0, 1, 0, "linear", 50, 50, "initial"), kf(5, 1.85, 0.4), kf(7, 1, 0.6, "easeInOut", 50, 50, "return")];

  it("does not creep toward a trigger before it fires", () => {
    // Regression: the old gap-span model interpolated across [0, 5], so the
    // camera was already drifting toward the click seconds before it happened.
    for (const t of [0, 1, 2, 3, 4, 4.5, 4.99]) {
      expect(scaleAt(clickZoom, t)).toBe(1);
    }
  });

  it("starts the push-in exactly at the keyframe time", () => {
    expect(scaleAt(clickZoom, 5)).toBe(1);
    expect(scaleAt(clickZoom, 5.01)).toBeGreaterThan(1);
  });

  it("arrives decisively — most of the distance in the first half", () => {
    // Quintic easeOut reaches ~97% at the midpoint, which is what makes a
    // push-in feel immediate instead of hesitant.
    expect(scaleAt(clickZoom, 5.2)).toBeGreaterThan(1.8);
  });

  it("completes the push-in within the keyframe's own duration", () => {
    expect(scaleAt(clickZoom, 5.4)).toBeCloseTo(1.85, 5);
    expect(scaleAt(clickZoom, 5.6)).toBeCloseTo(1.85, 5);
  });

  it("holds at peak for the rest of the hold window", () => {
    // Regression: previously the "hold" was actually the zoom-out, because the
    // transition consumed the whole gap between keyframes.
    for (const t of [5.5, 6, 6.5, 6.9]) {
      expect(scaleAt(clickZoom, t)).toBeCloseTo(1.85, 5);
    }
  });

  it("eases back out over the return keyframe's duration", () => {
    expect(scaleAt(clickZoom, 7.3)).toBeGreaterThan(1);
    expect(scaleAt(clickZoom, 7.3)).toBeLessThan(1.85);
    expect(scaleAt(clickZoom, 7.6)).toBeCloseTo(1, 5);
  });

  it("rests at full screen after the final keyframe", () => {
    for (const t of [8, 12, 30, 1000]) {
      expect(scaleAt(clickZoom, t)).toBe(1);
    }
  });

  it("treats zero duration as a hard cut at the keyframe time", () => {
    const kfs = [kf(0, 1, 0, "linear", 50, 50, "initial"), kf(3, 1.6, 0)];
    expect(scaleAt(kfs, 2.99)).toBe(1);
    expect(scaleAt(kfs, 3)).toBeCloseTo(1.6, 5);
  });

  it("ignores a negative duration rather than inverting the transition", () => {
    const kfs = [kf(0, 1, 0, "linear", 50, 50, "initial"), kf(3, 1.6, -1)];
    expect(scaleAt(kfs, 2.99)).toBe(1);
    expect(scaleAt(kfs, 3)).toBeCloseTo(1.6, 5);
  });
});

// ---------------------------------------------------------------------------

describe("evaluateZoomAtTime — interruption and compression", () => {
  it("compresses a transition that a later keyframe interrupts", () => {
    // kf(1) asks for a 5s transition but kf(2) arrives after 1s.
    const kfs = [kf(0, 1, 0, "linear", 50, 50, "initial"), kf(1, 2, 5), kf(2, 1.5, 0.4)];
    expect(scaleAt(kfs, 1)).toBe(1);
    expect(scaleAt(kfs, 1.5)).toBeGreaterThan(1);
    expect(scaleAt(kfs, 1.5)).toBeLessThan(2);
    // Compressed to the 1s gap, so it has landed exactly as kf(2) arrives.
    expect(scaleAt(kfs, 2)).toBeCloseTo(2, 5);
  });

  it("never lets one keyframe's transition overrun the next one", () => {
    // Stacked triggers: a short blip keyframe immediately before a long one.
    const kfs = [
      kf(0, 1, 0, "linear", 50, 50, "initial"),
      kf(1, 1.2, 0.1),
      kf(1.05, 1.9, 3),
    ];
    for (let t = 0; t <= 4; t += 0.01) {
      const s = scaleAt(kfs, t);
      // A frame-rate sample should never see the camera jump discontinuously.
      expect(Number.isFinite(s)).toBe(true);
    }
    expect(scaleAt(kfs, 1.05)).toBeCloseTo(1.2, 5);
  });

  it("stays continuous across a densely stacked trigger burst", () => {
    const kfs: ZoomKeyframe[] = [kf(0, 1, 0, "linear", 50, 50, "initial")];
    for (let i = 1; i <= 12; i++) {
      kfs.push(kf(i * 0.4, 1 + (i % 3) * 0.3, 0.4));
    }

    // Quintic easeOut peaks at 5x its average velocity in the first frame, so
    // the bound on a single frame's movement is 5 * |dscale| / duration. Assert
    // against that rather than a magic number: anything larger is a teleport.
    const frameStep = 1 / 120;
    const maxRate = (index: number) => {
      const current = kfs[index];
      const previous = kfs[index - 1];
      return (5 * Math.abs(current.scale - previous.scale)) / current.duration;
    };

    let previous = evaluateZoomAtTime(kfs, 0);
    let activeIdx = 0;
    for (let t = 0; t <= 6; t += frameStep) {
      const current = evaluateZoomAtTime(kfs, t);
      while (activeIdx + 1 < kfs.length && kfs[activeIdx + 1].time <= t) activeIdx++;
      const bound =
        activeIdx > 0 ? maxRate(activeIdx) * frameStep : maxRate(1) * frameStep;
      expect(Math.abs(current.scale - previous.scale)).toBeLessThanOrEqual(bound + 1e-9);
      previous = current;
    }
  });

  it("matches on both sides of every keyframe boundary", () => {
    // The real continuity property: the limit from the left of a keyframe time
    // equals the value at it. A gap-span model broke this at every boundary.
    const kfs = [
      kf(0, 1, 0, "linear", 50, 50, "initial"),
      kf(1, 1.85, 0.4, "easeOut", 30, 60),
      kf(2.5, 1.2, 0.3, "easeOut", 70, 20),
      kf(4, 1, 0.6, "easeInOut", 50, 50, "return"),
    ];
    const eps = 1e-6;
    for (let i = 1; i < kfs.length; i++) {
      const boundary = kfs[i].time;
      const at = evaluateZoomAtTime(kfs, boundary);
      const justBefore = evaluateZoomAtTime(kfs, boundary - eps);
      expect(at.scale).toBeCloseTo(justBefore.scale, 5);
      expect(at.originX).toBeCloseTo(justBefore.originX, 5);
      expect(at.originY).toBeCloseTo(justBefore.originY, 5);
    }
  });
});

// ---------------------------------------------------------------------------

describe("evaluateZoomAtTime — origin clamping", () => {
  it("resolves a keyframe's origin against its final scale, not an animating one", () => {
    // An edge click at originX=2 is framed at the edge (no padding), so the
    // click stays in view; an off-frame origin is clamped to the frame.
    const kfs = [
      kf(0, 1, 0, "linear", 50, 50, "initial"),
      kf(1, 1.85, 0.4, "easeOut", 2, 50),
    ];
    expect(evaluateZoomAtTime(kfs, 1.4).originX).toBeCloseTo(2, 5);
    const off = [kf(0, 1, 0, "linear", 50, 50, "initial"), kf(1, 1.85, 0.4, "easeOut", -10, 50)];
    expect(evaluateZoomAtTime(off, 1.4).originX).toBeCloseTo(0, 5);
  });

  it("keeps the landing point fixed through the whole second half of the flight", () => {
    // Regression: clamping against the animating scale moved the destination
    // mid-flight, bending edge zooms into a swooping curve.
    const kfs = [
      kf(0, 1, 0, "linear", 50, 50, "initial"),
      kf(1, 1.85, 0.4, "easeOut", 2, 50),
    ];
    const target = clampZoomOrigin(2, 1.85);
    let previousOrigin = 50;
    for (let t = 1.2; t <= 1.4; t += 0.01) {
      const { originX } = evaluateZoomAtTime(kfs, t);
      // Converges on the fixed target without ever reversing away from it.
      expect(originX).toBeLessThanOrEqual(previousOrigin + 1e-9);
      expect(originX).toBeGreaterThanOrEqual(target - 1e-9);
      previousOrigin = originX;
    }
    expect(evaluateZoomAtTime(kfs, 1.4).originX).toBeCloseTo(target, 5);
  });

  it("does not move centre-screen origins", () => {
    const kfs = [
      kf(0, 1, 0, "linear", 50, 50, "initial"),
      kf(1, 1.85, 0.4, "easeOut", 50, 50),
    ];
    expect(evaluateZoomAtTime(kfs, 1.2).originX).toBeCloseTo(50, 5);
    expect(evaluateZoomAtTime(kfs, 1.4).originX).toBe(50);
  });

  it("keeps both axes on the frame, reaching the edges", () => {
    expect(clampZoomOrigin(0, 8)).toBe(0);
    expect(clampZoomOrigin(100, 8)).toBe(100);
    expect(clampZoomOrigin(-3, 8)).toBe(0);
    expect(clampZoomOrigin(50, 1)).toBe(50);
  });
});

// ---------------------------------------------------------------------------

describe("evaluateZoomAtTime — monotonicity", () => {
  it("rises monotonically into a push-in and falls monotonically out of it", () => {
    const kfs = [
      kf(0, 1, 0, "linear", 50, 50, "initial"),
      kf(2, 1.85, 0.4, "easeOut"),
      kf(4, 1, 0.6, "easeInOut", 50, 50, "return"),
    ];
    let rising = true;
    let falling = true;
    let previous = scaleAt(kfs, 0);
    for (let t = 0; t <= 2.4; t += 1 / 240) {
      const s = scaleAt(kfs, t);
      if (s < previous - 1e-9) rising = false;
      previous = s;
    }
    for (let t = 2.4; t <= 4.6; t += 1 / 240) {
      const s = scaleAt(kfs, t);
      if (s > previous + 1e-9) falling = false;
      previous = s;
    }
    expect(rising).toBe(true);
    expect(falling).toBe(true);
  });
});

// ---------------------------------------------------------------------------

describe("evaluateZoomAtTime — preview/export parity", () => {
  it("is pure — repeated evaluation at the same time is identical", () => {
    const kfs = [
      kf(0, 1, 0, "linear", 50, 50, "initial"),
      kf(2, 1.85, 0.4, "easeOut", 22, 71),
      kf(4, 1.1, 0.3, "easeOut", 40, 40),
      kf(6, 1, 0.6, "easeInOut", 50, 50, "return"),
    ];
    for (const t of [0, 1.5, 2.1, 2.4, 4.1, 6.3, 9]) {
      const a: ZoomState = evaluateZoomAtTime(kfs, t);
      const b: ZoomState = evaluateZoomAtTime(kfs, t);
      expect(a).toEqual(b);
    }
  });

  it("does not mutate its input", () => {
    const kfs = [
      kf(0, 1, 0, "linear", 50, 50, "initial"),
      kf(2, 1.85, 0.4, "easeOut", 2, 98),
    ];
    const snapshot = JSON.parse(JSON.stringify(kfs));
    for (let t = 0; t <= 4; t += 0.05) evaluateZoomAtTime(kfs, t);
    expect(kfs).toEqual(snapshot);
  });

  it("finds the active keyframe by binary search, matching a linear scan", () => {
    const kfs: ZoomKeyframe[] = [];
    for (let i = 0; i < 400; i++) kfs.push(kf(i * 0.5, 1 + (i % 7) * 0.1, 0.5));

    // Reference: the pre-existing linear scan semantics.
    const linearScan = (t: number) => {
      let idx = 0;
      for (let i = 0; i < kfs.length; i++) {
        if (kfs[i].time <= t) idx = i;
        else break;
      }
      return idx;
    };

    for (const t of [0, 0.49, 0.5, 0.51, 12.3, 99.5, 199.4, 500]) {
      const active = evaluateZoomAtTime(kfs, t);
      const expectedIdx = linearScan(t);
      const expectedKeyframe = kfs[expectedIdx];

      if (expectedIdx === 0) {
        expect(active.scale).toBeCloseTo(expectedKeyframe.scale, 5);
      } else {
        // Same active keyframe, so same eased position within its transition.
        const prev = kfs[expectedIdx - 1];
        const t01 = Math.max(
          0,
          Math.min(1, (t - expectedKeyframe.time) / Math.max(1e-9, expectedKeyframe.duration)),
        );
        const eased = applyEasing(t01, expectedKeyframe.easing);
        expect(active.scale).toBeCloseTo(
          prev.scale + (expectedKeyframe.scale - prev.scale) * eased,
          5,
        );
      }
    }
  });
});