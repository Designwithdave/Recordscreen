/**
 * Zoom Keyframe Generator
 *
 * Derives cinematic zoom keyframes from a CursorDataset.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 *  Algorithm
 * ─────────────────────────────────────────────────────────────────────────────
 *
 *  1. CLICK LOCK        — strong zoom on click events                 (1.65×)
 *  2. HOVER PAUSE       — medium zoom when cursor dwells (low vel)    (1.35×)
 *  3. MOTION INTENT     — anticipatory zoom on direction-change /
 *                         approach-stop events                        (1.20×)
 *  4. CURSOR FOLLOW     — soft continuous follow between triggers     (1.10×)
 *  5. SCROLL ZOOM       — mild zoom on scroll bursts                  (1.25×)
 *  6. KEYFRAME MERGE    — sort, de-duplicate, insert return frames
 *
 * ─────────────────────────────────────────────────────────────────────────────
 *  Output
 * ─────────────────────────────────────────────────────────────────────────────
 *
 *  ZoomKeyframe[]  →  each keyframe describes:
 *    - time        : seconds from recording start
 *    - originX/Y   : zoom center [0–100]%
 *    - scale       : target zoom scale
 *    - duration    : transition duration in seconds
 *    - easing      : "easeInOut" | "easeOut" | "linear"
 *    - source      : trigger type
 *
 *  The export renderer and preview both consume this identical keyframe list
 *  so preview and export are always in sync.
 */

import type { CursorDataset, NativeCursorSample } from "./nativeBridge";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type ZoomEasing = "easeInOut" | "easeOut" | "easeIn" | "linear";

export interface ZoomKeyframe {
  /** Seconds from recording start */
  time: number;
  /** Zoom center X [0–100]% of recording region */
  originX: number;
  /** Zoom center Y [0–100]% of recording region */
  originY: number;
  /** Scale factor (1.0 = no zoom) */
  scale: number;
  /** Transition duration in seconds (how long it takes to reach this state) */
  duration: number;
  /** Easing curve */
  easing: ZoomEasing;
  /** What triggered this keyframe */
  source: "click" | "scroll" | "dwell" | "hover" | "motionIntent" | "follow" | "return" | "initial";
  /** Optional label for the editor timeline UI */
  label?: string;
}

export interface ZoomKeyframeGeneratorOptions {
  /**
   * Scale applied on click zoom.
   * @default 1.65
   */
  clickScale?: number;
  /**
   * Scale applied on scroll zoom.
   * @default 1.25
   */
  scrollScale?: number;
  /**
   * Scale applied on cursor dwell (long hover).
   * @default 1.35
   */
  dwellScale?: number;
  /**
   * Scale applied on hover-pause (velocity-detected low-speed pause).
   * @default 1.35
   */
  hoverScale?: number;
  /**
   * Scale applied on motion-intent triggers (direction change / approach stop).
   * @default 1.20
   */
  motionIntentScale?: number;
  /**
   * Scale applied during soft cursor-follow between triggers.
   * Set to 1.0 to disable follow zoom.
   * @default 1.10
   */
  followScale?: number;
  /**
   * Seconds after a click to hold the zoom at full scale.
   * After this, the session enters an idle grace period before fading out.
   * @default 3.0
   */
  clickHoldSecs?: number;
  /**
   * Seconds after scroll burst ends before returning.
   * @default 1.5
   */
  scrollHoldSecs?: number;
  /**
   * Seconds a hover must be sustained before generating a keyframe.
   * @default 0.35
   */
  hoverMinSecs?: number;
  /**
   * Seconds after hover ends before returning.
   * @default 0.8
   */
  hoverHoldSecs?: number;
  /**
   * Minimum seconds cursor must stay in the same region to trigger dwell zoom.
   * Set to Infinity to disable dwell detection.
   * @default 2.5
   */
  dwellThresholdSecs?: number;
  /**
   * Radius within which cursor movement is considered "dwell" (percentage units).
   * @default 5
   */
  dwellRadiusPct?: number;
  /**
   * Transition duration for zoom-in keyframes (seconds).
   * @default 0.4
   */
  zoomInDuration?: number;
  /**
   * Transition duration for zoom-out / return keyframes (seconds).
   * @default 0.6
   */
  zoomOutDuration?: number;
  /**
   * Whether to enable dwell zoom detection (legacy, radius-based).
   * @default true
   */
  enableDwell?: boolean;
  /**
   * Whether to enable hover-pause zoom (velocity-based).
   * @default true
   */
  enableHover?: boolean;
  /**
   * Whether to enable motion-intent zoom.
   * @default true
   */
  enableMotionIntent?: boolean;
  /**
   * Whether to enable soft cursor-follow zoom.
   * @default true
   */
  enableFollow?: boolean;
  /**
   * Whether to enable scroll zoom.
   * @default true
   */
  enableScroll?: boolean;
  /**
   * Minimum interval between follow keyframes (seconds).
   * Lower = more responsive, higher = smoother.
   * @default 0.5
   */
  followSampleInterval?: number;
}

// ---------------------------------------------------------------------------
// Generator
// ---------------------------------------------------------------------------

export class ZoomKeyframeGenerator {
  private opts: Required<ZoomKeyframeGeneratorOptions>;

  constructor(opts: ZoomKeyframeGeneratorOptions = {}) {
    this.opts = {
      clickScale: opts.clickScale ?? 1.65,
      scrollScale: opts.scrollScale ?? 1.25,
      dwellScale: opts.dwellScale ?? 1.35,
      hoverScale: opts.hoverScale ?? 1.35,
      motionIntentScale: opts.motionIntentScale ?? 1.20,
      followScale: opts.followScale ?? 1.10,
      clickHoldSecs: opts.clickHoldSecs ?? 2.0,
      scrollHoldSecs: opts.scrollHoldSecs ?? 1.5,
      hoverMinSecs: opts.hoverMinSecs ?? 0.35,
      hoverHoldSecs: opts.hoverHoldSecs ?? 0.8,
      dwellThresholdSecs: opts.dwellThresholdSecs ?? 2.5,
      dwellRadiusPct: opts.dwellRadiusPct ?? 5,
      zoomInDuration: opts.zoomInDuration ?? 0.4,
      zoomOutDuration: opts.zoomOutDuration ?? 0.6,
      enableDwell: opts.enableDwell ?? true,
      enableHover: opts.enableHover ?? true,
      enableMotionIntent: opts.enableMotionIntent ?? true,
      enableFollow: opts.enableFollow ?? true,
      enableScroll: opts.enableScroll ?? true,
      followSampleInterval: opts.followSampleInterval ?? 0.5,
    };
  }

  /**
   * Generate zoom keyframes from a CursorDataset.
   *
   * Returns a sorted, merged array of ZoomKeyframes.
   */
  generate(dataset: CursorDataset): ZoomKeyframe[] {
    const frames: ZoomKeyframe[] = [];

    // Initial anchor — ensures zoom starts at 1× from t=0
    frames.push({
      time: 0,
      originX: 50,
      originY: 50,
      scale: 1,
      duration: 0,
      easing: "linear",
      source: "initial",
    });

    const { zoomInDuration, zoomOutDuration } = this.opts;

    // ── 1. Click zoom keyframes ──────────────────────────────────────────────
    const { clickHoldSecs, clickScale } = this.opts;

    for (const click of dataset.clicks) {
      frames.push({
        time: click.t,
        originX: click.x,
        originY: click.y,
        scale: clickScale,
        duration: zoomInDuration,
        easing: "easeOut",
        source: "click",
        label: "Click",
      });
      frames.push({
        time: click.t + clickHoldSecs,
        originX: click.x,
        originY: click.y,
        scale: 1,
        duration: zoomOutDuration,
        easing: "easeInOut",
        source: "return",
      });
    }

    // ── 2. Scroll zoom keyframes ─────────────────────────────────────────────
    if (this.opts.enableScroll && dataset.scrolls.length > 0) {
      const scrollBursts = this._groupScrollBursts(dataset.scrolls);
      for (const burst of scrollBursts) {
        frames.push({
          time: burst.startTime,
          originX: burst.centroidX,
          originY: burst.centroidY,
          scale: this.opts.scrollScale,
          duration: zoomInDuration,
          easing: "easeOut",
          source: "scroll",
          label: "Scroll",
        });
        frames.push({
          time: burst.endTime + this.opts.scrollHoldSecs,
          originX: burst.centroidX,
          originY: burst.centroidY,
          scale: 1,
          duration: zoomOutDuration,
          easing: "easeInOut",
          source: "return",
        });
      }
    }

    // ── 3. Hover-pause zoom keyframes (velocity-based) ───────────────────────
    if (this.opts.enableHover) {
      const hoverSpans = this._extractHoverSpans(dataset.samples);
      for (const span of hoverSpans) {
        // Skip if click covers this region/time
        const clickCovered = dataset.clicks.some(
          (c) =>
            c.t >= span.startTime - 0.5 &&
            c.t <= span.endTime + 0.5 &&
            this._dist(c.x, c.y, span.centerX, span.centerY) < 8
        );
        if (clickCovered) continue;

        frames.push({
          time: span.startTime,
          originX: span.centerX,
          originY: span.centerY,
          scale: this.opts.hoverScale,
          duration: zoomInDuration * 1.5,
          easing: "easeInOut",
          source: "hover",
          label: "Hover",
        });
        frames.push({
          time: span.endTime + this.opts.hoverHoldSecs,
          originX: span.centerX,
          originY: span.centerY,
          scale: 1,
          duration: zoomOutDuration,
          easing: "easeInOut",
          source: "return",
        });
      }
    }

    // ── 4. Dwell zoom keyframes (legacy radius-based, longer holds) ──────────
    if (this.opts.enableDwell) {
      const dwells = this._detectDwells(dataset.samples);
      for (const dwell of dwells) {
        const alreadyCovered =
          dataset.clicks.some(
            (c) =>
              Math.abs(c.t - dwell.startTime) < 2 &&
              this._dist(c.x, c.y, dwell.centerX, dwell.centerY) < 10
          ) ||
          // Also skip if a hover keyframe covers this
          frames.some(
            (f) =>
              f.source === "hover" &&
              Math.abs(f.time - dwell.startTime) < 1 &&
              this._dist(f.originX, f.originY, dwell.centerX, dwell.centerY) < 8
          );
        if (alreadyCovered) continue;

        frames.push({
          time: dwell.startTime,
          originX: dwell.centerX,
          originY: dwell.centerY,
          scale: this.opts.dwellScale,
          duration: zoomInDuration * 2,
          easing: "easeInOut",
          source: "dwell",
          label: "Dwell",
        });
        frames.push({
          time: dwell.endTime,
          originX: dwell.centerX,
          originY: dwell.centerY,
          scale: 1,
          duration: zoomOutDuration,
          easing: "easeInOut",
          source: "return",
        });
      }
    }

    // ── 5. Motion intent keyframes ───────────────────────────────────────────
    if (this.opts.enableMotionIntent) {
      const intentSamples = dataset.samples.filter((s) => s.motionIntent);
      // Cluster nearby intent samples so we don't spam keyframes
      const clusters = this._clusterSamples(intentSamples, 0.4);
      for (const cluster of clusters) {
        // Skip if near a click
        const clickCovered = dataset.clicks.some(
          (c) =>
            Math.abs(c.t - cluster.t) < 0.6 &&
            this._dist(c.x, c.y, cluster.x, cluster.y) < 12
        );
        if (clickCovered) continue;

        const label =
          cluster.motionIntent === "approach_stop"
            ? "Approach"
            : "Direction Change";

        frames.push({
          time: cluster.t,
          originX: cluster.x,
          originY: cluster.y,
          scale: this.opts.motionIntentScale,
          duration: zoomInDuration,
          easing: "easeOut",
          source: "motionIntent",
          label,
        });
        frames.push({
          time: cluster.t + 1.0,
          originX: cluster.x,
          originY: cluster.y,
          scale: 1,
          duration: zoomOutDuration,
          easing: "easeInOut",
          source: "return",
        });
      }
    }

    // ── 6. Soft cursor-follow keyframes ──────────────────────────────────────
    if (this.opts.enableFollow && this.opts.followScale > 1.0) {
      const followFrames = this._buildFollowKeyframes(dataset.samples, frames);
      frames.push(...followFrames);
    }

    // ── 7. Sort and merge ────────────────────────────────────────────────────
    return this._sortAndMerge(frames, dataset.duration);
  }

  // ── Private helpers ────────────────────────────────────────────────────────

  private _dist(x1: number, y1: number, x2: number, y2: number): number {
    return Math.sqrt((x1 - x2) ** 2 + (y1 - y2) ** 2);
  }

  /** Group scroll events into bursts (gap > 0.4s = new burst) */
  private _groupScrollBursts(
    scrolls: NativeCursorSample[]
  ): Array<{ startTime: number; endTime: number; centroidX: number; centroidY: number }> {
    const GAP = 0.4;
    const bursts: { startTime: number; endTime: number; xs: number[]; ys: number[] }[] = [];
    let current: (typeof bursts)[0] | null = null;

    for (const s of scrolls) {
      if (!current || s.t - current.endTime > GAP) {
        current = { startTime: s.t, endTime: s.t, xs: [s.x], ys: [s.y] };
        bursts.push(current);
      } else {
        current.endTime = s.t;
        current.xs.push(s.x);
        current.ys.push(s.y);
      }
    }

    return bursts.map((b) => ({
      startTime: b.startTime,
      endTime: b.endTime,
      centroidX: b.xs.reduce((a, x) => a + x, 0) / b.xs.length,
      centroidY: b.ys.reduce((a, y) => a + y, 0) / b.ys.length,
    }));
  }

  /** Extract contiguous spans where samples are tagged hover=true */
  private _extractHoverSpans(
    samples: NativeCursorSample[]
  ): Array<{ startTime: number; endTime: number; centerX: number; centerY: number }> {
    const spans: { startTime: number; endTime: number; centerX: number; centerY: number }[] = [];
    let inHover = false;
    let spanStart = 0;
    let xs: number[] = [];
    let ys: number[] = [];

    for (let i = 0; i < samples.length; i++) {
      const isHover = !!(samples[i] as NativeCursorSample & { hover?: boolean }).hover;

      if (isHover && !inHover) {
        inHover = true;
        spanStart = i;
        xs = [samples[i].x];
        ys = [samples[i].y];
      } else if (isHover && inHover) {
        xs.push(samples[i].x);
        ys.push(samples[i].y);
      } else if (!isHover && inHover) {
        const duration = samples[i - 1].t - samples[spanStart].t;
        if (duration >= this.opts.hoverMinSecs) {
          spans.push({
            startTime: samples[spanStart].t,
            endTime: samples[i - 1].t,
            centerX: xs.reduce((a, v) => a + v, 0) / xs.length,
            centerY: ys.reduce((a, v) => a + v, 0) / ys.length,
          });
        }
        inHover = false;
        xs = [];
        ys = [];
      }
    }

    // Final span
    if (inHover && xs.length > 0) {
      const duration =
        samples[samples.length - 1].t - samples[spanStart].t;
      if (duration >= this.opts.hoverMinSecs) {
        spans.push({
          startTime: samples[spanStart].t,
          endTime: samples[samples.length - 1].t,
          centerX: xs.reduce((a, v) => a + v, 0) / xs.length,
          centerY: ys.reduce((a, v) => a + v, 0) / ys.length,
        });
      }
    }

    return spans;
  }

  /** Detect cursor dwell regions (radius-based, for long stationary periods) */
  private _detectDwells(
    samples: NativeCursorSample[]
  ): Array<{ startTime: number; endTime: number; centerX: number; centerY: number }> {
    const { dwellThresholdSecs, dwellRadiusPct } = this.opts;
    const dwells: { startTime: number; endTime: number; centerX: number; centerY: number }[] = [];

    if (samples.length < 2) return dwells;

    let dwellStart = 0;
    let anchorX = samples[0].x;
    let anchorY = samples[0].y;

    for (let i = 1; i < samples.length; i++) {
      const s = samples[i];
      const d = this._dist(s.x, s.y, anchorX, anchorY);

      if (d > dwellRadiusPct) {
        const held = samples[i - 1].t - samples[dwellStart].t;
        if (held >= dwellThresholdSecs) {
          dwells.push({
            startTime: samples[dwellStart].t + dwellThresholdSecs * 0.5,
            endTime: samples[i - 1].t,
            centerX: anchorX,
            centerY: anchorY,
          });
        }
        dwellStart = i;
        anchorX = s.x;
        anchorY = s.y;
      }
    }

    const lastHeld = samples[samples.length - 1].t - samples[dwellStart].t;
    if (lastHeld >= dwellThresholdSecs) {
      dwells.push({
        startTime: samples[dwellStart].t + dwellThresholdSecs * 0.5,
        endTime: samples[samples.length - 1].t,
        centerX: anchorX,
        centerY: anchorY,
      });
    }

    return dwells;
  }

  /**
   * Cluster motion-intent samples that are within `gapSecs` of each other.
   * Returns the sample with the highest velocity in each cluster as representative.
   */
  private _clusterSamples(
    samples: NativeCursorSample[],
    gapSecs: number
  ): NativeCursorSample[] {
    if (samples.length === 0) return [];

    const clusters: NativeCursorSample[][] = [];
    let current: NativeCursorSample[] = [samples[0]];

    for (let i = 1; i < samples.length; i++) {
      if (samples[i].t - samples[i - 1].t <= gapSecs) {
        current.push(samples[i]);
      } else {
        clusters.push(current);
        current = [samples[i]];
      }
    }
    clusters.push(current);

    return clusters.map((cluster) =>
      cluster.reduce((best, s) =>
        (s.velocity ?? 0) > (best.velocity ?? 0) ? s : best
      )
    );
  }

  /**
   * Build low-intensity cursor-follow keyframes for periods not already
   * covered by a stronger trigger. Samples the cursor position at regular
   * intervals and adds soft follow frames only in "quiet" windows.
   */
  private _buildFollowKeyframes(
    samples: NativeCursorSample[],
    existingFrames: ZoomKeyframe[]
  ): ZoomKeyframe[] {
    const { followSampleInterval, followScale, zoomInDuration } = this.opts;
    const result: ZoomKeyframe[] = [];

    if (samples.length === 0) return result;

    const COVERAGE_MARGIN = 1.5; // seconds — don't follow within this of a trigger

    // Build a fast lookup of "occupied" time ranges from existing frames
    const occupied: Array<[number, number]> = [];
    for (const f of existingFrames) {
      if (f.source !== "initial" && f.source !== "return" && f.source !== "follow") {
        occupied.push([f.time - COVERAGE_MARGIN, f.time + COVERAGE_MARGIN]);
      }
    }

    const isOccupied = (t: number): boolean =>
      occupied.some(([start, end]) => t >= start && t <= end);

    // Sample at regular intervals
    let lastSampledT = -Infinity;
    for (const s of samples) {
      if (s.t - lastSampledT < followSampleInterval) continue;
      if (isOccupied(s.t)) {
        lastSampledT = s.t;
        continue;
      }

      result.push({
        time: s.t,
        originX: s.x,
        originY: s.y,
        scale: followScale,
        duration: zoomInDuration * 2, // slow, cinematic
        easing: "easeInOut",
        source: "follow",
        label: "Follow",
      });
      lastSampledT = s.t;
    }

    return result;
  }

  /**
   * Sort all keyframes by time and merge overlapping/conflicting entries.
   *
   * Rules:
   * - Two zoom-in frames within 0.3s → keep the one with higher scale
   * - Follow frames are only kept when no stronger frame is nearby
   * - Clamp all times to [0, duration]
   */
  private _sortAndMerge(frames: ZoomKeyframe[], duration: number): ZoomKeyframe[] {
    const sorted = [...frames].sort((a, b) => a.time - b.time);
    const merged: ZoomKeyframe[] = [];
    const MERGE_WINDOW = 0.3;

    // Priority ordering for conflict resolution (higher = wins)
    const priority: Record<ZoomKeyframe["source"], number> = {
      initial: 0,
      return: 1,
      follow: 2,
      motionIntent: 3,
      dwell: 4,
      scroll: 4,
      hover: 5,
      click: 6,
    };

    for (const frame of sorted) {
      const clampedTime = Math.max(0, Math.min(duration, frame.time));
      const f = { ...frame, time: clampedTime };

      if (merged.length > 0) {
        const last = merged[merged.length - 1];
        if (
          Math.abs(last.time - f.time) < MERGE_WINDOW &&
          last.source !== "initial" &&
          f.source !== "initial"
        ) {
          // Keep the higher-priority / higher-scale frame
          const lastPri = priority[last.source] ?? 0;
          const fPri = priority[f.source] ?? 0;
          if (fPri > lastPri || (fPri === lastPri && f.scale > last.scale)) {
            merged[merged.length - 1] = f;
          }
          continue;
        }
      }

      merged.push(f);
    }

    return merged;
  }
}

// ---------------------------------------------------------------------------
// Keyframe replay — evaluate the active zoom state at a given video time
// ---------------------------------------------------------------------------

/**
 * Given a sorted array of ZoomKeyframes and a current video time, return
 * the interpolated zoom state at that moment.
 *
 * This is the same function used by both:
 *   - The editor preview (real-time scrubbing)
 *   - The export renderer (frame-by-frame export)
 *
 * Determinism guarantee: this function is pure and has no side effects.
 */
export function evaluateZoomAtTime(
  keyframes: ZoomKeyframe[],
  videoTime: number
): { scale: number; originX: number; originY: number } {
  if (keyframes.length === 0) return { scale: 1, originX: 50, originY: 50 };

  let beforeIdx = 0;
  for (let i = 0; i < keyframes.length; i++) {
    if (keyframes[i].time <= videoTime) beforeIdx = i;
    else break;
  }
  const afterIdx = beforeIdx + 1;

  const before = keyframes[beforeIdx];

  if (afterIdx >= keyframes.length) {
    return { scale: before.scale, originX: before.originX, originY: before.originY };
  }

  const after = keyframes[afterIdx];
  const span = after.time - before.time;

  if (span <= 0) {
    return { scale: after.scale, originX: after.originX, originY: after.originY };
  }

  const t = (videoTime - before.time) / span;
  const et = applyEasing(t, after.easing);

  return {
    scale: before.scale + (after.scale - before.scale) * et,
    originX: before.originX + (after.originX - before.originX) * et,
    originY: before.originY + (after.originY - before.originY) * et,
  };
}

function applyEasing(t: number, easing: ZoomEasing): number {
  switch (easing) {
    case "easeInOut":
      return t * t * (3 - 2 * t);
    case "easeOut":
      return 1 - (1 - t) * (1 - t);
    case "easeIn":
      return t * t;
    case "linear":
    default:
      return t;
  }
}

// ---------------------------------------------------------------------------
// Convenience factory
// ---------------------------------------------------------------------------

/**
 * Generate zoom keyframes from a dataset with default settings.
 * Use the `ZoomKeyframeGenerator` class directly for custom options.
 */
export function generateZoomKeyframes(
  dataset: CursorDataset,
  opts?: ZoomKeyframeGeneratorOptions
): ZoomKeyframe[] {
  return new ZoomKeyframeGenerator(opts).generate(dataset);
}
