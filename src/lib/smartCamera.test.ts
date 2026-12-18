import { describe, expect, it } from "vitest";
import type { ZoomKeyframe } from "../../shared/types";
import { evaluateZoomAtTime } from "./zoomKeyframes";
import {
  DEFAULT_SMART_CAMERA,
  buildSmartCameraTrack,
  DEFAULT_SMART_CAMERA_OPTIONS,
  planCameraShots,
  normalizeSmartCamera,
  smartCameraOptionsFor,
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
    // The zoom at 0.5 s starts `leadIn` (0.6 s) early — here from the very
    // start — so it is framed by the time the click happens.
    expect(viewCenter(0, track).scale).toBeCloseTo(1, 3);
    expect(viewCenter(0.5, track).scale).toBeGreaterThan(1.8);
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
    const states = getZoomBlurStates(track, 0.12, 1920, 1080);
    expect(states.length).toBeGreaterThan(1);
    expect(states[states.length - 1]).toEqual(evaluateZoomAtTime(track, 0.12));
    expect(getPreviewBlurPx(track, 0.12, 1920, 1080)).toBeGreaterThan(0);
  });
});

describe("smart camera speed (Screen Studio timing)", () => {
  const zoomIn = (scale: number) => [
    { time: 0, scale: 1, originX: 50, originY: 50, duration: 0, easing: "linear" as const, source: "initial" as const },
    { time: 1, scale, originX: 50, originY: 50, duration: 0.3, easing: "linear" as const, source: "click" as const },
    { time: 4, scale: 1, originX: 50, originY: 50, duration: 0.3, easing: "linear" as const, source: "click" as const },
  ];
  /** Seconds after `from` until log(scale) has covered 98% of the move. */
  const settle98 = (track: ReturnType<typeof buildSmartCameraTrack>, from: number, a: number, b: number) => {
    const goal = Math.log(a) + 0.98 * (Math.log(b) - Math.log(a));
    for (let t = from; t < from + 3; t += 1 / 240) {
      const s = Math.log(evaluateZoomAtTime(track, t).scale);
      if (b > a ? s >= goal : s <= goal) return t - from;
    }
    return Infinity;
  };

  it("new projects get the smart camera on, at Cinematic", () => {
    expect(DEFAULT_SMART_CAMERA).toMatchObject({ enabled: true, speed: "cinematic" });
    expect(normalizeSmartCamera(undefined).speed).toBe("cinematic");
    expect(normalizeSmartCamera({ speed: "smooth", version: 2 }).speed).toBe("smooth");
    // Saves before version 2 stored "off"/"smooth" only because those were defaults.
    expect(normalizeSmartCamera({ enabled: false, motionBlur: true }).enabled).toBe(true);
    expect(normalizeSmartCamera({ enabled: false, speed: "smooth" })).toMatchObject({ enabled: true, speed: "cinematic" });
    expect(normalizeSmartCamera({ enabled: false, speed: "smooth", version: 2 }).enabled).toBe(false);
    expect(normalizeSmartCamera({ enabled: false, motionBlur: false }).motionBlur).toBe(false);
    expect(normalizeSmartCamera({ speed: "nonsense" as never, version: 2 }).speed).toBe("cinematic");
  });

  it("Smooth pushes in over ≈0.7 s and pulls out softer, ≈0.8 s", () => {
    const track = buildSmartCameraTrack(zoomIn(1.72), [], 6, smartCameraOptionsFor({ speed: "smooth" }));
    expect(settle98(track, 1 - DEFAULT_SMART_CAMERA_OPTIONS.leadIn, 1, 1.72)).toBeGreaterThan(0.62);
    expect(settle98(track, 1 - DEFAULT_SMART_CAMERA_OPTIONS.leadIn, 1, 1.72)).toBeLessThan(0.8);
    expect(settle98(track, 4, 1.72, 1)).toBeGreaterThan(0.74);
    expect(settle98(track, 4, 1.72, 1)).toBeLessThan(0.92);
  });

  it("Snappy pushes in over ≈0.38 s and pulls out over ≈0.45 s", () => {
    const track = buildSmartCameraTrack(zoomIn(1.97), [], 6, smartCameraOptionsFor({ speed: "snappy" }));
    expect(settle98(track, 1 - DEFAULT_SMART_CAMERA_OPTIONS.leadIn, 1, 1.97)).toBeGreaterThan(0.32);
    expect(settle98(track, 1 - DEFAULT_SMART_CAMERA_OPTIONS.leadIn, 1, 1.97)).toBeLessThan(0.44);
    expect(settle98(track, 4, 1.97, 1)).toBeGreaterThan(0.39);
    expect(settle98(track, 4, 1.97, 1)).toBeLessThan(0.52);
  });

  it("never overshoots", () => {
    const track = buildSmartCameraTrack(zoomIn(2), [], 6, smartCameraOptionsFor({ speed: "smooth" }));
    for (const k of track) {
      expect(k.scale).toBeLessThanOrEqual(2 + 1e-6);
      expect(k.scale).toBeGreaterThanOrEqual(1);
    }
  });
});

describe("cinematic camera", () => {
  const k = (time: number, scale: number, source: ZoomKeyframe["source"], x = 50, y = 50): ZoomKeyframe =>
    ({ time, scale, originX: x, originY: y, duration: 0.4, easing: "linear", source });
  const opts = DEFAULT_SMART_CAMERA_OPTIONS;

  it("drops short hover-only zooms but keeps clicks", () => {
    const shots = planCameraShots([k(0, 1, "initial"), k(1, 1.35, "hover"), k(2, 1, "return"), k(5, 1.85, "click"), k(7, 1, "return")], opts);
    expect(shots.filter((s) => s.scale > 1).map((s) => s.source)).toEqual(["click"]);
    expect(shots.find((s) => s.source === "click")!.time).toBeCloseTo(5 - opts.leadIn);
  });

  it("ignores pause zooms: only clicks and scrolls move the camera", () => {
    const shots = planCameraShots([k(0, 1, "initial"), k(1, 1.35, "dwell"), k(5, 1, "return")], opts);
    expect(shots.some((s) => s.scale > 1)).toBe(false);
  });

  it("keeps nearby clicks in one tight shot", () => {
    const shots = planCameraShots([
      k(0, 1, "initial"), k(1, 1.85, "click", 20, 20), k(2, 1.2, "motionIntent", 60, 60), k(3, 1, "return"),
      k(4, 1.85, "click", 24, 22), k(6, 1, "return"),
    ], opts);
    const zoomed = shots.filter((s) => s.scale > 1);
    expect(zoomed).toHaveLength(2);
    expect(zoomed.every((s) => s.scale > 1.8)).toBe(true);
    expect(shots.filter((s) => s.source === "return")).toHaveLength(1);
  });

  it("frames clicks spread across the screen with a wider shot that holds them all", () => {
    const shots = planCameraShots([
      k(0, 1, "initial"), k(1, 1.85, "click", 15, 20), k(2.5, 1.85, "click", 75, 70), k(5, 1, "return"),
    ], opts);
    const zoomed = shots.filter((s) => s.scale > 1);
    expect(zoomed.length).toBeGreaterThan(0);
    for (const z of zoomed) {
      const view = 100 / z.scale;
      for (const [cx, cy] of [[15, 20], [75, 70]]) {
        expect(Math.abs(cx - z.originX)).toBeLessThanOrEqual(view / 2);
        expect(Math.abs(cy - z.originY)).toBeLessThanOrEqual(view / 2);
      }
      expect(z.scale).toBeLessThan(1.85);
    }
  });

  it("holds a zoom at least minHold", () => {
    const shots = planCameraShots([k(0, 1, "initial"), k(1, 1.85, "click"), k(1.2, 1, "return")], opts);
    const ret = shots.find((s) => s.source === "return")!;
    expect(ret.time - (1 - opts.leadIn)).toBeGreaterThanOrEqual(opts.minHold - 1e-9);
  });

  it("eases in: the first frames of a move are gentler than a one-stage spring", () => {
    const lane = [k(0, 1, "initial"), k(1, 2, "click"), k(5, 1, "return")];
    const cine = buildSmartCameraTrack(lane, [], 6, smartCameraOptionsFor({ speed: "cinematic" }));
    const smooth = buildSmartCameraTrack(lane, [], 6, smartCameraOptionsFor({ speed: "smooth" }));
    const start = 1 - opts.leadIn;
    const early = (tr: ZoomKeyframe[]) => evaluateZoomAtTime(tr, start + 0.1).scale - 1;
    expect(early(cine)).toBeLessThan(early(smooth) * 0.5);
    // …and still lands: 98% of the push-in by ~1 s.
    expect(Math.log(evaluateZoomAtTime(cine, start + 1.05).scale)).toBeGreaterThan(0.98 * Math.log(2));
    for (const key of cine) expect(key.scale).toBeLessThanOrEqual(2 + 1e-6);
  });
});
