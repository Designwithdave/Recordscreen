import { describe, expect, it } from "vitest";

import {
  centreDragBounds,
  clampAxis,
  computeBaseBox,
  constrainToBox,
  constrainToViewport,
  frameAnchorFor,
  framePositionForTarget,
  normalizeWheelDelta,
  scaledSize,
  toDragConstraintsRect,
  zoomAroundPoint,
  zoomFactorFromWheelDelta,
  type Point,
  type Size,
} from "./panZoomMath";

const VIEWPORT: Size = { width: 1000, height: 500 };
const CARD: Size = { width: 500, height: 250 };

/** Where a local point of the card ends up on screen. */
function screenOf(
  point: Point,
  base: Point,
  position: Point,
  zoom: number,
): Point {
  return {
    x: base.x + position.x + zoom * point.x,
    y: base.y + position.y + zoom * point.y,
  };
}

describe("computeBaseBox", () => {
  it("contain-fits the aspect ratio and centres the box", () => {
    const box = computeBaseBox(VIEWPORT, 16 / 9, 0);
    expect(box.height).toBe(500);
    expect(box.width).toBeCloseTo(500 * (16 / 9), 6);
    expect(box.left + box.width / 2).toBeCloseTo(500, 6);
    expect(box.top + box.height / 2).toBeCloseTo(250, 6);
  });

  it("letterboxes on the long axis when the viewport is narrower", () => {
    const narrow: Size = { width: 400, height: 500 };
    const box = computeBaseBox(narrow, 16 / 9, 0);
    expect(box.width).toBe(400);
    expect(box.height).toBeCloseTo(225, 6);
    expect(box.top).toBeCloseTo(137.5, 6);
  });

  it("shrinks the available area by the padding on both sides", () => {
    const box = computeBaseBox(VIEWPORT, 16 / 9, 40);
    // Height fills the padded area, so the box sits 40px from the top and is
    // centred horizontally inside the 920px padded width.
    expect(box.height).toBe(500 - 80);
    expect(box.width).toBeCloseTo(420 * (16 / 9), 6);
    expect(box.top).toBeCloseTo(40, 6);
    expect(box.left + box.width / 2).toBeCloseTo(500, 6);
  });

  it("returns a zero box for a degenerate viewport", () => {
    expect(computeBaseBox({ width: 0, height: 0 }, 16 / 9)).toEqual({
      left: 0,
      top: 0,
      width: 0,
      height: 0,
    });
  });
});

describe("scaledSize", () => {
  it("multiplies both axes", () => {
    expect(scaledSize(CARD, 2)).toEqual({ width: 1000, height: 500 });
  });

  it("falls back to 1 for a non-finite zoom", () => {
    expect(scaledSize(CARD, NaN)).toEqual(CARD);
  });
});

describe("clampAxis", () => {
  it("keeps a fitting element fully inside the viewport", () => {
    expect(clampAxis(-999, 200, 1000, 48)).toBe(0);
    expect(clampAxis(999, 200, 1000, 48)).toBe(800);
  });

  it("resolves to a single point when element and viewport match", () => {
    expect(clampAxis(-50, 1000, 1000, 48)).toBe(0);
    expect(clampAxis(50, 1000, 1000, 48)).toBe(0);
  });

  it("allows an oversized element to slide until keepVisible remains", () => {
    // 1400px wide in a 1000px viewport with 100px kept on the leading edge.
    expect(clampAxis(-10_000, 1400, 1000, 100)).toBe(-1300);
    expect(clampAxis(10_000, 1400, 1000, 100)).toBe(900);
  });

  it("never returns a range that leaves the element fully off-screen", () => {
    const offset = clampAxis(-5000, 1400, 1000, 100);
    expect(offset + 1400).toBeGreaterThan(0);
  });

  it("caps keepVisible at the smaller of viewport and element", () => {
    expect(clampAxis(-5000, 40, 1000, 9999)).toBe(0);
  });

  it("is total for non-finite and non-positive inputs", () => {
    expect(clampAxis(NaN, 200, 1000, 48)).toBe(0);
    expect(clampAxis(10, 0, 1000, 48)).toBe(0);
    expect(clampAxis(10, 200, 0, 48)).toBe(0);
  });
});

describe("constrainToViewport", () => {
  it("clamps both axes of the position and leaves zoom alone", () => {
    // Card scaled 2x is exactly the viewport, so the only legal offset is zero.
    const result = constrainToViewport(
      { zoomLevel: 2, position: { x: 5000, y: -5000 } },
      scaledSize(CARD, 2),
      VIEWPORT,
    );
    expect(result.zoomLevel).toBe(2);
    expect(result.position).toEqual({ x: 0, y: 0 });
  });

  it("pulls a fitting card back inside the viewport", () => {
    // Valid x range is [0, 500] and y range is [0, 250]; each axis is pulled
    // back to its own nearest legal edge.
    expect(
      constrainToViewport(
        { zoomLevel: 1, position: { x: 5000, y: -5000 } },
        CARD,
        VIEWPORT,
      ).position,
    ).toEqual({ x: 500, y: 0 });

    expect(
      constrainToViewport(
        { zoomLevel: 1, position: { x: -5000, y: 5000 } },
        CARD,
        VIEWPORT,
      ).position,
    ).toEqual({ x: 0, y: 250 });
  });

  it("keeps an oversized card overlapping the viewport", () => {
    const content = scaledSize(CARD, 4); // 2000 x 1000
    const result = constrainToViewport(
      { zoomLevel: 4, position: { x: -99_999, y: -99_999 } },
      content,
      VIEWPORT,
      120,
    );
    expect(result.position.x).toBe(-1880);
    expect(result.position.x + content.width).toBe(120);
  });
});

describe("constrainToBox", () => {
  it("pins to the identity when the card is the cover", () => {
    expect(constrainToBox({ x: 30, y: -12 }, CARD, CARD)).toEqual({
      x: 0,
      y: 0,
    });
  });

  it("pins an oversized card rather than letting it escape the cover", () => {
    expect(
      constrainToBox({ x: 100, y: 100 }, { width: 800, height: 600 }, CARD),
    ).toEqual({ x: 0, y: 0 });
  });

  it("keeps a smaller card inside the cover", () => {
    const small: Size = { width: 200, height: 100 };
    // Valid x range is [0, 300] and y range is [0, 150]; -400 and 400 are
    // pulled back to the nearest legal edge on each axis.
    expect(constrainToBox({ x: -400, y: 400 }, small, CARD)).toEqual({
      x: 0,
      y: 150,
    });
    expect(constrainToBox({ x: 400, y: -400 }, small, CARD)).toEqual({
      x: 300,
      y: 0,
    });
  });
});

describe("clampAxis edge modes", () => {
  it("keeps a fitting card whole in contain mode", () => {
    // A 400px card in a 1000px viewport: range is [600, 0].
    expect(clampAxis(-999, 400, 1000, 48, "contain")).toBe(0);
    expect(clampAxis(999, 400, 1000, 48, "contain")).toBe(600);
  });

  it("lets a fitting card bleed off the edge in bleed mode", () => {
    // Same geometry, but keepVisible now governs: range is [-(400-48), 1000-48].
    expect(clampAxis(-999, 400, 1000, 48, "bleed")).toBe(-352);
    expect(clampAxis(999, 400, 1000, 48, "bleed")).toBe(952);
  });

  it("still refuses to lose the card entirely in bleed mode", () => {
    const offset = clampAxis(-99_999, 400, 1000, 48, "bleed");
    // 48px of the card still overlaps the viewport.
    expect(offset + 400).toBeCloseTo(48, 6);
  });

  it("allows full freedom when keepVisible is zero", () => {
    expect(clampAxis(-99_999, 400, 1000, 0, "bleed")).toBe(-400);
    expect(clampAxis(99_999, 400, 1000, 0, "bleed")).toBe(1000);
  });

  it("treats both modes identically once the card exceeds the viewport", () => {
    // Past the viewport size there is nothing to "contain", so the two policies
    // must not diverge — otherwise swapping the setting would silently change
    // the framing of an already-zoomed shot.
    for (const offset of [-99_999, -500, 0, 500, 99_999]) {
      expect(clampAxis(offset, 1400, 1000, 48, "contain")).toBe(
        clampAxis(offset, 1400, 1000, 48, "bleed"),
      );
    }
  });

  it("defaults to contain when no mode is given", () => {
    expect(clampAxis(999, 400, 1000, 48)).toBe(
      clampAxis(999, 400, 1000, 48, "contain"),
    );
  });
});

describe("constrainToViewport with an edge mode", () => {
  it("keeps a fitting card inside in contain mode", () => {
    // CARD is 500x250 in a 1000x500 viewport, so x ranges [500, 0] and
    // y ranges [250, 0].
    const result = constrainToViewport(
      { zoomLevel: 1, position: { x: 5000, y: -5000 } },
      CARD,
      VIEWPORT,
      48,
      "contain",
    );
    expect(result.position).toEqual({ x: 500, y: 0 });
  });

  it("lets the same card bleed off both edges in bleed mode", () => {
    const result = constrainToViewport(
      { zoomLevel: 1, position: { x: 5000, y: -5000 } },
      CARD,
      VIEWPORT,
      48,
      "bleed",
    );
    // x ranges [-452, 952] and y ranges [-202, 452] — each keeping 48px visible.
    expect(result.position).toEqual({ x: 952, y: -202 });

    // And the observable consequence: the card really does hang off the frame.
    expect(result.position.y + CARD.height).toBeCloseTo(48, 6);
  });
});

describe("centre-origin drag bounds (framer dragConstraints rect form)", () => {
  const viewport = { width: 1000, height: 1000 };
  // A 16:9 video contain-fitted into a square viewport: width-constrained, so it
  // fills the width exactly and is letterboxed vertically.
  const card = { width: 1000, height: 562.5 };

  it("allows no travel at 1x on an axis the video exactly fills", () => {
    const bounds = centreDragBounds(viewport, card, 1);
    expect(bounds.x).toEqual({ min: 0, max: 0 });
  });

  it("allows travel into the letterbox on the short axis at 1x", () => {
    // This is where the `(w*z - w)/2` shortcut fails: it would say 0.
    const bounds = centreDragBounds(viewport, card, 1);
    expect(bounds.y.min).toBeCloseTo(-218.75, 6);
    expect(bounds.y.max).toBeCloseTo(218.75, 6);
  });

  it("brings a painted edge flush to the viewport edge at full travel", () => {
    // Square viewport, video fills the width exactly: at 2x the painted card is
    // 2000 wide, so centred it already overhangs 500px on each side. Full
    // negative travel must put its RIGHT edge on the viewport's right edge, and
    // full positive travel its LEFT edge on the left.
    const zoom = 2;
    const bounds = centreDragBounds(viewport, card, zoom);
    const painted = scaledSize(card, zoom);

    expect(bounds.x.min).toBeCloseTo(-500, 6);
    expect(bounds.x.max).toBeCloseTo(500, 6);

    const half = painted.width / 2;
    const centre = viewport.width / 2;

    // Travel fully left: trailing (right) edge meets the viewport's right edge.
    expect(centre + half + bounds.x.min).toBeCloseTo(viewport.width, 6);
    // Travel fully right: leading (left) edge meets the viewport's left edge.
    expect(centre - half + bounds.x.max).toBeCloseTo(0, 6);

    // Never a gap: the painted card always covers the viewport's centre line.
    for (const t of [bounds.x.min, 0, bounds.x.max]) {
      expect(centre + t).toBeGreaterThanOrEqual(0);
      expect(centre + t).toBeLessThanOrEqual(viewport.width);
    }
  });

  it("grows the travel range monotonically with zoom", () => {
    const slackAt = (zoom: number) =>
      centreDragBounds(viewport, card, zoom).x.max;
    expect(slackAt(1)).toBe(0);
    expect(slackAt(2)).toBeGreaterThan(slackAt(1));
    expect(slackAt(3)).toBeGreaterThan(slackAt(2));
  });

  it("agrees with the (w*z - w)/2 shortcut only when the video fills the viewport", () => {
    // Filled axis — w === W — so the shortcut is valid.
    const filled = { width: 1000, height: 1000 };
    for (const zoom of [1, 2, 3]) {
      expect(centreDragBounds(viewport, filled, zoom).x.max).toBeCloseTo(
        (filled.width * zoom - filled.width) / 2,
        6,
      );
    }

    // Letterboxed axis — the shortcut is wrong, in both directions.
    expect((card.height * 1 - card.height) / 2).toBe(0);
    expect(centreDragBounds(viewport, card, 1).y.max).toBeCloseTo(218.75, 6);

    expect((card.height * 2 - card.height) / 2).toBeCloseTo(281.25, 6);
    expect(centreDragBounds(viewport, card, 2).y.max).toBeCloseTo(62.5, 6);
  });

  it("degenerate inputs collapse to zero travel rather than NaN", () => {
    expect(centreDragBounds({ width: 0, height: 0 }, card, 2)).toEqual({
      x: { min: 0, max: 0 },
      y: { min: 0, max: 0 },
    });
    expect(centreDragBounds(viewport, { width: 0, height: 0 }, 2)).toEqual({
      x: { min: 0, max: 0 },
      y: { min: 0, max: 0 },
    });
  });

  describe("rect form", () => {
    it("resolves to the intended window once framer subtracts the layout width", () => {
      // framer: effective = { min: left, max: right - layoutWidth }
      const cardSize = { width: 400, height: 225 };
      const bounds = centreDragBounds(
        { width: 800, height: 450 },
        cardSize,
        2,
      );
      const rect = toDragConstraintsRect(bounds, cardSize);

      expect(rect.left).toBe(bounds.x.min);
      expect(rect.right - cardSize.width).toBe(bounds.x.max);
      expect(rect.top).toBe(bounds.y.min);
      expect(rect.bottom - cardSize.height).toBe(bounds.y.max);
    });

    it("uses the UNSCALED layout size, which is what framer subtracts", () => {
      const cardSize = { width: 400, height: 225 };
      const zoom = 3;
      const bounds = centreDragBounds(
        { width: 800, height: 450 },
        cardSize,
        zoom,
      );
      const rect = toDragConstraintsRect(bounds, cardSize);

      // If the scaled size were passed here the window would come out short by
      // (scaled - layout) on each side.
      expect(rect.right - cardSize.width).toBe(bounds.x.max);
      expect(rect.right - scaledSize(cardSize, zoom).width).not.toBeCloseTo(
        bounds.x.max,
        6,
      );
    });

    it("gives zero travel when the painted card exactly fills the viewport", () => {
      // 400x225 at 2x is exactly 800x450, so it already covers the frame edge to
      // edge and must not be draggable — panning either way would expose a gap.
      const cardSize = { width: 400, height: 225 };
      const viewportSize = { width: 800, height: 450 };
      const bounds = centreDragBounds(viewportSize, cardSize, 2);

      expect(scaledSize(cardSize, 2)).toEqual(viewportSize);
      expect(bounds.x).toEqual({ min: 0, max: 0 });
      expect(bounds.y).toEqual({ min: 0, max: 0 });
    });

    it("opens up travel as soon as the painted card exceeds the viewport", () => {
      const cardSize = { width: 400, height: 225 };
      const viewportSize = { width: 800, height: 450 };

      // 2x fills exactly → locked.
      expect(centreDragBounds(viewportSize, cardSize, 2).x.max).toBe(0);
      // 2.5x paints 1000 wide in an 800 viewport → 100px of travel each way.
      expect(centreDragBounds(viewportSize, cardSize, 2.5).x.max).toBeCloseTo(100, 6);

      // And at full travel the painted edge lands exactly on the viewport edge.
      const zoom = 2.5;
      const bounds = centreDragBounds(viewportSize, cardSize, zoom);
      const painted = scaledSize(cardSize, zoom);
      expect(viewportSize.width / 2 + painted.width / 2 + bounds.x.min).toBeCloseTo(
        viewportSize.width,
        6,
      );
    });
  });
});

describe("clamp honours the content's resting position", () => {
  /**
   * Regression: `clampAxis` derived its whole range as if the Frame started at
   * the viewport's corner. That is only true when the Frame fills the viewport.
   * A Frame centred in a wider Preview has a non-zero base, and every limit was
   * shifted by it — the Frame stopped short on one side and hung off the other.
   */
  const viewport = 1000;
  const content = 500;
  const base = 250; // 500-wide Frame centred in a 1000 Preview

  it("reaches both viewport edges under a non-zero base", () => {
    // `base + offset` is the Frame's left edge; it spans
    // [base + offset, base + offset + content].
    const push = (offset: number) =>
      constrainToViewport(
        { zoomLevel: 1, position: { x: offset, y: 0 } },
        { width: content, height: content },
        { width: viewport, height: viewport },
        48,
        "bleed",
        { x: base, y: base },
      ).position.x;

    // Pushed hard left, the Frame's RIGHT edge stops `keep` px inside the viewport.
    expect(base + push(-1e9) + content).toBeCloseTo(48, 6);
    // Pushed hard right, the Frame's LEFT edge stops `keep` px short of the far
    // edge. Both edges are genuinely reachable — no invisible wall.
    expect(base + push(1e9)).toBeCloseTo(viewport - 48, 6);
  });

  it("is asymmetric about zero whenever the base is off-centre", () => {
    // base = 250 with content 500 in a 1000 viewport is exactly centred, which
    // happens to be symmetric in translate units too — so it cannot demonstrate
    // the bug. Push the base off-centre instead.
    const off = 100;
    const push = (offset: number) =>
      constrainToViewport(
        { zoomLevel: 1, position: { x: offset, y: 0 } },
        { width: content, height: content },
        { width: viewport, height: viewport },
        48,
        "bleed",
        { x: off, y: off },
      ).position.x;

    // This is the whole bug in one line: the window is NOT ±equal when the
    // content does not start at the corner, so the old base-0 range stopped
    // `off` px early on the left.
    expect(-push(-1e9)).toBeCloseTo(content + off - 48, 6);
    expect(push(1e9)).toBeCloseTo(viewport - off - 48, 6);
    expect(-push(-1e9)).not.toBeCloseTo(push(1e9), 3);
  });

  it("reduces to the old range when the base is zero", () => {
    const zero = constrainToViewport(
      { zoomLevel: 1, position: { x: 1e9, y: 0 } },
      { width: content, height: content },
      { width: viewport, height: viewport },
      48,
      "bleed",
      { x: 0, y: 0 },
    ).position.x;
    expect(zero).toBeCloseTo(viewport - 48, 6);
  });

  it("keeps a smaller Frame fully inside, still respecting the base", () => {
    // "contain": a Frame smaller than the Preview may not be pushed off at all.
    const small = 300;
    const push = (offset: number) =>
      constrainToViewport(
        { zoomLevel: 1, position: { x: offset, y: 0 } },
        { width: small, height: small },
        { width: viewport, height: viewport },
        48,
        "contain",
        { x: base, y: base },
      ).position.x;

    const leftEdge = base + push(-1e9);
    const rightEdge = base + small + push(1e9);
    expect(leftEdge).toBeCloseTo(0, 6);
    expect(rightEdge).toBeCloseTo(viewport, 6);
  });

  it("scales the reachable range with zoom, not just the offset", () => {
    // Zoom 2 doubles the extent, so the left limit must reach further out too.
    const leftEdgeAt = (zoom: number, offset: number) =>
      base +
      constrainToViewport(
        { zoomLevel: zoom, position: { x: offset, y: 0 } },
        { width: content * zoom, height: content * zoom },
        { width: viewport, height: viewport },
        48,
        "bleed",
        { x: base, y: base },
      ).position.x;

    // Zoom 1, pushed left: 48px of the Frame still inside.
    expect(leftEdgeAt(1, -1e9) + content).toBeCloseTo(48, 6);
    // Zoom 2, pushed left: the right edge is still 48px in, but the left edge is
    // now `content` further out, because the Frame is twice as wide.
    expect(leftEdgeAt(2, -1e9) + content * 2).toBeCloseTo(48, 6);
    expect(leftEdgeAt(1, -1e9) - leftEdgeAt(2, -1e9)).toBeCloseTo(content, 6);
    // The right limit is unchanged by zoom — the Frame's near edge is what matters.
    expect(leftEdgeAt(2, 1e9)).toBeCloseTo(viewport - 48, 6);
  });
});

describe("per-tab boundary rule", () => {
  /**
   * The Cover tab and the Free tab resolve their clamp box from DIFFERENT
   * elements. That is the requirement, and it is invisible in JSX — so it is
   * pinned here as arithmetic.
   *
   *   Cover tab → nothing to clamp; the Cover's `overflow-hidden` is the mask and
   *               the Frame is never transformed by the pan/zoom layer.
   *   Free tab  → the Frame's natural size is the COVER's box, but the limit is
   *               the PREVIEW's box.
   */
  const preview: Size = { width: 1000, height: 1000 };
  const cover: Size = { width: 1000, height: 562.5 };

  /** Mirrors the `bounds` memo: content from the cover, viewport from the tab. */
  const boundsFor = (tab: "cover" | "free", zoom: number) => {
    const content = scaledSize(cover, zoom);
    const viewport = tab === "free" ? preview : cover;
    return {
      content,
      viewport,
      travel: {
        x: Math.abs((viewport.width - content.width) / 2),
        y: Math.abs((viewport.height - content.height) / 2),
      },
    };
  };

  it("resolves the clamp box to the Cover on the Cover tab", () => {
    const bounds = boundsFor("cover", 1);
    expect(bounds.viewport).toEqual(cover);
    // Frame height == Cover height, so the limit collapses to zero and the Frame
    // is pinned — which is the Cover tab's whole behaviour.
    expect(bounds.travel.y).toBe(0);
    expect(bounds.travel.x).toBe(0);
  });

  it("resolves the clamp box to the Preview on the Free tab", () => {
    const bounds = boundsFor("free", 1);
    expect(bounds.viewport).toEqual(preview);
    // The Frame is 562.5 tall in a 1000 Preview, so it can travel into the
    // letterbox — travel that is impossible on the Cover tab.
    expect(bounds.travel.y).toBeCloseTo((1000 - 562.5) / 2, 6);
    expect(bounds.travel.x).toBe(0);
  });

  it("uses the Cover's box for the Frame's size on BOTH tabs", () => {
    // Switching tab must not change how big the Frame is — only where it may go.
    expect(boundsFor("cover", 2).content).toEqual(boundsFor("free", 2).content);
    expect(boundsFor("cover", 2).content).toEqual(scaledSize(cover, 2));
  });

  it("actually lets the Free tab travel where the Cover tab cannot", () => {
    // Pushing the Frame to the bottom of whichever box the tab resolves to.
    const push = (tab: "cover" | "free") =>
      constrainToViewport(
        { zoomLevel: 1, position: { x: 0, y: 10_000 } },
        scaledSize(cover, 1),
        boundsFor(tab, 1).viewport,
        48,
        "bleed",
      ).position.y;

    // Note the Cover tab is not clamped to zero: `keepVisible` (48) is smaller
    // than the Frame, so the cover-bounded window is ±(562.5 - 48). The component
    // never consults it — Cover short-circuits to the identity — but the gap
    // between the two numbers is the travel the bug removes.
    expect(push("cover")).toBeCloseTo(562.5 - 48, 6);
    expect(push("free")).toBeCloseTo(1000 - 48, 6);

    // The difference is exactly the Preview's extra letterbox height.
    expect(push("free") - push("cover")).toBeCloseTo(preview.height - cover.height, 6);
  });

  it("widens both tabs' travel as zoom grows", () => {
    // `content` really does drive the limit. `travelLimit` is a magnitude, so
    // both sides stay positive as the Frame overtakes the Preview.
    expect(boundsFor("free", 1).travel.y).toBeCloseTo((1000 - 562.5) / 2, 6);
    expect(boundsFor("free", 2).travel.y).toBeCloseTo((1125 - 1000) / 2, 6);
    // And the Frame outgrowing the Preview pulls it back down.
    expect(boundsFor("free", 4).travel.y).toBeCloseTo((2250 - 1000) / 2, 6);
  });
});

describe("Frame bounds come from the Preview, not the Cover", () => {
  /**
   * The bug this guards: a Frame constrained to the Cover stops at the Cover's
   * edge and gets clipped, so it can never reach the Preview's edge.
   *
   * Fixture mirrors the real DOM — a Preview with letterbox space around a
   * narrower Cover:
   *
   *   Preview 800 x 600
   *     Cover  800 x 450   ← letterboxed vertically, 75px of space top and bottom
   *       Frame 800 x 450
   */
  const preview: Size = { width: 800, height: 600 };
  const cover: Size = { width: 800, height: 450 };

  it("lets the Frame travel further than the Cover would allow", () => {
    // Preview 800x600, Cover 800x450, keepVisible 48, bleed.
    //
    // The upward limit is `-(extent - keep)` = -(450 - 48) = -402 in BOTH cases,
    // because the Preview and the Cover are the same width and the Frame is
    // shorter than both. Where they genuinely differ is the DOWNWARD limit:
    // `viewport - keep`, which is 552 for the Preview and 402 for the Cover.
    //
    // That 150px — exactly the Preview's extra letterbox height — is the travel
    // the bug takes away.
    const down = (bounds: Size) =>
      constrainToViewport(
        { zoomLevel: 1, position: { x: 0, y: 10_000 } },
        scaledSize(cover, 1),
        bounds,
        48,
        "bleed",
      ).position.y;

    expect(down(preview)).toBeCloseTo(552, 6);
    expect(down(cover)).toBeCloseTo(402, 6);
    expect(down(preview) - down(cover)).toBeCloseTo(preview.height - cover.height, 6);
  });

  it("shows the same difference on the upward limit once the Frame outgrows the Preview", () => {
    // At 1.5x the Frame is 675 tall in a 600 Preview, so it now overshoots and
    // the upward limit becomes extent-driven — where the Cover bound is clearly
    // the tighter of the two.
    const zoom = 1.5;
    const extent = scaledSize(cover, zoom);
    expect(extent.height).toBeCloseTo(675, 6);

    const up = (bounds: Size) =>
      constrainToViewport(
        { zoomLevel: zoom, position: { x: 0, y: -10_000 } },
        extent,
        bounds,
        48,
        "bleed",
      ).position.y;

    // Both are extent-driven here, so they agree — the Preview's height only
    // matters while the Frame still fits inside it.
    expect(up(preview)).toBeCloseTo(-(extent.height - 48), 6);
    expect(up(cover)).toBeCloseTo(-(extent.height - 48), 6);
  });

  it("keeps the far travel constant while the near travel grows with zoom", () => {
    const travelAt = (zoom: number) =>
      constrainToViewport(
        { zoomLevel: zoom, position: { x: 10_000, y: 10_000 } },
        scaledSize(cover, zoom),
        preview,
        48,
        "bleed",
      ).position;

    const nearAt = (zoom: number) =>
      constrainToViewport(
        { zoomLevel: zoom, position: { x: -10_000, y: -10_000 } },
        scaledSize(cover, zoom),
        preview,
        48,
        "bleed",
      ).position;

    // Pushing right/down always stops `keepVisible` short of the Preview's far
    // edge, whatever the zoom — that limit does not depend on the Frame's size.
    expect(travelAt(1).y).toBeCloseTo(preview.height - 48, 6);
    expect(travelAt(2).y).toBeCloseTo(preview.height - 48, 6);

    // Pushing left/up grows, because the Frame is getting bigger.
    expect(nearAt(1).y).toBeCloseTo(-402, 6);
    expect(nearAt(2).y).toBeCloseTo(-(900 - 48), 6);
    expect(Math.abs(nearAt(2).y)).toBeGreaterThan(Math.abs(nearAt(1).y));

    // Bleed mode lets a Frame that exactly fills the Preview's width still slide
    // off the sides, keeping 48px visible. `contain` mode is what would pin it.
    expect(travelAt(1).x).toBeCloseTo(752, 6);
    expect(
      constrainToViewport(
        { zoomLevel: 1, position: { x: 10_000, y: 0 } },
        scaledSize(cover, 1),
        preview,
        48,
        "contain",
      ).position.x,
    ).toBe(0);
  });

  it("still guarantees keepVisible so the Frame cannot be lost", () => {
    const zoom = 4;
    const extent = scaledSize(cover, zoom);
    const result = constrainToViewport(
      { zoomLevel: zoom, position: { x: 0, y: -99_999 } },
      extent,
      preview,
      48,
      "bleed",
    );

    // Leading edge stays on screen by exactly keepVisible.
    expect(result.position.y + extent.height).toBeCloseTo(48, 6);
  });
});

describe("scale-aware drag bounds", () => {
  /**
   * The property `dragConstraints={ref}` cannot give you: framer-motion derives
   * its bounds from `projection.layout.layoutBox` (see
   * VisualElementDragControls.mjs:234), which is `offsetWidth`-based and so
   * ignores `scale`. These assertions pin the corrected behaviour — the bound is
   * a function of the SCALED footprint.
   */
  const card = { width: 400, height: 225 };
  const viewport = { width: 800, height: 450 };

  it("lets the card travel further off the leading edge as it scales up", () => {
    const rangeFor = (zoom: number) => {
      const extent = scaledSize(card, zoom);
      return {
        min: clampAxis(-1e9, extent.width, viewport.width, 48, "bleed"),
        max: clampAxis(1e9, extent.width, viewport.width, 48, "bleed"),
      };
    };

    const at1x = rangeFor(1);
    const at2x = rangeFor(2);
    const at4x = rangeFor(4);

    // The overshoot grows, because the painted card is bigger.
    expect(at2x.min).toBeLessThan(at1x.min);
    expect(at4x.min).toBeLessThan(at2x.min);

    // The far limit does NOT grow: sliding right is always bounded by "stop when
    // the card's left edge is `keepVisible` from the viewport's right edge",
    // which is independent of how big the card is. Worth pinning, because it is
    // the opposite of the naive intuition.
    expect(at2x.max).toBe(at1x.max);
    expect(at4x.max).toBe(at1x.max);
  });

  it("stops at exactly keepVisible of overlap on the far edge", () => {
    // At 2x the card paints 800x450 — exactly the viewport — so it can slide its
    // left edge all the way to `viewport - keepVisible`.
    const zoom = 2;
    const extent = scaledSize(card, zoom);
    expect(extent.width).toBe(viewport.width);
    expect(extent.height).toBe(viewport.height);

    const maxX = clampAxis(1e9, extent.width, viewport.width, 48, "bleed");
    expect(maxX).toBe(viewport.width - 48);
    // Visible overlap is the part inside [0, viewport.width].
    expect(viewport.width - maxX).toBe(48);

    const minY = clampAxis(-1e9, extent.height, viewport.height, 48, "bleed");
    expect(minY).toBe(-(extent.height - 48));
    expect(minY + extent.height).toBeCloseTo(48, 6);
  });

  it("would block the far corners if the bound used the unscaled box", () => {
    // This is the bug the manual clamp exists to avoid, stated as arithmetic so
    // it cannot silently regress.
    //
    // framer-motion computes its bounds from `projection.layout.layoutBox`
    // (VisualElementDragControls.mjs:234), which is `offsetWidth`-based and so
    // scale-blind. At 2x that under-reports how far the card can be pushed off
    // the leading edge — by exactly the card's unscaled width.
    const zoom = 2;
    const painted = scaledSize(card, zoom);

    // Scale-blind: bounds computed for the 400px card.
    const blindMin = clampAxis(-1e9, card.width, viewport.width, 48, "bleed");
    // Correct: bounds computed for the 800px painted card.
    const correctMin = clampAxis(-1e9, painted.width, viewport.width, 48, "bleed");

    expect(correctMin).toBeLessThan(blindMin);
    // Short by exactly the unscaled card width — 400px of unreachable travel.
    expect(blindMin - correctMin).toBeCloseTo(card.width, 6);

    // Consequence: with the scale-blind bound, at full-left travel the painted
    // card still has 448px visible, so the corner is unreachable. The correct
    // bound lands on exactly keepVisible.
    expect(blindMin + painted.width).toBeCloseTo(448, 6);
    expect(correctMin + painted.width).toBeCloseTo(48, 6);
  });

  it("keeps the card reachable after a scale change mid-gesture", () => {
    // Zooming while the card sits off-centre must not strand it: the clamp is
    // re-applied against the new footprint every time.
    const zoom = 2.5;
    const position = { x: -600, y: -300 };
    const result = constrainToViewport(
      { zoomLevel: zoom, position },
      scaledSize(card, zoom),
      viewport,
      48,
      "bleed",
    );

    const extent = scaledSize(card, zoom);
    // Still overlapping, on both axes.
    expect(result.position.x + extent.width).toBeGreaterThan(0);
    expect(result.position.y + extent.height).toBeGreaterThan(0);
    expect(result.position.x).toBeLessThan(viewport.width);
    expect(result.position.y).toBeLessThan(viewport.height);
  });
});

describe("zoomAroundPoint", () => {
  const base: Point = { x: 250, y: 125 };
  const transform = { zoomLevel: 1.5, position: { x: -40, y: 20 } };

  it("keeps the point under the cursor pinned", () => {
    const cursor: Point = { x: 800, y: 300 };
    const next = zoomAroundPoint({
      transform,
      nextZoom: 3,
      cursor,
      base,
      minZoom: 1,
      maxZoom: 8,
    });

    // Local point under the cursor before and after.
    const localBefore: Point = {
      x: (cursor.x - base.x - transform.position.x) / transform.zoomLevel,
      y: (cursor.y - base.y - transform.position.y) / transform.zoomLevel,
    };
    const after = screenOf(localBefore, base, next.position, next.zoomLevel);

    expect(after.x).toBeCloseTo(cursor.x, 6);
    expect(after.y).toBeCloseTo(cursor.y, 6);
  });

  it("honours the zoom limits", () => {
    expect(
      zoomAroundPoint({
        transform,
        nextZoom: 99,
        cursor: { x: 500, y: 250 },
        base,
        minZoom: 1,
        maxZoom: 4,
      }).zoomLevel,
    ).toBe(4);

    expect(
      zoomAroundPoint({
        transform,
        nextZoom: 0.1,
        cursor: { x: 500, y: 250 },
        base,
        minZoom: 1,
        maxZoom: 4,
      }).zoomLevel,
    ).toBe(1);
  });

  it("returns the transform untouched when already at the limit", () => {
    const atMax = { zoomLevel: 4, position: { x: -12, y: 7 } };
    const result = zoomAroundPoint({
      transform: atMax,
      nextZoom: 10,
      cursor: { x: 900, y: 100 },
      base,
      minZoom: 1,
      maxZoom: 4,
    });
    expect(result).toBe(atMax);
  });

  it("survives a zero starting zoom without dividing by zero", () => {
    const degenerate = { zoomLevel: 0, position: { x: 10, y: 10 } };
    const result = zoomAroundPoint({
      transform: degenerate,
      nextZoom: 2,
      cursor: { x: 500, y: 250 },
      base,
      minZoom: 1,
      maxZoom: 8,
    });
    expect(result).toEqual(degenerate);
  });
});

describe("frame-local point under a zoom target", () => {
  const base: Point = { x: 250, y: 125 };

  it("recovers the point a target is currently sitting on", () => {
    const anchor: Point = { x: 120, y: 60 };
    const position = { x: -40, y: 20 };
    const target = screenOf(anchor, base, position, 2.5);

    expect(
      frameAnchorFor({ target, base, position, zoomLevel: 2.5 }),
    ).toEqual(anchor);
  });

  it("is the exact inverse of framePositionForTarget", () => {
    const anchor: Point = { x: 120, y: 60 };
    const target: Point = { x: 812, y: 331 };

    const position = framePositionForTarget({
      target,
      base,
      anchor,
      zoomLevel: 3.5,
    });

    expect(
      frameAnchorFor({ target, base, position, zoomLevel: 3.5 }),
    ).toEqual(anchor);
  });

  it("falls back to 1x rather than dividing by a degenerate zoom", () => {
    const anchor: Point = { x: 12, y: 34 };
    const target = screenOf(anchor, base, { x: 5, y: 5 }, 1);

    expect(
      frameAnchorFor({ target, base, position: { x: 5, y: 5 }, zoomLevel: 0 }),
    ).toEqual(anchor);
    expect(
      frameAnchorFor({ target, base, position: { x: 5, y: 5 }, zoomLevel: NaN }),
    ).toEqual(anchor);
  });

  it("treats a non-finite coordinate as zero instead of poisoning the pair", () => {
    expect(
      framePositionForTarget({
        target: { x: NaN, y: 10 },
        base,
        anchor: { x: 4, y: 5 },
        zoomLevel: 2,
      }),
    ).toEqual({ x: -base.x - 8, y: 10 - base.y - 10 });
  });
});

describe("framePositionForTarget", () => {
  const base: Point = { x: 250, y: 125 };

  it("reproduces the cover's own centring at 1x with a centred target", () => {
    // The whole reason Free mode needs no drag: at 1x, aiming the viewport
    // centre at the frame centre leaves the frame exactly on its cover rect,
    // i.e. the identity translate.
    const box = computeBaseBox(VIEWPORT, 16 / 9, 40);
    const anchor: Point = { x: box.width / 2, y: box.height / 2 };
    const target: Point = {
      x: VIEWPORT.width / 2,
      y: VIEWPORT.height / 2,
    };

    const position = framePositionForTarget({
      target,
      base: { x: box.left, y: box.top },
      anchor,
      zoomLevel: 1,
    });

    expect(position.x).toBeCloseTo(0, 9);
    expect(position.y).toBeCloseTo(0, 9);
  });

  it("scales the anchored point away from the frame's base as zoom grows", () => {
    const box = computeBaseBox(VIEWPORT, 16 / 9, 0);
    const anchor: Point = { x: box.width / 2, y: box.height / 2 };
    const base = { x: box.left, y: box.top };
    const target: Point = {
      x: VIEWPORT.width / 2,
      y: VIEWPORT.height / 2,
    };

    const position = framePositionForTarget({
      target,
      base,
      anchor,
      zoomLevel: 4,
    });

    // Centred, so the translate is symmetric and equal on both axes:
    // `-(zoom - 1) * extent / 2`.
    expect(position.x).toBeCloseTo(-(4 - 1) * (box.width / 2), 9);
    expect(position.y).toBeCloseTo(-(4 - 1) * (box.height / 2), 9);
  });

  it("moves the translate one-to-one with the target at a fixed zoom", () => {
    // This is the property that makes "movement driven by coordinates" real
    // rather than nominal: with a held anchor and an unchanged zoom, translate
    // is exactly the change in the target. There is no accumulated delta and so
    // nothing for a drag constraint to fight.
    const anchor: Point = { x: 100, y: 50 };
    const zoom = 2.5;
    const place = (target: Point) =>
      framePositionForTarget({ target, base, anchor, zoomLevel: zoom });

    const from = place({ x: 500, y: 250 });
    const to = place({ x: 560, y: 250 });

    expect(to.x - from.x).toBeCloseTo(60, 9);
    expect(to.y - from.y).toBeCloseTo(0, 9);
  });

  it("reproduces an inside-the-cover origin zoom as a frame translate", () => {
    // The identity that lets the director zoom become a *frame* transform.
    // Aiming at the focus point's own resting place (`base + focus`, i.e. where
    // it sits at 1x) and holding it there gives `translate = (1 - z) * focus` —
    // exactly the offset the old inner origin-based zoom produced, so the same
    // numbers describe both the inner zoom and the outer one.
    const focus: Point = { x: 420, y: 96 };
    const zoom = 1.85;

    const position = framePositionForTarget({
      target: { x: base.x + focus.x, y: base.y + focus.y },
      base,
      anchor: focus,
      zoomLevel: zoom,
    });

    expect(position.x).toBeCloseTo((1 - zoom) * focus.x, 9);
    expect(position.y).toBeCloseTo((1 - zoom) * focus.y, 9);
  });
});

describe("director and user zoom compose on the frame", () => {
  /**
   * `PreviewCanvasPanZoom` keeps two independent inputs and combines them on
   * every write: the director owns the anchor (its authored focus point) and the
   * user owns the magnification, which multiplies the director's scale. These
   * tests pin the geometry that combination depends on, because it is invisible
   * in the component and easy to break by "simplifying" either side.
   */
  const base: Point = { x: 120, y: 40 };
  const focus: Point = { x: 430, y: 190 };
  /** A second point, to measure how far the frame has grown from `focus`. */
  const probe: Point = { x: focus.x + 200, y: focus.y + 40 };

  /** What `recompute` computes for a given director zoom and user zoom. */
  const place = (directorZoom: number, userZoom: number) => {
    const zoomLevel = directorZoom * userZoom;
    return {
      zoomLevel,
      position: framePositionForTarget({
        // The director aims at its focus point's own resting place.
        target: { x: base.x + focus.x, y: base.y + focus.y },
        base,
        anchor: focus,
        zoomLevel,
      }),
    };
  };

  /** On-screen distance from the pinned focus point to `probe`. */
  const grown = (directorZoom: number, userZoom: number) => {
    const { zoomLevel, position } = place(directorZoom, userZoom);
    const at = screenOf(focus, base, position, zoomLevel);
    const other = screenOf(probe, base, position, zoomLevel);
    return Math.hypot(other.x - at.x, other.y - at.y);
  };

  it("scales about the director's focus point by the product of both zooms", () => {
    const { zoomLevel, position } = place(2, 1.25);
    expect(zoomLevel).toBeCloseTo(2.5, 9);
    expect(position.x).toBeCloseTo((1 - 2.5) * focus.x, 9);
    expect(position.y).toBeCloseTo((1 - 2.5) * focus.y, 9);
  });

  it("pins the focus point however far the user zooms", () => {
    // The whole point of the anchor: the subject stays exactly where the
    // director put it while the user changes the magnification around it.
    for (const userZoom of [1, 1.25, 4]) {
      for (const directorZoom of [1, 2, 2.5]) {
        const { zoomLevel, position } = place(directorZoom, userZoom);
        const at = screenOf(focus, base, position, zoomLevel);
        expect(at.x, `x at ${directorZoom}x${userZoom}`).toBeCloseTo(
          base.x + focus.x,
          6,
        );
        expect(at.y, `y at ${directorZoom}x${userZoom}`).toBeCloseTo(
          base.y + focus.y,
          6,
        );
      }
    }
  });

  it("keeps the user's magnification relative while a director is running", () => {
    // 1.25x -> 1.5x must grow the frame by the same ratio whether or not the
    // director is contributing. Last-writer-wins could not give this: the user's
    // gesture was reverted on the director's next spring tick.
    const ratio = 1.5 / 1.25;
    expect(grown(1, 1.5) / grown(1, 1.25)).toBeCloseTo(ratio, 6);
    expect(grown(2, 1.5) / grown(2, 1.25)).toBeCloseTo(ratio, 6);
  });

  it("applies the director's factor on top of the user's, not instead of it", () => {
    // The complement of the test above: ratios alone cannot tell a correct
    // product from a user-only zoom, so pin the absolute factor too. Doubling the
    // director must double the frame's growth at every user zoom.
    for (const userZoom of [1, 1.25, 3]) {
      expect(grown(2, userZoom) / grown(1, userZoom), `at ${userZoom}x`).toBeCloseTo(
        2,
        6,
      );
    }
  });

  it("collapses to the user's zoom alone once the director is idle", () => {
    const { zoomLevel, position } = place(1, 2.4);
    expect(zoomLevel).toBeCloseTo(2.4, 9);
    expect(position.x).toBeCloseTo((1 - 2.4) * focus.x, 9);
    expect(position.y).toBeCloseTo((1 - 2.4) * focus.y, 9);
  });

  it("returns the frame to its own rect when neither side is zooming", () => {
    // The identity: what a resize or a mode switch must not disturb.
    expect(place(1, 1).position).toEqual({ x: 0, y: 0 });
  });
});

describe("wheel delta handling", () => {  it("normalises line and page delta modes to pixels", () => {
    expect(normalizeWheelDelta(3, 1)).toBe(48);
    expect(normalizeWheelDelta(1, 2)).toBe(400);
    expect(normalizeWheelDelta(-120, 0)).toBe(-120);
    expect(normalizeWheelDelta(NaN, 0)).toBe(0);
  });

  it("zooms in on a negative delta and out on a positive one", () => {
    expect(zoomFactorFromWheelDelta(-100, 0)).toBeGreaterThan(1);
    expect(zoomFactorFromWheelDelta(100, 0)).toBeLessThan(1);
    expect(zoomFactorFromWheelDelta(0, 0)).toBe(1);
  });

  it("is multiplicative, so a notch is the same ratio at any zoom", () => {
    // Two 60px steps must equal one 120px step, which is what makes the zoom
    // feel identical at 100% and at 800%. 120px is exactly the per-event cap,
    // so neither step is truncated.
    const oneStep = zoomFactorFromWheelDelta(-60, 0);
    expect(zoomFactorFromWheelDelta(-120, 0)).toBeCloseTo(
      oneStep * oneStep,
      10,
    );
  });

  it("caps a single event so a trackpad flick cannot jump the zoom", () => {
    expect(zoomFactorFromWheelDelta(-100_000, 0)).toBeCloseTo(
      zoomFactorFromWheelDelta(-120, 0),
      6,
    );
  });
});
