/**
 * cursorCleanup — the algorithm that removes a baked-in Windows cursor.
 *
 * The load-bearing property is the one in the first describe block: a median taken
 * across frames where the cursor was elsewhere reconstructs the background and
 * votes the cursor out. Everything else is bookkeeping around that.
 */

import { describe, it, expect } from "vitest";
import {
  buildCleanupCells,
  cellForPosition,
  cellKeyFor,
  cursorRectAt,
  isCellClearAt,
  offerCandidate,
  synthesizePatch,
  synthesisedPatchCount,
  type CleanupCell,
  type CleanupSample,
  type PixelPatch,
} from "./cursorCleanup";

const W = 8;
const H = 8;

/** Solid colour crop, with an optional overlay rectangle marking "the cursor". */
function crop(
  base: [number, number, number, number],
  cursor?: { x: number; y: number; size?: number; colour?: [number, number, number, number] },
): PixelPatch {
  const data = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      const i = (y * W + x) * 4;
      let c = base;
      if (cursor) {
        const s = cursor.size ?? 2;
        const inBox = Math.abs(x - cursor.x) < s && Math.abs(y - cursor.y) < s;
        if (inBox) c = cursor.colour ?? [255, 0, 0, 255];
      }
      data[i] = c[0];
      data[i + 1] = c[1];
      data[i + 2] = c[2];
      data[i + 3] = c[3];
    }
  }
  return { data, width: W, height: H };
}

const samples = (...t: Array<[number, number, number]>): CleanupSample[] =>
  t.map(([time, x, y]) => ({ t: time, x, y }));

describe("synthesizePatch — the median removes the cursor", () => {
  it("recovers the background when the cursor is a minority of samples", () => {
    /*
     * The whole premise. Five frames of background at (10,10,10), one of them with
     * a red pointer over it. The median must return the background, not a blend
     * that leaves a red ghost — which is exactly why this is a median and not a
     * mean.
     */
    const candidates = [
      crop([10, 10, 10, 255]),
      crop([10, 10, 10, 255]),
      crop([10, 10, 10, 255], { x: 3, y: 3 }),
      crop([10, 10, 10, 255]),
      crop([10, 10, 10, 255]),
    ];

    const patch = synthesizePatch(candidates)!;
    expect(patch).not.toBeNull();
    // Every pixel back to the background, including under the pointer.
    for (let i = 0; i < W * H; i += 1) {
      expect(patch.data[i * 4]).toBe(10);
      expect(patch.data[i * 4 + 1]).toBe(10);
      expect(patch.data[i * 4 + 2]).toBe(10);
    }
  });

  it("would leave a ghost if it averaged instead of taking the median", () => {
    // Guards the choice of statistic: with 4 clean and 1 cursor frame, a mean
    // would blend the red into the background rather than removing it.
    const clean = crop([0, 0, 0, 255]);
    const dirty = crop([0, 0, 0, 255], { x: 3, y: 3, colour: [255, 0, 0, 255] });
    const candidates = [clean, clean, clean, clean, dirty];

    const patch = synthesizePatch(candidates)!;
    const centre = (3 * W + 3) * 4;
    expect(patch.data[centre]).toBe(0);

    const naiveMean = (255 * 1) / 5;
    expect(naiveMean).toBeGreaterThan(0);
  });

  it("refuses to build a patch from fewer than three samples", () => {
    // One or two frames is not a majority, and a patch built from a single frame
    // is just a copy of the artefact it is meant to remove.
    expect(synthesizePatch([crop([1, 2, 3, 255])])).toBeNull();
    expect(synthesizePatch([crop([1, 2, 3, 255]), crop([1, 2, 3, 255])])).toBeNull();
    expect(
      synthesizePatch([crop([1, 2, 3, 255]), crop([1, 2, 3, 255]), crop([1, 2, 3, 255])]),
    ).not.toBeNull();
  });

  it("preserves a background that changes slightly between frames", () => {
    // Real recordings have anti-aliasing and compression noise. A patch that only
    // worked on perfectly identical frames would be useless.
    const candidates = [
      crop([100, 100, 100, 255]),
      crop([104, 101, 99, 255]),
      crop([99, 103, 101, 255]),
      crop([101, 99, 103, 255], { x: 4, y: 4 }),
      crop([102, 102, 102, 255]),
    ];
    const patch = synthesizePatch(candidates)!;
const centre = (4 * W + 4) * 4;
    // The four clean samples there are 100, 104, 99, 102 and the fifth is the
    // red overlay, so the median is 102 — a background value, and crucially not
    // 255. That is the property: noise survives, the cursor does not.
    expect(patch.data[centre]).toBe(102);
    expect(patch.data[centre]).not.toBe(255);
  });
});

describe("offerCandidate — refusing bad evidence", () => {
  const newCell = (): CleanupCell => ({
    key: "0,0",
    x: 0,
    y: 0,
    size: W,
    candidates: [],
    patch: null,
  });

  it("rejects a duplicate sample from the same moment", () => {
    // Five crops of one frame are not five samples. Counting them as such lets a
    // single contaminated frame out-vote the background.
    const cell = newCell();
    const takenAt = new Set<number>();
    expect(offerCandidate(cell, crop([0, 0, 0, 255]), 1.0, takenAt)).toBe(true);
    expect(offerCandidate(cell, crop([0, 0, 0, 255]), 1.0, takenAt)).toBe(false);
    expect(cell.candidates).toHaveLength(1);
  });

  it("stops at the sample cap", () => {
    const cell = newCell();
    const takenAt = new Set<number>();
    for (let i = 0; i < 12; i += 1) {
      offerCandidate(cell, crop([0, 0, 0, 255]), i, takenAt);
    }
    expect(cell.candidates).toHaveLength(5);
  });

  it("accepts nothing more once a patch exists", () => {
    const cell = newCell();
    cell.patch = crop([0, 0, 0, 255]);
    expect(offerCandidate(cell, crop([0, 0, 0, 255]), 9, new Set())).toBe(false);
  });
});

describe("isCellClearAt — only sample frames where the pointer moved away", () => {
  it("rejects a frame where the pointer sits on the patch", () => {
    expect(isCellClearAt(0, 0, 0, 0, 8)).toBe(false);
  });

  it("accepts a frame where the pointer is well away", () => {
    expect(isCellClearAt(400, 400, 0, 0, 8)).toBe(true);
  });

  it("rejects a pointer that merely drifted within the patch", () => {
    /*
     * The subtle failure. A pointer 10px from the cell centre on a 64px patch is
     * still inside the box, so its pixels are still in the crop. Accepting this
     * frame is how a "clean" patch ends up containing the artefact it exists to
     * remove.
     */
    expect(isCellClearAt(10, 10, 0, 0, 64)).toBe(false);
  });
});

describe("cursorRectAt — the patch lands where the replacement is drawn", () => {
  it("picks the nearest sample", () => {
    const rect = cursorRectAt(samples([0, 10, 10], [1, 500, 500]), 0.1, 8)!;
    expect(rect.x).toBe(6);
    expect(rect.y).toBe(6);
    expect(rect.width).toBe(8);
  });

  it("ignores samples where the cursor had left the capture region", () => {
    /*
     * A hidden sample's coordinates are the clamped frame edge, not a real
     * position. Treating them as real produces a patch in the wrong place, which
     * erases nothing and smears the corner.
     */
    const withHidden: CleanupSample[] = [
      { t: 0, x: 10, y: 10, visible: false },
      { t: 1, x: 200, y: 200 },
    ];
    const rect = cursorRectAt(withHidden, 0.05, 8)!;
    expect(rect.x).toBe(196);
  });

  it("does not assume the dataset is sorted", () => {
    // Datasets can arrive imported or hand-edited; a search that silently returns
    // the wrong sample puts the patch somewhere the cursor never was.
    const unsorted = samples([2, 900, 900], [0, 10, 10], [1, 500, 500]);
    expect(cursorRectAt(unsorted, 0.05, 8)!.x).toBe(6);
  });

  it("returns null when there is nothing to place", () => {
    expect(cursorRectAt([], 0)).toBeNull();
    expect(
      cursorRectAt([{ t: 0, x: 10, y: 10, visible: false }], 0),
    ).toBeNull();
  });
});

describe("buildCleanupCells", () => {
  it("groups nearby positions into one patch", () => {
    /*
     * A pointer that drifts a few pixels while clicking must not allocate a patch
     * per position — that is the difference between a few hundred patches and tens
     * of thousands.
     */
    const cells = buildCleanupCells(samples([0, 100, 100], [1, 103, 104], [2, 99, 98]), 48, 64);
    expect(cells.size).toBe(1);
  });

  it("separates genuinely different locations", () => {
    const cells = buildCleanupCells(samples([0, 10, 10], [1, 500, 500]), 48, 64);
    expect(cells.size).toBe(2);
  });

  it("anchors the patch over the cell's centre", () => {
    const cells = buildCleanupCells(samples([0, 70, 70]), 48, 64);
    const cell = [...cells.values()][0];
    // Cell (1,1) centre is (72,72); the 64px patch is centred on that.
    expect(cell.x).toBe(72 - 32);
    expect(cell.y).toBe(72 - 32);
    expect(cell.size).toBe(64);
  });

  it("skips positions where the cursor was not on screen", () => {
    const cells = buildCleanupCells(
      [{ t: 0, x: 10, y: 10, visible: false }, ...samples([1, 500, 500])],
      48,
      64,
    );
    expect(cells.size).toBe(1);
  });

  it("keys cells so a position always resolves to the same patch", () => {
    const cells = buildCleanupCells(samples([0, 10, 10], [1, 20, 20], [2, 900, 900]), 48, 64);
    expect(cellForPosition(10, 10, 48)).toEqual(cellForPosition(20, 20, 48));
    expect(cellKeyFor(0, 0)).toBe("0,0");
    expect([...cells.keys()]).toHaveLength(2);
  });
});

describe("synthesisedPatchCount", () => {
  it("counts only cells that actually repaired something", () => {
    const cells = buildCleanupCells(samples([0, 10, 10], [1, 900, 900]), 48, 64);
    for (const cell of cells.values()) {
      cell.candidates = [crop([1, 1, 1, 255]), crop([1, 1, 1, 255]), crop([1, 1, 1, 255])];
      cell.patch = synthesizePatch(cell.candidates);
    }
    expect(synthesisedPatchCount(cells)).toBe(2);
  });
});
