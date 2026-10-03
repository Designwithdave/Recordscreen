import { describe, expect, it } from "vitest";
import { CursorRingBuffer, CursorSmoothingEngine, RealtimeCursorSmoother, smoothCursorTrack } from "./CursorSmoothingEngine";
import { CursorConfigResolver } from "./CursorConfigResolver";
import { DEFAULT_SMOOTHING_CONFIG, type CursorRawPoint } from "./motionTypes";

const point = (x: number, y: number, timestamp: number) => ({ x, y, timestamp });

const rawPoints = (count: number, xStep = 10, yStep = 4, tStep = 1 / 120) =>
  Array.from({ length: count }, (_, i) => ({ t: i * tStep, x: i * xStep, y: i * yStep }));

describe("CursorSmoothingEngine", () => {
  it("keeps a bounded ring buffer in chronological order", () => {
    const buffer = new CursorRingBuffer(3);
    [0, 1, 2, 3].forEach((x) => buffer.push(point(x, 0, x)));
    expect(buffer.size).toBe(3);
    expect(buffer.toArray().map((p) => p.x)).toEqual([1, 2, 3]);
  });

  it("forEach iterates in chronological order without allocating", () => {
    const buffer = new CursorRingBuffer(3);
    [0, 1, 2, 3].forEach((x) => buffer.push(point(x, 0, x)));
    const visited: number[] = [];
    buffer.forEach((p) => visited.push(p.x));
    expect(visited).toEqual([1, 2, 3]);
    expect(buffer.size).toBe(3);
  });

  it("clear empties the ring buffer", () => {
    const buffer = new CursorRingBuffer(3);
    [0, 1, 2].forEach((x) => buffer.push(point(x, 0, x)));
    buffer.clear();
    expect(buffer.size).toBe(0);
    expect(buffer.toArray()).toEqual([]);
  });

  it("dispose releases the smoothing engine cache", () => {
    const engine = new CursorSmoothingEngine();
    const input = rawPoints(10);
    const first = engine.generateSmoothedPath(input, { intensity: 0.6 });
    expect(engine.generateSmoothedPath(input, { intensity: 0.6 })).toBe(first);
    engine.dispose();
    const after = engine.generateSmoothedPath(input, { intensity: 0.6 });
    expect(after).not.toBe(first);
  });

  it("smoothCursorTrack keeps cursorType metadata on the sorted fast path", () => {
    const track = [
      { t: 0, x: 0, y: 0, cursorType: "default" },
      { t: 1 / 120, x: 10, y: 5, cursorType: "pointer" },
      { t: 2 / 120, x: 20, y: 10 },
    ];
    const out = smoothCursorTrack(track, { intensity: 0.5, strength: 50 });
    expect(out.length).toBeGreaterThan(2);
    expect(out[0].cursorType).toBe("default");
    expect(out[1].cursorType).toBe("pointer");
    expect(out.map((p) => p.t)).toEqual([...out.map((p) => p.t)].sort((a, b) => a - b));
  });


  it("does not overshoot a straight-line track", () => {
    const engine = new CursorSmoothingEngine();
    const result = engine.generateSmoothedPath(
      Array.from({ length: 20 }, (_, i) => ({ t: i / 120, x: i * 10, y: i * 4 })),
      { physics: { intensity: 0.9 } },
    );
    result.smoothedPath.forEach((p) => {
      expect(p.x).toBeGreaterThanOrEqual(-0.001);
      expect(p.x).toBeLessThanOrEqual(190.001);
      expect(p.y).toBeGreaterThanOrEqual(-0.001);
      expect(p.y).toBeLessThanOrEqual(76.001);
    });
  });

  it("caps intensity and lag around a click", () => {
    const config = CursorConfigResolver.getClickAwareConfig({ intensity: 0.9, maxLagPixels: 20 }, { timestamp: 1, x: 100, y: 100 });
    expect(config.physics?.intensity).toBeLessThanOrEqual(0.28);
    expect(config.physics?.maxLagPixels).toBeLessThanOrEqual(8);
  });

  it("clamps real-time presentation lag", () => {
    const smoother = new RealtimeCursorSmoother({
      physics: { intensity: 0.95, maxLagPixels: 20 },
    });
    smoother.push(point(0, 0, 0));
    const state = smoother.push(point(1000, 0, 1 / 120));
    expect(Math.hypot(state.position.x - 1000, state.position.y)).toBeLessThanOrEqual(20.001);
  });

  describe("generateSmoothedPath edge cases", () => {
    it("returns an empty result for an empty path", () => {
      const engine = new CursorSmoothingEngine();
      const result = engine.generateSmoothedPath([]);
      expect(result.rawPath).toEqual([]);
      expect(result.smoothedPath).toEqual([]);
    });

    it("returns a single point for a single-point path", () => {
      const engine = new CursorSmoothingEngine();
      const result = engine.generateSmoothedPath([{ t: 0, x: 42, y: 7 }]);
      expect(result.smoothedPath).toHaveLength(1);
      expect(result.smoothedPath[0]).toMatchObject({ x: 42, y: 7 });
    });

    it("survives identical timestamps without division-by-zero", () => {
      const engine = new CursorSmoothingEngine();
      const result = engine.generateSmoothedPath(rawPoints(20, 10, 4, 0));
      expect(result.smoothedPath.length).toBeGreaterThan(0);
      result.smoothedPath.forEach((p) => {
        expect(Number.isFinite(p.x)).toBe(true);
        expect(Number.isFinite(p.y)).toBe(true);
        expect(Number.isFinite(p.timestamp)).toBe(true);
      });
    });
  });

  describe("caching", () => {
    it("returns the identical result object on a cache hit", () => {
      const engine = new CursorSmoothingEngine();
      const input = rawPoints(10);
      const first = engine.generateSmoothedPath(input, { intensity: 0.6 });
      const second = engine.generateSmoothedPath(input, { intensity: 0.6 });
      expect(second).toBe(first);
    });

    it("evicts the least-recently-used entry past the cache cap", () => {
      const engine = new CursorSmoothingEngine();
      const keys = Array.from({ length: 33 }, (_, i) => ({ intensity: 0.4 + i * 0.002 }));
      const first = engine.generateSmoothedPath(rawPoints(10), keys[0]);
      for (let i = 1; i < keys.length; i++) {
        engine.generateSmoothedPath(rawPoints(10), keys[i]);
      }
      const afterEviction = engine.generateSmoothedPath(rawPoints(10), keys[0]);
      expect(afterEviction).not.toBe(first);
    });

    it("invalidateCache() clears all cached entries", () => {
      const engine = new CursorSmoothingEngine();
      const input = rawPoints(10);
      const first = engine.generateSmoothedPath(input, { intensity: 0.6 });
      const cached = engine.generateSmoothedPath(input, { intensity: 0.6 });
      expect(cached).toBe(first);

      engine.invalidateCache();
      const after = engine.generateSmoothedPath(input, { intensity: 0.6 });
      expect(after).not.toBe(first);
    });
  });

  describe("high-intensity smoothing", () => {
    it("keeps the smoothed path inside the raw bounds at intensity 0.95 with low velocity awareness", () => {
      const engine = new CursorSmoothingEngine();
      const result = engine.generateSmoothedPath(
        rawPoints(30, 8, 3),
        { intensity: 0.95, velocityAwareness: 0.05, strength: 95 },
      );
      const maxX = result.rawPath.at(-1)!.x;
      const maxY = result.rawPath.at(-1)!.y;
      result.smoothedPath.forEach((p) => {
        expect(p.x).toBeGreaterThanOrEqual(-0.01);
        expect(p.x).toBeLessThanOrEqual(maxX + 0.01);
        expect(p.y).toBeGreaterThanOrEqual(-0.01);
        expect(p.y).toBeLessThanOrEqual(maxY + 0.01);
      });
    });
  });

  describe("click preservation", () => {
    it("preserves a click point exactly instead of smoothing over it", () => {
      const engine = new CursorSmoothingEngine();
      const result = engine.generateSmoothedPath([
        { t: 0, x: 10, y: 10 },
        { t: 0.1, x: 10, y: 10, click: true },
        { t: 0.2, x: 10, y: 10 },
      ]);
      expect(result.smoothedPath.length).toBeGreaterThan(0);
      result.smoothedPath.forEach((p) => {
        expect(p.x).toBe(10);
        expect(p.y).toBe(10);
      });
    });

    it("anchors the smoothed end to the click coordinate within its reduced lag budget", () => {
      const engine = new CursorSmoothingEngine();
      const result = engine.generateSmoothedPath([
        { t: 0, x: 0, y: 0 },
        { t: 0.1, x: 100, y: 0 },
        { t: 0.2, x: 100, y: 0, click: true },
      ]);
      const tail = result.smoothedPath.at(-1)!;
      expect(Math.hypot(tail.x - 100, tail.y - 0)).toBeLessThanOrEqual(8.001);
    });
  });

  describe("sampleAt", () => {
    const engine = new CursorSmoothingEngine();
    const path = [point(0, 0, 0), point(100, 0, 1), point(200, 0, 2)];

    it("returns null for an empty path", () => {
      expect(engine.sampleAt([], 0)).toBeNull();
    });

    it("clamps to the first point before the path start", () => {
      const sample = engine.sampleAt(path, -5);
      expect(sample).toMatchObject({ x: 0, y: 0, timestamp: -5 });
    });

    it("clamps to the last point past the path end", () => {
      const sample = engine.sampleAt(path, 99);
      expect(sample).toMatchObject({ x: 200, y: 0, timestamp: 99 });
    });

    it("interpolates a finite in-between sample", () => {
      const sample = engine.sampleAt(path, 1.5);
      expect(Number.isFinite(sample!.x)).toBe(true);
      expect(sample!.timestamp).toBe(1.5);
    });
  });
});

describe("RealtimeCursorSmoother", () => {
  it("initializes position on the first push without NaN", () => {
    const smoother = new RealtimeCursorSmoother();
    const state = smoother.push(point(100, 50, 0));
    expect(Number.isFinite(state.position.x)).toBe(true);
    expect(Number.isFinite(state.position.y)).toBe(true);
    expect(state.position.x).toBe(100);
    expect(state.position.y).toBe(50);
  });

  it("returns null from sample() before any push", () => {
    expect(new RealtimeCursorSmoother().sample(0)).toBeNull();
  });

  it("dispose clears realtime state and allows a fresh push", () => {
    const smoother = new RealtimeCursorSmoother({ intensity: 0.5 });
    smoother.push(point(0, 0, 0));
    smoother.push(point(10, 0, 1 / 120));
    smoother.dispose();
    expect(smoother.sample(5)).toBeNull();
    const next = smoother.push(point(1, 1, 10));
    expect(next.position).toMatchObject({ x: 1, y: 1, timestamp: 10 });
    expect(next.trail).toEqual([point(1, 1, 10)]);
  });

  it("computes correct velocity after 3+ points", () => {
    const smoother = new RealtimeCursorSmoother({
      physics: { algorithm: "catmull-rom", intensity: 1, velocityAwareness: 0 },
    });
    smoother.push(point(0, 0, 0));
    smoother.push(point(100, 0, 100));
    const third = smoother.push(point(200, 0, 200));
    expect(third.velocity.x).toBeCloseTo(1000, 0);
    expect(third.velocity.y).toBeCloseTo(0, 6);
  });

  it("keeps mass-spring output stable without diverging", () => {
    const smoother = new RealtimeCursorSmoother({
      physics: { algorithm: "mass-spring", friction: 40, tension: 200, mass: 1, intensity: 0.5 },
    });
    smoother.push(point(0, 0, 0));
    let targetX = 0;
    for (let i = 1; i <= 40; i++) {
      targetX += 5;
      const state = smoother.push(point(targetX, 0, i * 100));
      expect(Number.isFinite(state.position.x)).toBe(true);
      expect(Number.isFinite(state.position.y)).toBe(true);
      expect(state.position.x).toBeGreaterThanOrEqual(-100);
      expect(state.position.x).toBeLessThanOrEqual(targetX + 100);
      expect(Math.abs(state.position.y)).toBeLessThan(1e-6);
    }
  });

  it("sample() freezes the last state at an arbitrary timestamp", () => {
    const smoother = new RealtimeCursorSmoother({
      physics: { algorithm: "catmull-rom", intensity: 1, velocityAwareness: 0 },
    });
    smoother.push(point(0, 0, 0));
    smoother.push(point(30, 40, 100));

    const snap = smoother.sample(1234);
    expect(snap).not.toBeNull();
    expect(snap!.position.timestamp).toBe(1234);
    const frozenX = snap!.position.x;
    const frozenY = snap!.position.y;

    snap!.position.x = 9999;
    snap!.position.y = 9999;
    const again = smoother.sample(5678);
    expect(again!.position.x).toBe(frozenX);
    expect(again!.position.y).toBe(frozenY);
    expect(again!.position.timestamp).toBe(5678);
  });

    it("reduces intensity for rapid clicks (<120ms apart)", () => {
      const makeSmoother = () =>
        new RealtimeCursorSmoother({ physics: { intensity: 0.5, velocityAwareness: 0.8 } });

      const withClick = makeSmoother();
      withClick.push(point(0, 0, 0), true);
      const afterClick = withClick.push(point(30, 0, 60));

      const withoutClick = makeSmoother();
      withoutClick.push(point(0, 0, 0));
      const afterPlain = withoutClick.push(point(30, 0, 60));

      expect(afterClick.position.x).toBeLessThan(afterPlain.position.x);
      expect(afterClick.position.x).toBeLessThan(30);
    });
  });

describe("smoothCursorTrack", () => {
  it("preserves clicks and cursorType metadata through smoothing", () => {
    const raw: CursorRawPoint[] = [
      { t: 0, x: 0, y: 0 },
      { t: 0.1, x: 10, y: 10, click: true, cursorType: "pointer" },
      { t: 0.2, x: 20, y: 20 },
    ];
    const out = smoothCursorTrack(raw, { physics: { intensity: 0.8 } });
    expect(out.length).toBeGreaterThan(0);
    const clickPoint = out.find((p) => p.click);
    expect(clickPoint).toBeDefined();
    expect(clickPoint!.cursorType).toBe("pointer");
    // The first emitted point reflects the sample at-or-before its timestamp.
    expect(out[0].cursorType).toBeUndefined();
  });

  it("returns raw data unchanged when smoothing is disabled", () => {
    const raw: CursorRawPoint[] = [
      { t: 0, x: 0, y: 0 },
      { t: 1, x: 5, y: 5 },
    ];
    expect(smoothCursorTrack(raw, { enabled: false })).toBe(raw);
  });

  it("returns raw data unchanged when intensity is zero", () => {
    const raw: CursorRawPoint[] = [
      { t: 0, x: 0, y: 0 },
      { t: 1, x: 5, y: 5 },
    ];
    expect(smoothCursorTrack(raw, { physics: { intensity: 0 } })).toBe(raw);
  });
});
