import { describe, it, expect } from "vitest";
import {
  cameraPresentationSpec,
  cameraPresentationPxRect,
  nextCameraPresentationMode,
  nextCameraAnchor,
  CAMERA_PRESENTATION_MODES,
  CAMERA_ANCHORS,
  PIP_SIZE_FRACTION,
  type CameraAnchor,
  type CameraPresentationMode,
} from "@/lib/cameraPresentation";
import { MIN_SPLIT_RATIO, MAX_SPLIT_RATIO } from "@/lib/studioLayout";

/**
 * A measured frame. The option keys are `containerWidth`/`containerHeight` —
 * the frame comes from the container the bubble is placed into, not from a
 * separate box, so passing the wrong keys here fails silently against the
 * 1920x1080 default rather than erroring.
 */
const FRAME = { containerWidth: 1920, containerHeight: 1080 };
const FRAME_W = 1920;
const FRAME_H = 1080;

describe("cameraPresentationSpec", () => {
  it("makes focus fill the whole frame", () => {
    const s = cameraPresentationSpec("focus", FRAME);
    expect(s.xPct).toBe(0);
    expect(s.yPct).toBe(0);
    expect(s.widthPct).toBe(100);
    expect(s.heightPct).toBe(100);
    expect(s.draggable).toBe(false);
  });

  it("makes panel span the full cross axis on one edge", () => {
    const s = cameraPresentationSpec("panel", FRAME);
    expect(s.heightPct).toBe(100);
    expect(s.yPct).toBe(0);
    expect(s.draggable).toBe(false);
  });

  it("places the panel on the requested edge", () => {
    expect(cameraPresentationSpec("panel", { ...FRAME, panelSide: "trailing" }).xPct).toBeGreaterThan(50);
    expect(cameraPresentationSpec("panel", { ...FRAME, panelSide: "leading" }).xPct).toBe(0);
  });

  it("keeps the panel within the split-layout bounds", () => {
    const s = cameraPresentationSpec("panel", FRAME);
    expect(s.widthPct / 100).toBeGreaterThanOrEqual(MIN_SPLIT_RATIO);
    expect(s.widthPct / 100).toBeLessThanOrEqual(MAX_SPLIT_RATIO);
  });

  it("clamps an overridden panel size", () => {
    const huge = cameraPresentationSpec("panel", { ...FRAME, sizeFraction: 0.9 });
    expect(huge.widthPct / 100).toBeLessThanOrEqual(MAX_SPLIT_RATIO);
  });

  it("leaves the pip bubble draggable and square", () => {
    const s = cameraPresentationSpec("pip", FRAME);
    expect(s.draggable).toBe(true);
    expect(s.aspectRatio).toBe("1 / 1");
  });

  it("resolves the pip bubble to equal pixel sides on a 16:9 frame", () => {
    // A square bubble needs *different* percentages on each axis, because the
    // axes have different lengths. Getting this wrong makes it elliptical.
    const s = cameraPresentationSpec("pip", FRAME);
    const rect = cameraPresentationPxRect(s, FRAME_W, FRAME_H);
    expect(rect.width).toBeCloseTo(rect.height, 6);
  });

  it("sizes the pip bubble off the short edge, not the width", () => {
    const wide = cameraPresentationSpec("pip", { containerWidth: 3840, containerHeight: 600 });
    const rect = cameraPresentationPxRect(wide, 3840, 600);
    expect(rect.width).toBeCloseTo(600 * PIP_SIZE_FRACTION, 6);

    const tall = cameraPresentationSpec("pip", { containerWidth: 600, containerHeight: 3840 });
    const tallRect = cameraPresentationPxRect(tall, 600, 3840);
    expect(tallRect.width).toBeCloseTo(600 * PIP_SIZE_FRACTION, 6);
  });

  it("stays circular on a portrait frame too", () => {
    const s = cameraPresentationSpec("pip", { containerWidth: 1080, containerHeight: 1920 });
    const rect = cameraPresentationPxRect(s, 1080, 1920);
    expect(rect.width).toBeCloseTo(rect.height, 6);
  });

  it("honours an explicit free-float position over the anchor", () => {
    const s = cameraPresentationSpec("pip", { ...FRAME, xPct: 40, yPct: 60 });
    expect(s.xPct).toBe(40);
    expect(s.yPct).toBe(60);
  });

  it("falls back to the anchor when only one coordinate is given", () => {
    // Half a position is not a position; a bubble snapped to one corner while
    // the user thinks they moved it is worse than ignoring the drag.
    const s = cameraPresentationSpec("pip", { ...FRAME, xPct: 40 });
    expect(s.xPct).not.toBe(40);
  });

  it("keeps every anchored bubble fully inside the frame", () => {
    for (const anchor of CAMERA_ANCHORS) {
      const s = cameraPresentationSpec("pip", { ...FRAME, anchor });
      expect(s.xPct, anchor).toBeGreaterThanOrEqual(0);
      expect(s.yPct, anchor).toBeGreaterThanOrEqual(0);
      expect(s.xPct + s.widthPct, anchor).toBeLessThanOrEqual(100.0001);
      expect(s.yPct + s.heightPct, anchor).toBeLessThanOrEqual(100.0001);
    }
  });

  it("puts an anchored bubble in the corner its name says", () => {
    const tl = cameraPresentationSpec("pip", { ...FRAME, anchor: "top-left" });
    const br = cameraPresentationSpec("pip", { ...FRAME, anchor: "bottom-right" });
    expect(tl.xPct).toBeLessThan(br.xPct);
    expect(tl.yPct).toBeLessThan(br.yPct);

    expect(cameraPresentationSpec("pip", { ...FRAME, anchor: "top-right" }).xPct)
      .toBeGreaterThan(tl.xPct);
    expect(cameraPresentationSpec("pip", { ...FRAME, anchor: "bottom-left" }).yPct)
      .toBeGreaterThan(tl.yPct);
  });

  it("defaults to a sane frame when none is measured", () => {
    const s = cameraPresentationSpec("pip");
    const rect = cameraPresentationPxRect(s, 1920, 1080);
    expect(rect.width).toBeGreaterThan(0);
    expect(rect.height).toBeGreaterThan(0);
  });

  it("is pure", () => {
    expect(cameraPresentationSpec("pip", FRAME)).toEqual(cameraPresentationSpec("pip", FRAME));
  });
});

describe("cameraPresentationPxRect", () => {
  it("converts percentages to pixels", () => {
    const spec = cameraPresentationSpec("focus", FRAME);
    expect(cameraPresentationPxRect(spec, 1920, 1080)).toEqual({
      x: 0,
      y: 0,
      width: 1920,
      height: 1080,
    });
  });

  it("is what the DOM renders, so the export draws the bubble in the same spot", () => {
    const s = cameraPresentationSpec("pip", FRAME);
    const rect = cameraPresentationPxRect(s, FRAME_W, FRAME_H);
    expect(rect.x).toBeCloseTo((s.xPct / 100) * FRAME_W, 10);
    expect(rect.width).toBeCloseTo((s.widthPct / 100) * FRAME_W, 10);
  });
});

describe("mode and anchor cycling", () => {
  it("cycles through every presentation mode and returns to the start", () => {
    const seen: CameraPresentationMode[] = [];
    let m: CameraPresentationMode = "pip";
    for (let i = 0; i < CAMERA_PRESENTATION_MODES.length; i++) {
      seen.push(m);
      m = nextCameraPresentationMode(m);
    }
    expect(seen).toEqual([...CAMERA_PRESENTATION_MODES]);
    expect(m).toBe("pip");
  });

  it("cycles through every anchor and returns to the start", () => {
    const seen: CameraAnchor[] = [];
    let a: CameraAnchor = "top-left";
    for (let i = 0; i < CAMERA_ANCHORS.length; i++) {
      seen.push(a);
      a = nextCameraAnchor(a);
    }
    expect(seen).toEqual([...CAMERA_ANCHORS]);
    expect(a).toBe("top-left");
  });
});