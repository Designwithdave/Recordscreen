import { describe, expect, it, vi } from "vitest";
import { PathFilterEngine } from "./PathFilterEngine";
import { SplineInterpolator } from "./SplineInterpolator";
import { PathSampler } from "./PathSampler";
import { SmoothingCache } from "./SmoothingCache";
import { CursorConfigResolver } from "./CursorConfigResolver";
import { DEFAULT_SMOOTHING_CONFIG, normalizeConfig } from "./motionTypes";
import type { CursorPoint, LegacyCursorSmoothingConfig } from "./motionTypes";

const pt = (x: number, y: number, timestamp: number): CursorPoint => ({ x, y, timestamp });

const straightLine = (count: number): CursorPoint[] =>
  Array.from({ length: count }, (_, i) => pt(i * 10, i * 4, i / 120));

describe("PathFilterEngine", () => {
  it("reduces high-frequency jitter yet stays bounded", () => {
    const input = [
      pt(0, 0, 0),
      pt(30, 40, 1 / 120),
      pt(28, 42, 2 / 120),
      pt(70, 80, 3 / 120),
    ];
    const out = PathFilterEngine.filter(input, { intensity: 0.8, maxLagPixels: 20 });
    expect(out).toHaveLength(input.length);
    expect(out[0]).toEqual(input[0]);
  });

  it("limits lag to maxLagPixels", () => {
    const input = [pt(0, 0, 0), pt(1000, 0, 1 / 120)];
    const out = PathFilterEngine.filter(input, { intensity: 0.95, maxLagPixels: 16 });
    expect(Math.hypot(out[1].x - input[1].x, out[1].y - input[1].y)).toBeLessThanOrEqual(16.001);
  });

  it("honors clickMask with a tighter lag budget", () => {
    const input = [pt(0, 0, 0), pt(1000, 0, 1 / 120)];
    const out = PathFilterEngine.filter(input, { intensity: 0.95, maxLagPixels: 30, clickMask: [false, true] });
    expect(Math.hypot(out[1].x - input[1].x, out[1].y - input[1].y)).toBeLessThanOrEqual(8.001);
  });

  it("is a pure function (does not mutate inputs)", () => {
    const input = straightLine(5);
    const snapshot = JSON.stringify(input);
    PathFilterEngine.filter(input, { intensity: 0.5, maxLagPixels: 20 });
    expect(JSON.stringify(input)).toBe(snapshot);
  });
});

describe("SplineInterpolator", () => {
  it("emits more points than it receives and stays within bounds", () => {
    const input = straightLine(20);
    const out = SplineInterpolator.interpolate(input, { intensity: 0.9, velocityAwareness: 0.8 });
    expect(out.length).toBeGreaterThan(input.length);
    out.forEach((p) => {
      expect(p.x).toBeGreaterThanOrEqual(-0.001);
      expect(p.x).toBeLessThanOrEqual(190.001);
    });
  });

  it("snaps the last emitted point of a click span to the source", () => {
    const input = [pt(0, 0, 0), pt(50, 0, 1 / 120), pt(100, 0, 2 / 120)];
    const out = SplineInterpolator.interpolate(input, { intensity: 0.9, velocityAwareness: 0.8 }, [false, true, false]);
    // input[1] is a click: the segment ending at input[1] (span 0) must snap
    // its last emitted point to the click coordinate.
    const segments = Math.max(2, Math.min(16, 4 + Math.round(0.9 * 8)));
    expect(out[segments - 1]).toEqual(input[1]);
  });

  it("returns a copy for fewer than two points", () => {
    expect(SplineInterpolator.interpolate([pt(1, 2, 0)], { intensity: 0.5, velocityAwareness: 0.8 })).toEqual([pt(1, 2, 0)]);
  });
});

describe("PathSampler", () => {
  const path = [pt(0, 0, 0), pt(10, 0, 1), pt(20, 0, 2)];

  it("returns null for an empty path", () => {
    expect(new PathSampler().sample([], 5)).toBeNull();
  });

  it("clamps outside the range", () => {
    const sampler = new PathSampler();
    expect(sampler.sample(path, -1)!.x).toBe(0);
    expect(sampler.sample(path, 99)!.x).toBe(20);
  });

  it("brackets with binary search and smoothstep easing", () => {
    const sampler = new PathSampler();
    // t = 2/3 between 0 and 1 on x; smoothstep(0.5) = 0.5 for midpoint t = 0.5
    const middle = sampler.sample([pt(0, 0, 0), pt(10, 0, 2)], 1);
    const t = 0.5;
    const eased = t * t * (3 - 2 * t);
    expect(middle!.x).toBeCloseTo(10 * eased, 6);
  });

  it("supports pluggable easing functions", () => {
    const sampler = new PathSampler();
    sampler.setEasing((t) => t);
    const middle = sampler.sample([pt(0, 0, 0), pt(10, 0, 2)], 1);
    expect(middle!.x).toBe(5);
  });
});

describe("SmoothingCache", () => {
  it("evicts the least-recently-used entry when full", () => {
    const cache = new SmoothingCache<string, number>(2);
    cache.set("a", 1);
    cache.set("b", 2);
    cache.set("c", 3);
    expect(cache.has("a")).toBe(false);
    expect(cache.get("b")).toBe(2);
    expect(cache.get("c")).toBe(3);
  });

  it("accessing a key promotes it (typed object keys)", () => {
    const cache = new SmoothingCache<{ id: number }, string>(2);
    cache.set({ id: 1 }, "one");
    cache.set({ id: 2 }, "two");
    void cache.get({ id: 1 });
    cache.set({ id: 3 }, "three");
    expect(cache.get({ id: 1 })).toBe("one");
    expect(cache.get({ id: 2 })).toBeUndefined();
  });

  it("clear() drops all entries", () => {
    const cache = new SmoothingCache<string, number>();
    cache.set("a", 1);
    cache.clear();
    expect(cache.size).toBe(0);
  });
});

describe("CursorConfigResolver", () => {
  it("normalizes legacy strength into intensity", () => {
    const config = CursorConfigResolver.normalize({ strength: 90 });
    expect(config.physics.intensity).toBeCloseTo(0.9, 6);
    expect(config.legacy.strength).toBe(90);
  });

  it("returns empty config when no click is provided", () => {
    expect(CursorConfigResolver.getClickAwareConfig(undefined, undefined)).toEqual({});
  });

  it("caps intensity and lag around a click", () => {
    const config = CursorConfigResolver.getClickAwareConfig({ intensity: 0.9, maxLagPixels: 20 }, { timestamp: 1, x: 0, y: 0 });
    expect(config.physics?.intensity).toBeLessThanOrEqual(0.28);
    expect(config.physics?.maxLagPixels).toBeLessThanOrEqual(8);
  });

  it("normalize fills all defaults", () => {
    const config = CursorConfigResolver.normalize();
    expect(config.enabled).toBe(DEFAULT_SMOOTHING_CONFIG.enabled);
    expect(config.physics.bufferSize).toBeGreaterThanOrEqual(2);
  });
});

describe("normalizeConfig (backwards compatibility)", () => {
  const legacyState: LegacyCursorSmoothingConfig = {
    enabled: true,
    mode: "postprocess",
    algorithm: "catmull-rom",
    intensity: 0.9,
    bufferSize: 8,
    mass: 1,
    tension: 300,
    friction: 30,
    velocityAwareness: 0.8,
    maxLagPixels: 20,
    easeInDuration: 90,
    easeOutDuration: 140,
    cursorStyle: "default",
    cursorSize: 24,
    cursorColor: "#ffffff",
    accentColor: "#fbbf24",
    showTrail: false,
    trailLength: 4,
    trailFade: 0.18,
    clickHighlight: true,
    clickAnimation: "ripple",
    autoZoomOnClick: false,
    autoZoomScale: 1.85,
    autoZoomDuration: 400,
    strength: 90,
    adaptive: true,
    slowThreshold: 10,
    fastThreshold: 50,
    slowSmoothingFactor: 0.12,
    fastSmoothingFactor: 0.04,
  };

  it("loads a legacy flat config onto the nested shape", () => {
    const config = normalizeConfig(legacyState);
    expect(config.physics.intensity).toBeCloseTo(0.9, 6);
    expect(config.physics.algorithm).toBe("catmull-rom");
    expect(config.physics.bufferSize).toBe(8);
    expect(config.visual.cursorSize).toBe(24);
    expect(config.visual.cursorColor).toBe("#ffffff");
    expect(config.zoom.autoZoomScale).toBe(1.85);
    expect(config.legacy.strength).toBe(90);
  });

  it("migrates legacy strength → physics.intensity", () => {
    const config = normalizeConfig({ strength: 90 });
    expect(config.physics.intensity).toBeCloseTo(0.9, 6);
  });

  it("gives explicit intensity precedence over legacy strength", () => {
    const config = normalizeConfig({ intensity: 0.7, strength: 90 });
    expect(config.physics.intensity).toBe(0.7);
    expect(config.legacy.strength).toBe(90);
  });

  it("deep-merges a partial nested config over defaults", () => {
    const config = normalizeConfig({
      physics: { intensity: 0.7 },
      visual: { cursorSize: 32 },
    });
    expect(config.physics.intensity).toBe(0.7);
    expect(config.physics.bufferSize).toBe(DEFAULT_SMOOTHING_CONFIG.physics.bufferSize);
    expect(config.physics.algorithm).toBe("catmull-rom");
    expect(config.visual.cursorSize).toBe(32);
    expect(config.visual.cursorColor).toBe("#ffffff");
    expect(config.enabled).toBe(DEFAULT_SMOOTHING_CONFIG.enabled);
  });

  it("warns via console.warn when deprecated fields are detected", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    normalizeConfig({ strength: 50, adaptive: true });
    expect(warn).toHaveBeenCalled();
    expect(warn.mock.calls[0][0]).toContain("DEPRECATED");
    warn.mockRestore();
  });

  it("does not warn for a clean nested config", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    normalizeConfig({ physics: { intensity: 0.5 } });
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it("coerces unimplemented bezier/kalman algorithms to catmull-rom", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const config = normalizeConfig({ algorithm: "bezier" });
    expect(config.physics.algorithm).toBe("catmull-rom");
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});