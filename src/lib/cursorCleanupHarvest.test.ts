/**
 * cursorCleanup harvesting — walking the recording to collect clean evidence.
 *
 * Tested against a synthetic frame source rather than a video element: the whole
 * value of this layer is that it is DOM-free, so it can be driven by a fake that
 * puts the cursor exactly where a scenario needs it.
 */

import { describe, it, expect } from "vitest";
import {
  harvestCleanupPatches,
  type CropReader,
  type PixelPatch,
} from "./cursorCleanup";

const SIZE = 8;

function patch(rgb: number): PixelPatch {
  const data = new Uint8ClampedArray(SIZE * SIZE * 4);
  for (let i = 0; i < SIZE * SIZE; i += 1) {
    data[i * 4] = rgb;
    data[i * 4 + 1] = rgb;
    data[i * 4 + 2] = rgb;
    data[i * 4 + 3] = 255;
  }
  return { data, width: SIZE, height: SIZE };
}

/**
 * A world with one stationary background and a cursor that sits at `cursorAt(t)`.
 *
 * Reading a crop returns the background unless the requested rect contains the
 * cursor at that moment — which is precisely the contamination the median has to
 * out-vote.
 */
function world(options: {
  cursorAt: (t: number) => { x: number; y: number } | null;
  background?: number;
}) {
  const reads: Array<{ time: number; rect: { x: number; y: number } }> = [];
  const readCrop: CropReader = async (time, rect) => {
    reads.push({ time, rect: { x: rect.x, y: rect.y } });
    const at = options.cursorAt(time);
    if (at) {
      const cx = at.x - rect.x;
      const cy = at.y - rect.y;
      if (cx >= 0 && cy >= 0 && cx < rect.width && cy < rect.height) {
        return patch(255); // contaminated by the cursor
      }
    }
    return patch(options.background ?? 10);
  };
  return { readCrop, reads };
}

const MOVES_AWAY = (t: number) => (t < 0.5 ? { x: 200, y: 200 } : { x: 900, y: 900 });

describe("harvestCleanupPatches", () => {
  it("builds a usable patch for a location the cursor visits then leaves", async () => {
    const { readCrop } = world({ cursorAt: MOVES_AWAY });
    const harvest = await harvestCleanupPatches({
      samples: [
        { t: 0, x: 200, y: 200 },
        { t: 1, x: 200, y: 200 },
        { t: 2, x: 900, y: 900 },
      ],
      frameCount: 60,
      fps: 30,
      readCrop,
    });

    expect(harvest.cells.size).toBe(2);
    expect(harvest.complete).toBe(true);
    expect(harvest.unusable).toBe(0);
    for (const cell of harvest.cells.values()) expect(cell.patch).not.toBeNull();
  });

  it("stops as soon as every cell has enough samples", async () => {
    /*
     * Scanning the whole recording for a state that was satisfied in the first
     * fraction of it would double the export for nothing.
     */
    const { readCrop, reads } = world({ cursorAt: MOVES_AWAY });
    const harvest = await harvestCleanupPatches({
      samples: [
        { t: 0, x: 200, y: 200 },
        { t: 2, x: 900, y: 900 },
      ],
      frameCount: 3600, // two minutes at 30fps
      fps: 30,
      readCrop,
    });

    expect(harvest.complete).toBe(true);
    expect(harvest.framesScanned).toBeLessThan(120);
    expect(reads.length).toBeLessThan(3600);
  });

  it("never samples a cell from a frame where the cursor covers it", async () => {
    /*
     * The subtle failure. A cursor that merely drifted within the patch box is
     * still inside it, so its pixels are still in the crop — and one such sample
     * is enough to bake the artefact into the "clean" patch.
     */
    const { readCrop } = world({ cursorAt: () => ({ x: 200, y: 200 }) });
    const harvest = await harvestCleanupPatches({
      samples: [
        // Both positions fall inside the same 48px cell's 64px patch.
        { t: 0, x: 200, y: 200 },
        { t: 1, x: 205, y: 203 },
      ],
      frameCount: 90,
      fps: 30,
      readCrop,
    });

    // One cell, and no patch from contaminated evidence.
    expect(harvest.cells.size).toBe(1);
    for (const cell of harvest.cells.values()) {
      if (cell.patch) {
        // A real patch here would be all-255 from the cursor, never the background.
        expect(cell.patch.data[0]).not.toBe(255);
      }
    }
  });

  it("leaves a permanently-occupied location unrepaired rather than guessing", async () => {
    /*
     * The pointer never leaves, so no clean evidence exists anywhere. Inventing a
     * patch here would smear content that was never contaminated — worse than
     * leaving the cursor visible, because it would also erase real content.
     */
    const { readCrop } = world({ cursorAt: () => ({ x: 400, y: 400 }) });
    const harvest = await harvestCleanupPatches({
      samples: [
        { t: 0, x: 400, y: 400 },
        { t: 1, x: 400, y: 400 },
        { t: 2, x: 400, y: 400 },
      ],
      frameCount: 90,
      fps: 30,
      readCrop,
    });

    expect(harvest.complete).toBe(false);
    expect(harvest.unusable).toBeGreaterThan(0);
  });

  it("reports no cells at all when there is no telemetry", async () => {
    const { readCrop } = world({ cursorAt: () => null });
    const harvest = await harvestCleanupPatches({
      samples: [],
      frameCount: 30,
      fps: 30,
      readCrop,
    });
    expect(harvest.cells.size).toBe(0);
    expect(harvest.complete).toBe(true);
    expect(harvest.usable).toBe(0);
  });

  it("respects an abort signal", async () => {
    const controller = new AbortController();
    controller.abort();
    const { readCrop } = world({ cursorAt: MOVES_AWAY });
    const harvest = await harvestCleanupPatches({
      samples: [{ t: 0, x: 200, y: 200 }],
      frameCount: 300,
      fps: 30,
      readCrop,
      signal: controller.signal,
    });
    expect(harvest.framesScanned).toBeLessThanOrEqual(1);
  });

  it("tolerates a crop read that returns nothing", async () => {
    // A seek that has not settled yields no pixels. That must not throw or be
    // mistaken for evidence.
    const harvest = await harvestCleanupPatches({
      samples: [{ t: 0, x: 200, y: 200 }],
      frameCount: 60,
      fps: 30,
      readCrop: async () => null,
    });
    expect(harvest.unusable).toBeGreaterThan(0);
    expect(harvest.complete).toBe(false);
  });

  it("maps frame indices through clip start and playback rate", async () => {
    // The export supports speed changes; a patch harvested at the wrong time is
    // harvested from the wrong frame.
    const { readCrop, reads } = world({ cursorAt: MOVES_AWAY });
    await harvestCleanupPatches({
      samples: [
        { t: 10, x: 200, y: 200 },
        { t: 20, x: 900, y: 900 },
      ],
      frameCount: 60,
      fps: 30,
      clipStart: 10,
      playbackRate: 2,
      readCrop,
    });

    expect(reads[0].time).toBeGreaterThanOrEqual(10);
    expect(reads[0].time).toBeLessThan(10 + 1 / 30);
  });
});
