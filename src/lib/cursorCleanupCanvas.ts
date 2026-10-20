/**
 * cursorCleanupCanvas.ts
 *
 * The boundary between the cleanup *algorithm* and real pixels.
 *
 * `cursorCleanup.ts` is deliberately DOM-free so it can be tested against a
 * synthetic frame source. This module is where that meets a canvas and a video:
 * reading crops, and painting them back over the cursor before the frame is
 * drawn.
 *
 * Both directions are needed. The harvest reads pixels from the video; the render
 * pass writes them into a frame it is about to composite.
 */

import {
  cellForPosition,
  cellKeyFor,
  cursorRectAt,
  type CleanupCell,
  type CleanupSample,
  type CropReader,
  type PixelPatch,
} from "./cursorCleanup";

/** Convert a raw buffer into the `ImageData` a 2D context will accept. */
function toImageData(patch: PixelPatch): ImageData {
  // Always copy into a plain ArrayBuffer-backed view. `ImageData` rejects a
  // SharedArrayBuffer-backed or generic view outright, and the algorithm's buffer
  // type is deliberately loose.
  return new ImageData(
    new Uint8ClampedArray(patch.data),
    patch.width,
    patch.height,
  );
}

/** Convert `ImageData` back into the algorithm's plain buffer shape. */
function fromImageData(image: ImageData): PixelPatch {
  return {
    data: new Uint8ClampedArray(image.data),
    width: image.width,
    height: image.height,
  };
}

/**
 * A crop reader backed by a `<video>`, plus a way to release its scratch canvas.
 *
 * Declared as a callable with a method rather than an object, because
 * `cursorCleanup.ts` consumes it purely as a function.
 */
export interface VideoCropReader {
  (time: number, rect: { x: number; y: number; width: number; height: number }): Promise<
    PixelPatch | null
  >;
  dispose(): void;
}

/**
 * A crop reader backed by a `<video>`.
 *
 * Reuses one canvas across every read: a harvest can issue thousands of small
 * `getImageData` calls, and allocating a context per call would dominate the cost.
 * The canvas is sized to the patch, so no full-frame copy happens here either.
 */
export function createVideoCropReader(options: {
  video: HTMLVideoElement;
  canvas?: HTMLCanvasElement;
}): VideoCropReader {
  const canvas = options.canvas ?? document.createElement("canvas");
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) {
    const unsupported = async () => null;
    unsupported.dispose = () => {};
    return unsupported;
  }

  const readCrop: VideoCropReader = async (_time, rect) => {
      // Clamp to the frame. A patch anchored near an edge would otherwise request
      // pixels outside the video and read as transparent black, which the median
      // would happily paint — erasing the edge of the picture.
      const vw = options.video.videoWidth;
      const vh = options.video.videoHeight;
      if (vw <= 0 || vh <= 0) return null;

      const x = Math.max(0, Math.min(vw - 1, rect.x));
      const y = Math.max(0, Math.min(vh - 1, rect.y));
      const w = Math.max(1, Math.min(rect.width, vw - x));
      const h = Math.max(1, Math.min(rect.height, vh - y));

      canvas.width = w;
      canvas.height = h;
      try {
        ctx.drawImage(options.video, x, y, w, h, 0, 0, w, h);
      } catch {
        // A frame that has not decoded yet. Treated as "no evidence", never as a
        // blank patch.
        return null;
      }

      try {
        return fromImageData(ctx.getImageData(0, 0, w, h));
      } catch {
        return null;
      }
  };

  readCrop.dispose = () => {
    // Shrinking releases the backing store rather than leaving a full-frame
    // allocation alive for the rest of the export.
    canvas.width = 0;
    canvas.height = 0;
  };

  return readCrop;
}

/**
 * Lookup used by the render pass: "at this time, what patch belongs here?"
 *
 * Held as a plain map of ready-made `ImageData` so the worker can receive it by
 * transfer and the main-thread path can use it directly, with no shared logic
 * beyond this shape.
 */
export interface CursorCleanupLookup {
  /** Patch keyed by `col,row`, already converted to `ImageData`. */
  readonly patches: ReadonlyMap<string, ImageData>;
  /** Cell size used when the map was built, needed to resolve a position. */
  readonly cellSize: number;
  /** Patch side in pixels. */
  readonly patchSize: number;
  /** Cells with no patch, because the cursor never left them. */
  readonly unusableCells: number;
}

export function buildCleanupLookup(options: {
  cells: Map<string, CleanupCell>;
  cellSize: number;
  patchSize: number;
  unusable: number;
}): CursorCleanupLookup {
  const patches = new Map<string, ImageData>();
  for (const [key, cell] of options.cells) {
    if (cell.patch) patches.set(key, toImageData(cell.patch));
  }
  return {
    patches,
    cellSize: options.cellSize,
    patchSize: options.patchSize,
    unusableCells: options.unusable,
  };
}

/**
 * Erase the cursor from a frame that is about to be composited.
 *
 * Draws the stored background patch over the cursor's box, in the frame's own
 * pixel space, and only then hands the frame on. Doing it *before* the draw rather
 * than after matters: the card transform, Smart Zoom and the camera layer all
 * operate on the source frame, so a patch applied afterwards would land in the
 * wrong place under any zoom.
 *
 * A no-op when there is no patch for the cell — an honest "we do not know what was
 * there", rather than a guess that would erase real content.
 */
export function eraseCursorFromFrame(options: {
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
  frame: CanvasImageSource;
  frameWidth: number;
  frameHeight: number;
  cleanup: CursorCleanupLookup | null | undefined;
  samples: CleanupSample[];
  timeSeconds: number;
}): void {
  const { ctx, frame, frameWidth, frameHeight, cleanup, samples, timeSeconds } = options;
  if (!cleanup || cleanup.patches.size === 0) return;

  const rect = cursorRectAt(samples, timeSeconds, cleanup.patchSize);
  if (!rect) return;

  // Keep the patch fully inside the frame; a partial draw leaves the cursor's
  // remaining edge visible.
  const x = Math.max(0, Math.min(frameWidth - cleanup.patchSize, rect.x));
  const y = Math.max(0, Math.min(frameHeight - cleanup.patchSize, rect.y));
  if (x < 0 || y < 0) return;

  const centreX = x + cleanup.patchSize / 2;
  const centreY = y + cleanup.patchSize / 2;
  const { col, row } = cellForPosition(centreX, centreY, cleanup.cellSize);
  const patch = cleanup.patches.get(cellKeyFor(col, row));
  if (!patch) return;

  // The patch was captured at its cell's anchor, which may differ from this
  // frame's cursor position by up to half a cell. Drawing it at the cell anchor
  // keeps it registered with the background it came from; drawing it at the
  // cursor keeps it registered with the cursor. The background is what must not
  // shift, so the anchor wins.
  const anchorX = col * cleanup.cellSize + cleanup.cellSize / 2 - cleanup.patchSize / 2;
  const anchorY = row * cleanup.cellSize + cleanup.cellSize / 2 - cleanup.patchSize / 2;
  const drawX = Math.max(0, Math.min(frameWidth - cleanup.patchSize, Math.round(anchorX)));
  const drawY = Math.max(0, Math.min(frameHeight - cleanup.patchSize, Math.round(anchorY)));

  /*
   * `putImageData`, not `drawImage`: an `ImageData` is not a valid
   * `CanvasImageSource`, and this wants a replacement rather than a composite
   * anyway — it must overwrite the cursor exactly, not blend with whatever alpha
   * the patch happens to carry.
   */
  ctx.putImageData(patch, drawX, drawY);
}
