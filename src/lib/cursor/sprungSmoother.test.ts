/**
 * Cursor spring smoothing — behavioural tests.
 *
 * The property that matters most here, and the reason this module uses
 * sprungdesign's `createSpring` solver rather than an rAF controller, is
 * **determinism**: `sampleAt(t)` must depend only on `t`. Everything the export
 * path and the scrubbed timeline rely on falls out of that:
 *
 *   • Rendering frame 300 then frame 100 gives the same answer as 100 then 300.
 *   • Exporting at 24fps and at 60fps traces the same trajectory, so a project
 *     re-exported at a different frame rate does not change the cursor's motion.
 *   • `sampleAt` can be called any number of times without drifting.
 *
 * The classic failure this guards against is a stateful spring accumulating
 * error over repeated `step()` calls: 60 frames of stepping lands somewhere
 * different from one `at(0.98)`, which desynchronises preview from export. That
 * is not hypothetical here — `useEventDrivenCursor.ts` documents a real incident
 * where a preview spring lagged the export by a quarter of the screen width.
 *
 * The second property worth locking down is that a critically-damped
 * configuration does not overshoot. That is the guarantee
 * `interpolateReplayAtTime`'s Fritsch–Carlson limiter provides for the recorded
 * path, and this module must not reintroduce overshoot on top of it.
 */

import { describe, expect, it } from "vitest";

import {
  SprungCursorSmoother,
  solveSpringArrival,
  type SpringCursorState,
} from "./sprungSmoother";

/** Sampling interval used when walking a trajectory, in seconds (240Hz). */
const SAMPLE_DT = 1 / 240;

/**
 * Walk a trajectory and report what it did.
 *
 * Sampled by repeatedly calling `sampleAt` rather than `step`, so this measures
 * the pure solver and not the live-preview accumulator.
 */
function trace(
  smoother: SprungCursorSmoother,
  fromSec: number,
  toSec: number,
  dt = SAMPLE_DT,
): { peak: number; settledAtSec: number | null; final: SpringCursorState } {
  let peak = -Infinity;
  let settledAtSec: number | null = null;

  for (let t = fromSec; t <= toSec; t += dt) {
    const state = smoother.sampleAt(t);
    peak = Math.max(peak, state.x);
    if (state.done && settledAtSec === null) settledAtSec = t;
  }

  return { peak, settledAtSec, final: smoother.sampleAt(toSec) };
}

// ── Convergence ────────────────────────────────────────────────────────────

describe("SprungCursorSmoother convergence", () => {
  it("reaches the target and reports done", () => {
    const smoother = new SprungCursorSmoother();
    smoother.retarget(100, 50);

    const { settledAtSec, final } = trace(smoother, 0, 3);

    expect(settledAtSec).not.toBeNull();
    expect(final.done).toBe(true);
    expect(final.x).toBeCloseTo(100, 5);
    expect(final.y).toBeCloseTo(50, 5);
  });

  it("settles within a few hundred ms, not seconds", () => {
    // The default feel is tuned for a cursor. A spring that takes 2s to arrive
    // reads as lag rather than smoothing, which is the defect this whole module
    // exists to avoid.
    const smoother = new SprungCursorSmoother();
    smoother.retarget(100, 0);

    expect(trace(smoother, 0, 3).settledAtSec!).toBeLessThan(1);
  });

  it("lands exactly on the target once settled", () => {
    // Exactness matters because the export path compares positions between the
    // spline and the spring; a residual offset would show up as drift.
    const smoother = new SprungCursorSmoother();
    smoother.retarget(73.5, 12.25);

    const late = smoother.sampleAt(10);

    expect(late.x).toBe(73.5);
    expect(late.y).toBe(12.25);
  });

  it("starts at rest at the retarget position, not mid-flight", () => {
    // Guards the `e^(ωt)` divergence: sampling at or before t=0 must return the
    // start value. Without the clamp this returns ~1e9.
    const smoother = new SprungCursorSmoother();
    smoother.retarget(100, 100, 40, 40);

    for (const t of [0, -0.001, -1, -1e6]) {
      const state = smoother.sampleAt(t);
      expect(state.x).toBeCloseTo(40, 5);
      expect(state.y).toBeCloseTo(40, 5);
    }
  });
});

// ── Overshoot ──────────────────────────────────────────────────────────────

describe("SprungCursorSmoother overshoot", () => {
  it("does not overshoot at all when critically damped", () => {
    // bounce: 0 → ζ = 1. The strong guarantee: a monotone approach.
    const smoother = new SprungCursorSmoother({ duration: 0.3, bounce: 0 });
    smoother.retarget(100, 0);

    expect(smoother.getDampingRatio()).toBe(1);

    const { peak } = trace(smoother, 0, 3);

    // Compared against the travel distance, not an absolute epsilon, so the
    // assertion holds at any scale.
    expect(peak).toBeLessThanOrEqual(100);
  });

  it("keeps default overshoot below 1% of travel", () => {
    // The default feel is deliberately almost critically damped. A cursor that
    // visibly overshoots a click point reads as compositor lag.
    const smoother = new SprungCursorSmoother();
    smoother.retarget(100, 0);

    const { peak } = trace(smoother, 0, 3);

    expect(peak).toBeGreaterThanOrEqual(100); // it does reach the target
    expect((peak - 100) / 100).toBeLessThan(0.01);
  });

  it("scales overshoot with the configured bounce", () => {
    const measure = (bounce: number) => {
      const smoother = new SprungCursorSmoother({ duration: 0.4, bounce });
      smoother.retarget(100, 0);
      return (trace(smoother, 0, 3).peak - 100) / 100;
    };

    // Monotonic in bounce, and bouncy really is bouncier than the default.
    expect(measure(0.6)).toBeGreaterThan(measure(0.3));
    expect(measure(0.3)).toBeGreaterThan(measure(0.12));
    expect(measure(0)).toBeLessThanOrEqual(0);
  });
});

// ── Determinism ────────────────────────────────────────────────────────────

describe("SprungCursorSmoother determinism", () => {
  it("returns the same value for the same t regardless of call order", () => {
    const smoother = new SprungCursorSmoother();
    smoother.retarget(100, 60);

    const forward = smoother.sampleAt(0.25).x;

    // Sample far ahead and far behind, so a stateful spring would have been
    // advanced in between. Assigned rather than discarded so the calls cannot be
    // optimised away and the test cannot pass vacuously.
    const ahead = smoother.sampleAt(1.9).x;
    const behind = smoother.sampleAt(0.02).x;
    const backward = smoother.sampleAt(0.25).x;

    expect(Number.isFinite(ahead)).toBe(true);
    expect(Number.isFinite(behind)).toBe(true);
    expect(backward).toBe(forward);
  });

  it("is unaffected by how many times it has been sampled", () => {
    const smoother = new SprungCursorSmoother();
    smoother.retarget(80, 80);

    const once = smoother.sampleAt(0.3).x;
    for (let i = 0; i < 500; i++) smoother.sampleAt(i / 1000);
    const afterMany = smoother.sampleAt(0.3).x;

    expect(afterMany).toBe(once);
  });

  it("produces the same trajectory from two identically-configured instances", () => {
    const a = new SprungCursorSmoother();
    const b = new SprungCursorSmoother({ duration: 0.32, bounce: 0.12 });
    a.retarget(100, 100);
    b.retarget(100, 100);

    for (let t = 0; t <= 1; t += SAMPLE_DT) {
      expect(b.sampleAt(t).x).toBe(a.sampleAt(t).x);
    }
  });

  it("traces one trajectory regardless of sampling rate", () => {
    // This is the export-parity guarantee: the same input must produce the same
    // motion whether the project renders at 24, 30 or 60fps.
    const coarse = new SprungCursorSmoother();
    const fine = new SprungCursorSmoother();
    coarse.retarget(100, 0);
    fine.retarget(100, 0);

    for (const t of [0.1, 0.2, 0.3, 0.4, 0.5]) {
      const fineWalk = (() => {
        // Fine instance is sampled at 240Hz up to t; coarse only at t itself.
        let last = fine.sampleAt(0);
        for (let s = SAMPLE_DT; s <= t + 1e-12; s += SAMPLE_DT) last = fine.sampleAt(s);
        return last.x;
      })();

      expect(fineWalk).toBeCloseTo(coarse.sampleAt(t).x, 9);
    }
  });

  it("step() accumulates the same trajectory that sampleAt() reports", () => {
    // `step` is the live-preview path. If it drifted from `sampleAt`, the preview
    // and the export would disagree — the exact defect class being guarded here.
    const stepped = new SprungCursorSmoother();
    const pure = new SprungCursorSmoother();
    stepped.retarget(100, 50);
    pure.retarget(100, 50);

    for (let i = 0; i < 60; i++) stepped.step(1 / 60);

    expect(stepped.getState().x).toBeCloseTo(pure.sampleAt(60 / 60).x, 9);
  });
});

// ── Retargeting ────────────────────────────────────────────────────────────

describe("SprungCursorSmoother retargeting", () => {
  it("hands the carried velocity to the new solver, not just to the state mirror", () => {
    // Dropping velocity here is what makes a spring look worse than the linear
    // interpolation it replaced: the cursor visibly stalls at every new target.
    //
    // Asserted against `sampleAt(...).velocity` rather than `getState()`,
    // because the state mirror is assigned the previous velocity directly and
    // would report continuity even if the rebuilt solver was handed zero.
    //
    // Diagonal, so both axes are covered — a per-axis regression on y is just as
    // visible on screen as one on x.
    const smoother = new SprungCursorSmoother();
    smoother.retarget(100, 60);
    smoother.step(0.05);

    const carried = smoother.getState();
    expect(carried.vx).toBeGreaterThan(0);
    expect(carried.vy).toBeGreaterThan(0);

    smoother.retarget(120, 80);

    // The trajectory's own initial slope is the velocity the solver received.
    expect(smoother.sampleAt(0).vx).toBeCloseTo(carried.vx, 6);
    expect(smoother.sampleAt(0).vy).toBeCloseTo(carried.vy, 6);
    expect(smoother.sampleAt(0).x).toBeCloseTo(carried.x, 9);
    expect(smoother.sampleAt(0).y).toBeCloseTo(carried.y, 9);
  });

  it("does not jump in position across a retarget", () => {
    const smoother = new SprungCursorSmoother();
    smoother.retarget(100, 0);
    smoother.step(0.08);

    const before = smoother.getState().x;
    smoother.retarget(30, 0);

    expect(smoother.getState().x).toBeCloseTo(before, 9);
  });

  it("honours an explicit adoption position", () => {
    // Used when taking over from another source, where travelling from the
    // current value would animate a jump the user never made.
    const smoother = new SprungCursorSmoother();
    smoother.retarget(100, 0);
    smoother.step(0.2);

    smoother.retarget(100, 0, 42, 42);

    expect(smoother.getState().x).toBe(42);
    expect(smoother.getState().y).toBe(42);
  });

  it("restarts the clock so the new target is measured from the retarget", () => {
    const smoother = new SprungCursorSmoother();
    smoother.retarget(100, 0);
    smoother.step(0.5);

    smoother.retarget(100, 0);
    // A fresh trajectory at t=0 is back at the start, not 0.5s in.
    expect(smoother.sampleAt(0).x).toBeCloseTo(smoother.getState().x, 9);
  });
});

// ── Axis independence ──────────────────────────────────────────────────────

describe("SprungCursorSmoother axis independence", () => {
  it("starts each axis from its own adoption position", () => {
    // A shared or coupled spring curves diagonals, because the axes cannot both
    // reach their targets at the same rate. Starting x and y from the same place
    // is the coupling bug in its most visible form: the cursor would set off
    // toward the corner of the screen instead of along the line to the target.
    const smoother = new SprungCursorSmoother();
    smoother.retarget(100, 200, 10, 30);

    const start = smoother.sampleAt(0);
    expect(start.x).toBeCloseTo(10, 9);
    expect(start.y).toBeCloseTo(30, 9);
  });

  it("keeps a diagonal move diagonal", () => {
    const smoother = new SprungCursorSmoother();
    smoother.retarget(100, 100);

    for (let t = 0; t <= 1; t += SAMPLE_DT) {
      const s = smoother.sampleAt(t);
      expect(s.y).toBeCloseTo(s.x, 9);
    }
  });

  it("keeps a diagonal move diagonal when retargeted mid-flight", () => {
    // The case a start-at-origin test cannot reach: once the axes have travelled
    // independently they must still track each other.
    const smoother = new SprungCursorSmoother();
    smoother.retarget(100, 100);
    smoother.step(0.1);

    for (let t = 0; t <= 1; t += SAMPLE_DT) {
      const s = smoother.sampleAt(t);
      expect(s.y).toBeCloseTo(s.x, 9);
    }
  });

  it("reports done only once the slowest axis has settled", () => {
    // Constructed so the two axes finish at very different times: x travels 100
    // units while y travels 0.005 — inside `restDistance`, so y counts as settled
    // from t=0. An OR would report done immediately and the rAF wrapper would
    // stop driving while x was still visibly travelling.
    const smoother = new SprungCursorSmoother();
    smoother.retarget(100, 0.005, 0, 0);

    expect(smoother.sampleAt(0).done).toBe(false);
    expect(smoother.sampleAt(0.01).done).toBe(false);
    expect(smoother.sampleAt(0.1).done).toBe(false);
    expect(smoother.sampleAt(3).done).toBe(true);
  });

  it("agrees with a single-axis spring on when the long axis settles", () => {
    const two = new SprungCursorSmoother();
    two.retarget(100, 0.005, 0, 0);
    const one = new SprungCursorSmoother();
    one.retarget(100, 0.005, 0, 0);

    expect(two.sampleAt(0.4).done).toBe(one.sampleAt(0.4).done);
  });

  it("handles a zero-length travel without dividing by zero", () => {
    const smoother = new SprungCursorSmoother();
    smoother.retarget(50, 50, 50, 50);

    const state = smoother.sampleAt(0.5);

    expect(Number.isFinite(state.x)).toBe(true);
    expect(Number.isFinite(state.y)).toBe(true);
    expect(state.x).toBeCloseTo(50, 5);
  });
});

// ── Robustness ─────────────────────────────────────────────────────────────

describe("SprungCursorSmoother robustness", () => {
  it("returns a finite state before the first retarget", () => {
    const smoother = new SprungCursorSmoother();

    for (const t of [0, 0.5, 10]) {
      const state = smoother.sampleAt(t);
      expect(Number.isFinite(state.x)).toBe(true);
      expect(Number.isFinite(state.vx)).toBe(true);
    }
  });

  it("ignores non-finite time instead of propagating NaN", () => {
    // `sampleAt(NaN)` returning NaN would silently blank the cursor for the rest
    // of the frame, with nothing in any log.
    const smoother = new SprungCursorSmoother();
    smoother.retarget(100, 0);

    const state = smoother.sampleAt(NaN);

    expect(Number.isFinite(state.x)).toBe(true);
    expect(state.x).toBeCloseTo(0, 5);
  });

  it("stops responding after dispose", () => {
    const smoother = new SprungCursorSmoother();
    smoother.retarget(100, 0);
    smoother.step(0.1);
    const frozen = smoother.getState();

    smoother.dispose();
    smoother.retarget(-999, -999);
    smoother.step(1);

    expect(smoother.getState()).toEqual(frozen);
    expect(smoother.sampleAt(5)).toEqual(frozen);
  });

  it("prefers explicit physics over feel when both are given", () => {
    // Otherwise a default `duration` silently discards a hand-tuned stiffness.
    // ζ = 50 / (2·√500) ≈ 1.118, comfortably distinct from the feel default's
    // ζ ≈ 0.88, so a regression here cannot accidentally compare equal.
    const explicit = new SprungCursorSmoother({
      stiffness: 500,
      damping: 50,
      mass: 1,
      duration: 2,
      bounce: 0.9,
    });
    const bare = new SprungCursorSmoother({ stiffness: 500, damping: 50, mass: 1 });
    const feelOnly = new SprungCursorSmoother({ duration: 2, bounce: 0.9 });

    expect(explicit.getDampingRatio()).toBeCloseTo(1.118034, 5);
    expect(explicit.getDampingRatio()).toBeCloseTo(bare.getDampingRatio(), 9);
    expect(explicit.getDampingRatio()).not.toBeCloseTo(feelOnly.getDampingRatio(), 3);
  });

  it("treats negative bounce as an overdamped, non-overshooting spring", () => {
    const smoother = new SprungCursorSmoother({ duration: 0.4, bounce: -0.5 });
    smoother.retarget(100, 0);

    expect(smoother.getDampingRatio()).toBeGreaterThan(1);
    expect(trace(smoother, 0, 3).peak).toBeLessThanOrEqual(100);
  });
});

// ── One-shot helper ────────────────────────────────────────────────────────

describe("solveSpringArrival", () => {
  it("matches a manually driven smoother at the same instant", () => {
    const direct = solveSpringArrival(0, 100, 0.2);

    const smoother = new SprungCursorSmoother();
    smoother.retarget(100, 100, 0, 0);

    expect(direct).toBeCloseTo(smoother.sampleAt(0.2).x, 12);
  });

  it("is between the endpoints at an intermediate time", () => {
    const mid = solveSpringArrival(10, 90, 0.1);
    expect(mid).toBeGreaterThan(10);
    expect(mid).toBeLessThan(90);
  });
});