/**
 * Tests for the camera bubble's boundary math.
 *
 * The failure modes that matter here are silent visual ones: a Restricted-mode
 * regression that lets the bubble escape the cover card, or a Free-mode range
 * that is wrong enough to park the bubble off-screen or lose it entirely. The
 * legacy (no travel range) behaviour is pinned explicitly so adding free float
 * cannot quietly change it.
 */

import { describe, it, expect } from "vitest";
import {
  BASE_CAMERA_SIZE_FRACTION,
  cameraBubbleSize,
  cameraPxRect,
  cameraSceneLayout,
  cameraTravelRangeForScene,
  cameraTravelRangeForZone,
  clampCameraPosition,
  type CameraState,
  type CameraTravelRange,
} from "./cameraKeyframes";

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const CARD = { left: 100, top: 50, width: 800, height: 450 };
/** Preview zone: the card plus padding on every side. */
const ZONE = { left: 40, top: 20, width: 920, height: 510 };

const stateAt = (x: number, y: number, scale = 1): CameraState => ({
  x,
  y,
  scale,
  visible: true,
});

const bubblePx = (scale = 1) =>
  Math.min(CARD.width, CARD.height) * BASE_CAMERA_SIZE_FRACTION * scale;

/**
 * Contain-fit a rect of aspect `ratio` inside bounds — mirrors
 * `fitSizeWithinBounds` (preview) and `fitContainRect` (export), which are two
 * spellings of the same computation.
 */
function containFit(
  ratio: number,
  boundsW: number,
  boundsH: number
): { width: number; height: number } {
  const byWidth = boundsW / ratio;
  return byWidth <= boundsH
    ? { width: boundsW, height: byWidth }
    : { width: boundsH * ratio, height: boundsH };
}

/**
 * The layout both renderers produce: a scene (`.composition` in the preview, the
 * output canvas at export), a card inset by the scene padding, and the video
 * contain-fit inside that inset.
 *
 * Built through one helper on purpose — the whole point is that the preview and
 * the export feed this the *same* aspect ratio, which is what makes a
 * card-relative percentage mean the same thing in both.
 */
function sceneGeometry(
  sceneW: number,
  sceneH: number,
  padding: number
): { scene: { left: number; top: number; width: number; height: number }; card: typeof CARD } {
  const frameW = sceneW - padding * 2;
  const frameH = sceneH - padding * 2;
  const card = containFit(sceneW / sceneH, frameW, frameH);
  const offsetX = (sceneW - card.width) / 2;
  const offsetY = (sceneH - card.height) / 2;

  return {
    scene: { left: 0, top: 0, width: sceneW, height: sceneH },
    card: { left: offsetX, top: offsetY, width: card.width, height: card.height },
  };
}

const PADDING = 24;
/** Preview: `.composition` sized to the video's aspect, card inset by `cardPaddingPx`. */
const PREVIEW = sceneGeometry(920, 517.5, PADDING);
/** Export: 1080p canvas, card inset by `scenePaddingPx`. Same aspect by construction. */
const EXPORT = sceneGeometry(1920, 1080, PADDING);

/** Distance the scene extends past the card, per side — the free-float headroom. */
const ringOf = (layout: typeof PREVIEW) => ({
  x: (layout.scene.width - layout.card.width) / 2,
  y: (layout.scene.height - layout.card.height) / 2,
});

// ---------------------------------------------------------------------------
// Legacy behaviour — must be untouched by free float
// ---------------------------------------------------------------------------

describe("clampCameraPosition without a travel range", () => {
  it("keeps the bubble inside the cover card", () => {
    const sizePct = BASE_CAMERA_SIZE_FRACTION * 100;
    const max = 100 - sizePct;

    expect(clampCameraPosition(-40, -40, 1)).toEqual({ x: 0, y: 0 });
    expect(clampCameraPosition(500, 500, 1)).toEqual({ x: max, y: max });
  });

  it("widens the ceiling as the bubble shrinks", () => {
    expect(clampCameraPosition(999, 999, 0.5).x).toBeCloseTo(
      100 - BASE_CAMERA_SIZE_FRACTION * 50
    );
  });

  it("never returns a negative maximum when the bubble exceeds the card", () => {
    expect(clampCameraPosition(-5, -5, 10)).toEqual({ x: 0, y: 0 });
  });
});

describe("cameraPxRect without a travel range", () => {
  it("clamps into the container like it always has", () => {
    const size = bubblePx();

    expect(cameraPxRect(stateAt(-50, -50), CARD.width, CARD.height)).toEqual({
      x: 0,
      y: 0,
      width: size,
      height: size,
    });

    expect(cameraPxRect(stateAt(500, 500), CARD.width, CARD.height)).toEqual({
      x: CARD.width - size,
      y: CARD.height - size,
      width: size,
      height: size,
    });
  });
});

// ---------------------------------------------------------------------------
// Free float — the zone becomes the boundary
// ---------------------------------------------------------------------------

describe("cameraTravelRangeForZone", () => {
  it("expresses the zone's edges in card-relative percentages", () => {
    const range = cameraTravelRangeForZone(CARD, ZONE, bubblePx());

    // Zone left is 60px left of the card's left edge → -7.5% of an 800px card.
    expect(range.minXPct).toBeCloseTo((-60 / CARD.width) * 100);
    // Bubble's right edge may reach the zone's right edge.
    expect(range.maxXPct).toBeCloseTo(
      ((ZONE.left + ZONE.width - bubblePx() - CARD.left) / CARD.width) * 100
    );
    expect(range.minYPct).toBeCloseTo((-30 / CARD.height) * 100);
    expect(range.maxYPct).toBeCloseTo(
      ((ZONE.top + ZONE.height - bubblePx() - CARD.top) / CARD.height) * 100
    );
  });

  it("always leaves room for the whole bubble", () => {
    for (const scale of [0.5, 1, 2.5]) {
      const range = cameraTravelRangeForZone(CARD, ZONE, bubblePx(scale));
      const size = bubblePx(scale);

      // Every allowed top-left keeps the bubble inside the zone.
      for (const pct of [range.minXPct, range.maxXPct, 0]) {
        const left = CARD.left + (pct / 100) * CARD.width;
        expect(left).toBeGreaterThanOrEqual(ZONE.left - 1e-9);
        expect(left + size).toBeLessThanOrEqual(ZONE.left + ZONE.width + 1e-9);
      }
      for (const pct of [range.minYPct, range.maxYPct, 0]) {
        const top = CARD.top + (pct / 100) * CARD.height;
        expect(top).toBeGreaterThanOrEqual(ZONE.top - 1e-9);
        expect(top + size).toBeLessThanOrEqual(ZONE.top + ZONE.height + 1e-9);
      }
    }
  });

  it("collapses to the card's own bounds when the zone is the card", () => {
    const range = cameraTravelRangeForZone(CARD, CARD, bubblePx());
    const sizePct = BASE_CAMERA_SIZE_FRACTION * 100;

    expect(range.minXPct).toBeCloseTo(0);
    expect(range.minYPct).toBeCloseTo(0);
    // The card is 800x450, so the legacy max (100 - sizePct) is only exact on
    // the short edge; the vertical axis is what must match.
    expect(range.maxYPct).toBeCloseTo(100 - sizePct);
  });
});

// ---------------------------------------------------------------------------
// The two clamps must agree on the same boundary
// ---------------------------------------------------------------------------

describe("free float keeps drag, render and export consistent", () => {
  const travel = cameraTravelRangeForZone(CARD, ZONE, bubblePx());

  /** `cameraPxRect` returns card-relative px; add the card origin for viewport coords. */
  const viewportRect = (xPct: number, yPct: number, scale = 1) => {
    const rect = cameraPxRect(
      stateAt(xPct, yPct, scale),
      CARD.width,
      CARD.height,
      scale === 1 ? travel : cameraTravelRangeForZone(CARD, ZONE, bubblePx(scale))
    );
    return {
      left: CARD.left + rect.x,
      top: CARD.top + rect.y,
      right: CARD.left + rect.x + rect.width,
      bottom: CARD.top + rect.y + rect.height,
    };
  };

  it("lets the bubble sit outside the card in both spaces", () => {
    const stored = clampCameraPosition(-999, -999, 1, travel);
    expect(stored.x).toBeCloseTo(travel.minXPct);
    expect(stored.y).toBeCloseTo(travel.minYPct);

    const rect = cameraPxRect(stateAt(stored.x, stored.y), CARD.width, CARD.height, travel);
    expect(rect.x).toBeCloseTo(ZONE.left - CARD.left, 6);
    expect(rect.y).toBeCloseTo(ZONE.top - CARD.top, 6);

    const placed = viewportRect(stored.x, stored.y);
    expect(placed.left).toBeCloseTo(ZONE.left, 6);
    expect(placed.top).toBeCloseTo(ZONE.top, 6);
  });

  it("stops the bubble at the far corner of the zone", () => {
    const stored = clampCameraPosition(999, 999, 1, travel);
    const placed = viewportRect(stored.x, stored.y);

    expect(placed.right).toBeCloseTo(ZONE.left + ZONE.width, 6);
    expect(placed.bottom).toBeCloseTo(ZONE.top + ZONE.height, 6);
  });

  it("keeps the bubble recoverable — never outside the zone", () => {
    for (const [x, y] of [
      [-999, -999],
      [999, 999],
      [50, -999],
      [-999, 50],
      [travel.maxXPct, travel.maxYPct],
    ]) {
      const stored = clampCameraPosition(x, y, 1, travel);
      const placed = viewportRect(stored.x, stored.y);

      expect(placed.left).toBeGreaterThanOrEqual(ZONE.left - 1e-9);
      expect(placed.top).toBeGreaterThanOrEqual(ZONE.top - 1e-9);
      expect(placed.right).toBeLessThanOrEqual(ZONE.left + ZONE.width + 1e-9);
      expect(placed.bottom).toBeLessThanOrEqual(ZONE.top + ZONE.height + 1e-9);
    }
  });

  it("shrinks the ceiling when the bubble grows, in both spaces", () => {
    const big = cameraTravelRangeForZone(CARD, ZONE, bubblePx(2.5));
    expect(big.maxXPct).toBeLessThan(travel.maxXPct);

    const placed = viewportRect(big.maxXPct, big.maxYPct, 2.5);
    expect(placed.right).toBeCloseTo(ZONE.left + ZONE.width, 6);
    expect(placed.bottom).toBeCloseTo(ZONE.top + ZONE.height, 6);
  });

  it("re-clamps a stored out-of-range position when the zone shrinks", () => {
    // Bubble parked at the far corner of a big zone, then the window narrows.
    const stored = clampCameraPosition(999, 999, 1, travel);
    const narrowZone = { left: 90, top: 45, width: 820, height: 460 };
    const narrow = cameraTravelRangeForZone(CARD, narrowZone, bubblePx());

    const clamped = clampCameraPosition(stored.x, stored.y, 1, narrow);
    const rect = cameraPxRect(stateAt(clamped.x, clamped.y), CARD.width, CARD.height, narrow);

    expect(CARD.left + rect.x + rect.width).toBeLessThanOrEqual(
      narrowZone.left + narrowZone.width + 1e-9
    );
    expect(CARD.top + rect.y + rect.height).toBeLessThanOrEqual(
      narrowZone.top + narrowZone.height + 1e-9
    );
  });
});

// ---------------------------------------------------------------------------
// Preview ⇄ export parity
//
// This is the contract that makes the feature honest: a card-relative percentage
// authored by dragging in the preview must land on the same spot in the
// exported frame, and both renderers must clamp it identically. Both renderers
// build their range from their own geometry via cameraTravelRangeForScene, so
// asserting the relationship here covers both.
// ---------------------------------------------------------------------------

describe("cameraTravelRangeForScene", () => {
  it("keeps the bubble inside the canvas at both ends", () => {
    const range = cameraTravelRangeForScene(EXPORT.scene, EXPORT.card, 1);
    const size = cameraBubbleSize(EXPORT.card.width, EXPORT.card.height, 1);

    // The card sits inside the canvas, so the free range reaches past it on the
    // leading edges...
    expect(range.minXPct).toBeLessThan(0);
    expect(range.minYPct).toBeLessThan(0);

    // ...and the far edge is the canvas edge minus the whole bubble.
    expect(
      (range.maxXPct / 100) * EXPORT.card.width + EXPORT.card.left + size
    ).toBeCloseTo(EXPORT.scene.width, 6);
    expect(
      (range.maxYPct / 100) * EXPORT.card.height + EXPORT.card.top + size
    ).toBeCloseTo(EXPORT.scene.height, 6);
  });

  it("adds exactly the scene ring to the restricted range", () => {
    const scale = 1.25;
    const bubble = cameraBubbleSize(EXPORT.card.width, EXPORT.card.height, scale);
    const free = cameraTravelRangeForScene(EXPORT.scene, EXPORT.card, scale);

    // Restricted = the card's own bounds. Each axis uses the same bubble size,
    // which is derived from the short edge — so the two ceilings differ.
    const restricted = {
      minXPct: 0,
      maxXPct: 100 - (bubble / EXPORT.card.width) * 100,
      minYPct: 0,
      maxYPct: 100 - (bubble / EXPORT.card.height) * 100,
    };

    // Free = the same, pushed out by the ring on each side.
    expect(free.minXPct).toBeCloseTo(
      restricted.minXPct - (ringOf(EXPORT).x / EXPORT.card.width) * 100,
      6
    );
    expect(free.maxXPct).toBeCloseTo(
      restricted.maxXPct + (ringOf(EXPORT).x / EXPORT.card.width) * 100,
      6
    );
    expect(free.minYPct).toBeCloseTo(
      restricted.minYPct - (ringOf(EXPORT).y / EXPORT.card.height) * 100,
      6
    );
    expect(free.maxYPct).toBeCloseTo(
      restricted.maxYPct + (ringOf(EXPORT).y / EXPORT.card.height) * 100,
      6
    );

    // A strict superset, so turning free float on can never trap the bubble
    // somewhere restricted mode allowed.
    expect(free.minXPct).toBeLessThan(restricted.minXPct);
    expect(free.maxXPct).toBeGreaterThan(restricted.maxXPct);
  });

  it("is a superset of the card clamp at every scale", () => {
    // The safety property that matters: whatever free float lets the user place
    // in the preview, the export can still honour — clamped at worst to the
    // canvas edge, never pushed off the frame.
    for (const scale of [0.5, 1, 2, 2.5]) {
      const free = cameraTravelRangeForScene(EXPORT.scene, EXPORT.card, scale);
      const restricted = cameraTravelRangeForScene(EXPORT.card, EXPORT.card, scale);

      expect(free.minXPct).toBeLessThanOrEqual(restricted.minXPct);
      expect(free.minYPct).toBeLessThanOrEqual(restricted.minYPct);
      expect(free.maxXPct).toBeGreaterThanOrEqual(restricted.maxXPct);
      expect(free.maxYPct).toBeGreaterThanOrEqual(restricted.maxYPct);

      // And anything accepted stays on the canvas.
      const stored = clampCameraPosition(999, 999, scale, free);
      const rect = cameraPxRect(
        stateAt(stored.x, stored.y, scale),
        EXPORT.card.width,
        EXPORT.card.height,
        free
      );
      expect(EXPORT.card.left + rect.x + rect.width).toBeLessThanOrEqual(EXPORT.scene.width + 1e-9);
      expect(EXPORT.card.top + rect.y + rect.height).toBeLessThanOrEqual(EXPORT.scene.height + 1e-9);
      expect(EXPORT.card.left + rect.x).toBeGreaterThanOrEqual(-1e-9);
      expect(EXPORT.card.top + rect.y).toBeGreaterThanOrEqual(-1e-9);
    }
  });

  it("agrees with cameraBubbleSize, which cameraPxRect also uses", () => {
    for (const scale of [0.5, 1, 2.5]) {
      const range = cameraTravelRangeForScene(EXPORT.scene, EXPORT.card, scale);
      const stored = clampCameraPosition(-999, -999, scale, range);
      const rect = cameraPxRect(
        stateAt(stored.x, stored.y, scale),
        EXPORT.card.width,
        EXPORT.card.height,
        range
      );

      expect(rect.width).toBe(cameraBubbleSize(EXPORT.card.width, EXPORT.card.height, scale));
      // Flush against the canvas origin.
      expect(EXPORT.card.left + rect.x).toBeCloseTo(0, 6);
      expect(EXPORT.card.top + rect.y).toBeCloseTo(0, 6);
    }
  });

  it("ignores the toggle entirely when free float is off", () => {
    // Restricted renderers pass no range at all; their output must not move.
    const stored = clampCameraPosition(-999, 999, 1);
    const rect = cameraPxRect(
      stateAt(stored.x, stored.y),
      EXPORT.card.width,
      EXPORT.card.height
    );

    expect(EXPORT.card.left + rect.x).toBeGreaterThanOrEqual(EXPORT.card.left - 1e-9);
    expect(EXPORT.card.left + rect.x + rect.width).toBeLessThanOrEqual(
      EXPORT.card.left + EXPORT.card.width + 1e-9
    );
  });

  it("documents why free float tightens at export near the scene edge", () => {
    // `scenePaddingPx` is an absolute pixel value, so the ring around the card
    // is proportionally smaller at export resolution than on screen. A position
    // flush to the preview's scene edge therefore exports a little further in.
    // This is inherent to the existing export model (padding is not
    // proportional), and the clamp guarantees it lands on-canvas either way.
    const previewFree = cameraTravelRangeForScene(PREVIEW.scene, PREVIEW.card, 1);
    const exportFree = cameraTravelRangeForScene(EXPORT.scene, EXPORT.card, 1);

    expect(exportFree.maxXPct).toBeLessThan(previewFree.maxXPct);
    expect(exportFree.maxYPct).toBeLessThan(previewFree.maxYPct);
  });
});

// ---------------------------------------------------------------------------
// Preview layout
//
// The free-float layer is positioned and clamped from `cameraSceneLayout`, which
// mirrors the fixed DOM nesting rather than measuring it. These cover the
// geometry it assumes, plus the drag-boundary contract built on top.
// ---------------------------------------------------------------------------

describe("cameraSceneLayout", () => {
  it("returns null until the editor has measured", () => {
    expect(cameraSceneLayout(0, 0, 0, 0, PADDING)).toBeNull();
    expect(cameraSceneLayout(900, 500, 0, 0, PADDING)).toBeNull();
    expect(cameraSceneLayout(900, 500, 834, 0, PADDING)).toBeNull();
  });

  it("centres the card inside the frame, inset by the padding", () => {
    const layout = cameraSceneLayout(872, 469.5, 834.67, 469.5, PADDING)!;

    // Card fills the frame's height, so the only vertical inset is the padding.
    expect(layout.card.top).toBeCloseTo(PADDING);
    expect(layout.card.height).toBeCloseTo(469.5);
    // Horizontal letterbox splits evenly, on top of the padding.
    expect(layout.card.left).toBeCloseTo(PADDING + (872 - 834.67) / 2);
    expect(layout.card.width).toBeCloseTo(834.67);
  });

  it("makes the scene exactly the frame plus padding on every side", () => {
    const layout = cameraSceneLayout(872, 469.5, 834.67, 469.5, PADDING)!;

    expect(layout.scene).toEqual({
      left: 0,
      top: 0,
      width: 872 + PADDING * 2,
      height: 469.5 + PADDING * 2,
    });
    // The card sits wholly inside the scene, with the ring around it.
    expect(layout.card.left).toBeGreaterThanOrEqual(layout.scene.left);
    expect(layout.card.top).toBeGreaterThanOrEqual(layout.scene.top);
    expect(layout.card.left + layout.card.width).toBeLessThanOrEqual(
      layout.scene.width + 1e-9
    );
    expect(layout.card.top + layout.card.height).toBeLessThanOrEqual(
      layout.scene.height + 1e-9
    );
  });

  it("treats negative padding as zero rather than inverting the scene", () => {
    const layout = cameraSceneLayout(872, 469.5, 834.67, 469.5, -40)!;

    expect(layout.scene.width).toBe(872);
    expect(layout.scene.height).toBe(469.5);
    expect(layout.card.left).toBeCloseTo((872 - 834.67) / 2);
  });

  it("keeps the bubble on the scene at every scale, from any start point", () => {
    const layout = cameraSceneLayout(872, 469.5, 834.67, 469.5, PADDING)!;

    for (const scale of [0.5, 1, 2, 2.5]) {
      const travel = cameraTravelRangeForZone(
        layout.card,
        layout.scene,
        cameraBubbleSize(layout.card.width, layout.card.height, scale)
      );

      for (const [x, y] of [
        [-9999, -9999],
        [9999, 9999],
        [50, -9999],
        [-9999, 50],
        [travel.maxXPct, travel.maxYPct],
      ]) {
        const stored = clampCameraPosition(x, y, scale, travel);
        const rect = cameraPxRect(
          stateAt(stored.x, stored.y, scale),
          layout.card.width,
          layout.card.height,
          travel
        );
        const left = layout.card.left + rect.x;
        const top = layout.card.top + rect.y;

        expect(left).toBeGreaterThanOrEqual(layout.scene.left - 1e-9);
        expect(top).toBeGreaterThanOrEqual(layout.scene.top - 1e-9);
        expect(left + rect.width).toBeLessThanOrEqual(
          layout.scene.left + layout.scene.width + 1e-9
        );
        expect(top + rect.height).toBeLessThanOrEqual(
          layout.scene.top + layout.scene.height + 1e-9
        );
      }
    }
  });
});

describe("drag boundaries per mode", () => {
  const layout = cameraSceneLayout(872, 469.5, 834.67, 469.5, PADDING)!;
  const scale = 1;
  const cardW = layout.card.width;
  const cardH = layout.card.height;
  const travel = cameraTravelRangeForZone(
    layout.card,
    layout.scene,
    cameraBubbleSize(cardW, cardH, scale)
  );

  /**
   * Mirrors the drag maths in `handleCameraDragStart`.
   *
   * The pointer delta is normalised by the CARD, never by the scene: the bubble's
   * stored position is a percentage of the card, and card pixels are 1:1 with
   * scene pixels. Normalising by the scene would shrink the delta and make the
   * bubble lag behind the cursor in Free mode.
   */
  const dragToPct = (
    t: CameraTravelRange | undefined,
    startCardX: number,
    startCardY: number,
    dxPx: number,
    dyPx: number
  ) =>
    clampCameraPosition(
      (startCardX / cardW) * 100 + (dxPx / cardW) * 100,
      (startCardY / cardH) * 100 + (dyPx / cardH) * 100,
      scale,
      t
    );

  it("reduces to the original formula when Restricted", () => {
    // `undefined` travel is the Restricted contract: no range, card defaults.
    const startX = 100;
    const startY = 50;

    const moved = dragToPct(undefined, startX, startY, 37, 21);
    expect(moved.x).toBeCloseTo(((startX + 37) / cardW) * 100);
    expect(moved.y).toBeCloseTo(((startY + 21) / cardH) * 100);

    // ...and still clamped inside the card, at exactly the legacy ceiling.
    //
    // Note `clampCameraPosition` uses one `sizePct` for both axes, whereas
    // `cameraPxRect` derives each axis from the short edge. That asymmetry is
    // pre-existing and deliberately left alone — Restricted mode must keep
    // behaving identically, and the stored value is inside both clamps anyway.
    const far = dragToPct(undefined, startX, startY, 99_999, 99_999);
    const legacyCeiling = 100 - BASE_CAMERA_SIZE_FRACTION * scale * 100;
    expect(far.x).toBeCloseTo(legacyCeiling);
    expect(far.y).toBeCloseTo(legacyCeiling);

    // Sanity: the render clamp is looser, so a stored 78% is never re-clamped.
    const rendered = cameraPxRect(stateAt(far.x, far.y, scale), cardW, cardH);
    expect(rendered.x / cardW * 100).toBeCloseTo(78);
  });

  it("tracks the cursor 1:1 in both modes", () => {
    // A 1:1 drag means the bubble follows the pointer exactly; only the limit
    // differs between modes.
    const dx = cardW * 0.1;
    const dy = cardH * 0.1;

    const restricted = dragToPct(undefined, 0, 0, dx, dy);
    const free = dragToPct(travel, 0, 0, dx, dy);

    expect(free.x).toBeCloseTo(restricted.x);
    expect(free.y).toBeCloseTo(restricted.y);
    expect(free.x).toBeCloseTo(10);
    expect(free.y).toBeCloseTo(10);
  });

  it("only widens the limit, never the tracking", () => {
    // Same gesture from the same start; Free may travel further, but must not
    // move the bubble a different amount while inside the shared range.
    const startX = 0;
    const startY = 0;
    const dx = cardW * 0.25;
    const dy = cardH * 0.25;

    const restricted = dragToPct(undefined, startX, startY, dx, dy);
    const free = dragToPct(travel, startX, startY, dx, dy);
    expect(free).toEqual(restricted);

    // Past the card's edge they diverge — that is the whole feature.
    expect(dragToPct(undefined, 0, 0, -cardW, 0).x).toBe(0);
    expect(dragToPct(travel, 0, 0, -cardW, 0).x).toBeCloseTo(travel.minXPct);
  });

  it("lets Free mode reach every corner of the scene", () => {
    const topLeft = dragToPct(travel, 0, 0, -99_999, -99_999);
    expect(topLeft.x).toBeCloseTo(travel.minXPct);
    expect(topLeft.y).toBeCloseTo(travel.minYPct);

    const bottomRight = dragToPct(travel, 0, 0, 99_999, 99_999);
    expect(bottomRight.x).toBeCloseTo(travel.maxXPct);
    expect(bottomRight.y).toBeCloseTo(travel.maxYPct);
  });

  it("keeps the bubble inside the scene, and off the Electron window", () => {
    const stored = dragToPct(travel, 0, 0, 99_999, 99_999);
    const rect = cameraPxRect(stateAt(stored.x, stored.y, scale), cardW, cardH, travel);

    // Scene space is what gets painted, and the scene is inside the window, so
    // staying in the scene is what keeps the bubble reachable.
    expect(layout.card.left + rect.x).toBeGreaterThanOrEqual(0);
    expect(layout.card.top + rect.y).toBeGreaterThanOrEqual(0);
    expect(layout.card.left + rect.x + rect.width).toBeLessThanOrEqual(
      layout.scene.width + 1e-9
    );
    expect(layout.card.top + rect.y + rect.height).toBeLessThanOrEqual(
      layout.scene.height + 1e-9
    );
  });
});