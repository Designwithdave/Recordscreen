/**
 * Cursor Dataset Pipeline
 *
 * Handles loading, validating, and querying the cursor telemetry dataset
 * produced by the native Windows recorder.  The same dataset is used by:
 *
 *   1. Editor preview  → real-time cursor overlay + zoom during scrubbing
 *   2. Zoom keyframe generator  → derives zoom keyframes from telemetry
 *   3. Export renderer  → deterministic keyframe replay (identical to preview)
 *
 * ─────────────────────────────────────────────────────────────────────────────
 *  Dataset format  (cursor.json)
 * ─────────────────────────────────────────────────────────────────────────────
 *
 *   {
 *     version: 2,
 *     sessionId: "...",
 *     duration: 42.7,        // seconds
 *     sampleRate: 60,        // samples / second
 *     dpi: 1.5,              // devicePixelRatio at recording time
 *     region: { x, y, width, height },  // logical CSS px
 *     samples: [ { t, x, y, click?, scroll?, scrollDelta?, dpi? }, ... ],
 *     clicks:  [ ... ],      // subset: click===true
 *     scrolls: [ ... ],      // subset: scroll===true
 *     source: { type, name, monitorId? }
 *   }
 *
 * All x/y values are percentages [0–100] relative to `region`.
 * They are DPI-compensated before storage by the native service.
 */

import type { CursorDataset, NativeCursorSample } from "./nativeBridge";
import type { CursorEvent } from "./cursorEngine";

// Re-export for consumers that only import from this module
export type { CursorDataset, NativeCursorSample };

// ---------------------------------------------------------------------------
// Validation & migration
// ---------------------------------------------------------------------------

/**
 * Validate that a parsed JSON object is a valid CursorDataset v2.
 * Throws a descriptive error if validation fails.
 */
export function validateDataset(raw: unknown): CursorDataset {
  if (!raw || typeof raw !== "object") throw new Error("Dataset is not an object");
  const d = raw as Record<string, unknown>;
  if (d.version !== 2) throw new Error(`Unsupported dataset version: ${d.version}`);
  if (typeof d.sessionId !== "string") throw new Error("Missing sessionId");
  if (typeof d.duration !== "number") throw new Error("Missing duration");
  if (!Array.isArray(d.samples)) throw new Error("Missing samples array");
  return raw as CursorDataset;
}

/**
 * Upgrade a v1 dataset (plain CursorEvent[] format from the browser phase)
 * to the v2 CursorDataset format so the editor can load legacy recordings.
 */
export function migrateLegacyEvents(
  events: CursorEvent[],
  sessionId = "legacy"
): CursorDataset {
  const duration = events.length > 0 ? events[events.length - 1].t : 0;
  const samples: NativeCursorSample[] = events.map((e) => ({
    t: e.t,
    x: e.x,
    y: e.y,
    click: e.click,
  }));
  return {
    version: 2,
    sessionId,
    duration,
    sampleRate: 60,
    dpi: window?.devicePixelRatio ?? 1,
    region: {
      x: 0,
      y: 0,
      width: window?.screen?.width ?? 1920,
      height: window?.screen?.height ?? 1080,
    },
    samples,
    clicks: samples.filter((s) => s.click),
    scrolls: samples.filter((s) => s.scroll),
    source: { type: "screen", name: "Browser Recording" },
  };
}

// ---------------------------------------------------------------------------
// Dataset parser — loads from a JSON string or a File / URL
// ---------------------------------------------------------------------------

/**
 * Parse a dataset from a raw JSON string.
 */
export function parseDataset(json: string): CursorDataset {
  return validateDataset(JSON.parse(json));
}

/**
 * Load a dataset from a File object (drag-drop or file picker).
 */
export async function loadDatasetFromFile(file: File): Promise<CursorDataset> {
  const text = await file.text();
  return parseDataset(text);
}

/**
 * Load a dataset from a URL (e.g. served alongside the video blob).
 */
export async function loadDatasetFromUrl(url: string): Promise<CursorDataset> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed to fetch dataset: ${res.status} ${res.statusText}`);
  const json = await res.text();
  return parseDataset(json);
}

// ---------------------------------------------------------------------------
// In-memory cursor dataset accessor
// ---------------------------------------------------------------------------

/**
 * CursorDatasetAccessor wraps a loaded CursorDataset and provides fast,
 * deterministic lookup of cursor position at any video time.
 *
 * Used by both the editor preview and the export renderer so both use
 * identical interpolation logic.
 */
export class CursorDatasetAccessor {
  constructor(private readonly dataset: CursorDataset) {}

  get duration(): number { return this.dataset.duration; }
  get sampleRate(): number { return this.dataset.sampleRate; }
  get sessionId(): string { return this.dataset.sessionId; }
  get totalSamples(): number { return this.dataset.samples.length; }
  get totalClicks(): number { return this.dataset.clicks.length; }
  get dpi(): number { return this.dataset.dpi; }
  get region() { return this.dataset.region; }
  get source() { return this.dataset.source; }

  /**
   * The underlying raw dataset. Used by the export pipeline as a fallback when
   * a separately-preprocessed export dataset isn't available (e.g. the floating
   * recorder path, or when background preprocessing hasn't finished yet).
   */
  get rawDataset(): CursorDataset { return this.dataset; }

  /**
   * Return the interpolated cursor position at `videoTime` seconds.
   *
   * Uses cubic ease-in-out interpolation between the two bracketing samples
   * for smooth, cinematic motion.
   *
   * Returns { x, y } in [0–100] %, plus any active click event within
   * ±1.5 seconds of `videoTime`.
   */
  getAt(videoTime: number): {
    x: number;
    y: number;
    lastClick: NativeCursorSample | null;
    lastScroll: NativeCursorSample | null;
    cursorType: string | null;
  } {
    const samples = this.dataset.samples;
    if (samples.length === 0) return { x: 50, y: 50, lastClick: null, lastScroll: null, cursorType: null };
    if (samples.length === 1) {
      return {
        x: samples[0].x,
        y: samples[0].y,
        lastClick: samples[0].click ? samples[0] : null,
        lastScroll: null,
        cursorType: samples[0].cursorType ?? null,
      };
    }

    // Binary search for first sample after videoTime
    let lo = 0;
    let hi = samples.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (samples[mid].t <= videoTime) lo = mid + 1;
      else hi = mid;
    }
    const afterIdx = lo;

    let x: number;
    let y: number;

    if (afterIdx === 0) {
      x = samples[0].x;
      y = samples[0].y;
    } else if (afterIdx >= samples.length) {
      x = samples[samples.length - 1].x;
      y = samples[samples.length - 1].y;
    } else {
      const before = samples[afterIdx - 1];
      const after = samples[afterIdx];
      const span = after.t - before.t;
      if (span <= 0) {
        x = after.x;
        y = after.y;
      } else {
        const t = (videoTime - before.t) / span;
        // Cubic ease-in-out: 3t²−2t³
        const et = t * t * (3 - 2 * t);
        x = before.x + (after.x - before.x) * et;
        y = before.y + (after.y - before.y) * et;
      }
    }

    // Find most recent click within 1.5s window
    const lastClick = this._findLastEventBefore(this.dataset.clicks, videoTime, 1.5);
    const lastScroll = this._findLastEventBefore(this.dataset.scrolls, videoTime, 0.5);

    // Find cursor type from the nearest sample (before or after)
    let cursorType: string | null = null;
    if (afterIdx > 0 && afterIdx < samples.length) {
      cursorType = samples[afterIdx - 1].cursorType ?? samples[afterIdx].cursorType ?? null;
    } else if (afterIdx >= samples.length) {
      cursorType = samples[samples.length - 1].cursorType ?? null;
    } else if (samples[0]) {
      cursorType = samples[0].cursorType ?? null;
    }

    return { x, y, lastClick, lastScroll, cursorType };
  }

  private _findLastEventBefore(
    arr: NativeCursorSample[],
    videoTime: number,
    windowSecs: number
  ): NativeCursorSample | null {
    for (let i = arr.length - 1; i >= 0; i--) {
      if (arr[i].t <= videoTime) {
        if (videoTime - arr[i].t <= windowSecs) return arr[i];
        break;
      }
    }
    return null;
  }

  /**
   * Convert the dataset back to the legacy CursorEvent[] format consumed by
   * the existing useCursorEngine hook.  Enables backward compatibility while
   * the native pipeline is adopted incrementally.
   */
  toLegacyEvents(): CursorEvent[] {
    return this.dataset.samples.map((s) => ({
      t: s.t,
      x: s.x,
      y: s.y,
      click: s.click,
    }));
  }

  /** Serialize to JSON string (for export sidecar or save) */
  serialize(): string {
    return JSON.stringify(this.dataset, null, 2);
  }
}

// ---------------------------------------------------------------------------
// Dataset builder — accumulates live telemetry samples during recording
// ---------------------------------------------------------------------------

/**
 * Maximum number of samples retained in memory by the builder.
 *
 * Native mode doesn't use the builder for the final dataset (the main process
 * owns cursor.json), so this cap only affects the browser fallback path and
 * the live in-memory mirror used for the sample counter.
 *
 * When the cap is exceeded the OLDEST half of the buffer is decimated (every
 * other sample dropped), preserving the recent high-resolution tail where zoom
 * triggers matter most. The cap is in samples, not bytes, because samples are
 * the unit the editor's binary search consumes.
 */
const MAX_BUILDER_SAMPLES = 60_000;

export class CursorDatasetBuilder {
  private samples: NativeCursorSample[] = [];
  private startTime: number = Date.now();
  /** Set true when the builder has been decimated at least once. */
  private downsampled: boolean = false;

  constructor(
    private sessionId: string,
    private region: { x: number; y: number; width: number; height: number },
    private dpi: number,
    private sourceType: "screen" | "window" | "region" = "screen",
    private sourceName: string = "Screen"
  ) {}

  /**
   * Add a batch of raw telemetry samples from the native service.
   *
   * Samples are assumed to arrive in approximate time order (they do — the
   * native tracker polls on a single timer). We do NOT sort on every batch:
   * sorting the full array per batch is O(n²·log n) over a long recording and
   * is the dominant cost for multi-hour sessions. A single sort runs at
   * build() time, which is once per recording.
   */
  addBatch(batch: NativeCursorSample[]): void {
    for (let i = 0; i < batch.length; i++) {
      this.samples.push(batch[i]);
    }
    this.maybeDownsample();
  }

  /** Add a single sample (for browser DOM event fallback) */
  addSample(sample: NativeCursorSample): void {
    this.samples.push(sample);
    this.maybeDownsample();
  }

  /**
   * If the buffer is over the cap, drop every other sample in the oldest half.
   * This keeps memory bounded for long browser-mode recordings while keeping
   * the recent tail at full resolution. Click/scroll event samples are
   * preserved regardless of age (they're rare and high-value).
   */
  private maybeDownsample(): void {
    if (this.samples.length < MAX_BUILDER_SAMPLES) return;
    const half = this.samples.length >> 1;
    const kept: NativeCursorSample[] = new Array(half);
    let w = 0;
    for (let i = 0; i < half; i++) {
      const s = this.samples[i];
      // Always keep click/scroll events; otherwise drop odd-indexed samples.
      if (s.click || s.scroll || (i & 1) === 0) {
        kept[w++] = s;
      }
    }
    kept.length = w;
    // Append the recent half (unchanged) after the decimated older half.
    const recent = this.samples.slice(half);
    this.samples = kept.concat(recent);
    this.downsampled = true;
  }

  /** Build the final dataset. Call when recording stops. */
  build(duration: number): CursorDataset {
    // Single sort at the end — O(n log n) once, not per batch.
    const sorted = this.samples.length > 1
      ? [...this.samples].sort((a, b) => a.t - b.t)
      : [...this.samples];
    return {
      version: 2,
      sessionId: this.sessionId,
      duration,
      sampleRate: 60,
      dpi: this.dpi,
      region: this.region,
      samples: sorted,
      clicks: sorted.filter((s) => s.click),
      scrolls: sorted.filter((s) => s.scroll),
      source: {
        type: this.sourceType,
        name: this.sourceName,
      },
    };
  }

  /** Total number of samples accumulated */
  get sampleCount(): number { return this.samples.length; }

  /** True if the builder has decimated older samples to stay under the cap. */
  get wasDownsampled(): boolean { return this.downsampled; }

  reset(): void {
    this.samples = [];
    this.startTime = Date.now();
    this.downsampled = false;
  }
}
