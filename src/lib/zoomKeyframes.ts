/**
 * Zoom Keyframe Generator
 *
 * Derives cinematic zoom keyframes from a CursorDataset.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 *  Algorithm
 * ─────────────────────────────────────────────────────────────────────────────
 *
 *  1. CLICK LOCK        — strong zoom on click events                 (1.85×)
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
import type { ZoomEasing, ZoomKeyframe } from "../../shared/types";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

// Canonical zoom types live in shared/types.ts — re-exported here so existing
// `from "./zoomKeyframes"` imports keep working against a single definition.
export type { ZoomEasing, ZoomKeyframe };

export interface ZoomKeyframeGeneratorOptions {
  /**
   * Scale applied on click zoom.
   * @default 1.85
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
   * @default 2.0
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
   * Whether to enable click zoom.
   * @default true
   */
  enableClick?: boolean;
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
   *
   * Off by default: a permanent ~1.1x follow crops the frame for the entire
   * recording and was the single largest source of keyframes. Event-driven
   * click/hover zoom that returns to 100% is the industry-standard behaviour
   * for screen recording; follow is available as an opt-in flourish.
   * @default false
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
      clickScale: opts.clickScale ?? 1.85,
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
      enableClick: opts.enableClick ?? true,
      enableHover: opts.enableHover ?? true,
      enableMotionIntent: opts.enableMotionIntent ?? true,
      enableFollow: opts.enableFollow ?? false,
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

    for (const click of this.opts.enableClick ? dataset.clicks : []) {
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
          time: span.triggerTime,
          originX: span.centerX,
          originY: span.centerY,
          scale: this.opts.hoverScale,
          duration: zoomInDuration * 1.5,
          easing: "easeOut",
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
        // Suppression compares raw rest times on both sides, so a dwell and the
        // hover covering the same pause actually match and only one survives.
        const alreadyCovered =
          dataset.clicks.some(
            (c) =>
              Math.abs(c.t - dwell.startTime) < 2 &&
              this._dist(c.x, c.y, dwell.centerX, dwell.centerY) < 10
          ) ||
          frames.some(
            (f) =>
              f.source === "hover" &&
              Math.abs(f.time - dwell.triggerTime) < 1.5 &&
              this._dist(f.originX, f.originY, dwell.centerX, dwell.centerY) < 8
          );
        if (alreadyCovered) continue;

        frames.push({
          time: dwell.triggerTime,
          originX: dwell.centerX,
          originY: dwell.centerY,
          scale: this.opts.dwellScale,
          duration: zoomInDuration * 2,
          easing: "easeOut",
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
  ): Array<{
    startTime: number;
    triggerTime: number;
    endTime: number;
    centerX: number;
    centerY: number;
  }> {
    type Span = {
      startTime: number;
      triggerTime: number;
      endTime: number;
      centerX: number;
      centerY: number;
    };
    const spans: Span[] = [];
    let inHover = false;
    let spanStart = 0;
    let xs: number[] = [];
    let ys: number[] = [];

    // A hover is only *known* to have happened once it has lasted
    // `hoverMinSecs`. Keying the zoom to the span start instead made the
    // camera move before the evidence existed — and for a span beginning at
    // t=0 that meant emitting a zoom at t=0, which outranked the full-screen
    // anchor and opened the recording already magnified.
    const minSecs = this.opts.hoverMinSecs;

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
        if (duration >= minSecs) {
          const startTime = samples[spanStart].t;
          spans.push({
            startTime,
            triggerTime: startTime + minSecs,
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
      if (duration >= minSecs) {
        const startTime = samples[spanStart].t;
        spans.push({
          startTime,
          triggerTime: startTime + minSecs,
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
  ): Array<{
    startTime: number;
    triggerTime: number;
    endTime: number;
    centerX: number;
    centerY: number;
  }> {
    const { dwellThresholdSecs, dwellRadiusPct } = this.opts;
    type Dwell = {
      startTime: number;
      triggerTime: number;
      endTime: number;
      centerX: number;
      centerY: number;
    };
    const dwells: Dwell[] = [];

    if (samples.length < 2) return dwells;

    // `startTime` is when the cursor came to rest; `triggerTime` is when the
    // pause was actually *confirmed*. They used to be conflated into one
    // forward-shifted value, which meant (a) a dwell beginning at t=0 emitted a
    // keyframe at t=1.25 out of nowhere, and (b) the hover-suppression check
    // below compared against the shifted time and so never matched its own
    // hover, letting every long pause emit two overlapping zooms.
    //
    // As with the hover fallback, the leading run is skipped: at sample 0 we
    // cannot know when the cursor arrived, so "still since t=0" is not evidence
    // of a deliberate pause.
    let dwellStart = -1;
    let anchorX = samples[0].x;
    let anchorY = samples[0].y;

    const record = (from: number, to: number) => {
      const held = samples[to].t - samples[from].t;
      if (held < dwellThresholdSecs) return;
      dwells.push({
        startTime: samples[from].t,
        triggerTime: samples[from].t + dwellThresholdSecs * 0.5,
        endTime: samples[to].t,
        centerX: anchorX,
        centerY: anchorY,
      });
    };

    for (let i = 1; i < samples.length; i++) {
      const s = samples[i];
      const d = this._dist(s.x, s.y, anchorX, anchorY);

      if (d > dwellRadiusPct) {
        if (dwellStart >= 0) record(dwellStart, i - 1);
        dwellStart = i;
        anchorX = s.x;
        anchorY = s.y;
      }
    }

    if (dwellStart >= 0) record(dwellStart, samples.length - 1);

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

    // Build a fast lookup of "occupied" time ranges from existing frames.
    //
    // `return` frames are included deliberately: a trigger's hold window runs
    // from the trigger to its return, and that is precisely the region where a
    // competing zoom would fight the trigger. Excluding returns let follow
    // frames land inside hold windows and displace them (see _sortAndMerge).
    const occupied: Array<[number, number]> = [];
    for (const f of existingFrames) {
      if (f.source !== "initial" && f.source !== "follow") {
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

    // A return is held back rather than emitted immediately: only once the scan
    // knows no newer trigger lands inside its window can we be sure the camera
    // should actually come back to full screen there.
    let pendingReturn: ZoomKeyframe | null = null;

    for (const frame of sorted) {
      const clampedTime = Math.max(0, Math.min(duration, frame.time));
      const f = { ...frame, time: clampedTime };

      if (f.source === "return") {
        // A later return supersedes an earlier pending one: its trigger has
        // been replaced, so emitting the older return would dip the camera
        // back to 1x mid-sequence (the in->out->in pump).
        pendingReturn = f;
        continue;
      }

      if (
        pendingReturn !== null &&
        f.scale > 1 &&
        f.source !== "follow" &&
        f.time < pendingReturn.time
      ) {
        // A real trigger fired before this return would start, so that
        // earlier zoom's exit is superseded. Dropping the return is what
        // removes the dip; the newer trigger's own return lands later.
        pendingReturn = null;
      }

      if (pendingReturn !== null && f.time >= pendingReturn.time) {
        merged.push(pendingReturn);
        pendingReturn = null;
      }

      if (merged.length > 0) {
        const last = merged[merged.length - 1];
        if (
          Math.abs(last.time - f.time) < MERGE_WINDOW &&
          last.source !== "initial" &&
          f.source !== "initial"
        ) {
          // Only a soft `follow` frame is barred from displacing a settled
          // return. Letting it win on priority is what pinned the camera at
          // followScale and stopped ~60% of zooms ever returning to 1x. A real
          // trigger arriving on the same tick must still be allowed through —
          // its predecessor's return is stale the moment a new push-in starts.
          if (last.source === "return" && f.source === "follow") continue;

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

    if (pendingReturn !== null) merged.push(pendingReturn);

    return this._ensureTerminalRest(merged, duration);
  }

  /**
   * Guarantee the recording comes to rest at full screen.
   *
   * Without this the tail of a video inherits whatever zoom happened to be
   * live when recording stopped — typically a soft `follow` frame — leaving
   * the export permanently cropped and slightly magnified.
   */
  private _ensureTerminalRest(
    merged: ZoomKeyframe[],
    duration: number,
  ): ZoomKeyframe[] {
    const last = merged[merged.length - 1];
    if (!last || last.source === "return" || last.scale <= 1) return merged;

    const zoomOutDuration = this.opts.zoomOutDuration;
    return [
      ...merged,
      {
        time: Math.max(last.time, duration - zoomOutDuration),
        originX: last.originX,
        originY: last.originY,
        scale: 1,
        duration: zoomOutDuration,
        easing: "easeInOut" as const,
        source: "return" as const,
      },
    ];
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
 *
 * Delegates to the canonical implementation in shared/utils/interpolation.ts
 * so there is exactly one evaluator in the codebase.
 */
export { evaluateZoomAtTime } from "../../shared/utils/interpolation";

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

/**
 * The strongest zoom on the lane — what the Camera / Zoom tab shows as
 * "Zoom amount". Null when nothing zooms.
 */
export function getZoomAmount(keyframes: ZoomKeyframe[]): number | null {
  let max = 1;
  for (const k of keyframes) {
    if (Number.isFinite(k.scale) && k.scale > max) max = k.scale;
  }
  return max > 1.001 ? max : null;
}

/**
 * Scale every zoom on the lane so the strongest one becomes `amount`, keeping
 * their timing, focus points and relative strength. Works in log(scale), the
 * space the camera moves in, so a 2× and a 1.4× zoom keep the same proportion
 * of "zoom" between them. Rescaling twice equals rescaling once.
 */
export function rescaleZoomKeyframes(keyframes: ZoomKeyframe[], amount: number): ZoomKeyframe[] {
  const current = getZoomAmount(keyframes);
  if (current === null || !Number.isFinite(amount)) return keyframes;
  const target = Math.max(1.001, amount);
  if (Math.abs(target - current) < 1e-4) return keyframes;
  const factor = Math.log(target) / Math.log(current);
  return keyframes.map((k) =>
    k.scale > 1.0001 ? { ...k, scale: Math.max(1, Math.exp(Math.log(k.scale) * factor)) } : k
  );
}
