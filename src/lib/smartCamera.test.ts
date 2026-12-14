import { describe, expect, it } from "vitest";
import type { ZoomKeyframe } from "../../shared/types";
import { evaluateZoomAtTime } from "./zoomKeyframes";
import {
  buildSmartCameraTrack,
  getPreviewBlurPx,
  getZoomBlurStates,
  type SmartCameraCursorSample,
} from "./smartCamera";

const kf = (time: number, scale: number, x = 50, y = 50, source: ZoomKeyframe["source"] = "click"): ZoomKeyframe => ({
  time,
  originX: x,
  originY: y,
  scale,
  duration: scale > 1 ? 0.4 : 0.6,
  easing: "easeOut",
  source,
});

/** Visible view centre (percent) for an evaluated state. */
const viewCenter = (time: number, track: ZoomKeyframe[]) => {
  const z = evaluateZoomAtTime(track, time);
  return {
    scale: z.scale,
    x: z.originX + (50 - z.originX) / z.scale,
    y: z.originY + (50 - z.originY) / z.scale,
  };
};

// Click on the spreadsheet cells, move up to the menu bar, then down to a submenu.
const authored: ZoomKeyframe[] = [
  kf(0, 1, 50, 50, "initial"),
  kf(0.5, 2, 60, 45),
  kf(4.5, 1, 60, 45, "return"),
];
const cursor: SmartCameraCursorSample[] = [
  { t: 0, x: 50, y: 50 },
  { t: 0.5, x: 60, y: 45 },
  { t: 1.5, x: 61, y: 46 },
  { t: 1.9, x: 40, y: 15 },
  { t: 3.0, x: 41, y: 16 },
  { t: 5.5, x: 41, y: 16 },
];

describe("buildSmartCameraTrack", () => {
  const track = buildSmartCameraTrack(authored, cursor, 5.5);

  it("starts wide and pushes in quickly", () => {
    expect(viewCenter(0.4, track).scale).toBeCloseTo(1, 3);
    expect(viewCenter(0.95, track).scale).toBeGreaterThan(1.8);
  });

  it("centres the authored focus point", () => {
    const v = viewCenter(1.4, track);
    expect(v.x).toBeCloseTo(60, 0);
    expect(v.y).toBeCloseTo(45, 0);
  });

  it("holds still while the cursor stays inside the dead zone", () => {
    const a = viewCenter(1.2, track);
    const b = viewCenter(1.5, track);
    expect(Math.abs(a.x - b.x)).toBeLessThan(0.05);
    expect(Math.abs(a.y - b.y)).toBeLessThan(0.05);
  });

  it("glides to keep the cursor in frame while staying zoomed", () => {
    const v = viewCenter(3.0, track);
    expect(v.scale).toBeGreaterThan(1.95);
    const half = 50 / v.scale;
    expect(41).toBeGreaterThan(v.x - half);
    expect(16).toBeGreaterThan(v.y - half);
  });

  it("returns to the full frame and stays inside the picture throughout", () => {
    expect(viewCenter(5.5, track).scale).toBeCloseTo(1, 2);
    for (let t = 0; t <= 5.5; t += 1 / 30) {
      const z = evaluateZoomAtTime(track, t);
      expect(z.scale).toBeGreaterThanOrEqual(1);
      expect(z.originX).toBeGreaterThanOrEqual(0);
      expect(z.originX).toBeLessThanOrEqual(100);
      expect(z.originY).toBeGreaterThanOrEqual(0);
      expect(z.originY).toBeLessThanOrEqual(100);
    }
  });

  it("moves continuously (no jumps between frames)", () => {
    let prev = viewCenter(0, track);
    for (let t = 1 / 60; t <= 5.5; t += 1 / 60) {
      const v = viewCenter(t, track);
      expect(Math.abs(v.scale - prev.scale)).toBeLessThan(0.1);
      expect(Math.abs(v.x - prev.x)).toBeLessThan(2.5);
      expect(Math.abs(v.y - prev.y)).toBeLessThan(2.5);
      prev = v;
    }
  });

  it("drops samples while the camera is at rest", () => {
    expect(track.length).toBeLessThan(5.5 * 60 * 0.8);
  });

  it("is deterministic and idempotent", () => {
    expect(buildSmartCameraTrack(authored, cursor, 5.5)).toEqual(track);
    expect(buildSmartCameraTrack(track, cursor, 5.5)).toBe(track);
  });

  it("stays zoomed through a short zoom-out between two zooms", () => {
    const pumping = [
      kf(0, 1, 50, 50, "initial"),
      kf(0.5, 2, 60, 45),
      kf(2.0, 1, 60, 45, "return"),
      kf(2.8, 2, 40, 20),
      kf(5.0, 1, 40, 20, "return"),
    ];
    const t = buildSmartCameraTrack(pumping, [], 6.5);
    for (let time = 1; time <= 4.5; time += 0.1) {
      expect(viewCenter(time, t).scale).toBeGreaterThan(1.9);
    }
    expect(viewCenter(6.5, t).scale).toBeCloseTo(1, 2);
    // A long pause still zooms out.
    const longGap = pumping.map((k, i) => (i >= 3 ? { ...k, time: k.time + 2 } : k));
    const t2 = buildSmartCameraTrack(longGap, [], 8.5);
    expect(viewCenter(3.5, t2).scale).toBeLessThan(1.05);
  });

  it("leaves keyframes without any zoom untouched", () => {
    const flat = [kf(0, 1, 50, 50, "initial")];
    expect(buildSmartCameraTrack(flat, cursor, 5)).toBe(flat);
  });

  it("works without cursor data", () => {
    const t = buildSmartCameraTrack(authored, [], 5.5);
    const v = viewCenter(2, t);
    expect(v.scale).toBeGreaterThan(1.95);
    expect(v.x).toBeCloseTo(60, 0);
  });
});

describe("motion blur sampling", () => {
  const track = buildSmartCameraTrack(authored, cursor, 5.5);

  it("uses a single sample while the camera is still", () => {
    expect(getZoomBlurStates(track, 1.4, 1920, 1080)).toHaveLength(1);
    expect(getPreviewBlurPx(track, 1.4, 1920, 1080)).toBe(0);
  });

  it("uses several samples during a fast push-in, ending at the current state", () => {
    const states = getZoomBlurStates(track, 0.62, 1920, 1080);
    expect(states.length).toBeGreaterThan(1);
    expect(states[states.length - 1]).toEqual(evaluateZoomAtTime(track, 0.62));
    expect(getPreviewBlurPx(track, 0.62, 1920, 1080)).toBeGreaterThan(0);
  });
});
