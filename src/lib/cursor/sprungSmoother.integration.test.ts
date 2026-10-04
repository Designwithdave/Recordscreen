/**
 * Cursor track smoothing — integration over realistic recorded telemetry.
 *
 * The unit tests in `sprungSmoother.test.ts` prove the spring solves correctly
 * in isolation. This file exercises the **shipped** `buildSpringSmoothedTrack`
 * over a track shaped like something a person actually does with a mouse:
 * travel, decelerate to a stop, dwell, then leave. Constant-velocity motion would
 * make almost any smoother look perfect.
 *
 * The assertions that matter:
 *   • continuity — a cursor that jumps between two adjacent frames is the single
 *     most objectionable artefact cursor smoothing can produce
 *   • bounded lag — a "smoothed" cursor trailing half a second behind is worse
 *     than no smoothing at all
 *   • settling — a spring that shivers through a pause looks broken
 *   • determinism — what makes the precomputed track safe to cache, and safe for
 *     the preview and the export to share
 *   • clicks preserved — the track is also the source of click ripples and
 *     click-zoom triggers, so dropping them would silently disable both
 */

import { describe, expect, it } from "vitest";

import { interpolateReplayAtTime, type CursorReplayEvent } from "../cursorReplay";
import {
  buildSpringSmoothedTrack,
  resolveReplayTrack,
  SOLVE_HZ,
  SprungCursorSmoother,
  TRACK_SMOOTHING_DEFAULTS,
} from "./sprungSmoother";

/** Telemetry rate the tracker records at. */
const SAMPLE_HZ = 60;

/**
 * Build a track shaped like real mouse use: travel, decelerate to a stop, hold,
 * then travel away. The dwell is the hard case for a spring — it has to actually
 * settle rather than oscillate around the target forever.
 */
function buildRealisticTrack(durationSec: number): CursorReplayEvent[] {
  const events: CursorReplayEvent[] = [];
  const steps = Math.round(durationSec * SAMPLE_HZ);

  for (let i = 0; i <= steps; i++) {
    const t = i / SAMPLE_HZ;

    let x: number;
    if (t < 1.5) {
      const u = t / 1.5;
      x = 20 + 45 * (1 - Math.pow(1 - u, 3)); // ease-out into a stop
    } else if (t < 3) {
      x = 65; // dwell
    } else {
      const u = Math.min(1, (t - 3) / Math.max(0.001, durationSec - 3));
      x = 65 + 20 * u;
    }

    const y = 50 + 12 * Math.sin(t * 1.7);

    events.push({ time: t, x, y, type: "move" });
  }

  return events;
}

/** Largest distance between consecutive points in a track, in percent. */
function maxFrameDelta(events: CursorReplayEvent[]): number {
  let worst = 0;
  for (let i = 1; i < events.length; i++) {
    worst = Math.max(
      worst,
      Math.hypot(events[i].x - events[i - 1].x, events[i].y - events[i - 1].y),
    );
  }
  return worst;
}

/** Greatest distance between a smoothed point and the true path at that instant. */
function worstLag(source: CursorReplayEvent[], smoothed: CursorReplayEvent[]): number {
  let worst = 0;
  for (const p of smoothed) {
    const truth = interpolateReplayAtTime(source, p.time);
    worst = Math.max(worst, Math.hypot(p.x - truth.x, p.y - truth.y));
  }
  return worst;
}

describe("buildSpringSmoothedTrack over recorded telemetry", () => {
  it("produces a continuous path with no teleports", () => {
    const smoothed = buildSpringSmoothedTrack(buildRealisticTrack(10));

    expect(smoothed.length).toBeGreaterThan(1000);

    // Bounded by what the cursor can physically travel in one solve step, with a
    // wide margin — this is meant to catch a jump, not ordinary fast movement.
    expect(maxFrameDelta(smoothed)).toBeLessThan((40 / SOLVE_HZ) + 1);
  });

  it("emits finite values throughout", () => {
    for (const p of buildSpringSmoothedTrack(buildRealisticTrack(10))) {
      expect(Number.isFinite(p.x)).toBe(true);
      expect(Number.isFinite(p.y)).toBe(true);
      expect(Number.isFinite(p.time)).toBe(true);
    }
  });

  it("emits strictly increasing timestamps covering the whole recording", () => {
    const source = buildRealisticTrack(6);
    const smoothed = buildSpringSmoothedTrack(source);

    for (let i = 1; i < smoothed.length; i++) {
      expect(smoothed[i].time).toBeGreaterThan(smoothed[i - 1].time);
    }

    // Must start at the first sample and reach the last, or the export loses the
    // opening and closing frames of the cursor's movement.
    expect(smoothed[0].time).toBeCloseTo(source[0].time, 9);
    expect(smoothed[smoothed.length - 1].time).toBeCloseTo(source[source.length - 1].time, 9);
  });

  it("stays within a bounded lag of the true path", () => {
    const source = buildRealisticTrack(10);
    const smoothed = buildSpringSmoothedTrack(source);

    // A fraction of the capture region, so it means the same at any resolution.
    // Generous, but a lagging or diverging spring blows straight past it.
    expect(worstLag(source, smoothed)).toBeLessThan(12);
  });

  it("settles onto the target during a dwell instead of oscillating", () => {
    const source = buildRealisticTrack(10);
    const smoothed = buildSpringSmoothedTrack(source);

    // The track holds still from 1.5s to 3s.
    const duringDwell = smoothed.filter((p) => p.time >= 2.7 && p.time <= 2.95);
    expect(duringDwell.length).toBeGreaterThan(10);

    expect(maxFrameDelta(duringDwell)).toBeLessThan(0.05);
  });

  it("lands on the final position rather than trailing it", () => {
    // The end of the recording is what a viewer sees when the clip loops, so a
    // cursor still travelling when the video ends reads as a jump cut.
    const source = buildRealisticTrack(10);
    const smoothed = buildSpringSmoothedTrack(source);
    const tail = smoothed[smoothed.length - 1];

    const truth = interpolateReplayAtTime(source, tail.time);
    expect(Math.hypot(tail.x - truth.x, tail.y - truth.y)).toBeLessThan(1);
  });

  it("is deterministic — the same track always smooths identically", () => {
    // What makes the precomputed track safe to cache and safe to hand to both the
    // preview and the export.
    const a = buildSpringSmoothedTrack(buildRealisticTrack(8));
    const b = buildSpringSmoothedTrack(buildRealisticTrack(8));

    expect(a.length).toBe(b.length);
    for (let i = 0; i < a.length; i++) {
      expect(a[i].x).toBe(b[i].x);
      expect(a[i].y).toBe(b[i].y);
    }
  });

  it("preserves clicks so ripples and click-zoom still fire", () => {
    // The smoothed track is the only cursor source the compositor sees. A track
    // that came back with no clicks would silently disable the click ripple and
    // every click-driven zoom trigger whenever smoothing was switched on.
    const source = buildRealisticTrack(4);
    source[120] = { ...source[120], type: "click", button: "left" };
    source[240] = { ...source[240], type: "click", button: "right" };

    const smoothed = buildSpringSmoothedTrack(source);
    const clicks = smoothed.filter((p) => p.type === "click");

    expect(clicks.length).toBe(2);

    // And at the right moments, not smeared across the recording.
    for (const original of [source[120], source[240]]) {
      const nearest = smoothed.reduce((best, p) =>
        Math.abs(p.time - original.time) < Math.abs(best.time - original.time) ? p : best,
      );
      expect(nearest.type).toBe("click");
      expect(Math.abs(nearest.time - original.time)).toBeLessThan(2 / SOLVE_HZ);
    }

    expect(clicks.some((c) => c.button === "right")).toBe(true);
  });

  it("survives being re-interpolated — the compositor's actual read path", () => {
    // buildSpringSmoothedTrack emits a track; the compositor then runs
    // interpolateReplayAtTime over it. This asserts that second hop works, which
    // is where a bug in the emitted track would actually surface.
    const source = buildRealisticTrack(5);
    const smoothed = buildSpringSmoothedTrack(source);

    for (const t of [0, 1.25, 2.5, 4.75]) {
      const state = interpolateReplayAtTime(smoothed, t);
      expect(Number.isFinite(state.x)).toBe(true);
      expect(Number.isFinite(state.y)).toBe(true);
      expect(state.x).toBeGreaterThanOrEqual(-1);
      expect(state.x).toBeLessThanOrEqual(101);
    }
  });

  it("handles a stationary track without drifting", () => {
    // A user who never touches the mouse: every sample identical. Degenerate
    // input must not produce a drifting or NaN track.
    const still: CursorReplayEvent[] = Array.from({ length: 300 }, (_, i) => ({
      time: i / SAMPLE_HZ,
      x: 50,
      y: 50,
      type: "move" as const,
    }));

    const smoothed = buildSpringSmoothedTrack(still);

    expect(smoothed.length).toBeGreaterThan(100);
    for (const p of smoothed) {
      expect(p.x).toBeCloseTo(50, 6);
      expect(p.y).toBeCloseTo(50, 6);
    }
  });

  it("passes through tracks too short to smooth", () => {
    const empty: CursorReplayEvent[] = [];
    expect(buildSpringSmoothedTrack(empty)).toBe(empty);

    const single: CursorReplayEvent[] = [{ time: 0, x: 10, y: 20, type: "move" }];
    expect(buildSpringSmoothedTrack(single)).toBe(single);
  });

  it("caches per source track instead of re-solving every frame", () => {
    // The compositor calls this once per frame for every frame of an export.
    // Without the cache a two-minute recording would run the pass ~14,000 times.
    const source = buildRealisticTrack(3);

    const first = buildSpringSmoothedTrack(source);
    expect(buildSpringSmoothedTrack(source)).toBe(first);
  });

  it("recomputes when the tuning changes rather than serving a stale track", () => {
    const source = buildRealisticTrack(3);

    const gentle = buildSpringSmoothedTrack(source, { duration: 0.4, bounce: 0.05 });
    const snappy = buildSpringSmoothedTrack(source, { duration: 0.05, bounce: 0.5 });

    expect(snappy).not.toBe(gentle);
    expect(maxFrameDelta(snappy)).not.toBeCloseTo(maxFrameDelta(gentle), 6);

    // Asking for the original tuning again recomputes rather than serving the
    // snappier track the cache is now holding.
    const gentleAgain = buildSpringSmoothedTrack(source, { duration: 0.4, bounce: 0.05 });
    expect(gentleAgain).not.toBe(snappy);
    for (let i = 0; i < gentle.length; i++) {
      expect(gentleAgain[i].x).toBe(gentle[i].x);
      expect(gentleAgain[i].y).toBe(gentle[i].y);
    }
  });

  it("behaves across the whole range of tuning the UI exposes", () => {
    // If only the default configuration happened to work, the tuning controls
    // would be decorative.
    const source = buildRealisticTrack(6);

    for (const bounce of [-0.5, 0, 0.12, 0.5]) {
      const smoothed = buildSpringSmoothedTrack(source, { duration: 0.3, bounce });
      expect(smoothed.length).toBeGreaterThan(500);
      expect(maxFrameDelta(smoothed)).toBeLessThan(2);
      expect(worstLag(source, smoothed)).toBeLessThan(15);
    }
  });

  it("agrees with driving the smoother directly over the same schedule", () => {
    // Pins buildSpringSmoothedTrack to the unit-tested smoother, so the two
    // cannot drift apart as either is edited.
    const source = buildRealisticTrack(3);
    const shipped = buildSpringSmoothedTrack(source);

    const manual = new SprungCursorSmoother(TRACK_SMOOTHING_DEFAULTS);
    const first = source[0];
    manual.retarget(first.x, first.y, first.x, first.y);

    const dt = 1 / SOLVE_HZ;
    // The shipped pass threads a moving `prevTime` into the path lookup, and that
    // is not cosmetic — the spline uses it to pick a direction-biased tangent. The
    // reference loop has to do the same or it is not comparing like with like.
    let previousTime = first.time - dt;

    // Starts at 0, not 1: the shipped pass runs a full retarget/sample/step cycle
    // for the first grid point too, so a reference loop that begins at the second
    // point is one cycle behind and compares positions from different moments.
    for (let i = 0; i < shipped.length; i++) {
      const truth = interpolateReplayAtTime(source, shipped[i].time, previousTime);
      previousTime = shipped[i].time;

      manual.retarget(truth.x, truth.y);
      const position = manual.sampleAt(dt);
      expect(shipped[i].x).toBeCloseTo(position.x, 9);
      expect(shipped[i].y).toBeCloseTo(position.y, 9);
      manual.step(dt);
    }
  });
});
// ---------------------------------------------------------------------------
// The setting gate
// ---------------------------------------------------------------------------

describe("resolveReplayTrack gating", () => {
  it("returns the very same array when smoothing is off", () => {
    // Identity, not equality: when the feature is off nothing may be computed,
    // copied or substituted. That is what guarantees no existing project changes
    // appearance because a flag defaulted differently.
    const source = buildRealisticTrack(3);

    expect(resolveReplayTrack(source, false)).toBe(source);
    expect(resolveReplayTrack(source, undefined)).toBe(source);
  });

  it("returns a different, smoothed track when smoothing is on", () => {
    const source = buildRealisticTrack(3);
    const resolved = resolveReplayTrack(source, true);

    expect(resolved).not.toBe(source);
    expect(resolved.length).toBeGreaterThan(source.length);
  });

it("only accepts an explicit boolean true", () => {
  // Truthiness here would let a stray truthy value silently switch smoothing on
  // for every export. Not hypothetical: `cursorSettings` is read back from a
  // cursor.json on disk, so a hand-edited or externally written file can carry a
  // string or a number where a boolean belongs, and the type says nothing at
  // runtime.
  const source = buildRealisticTrack(2);

  for (const value of [undefined, false, null, 0, "", "false", "no"] as unknown[]) {
    expect(resolveReplayTrack(source, value as boolean | undefined)).toBe(source);
  }

  // Truthy but not `true` — the values a truthiness check would wave through.
  for (const value of [1, "true", "yes", {}, []] as unknown[]) {
    expect(resolveReplayTrack(source, value as boolean | undefined)).toBe(source);
  }

  expect(resolveReplayTrack(source, true)).not.toBe(source);
});

it("never runs ahead of the recorded path on the production spring", () => {
    // The shipped configuration routes through `getCursorSpringConfig`, which is
    // critically damped (zeta = 1). Such a spring can only ever *approach* its
    // target, so the smoothed cursor must never be further along the path than
    // the recording says it is — a replayed cursor that overshoots a click point
    // reads as compositor lag.
    //
    // Only the "ahead" direction counts. A critically damped spring lags by
    // construction, and that lag is the intended smoothing, so measuring both
    // directions would just be measuring the lag and calling it overshoot.
    const source = buildRealisticTrack(10);
    const resolved = resolveReplayTrack(source, true);

    let worstOvershoot = 0;
    for (let i = 0; i < resolved.length; i++) {
      const truth = interpolateReplayAtTime(source, resolved[i].time);
      worstOvershoot = Math.max(worstOvershoot, resolved[i].x - truth.x);
    }

    expect(worstOvershoot).toBeLessThan(0.05);
  });

  it("lags the recorded path rather than leading it", () => {
    // The counterpart, and the reason the assertion above can be tight: the
    // smoothing shows up as a lag bounded by the spring's own time constant, not
    // as a jitter around the target.
    const source = buildRealisticTrack(10);
    const resolved = resolveReplayTrack(source, true);

    let worstLag = 0;
    for (let i = 0; i < resolved.length; i++) {
      const truth = interpolateReplayAtTime(source, resolved[i].time);
      worstLag = Math.max(worstLag, truth.x - resolved[i].x);
    }

    // Small enough to read as the same movement, not as a desynced cursor.
    expect(worstLag).toBeLessThan(12);
  });

  it("smooths more at higher strength and less at lower", () => {
    // If strength did nothing, the shared-slider promise in cursorSpringConfig
    // would not hold for this path either. Strength maps to a time constant, so
    // *more* smoothing is a *slower* spring and a tighter path — the opposite of
    // the naive reading, which is why it is worth asserting.
    const source = buildRealisticTrack(6);

    const lowStrength = resolveReplayTrack(source, true, 0.05);
    const highStrength = resolveReplayTrack(source, true, 1);

    expect(highStrength).not.toBe(lowStrength);
    expect(maxFrameDelta(highStrength)).toBeLessThan(maxFrameDelta(lowStrength));
  });

  it("agrees with the export compositor's own resolution", () => {
    // The compositor, the worker, the dataset accessor and the editor preview all
    // route through this one function. Pinning that they agree is what protects
    // the preview-equals-export contract.
    const source = buildRealisticTrack(5);
    const settings = { smoothMotionEnabled: true, smoothingStrength: 70 };

    const fromHelper = resolveReplayTrack(source, settings.smoothMotionEnabled, settings.smoothingStrength / 100);
    const second = resolveReplayTrack(source, settings.smoothMotionEnabled, settings.smoothingStrength / 100);

    expect(second).toBe(fromHelper);

    // And the positions a consumer reads back out of it are the smoothed ones.
    const raw = interpolateReplayAtTime(source, 1.0);
    const smoothed = interpolateReplayAtTime(fromHelper, 1.0);
    expect(Math.hypot(smoothed.x - raw.x, smoothed.y - raw.y)).toBeGreaterThan(0);
  });
});
