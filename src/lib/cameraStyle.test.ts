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
    expect(cameraZoomFactor(style, 1.85)).toBeCloseTo(0.7);
    expect(cameraZoomFactor(style, 2.5)).toBeCloseTo(0.7);
    // Linear in log(scale): halfway through a 1→1.85 zoom is half the shrink.
    expect(cameraZoomFactor(style, Math.sqrt(1.85))).toBeCloseTo(0.85);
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

  it("halves the gap to the corner when asked", () => {
    const bounds = { x: 0, y: 0, width: 1000, height: 600 };
    const br = shrinkBubbleTowardCorner({ x: 800, y: 400, width: 160, height: 160 }, 0.5, bounds, 0.5);
    expect(br.x + br.width).toBe(980);
    expect(br.y + br.height).toBe(580);
    const tl = shrinkBubbleTowardCorner({ x: 40, y: 40, width: 160, height: 160 }, 1, bounds, 0.5);
    expect(tl).toMatchObject({ x: 20, y: 20, width: 160 });
  });

  it("styledBubble shrinks to 80% and tucks into the corner at full zoom", () => {
    const out = styledBubble({ x: 800, y: 400, width: 160, height: 160 }, { x: 0, y: 0, width: 1000, height: 600 }, { ...DEFAULT_CAMERA_STYLE }, 2);
    expect(out.rect.width).toBeCloseTo(128);
    expect(out.radius).toBeCloseTo(64);
    expect(out.rect.x + out.rect.width).toBeCloseTo(980);
    expect(out.rect.y + out.rect.height).toBeCloseTo(580);
    const flat = styledBubble({ x: 800, y: 400, width: 160, height: 160 }, { x: 0, y: 0, width: 1000, height: 600 }, { ...DEFAULT_CAMERA_STYLE }, 1);
    expect(flat.rect).toEqual({ x: 800, y: 400, width: 160, height: 160 });
  });
});

describe("camera shapes, positions and opacity", () => {
  const bounds = { x: 0, y: 0, width: 1600, height: 900 };

  it("old saves open as Circle or Square with full opacity", async () => {
    const { normalizeCameraStyle } = await import("./cameraStyle");
    expect(normalizeCameraStyle({ roundness: 1 })).toMatchObject({ shape: "circle", opacity: 1 });
    expect(normalizeCameraStyle({ roundness: 0.24 })).toMatchObject({ shape: "square", roundness: 0.24 });
    expect(normalizeCameraStyle({ shape: "vertical", roundness: 1, opacity: 0.01 })).toMatchObject({ shape: "vertical", opacity: 0.1 });
    expect(normalizeCameraStyle({ shape: "nope" as never }).shape).toBe("circle");
  });

  it("a shape keeps the slot's area and its corner", async () => {
    const { shapeBubble, cameraShapeAspect } = await import("./cameraStyle");
    const slot = { x: 1336, y: 636, width: 200, height: 200 }; // bottom-right, 64 px gaps
    const wide = shapeBubble(slot, cameraShapeAspect("horizontal"), bounds);
    expect(wide.width / wide.height).toBeCloseTo(16 / 9);
    expect(wide.width * wide.height).toBeCloseTo(40000);
    expect(wide.x + wide.width).toBeCloseTo(1536);
    expect(wide.y + wide.height).toBeCloseTo(836);
    const tall = shapeBubble(slot, cameraShapeAspect("vertical"), bounds);
    expect(tall.width / tall.height).toBeCloseTo(0.8);
    expect(cameraShapeAspect("original", 4 / 3)).toBeCloseTo(4 / 3);
    expect(shapeBubble(slot, 1, bounds)).toEqual(slot);
    // centred slot stays centred
    const c = shapeBubble({ x: 700, y: 350, width: 200, height: 200 }, 16 / 9, bounds);
    expect(c.x + c.width / 2).toBeCloseTo(800);
    expect(c.y + c.height / 2).toBeCloseTo(450);
  });

  it("full roundness makes an oval for wide/tall shapes; Circle ignores the slider", async () => {
    const { cameraCornerRadii } = await import("./cameraStyle");
    expect(cameraCornerRadii({ shape: "vertical", roundness: 1 }, 160, 200)).toEqual({ radiusX: 80, radiusY: 100 });
    expect(cameraCornerRadii({ shape: "circle", roundness: 0 }, 200, 200)).toEqual({ radiusX: 100, radiusY: 100 });
    expect(cameraCornerRadii({ shape: "square", roundness: 0 }, 200, 200)).toEqual({ radiusX: 0, radiusY: 0 });
  });

  it("9 grid positions have equal edge gaps and round-trip", async () => {
    const { CAMERA_POSITIONS, cameraPositionPct, cameraPositionOf } = await import("./cameraStyle");
    const size = 200;
    for (const { value } of CAMERA_POSITIONS) {
      const { x, y } = cameraPositionPct(value, size, 1600, 900);
      const rect = { x: (x / 100) * 1600, y: (y / 100) * 900, width: size, height: size };
      expect(cameraPositionOf(rect, bounds)).toBe(value);
    }
    const br = cameraPositionPct("bottom-right", size, 1600, 900);
    const tl = cameraPositionPct("top-left", size, 1600, 900);
    expect((tl.x / 100) * 1600).toBeCloseTo(36); // 4% of 900
    expect(1600 - ((br.x / 100) * 1600 + size)).toBeCloseTo(36);
    expect(900 - ((br.y / 100) * 900 + size)).toBeCloseTo(36);
  });

  it("styledBubble shapes then shrinks for zoom, staying in the corner", async () => {
    const { styledBubble, normalizeCameraStyle } = await import("./cameraStyle");
    const style = normalizeCameraStyle({ shape: "horizontal", roundness: 0.24, zoomSize: 0.8 });
    const slot = { x: 1336, y: 636, width: 200, height: 200 };
    const normal = styledBubble(slot, bounds, style, 1);
    const zoomed = styledBubble(slot, bounds, style, 4);
    expect(zoomed.rect.width).toBeCloseTo(normal.rect.width * 0.8);
    expect(zoomed.rect.width / zoomed.rect.height).toBeCloseTo(16 / 9);
    expect(zoomed.rect.x + zoomed.rect.width).toBeGreaterThan(normal.rect.x + normal.rect.width - 1);
  });
});
