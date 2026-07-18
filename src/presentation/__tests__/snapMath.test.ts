import { describe, it, expect } from "vitest";
import { computeDragBound, computeSnapGuides, type SnapTarget } from "../canvas/snapMath";

const W = 1000;
const H = 600;

function target(id: string, x: number, y: number, width: number, height: number): SnapTarget {
  return { id, x, y, width, height };
}

describe("computeDragBound", () => {
  it("clamps the object center so it stays fully on-canvas", () => {
    const r = computeDragBound({
      pos: { x: -500, y: -500 },
      objWidth: 100,
      objHeight: 80,
      canvasWidth: W,
      canvasHeight: H,
      targets: [],
      excludeId: "a",
      snapEnabled: false,
      snapThreshold: 8,
    });
    // halfW=50 → minX=50; halfH=40 → minY=40
    expect(r.x).toBe(50);
    expect(r.y).toBe(40);
  });

  it("clamps to the opposite edge when dragged past it", () => {
    const r = computeDragBound({
      pos: { x: 99999, y: 99999 },
      objWidth: 100,
      objHeight: 80,
      canvasWidth: W,
      canvasHeight: H,
      targets: [],
      excludeId: "a",
      snapEnabled: false,
      snapThreshold: 8,
    });
    expect(r.x).toBe(W - 50);
    expect(r.y).toBe(H - 40);
  });

  it("does not snap when snapEnabled is false", () => {
    const r = computeDragBound({
      pos: { x: 413, y: 200 },
      objWidth: 100,
      objHeight: 80,
      canvasWidth: W,
      canvasHeight: H,
      targets: [target("b", 500, 200, 100, 80)],
      excludeId: "a",
      snapEnabled: false,
      snapThreshold: 8,
    });
    expect(r.x).toBe(413);
    expect(r.y).toBe(200);
  });

  it("snaps the left edge to another object's left edge within threshold", () => {
    // obj center 413 → left edge 363; target left edge 450; not within 8.
    // Place obj so its left edge is 7px from target left edge (450).
    // objLeft = center - 50. We want |objLeft - 450| < 8 and snapped to 450.
    // center = 450 + 50 = 500 → left = 450 → distance 0 (already aligned).
    // Use center = 497 → left = 447 → distance 3 → should snap to 450 → center 500.
    const r = computeDragBound({
      pos: { x: 497, y: 200 },
      objWidth: 100,
      objHeight: 80,
      canvasWidth: W,
      canvasHeight: H,
      targets: [target("b", 500, 200, 100, 80)],
      excludeId: "a",
      snapEnabled: true,
      snapThreshold: 8,
    });
    expect(r.x).toBe(500);
  });

  it("snaps to the canvas center", () => {
    // Move center near W/2=500 with obj center-x; distance under threshold.
    const r = computeDragBound({
      pos: { x: 504, y: 200 },
      objWidth: 100,
      objHeight: 80,
      canvasWidth: W,
      canvasHeight: H,
      targets: [],
      excludeId: "a",
      snapEnabled: true,
      snapThreshold: 8,
    });
    expect(r.x).toBe(500);
  });

  it("snaps to the canvas left edge (left edge → 0)", () => {
    // center 5 → left edge -45 → distance 45, no. center 55 → left 5 → distance 5 → snap to 0 → center 50.
    const r = computeDragBound({
      pos: { x: 55, y: 200 },
      objWidth: 100,
      objHeight: 80,
      canvasWidth: W,
      canvasHeight: H,
      targets: [],
      excludeId: "a",
      snapEnabled: true,
      snapThreshold: 8,
    });
    expect(r.x).toBe(50);
  });

  it("does not snap when the nearest target is outside the threshold", () => {
    const r = computeDragBound({
      pos: { x: 480, y: 200 },
      objWidth: 100,
      objHeight: 80,
      canvasWidth: W,
      canvasHeight: H,
      targets: [target("b", 500, 200, 100, 80)],
      excludeId: "a",
      snapEnabled: true,
      snapThreshold: 8,
    });
    // center 480 → left 430 vs 450 = 20px, center vs 500 = 20px, right vs 550 = 20px → no snap.
    expect(r.x).toBe(480);
  });

  it("ignores hidden/locked targets and the dragged object itself", () => {
    const self = target("a", 413, 200, 100, 80);
    const hidden = { ...target("h", 413, 200, 100, 80), hidden: true };
    const locked = { ...target("l", 413, 200, 100, 80), locked: true };
    const good = target("b", 500, 200, 100, 80);

    // 413 is >8px from every canvas snap line (0, 500, 1000) and from 300/600
    // vertically, so with only self/hidden/locked targets nothing should snap.
    const r = computeDragBound({
      pos: { x: 413, y: 200 },
      objWidth: 100,
      objHeight: 80,
      canvasWidth: W,
      canvasHeight: H,
      targets: [self, hidden, locked],
      excludeId: "a",
      snapEnabled: true,
      snapThreshold: 8,
    });
    expect(r.x).toBe(413);
    expect(r.y).toBe(200);

    // A visible, unlocked target near the cursor snaps.
    const r2 = computeDragBound({
      pos: { x: 497, y: 200 },
      objWidth: 100,
      objHeight: 80,
      canvasWidth: W,
      canvasHeight: H,
      targets: [good],
      excludeId: "a",
      snapEnabled: true,
      snapThreshold: 8,
    });
    expect(r2.x).toBe(500);
  });

  it("clamps even after snapping so an over-sized object stays on-edge", () => {
    // Object larger than canvas: halfW=600 > W/2=500 → minX = W-halfW = 400,
    // maxX = max(400, 400) = 400 → center forced to 400 so the right edge
    // (center+halfW = 1000) sits on the canvas right edge.
    const r = computeDragBound({
      pos: { x: 123, y: 99999 },
      objWidth: 1200,
      objHeight: 80,
      canvasWidth: W,
      canvasHeight: H,
      targets: [],
      excludeId: "a",
      snapEnabled: true,
      snapThreshold: 8,
    });
    expect(r.x).toBe(400);
  });
});

describe("computeSnapGuides", () => {
  it("returns no guides when snapping is disabled", () => {
    const g = computeSnapGuides(100, 100, 50, 50, W, H, [target("b", 100, 100, 50, 50)], "a", false, 8);
    expect(g).toEqual([]);
  });

  it("emits a vertical guide when left edges align within threshold", () => {
    // obj center 500, width 100 → left 450. target left 450 → align.
    const g = computeSnapGuides(500, 200, 100, 80, W, H, [target("b", 500, 200, 100, 80)], "a", true, 8);
    const verticals = g.filter((x) => x.type === "vertical");
    expect(verticals.length).toBeGreaterThan(0);
  });

  it("emits a horizontal guide for the canvas center", () => {
    // obj center y = H/2 = 300 → center-y guide.
    const g = computeSnapGuides(500, 300, 100, 80, W, H, [], "a", true, 8);
    const horiz = g.filter((x) => x.type === "horizontal");
    expect(horiz.some((x) => x.line.y1 === 300 && x.line.y2 === 300)).toBe(true);
  });

  it("ignores the excluded id and hidden/locked targets", () => {
    const self = target("a", 500, 200, 100, 80);
    const hidden = { ...target("h", 500, 200, 100, 80), hidden: true };
    const g = computeSnapGuides(500, 200, 100, 80, W, H, [self, hidden], "a", true, 8);
    // Only canvas-edge/center guides should appear (no object guides).
    const fromObjects = g.filter(
      (x) => x.line.x1 !== 0 && x.line.x1 !== W && x.line.x1 !== W / 2
    );
    expect(fromObjects.length).toBe(0);
  });
});
