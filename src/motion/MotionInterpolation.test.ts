import { describe, expect, it } from "vitest";
import { calculateSpeed, computeAdaptiveSmoothingFactor, timeWeightedInterpolation } from "./MotionInterpolation";
import { normalizeConfig } from "./motionTypes";

const pt = (x: number, y: number, timestamp: number) => ({ x, y, timestamp });

describe("calculateSpeed", () => {
  it("computes distance, deltaTime and speed", () => {
    const r = calculateSpeed(pt(0, 0, 10), pt(30, 40, 20));
    expect(r.distance).toBe(50);
    expect(r.deltaTime).toBe(10);
    expect(r.speed).toBe(5);
  });

  it("clamps deltaTime to avoid division by zero", () => {
    const r = calculateSpeed(pt(0, 0, 10), pt(30, 0, 10));
    expect(r.deltaTime).toBe(0.001);
    expect(r.speed).toBe(30000);
  });
});

describe("computeAdaptiveSmoothingFactor", () => {
  const adaptive = normalizeConfig({ legacy: { adaptive: true } });
  const linear = normalizeConfig({ legacy: { adaptive: false } });

  it("returns strength/100 when adaptive is off", () => {
    expect(computeAdaptiveSmoothingFactor(123, linear)).toBe(0.5);
  });

  it("uses the slow branch at low speed", () => {
    expect(computeAdaptiveSmoothingFactor(0, adaptive)).toBe(0.5);
  });

  it("uses the fast branch at high speed", () => {
    expect(computeAdaptiveSmoothingFactor(50, adaptive)).toBeCloseTo(0.02, 10);
  });

  it("interpolates between thresholds in the middle range", () => {
    expect(computeAdaptiveSmoothingFactor(25, adaptive)).toBeCloseTo(0.09, 10);
  });
});

describe("timeWeightedInterpolation", () => {
  const points = [pt(0, 0, 0), pt(100, 0, 10)];

  it("returns null for an empty list", () => {
    expect(timeWeightedInterpolation([], 0)).toBeNull();
  });

  it("returns the only point for a single-point list", () => {
    const p = pt(5, 5, 10);
    expect(timeWeightedInterpolation([p], 100)).toBe(p);
  });

  it("clamps to the first point before the range", () => {
    expect(timeWeightedInterpolation(points, -1)).toBe(points[0]);
  });

  it("clamps to the last point after the range", () => {
    expect(timeWeightedInterpolation(points, 999)).toBe(points[1]);
  });

  it("smoothsteps between the bracketing points", () => {
    const r = timeWeightedInterpolation(points, 5);
    expect(r).toEqual({ x: 50, y: 0, timestamp: 5 });
  });

  it("falls back to the after-point on a zero span", () => {
    expect(timeWeightedInterpolation([pt(0, 0, 0), pt(10, 0, 5), pt(20, 0, 5)], 5)).toEqual({ x: 20, y: 0, timestamp: 5 });
  });
});