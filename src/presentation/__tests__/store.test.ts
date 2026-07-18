import { describe, it, expect, beforeEach } from "vitest";
import { usePresentationStore } from "../store";
import { createDefaultObject } from "../constants";
import type { PresentationObject } from "../types";

function reset() {
  usePresentationStore.getState().resetPresentation();
}

function makeRect(id: string, x: number, y: number, w = 100, h = 100): PresentationObject {
  return createDefaultObject("rectangle", { id, x, y, width: w, height: h, name: id });
}

function getState() {
  return usePresentationStore.getState();
}

function getObj(id: string): PresentationObject | undefined {
  return getState().objects.find((o) => o.id === id);
}

beforeEach(() => {
  reset();
});

describe("store: moveObjects", () => {
  it("moves every listed object by the delta", () => {
    const a = makeRect("a", 0.2, 0.2);
    const b = makeRect("b", 0.5, 0.5);
    getState().addObjects([a, b]);
    getState().moveObjects(["a", "b"], 0.1, -0.05);
    expect(getObj("a")?.x).toBeCloseTo(0.3);
    expect(getObj("a")?.y).toBeCloseTo(0.15);
    expect(getObj("b")?.x).toBeCloseTo(0.6);
    expect(getObj("b")?.y).toBeCloseTo(0.45);
  });

  it("leaves unlisted objects untouched", () => {
    const a = makeRect("a", 0.2, 0.2);
    const c = makeRect("c", 0.7, 0.7);
    getState().addObjects([a, c]);
    getState().moveObjects(["a"], 0.1, 0.1);
    expect(getObj("c")?.x).toBeCloseTo(0.7);
    expect(getObj("c")?.y).toBeCloseTo(0.7);
  });
});

describe("store: nudgeSelection", () => {
  it("nudges all selected objects and clamps to [0,1]", () => {
    const a = makeRect("a", 0.98, 0.98);
    const b = makeRect("b", 0.5, 0.5);
    getState().addObjects([a, b]);
    getState().selectObjects(["a", "b"]);
    getState().nudgeSelection(0.05, 0.05);
    expect(getObj("a")?.x).toBe(1); // clamped
    expect(getObj("a")?.y).toBe(1);
    expect(getObj("b")?.x).toBeCloseTo(0.55);
    expect(getObj("b")?.y).toBeCloseTo(0.55);
  });

  it("skips locked objects in the selection", () => {
    const a = makeRect("a", 0.5, 0.5);
    const locked = { ...makeRect("l", 0.4, 0.4), locked: true };
    getState().addObjects([a, locked]);
    getState().selectObjects(["a", "l"]);
    getState().nudgeSelection(0.01, 0.01);
    expect(getObj("a")?.x).toBeCloseTo(0.51);
    expect(getObj("l")?.x).toBeCloseTo(0.4); // unchanged
  });

  it("records a single undo step", () => {
    const a = makeRect("a", 0.5, 0.5);
    getState().addObjects([a]);
    getState().selectObjects(["a"]);
    const before = getState().undoStack.length;
    getState().nudgeSelection(0.01, 0);
    getState().nudgeSelection(0.01, 0);
    expect(getState().undoStack.length).toBe(before + 2);
    getState().undo();
    expect(getObj("a")?.x).toBeCloseTo(0.51); // one nudge undone
    getState().undo();
    expect(getObj("a")?.x).toBeCloseTo(0.5); // back to start
  });
});

describe("store: selectInRect", () => {
  beforeEach(() => {
    getState().setCanvasViewportSize({ width: 1000, height: 600 });
  });

  it("selects objects whose bounds intersect the rect", () => {
    const a = makeRect("a", 0.2, 0.2, 50, 50);
    const b = makeRect("b", 0.8, 0.8, 50, 50);
    getState().addObjects([a, b]);
    getState().selectInRect({ x: 0.1, y: 0.1, w: 0.3, h: 0.3 });
    expect(getState().selectedIds).toEqual(["a"]);
  });

  it("skips locked and hidden objects", () => {
    const a = makeRect("a", 0.2, 0.2);
    const locked = { ...makeRect("l", 0.2, 0.2), locked: true };
    const hidden = { ...makeRect("h", 0.2, 0.2), hidden: true };
    getState().addObjects([a, locked, hidden]);
    getState().selectInRect({ x: 0.1, y: 0.1, w: 0.3, h: 0.3 });
    expect(getState().selectedIds).toEqual(["a"]);
  });
});

describe("store: undo/redo + commitUndoSnapshot", () => {
  it("commitUndoSnapshot pushes one entry without mutating objects", () => {
    const a = makeRect("a", 0.5, 0.5);
    getState().addObjects([a]);
    const before = getState().undoStack.length;
    getState().commitUndoSnapshot();
    expect(getState().undoStack.length).toBe(before + 1);
    expect(getObj("a")?.x).toBeCloseTo(0.5);
  });

  it("redo restores after undo", () => {
    const a = makeRect("a", 0.5, 0.5);
    getState().addObjects([a]);
    getState().selectObjects(["a"]);
    getState().nudgeSelection(0.1, 0);
    expect(getObj("a")?.x).toBeCloseTo(0.6);
    getState().undo();
    expect(getObj("a")?.x).toBeCloseTo(0.5);
    getState().redo();
    expect(getObj("a")?.x).toBeCloseTo(0.6);
  });
});

describe("store: zoom & pan", () => {
  it("zoomBy scales toward the given center and clamps zoom", () => {
    const { zoomBy } = getState();
    zoomBy(2, { x: 100, y: 100 });
    const s = getState();
    expect(s.canvasZoom).toBe(2);
    // world point under cursor (100,100) at zoom 1 offset 0 → world (100,100)
    // after zoom 2: offset = 100 - (100-0)*(2/1) = -100
    expect(s.canvasOffset.x).toBe(-100);
    expect(s.canvasOffset.y).toBe(-100);

    // Zoom way out → clamped to MIN_ZOOM (0.1).
    getState().resetView();
    zoomBy(0.001, { x: 0, y: 0 });
    expect(getState().canvasZoom).toBe(0.1);
  });

  it("resetView restores zoom 1 and zero offset", () => {
    const { zoomBy, panBy, resetView } = getState();
    zoomBy(3, { x: 50, y: 50 });
    panBy(100, 100);
    resetView();
    const s = getState();
    expect(s.canvasZoom).toBe(1);
    expect(s.canvasOffset).toEqual({ x: 0, y: 0 });
  });

  it("panBy shifts the offset by the delta", () => {
    const { panBy } = getState();
    panBy(30, -20);
    const s = getState();
    expect(s.canvasOffset).toEqual({ x: 30, y: -20 });
  });
});
