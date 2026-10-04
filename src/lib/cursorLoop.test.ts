import { describe, expect, it } from "vitest";
import type { NativeCursorSample } from "./nativeBridge";
import {
  buildLoopedCursorDataset,
  buildLoopedCursorTelemetry,
  computeLoopTailPlan,
  FREEZE_DURATION_MS,
  MIN_LOOP_TAIL_MS,
  RETURN_STEPS,
  SETTLE_DURATION_MS,
} from "./cursorLoop";

/** 60 Hz telemetry walking left→right across the capture region. */
function makeSamples(durationSec = 10): NativeCursorSample[] {
  const count = Math.round(durationSec * 60);
  return Array.from({ length: count }, (_, i) => ({
    t: i / 60,
    x: (i / (count - 1)) * 100,
    y: 50,
    cursorType: "default",
  }));
}

/**
 * Loop budgets must leave room for the tail *after* absorbing the source, and
 * the return leg caps at 2.5s — so a 10s source is paired with an 11.2s loop
 * (1.2s of slack) to exercise the exact-duration path.
 */
const SOURCE_SEC = 10;
const LOOP_MS = 11_200;

describe("computeLoopTailPlan", () => {
  it("absorbs slack into the return leg so the loop hits its budget", () => {
    // 10s of source, 12s loop → 2s of tail, minus freeze and settle.
    const plan = computeLoopTailPlan(10_000, 12_000);
    expect(plan.feasible).toBe(true);
    expect(plan.freezeMs).toBe(FREEZE_DURATION_MS);
    expect(plan.settleMs).toBe(SETTLE_DURATION_MS);
    expect(plan.returnMs).toBe(2000 - FREEZE_DURATION_MS - SETTLE_DURATION_MS);
  });

  it("totals the requested duration exactly", () => {
    const plan = computeLoopTailPlan(5_000, 7_500);
    expect(plan.freezeMs + plan.returnMs + plan.settleMs).toBe(2500);
  });

  it("caps a very long return so the cursor does not drift for many seconds", () => {
    const plan = computeLoopTailPlan(1000, 60_000);
    expect(plan.returnMs).toBe(2500);
  });

  it("reports infeasible when the budget cannot fit a presentable tail", () => {
    expect(computeLoopTailPlan(10_000, 10_500).feasible).toBe(false);
    expect(computeLoopTailPlan(10_000, 10_000).feasible).toBe(false);
    expect(computeLoopTailPlan(10_000, 9_000).feasible).toBe(false);
  });

  it("reports infeasible for a budget exactly one millisecond short", () => {
    const plan = computeLoopTailPlan(1000, 1000 + MIN_LOOP_TAIL_MS - 1);
    expect(plan.feasible).toBe(false);
  });

  it("is feasible at exactly the minimum budget", () => {
    const plan = computeLoopTailPlan(1000, 1000 + MIN_LOOP_TAIL_MS);
    expect(plan.feasible).toBe(true);
    expect(plan.returnMs).toBeGreaterThan(0);
  });
});

describe("buildLoopedCursorTelemetry", () => {
  it("appends exactly RETURN_STEPS + 2 tail samples", () => {
    const samples = makeSamples();
    const looped = buildLoopedCursorTelemetry(samples, LOOP_MS);
    expect(looped.length).toBe(samples.length + RETURN_STEPS + 2);
  });

  it("closes the seam — the last position equals the first", () => {
    const looped = buildLoopedCursorTelemetry(makeSamples(), LOOP_MS);
    const first = looped[0];
    const last = looped[looped.length - 1];
    expect(last.x).toBeCloseTo(first.x, 10);
    expect(last.y).toBeCloseTo(first.y, 10);
  });

  it("keeps timestamps strictly ascending", () => {
    const looped = buildLoopedCursorTelemetry(makeSamples(), LOOP_MS);
    for (let i = 1; i < looped.length; i++) {
      expect(looped[i].t).toBeGreaterThan(looped[i - 1].t);
    }
  });

  it("ends at the requested loop duration", () => {
    const looped = buildLoopedCursorTelemetry(makeSamples(SOURCE_SEC), LOOP_MS);
    expect(looped[looped.length - 1].t).toBeCloseTo(LOOP_MS / 1000, 6);
  });

  it("holds position through the freeze window", () => {
    const samples = makeSamples();
    const endX = samples[samples.length - 1].x;
    const looped = buildLoopedCursorTelemetry(samples, LOOP_MS);
    const freezeEndSec = (samples[samples.length - 1].t * 1000 + FREEZE_DURATION_MS) / 1000;
    const duringFreeze = looped.filter((s) => s.t <= freezeEndSec + 1e-9);
    for (const sample of duringFreeze.slice(samples.length)) {
      expect(sample.x).toBeCloseTo(endX, 10);
    }
  });

  it("carries the cursor type across the tail so a theme does not reset", () => {
    const looped = buildLoopedCursorTelemetry(makeSamples(), LOOP_MS);
    for (const sample of looped.slice(makeSamples().length)) {
      expect(sample.cursorType).toBe("default");
    }
  });

  it("emits no click or scroll events in the authored tail", () => {
    const looped = buildLoopedCursorTelemetry(makeSamples(), LOOP_MS);
    for (const sample of looped.slice(makeSamples().length)) {
      expect(sample.click).toBeUndefined();
      expect(sample.scroll).toBeUndefined();
    }
  });

  it("returns the source unchanged when the budget is too small", () => {
    const samples = makeSamples(SOURCE_SEC);
    const looped = buildLoopedCursorTelemetry(samples, 10_500);
    expect(looped).toHaveLength(samples.length);
  });

  it("returns an empty array for empty input", () => {
    expect(buildLoopedCursorTelemetry([], LOOP_MS)).toEqual([]);
  });

  it("handles a single sample without producing NaN", () => {
    const looped = buildLoopedCursorTelemetry([{ t: 0.5, x: 20, y: 30 }], 5_000);
    for (const sample of looped) {
      expect(Number.isFinite(sample.x)).toBe(true);
      expect(Number.isFinite(sample.y)).toBe(true);
      expect(Number.isFinite(sample.t)).toBe(true);
    }
  });

  it("sorts unordered input and does not mutate it", () => {
    const samples = makeSamples(10);
    const shuffled = [samples[7], samples[2], samples[59], samples[0]];
    const snapshot = shuffled.map((s) => s.t);
    const looped = buildLoopedCursorTelemetry(shuffled, LOOP_MS);
    for (let i = 1; i < looped.length; i++) {
      expect(looped[i].t).toBeGreaterThan(looped[i - 1].t);
    }
    expect(shuffled.map((s) => s.t)).toEqual(snapshot);
  });

  it("eases the return so the glide starts and ends at rest", () => {
    const samples = makeSamples();
    const looped = buildLoopedCursorTelemetry(samples, LOOP_MS);
    const tail = looped.slice(samples.length);
    const returnLeg = tail.slice(1, RETURN_STEPS + 1);

    const stepAt = (i: number) => Math.abs(returnLeg[i].x - returnLeg[i - 1].x);
    // First and last steps are the shortest: zero velocity at both ends.
    expect(stepAt(1)).toBeLessThan(stepAt(Math.floor(returnLeg.length / 2)));
    expect(stepAt(returnLeg.length - 1)).toBeLessThan(stepAt(Math.floor(returnLeg.length / 2)));
  });
});

describe("buildLoopedCursorDataset", () => {
  const baseDataset = () => ({
    version: 2 as const,
    sessionId: "s1",
    duration: 1,
    sampleRate: 60,
    dpi: 1,
    region: { x: 0, y: 0, width: 1920, height: 1080 },
    samples: makeSamples(),
    clicks: [] as NativeCursorSample[],
    scrolls: [] as NativeCursorSample[],
    source: { type: "screen" as const, name: "Screen" },
  });

  it("reports seamless and extends duration to the loop length", () => {
    const result = buildLoopedCursorDataset(baseDataset(), LOOP_MS / 1000);
    expect(result.seamless).toBe(true);
    expect(result.dataset.duration).toBeCloseTo(LOOP_MS / 1000, 6);
    expect(result.dataset.samples.length).toBeGreaterThan(baseDataset().samples.length);
  });

  it("passes the dataset through when no tail fits", () => {
    const result = buildLoopedCursorDataset(baseDataset(), 1);
    expect(result.seamless).toBe(false);
    expect(result.dataset.samples).toHaveLength(baseDataset().samples.length);
  });

  it("re-derives clicks and scrolls from the looped samples", () => {
    const dataset = baseDataset();
    dataset.samples[10] = { ...dataset.samples[10], click: true };
    dataset.clicks = [dataset.samples[10]];

    const result = buildLoopedCursorDataset(dataset, LOOP_MS / 1000);
    expect(result.dataset.clicks).toHaveLength(1);
    expect(result.dataset.clicks[0].t).toBeCloseTo(dataset.samples[10].t, 10);
  });

  it("drops click times that pointed past the end of the source", () => {
    const dataset = baseDataset();
    // A click at 10s in a 1s dataset — stale index that must not survive.
    dataset.clicks = [{ t: 10, x: 5, y: 5, click: true }];
    const result = buildLoopedCursorDataset(dataset, LOOP_MS / 1000);
    expect(result.dataset.clicks).toHaveLength(0);
  });
});