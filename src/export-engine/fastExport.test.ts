import { describe, expect, it } from "vitest";
import { realtimeFactor, renderWorkerCount } from "./exportEngine";

describe("renderWorkerCount", () => {
  it("uses half the cores, at least one and at most six", () => {
    expect(renderWorkerCount(1)).toBe(1);
    expect(renderWorkerCount(2)).toBe(1);
    expect(renderWorkerCount(8)).toBe(4);
    expect(renderWorkerCount(32)).toBe(6);
  });
});

describe("realtimeFactor", () => {
  it("is output length over wall time", () => {
    expect(realtimeFactor(3600, 60, 5000)).toBeCloseTo(12);
    expect(realtimeFactor(100, 30, 0)).toBe(0);
  });
});
