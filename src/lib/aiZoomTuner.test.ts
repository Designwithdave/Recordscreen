import { describe, it, expect } from "vitest";
import type { CursorDataset } from "./nativeBridge";
import { computeCursorDatasetStats, computeLocalZoomRecommendation } from "./aiZoomTuner";

function makeDataset(samples: CursorDataset["samples"], duration: number): CursorDataset {
  const sorted = [...samples].sort((a, b) => a.t - b.t);
  return {
    version: 2,
    sessionId: "test",
    duration,
    sampleRate: 60,
    dpi: 1,
    region: { x: 0, y: 0, width: 1920, height: 1080 },
    samples: sorted,
    clicks: sorted.filter((s) => s.click),
    scrolls: sorted.filter((s) => s.scroll),
    source: { type: "screen", name: "Test" },
  };
}

describe("computeCursorDatasetStats", () => {
  it("computes basic stats for a short click-heavy recording", () => {
    const samples = [
      { t: 0, x: 10, y: 20, velocity: 0, hover: true, cursorType: "default" },
      { t: 1, x: 15, y: 25, velocity: 10, click: true, cursorType: "pointer" },
      { t: 2, x: 80, y: 80, velocity: 50, cursorType: "default" },
      { t: 3, x: 85, y: 85, velocity: 5, scroll: true, cursorType: "default" },
    ];
    const dataset = makeDataset(samples, 4);
    const stats = computeCursorDatasetStats(dataset);

    expect(stats.durationSeconds).toBe(4);
    expect(stats.totalSamples).toBe(4);
    expect(stats.totalClicks).toBe(1);
    expect(stats.totalScrolls).toBe(1);
    expect(stats.clicksPerMinute).toBeCloseTo(15);
    expect(stats.scrollsPerMinute).toBeCloseTo(15);
    expect(stats.meanVelocity).toBeCloseTo(16.25);
    expect(stats.maxVelocity).toBe(50);
    expect(stats.hoverTimeRatio).toBeCloseTo(0.25);
    expect(stats.motionIntentCount).toBe(0);
  });

  it("counts motion-intent events and cursor types", () => {
    const samples = [
      { t: 0, x: 50, y: 50, motionIntent: "approach_stop" as const, cursorType: "pointer" },
      { t: 1, x: 50, y: 50, motionIntent: "direction_change" as const, cursorType: "pointer" },
      { t: 2, x: 50, y: 50, cursorType: "text" },
    ];
    const stats = computeCursorDatasetStats(makeDataset(samples, 3));

    expect(stats.motionIntentCount).toBe(2);
    expect(stats.cursorTypes).toEqual({ pointer: 2, text: 1 });
  });

  it("handles empty datasets without crashing", () => {
    const stats = computeCursorDatasetStats(makeDataset([], 0.1));

    expect(stats.totalSamples).toBe(0);
    expect(stats.meanVelocity).toBe(0);
    expect(stats.hoverTimeRatio).toBe(0);
    expect(stats.regionThirds.center).toBe(0);
  });
});

describe("computeLocalZoomRecommendation", () => {
  it("returns values within valid ranges", () => {
    const samples = [
      { t: 0, x: 50, y: 50, velocity: 20, hover: true },
      { t: 1, x: 55, y: 55, velocity: 30, click: true },
      { t: 2, x: 60, y: 60, velocity: 25 },
    ];
    const stats = computeCursorDatasetStats(makeDataset(samples, 3));
    const rec = computeLocalZoomRecommendation(stats);

    expect(rec.clickZoomStrength).toBeGreaterThanOrEqual(1.1);
    expect(rec.clickZoomStrength).toBeLessThanOrEqual(3.2);
    expect(rec.hoverZoomStrength).toBeGreaterThanOrEqual(1.0);
    expect(rec.hoverZoomStrength).toBeLessThanOrEqual(1.6);
    expect(rec.clickZoomHold).toBeGreaterThanOrEqual(0.8);
    expect(rec.clickZoomHold).toBeLessThanOrEqual(4.0);
    expect(rec.reasoning.length).toBeGreaterThan(0);
  });

  it("reduces click zoom for dense click recordings", () => {
    const sparseSamples = Array.from({ length: 10 }, (_, i) => ({
      t: i,
      x: 50,
      y: 50,
      velocity: 10,
      click: i === 5,
    }));
    const denseSamples = Array.from({ length: 120 }, (_, i) => ({
      t: i * 0.25,
      x: 50,
      y: 50,
      velocity: 10,
      click: i % 10 === 0,
    }));

    const sparse = computeLocalZoomRecommendation(computeCursorDatasetStats(makeDataset(sparseSamples, 10)));
    const dense = computeLocalZoomRecommendation(computeCursorDatasetStats(makeDataset(denseSamples, 30)));

    expect(dense.clickZoomStrength).toBeLessThan(sparse.clickZoomStrength);
  });
});
