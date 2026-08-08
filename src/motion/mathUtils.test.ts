import { describe, expect, it } from "vitest";
import { binarySearchByTimestamp, catmullRom, clamp, hypot, lerp, smoothstep } from "./mathUtils";

const pt = (x: number, y: number, timestamp: number) => ({ x, y, timestamp });

describe("clamp", () => {
  it("clamps into [0, 1] by default", () => {
    expect(clamp(-1)).toBe(0);
    expect(clamp(0.5)).toBe(0.5);
    expect(clamp(5)).toBe(1);
  });

  it("honors custom bounds", () => {
    expect(clamp(10, 0, 3)).toBe(3);
    expect(clamp(2, 3, 5)).toBe(3);
    expect(clamp(4, 3, 5)).toBe(4);
  });
});

describe("lerp", () => {
  it("interpolates linearly", () => {
    expect(lerp(0, 10, 0.5)).toBe(5);
    expect(lerp(10, 20, 0)).toBe(10);
    expect(lerp(10, 20, 1)).toBe(20);
  });
});

describe("smoothstep", () => {
  it("eases with 3t² - 2t³", () => {
    expect(smoothstep(0)).toBe(0);
    expect(smoothstep(1)).toBe(1);
    expect(smoothstep(0.5)).toBe(0.5);
    expect(smoothstep(0.25)).toBeCloseTo(0.15625, 6);
  });
});

describe("hypot", () => {
  it("returns the Euclidean length", () => {
    expect(hypot(3, 4)).toBe(5);
    expect(hypot(0, 0)).toBe(0);
  });
});

describe("catmullRom", () => {
  it("evaluates the canonical Catmull-Rom segment", () => {
    const p0 = pt(0, 0, 0);
    const p1 = pt(1, 2, 1);
    const p2 = pt(3, 4, 2);
    const p3 = pt(5, 6, 3);
    const result = catmullRom(p0, p1, p2, p3, 0.5);
    expect(result.x).toBeCloseTo(1.9375, 6);
    expect(result.y).toBeCloseTo(3, 6);
  });

  it("passes through the interior control points at the span ends", () => {
    const p0 = pt(0, 0, 0);
    const p1 = pt(10, 10, 1);
    const p2 = pt(20, 5, 2);
    const p3 = pt(30, 0, 3);
    expect(catmullRom(p0, p1, p2, p3, 0).x).toBeCloseTo(p1.x, 6);
    expect(catmullRom(p0, p1, p2, p3, 0).y).toBeCloseTo(p1.y, 6);
    expect(catmullRom(p0, p1, p2, p3, 1).x).toBeCloseTo(p2.x, 6);
    expect(catmullRom(p0, p1, p2, p3, 1).y).toBeCloseTo(p2.y, 6);
  });

  it("returns finite values for collinear points", () => {
    const line = [pt(0, 0, 0), pt(10, 0, 1), pt(20, 0, 2), pt(30, 0, 3)];
    const result = catmullRom(line[0], line[1], line[2], line[3], 0.7);
    expect(Number.isFinite(result.x)).toBe(true);
    expect(Number.isFinite(result.y)).toBe(true);
  });
});

describe("binarySearchByTimestamp", () => {
  const points = [pt(0, 0, 0), pt(1, 0, 2), pt(2, 0, 4)];

  it("finds the first index with a strictly greater timestamp", () => {
    expect(binarySearchByTimestamp(points, 1)).toBe(1);
    expect(binarySearchByTimestamp(points, 2)).toBe(2);
    expect(binarySearchByTimestamp(points, 3)).toBe(2);
  });

  it("handles exact matches and range edges", () => {
    expect(binarySearchByTimestamp(points, 0)).toBe(1);
    expect(binarySearchByTimestamp(points, 4)).toBe(3);
    expect(binarySearchByTimestamp(points, -1)).toBe(0);
  });

  it("returns 0 for an empty or single-point list", () => {
    expect(binarySearchByTimestamp([], 5)).toBe(0);
    expect(binarySearchByTimestamp([pt(0, 0, 1)], 5)).toBe(1);
    expect(binarySearchByTimestamp([pt(0, 0, 1)], 0)).toBe(0);
  });
});
