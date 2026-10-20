/**
 * Delegation tests for the two legacy cursor accessors.
 *
 * Both `cursorEngine.interpolateCursorAtTime` and `CursorDatasetAccessor.getAt`
 * used to carry their own copy of the sample-to-sample interpolation, and both
 * copies eased each segment independently — the same defect that was fixed in
 * `cursorReplay.interpolateReplayAtTime`. Because an ease has to reach zero
 * velocity at both ends of its segment, that forced the cursor to stop and
 * restart at every one of the ~60 samples per second, so it visibly ratcheted.
 *
 * Both now delegate to the canonical engine. These tests pin the *behaviour*
 * rather than the delegation, so the guarantee survives either function being
 * re-wired later.
 */

import { describe, it, expect } from "vitest";
import { interpolateCursorAtTime, type CursorEvent } from "./cursorEngine";
import { CursorDatasetAccessor } from "./cursorDataset";
import type { CursorDataset, NativeCursorSample } from "./nativeBridge";

const HZ = 60;

/** Straight constant-velocity track, inside the 0-100 region. */
function straightTrack(seconds: number, vx: number, vy: number, hz = HZ): CursorEvent[] {
  const events: CursorEvent[] = [];
  const n = Math.round(seconds * hz);
  for (let i = 0; i <= n; i++) {
    const t = i / hz;
    events.push({ t, x: 10 + vx * t, y: 10 + vy * t });
  }
  return events;
}

/** Frame-to-frame displacement speed in %/sec, walking at `renderHz`. */
function frameSpeeds(
  sample: (t: number) => { x: number; y: number },
  renderHz: number,
  from: number,
  to: number
): number[] {
  const step = 1 / renderHz;
  const out: number[] = [];
  let prev = sample(from);
  for (let f = 1; from + f * step <= to + 1e-9; f++) {
    const p = sample(from + f * step);
    out.push(Math.hypot(p.x - prev.x, p.y - prev.y) * renderHz);
    prev = p;
  }
  return out;
}

describe("cursorEngine.interpolateCursorAtTime", () => {
  it("moves at constant speed along a straight track", () => {
    const events = straightTrack(0.3, 300, 180);
    const trueSpeed = Math.hypot(300, 180);
    const speeds = frameSpeeds(
      (t) => interpolateCursorAtTime(events, t),
      HZ,
      1 / 180,
      0.29
    );
    expect(speeds.length).toBeGreaterThan(10);
    for (const s of speeds) {
      expect(s).toBeCloseTo(trueSpeed, 3);
    }
  });

  it("closes exactly on every recorded sample", () => {
    const events = straightTrack(0.3, 300, 180);
    for (const e of events) {
      const p = interpolateCursorAtTime(events, e.t);
      expect(p.x).toBeCloseTo(e.x, 9);
      expect(p.y).toBeCloseTo(e.y, 9);
    }
  });

  it("keeps its own click-window semantics", () => {
    // A click inside the 1.5s lookback must still be reported here, even though
    // the replay engine only reports a click on the frame it fires.
    const events: CursorEvent[] = [
      { t: 0, x: 10, y: 10 },
      { t: 0.5, x: 40, y: 40, click: true },
      { t: 1.0, x: 60, y: 60 },
    ];
    expect(interpolateCursorAtTime(events, 0.6).lastClickEvt?.t).toBe(0.5);
    expect(interpolateCursorAtTime(events, 1.9).lastClickEvt?.t).toBe(0.5);
    // Beyond the 1.5s window it drops off.
    expect(interpolateCursorAtTime(events, 2.1).lastClickEvt).toBeNull();
  });

  it("handles degenerate tracks without producing NaN", () => {
    expect(interpolateCursorAtTime([], 1)).toEqual({ x: 50, y: 50, lastClickEvt: null });
    const single = interpolateCursorAtTime([{ t: 0, x: 12, y: 34 }], 5);
    expect(single.x).toBe(12);
    expect(single.y).toBe(34);
  });
});

// ─────────────────────────────────────────────────────────────────────────────

function buildDataset(samples: NativeCursorSample[]): CursorDataset {
  return {
    version: 2,
    sessionId: "test",
    duration: samples.length ? samples[samples.length - 1].t : 0,
    sampleRate: HZ,
    dpi: 1,
    region: { x: 0, y: 0, width: 1920, height: 1080 },
    samples,
    clicks: samples.filter((s) => s.click),
    scrolls: samples.filter((s) => s.scroll),
    source: { type: "screen", name: "test" },
  };
}

function straightSamples(seconds: number, vx: number, vy: number, hz = HZ): NativeCursorSample[] {
  const out: NativeCursorSample[] = [];
  const n = Math.round(seconds * hz);
  for (let i = 0; i <= n; i++) {
    const t = i / hz;
    out.push({ t, x: 10 + vx * t, y: 10 + vy * t });
  }
  return out;
}

describe("CursorDatasetAccessor.getAt", () => {
  it("moves at constant speed along a straight dataset", () => {
    const accessor = new CursorDatasetAccessor(buildDataset(straightSamples(0.3, 300, 180)));
    const trueSpeed = Math.hypot(300, 180);
    const speeds = frameSpeeds((t) => accessor.getAt(t), HZ, 1 / 180, 0.29);
    expect(speeds.length).toBeGreaterThan(10);
    for (const s of speeds) {
      expect(s).toBeCloseTo(trueSpeed, 3);
    }
  });

  it("closes exactly on every recorded sample", () => {
    const samples = straightSamples(0.3, 300, 180);
    const accessor = new CursorDatasetAccessor(buildDataset(samples));
    for (const s of samples) {
      const p = accessor.getAt(s.t);
      expect(p.x).toBeCloseTo(s.x, 9);
      expect(p.y).toBeCloseTo(s.y, 9);
    }
  });

  it("returns the same position for repeated calls at the same time", () => {
    // Guards the memoised replay-event conversion: it must not drift or be
    // rebuilt per call.
    const accessor = new CursorDatasetAccessor(buildDataset(straightSamples(0.3, 300, 180)));
    const first = accessor.getAt(0.17);
    const second = accessor.getAt(0.17);
    expect(second.x).toBe(first.x);
    expect(second.y).toBe(first.y);
    expect(accessor.getAt(0.18).x).not.toBe(first.x);
  });

  it("still reports clicks, scrolls and cursor types", () => {
    const samples: NativeCursorSample[] = [
      { t: 0, x: 10, y: 10, cursorType: "pointer" },
      { t: 0.5, x: 40, y: 40, click: true, cursorType: "text" },
      { t: 1.0, x: 60, y: 60, scroll: true, scrollDelta: 120 },
    ];
    const accessor = new CursorDatasetAccessor(buildDataset(samples));
    const atClick = accessor.getAt(0.6);
    expect(atClick.lastClick?.t).toBe(0.5);
    expect(atClick.cursorType).toBe("text");

    const atScroll = accessor.getAt(1.0);
    expect(atScroll.lastScroll?.t).toBe(1.0);
    // The newest sample declares no type, so the last known one stands.
    expect(atScroll.cursorType).toBe("text");
  });

  it("handles degenerate datasets without producing NaN", () => {
    const empty = new CursorDatasetAccessor(buildDataset([]));
    expect(empty.getAt(1)).toEqual({
      x: 50,
      y: 50,
      lastClick: null,
      lastScroll: null,
      cursorType: null,
    });

    const one = new CursorDatasetAccessor(buildDataset([{ t: 0, x: 12, y: 34 }]));
    const p = one.getAt(5);
    expect(p.x).toBe(12);
    expect(p.y).toBe(34);
  });
});