import { describe, expect, it } from "vitest";
import {
  DEFAULT_CAMERA_STYLE,
  LEGACY_RECTANGLE_ROUNDNESS,
  cameraCornerRadius,
  cameraZoomFactor,
  normalizeCameraStyle,
  shrinkBubbleTowardCorner,
  styledBubble,
} from "./cameraStyle";

describe("cameraStyle", () => {
  it("fills defaults and maps the old shapes", () => {
    expect(normalizeCameraStyle(undefined)).toEqual(DEFAULT_CAMERA_STYLE);
    expect(normalizeCameraStyle(undefined, "rectangle").roundness).toBe(LEGACY_RECTANGLE_ROUNDNESS);
    expect(normalizeCameraStyle({ roundness: 0.3 }, "ellipse").roundness).toBe(0.3);
    expect(normalizeCameraStyle({ roundness: 7, zoomSize: 0.01 })).toMatchObject({ roundness: 1, zoomSize: 0.3 });
  });

  it("roundness 1 is a circle, 0 is square", () => {
    expect(cameraCornerRadius({ roundness: 1 }, 200, 200)).toBe(100);
    expect(cameraCornerRadius({ roundness: 0 }, 200, 200)).toBe(0);
  });

  it("shrinks with the zoom and not at all when off", () => {
    const style = { shrinkDuringZoom: true, zoomSize: 0.7 };
    expect(cameraZoomFactor(style, 1)).toBe(1);
    expect(cameraZoomFactor(style, 2)).toBeCloseTo(0.7);
    const mid = cameraZoomFactor(style, 1.15);
    expect(mid).toBeLessThan(1);
    expect(mid).toBeGreaterThan(0.7);
    expect(cameraZoomFactor({ shrinkDuringZoom: false, zoomSize: 0.7 }, 2)).toBe(1);
  });

  it("keeps the bubble in its corner as it shrinks", () => {
    const bounds = { x: 0, y: 0, width: 1000, height: 600 };
    const br = shrinkBubbleTowardCorner({ x: 800, y: 400, width: 160, height: 160 }, 0.5, bounds);
    expect(br.x + br.width).toBe(960);
    expect(br.y + br.height).toBe(560);
    const tl = shrinkBubbleTowardCorner({ x: 40, y: 40, width: 160, height: 160 }, 0.5, bounds);
    expect(tl).toMatchObject({ x: 40, y: 40, width: 80 });
  });

  it("styledBubble combines both", () => {
    const out = styledBubble({ x: 800, y: 400, width: 160, height: 160 }, { x: 0, y: 0, width: 1000, height: 600 }, { ...DEFAULT_CAMERA_STYLE }, 2);
    expect(out.rect.width).toBeCloseTo(112);
    expect(out.radius).toBeCloseTo(56);
  });
});
