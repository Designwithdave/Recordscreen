/**
 * Tests for the zoom keyframe generator and its merge pass.
 *
 * The generator is where telemetry becomes camera moves, so these tests target
 * the failure modes that were silently corrupting output: returns being eaten
 * by follow frames, stacked triggers pumping the camera in and out, and spurious
 * zooms at t=0.
 */

import { describe, it, expect } from "vitest";
import {
  ZoomKeyframeGenerator,
  generateZoomKeyframes,
  getZoomAmount,
  rescaleZoomKeyframes,
  type ZoomKeyframeGeneratorOptions,
} from "./zoomKeyframes";
import { evaluateZoomAtTime } from "../../shared/utils/interpolation";
import type { CursorDataset, NativeCursorSample } from "./nativeBridge";
import type { ZoomKeyframe } from "../../shared/types";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const HZ = 60;

function samples(
  track: Array<[number, number, number]>,
  duration: number,
): NativeCursorSample[] {
  return track.map(([t, x, y]) => ({ t, x, y }));
}

/** Build a dataset from a cursor path plus discrete clicks. */
function datasetOf(opts: {
  samples: NativeCursorSample[];
  clicks?: Array<{ t: number; x: number; y: number }>;
  scrolls?: Array<{ t: number; x: number; y: number }>;
  duration: number;
}): CursorDataset {
  return {
    samples: opts.samples,
    clicks: opts.clicks ?? [],
    scrolls: opts.scrolls ?? [],
    duration: opts.duration,
  } as unknown as CursorDataset;
}

/** Move the cursor to (x,y) at time t, then hold still. */
function moveThenHold(
  segments: Array<{ t: number; x: number; y: number; holdFor: number }>,
  duration: number,
): NativeCursorSample[] {
  const out: NativeCursorSample[] = [];
  for (const seg of segments) {
    const steps = Math.max(1, Math.round(seg.holdFor * HZ));
    for (let i = 0; i <= steps; i++) {
      out.push({ t: seg.t + (seg.holdFor * i) / steps, x: seg.x, y: seg.y });
    }
  }
  const lastT = out.length ? out[out.length - 1].t : 0;
  // Keep trailing samples out of the way of the last segment's own anchor.
  return out.filter((s) => s.t <= Math.max(duration, lastT));
}

const gen = (opts?: ZoomKeyframeGeneratorOptions) =>
  new ZoomKeyframeGenerator(opts).generate.bind(
    new ZoomKeyframeGenerator(opts),
  );

const bySource = (kfs: ZoomKeyframe[], source: ZoomKeyframe["source"]) =>
  kfs.filter((k) => k.source === source);

// ---------------------------------------------------------------------------

describe("ZoomKeyframeGenerator — baseline", () => {
  it("emits a full-screen anchor at t=0 for an empty recording", () => {
    const kfs = generateZoomKeyframes(datasetOf({ samples: [], duration: 5 }));
    expect(kfs[0].time).toBe(0);
    expect(kfs[0].scale).toBe(1);
    expect(kfs[0].source).toBe("initial");
    expect(evaluateZoomAtTime(kfs, 0).scale).toBe(1);
    expect(evaluateZoomAtTime(kfs, 4).scale).toBe(1);
  });

  it("produces keyframes sorted by time", () => {
    const path = moveThenHold(
      [
        { t: 0, x: 10, y: 10, holdFor: 1 },
        { t: 1, x: 60, y: 40, holdFor: 1 },
        { t: 2, x: 30, y: 70, holdFor: 2 },
      ],
      6,
    );
    const kfs = generateZoomKeyframes(
      datasetOf({
        samples: path,
        clicks: [
          { t: 1.5, x: 60, y: 40 },
          { t: 3, x: 30, y: 70 },
        ],
        duration: 6,
      }),
    );
    for (let i = 1; i < kfs.length; i++) {
      expect(kfs[i].time).toBeGreaterThanOrEqual(kfs[i - 1].time);
    }
  });

  it("never emits a scale below 1", () => {
    const path = moveThenHold(
      [
        { t: 0, x: 10, y: 10, holdFor: 2 },
        { t: 2, x: 80, y: 80, holdFor: 2 },
      ],
      5,
    );
    const kfs = generateZoomKeyframes(
      datasetOf({ samples: path, clicks: [{ t: 2.5, x: 80, y: 80 }], duration: 5 }),
    );
    for (const k of kfs) expect(k.scale).toBeGreaterThanOrEqual(1);
  });
});

// ---------------------------------------------------------------------------

describe("ZoomKeyframeGenerator — returns survive the merge", () => {
  it("emits a return for a click and returns to full screen afterwards", () => {
    const path = moveThenHold(
      [
        { t: 0, x: 10, y: 10, holdFor: 1 },
        { t: 1, x: 50, y: 50, holdFor: 4 },
      ],
      6,
    );
    const kfs = generateZoomKeyframes(
      datasetOf({ samples: path, clicks: [{ t: 1.5, x: 50, y: 50 }], duration: 6 }),
    );
    expect(bySource(kfs, "return").length).toBeGreaterThanOrEqual(1);
    expect(evaluateZoomAtTime(kfs, 5.9).scale).toBeCloseTo(1, 3);
  });

  it("does not let a follow frame displace a click's return", () => {
    // Regression: `follow` outranked `return` in the merge table and `return`
    // frames were excluded from follow's occupancy set, so ~60% of click
    // returns were deleted and the camera stayed pinned at followScale.
    const path = moveThenHold(
      [
        { t: 0, x: 10, y: 10, holdFor: 1 },
        { t: 1, x: 50, y: 50, holdFor: 12 },
      ],
      14,
    );
    const kfs = generateZoomKeyframes(
      datasetOf({ samples: path, clicks: [{ t: 1.5, x: 50, y: 50 }], duration: 14 }),
      { enableFollow: true },
    );

    const returns = bySource(kfs, "return");
    expect(returns.length).toBeGreaterThanOrEqual(1);

    // Wherever a click zoom is live, the exit must land back at 1x — never at
    // the follow scale.
    const followScale = 1.1;
    for (const ret of returns) {
      expect(ret.scale).toBe(1);
    }
    // And the video must actually come to rest at full screen.
    expect(evaluateZoomAtTime(kfs, 13.9).scale).toBeCloseTo(1, 2);
    expect(evaluateZoomAtTime(kfs, 13.9).scale).toBeLessThan(followScale);
  });

  it("keeps follow frames out of a trigger's hold window", () => {
    const path = moveThenHold(
      [
        { t: 0, x: 10, y: 10, holdFor: 1 },
        { t: 1, x: 50, y: 50, holdFor: 12 },
      ],
      14,
    );
    const kfs = generateZoomKeyframes(
      datasetOf({ samples: path, clicks: [{ t: 1.5, x: 50, y: 50 }], duration: 14 }),
      { enableFollow: true },
    );
    const click = bySource(kfs, "click")[0];
    const ret = bySource(kfs, "return")[0];
    const followInHold = bySource(kfs, "follow").filter(
      (f) => f.time > click.time && f.time < ret.time,
    );
    expect(followInHold).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------

describe("ZoomKeyframeGenerator — stacked triggers do not pump", () => {
  it("sustains one zoom through clicks closer together than the hold window", () => {
    // Regression: independent returns survived the 0.3s merge window, so
    // clicks at t=1 and t=2 produced in@1, in@2, return@3, return@4 — a visible
    // dip to 1x in the middle of the sequence.
    const path = moveThenHold(
      [
        { t: 0, x: 10, y: 10, holdFor: 1 },
        { t: 1, x: 50, y: 50, holdFor: 6 },
      ],
      8,
    );
    const kfs = generateZoomKeyframes(
      datasetOf({
        samples: path,
        clicks: [
          { t: 1, x: 50, y: 50 },
          { t: 2, x: 50, y: 50 },
        ],
        duration: 8,
      }),
    );

    // The camera must not fall back toward full screen between the two clicks.
    for (const t of [1.5, 1.8, 2.0, 2.2, 2.5]) {
      expect(evaluateZoomAtTime(kfs, t).scale).toBeGreaterThan(1.5);
    }
  });

  it("holds through a rapid triple-click and exits once", () => {
    const path = moveThenHold(
      [
        { t: 0, x: 10, y: 10, holdFor: 1 },
        { t: 1, x: 50, y: 50, holdFor: 8 },
      ],
      10,
    );
    const kfs = generateZoomKeyframes(
      datasetOf({
        samples: path,
        clicks: [
          { t: 1, x: 50, y: 50 },
          { t: 2, x: 50, y: 50 },
          { t: 3, x: 50, y: 50 },
        ],
        duration: 10,
      }),
    );
    // Still deep in the zoom 2s after the last click (2s hold from t=3).
    expect(evaluateZoomAtTime(kfs, 4.9).scale).toBeGreaterThan(1.7);
    // Back to rest well after the last hold expires.
    expect(evaluateZoomAtTime(kfs, 9.9).scale).toBeCloseTo(1, 2);
  });

  it("emits exactly one return for a run of stacked clicks", () => {
    const path = moveThenHold(
      [
        { t: 0, x: 10, y: 10, holdFor: 1 },
        { t: 1, x: 50, y: 50, holdFor: 8 },
      ],
      10,
    );
    const kfs = generateZoomKeyframes(
      datasetOf({
        samples: path,
        clicks: [
          { t: 1, x: 50, y: 50 },
          { t: 2, x: 50, y: 50 },
          { t: 3, x: 50, y: 50 },
        ],
        duration: 10,
      }),
    );
    expect(bySource(kfs, "return")).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------

describe("ZoomKeyframeGenerator — nothing spurious at t=0", () => {
  it("does not emit a zoom at t=0 when the cursor starts at rest", () => {
    // Regression: the hover/dwell fallbacks anchored on sample 0, so a cursor
    // that began the recording already resting produced a hover keyframe at
    // t=0 that outranked the full-screen anchor — every recording opened
    // already magnified.
    const path = moveThenHold([{ t: 0, x: 40, y: 40, holdFor: 3 }], 4);
    const kfs = generateZoomKeyframes(datasetOf({ samples: path, duration: 4 }));

    expect(kfs[0].source).toBe("initial");
    expect(kfs[0].scale).toBe(1);
    expect(evaluateZoomAtTime(kfs, 0).scale).toBe(1);
    expect(evaluateZoomAtTime(kfs, 0.05).scale).toBe(1);
  });

  it("does not open zoomed when follow is enabled and the cursor never moves", () => {
    const path = moveThenHold([{ t: 0, x: 40, y: 40, holdFor: 6 }], 7);
    const kfs = generateZoomKeyframes(datasetOf({ samples: path, duration: 7 }), {
      enableFollow: true,
    });
    expect(evaluateZoomAtTime(kfs, 0).scale).toBe(1);
    expect(evaluateZoomAtTime(kfs, 6.9).scale).toBeCloseTo(1, 2);
  });

  it("keeps the recording at full screen before the first trigger", () => {
    const path = moveThenHold(
      [
        { t: 0, x: 10, y: 10, holdFor: 3 },
        { t: 3, x: 70, y: 70, holdFor: 4 },
      ],
      8,
    );
    const kfs = generateZoomKeyframes(
      datasetOf({ samples: path, clicks: [{ t: 4, x: 70, y: 70 }], duration: 8 }),
    );
    const firstTrigger = kfs.find((k) => k.source !== "initial");
    for (let t = 0; t < firstTrigger.time; t += 0.1) {
      expect(evaluateZoomAtTime(kfs, t).scale).toBe(1);
    }
  });
});

// ---------------------------------------------------------------------------

describe("ZoomKeyframeGenerator — comes to rest", () => {
  it("appends a terminal return when the recording would end zoomed in", () => {
    const path = moveThenHold(
      [
        { t: 0, x: 10, y: 10, holdFor: 1 },
        { t: 1, x: 50, y: 50, holdFor: 6 },
      ],
      8,
    );
    // Force the tail to end on a live zoom by enabling follow over the tail.
    const kfs = generateZoomKeyframes(
      datasetOf({ samples: path, clicks: [{ t: 1, x: 50, y: 50 }], duration: 8 }),
      { enableFollow: true },
    );
    const last = kfs[kfs.length - 1];
    expect(last.scale).toBe(1);
    expect(evaluateZoomAtTime(kfs, 7.99).scale).toBeCloseTo(1, 1);
  });

  it("clamps keyframe times into the recording duration", () => {
    const path = moveThenHold(
      [
        { t: 0, x: 10, y: 10, holdFor: 1 },
        { t: 1, x: 50, y: 50, holdFor: 3 },
      ],
      4,
    );
    const kfs = generateZoomKeyframes(
      datasetOf({ samples: path, clicks: [{ t: 1, x: 50, y: 50 }], duration: 4 }),
    );
    for (const k of kfs) {
      expect(k.time).toBeGreaterThanOrEqual(0);
      expect(k.time).toBeLessThanOrEqual(4);
    }
  });
});

// ---------------------------------------------------------------------------

describe("ZoomKeyframeGenerator — follow is opt-in", () => {
  it("emits no follow frames by default", () => {
    const path = moveThenHold(
      [
        { t: 0, x: 10, y: 10, holdFor: 1 },
        { t: 1, x: 50, y: 50, holdFor: 6 },
      ],
      8,
    );
    const kfs = generateZoomKeyframes(
      datasetOf({ samples: path, clicks: [{ t: 1, x: 50, y: 50 }], duration: 8 }),
    );
    expect(bySource(kfs, "follow")).toHaveLength(0);
  });

  it("keeps the keyframe count bounded on a long recording", () => {
    // A 20-minute recording with follow on used to emit ~2400 keyframes, which
    // the evaluator then linearly scanned every rendered frame.
    const path: NativeCursorSample[] = [];
    for (let i = 0; i < 60 * 60; i++) {
      path.push({ t: i / HZ, x: 50 + 20 * Math.sin(i / 40), y: 50 });
    }
    const clicks = Array.from({ length: 40 }, (_, i) => ({
      t: 5 + i * 30,
      x: 50,
      y: 50,
    }));
    const kfs = generateZoomKeyframes(
      datasetOf({ samples: path, clicks, duration: 60 }),
      { enableFollow: true },
    );
    expect(kfs.length).toBeLessThan(400);
  });
});

// ---------------------------------------------------------------------------

describe("ZoomKeyframeGenerator — redundant triggers collapse", () => {
  it("emits one zoom for a long pause, not a hover plus a dwell", () => {
    // Regression: dwell's start time was shifted forward, so its own
    // hover-suppression check never matched and every long pause emitted two
    // overlapping zooms at different scales.
    const path = moveThenHold(
      [
        { t: 0, x: 20, y: 20, holdFor: 1 },
        { t: 1, x: 60, y: 60, holdFor: 6 },
      ],
      8,
    );
    const kfs = generateZoomKeyframes(datasetOf({ samples: path, duration: 8 }));
    const pauseZooms = kfs.filter(
      (k) => k.source === "hover" || k.source === "dwell",
    );
    expect(pauseZooms.length).toBeLessThanOrEqual(1);
  });

  it("does not emit a hover and a dwell at the same instant", () => {
    const path = moveThenHold(
      [
        { t: 0, x: 20, y: 20, holdFor: 1 },
        { t: 1, x: 60, y: 60, holdFor: 8 },
      ],
      10,
    );
    const kfs = generateZoomKeyframes(datasetOf({ samples: path, duration: 10 }));
    const hover = bySource(kfs, "hover")[0];
    const dwell = bySource(kfs, "dwell")[0];
    if (hover && dwell) {
      expect(Math.abs(hover.time - dwell.time)).toBeGreaterThan(0.3);
    }
  });
});

// ---------------------------------------------------------------------------

describe("generateZoomKeyframes factory", () => {
  it("matches the class-based generator with default options", () => {
    const path = moveThenHold(
      [
        { t: 0, x: 10, y: 10, holdFor: 1 },
        { t: 1, x: 50, y: 50, holdFor: 4 },
      ],
      6,
    );
    const dataset = datasetOf({
      samples: path,
      clicks: [{ t: 1.5, x: 50, y: 50 }],
      duration: 6,
    });
    expect(generateZoomKeyframes(dataset)).toEqual(
      new ZoomKeyframeGenerator().generate(dataset),
    );
  });

  it("is deterministic", () => {
    const path = moveThenHold(
      [
        { t: 0, x: 10, y: 10, holdFor: 1 },
        { t: 1, x: 50, y: 50, holdFor: 4 },
      ],
      6,
    );
    const dataset = datasetOf({
      samples: path,
      clicks: [{ t: 1.5, x: 50, y: 50 }],
      duration: 6,
    });
    expect(generateZoomKeyframes(dataset)).toEqual(generateZoomKeyframes(dataset));
  });
});
describe("zoom amount", () => {
  const lane = [
    { time: 0, scale: 1, originX: 50, originY: 50, duration: 0, easing: "linear" as const, source: "initial" as const },
    { time: 1, scale: 2, originX: 30, originY: 40, duration: 0.4, easing: "linear" as const, source: "click" as const },
    { time: 3, scale: Math.SQRT2, originX: 60, originY: 60, duration: 0.4, easing: "linear" as const, source: "click" as const },
    { time: 5, scale: 1, originX: 50, originY: 50, duration: 0.4, easing: "linear" as const, source: "click" as const },
  ];

  it("reads the strongest zoom", () => {
    expect(getZoomAmount(lane)).toBe(2);
    expect(getZoomAmount([lane[0]])).toBeNull();
  });

  it("rescales in log space and keeps timing and focus", () => {
    const out = rescaleZoomKeyframes(lane, 4);
    expect(out[1].scale).toBeCloseTo(4);
    expect(out[2].scale).toBeCloseTo(2);
    expect(out[0].scale).toBe(1);
    expect(out[3].scale).toBe(1);
    expect(out.map((k) => [k.time, k.originX])).toEqual(lane.map((k) => [k.time, k.originX]));
    const twice = rescaleZoomKeyframes(rescaleZoomKeyframes(lane, 3), 1.5);
    expect(twice[2].scale).toBeCloseTo(rescaleZoomKeyframes(lane, 1.5)[2].scale);
  });

  it("leaves a lane with no zoom alone", () => {
    expect(rescaleZoomKeyframes([lane[0]], 2)).toEqual([lane[0]]);
  });
});

describe("buildAutoZoomLane", () => {
  it("builds click zooms at the clicks' video time, even when the mouse rested at the start", async () => {
    const { buildAutoZoomLane, hasAuthoredZoom } = await import("./autoZoomLane");
    const samples = [];
    // Nothing logged for the first 2 s (mouse resting), then a move and a click at 6 s.
    for (let i = 0; i <= 480; i++) {
      const t = 2 + i / 60;
      const click = i === 240;
      const x = t < 5 ? 20 + (t - 2) * 10 : 50;
      samples.push({ t, x, y: 40, dpi: 1, interactionType: click ? "click" : "move", cursorType: "default", ...(click ? { click: true } : {}) });
    }
    const dataset = { version: 2, sessionId: "s", duration: 10, sampleRate: 60, dpi: 1, region: { x: 0, y: 0, width: 1920, height: 1080 }, samples, clicks: [{ t: 6, x: 50, y: 40, click: true, dpi: 1, interactionType: "click", cursorType: "default" }], scrolls: [] };
    const lane = buildAutoZoomLane(dataset as never, 10);
    expect(hasAuthoredZoom(lane)).toBe(true);
    const click = lane.find((k) => k.source === "click");
    expect(click).toBeDefined();
    expect(Math.abs(click!.time - 6)).toBeLessThan(0.1);
    expect(buildAutoZoomLane(null)).toEqual([]);
  });
});
