import { describe, expect, it } from "vitest";
import { computeMotionBlurTrail, type CursorTrailPoint, type MotionBlurOptions } from "./cursorRenderer";
import { MOTION_BLUR, computeMotionBlurProfile } from "./cursorSettings";

/**
 * A 1080p capture region — the trail's `x`/`y` are canvas pixels measured
 * against this, and the speed test runs in %/sec of it.
 */
const REGION_W = 1920;
const REGION_H = 1080;

/**
 * Build a straight-line path crossing the region at `pctPerSec`.
 *
 * Speed is expressed in **%/sec**, the same unit `MOTION_BLUR.minSpeed` and
 * `maxSpeed` are tuned in. Building the fixture from that unit rather than from
 * raw px/sec is the point: the old version of this file fed px/ms into a %/sec
 * threshold, which is why motion blur never drew at all in the live recorder.
 */
function straightTrail(points: number, pctPerSec: number, hz = 60): CursorTrailPoint[] {
  const dt = 1 / hz;
  const pxPerSec = (pctPerSec / 100) * REGION_W;
  return Array.from({ length: points }, (_, i) => ({
    x: i * dt * pxPerSec,
    y: REGION_H / 2,
    t: i * dt,
  }));
}

/** Options with the region declared; `over` tweaks strength / ghost count. */
function opts(over: Partial<MotionBlurOptions> = {}): MotionBlurOptions {
  return { regionWidthPx: REGION_W, regionHeightPx: REGION_H, ...over };
}

describe("computeMotionBlurProfile", () => {
  it("returns null below the minimum speed", () => {
    expect(computeMotionBlurProfile(MOTION_BLUR.minSpeed, 50)).toBeNull();
    expect(computeMotionBlurProfile(0, 50)).toBeNull();
    expect(computeMotionBlurProfile(-10, 50)).toBeNull();
  });

  it("returns null for non-finite speed rather than dividing by it", () => {
    expect(computeMotionBlurProfile(Number.NaN, 50)).toBeNull();
    expect(computeMotionBlurProfile(Number.POSITIVE_INFINITY, 50)).toBeNull();
  });

  it("returns null at zero strength", () => {
    expect(computeMotionBlurProfile(500, 0)).toBeNull();
  });

  it("rises monotonically between min and max speed", () => {
    const low = computeMotionBlurProfile(150, 100)!;
    const high = computeMotionBlurProfile(450, 100)!;
    expect(high.peakAlpha).toBeGreaterThan(low.peakAlpha);
    expect(high.spanRatio).toBeGreaterThan(low.spanRatio);
  });

  it("clamps ghost count to the configured maximum", () => {
    const profile = computeMotionBlurProfile(1000, 100, 500)!;
    expect(profile.ghostCount).toBe(MOTION_BLUR.maxSamples);
  });

  it("keeps confidence within 0-1", () => {
    for (const speed of [50, 100, 250, 500, 5000]) {
      const profile = computeMotionBlurProfile(speed, 100)!;
      expect(profile.peakAlpha).toBeLessThanOrEqual(1);
      expect(profile.peakAlpha).toBeGreaterThanOrEqual(0);
    }
  });
});

describe("computeMotionBlurTrail", () => {
  it("draws a streak at a realistic fast sweep", () => {
    // The regression this whole file's units exist for. A brisk flick across
    // the screen is ~300-500 %/sec; before the unit fix the trail's px/ms was
    // compared against the %/sec threshold, so this needed ~20000 %/sec to
    // produce anything and motion blur was dead code in the live recorder.
    const ghosts = computeMotionBlurTrail(straightTrail(20, 400), opts());
    expect(ghosts.length).toBeGreaterThan(1);
  });

  it("returns nothing when the cursor is slow", () => {
    // Deliberate pointing, well under MOTION_BLUR.minSpeed.
    expect(computeMotionBlurTrail(straightTrail(20, 10), opts())).toEqual([]);
  });

  it("returns nothing for fewer than two points", () => {
    expect(computeMotionBlurTrail([], opts())).toEqual([]);
    expect(computeMotionBlurTrail([{ x: 0, y: 0, t: 0 }], opts())).toEqual([]);
  });

  it("returns nothing when the region size is unknown", () => {
    // Speed cannot be expressed as %/sec without it, so the effect is skipped
    // rather than guessed at.
    const trail = straightTrail(20, 400);
    expect(computeMotionBlurTrail(trail, opts({ regionWidthPx: 0 }))).toEqual([]);
    expect(computeMotionBlurTrail(trail, opts({ regionHeightPx: -1 }))).toEqual([]);
    expect(computeMotionBlurTrail(trail, opts({ regionWidthPx: Number.NaN }))).toEqual([]);
  });

  it("returns nothing when two samples share a timestamp", () => {
    const trail: CursorTrailPoint[] = [
      { x: 0, y: 0, t: 0 },
      { x: 500, y: 0, t: 0 },
    ];
    expect(computeMotionBlurTrail(trail, opts())).toEqual([]);
  });

  it("returns nothing when the cursor has not moved", () => {
    const stationary: CursorTrailPoint[] = Array.from({ length: 20 }, (_, i) => ({
      x: 42,
      y: 42,
      t: i / 60,
    }));
    expect(computeMotionBlurTrail(stationary, opts())).toEqual([]);
  });

  it("emits ghosts ordered from the cursor backwards", () => {
    const ghosts = computeMotionBlurTrail(straightTrail(20, 400), opts());
    expect(ghosts.length).toBeGreaterThan(1);
    // Path is left→right, so ghosts must have decreasing X.
    for (let i = 1; i < ghosts.length; i++) {
      expect(ghosts[i].x).toBeLessThan(ghosts[i - 1].x);
    }
  });

  it("fades alpha monotonically away from the cursor", () => {
    const ghosts = computeMotionBlurTrail(straightTrail(20, 400), opts());
    for (let i = 1; i < ghosts.length; i++) {
      expect(ghosts[i].alpha).toBeLessThan(ghosts[i - 1].alpha);
    }
    expect(ghosts[0].alpha).toBeGreaterThan(0);
  });

  it("keeps every ghost within [0, 1] alpha", () => {
    for (const ghost of computeMotionBlurTrail(straightTrail(30, 900), opts())) {
      expect(ghost.alpha).toBeGreaterThanOrEqual(0);
      expect(ghost.alpha).toBeLessThanOrEqual(1);
    }
  });

  it("anchors the first ghost at the cursor position", () => {
    const trail = straightTrail(20, 400);
    const ghosts = computeMotionBlurTrail(trail, opts());
    expect(ghosts[0].x).toBeCloseTo(trail[trail.length - 1].x, 6);
    expect(ghosts[0].y).toBeCloseTo(trail[trail.length - 1].y, 6);
  });

  it("keeps the streak shorter than the path it was built from", () => {
    const trail = straightTrail(20, 400);
    const ghosts = computeMotionBlurTrail(trail, opts());
    const pathLength = trail[trail.length - 1].x - trail[0].x;
    const streakLength = trail[trail.length - 1].x - ghosts[ghosts.length - 1].x;
    expect(streakLength).toBeGreaterThan(0);
    expect(streakLength).toBeLessThan(pathLength);
  });

  it("spaces ghosts evenly by arc length, not per sample", () => {
    const ghosts = computeMotionBlurTrail(straightTrail(20, 400), opts());
    const gaps = ghosts.slice(0, -1).map((ghost, i) => ghost.x - ghosts[i + 1].x);
    const mean = gaps.reduce((a, b) => a + b, 0) / gaps.length;
    for (const gap of gaps) {
      // Within 1% of the mean: even spacing along the path.
      expect(Math.abs(gap - mean) / mean).toBeLessThan(0.01);
    }
  });

  it("stays on the path for a curved trail", () => {
    const trail: CursorTrailPoint[] = Array.from({ length: 20 }, (_, i) => ({
      x: (i * 15 * REGION_W) / 1920,
      y: REGION_H / 2 + Math.sin(i / 3) * (REGION_H * 0.037),
      t: i / 60,
    }));
    const ghosts = computeMotionBlurTrail(trail, opts());
    expect(ghosts.length).toBeGreaterThan(0);
    for (const ghost of ghosts) {
      // Interpolated positions must stay within the path's bounding box.
      expect(ghost.x).toBeGreaterThanOrEqual(trail[0].x - 1);
      expect(ghost.x).toBeLessThanOrEqual(trail[trail.length - 1].x + 1);
      expect(ghost.y).toBeGreaterThanOrEqual(REGION_H / 2 - REGION_H * 0.037 - 1);
      expect(ghost.y).toBeLessThanOrEqual(REGION_H / 2 + REGION_H * 0.037 + 1);
    }
  });

  it("draws fewer ghosts at low strength than at high strength", () => {
    const trail = straightTrail(30, 400);
    const faint = computeMotionBlurTrail(trail, opts({ strength: 20, sampleCount: 10 }));
    const strong = computeMotionBlurTrail(trail, opts({ strength: 100, sampleCount: 10 }));
    expect(faint.length).toBeLessThan(strong.length);
    expect(faint[0].alpha).toBeLessThan(strong[0].alpha);
  });

  it("produces no ghosts when strength is zero", () => {
    expect(computeMotionBlurTrail(straightTrail(30, 400), opts({ strength: 0 }))).toEqual([]);
  });

  it("is frame-rate independent — same streak from the same path at any dt", () => {
    const build = (hz: number) => computeMotionBlurTrail(straightTrail(30, 400, hz), opts());
    const at144 = build(144);
    const at30 = build(30);
    expect(at144.length).toBe(at30.length);
    expect(at144[0].alpha).toBeCloseTo(at30[0].alpha, 6);
  });

  it("gives the same streak for the same %/sec on any capture resolution", () => {
    // MOTION_BLUR's tuning is documented as resolution-independent, which is
    // only true because the caller supplies the region size. Feed the same
    // physical gesture at 720p and at 4K and the profile must match.
    const gesture = 400; // %/sec
    const build = (w: number, h: number) => {
      const dt = 1 / 60;
      const pxPerSec = (gesture / 100) * w;
      const trail: CursorTrailPoint[] = Array.from({ length: 20 }, (_, i) => ({
        x: i * dt * pxPerSec,
        y: h / 2,
        t: i * dt,
      }));
      return computeMotionBlurTrail(trail, {
        regionWidthPx: w,
        regionHeightPx: h,
      });
    };

    const at720 = build(1280, 720);
    const at4k = build(3840, 2160);
    expect(at720.length).toBe(at4k.length);
    expect(at720[0].alpha).toBeCloseTo(at4k[0].alpha, 9);
    // Same physical gesture, so the *fraction* of the region covered matches
    // even though the pixel distances are 3x apart.
    expect((at4k[0].x - at4k[at4k.length - 1].x) / 3840).toBeCloseTo(
      (at720[0].x - at720[at720.length - 1].x) / 1280,
      9
    );
  });

  it("reads t as seconds — the same path in ms produces no streak", () => {
    // Documented guard on CursorTrailPoint. CompositorFrameContext.now is
    // performance.now() (ms), so a renderer caller that forgets the conversion
    // gets a speed 1000x too small and silently loses the effect. This pins the
    // failure mode so it cannot regress unnoticed.
    const trailSeconds = straightTrail(20, 400);
    const trailMs = trailSeconds.map((p) => ({ ...p, t: p.t * 1000 }));
    expect(computeMotionBlurTrail(trailSeconds, opts()).length).toBeGreaterThan(1);
    expect(computeMotionBlurTrail(trailMs, opts())).toEqual([]);
  });
});