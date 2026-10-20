import { describe, it, expect } from "vitest";
import {
  resolveStudioLayout,
  clampSplitRatio,
  nextStudioLayoutMode,
  studioPaneFlexDirection,
  isVerticalSplit,
  splitRatioFromDividerDrag,
  DEFAULT_SPLIT_RATIO,
  MIN_SPLIT_RATIO,
  MAX_SPLIT_RATIO,
  STUDIO_LAYOUT_MODES,
  type StudioLayoutMode,
} from "@/lib/studioLayout";

describe("resolveStudioLayout", () => {
  it("gives the screen the whole frame in fullscreen", () => {
    const l = resolveStudioLayout({ mode: "fullscreen" });
    expect(l.screen.ratio).toBe(1);
    expect(l.screen.flex).toBeGreaterThan(0);
  });

  it("gives the camera no flex in fullscreen, so it cannot shrink the capture", () => {
    // The overlay is absolutely positioned; a non-zero flex here would make it a
    // flex child and the capture would no longer fill the frame.
    const l = resolveStudioLayout({ mode: "fullscreen" });
    expect(l.camera.flex).toBe(0);
    expect(l.camera.ratio).toBe(0);
    expect(l.gapPct).toBe(0);
  });

  it("gives the screen and camera the full frame across the split", () => {
    for (const ratio of [MIN_SPLIT_RATIO, DEFAULT_SPLIT_RATIO, MAX_SPLIT_RATIO]) {
      const l = resolveStudioLayout({ mode: "split", splitRatio: ratio });
      expect(l.screen.ratio + l.camera.ratio).toBeCloseTo(1, 10);
    }
  });

  it("keeps flex weights summing to the total across both panes", () => {
    const l = resolveStudioLayout({ mode: "split", splitRatio: 0.31 });
    expect(l.screen.flex + l.camera.flex).toBe(1000);
  });

  it("clamps an out-of-range ratio instead of honouring it", () => {
    expect(resolveStudioLayout({ mode: "split", splitRatio: 0.01 }).camera.ratio).toBe(MIN_SPLIT_RATIO);
    expect(resolveStudioLayout({ mode: "split", splitRatio: 5 }).camera.ratio).toBe(MAX_SPLIT_RATIO);
  });

  it("falls back to the default for a non-finite ratio", () => {
    expect(resolveStudioLayout({ mode: "split", splitRatio: NaN }).camera.ratio).toBe(DEFAULT_SPLIT_RATIO);
  });

  it("emits integer flex weights so the DOM never drifts fractionally", () => {
    for (const ratio of [0.2, 0.27, 0.3333, 0.44]) {
      const l = resolveStudioLayout({ mode: "split", splitRatio: ratio });
      expect(Number.isInteger(l.screen.flex)).toBe(true);
      expect(Number.isInteger(l.camera.flex)).toBe(true);
    }
  });

  it("defaults the axis and side", () => {
    const l = resolveStudioLayout({ mode: "split" });
    expect(l.axis).toBe("horizontal");
    expect(l.cameraSide).toBe("trailing");
  });

  it("is pure — the same input always resolves the same way", () => {
    const a = resolveStudioLayout({ mode: "split", splitRatio: 0.29 });
    const b = resolveStudioLayout({ mode: "split", splitRatio: 0.29 });
    expect(a).toEqual(b);
  });
});

describe("clampSplitRatio", () => {
  it("keeps the camera pane usable at both extremes", () => {
    expect(clampSplitRatio(0)).toBe(MIN_SPLIT_RATIO);
    expect(clampSplitRatio(1)).toBe(MAX_SPLIT_RATIO);
  });

  it("passes an in-range value through untouched", () => {
    expect(clampSplitRatio(0.3)).toBe(0.3);
  });

  it("handles non-finite input", () => {
    expect(clampSplitRatio(NaN)).toBe(DEFAULT_SPLIT_RATIO);
    expect(clampSplitRatio(Infinity)).toBe(MAX_SPLIT_RATIO);
  });
});

describe("nextStudioLayoutMode", () => {
  it("cycles through every mode and returns to the start", () => {
    const seen: StudioLayoutMode[] = [];
    let m: StudioLayoutMode = "fullscreen";
    for (let i = 0; i < STUDIO_LAYOUT_MODES.length; i++) {
      seen.push(m);
      m = nextStudioLayoutMode(m);
    }
    expect(seen).toEqual([...STUDIO_LAYOUT_MODES]);
    expect(m).toBe("fullscreen");
  });
});

describe("studioPaneFlexDirection", () => {
  it("puts the camera last for a trailing side", () => {
    expect(studioPaneFlexDirection(resolveStudioLayout({ mode: "split", cameraSide: "trailing" }))).toBe("row");
  });

  it("puts the camera first for a leading side", () => {
    expect(studioPaneFlexDirection(resolveStudioLayout({ mode: "split", cameraSide: "leading" }))).toBe("row-reverse");
  });

  it("follows the axis", () => {
    expect(studioPaneFlexDirection(resolveStudioLayout({ mode: "split", axis: "vertical" }))).toBe("column");
    expect(
      studioPaneFlexDirection(resolveStudioLayout({ mode: "split", axis: "vertical", cameraSide: "leading" }))
    ).toBe("column-reverse");
  });
});

describe("isVerticalSplit", () => {
  it("is false for fullscreen regardless of axis", () => {
    expect(isVerticalSplit(resolveStudioLayout({ mode: "fullscreen", axis: "vertical" }))).toBe(false);
  });

  it("is true only for a vertical split", () => {
    expect(isVerticalSplit(resolveStudioLayout({ mode: "split", axis: "vertical" }))).toBe(true);
    expect(isVerticalSplit(resolveStudioLayout({ mode: "split", axis: "horizontal" }))).toBe(false);
  });
});

describe("splitRatioFromDividerDrag", () => {
  it("grows the camera when dragging toward the trailing edge", () => {
    const next = splitRatioFromDividerDrag(0.28, 5, "horizontal", "trailing");
    expect(next).toBeGreaterThan(0.28);
  });

  it("inverts the direction when the camera is on the leading edge", () => {
    const next = splitRatioFromDividerDrag(0.28, 5, "horizontal", "leading");
    expect(next).toBeLessThan(0.28);
  });

  it("moves the same magnitude in both axis directions", () => {
    const h = splitRatioFromDividerDrag(0.28, 10, "horizontal", "trailing");
    const v = splitRatioFromDividerDrag(0.28, 10, "vertical", "trailing");
    expect(v).toBeCloseTo(h, 10);
  });

  it("clamps the result rather than producing an unusable pane", () => {
    expect(splitRatioFromDividerDrag(0.4, 900, "horizontal", "trailing")).toBe(MAX_SPLIT_RATIO);
    expect(splitRatioFromDividerDrag(0.2, -900, "horizontal", "trailing")).toBe(MIN_SPLIT_RATIO);
  });

  it("is a no-op for zero or non-finite deltas", () => {
    expect(splitRatioFromDividerDrag(0.28, 0, "horizontal", "trailing")).toBe(0.28);
    expect(splitRatioFromDividerDrag(0.28, NaN, "horizontal", "trailing")).toBe(0.28);
  });
});