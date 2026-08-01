import { describe, expect, it } from "vitest";
import { CursorRingBuffer, CursorSmoothingEngine, RealtimeCursorSmoother } from "./CursorSmoothingEngine";
import { DEFAULT_SMOOTHING_CONFIG } from "./motionTypes";

const point = (x: number, y: number, timestamp: number) => ({ x, y, timestamp });

describe("CursorSmoothingEngine", () => {
  it("keeps a bounded ring buffer in chronological order", () => {
    const buffer = new CursorRingBuffer(3);
    [0, 1, 2, 3].forEach((x) => buffer.push(point(x, 0, x)));
    expect(buffer.size).toBe(3);
    expect(buffer.toArray().map((p) => p.x)).toEqual([1, 2, 3]);
  });

  it("does not overshoot a straight-line track", () => {
    const engine = new CursorSmoothingEngine();
    const result = engine.generateSmoothedPath(
      Array.from({ length: 20 }, (_, i) => ({ t: i / 120, x: i * 10, y: i * 4 })),
      { ...DEFAULT_SMOOTHING_CONFIG, intensity: 0.9, strength: 90 },
    );
    result.smoothedPath.forEach((p) => {
      expect(p.x).toBeGreaterThanOrEqual(-0.001);
      expect(p.x).toBeLessThanOrEqual(190.001);
      expect(p.y).toBeGreaterThanOrEqual(-0.001);
      expect(p.y).toBeLessThanOrEqual(76.001);
    });
  });

  it("lands on a click target with a reduced lag budget", () => {
    const engine = new CursorSmoothingEngine();
    const config = engine.getClickAwareConfig({ intensity: 0.9, maxLagPixels: 20 }, { timestamp: 1, x: 100, y: 100 });
    expect(config.intensity).toBeLessThanOrEqual(0.28);
    expect(config.maxLagPixels).toBeLessThanOrEqual(8);
  });

  it("clamps real-time presentation lag", () => {
    const smoother = new RealtimeCursorSmoother({ ...DEFAULT_SMOOTHING_CONFIG, intensity: 0.95, maxLagPixels: 20 });
    smoother.push(point(0, 0, 0));
    const state = smoother.push(point(1000, 0, 1 / 120));
    expect(Math.hypot(state.position.x - 1000, state.position.y)).toBeLessThanOrEqual(20.001);
  });

  it("samples a post-processed path in under 2ms", () => {
    const engine = new CursorSmoothingEngine();
    const result = engine.generateSmoothedPath(Array.from({ length: 2400 }, (_, i) => ({ t: i / 120, x: i % 400, y: (i * 3) % 300 })));
    const start = performance.now();
    for (let i = 0; i < 60; i++) engine.sampleAt(result.smoothedPath, i / 60);
    expect(performance.now() - start).toBeLessThan(2);
  });
});
