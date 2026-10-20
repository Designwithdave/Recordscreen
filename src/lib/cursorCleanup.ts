/**
 * cursorCleanup.ts
 *
 * Removing the Windows cursor from recorded pixels.
 *
 * ── Why this exists ───────────────────────────────────────────────────────────
 * The capture will not give us a cursor-free frame. `cursor: "never"` belongs to
 * the Screen Capture API and is not honoured through Electron's
 * `setDisplayMediaRequestHandler`, and `DesktopCapturerSource` exposes no cursor
 * flag. So `screen.webm` keeps the pointer, and every recording made that way has
 * one baked in.
 *
 * Drawing the studio cursor on top of it (the cover path) only *mostly* works: the
 * baked arrow is the same size as the styled glyph, so its outline survives
 * around the replacement at any scale where the replacement still looks right.
 *
 * So the pixels themselves have to be repaired. There is no general inpainting in
 * this codebase and writing one is not tractable — but this does not need one.
 *
 * ── The observation this relies on ────────────────────────────────────────────
 * The background is stationary; the cursor is not. For any pixel that the cursor
 * covers at time *t*, that same pixel is uncovered at almost every other moment.
 * So a per-pixel **median** across frames where the cursor was elsewhere
 * reconstructs the background, while the cursor — which occupies that pixel in
 * only a minority of the samples — is voted out.
 *
 * This is why it works on screen recordings specifically: the failure mode of
 * temporal medians is anything genuinely *moving* under the cursor (a video
 * playing, a fast scroll), which smears. On static UI it is clean.
 *
 * ── Cost control ──────────────────────────────────────────────────────────────
 * Two bounds keep this affordable:
 *
 *   - Only the cursor's bounding box is ever touched — roughly 48×48 px, not the
 *     frame.
 *   - Patches are stored per *cell* on a coarse grid, not per pixel or per frame.
 *     A recording that parks the pointer in 400 places needs 400 patches, not
 *     15 000.
 */

/** Side of the patched box, in capture pixels. Sized to clear any pointer. */
export const CURSOR_PATCH_SIZE = 64;

/**
 * Grid cell size for grouping cursor positions, in capture pixels.
 *
 * Coarser than the patch box so adjacent positions share one stored patch: a
 * pointer that drifts a few pixels between clicks should not allocate a new cell.
 */
export const CLEANUP_CELL_SIZE = 48;

/**
 * How the cursor is treated as "not covering" a cell.
 *
 * Larger than one patch box, so a patch is only ever sampled from a frame where
 * the cursor is genuinely elsewhere — sampling a frame where the cursor merely
 * *moved* within the box would poison the median with the very artefact being
 * removed.
 */
export const CURSOR_CLEAR_DISTANCE = CURSOR_PATCH_SIZE * 1.5;

/** Candidates averaged into one patch. Odd, so a true median is unambiguous. */
const MAX_PATCH_SAMPLES = 5;

/**
 * A raw pixel buffer.
 *
 * Deliberately not `ImageData`: this module is the algorithm, and depending on a
 * DOM constructor would make it untestable in a plain environment — `ImageData`
 * does not exist under the test runner's DOM shim. Conversion to and from
 * `ImageData` happens at the canvas boundary, where a canvas genuinely exists.
 */
export interface PixelPatch {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

/** A cursor position at a moment, in capture-pixel coordinates. */
export interface CleanupSample {
  /** Seconds from recording start. */
  t: number;
  /** Cursor hotspot X, in capture pixels. */
  x: number;
  /** Cursor hotspot Y, in capture pixels. */
  y: number;
  /** Whether the cursor was inside the capture region at all. */
  visible?: boolean;
}

/**
 * Where the pointer sits, in pixels, at a given time.
 *
 * Reuses the recorded telemetry rather than re-deriving motion: it is already
 * the same source the studio cursor is replayed from, so the patch lands exactly
 * where the replacement will be drawn.
 */
export function cursorRectAt(
  samples: CleanupSample[],
  timeSeconds: number,
  boxSize = CURSOR_PATCH_SIZE,
): { x: number; y: number; width: number; height: number } | null {
  if (samples.length === 0) return null;

  // The dataset is written sorted by our own tracker, but it can also arrive
  // imported or hand-edited, and a linear scan is cheap enough here that
  // correctness does not have to depend on the ordering.
  let best: CleanupSample | null = null;
  let bestDelta = Infinity;
  for (const sample of samples) {
    if (sample.visible === false) continue;
    const delta = Math.abs(sample.t - timeSeconds);
    if (delta < bestDelta) {
      bestDelta = delta;
      best = sample;
    }
  }
  if (!best) return null;

  // The box is centred on the hotspot. Clamped later, against the frame size,
  // because the hotspot is not a box and the pointer overhangs its top-left.
  const half = boxSize / 2;
  return {
    x: Math.round(best.x - half),
    y: Math.round(best.y - half),
    width: boxSize,
    height: boxSize,
  };
}

/** One stored background patch, covering a grid cell. */
export interface CleanupCell {
  /** Cell key, `col,row`. */
  key: string;
  /** Where the patch belongs in the frame. */
  x: number;
  y: number;
  size: number;
  /**
   * Candidate crops collected for this cell.
   *
   * Held separately from `patch` because the median cannot be taken until enough
   * candidates exist, and an under-sampled median is worse than none.
   */
  candidates: PixelPatch[];
  /** Final synthesised patch, or null while under-sampled. */
  patch: PixelPatch | null;
}

export function cellKeyFor(col: number, row: number): string {
  return `${col},${row}`;
}

export function cellForPosition(
  x: number,
  y: number,
  cellSize = CLEANUP_CELL_SIZE,
): { col: number; row: number } {
  return { col: Math.floor(x / cellSize), row: Math.floor(y / cellSize) };
}

/**
 * Every cell the pointer visits.
 *
 * Built up front so a cell can be registered the first time it is seen and
 * collected for on every subsequent frame, without a second pass over the data.
 */
export function buildCleanupCells(
  samples: CleanupSample[],
  cellSize = CLEANUP_CELL_SIZE,
  patchSize = CURSOR_PATCH_SIZE,
): Map<string, CleanupCell> {
  const cells = new Map<string, CleanupCell>();
  for (const sample of samples) {
    if (sample.visible === false) continue;
    const { col, row } = cellForPosition(sample.x, sample.y, cellSize);
    const key = cellKeyFor(col, row);
    if (cells.has(key)) continue;
    // Top-left of the patch that covers this cell's centre.
    const centreX = col * cellSize + cellSize / 2;
    const centreY = row * cellSize + cellSize / 2;
    cells.set(key, {
      key,
      x: Math.round(centreX - patchSize / 2),
      y: Math.round(centreY - patchSize / 2),
      size: patchSize,
      candidates: [],
      patch: null,
    });
  }
  return cells;
}

/**
 * Is the pointer far enough away that a frame is clean evidence for `cell`?
 *
 * Distance is measured between hotspots, because the hotspot is what the patch is
 * anchored to. Anything tighter risks sampling the artefact.
 */
export function isCellClearAt(
  cursorX: number,
  cursorY: number,
  cellX: number,
  cellY: number,
  patchSize = CURSOR_PATCH_SIZE,
): boolean {
  const dx = cursorX - (cellX + patchSize / 2);
  const dy = cursorY - (cellY + patchSize / 2);
  return Math.hypot(dx, dy) >= CURSOR_CLEAR_DISTANCE;
}

/**
 * Offer a frame's pixels as evidence for a cell.
 *
 * Returns whether it was kept, so the caller can tell "no clean frames yet" from
 * "already saturated". Refuses duplicates from the same moment: five crops of one
 * frame are not five samples, and counting them as such would let a single
 * contaminated frame out-vote the background.
 */
export function offerCandidate(
  cell: CleanupCell,
  candidate: PixelPatch,
  timeSeconds: number,
  takenAt: Set<number>,
  maxSamples = MAX_PATCH_SAMPLES,
): boolean {
  if (cell.patch) return false;
  if (cell.candidates.length >= maxSamples) return false;
  if (takenAt.has(timeSeconds)) return false;
  takenAt.add(timeSeconds);
  cell.candidates.push(candidate);
  return true;
}

/**
 * Per-pixel median across candidate crops.
 *
 * A true median, not a mean: the cursor is a minority of the samples, and a mean
 * would blend it in as a ghost. Median voting removes it outright.
 *
 * Returns null when there are too few samples — with fewer than three there is no
 * majority for the median to express, and a patch built from one or two frames is
 * just a copy of the artefact.
 */
export function synthesizePatch(
  candidates: PixelPatch[],
  minSamples = 3,
): PixelPatch | null {
  if (candidates.length < minSamples) return null;

  const first = candidates[0];
  const { width, height, data } = first;

  // Channel-major histograms per pixel would be far faster, but a sort per pixel
  // is simpler to be certain about, and this runs once per *cell* over the whole
  // export rather than per frame.
  const out = new Uint8ClampedArray(data.length);
  const stride = 4;
  const pixels = width * height;
  const r = new Array<number>(candidates.length);
  const g = new Array<number>(candidates.length);
  const b = new Array<number>(candidates.length);
  const a = new Array<number>(candidates.length);

  for (let p = 0; p < pixels; p += 1) {
    for (let c = 0; c < candidates.length; c += 1) {
      const src = candidates[c].data;
      const i = p * stride;
      r[c] = src[i];
      g[c] = src[i + 1];
      b[c] = src[i + 2];
      a[c] = src[i + 3];
    }
    r.sort(medianCompare);
    g.sort(medianCompare);
    b.sort(medianCompare);
    a.sort(medianCompare);
    const mid = candidates.length >> 1;
    const i = p * stride;
    out[i] = r[mid];
    out[i + 1] = g[mid];
    out[i + 2] = b[mid];
    out[i + 3] = a[mid];
  }

  return { data: out, width, height };
}

function medianCompare(a: number, b: number): number {
  return a - b;
}

/** Total patches synthesised — the number that actually repair anything. */
export function synthesisedPatchCount(cells: Map<string, CleanupCell>): number {
  let count = 0;
  for (const cell of cells.values()) if (cell.patch) count += 1;
  return count;
}

// ─────────────────────────────────────────────────────────────────────────────
// Harvesting
// ─────────────────────────────────────────────────────────────────────────────

/** Crops a rectangle out of the frame at a moment in time. */
export type CropReader = (
  timeSeconds: number,
  rect: { x: number; y: number; width: number; height: number },
) => Promise<PixelPatch | null>;

/** What the harvester learned, and what it could not. */
export interface CleanupHarvest {
  cells: Map<string, CleanupCell>;
  /** Cells that reached a full set of samples and now have a patch. */
  usable: number;
  /** Cells that never found enough clean frames, so nothing will be painted. */
  unusable: number;
  /** Frames actually inspected before every cell was satisfied, or the video ran out. */
  framesScanned: number;
  /** True when every cell got a patch. */
  complete: boolean;
}

/**
 * Walk the recording once, collecting clean evidence for every cell.
 *
 * ── Why it stops early ────────────────────────────────────────────────────────
 * Cells saturate after a handful of frames. Continuing to the end of a long
 * recording to satisfy a cell that was covered from the first second to the last
 * would double the export for nothing. So it stops the moment the last cell is
 * satisfied, or the frames run out.
 *
 * ── Why a cell may never be satisfied ─────────────────────────────────────────
 * If the pointer rested in one spot for the entire recording, that spot is
 * *always* covered and there is no clean evidence anywhere. That cell is left
 * without a patch, and the render pass then simply leaves those pixels alone —
 * the honest outcome, since painting a guess would smear content that was never
 * contaminated.
 */
export async function harvestCleanupPatches(options: {
  samples: CleanupSample[];
  /** Total frames the render pass will produce. */
  frameCount: number;
  fps: number;
  /** Start of the source clip within the video, in seconds. */
  clipStart?: number;
  playbackRate?: number;
  readCrop: CropReader;
  cellSize?: number;
  patchSize?: number;
  minSamples?: number;
  maxSamples?: number;
  /** Bounded so a long recording cannot spin here indefinitely. */
  maxFrames?: number;
  signal?: AbortSignal;
}): Promise<CleanupHarvest> {
  const {
    samples,
    frameCount,
    fps,
    clipStart = 0,
    playbackRate = 1,
    readCrop,
    cellSize = CLEANUP_CELL_SIZE,
    patchSize = CURSOR_PATCH_SIZE,
    minSamples = 3,
    maxSamples = MAX_PATCH_SAMPLES,
    maxFrames = 4000,
    signal,
  } = options;

  const cells = buildCleanupCells(samples, cellSize, patchSize);
  const takenAt = new Map<string, Set<number>>();
  const pending: CleanupCell[] = [...cells.values()];
  let framesScanned = 0;

  const limit = Math.min(frameCount, maxFrames);
  for (let frame = 0; frame < limit; frame += 1) {
    if (signal?.aborted) break;

    const time = clipStart + (frame / fps) * playbackRate;
    const rect = cursorRectAt(samples, time, patchSize);
    framesScanned += 1;

    // Where the pointer is in this frame, if it is on screen at all. A frame
    // with no pointer is clear evidence for every cell.
    const cursor =
      rect === null
        ? null
        : { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };

    for (let i = pending.length - 1; i >= 0; i -= 1) {
      const cell = pending[i];
      if (cursor && !isCellClearAt(cursor.x, cursor.y, cell.x, cell.y, patchSize)) {
        continue;
      }

      const crop = await readCrop(time, {
        x: cell.x,
        y: cell.y,
        width: patchSize,
        height: patchSize,
      });
      if (!crop) continue;

      let seen = takenAt.get(cell.key);
      if (!seen) {
        seen = new Set<number>();
        takenAt.set(cell.key, seen);
      }
      if (!offerCandidate(cell, crop, time, seen, maxSamples)) continue;

      if (cell.candidates.length >= minSamples) {
        cell.patch = synthesizePatch(cell.candidates, minSamples);
        if (cell.patch) pending.splice(i, 1);
      }
    }

    if (pending.length === 0) break;
  }

  // Any cell still pending is one the pointer never left.
  for (const cell of pending) {
    const patch = synthesizePatch(cell.candidates, minSamples);
    if (patch) {
      cell.patch = patch;
      takenAt.delete(cell.key);
    }
  }

  let usable = 0;
  for (const cell of cells.values()) if (cell.patch) usable += 1;

  return {
    cells,
    usable,
    unusable: cells.size - usable,
    framesScanned,
    complete: usable === cells.size,
  };
}
