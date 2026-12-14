import { describe, expect, it } from "vitest";

import { computeContainedRect } from "./canvasCompositor";

describe("computeContainedRect", () => {
  it("fills the target when aspect ratios match", () => {
    expect(computeContainedRect(1920, 1080, 1920, 1080)).toEqual({
      x: 0,
      y: 0,
      width: 1920,
      height: 1080,
    });
  });

  it("pillarboxes a narrower source, centring it horizontally", () => {
    // 4:3 into 16:9 is height-limited: 1080/768 = 1.40625 → 1440×1080.
    expect(computeContainedRect(1024, 768, 1920, 1080)).toEqual({
      x: 240,
      y: 0,
      width: 1440,
      height: 1080,
    });
  });

  it("letterboxes a wider source, centring it vertically", () => {
    // 21:9 into 16:9 is width-limited: 1920/2560 = 0.75 → 1920×810.
    expect(computeContainedRect(2560, 1080, 1920, 1080)).toEqual({
      x: 0,
      y: 135,
      width: 1920,
      height: 810,
    });
  });

  it("never upscales past the target bounds", () => {
    const rect = computeContainedRect(640, 480, 1920, 1080);
    expect(rect).not.toBeNull();
    expect(rect!.width).toBeLessThanOrEqual(1920);
    expect(rect!.height).toBeLessThanOrEqual(1080);
    expect(rect!.x).toBeGreaterThanOrEqual(0);
    expect(rect!.y).toBeGreaterThanOrEqual(0);
  });

  it("preserves the source aspect ratio", () => {
    const source = { width: 1600, height: 900 };
    const rect = computeContainedRect(source.width, source.height, 1280, 1024)!;
    expect(rect.width / rect.height).toBeCloseTo(source.width / source.height, 2);
  });

  it("returns null for degenerate dimensions instead of a zero rect", () => {
    expect(computeContainedRect(0, 1080, 1920, 1080)).toBeNull();
    expect(computeContainedRect(1920, 0, 1920, 1080)).toBeNull();
    expect(computeContainedRect(1920, 1080, 0, 1080)).toBeNull();
    expect(computeContainedRect(1920, 1080, 1920, 0)).toBeNull();
    expect(computeContainedRect(-1920, 1080, 1920, 1080)).toBeNull();
  });

  it("rounds to whole pixels and keeps the rect centred", () => {
    const rect = computeContainedRect(1000, 1000, 1367, 769)!;
    expect(Number.isInteger(rect.x)).toBe(true);
    expect(Number.isInteger(rect.y)).toBe(true);
    expect(Number.isInteger(rect.width)).toBe(true);
    expect(Number.isInteger(rect.height)).toBe(true);
    expect(rect.x * 2 + rect.width).toBeCloseTo(1367, 0);
    expect(rect.y * 2 + rect.height).toBeCloseTo(769, 0);
  });
});
