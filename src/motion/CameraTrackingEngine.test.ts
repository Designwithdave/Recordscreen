import { describe, expect, it } from "vitest";
import { CameraTrackingEngine, DEFAULT_CAMERA_TRACKING_CONFIG } from "./CameraTrackingEngine";
import type { CameraTrackKeyframe } from "./CameraTrackingEngine";

const kf = (time: number, x: number, y: number, zoom: number): CameraTrackKeyframe => ({ time, x, y, zoom });

describe("CameraTrackingEngine", () => {
  it("does not move the camera for a point inside the safe zone", () => {
    const engine = new CameraTrackingEngine();
    engine.loadSmoothedPath([
      { x: 500, y: 300, timestamp: 0.4 },
      { x: 500, y: 300, timestamp: 0.8 },
    ]);
    const keyframes = engine.generateTrackKeyframes(1000, 600);
    expect(keyframes.length).toBeGreaterThan(0);
    keyframes.forEach((k) => {
      expect(k.x).toBe(0);
      expect(k.y).toBe(0);
      expect(k.zoom).toBe(1);
    });
  });

  it("offsets the camera past the right safe-zone edge", () => {
    const engine = new CameraTrackingEngine();
    engine.loadSmoothedPath([
      { x: 800, y: 300, timestamp: 0.4 },
      { x: 800, y: 300, timestamp: 0.8 },
    ]);
    const keyframes = engine.generateTrackKeyframes(1000, 600);

    const safeRight = 1000 / 2 + Math.min(DEFAULT_CAMERA_TRACKING_CONFIG.safeZoneWidth, 1000) / 2;
    const dx = 800 - safeRight;
    const outside = keyframes[1];
    expect(outside.x).toBe(dx);
    expect(outside.y).toBe(0);
    expect(outside.zoom).toBeCloseTo(1 + (DEFAULT_CAMERA_TRACKING_CONFIG.zoomAmount - 1) * 0.5, 6);
  });

  it("offsets the camera past the top safe-zone edge", () => {
    const engine = new CameraTrackingEngine();
    engine.loadSmoothedPath([
      { x: 500, y: 100, timestamp: 0.4 },
      { x: 500, y: 100, timestamp: 0.8 },
    ]);
    const keyframes = engine.generateTrackKeyframes(1000, 600);

    const safeTop = 600 / 2 - Math.min(DEFAULT_CAMERA_TRACKING_CONFIG.safeZoneHeight, 600) / 2;
    const dy = 100 - safeTop;
    const outside = keyframes[1];
    expect(outside.y).toBe(dy);
    expect(outside.x).toBe(0);
  });

  it("returns the first keyframe before the first keyframe time", () => {
    const engine = new CameraTrackingEngine();
    const value = engine.evaluateAtTime([kf(0, 10, 20, 1.1), kf(50, 100, 200, 1.5)], -5);
    expect(value).toEqual({ x: 10, y: 20, zoom: 1.1 });
  });

  it("returns the last keyframe after the last keyframe time", () => {
    const engine = new CameraTrackingEngine();
    const value = engine.evaluateAtTime([kf(0, 10, 20, 1.1), kf(50, 100, 200, 1.5)], 500);
    expect(value).toEqual({ x: 100, y: 200, zoom: 1.5 });
  });

  it("interpolates zoom with smoothstep", () => {
    const engine = new CameraTrackingEngine();
    const value = engine.evaluateAtTime([kf(0, 0, 0, 1), kf(1, 0, 0, 2)], 0.25);
    const smoothstep = 0.25 * 0.25 * (3 - 2 * 0.25);
    expect(value.zoom).toBeCloseTo(1 + 1 * smoothstep, 6);
    expect(value.x).toBeCloseTo(0, 6);
  });

  it("returns a neutral state for an empty keyframe list", () => {
    const engine = new CameraTrackingEngine();
    expect(engine.evaluateAtTime([], 0)).toEqual({ x: 0, y: 0, zoom: 1 });
  });

  it("returns keyframes only if smoothing is enabled", () => {
    const engine = new CameraTrackingEngine({ enabled: false });
    engine.loadSmoothedPath([
      { x: 800, y: 300, timestamp: 0.4 },
      { x: 800, y: 300, timestamp: 0.8 },
    ]);
    expect(engine.generateTrackKeyframes(1000, 600)).toEqual([]);
  });

  it("returns no keyframes for a single-point path", () => {
    const engine = new CameraTrackingEngine();
    engine.loadSmoothedPath([{ x: 800, y: 300, timestamp: 0.4 }]);
    expect(engine.generateTrackKeyframes(1000, 600)).toEqual([]);
  });
});
