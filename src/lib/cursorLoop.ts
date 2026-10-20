/**
 * Seamless Cursor Loop Telemetry
 *
 * A screen recording only reads as a "loop" if the cursor ends up where it
 * started — otherwise the restart is a visible jump cut, and the whole clip
 * stops looking like one continuous take.
 *
 * Raw telemetry never satisfies that: the cursor ends wherever the user last
 * moved it. This module appends a three-part tail that walks the cursor home:
 *
 *   1. FREEZE   — hold the final position, so the pointer reads as "come to
 *                 rest" instead of instantly reversing.
 *   2. RETURN   — glide back to the first sample's position along a smoothstep
 *                 path. Smoothstep (ease-in-out) has zero velocity at *both*
 *                 ends, which is what keeps the freeze→return and
 *                 return→settle transitions free of any visible jerk.
 *   3. SETTLE   — hold the start position so the loop restart is stable.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 *  Timebase
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * The tuning constants below are in **milliseconds** because that is the unit
 * they are authored in. Telemetry samples use **seconds** (`NativeCursorSample.t`
 * is seconds from recording start, matching cursor.json), so the tail is
 * converted on the way in and out. Positions are percentages [0–100] of the
 * capture region, unchanged.
 *
 * @see ./nativeBridge for the sample/dataset contract
 * @see ./cursorDataset for the persisted cursor.json shape
 */

import type { CursorDataset, NativeCursorSample } from "./nativeBridge";

/** How long the cursor rests at its final position before returning. */
export const FREEZE_DURATION_MS = 670;

/** Interpolation steps used to author the return glide. */
export const RETURN_STEPS = 20;

/** How long the cursor rests at the start position before the loop repeats. */
export const SETTLE_DURATION_MS = 120;

/**
 * Shortest return glide we will author.
 *
 * Below roughly this, the cursor appears to snap rather than travel, which
 * defeats the purpose — so a loop budget too small to fit it is reported as
 * infeasible instead of being silently compressed into a pop.
 */
const MIN_RETURN_DURATION_MS = 140;

/**
 * Longest return glide.
 *
 * The return absorbs whatever slack is left in the loop budget. Without a cap,
 * asking for a 60-second loop produces a cursor drifting backwards for 50
 * seconds, which looks broken rather than deliberate.
 */
const MAX_RETURN_DURATION_MS = 2500;

/** Smallest loop budget worth building a tail for at all. */
export const MIN_LOOP_TAIL_MS =
  FREEZE_DURATION_MS + MIN_RETURN_DURATION_MS + SETTLE_DURATION_MS;

/** Resolved timing for a loop tail, in milliseconds. */
export interface LoopTailPlan {
  freezeMs: number;
  returnMs: number;
  settleMs: number;
  /** False when the requested budget cannot fit a presentable tail. */
  feasible: boolean;
}

/**
 * Fit the freeze/return/settle timings into a loop budget.
 *
 * The freeze and settle keep their authored durations and the **return absorbs
 * all remaining slack**, so a comfortable budget produces a leisurely glide and
 * a tight one produces a brisk one, without either changing the tail's shape.
 *
 * @param sourceEndMs  End of the source telemetry, in ms
 * @param loopDurationMs Desired total loop length, in ms
 */
export function computeLoopTailPlan(
  sourceEndMs: number,
  loopDurationMs: number
): LoopTailPlan {
  const budgetMs = loopDurationMs - sourceEndMs;

  if (!Number.isFinite(budgetMs) || budgetMs < MIN_LOOP_TAIL_MS) {
    return { freezeMs: 0, returnMs: 0, settleMs: 0, feasible: false };
  }

  const returnMs = Math.min(
    MAX_RETURN_DURATION_MS,
    budgetMs - FREEZE_DURATION_MS - SETTLE_DURATION_MS
  );

  return {
    freezeMs: FREEZE_DURATION_MS,
    returnMs,
    settleMs: SETTLE_DURATION_MS,
    feasible: true,
  };
}

/**
 * Append a freeze → return → settle tail so `samples` can loop seamlessly.
 *
 * Pure: the input array is never mutated, and samples the caller passed in are
 * shared by reference (they are treated as immutable, which is how every other
 * telemetry consumer in this codebase treats them).
 *
 * Returns the source samples unchanged when no tail can be authored — an empty
 * array, a single sample, or a budget too small to fit `MIN_LOOP_TAIL_MS`.
 * Callers that need to know which happened can compare lengths or read
 * `computeLoopTailPlan` directly.
 *
 * @param samples        Source telemetry, any order
 * @param loopDurationMs Desired total loop length in ms; the tail is fitted to
 *                        whatever remains after the last sample
 */
export function buildLoopedCursorTelemetry(
  samples: NativeCursorSample[],
  loopDurationMs: number
): NativeCursorSample[] {
  if (samples.length === 0) return [];

  // Defensive copy in ascending time order: callers may hand us a dataset that
  // was partially preprocessed, and the tail math assumes monotonic input.
  const source = [...samples].sort((a, b) => a.t - b.t);
  const first = source[0];
  const last = source[source.length - 1];

  const plan = computeLoopTailPlan(last.t * 1000, loopDurationMs);
  if (!plan.feasible) return source;

  const freezeEndMs = last.t * 1000 + plan.freezeMs;
  const returnEndMs = freezeEndMs + plan.returnMs;
  const settleEndMs = returnEndMs + plan.settleMs;

  const tail: NativeCursorSample[] = [];

  // Carry the cursor type across the tail so a themed cursor does not snap back
  // to the system arrow for the duration of the loop.
  const cursorType = first.cursorType ?? last.cursorType;

  const push = (tMs: number, x: number, y: number) => {
    const sample: NativeCursorSample = { t: tMs / 1000, x, y };
    if (cursorType) sample.cursorType = cursorType;
    tail.push(sample);
  };

  // 1. Freeze — one sample at the end of the hold. A single sample is enough:
  //    interpolation between it and the first return point is a straight line
  //    between two identical positions, i.e. a perfect freeze, and it keeps the
  //    tail from bloating the dataset with redundant points.
  push(freezeEndMs, last.x, last.y);

  // 2. Return — glide home along a smoothstep path. Step i is emitted for
  //    i = 1..RETURN_STEPS; i = 0 would duplicate the freeze sample.
  for (let i = 1; i <= RETURN_STEPS; i++) {
    const u = i / RETURN_STEPS;
    const eased = u * u * (3 - 2 * u); // smoothstep: zero velocity at both ends
    push(
      freezeEndMs + plan.returnMs * u,
      last.x + (first.x - last.x) * eased,
      last.y + (first.y - last.y) * eased
    );
  }

  // 3. Settle — rest on the start position so the loop restart is stationary.
  push(settleEndMs, first.x, first.y);

  return [...source, ...tail];
}

export interface LoopedDatasetResult {
  dataset: CursorDataset;
  /** False when no tail could be authored and the dataset passed through as-is. */
  seamless: boolean;
}

/**
 * Build a complete loopable dataset from a recorded one.
 *
 * Returns the dataset unchanged (with `seamless: false`) when the source is
 * empty or the requested loop duration leaves no room for a tail. The returned
 * dataset's `duration` is the real end of the telemetry, so a renderer sizing a
 * loop from it stays correct either way.
 */
export function buildLoopedCursorDataset(
  dataset: CursorDataset,
  loopDurationSec: number
): LoopedDatasetResult {
  const looped = buildLoopedCursorTelemetry(dataset.samples, loopDurationSec * 1000);
  const last = looped[looped.length - 1];

  return {
    dataset: {
      ...dataset,
      duration: last ? last.t : dataset.duration,
      samples: looped,
      // Clicks and scrolls are re-derived from the new samples: the authored
      // tail never emits them, so carrying the old arrays over would leave
      // click times pointing past the end of the loop.
      clicks: looped.filter((s) => s.click),
      scrolls: looped.filter((s) => s.scroll),
    },
    seamless: looped.length !== dataset.samples.length,
  };
}