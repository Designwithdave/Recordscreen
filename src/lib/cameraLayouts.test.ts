import { describe, expect, it } from "vitest";
import {
  LAYOUT_TRANSITION_SECS,
  MIN_LAYOUT_SEGMENT_SECS,
  computeLayoutFrame,
  computeLayoutMixFrame,
  isPlainOverlayMix,
  layoutFrameAtTime,
  mixUsesCutout,
  resolveCameraLayoutMix,
  coverCrop,
  deleteLayoutSegment,
  ensureLayoutSegments,
  layoutCutoutAmount,
  layoutFadeEase,
  layoutFrameFor,
  layoutMotionEase,
  moveLayoutBoundary,
  normalizeLayoutSegments,
  rebaseLayoutSegmentsForSpeed,
  resolveCameraLayoutAtTime,
  setLayoutSegmentKind,
  splitLayoutSegmentAt,
  type CameraLayoutSegment,
  type LayoutGeometryInput,
} from "./cameraLayouts";

const seg = (id: string, start: number, end: number, layout: CameraLayoutSegment["layout"]): CameraLayoutSegment => ({
  id,
  start,
  end,
  layout,
});

function expectTiled(list: CameraLayoutSegment[], duration: number) {
  expect(list[0].start).toBe(0);
  expect(list[list.length - 1].end).toBe(duration);
  for (let i = 1; i < list.length; i++) expect(list[i].start).toBe(list[i - 1].end);
}

describe("segment editing", () => {
  it("empty list means overlay everywhere", () => {
    expect(normalizeLayoutSegments([], 10)).toEqual([]);
    expect(ensureLayoutSegments([], 10)).toEqual([seg("layout-default", 0, 10, "overlay")]);
    expect(resolveCameraLayoutAtTime([], 3)).toBeNull();
  });

  it("normalizes gaps, overlaps, order and out-of-range times", () => {
    const list = normalizeLayoutSegments(
      [seg("b", 4, 6, "split"), seg("a", 1, 5, "camera-full"), seg("c", 7, 99, "screen-only")],
      10
    );
    expect(list.map((s) => s.id)).toEqual(["a", "b", "c"]);
    expectTiled(list, 10);
    expect(list[1]).toMatchObject({ start: 4, end: 7 });
  });

  it("folds slivers into a neighbour and drops unknown layouts", () => {
    const list = normalizeLayoutSegments(
      [seg("a", 0, 5, "split"), seg("b", 5, 5.1, "overlay"), seg("c", 5.1, 10, "camera-full"), { id: "x", start: 6, end: 7, layout: "nope" as never }],
      10
    );
    expect(list.map((s) => s.id)).toEqual(["a", "c"]);
    expectTiled(list, 10);
  });

  it("splits at the playhead and refuses slivers", () => {
    const { segments, newId } = splitLayoutSegmentAt([], 4, 10);
    expect(newId).not.toBeNull();
    expect(segments.map((s) => [s.start, s.end, s.layout])).toEqual([
      [0, 4, "overlay"],
      [4, 10, "overlay"],
    ]);
    expect(splitLayoutSegmentAt(segments, 4 + MIN_LAYOUT_SEGMENT_SECS / 2, 10).newId).toBeNull();
  });

  it("changes a layout, moves a cut with clamping, deletes into the previous", () => {
    let list = splitLayoutSegmentAt([], 4, 10).segments;
    list = splitLayoutSegmentAt(list, 7, 10).segments;
    list = setLayoutSegmentKind(list, list[1].id, "split", 10);
    expect(list.map((s) => s.layout)).toEqual(["overlay", "split", "overlay"]);

    list = moveLayoutBoundary(list, 0, 5, 10);
    expect(list[0].end).toBe(5);
    expect(list[1].start).toBe(5);
    list = moveLayoutBoundary(list, 0, 100, 10);
    expect(list[1].start).toBeCloseTo(7 - MIN_LAYOUT_SEGMENT_SECS);
    expectTiled(list, 10);

    const middle = list[1].id;
    list = deleteLayoutSegment(list, middle, 10);
    expect(list).toHaveLength(2);
    expectTiled(list, 10);
    list = deleteLayoutSegment(list, list[0].id, 10);
    expect(list).toHaveLength(1);
    expect(deleteLayoutSegment(list, list[0].id, 10)).toHaveLength(1);
  });

  it("rebases for export speed", () => {
    expect(rebaseLayoutSegmentsForSpeed([seg("a", 0, 4, "split")], 2)[0]).toMatchObject({ start: 0, end: 2 });
  });
});

describe("resolveCameraLayoutAtTime", () => {
  const list = [seg("a", 0, 4, "overlay"), seg("b", 4, 10, "split"), seg("c", 10, 12, "split")];

  it("holds a layout and animates after a cut", () => {
    expect(resolveCameraLayoutAtTime(list, 2)).toEqual({ from: "overlay", to: "overlay", progress: 1 });
    expect(resolveCameraLayoutAtTime(list, 4)).toEqual({ from: "overlay", to: "split", progress: 0 });
    const mid = resolveCameraLayoutAtTime(list, 4 + LAYOUT_TRANSITION_SECS / 2)!;
    expect(mid.progress).toBeCloseTo(0.5);
    expect(resolveCameraLayoutAtTime(list, 4 + LAYOUT_TRANSITION_SECS)).toEqual({ from: "split", to: "split", progress: 1 });
  });

  it("does not animate between two segments with the same layout", () => {
    expect(resolveCameraLayoutAtTime(list, 10.01)).toEqual({ from: "split", to: "split", progress: 1 });
  });

  it("past the end keeps the last layout", () => {
    expect(resolveCameraLayoutAtTime(list, 50)?.to).toBe("split");
  });
});

describe("geometry", () => {
  const input: LayoutGeometryInput = {
    sceneWidth: 1920,
    sceneHeight: 1080,
    card: { x: 96, y: 54, width: 1728, height: 972 },
    cardRadius: 16,
    bubble: { x: 1500, y: 700, width: 200, height: 200 },
    bubbleRadius: 100,
    hasCamera: true,
  };
  const inside = (r: { x: number; y: number; width: number; height: number }) => {
    expect(r.x).toBeGreaterThanOrEqual(-0.01);
    expect(r.y).toBeGreaterThanOrEqual(-0.01);
    expect(r.x + r.width).toBeLessThanOrEqual(1920.01);
    expect(r.y + r.height).toBeLessThanOrEqual(1080.01);
  };
  const screenRect = (f: ReturnType<typeof layoutFrameFor>) => ({
    x: input.card.x * f.screen.scale + f.screen.tx,
    y: input.card.y * f.screen.scale + f.screen.ty,
    width: input.card.width * f.screen.scale,
    height: input.card.height * f.screen.scale,
  });

  it("overlay is the untouched card plus the bubble", () => {
    const f = layoutFrameFor("overlay", input);
    expect(f.screen).toEqual({ scale: 1, tx: 0, ty: 0, opacity: 1 });
    expect(f.camera.rect).toEqual(input.bubble);
    expect(f.camera.opacity).toBe(1);
  });

  it("screen only hides the camera", () => {
    expect(layoutFrameFor("screen-only", input).camera.opacity).toBe(0);
  });

  it("fullscreen camera fills the scene and hides the screen", () => {
    const f = layoutFrameFor("camera-full", input);
    expect(f.screen.opacity).toBe(0);
    expect(f.camera.rect.width).toBeGreaterThan(1700);
    inside(f.camera.rect);
  });

  it("split screen puts two equal-height cards side by side without overlap", () => {
    const f = layoutFrameFor("split", input);
    const s = screenRect(f);
    const c = f.camera.rect;
    inside(s);
    inside(c);
    expect(c.height).toBeCloseTo(s.height);
    expect(c.y).toBeCloseTo(s.y);
    expect(c.x).toBeGreaterThan(s.x + s.width);
    // Centred as a group.
    expect(s.x).toBeCloseTo(1920 - (c.x + c.width));
  });

  it("split screen stacks on portrait scenes", () => {
    const f = layoutFrameFor("split", { ...input, sceneWidth: 1080, sceneHeight: 1920, card: { x: 54, y: 656, width: 972, height: 547 } });
    const c = f.camera.rect;
    const sy = 656 * f.screen.scale + f.screen.ty;
    expect(c.y).toBeGreaterThan(sy + 547 * f.screen.scale);
  });

  it("camera cutout stands on the bottom edge beside the screen", () => {
    const f = layoutFrameFor("camera-cutout", input);
    const s = screenRect(f);
    expect(f.camera.rect.y + f.camera.rect.height).toBeCloseTo(1080);
    inside(s);
    inside(f.camera.rect);
    expect(s.width).toBeLessThan(input.card.width);
  });

  it("only camera cutout removes the background", () => {
    expect(layoutCutoutAmount(layoutFrameFor("camera-cutout", input))).toBe(1);
    for (const kind of ["overlay", "screen-only", "camera-full", "split"] as const) {
      expect(layoutCutoutAmount(layoutFrameFor(kind, input))).toBe(0);
    }
    expect(layoutCutoutAmount(null)).toBe(0);
  });

  it("fades the cutout in and out with the transition fade", () => {
    const into = computeLayoutFrame({ from: "split", to: "camera-cutout", progress: 0.3 }, input);
    expect(layoutCutoutAmount(into)).toBeCloseTo(layoutFadeEase(0.3));
    const out = computeLayoutFrame({ from: "camera-cutout", to: "split", progress: 0.3 }, input);
    expect(layoutCutoutAmount(out)).toBeCloseTo(1 - layoutFadeEase(0.3));
  });

  it("without a camera every layout shows the screen", () => {
    for (const kind of ["camera-full", "split", "camera-cutout"] as const) {
      const f = layoutFrameFor(kind, { ...input, hasCamera: false });
      expect(f.screen).toEqual({ scale: 1, tx: 0, ty: 0, opacity: 1 });
      expect(f.camera.opacity).toBe(0);
    }
  });

  it("blends halfway through a transition", () => {
    const a = layoutFrameFor("overlay", input);
    const b = layoutFrameFor("split", input);
    const m = computeLayoutFrame({ from: "overlay", to: "split", progress: 0.5 }, input);
    const k = layoutMotionEase(0.5);
    expect(m.screen.scale).toBeCloseTo(a.screen.scale + (b.screen.scale - a.screen.scale) * k);
    expect(m.camera.rect.x).toBeCloseTo(a.camera.rect.x + (b.camera.rect.x - a.camera.rect.x) * k);
    // The spring is past halfway at the midpoint and the fade has finished.
    expect(k).toBeGreaterThan(0.8);
    expect(m.camera.opacity).toBeCloseTo(1);
  });

  it("spring and fade curves start at rest and end exactly", () => {
    expect(layoutMotionEase(0)).toBe(0);
    expect(layoutMotionEase(1)).toBe(1);
    expect(layoutMotionEase(0.01)).toBeLessThan(0.01);
    let prev = 0;
    for (let i = 1; i <= 100; i++) {
      const v = layoutMotionEase(i / 100);
      expect(v).toBeGreaterThanOrEqual(prev);
      expect(v).toBeLessThanOrEqual(1);
      prev = v;
    }
    expect(layoutFadeEase(0)).toBe(0);
    expect(layoutFadeEase(0.55)).toBe(1);
  });

  it("coverCrop keeps the destination aspect and centres", () => {
    const c = coverCrop(1280, 720, 400, 400);
    expect(c.sw / c.sh).toBeCloseTo(1);
    expect(c.sx).toBeCloseTo(280);
    const t = coverCrop(1280, 720, 300, 600);
    expect(t.sw / t.sh).toBeCloseTo(0.5);
  });
});

describe("hidden bubble", () => {
  it("stays hidden in overlay but the camera shows in other layouts", () => {
    const input: LayoutGeometryInput = {
      sceneWidth: 1920,
      sceneHeight: 1080,
      card: { x: 96, y: 54, width: 1728, height: 972 },
      cardRadius: 16,
      bubble: { x: 1500, y: 700, width: 200, height: 200 },
      bubbleRadius: 100,
      bubbleVisible: false,
      hasCamera: true,
    };
    expect(layoutFrameFor("overlay", input).camera.opacity).toBe(0);
    expect(layoutFrameFor("split", input).camera.opacity).toBe(1);
    expect(computeLayoutFrame({ from: "overlay", to: "split", progress: 0.25 }, input).camera.opacity).toBeCloseTo(layoutFadeEase(0.25));
  });
});

describe("layout mix (additive transitions)", () => {
  const input: LayoutGeometryInput = {
    sceneWidth: 1920,
    sceneHeight: 1080,
    card: { x: 96, y: 54, width: 1728, height: 972 },
    cardRadius: 16,
    bubble: { x: 1500, y: 700, width: 200, height: 200 },
    bubbleRadius: 100,
    hasCamera: true,
  };
  const values = (time: number, list: CameraLayoutSegment[]) => {
    const f = layoutFrameAtTime(list, time, input)!;
    return [f.camera.rect.x, f.camera.rect.y, f.camera.rect.width, f.camera.rect.height, f.screen.tx, f.screen.ty, f.screen.scale * 1000];
  };

  it("is a single layout away from changes and null without segments", () => {
    const list = [seg("a", 0, 4, "overlay"), seg("b", 4, 10, "split")];
    expect(resolveCameraLayoutMix([], 1)).toBeNull();
    expect(resolveCameraLayoutMix(list, 2)).toEqual([{ layout: "overlay", motion: 1, fade: 1 }]);
    expect(resolveCameraLayoutMix(list, 4 + LAYOUT_TRANSITION_SECS)).toEqual([{ layout: "split", motion: 1, fade: 1 }]);
    expect(isPlainOverlayMix(resolveCameraLayoutMix(list, 2))).toBe(true);
    expect(isPlainOverlayMix(resolveCameraLayoutMix(list, 4.1))).toBe(false);
  });

  it("matches the single-transition curve for one change", () => {
    const list = [seg("a", 0, 4, "overlay"), seg("b", 4, 10, "split")];
    for (const p of [0.1, 0.35, 0.7]) {
      const t = 4 + p * LAYOUT_TRANSITION_SECS;
      const mixed = computeLayoutMixFrame(resolveCameraLayoutMix(list, t)!, input);
      const single = computeLayoutFrame({ from: "overlay", to: "split", progress: p }, input);
      expect(mixed.camera.rect.x).toBeCloseTo(single.camera.rect.x, 6);
      expect(mixed.screen.scale).toBeCloseTo(single.screen.scale, 9);
      expect(mixed.camera.opacity).toBeCloseTo(single.camera.opacity, 9);
    }
  });

  it("weights are never negative and always add up to 1", () => {
    const list = [seg("a", 0, 2, "overlay"), seg("b", 2, 2.3, "split"), seg("c", 2.3, 2.6, "camera-full"), seg("d", 2.6, 2.9, "camera-cutout"), seg("e", 2.9, 8, "overlay")];
    for (let t = 1.9; t < 4; t += 0.01) {
      const mix = resolveCameraLayoutMix(list, t)!;
      for (const e of mix) {
        expect(e.motion).toBeGreaterThanOrEqual(-1e-12);
        expect(e.fade).toBeGreaterThanOrEqual(-1e-12);
      }
      expect(mix.reduce((a, e) => a + e.motion, 0)).toBeCloseTo(1, 9);
      expect(mix.reduce((a, e) => a + e.fade, 0)).toBeCloseTo(1, 9);
    }
  });

  it("glides on without a jump when layouts change faster than a transition", () => {
    const quick = [seg("a", 0, 2, "overlay"), seg("b", 2, 2.4, "split"), seg("c", 2.4, 2.8, "camera-full"), seg("d", 2.8, 6, "overlay")];
    const back = [seg("a", 0, 2, "overlay"), seg("b", 2, 2.5, "camera-full"), seg("c", 2.5, 6, "overlay")];
    for (const list of [quick, back]) {
      const dt = 1 / 240;
      let prev = values(1.9, list);
      for (let t = 1.9 + dt; t < 4.2; t += dt) {
        const v = values(t, list);
        // At most a smooth glide per 1/240 s (a single change moves up to ~7 px).
        for (let i = 0; i < v.length; i++) expect(Math.abs(v[i] - prev[i])).toBeLessThan(25);
        prev = v;
      }
    }
  });

  it("asks for a person mask whenever Camera cutout is in the mix", () => {
    const list = [seg("a", 0, 2, "camera-cutout"), seg("b", 2, 2.3, "split"), seg("c", 2.3, 6, "overlay")];
    expect(mixUsesCutout(resolveCameraLayoutMix(list, 1))).toBe(true);
    // Cutout is still fading out while a later change has already started.
    expect(mixUsesCutout(resolveCameraLayoutMix(list, 2.4))).toBe(true);
    expect(mixUsesCutout(resolveCameraLayoutMix(list, 4))).toBe(false);
  });
});
