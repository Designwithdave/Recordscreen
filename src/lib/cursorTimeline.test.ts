import { describe, expect, it } from "vitest";
import { normalizeTimestamps } from "./cursorPreprocessor";
import { clampZoomOrigin } from "../../shared/utils/interpolation";

const s = (t: number) => ({ t, x: 10, y: 10, dpi: 1, interactionType: "move" as const, cursorType: "default" as const });

describe("cursor timeline", () => {
  it("keeps samples on the video timeline when the mouse rested at the start", () => {
    // Real recording: nothing logged for 2.09 s, then clicks at video time.
    const out = normalizeTimestamps([s(2.09), s(16.92), s(32.7)] as never, 32.711);
    expect(out.map((p) => p.t)).toEqual([2.09, 16.92, 32.7]);
  });

  it("rebases timestamps that are clearly not video time", () => {
    expect(normalizeTimestamps([s(1000.5), s(1001)] as never, 30).map((p) => p.t)).toEqual([0, 0.5]);
    expect(normalizeTimestamps([s(-0.2), s(1)] as never, 30)[0].t).toBe(0);
  });
});

describe("zoom origin", () => {
  it("lets zooms reach the edges and corners", () => {
    expect(clampZoomOrigin(0, 2)).toBe(0);
    expect(clampZoomOrigin(100, 2)).toBe(100);
    expect(clampZoomOrigin(-5, 2)).toBe(0);
    expect(clampZoomOrigin(130, 2)).toBe(100);
  });
});
