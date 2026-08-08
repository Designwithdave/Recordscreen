import { describe, expect, it } from "vitest";
import { generateCatmullRomSpline, computeSegmentsPerSpan } from "./SplineGenerator";

const pt = (x: number, y: number, timestamp: number) => ({ x, y, timestamp });

describe("generateCatmullRomSpline", () => {
  it("copies the input for fewer than two points", () => {
    const single = [pt(1, 2, 0)];
    expect(generateCatmullRomSpline(single, 8)).toEqual(single);
    expect(generateCatmullRomSpline([], 8)).toEqual([]);
  });

  it("produces a linear interpolation for a 2-point input", () => {
    const points = [pt(0, 0, 0), pt(10, 20, 10)];
    const out = generateCatmullRomSpline(points, 2);
    expect(out).toEqual([
      { x: 0, y: 0, timestamp: 0 },
      { x: 5, y: 10, timestamp: 5 },
      { x: 10, y: 20, timestamp: 10 },
    ]);
  });

  it("produces a valid Catmull-Rom span with mirrored endpoints for 3 points", () => {
    const points = [pt(0, 0, 0), pt(5, 5, 1), pt(10, 0, 2)];
    const out = generateCatmullRomSpline(points, 2);
    expect(out.length).toBe((points.length - 1) * 2 + 1);
    expect(out[0]).toEqual(points[0]);
    expect(out.at(-1)).toEqual(points.at(-1));
    out.forEach((p) => {
      expect(Number.isFinite(p.x)).toBe(true);
      expect(Number.isFinite(p.y)).toBe(true);
      expect(Number.isFinite(p.timestamp)).toBe(true);
    });
  });

  it("matches the documented output length (n-1)*segments + 1", () => {
    const points = [pt(0, 0, 0), pt(5, 5, 1), pt(10, 0, 2), pt(15, 5, 3)];
    const segments = 3;
    const out = generateCatmullRomSpline(points, segments);
    expect(out.length).toBe((points.length - 1) * segments + 1);
    expect(out[0]).toEqual(points[0]);
    expect(out.at(-1)).toEqual(points.at(-1));
  });
});

describe("computeSegmentsPerSpan", () => {
  it("maps smoothing strength into a bounded segment count", () => {
    expect(computeSegmentsPerSpan(0)).toBe(8);
    expect(computeSegmentsPerSpan(50)).toBe(14);
    expect(computeSegmentsPerSpan(100)).toBe(20);
  });

  it("never returns fewer than two segments", () => {
    expect(computeSegmentsPerSpan(0, 0)).toBe(2);
    expect(computeSegmentsPerSpan(0, 1)).toBe(2);
  });
});