/**
 * Zoom Engine — renderer feature
 *
 * Generates zoom keyframes from a cursor dataset.
 * This is the renderer-side entry point for zoom keyframe generation.
 *
 * The actual algorithm is in `src/lib/zoomKeyframes.ts` (existing).
 * This file provides:
 *   - A `useZoomEngine` hook that wraps the generator with React state
 *   - Re-exports the evaluator for use in timeline/preview
 *
 * Algorithm:
 *   1. CLICK LOCK      — strong zoom on click events           (1.65×)
 *   2. HOVER PAUSE     — medium zoom on low-velocity dwell     (1.35×)
 *   3. MOTION INTENT   — anticipatory zoom on direction change (1.20×)
 *   4. CURSOR FOLLOW   — soft continuous follow               (1.10×)
 *   5. SCROLL ZOOM     — mild zoom on scroll bursts           (1.25×)
 *   6. MERGE           — sort, dedup, insert return frames
 */

import { useState, useCallback, useRef } from "react";
import type { CursorDataset, ZoomKeyframe, ZoomSessionOptions } from "../../../../shared/types";
import { evaluateZoomAtTime } from "../../../../shared/utils/interpolation";

// Re-export the evaluator so consumers don't need to know which module owns it
export { evaluateZoomAtTime };

// ---------------------------------------------------------------------------
// Defaults
// ---------------------------------------------------------------------------

const DEFAULT_OPTS: Required<ZoomSessionOptions> = {
  clickScale: 1.65,
  scrollScale: 1.25,
  dwellScale: 1.35,
  hoverScale: 1.35,
  motionIntentScale: 1.2,
  followScale: 1.1,
  clickHoldSecs: 2.0,
  scrollHoldSecs: 1.5,
  hoverMinSecs: 0.35,
  hoverHoldSecs: 0.8,
  dwellThresholdSecs: 2.5,
  dwellRadiusPct: 5,
  zoomInDuration: 0.4,
  zoomOutDuration: 0.6,
  enableDwell: true,
  enableHover: true,
  enableMotionIntent: true,
  enableFollow: true,
  enableScroll: true,
  followSampleInterval: 0.5,
};

// ---------------------------------------------------------------------------
// Core generator (synchronous, pure)
// ---------------------------------------------------------------------------

/**
 * Generate zoom keyframes from a cursor dataset.
 * Deterministic — same dataset + options always produces the same keyframes.
 */
export function generateZoomKeyframes(
  dataset: CursorDataset,
  opts: ZoomSessionOptions = {}
): ZoomKeyframe[] {
  const o = { ...DEFAULT_OPTS, ...opts };
  const frames: ZoomKeyframe[] = [];

  // Initial anchor
  frames.push({ time: 0, originX: 50, originY: 50, scale: 1, duration: 0, easing: "linear", source: "initial" });

  const { zoomInDuration: zi, zoomOutDuration: zo } = o;

  // 1. Click zoom
  for (const click of dataset.clicks) {
    frames.push({ time: click.t, originX: click.x, originY: click.y, scale: o.clickScale, duration: zi, easing: "easeOut", source: "click", label: "Click" });
    frames.push({ time: click.t + o.clickHoldSecs, originX: click.x, originY: click.y, scale: 1, duration: zo, easing: "easeInOut", source: "return" });
  }

  // 2. Scroll zoom
  if (o.enableScroll && dataset.scrolls.length > 0) {
    const bursts = _groupScrollBursts(dataset.scrolls, 0.4);
    for (const b of bursts) {
      frames.push({ time: b.startTime, originX: b.cx, originY: b.cy, scale: o.scrollScale, duration: zi, easing: "easeOut", source: "scroll", label: "Scroll" });
      frames.push({ time: b.endTime + o.scrollHoldSecs, originX: b.cx, originY: b.cy, scale: 1, duration: zo, easing: "easeInOut", source: "return" });
    }
  }

  // 3. Hover zoom (velocity-based)
  if (o.enableHover) {
    const spans = _extractHoverSpans(dataset.samples, o.hoverMinSecs);
    for (const span of spans) {
      const clickNear = dataset.clicks.some((c) => c.t >= span.t0 - 0.5 && c.t <= span.t1 + 0.5 && _dist(c.x, c.y, span.cx, span.cy) < 8);
      if (clickNear) continue;
      frames.push({ time: span.t0, originX: span.cx, originY: span.cy, scale: o.hoverScale, duration: zi * 1.5, easing: "easeInOut", source: "hover", label: "Hover" });
      frames.push({ time: span.t1 + o.hoverHoldSecs, originX: span.cx, originY: span.cy, scale: 1, duration: zo, easing: "easeInOut", source: "return" });
    }
  }

  // 4. Motion intent
  if (o.enableMotionIntent) {
    const intentSamples = dataset.samples.filter((s) => s.motionIntent);
    const clusters = _clusterSamples(intentSamples, 0.4);
    for (const c of clusters) {
      const clickNear = dataset.clicks.some((cl) => Math.abs(cl.t - c.t) < 0.6 && _dist(cl.x, cl.y, c.x, c.y) < 12);
      if (clickNear) continue;
      const label = c.motionIntent === "approach_stop" ? "Approach" : "Direction Change";
      frames.push({ time: c.t, originX: c.x, originY: c.y, scale: o.motionIntentScale, duration: zi, easing: "easeOut", source: "motionIntent", label });
      frames.push({ time: c.t + 1.0, originX: c.x, originY: c.y, scale: 1, duration: zo, easing: "easeInOut", source: "return" });
    }
  }

  // 5. Cursor follow
  if (o.enableFollow && o.followScale > 1.0) {
    const followFrames = _buildFollowFrames(dataset.samples, frames, o.followSampleInterval, o.followScale, zi);
    frames.push(...followFrames);
  }

  return _sortAndMerge(frames, dataset.duration);
}

// ---------------------------------------------------------------------------
// Hook
// ---------------------------------------------------------------------------

export function useZoomEngine() {
  const [keyframes, setKeyframes] = useState<ZoomKeyframe[]>([]);
  const optsRef = useRef<ZoomSessionOptions>({});

  const generate = useCallback((dataset: CursorDataset, opts?: ZoomSessionOptions) => {
    optsRef.current = opts ?? {};
    const kfs = generateZoomKeyframes(dataset, opts);
    setKeyframes(kfs);
    return kfs;
  }, []);

  const regenerate = useCallback((dataset: CursorDataset, opts?: ZoomSessionOptions) => {
    return generate(dataset, { ...optsRef.current, ...opts });
  }, [generate]);

  const evaluate = useCallback(
    (time: number) => evaluateZoomAtTime(keyframes, time),
    [keyframes]
  );

  const reset = useCallback(() => setKeyframes([]), []);

  return { keyframes, generate, regenerate, evaluate, reset };
}

// ---------------------------------------------------------------------------
// Private helpers
// ---------------------------------------------------------------------------

function _dist(x1: number, y1: number, x2: number, y2: number): number {
  return Math.sqrt((x1 - x2) ** 2 + (y1 - y2) ** 2);
}

function _groupScrollBursts(
  scrolls: { t: number; x: number; y: number }[],
  gap: number
): Array<{ startTime: number; endTime: number; cx: number; cy: number }> {
  const bursts: { startTime: number; endTime: number; xs: number[]; ys: number[] }[] = [];
  let cur: (typeof bursts)[0] | null = null;
  for (const s of scrolls) {
    if (!cur || s.t - cur.endTime > gap) {
      cur = { startTime: s.t, endTime: s.t, xs: [s.x], ys: [s.y] };
      bursts.push(cur);
    } else {
      cur.endTime = s.t;
      cur.xs.push(s.x);
      cur.ys.push(s.y);
    }
  }
  return bursts.map((b) => ({
    startTime: b.startTime,
    endTime: b.endTime,
    cx: b.xs.reduce((a, v) => a + v, 0) / b.xs.length,
    cy: b.ys.reduce((a, v) => a + v, 0) / b.ys.length,
  }));
}

function _extractHoverSpans(
  samples: { t: number; x: number; y: number; hover?: boolean }[],
  minSecs: number
): Array<{ t0: number; t1: number; cx: number; cy: number }> {
  const spans: { t0: number; t1: number; cx: number; cy: number }[] = [];
  let inHover = false;
  let start = 0;
  let xs: number[] = [];
  let ys: number[] = [];
  for (let i = 0; i < samples.length; i++) {
    const h = !!samples[i].hover;
    if (h && !inHover) { inHover = true; start = i; xs = [samples[i].x]; ys = [samples[i].y]; }
    else if (h && inHover) { xs.push(samples[i].x); ys.push(samples[i].y); }
    else if (!h && inHover) {
      const dur = samples[i - 1].t - samples[start].t;
      if (dur >= minSecs) spans.push({ t0: samples[start].t, t1: samples[i - 1].t, cx: xs.reduce((a, v) => a + v, 0) / xs.length, cy: ys.reduce((a, v) => a + v, 0) / ys.length });
      inHover = false; xs = []; ys = [];
    }
  }
  if (inHover && xs.length) {
    const dur = samples[samples.length - 1].t - samples[start].t;
    if (dur >= minSecs) spans.push({ t0: samples[start].t, t1: samples[samples.length - 1].t, cx: xs.reduce((a, v) => a + v, 0) / xs.length, cy: ys.reduce((a, v) => a + v, 0) / ys.length });
  }
  return spans;
}

function _clusterSamples(
  samples: { t: number; x: number; y: number; velocity?: number; motionIntent?: string }[],
  gap: number
): typeof samples {
  if (!samples.length) return [];
  const clusters: (typeof samples)[] = [];
  let cur: typeof samples = [samples[0]];
  for (let i = 1; i < samples.length; i++) {
    if (samples[i].t - samples[i - 1].t <= gap) cur.push(samples[i]);
    else { clusters.push(cur); cur = [samples[i]]; }
  }
  clusters.push(cur);
  return clusters.map((c) => c.reduce((best, s) => (s.velocity ?? 0) > (best.velocity ?? 0) ? s : best));
}

function _buildFollowFrames(
  samples: { t: number; x: number; y: number }[],
  existing: ZoomKeyframe[],
  interval: number,
  scale: number,
  zi: number
): ZoomKeyframe[] {
  const MARGIN = 1.5;
  const occupied: [number, number][] = existing
    .filter((f) => f.source !== "initial" && f.source !== "return" && f.source !== "follow")
    .map((f) => [f.time - MARGIN, f.time + MARGIN]);
  const isOccupied = (t: number) => occupied.some(([a, b]) => t >= a && t <= b);
  const result: ZoomKeyframe[] = [];
  let last = -Infinity;
  for (const s of samples) {
    if (s.t - last < interval) continue;
    if (isOccupied(s.t)) { last = s.t; continue; }
    result.push({ time: s.t, originX: s.x, originY: s.y, scale, duration: zi * 2, easing: "easeInOut", source: "follow", label: "Follow" });
    last = s.t;
  }
  return result;
}

function _sortAndMerge(frames: ZoomKeyframe[], duration: number): ZoomKeyframe[] {
  const priority: Record<string, number> = { initial: 0, return: 1, follow: 2, motionIntent: 3, dwell: 4, scroll: 4, hover: 5, click: 6 };
  const sorted = [...frames].sort((a, b) => a.time - b.time);
  const merged: ZoomKeyframe[] = [];
  for (const frame of sorted) {
    const f = { ...frame, time: Math.max(0, Math.min(duration, frame.time)) };
    if (merged.length > 0) {
      const last = merged[merged.length - 1];
      if (Math.abs(last.time - f.time) < 0.3 && last.source !== "initial" && f.source !== "initial") {
        const lp = priority[last.source] ?? 0;
        const fp = priority[f.source] ?? 0;
        if (fp > lp || (fp === lp && f.scale > last.scale)) merged[merged.length - 1] = f;
        continue;
      }
    }
    merged.push(f);
  }
  return merged;
}
