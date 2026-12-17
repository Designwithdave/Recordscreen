/**
 * cursorPreprocessor.ts
 *
 * Post-recording cursor telemetry preprocessing pipeline.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 *  Pipeline stages (run sequentially after recording stops):
 * ─────────────────────────────────────────────────────────────────────────────
 *
 *   Raw NativeCursorSample[]
 *     │
 *     ├─► 1. TIMESTAMP NORMALIZATION  — ensure monotonic t starting at 0
 *     ├─► 2. GAP INTERPOLATION        — fill gaps > threshold with linear interp
 *     ├─► 3. JITTER SMOOTHING         — Gaussian-weighted moving average on x/y
 *     ├─► 4. CLICK EXTRACTION         — re-derive clicks[] and scrolls[] arrays
 *     └─► 5. HOVER DETECTION          — tag samples where cursor is "dwelling"
 *
 *  Output: ProcessedCursorDataset — same shape as CursorDataset v2 but with
 *          an additional `preprocessed: true` flag and stats.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 *  Design principles:
 * ─────────────────────────────────────────────────────────────────────────────
 *
 *  - Pure functions — no side effects, no I/O, no React
 *  - Same output drives both preview and export (determinism)
 *  - All coordinate maths in [0–100] % space (DPI-agnostic)
 *  - Timestamps in seconds from recording start (monotonic)
 */

import type { CursorDataset, NativeCursorSample } from "./nativeBridge";

// ─────────────────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────────────────

export interface PreprocessorOptions {
  /**
   * Maximum gap between samples (seconds) before interpolation kicks in.
   * Gaps larger than this are filled with synthesised linear-interpolated samples.
   * @default 0.1
   */
  maxGapSecs?: number;

  /**
   * Gaussian smoothing window radius (number of samples each side).
   * Larger = smoother but more lag. 0 = no smoothing.
   * @default 4
   */
  smoothRadius?: number;

  /**
   * Smoothing sigma (standard deviation). Controls Gaussian bell-curve width.
   * @default 2.5
   */
  smoothSigma?: number;

  /**
   * Radius (% units) within which the cursor is considered "hovering".
   * @default 3
   */
  hoverRadiusPct?: number;

  /**
   * Minimum dwell time (seconds) to be tagged as a hover event.
   * @default 0.4
   */
  hoverDwellSecs?: number;

  /**
   * Speed threshold below which cursor is considered in a hover state (%/sec).
   * @default 8
   */
  hoverVelocityThreshold?: number;

  /**
   * Minimum continuous low-velocity duration (seconds) to tag as hover.
   * @default 0.35
   */
  hoverMinLowVelSecs?: number;

  /**
   * Minimum speed (%/sec) to consider a motion segment "fast".
   * Used for direction-change and approach-stop detection.
   * @default 25
   */
  motionFastThreshold?: number;

  /**
   * Cosine-similarity threshold below which a direction reversal is flagged.
   * Range [-1, 1]. Lower = only extreme reversals. Higher = more sensitive.
   * @default -0.4
   */
  directionChangeThreshold?: number;
}

export interface PreprocessingStats {
  rawSamples: number;
  outputSamples: number;
  gapsInterpolated: number;
  clicksFound: number;
  scrollsFound: number;
  hoverEvents: number;
  motionIntentEvents: number;
  durationSecs: number;
}

/** CursorDataset extended with preprocessing metadata */
export interface ProcessedCursorDataset extends CursorDataset {
  /** True after preprocessing has run */
  preprocessed: true;
  /** Stats from the preprocessing pass */
  preprocessStats: PreprocessingStats;
}

// ─────────────────────────────────────────────────────────────────────────────
// Stage 1 — Timestamp normalisation
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Ensure samples are sorted and timestamps are monotonically increasing.
 * Removes exact-duplicate timestamps.
 *
 * Samples are already on the video's timeline (t = seconds since the video
 * started). The first sample is often NOT at 0 — the tracker logs nothing
 * while the mouse sits still — so its time must be kept: subtracting it
 * pulled every click, zoom and cursor position early by however long the
 * mouse rested at the start (2.1 s on a real recording). Only timestamps
 * that are clearly not on the video timeline (negative, or past the end) are
 * rebased to start at 0.
 *
 * Exported for tests.
 */
export function normalizeTimestamps(samples: NativeCursorSample[], duration?: number): NativeCursorSample[] {
  if (samples.length === 0) return [];

  const sorted = [...samples].sort((a, b) => a.t - b.t);
  const first = sorted[0].t;
  const onVideoTimeline =
    first >= 0 && (!Number.isFinite(duration) || duration! <= 0 || first <= duration!);
  const t0 = onVideoTimeline ? 0 : first;

  const result: NativeCursorSample[] = [];
  let prevT = -1;

  for (const s of sorted) {
    const t = s.t - t0;
    if (t <= prevT) continue; // drop duplicates / non-monotonic
    result.push({ ...s, t });
    prevT = t;
  }

  return result;
}

// ─────────────────────────────────────────────────────────────────────────────
// Stage 2 — Gap interpolation
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Longest gap we will synthesize samples across, in seconds.
 *
 * Beyond this the cursor genuinely wasn't tracked — the app was occluded, the
 * machine slept, or the recorder hitched. Interpolating anyway invents a
 * straight-line glide, and because velocity is distance-over-time that glide
 * reads as *slow* motion: a 30s stall becomes half a minute of fabricated
 * hover, feeding dwell detection, follow keyframes and the rendered cursor
 * overlay. Leaving the gap intact instead yields a large dt, which downstream
 * reads as high velocity and correctly suppresses the trigger.
 */
const MAX_FILL_GAP_SECS = 0.5;

/**
 * Fill gaps larger than `maxGapSecs` with linearly interpolated synthetic
 * samples at ~60fps. This prevents the cursor from "teleporting" across gaps
 * when the recorder was paused or had high-latency IPC.
 *
 * Gaps beyond MAX_FILL_GAP_SECS are left unfilled by design — see above.
 */
function interpolateGaps(
  samples: NativeCursorSample[],
  maxGapSecs: number
): { samples: NativeCursorSample[]; gapsInterpolated: number } {
  if (samples.length < 2) return { samples, gapsInterpolated: 0 };

  const TARGET_INTERVAL = 1 / 60; // 60fps
  const result: NativeCursorSample[] = [samples[0]];
  let gapsInterpolated = 0;

  for (let i = 1; i < samples.length; i++) {
    const prev = samples[i - 1];
    const curr = samples[i];
    const gap = curr.t - prev.t;

    if (gap > maxGapSecs && gap <= MAX_FILL_GAP_SECS) {
      // Fill gap with synthetic linear samples
      const steps = Math.round(gap / TARGET_INTERVAL);
      for (let step = 1; step < steps; step++) {
        const alpha = step / steps;
        result.push({
          t: prev.t + gap * alpha,
          x: prev.x + (curr.x - prev.x) * alpha,
          y: prev.y + (curr.y - prev.y) * alpha,
        });
      }
      gapsInterpolated++;
    }

    result.push(curr);
  }

  return { samples: result, gapsInterpolated };
}

// ─────────────────────────────────────────────────────────────────────────────
// Stage 3 — Gaussian smoothing
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Apply a Gaussian-weighted moving average to cursor x/y positions.
 * Click events are NOT smoothed (they must stay at exact coordinates).
 * Timestamps are NOT modified.
 */
function gaussianSmooth(
  samples: NativeCursorSample[],
  radius: number,
  sigma: number
): NativeCursorSample[] {
  if (radius <= 0 || samples.length < 3) return samples;

  // Pre-compute Gaussian weights
  const weights: number[] = [];
  for (let d = -radius; d <= radius; d++) {
    weights.push(Math.exp(-(d * d) / (2 * sigma * sigma)));
  }
  const weightSum = weights.reduce((a, w) => a + w, 0);
  const normWeights = weights.map((w) => w / weightSum);

  return samples.map((s, i) => {
    // Don't smooth click events — preserve exact positions
    if (s.click) return s;

    let sx = 0;
    let sy = 0;

    for (let d = -radius; d <= radius; d++) {
      const idx = Math.max(0, Math.min(samples.length - 1, i + d));
      const w = normWeights[d + radius];
      sx += samples[idx].x * w;
      sy += samples[idx].y * w;
    }

    return { ...s, x: sx, y: sy };
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// Stage 4 — Click & scroll extraction
// ─────────────────────────────────────────────────────────────────────────────

function extractEvents(samples: NativeCursorSample[]): {
  clicks: NativeCursorSample[];
  scrolls: NativeCursorSample[];
} {
  return {
    clicks: samples.filter((s) => s.click),
    scrolls: samples.filter((s) => s.scroll),
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Stage 5 — Velocity & acceleration computation
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Compute per-sample velocity (%/sec) and acceleration (%/sec²).
 * Uses central differences for interior samples, forward/backward at boundaries.
 */
function computeKinematics(samples: NativeCursorSample[]): NativeCursorSample[] {
  if (samples.length < 2) return samples.map((s) => ({ ...s, velocity: 0, acceleration: 0 }));

  const result: (NativeCursorSample & { velocity: number; acceleration: number })[] = [];

  for (let i = 0; i < samples.length; i++) {
    let dx: number;
    let dt: number;

    if (i === 0) {
      dx = Math.sqrt(
        (samples[1].x - samples[0].x) ** 2 + (samples[1].y - samples[0].y) ** 2
      );
      dt = Math.max(samples[1].t - samples[0].t, 1e-6);
    } else if (i === samples.length - 1) {
      dx = Math.sqrt(
        (samples[i].x - samples[i - 1].x) ** 2 + (samples[i].y - samples[i - 1].y) ** 2
      );
      dt = Math.max(samples[i].t - samples[i - 1].t, 1e-6);
    } else {
      // Central difference
      dx = Math.sqrt(
        (samples[i + 1].x - samples[i - 1].x) ** 2 +
          (samples[i + 1].y - samples[i - 1].y) ** 2
      );
      dt = Math.max(samples[i + 1].t - samples[i - 1].t, 1e-6);
    }

    result.push({ ...samples[i], velocity: dx / dt, acceleration: 0 });
  }

  // Acceleration = derivative of velocity
  for (let i = 0; i < result.length; i++) {
    let dv: number;
    let dt: number;

    if (i === 0) {
      dv = result[1].velocity - result[0].velocity;
      dt = Math.max(result[1].t - result[0].t, 1e-6);
    } else if (i === result.length - 1) {
      dv = result[i].velocity - result[i - 1].velocity;
      dt = Math.max(result[i].t - result[i - 1].t, 1e-6);
    } else {
      dv = result[i + 1].velocity - result[i - 1].velocity;
      dt = Math.max(result[i + 1].t - result[i - 1].t, 1e-6);
    }

    result[i].acceleration = dv / dt;
  }

  return result;
}

// ─────────────────────────────────────────────────────────────────────────────
// Stage 6 — Hover detection (velocity-based)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Tag samples where the cursor is in a "hover" state.
 *
 * A hover is any continuous span where:
 *   velocity < hoverVelocityThreshold  AND  span >= hoverMinLowVelSecs
 *
 * Also preserves the legacy dwell-radius logic as a secondary pass so that
 * hover detection works even when velocity data is absent (e.g., very sparse
 * samples where kinematics are unreliable).
 */
function detectHovers(
  samples: NativeCursorSample[],
  hoverRadiusPct: number,
  hoverDwellSecs: number,
  hoverVelocityThreshold: number,
  hoverMinLowVelSecs: number
): { samples: NativeCursorSample[]; hoverEvents: number } {
  const result = samples.map((s) => ({ ...s }));
  let hoverEvents = 0;

  if (samples.length < 2) return { samples: result, hoverEvents };

  // ── Pass A: velocity-based hover ──────────────────────────────────────────
  let spanStart = 0;
  for (let i = 1; i <= samples.length; i++) {
    const inLowVel =
      i < samples.length && (samples[i].velocity ?? Infinity) < hoverVelocityThreshold;

    if (!inLowVel) {
      const spanDuration = samples[Math.min(i, samples.length - 1)].t - samples[spanStart].t;
      if (spanDuration >= hoverMinLowVelSecs) {
        for (let j = spanStart; j < i; j++) {
          (result[j] as NativeCursorSample & { hover?: boolean }).hover = true;
        }
        hoverEvents++;
      }
      spanStart = i;
    }
  }

  // ── Pass B: dwell-radius fallback ─────────────────────────────────────────
  //
  // The leading segment starts at sample 0, where we have no evidence of *when*
  // the cursor arrived at that position — the recording may simply have begun
  // while it was already resting there. Treating that as a pause produced a
  // hover keyframe at t=0 that beat the generator's full-screen anchor and
  // opened every recording already zoomed. Pass A still covers the real case
  // (velocity is well-defined from sample 0); this fallback exists only for
  // when velocity is not usable.
  let dwellStart = -1;
  let anchorX = samples[0].x;
  let anchorY = samples[0].y;

  for (let i = 1; i < samples.length; i++) {
    const s = samples[i];
    const dist = Math.sqrt((s.x - anchorX) ** 2 + (s.y - anchorY) ** 2);

    if (dist > hoverRadiusPct) {
      if (dwellStart >= 0) {
        const held = samples[i - 1].t - samples[dwellStart].t;
        if (held >= hoverDwellSecs) {
          for (let j = dwellStart; j < i; j++) {
            (result[j] as NativeCursorSample & { hover?: boolean }).hover = true;
          }
          hoverEvents++;
        }
      }
      dwellStart = i;
      anchorX = s.x;
      anchorY = s.y;
    }
  }

  // Final segment for dwell fallback
  if (dwellStart >= 0) {
    const held = samples[samples.length - 1].t - samples[dwellStart].t;
    if (held >= hoverDwellSecs) {
      for (let j = dwellStart; j < samples.length; j++) {
        (result[j] as NativeCursorSample & { hover?: boolean }).hover = true;
      }
      hoverEvents++;
    }
  }

  return { samples: result, hoverEvents };
}

// ─────────────────────────────────────────────────────────────────────────────
// Stage 7 — Motion intent detection
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Detect intentional cursor motion patterns:
 *
 *  "direction_change" — rapid high-speed reversal of direction
 *     → cursor was moving fast, sharply changed vector (cos < threshold)
 *
 *  "approach_stop"    — fast approach followed by sudden stillness
 *     → velocity was high then drops very sharply to near-zero in < 2 frames
 *
 * Both are strong signals that the user is targeting a UI element.
 */
function detectMotionIntent(
  samples: NativeCursorSample[],
  motionFastThreshold: number,
  directionChangeThreshold: number
): { samples: NativeCursorSample[]; motionIntentEvents: number } {
  const result = samples.map((s) => ({ ...s }));
  let motionIntentEvents = 0;

  if (samples.length < 3) return { samples: result, motionIntentEvents };

  // Minimum velocity to consider a stop "from motion"
  const approachStopDropRatio = 0.25; // velocity must drop to <25% of previous

  for (let i = 1; i < samples.length - 1; i++) {
    const prev = samples[i - 1];
    const curr = samples[i];
    const next = samples[i + 1];

    const velPrev = curr.velocity ?? 0;
    const velNext = next.velocity ?? 0;

    // ── Direction change ─────────────────────────────────────────────────────
    if (velPrev >= motionFastThreshold) {
      const dxPrev = curr.x - prev.x;
      const dyPrev = curr.y - prev.y;
      const dxNext = next.x - curr.x;
      const dyNext = next.y - curr.y;

      const lenPrev = Math.sqrt(dxPrev ** 2 + dyPrev ** 2);
      const lenNext = Math.sqrt(dxNext ** 2 + dyNext ** 2);

      if (lenPrev > 0.01 && lenNext > 0.01) {
        const cosTheta =
          (dxPrev * dxNext + dyPrev * dyNext) / (lenPrev * lenNext);

        if (cosTheta < directionChangeThreshold) {
          (result[i] as NativeCursorSample & { motionIntent?: string }).motionIntent =
            "direction_change";
          motionIntentEvents++;
          continue; // don't double-tag
        }
      }
    }

    // ── Approach + stop ──────────────────────────────────────────────────────
    if (
      velPrev >= motionFastThreshold &&
      velNext < velPrev * approachStopDropRatio
    ) {
      (result[i] as NativeCursorSample & { motionIntent?: string }).motionIntent =
        "approach_stop";
      motionIntentEvents++;
    }
  }

  return { samples: result, motionIntentEvents };
}

// ─────────────────────────────────────────────────────────────────────────────
// Main preprocessor
// ─────────────────────────────────────────────────────────────────────────────

const DEFAULT_OPTIONS: Required<PreprocessorOptions> = {
  maxGapSecs: 0.1,
  smoothRadius: 4,
  smoothSigma: 2.5,
  hoverRadiusPct: 3,
  hoverDwellSecs: 0.4,
  hoverVelocityThreshold: 8,
  hoverMinLowVelSecs: 0.35,
  motionFastThreshold: 25,
  directionChangeThreshold: -0.4,
};

/**
 * Run the full preprocessing pipeline on a raw CursorDataset.
 *
 * Returns a ProcessedCursorDataset that is ready for:
 *  - CursorDatasetAccessor consumption (preview)
 *  - ZoomKeyframeGenerator input (keyframe generation)
 *  - Export renderer (deterministic replay)
 *
 * @pure — no side effects. Safe to call multiple times.
 */
export function preprocessCursorDataset(
  dataset: CursorDataset,
  opts: PreprocessorOptions = {}
): ProcessedCursorDataset {
  const options: Required<PreprocessorOptions> = { ...DEFAULT_OPTIONS, ...opts };

  const rawSamples = dataset.samples.length;

  // Stage 1: Normalize timestamps
  const normalised = normalizeTimestamps(dataset.samples, dataset.duration);

  // Stage 2: Gap interpolation
  const { samples: gapFilled, gapsInterpolated } = interpolateGaps(
    normalised,
    options.maxGapSecs
  );

  // Stage 3: Gaussian smoothing
  const smoothed = gaussianSmooth(gapFilled, options.smoothRadius, options.smoothSigma);

  // Stage 4: Extract click/scroll events
  const { clicks, scrolls } = extractEvents(smoothed);

  // Stage 5: Velocity & acceleration computation
  const withKinematics = computeKinematics(smoothed);

  // Stage 6: Hover detection (velocity-based + dwell-radius fallback)
  const { samples: withHovers, hoverEvents } = detectHovers(
    withKinematics,
    options.hoverRadiusPct,
    options.hoverDwellSecs,
    options.hoverVelocityThreshold,
    options.hoverMinLowVelSecs
  );

  // Stage 7: Motion intent detection
  const { samples: withIntent, motionIntentEvents } = detectMotionIntent(
    withHovers,
    options.motionFastThreshold,
    options.directionChangeThreshold
  );

  const outputSamples = withIntent.length;

  // Preserve the recording's declared duration even when the cursor stops
  // moving before the video/audio track ends.
  const duration = Math.max(
    Number.isFinite(dataset.duration) && dataset.duration > 0
      ? dataset.duration
      : 0,
    withIntent.length > 0
      ? withIntent[withIntent.length - 1].t
      : 0
  );

  const stats: PreprocessingStats = {
    rawSamples,
    outputSamples,
    gapsInterpolated,
    clicksFound: clicks.length,
    scrollsFound: scrolls.length,
    hoverEvents,
    motionIntentEvents,
    durationSecs: duration,
  };

  return {
    ...dataset,
    duration,
    samples: withIntent,
    clicks,
    scrolls,
    preprocessed: true,
    preprocessStats: stats,
  };
}

/**
 * Type guard — check if a dataset has been preprocessed.
 */
export function isPreprocessed(d: CursorDataset): d is ProcessedCursorDataset {
  return (d as ProcessedCursorDataset).preprocessed === true;
}
