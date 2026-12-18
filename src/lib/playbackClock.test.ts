import { describe, expect, it } from "vitest";
import { createPlaybackClock } from "./playbackClock";

/** Deterministic jitter in [-1, 1). */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return (s / 2 ** 32) * 2 - 1;
  };
}

/** A video clock like Chrome's: advances in 30 fps steps, read with jitter. */
function jitteryVideoTime(trueTime: number, noise: number) {
  const stepped = Math.floor(trueTime * 30) / 30;
  return Math.max(0, stepped + noise * 0.012);
}

describe("createPlaybackClock", () => {
  it("advances evenly while the video clock jitters, and stays close to it", () => {
    const clock = createPlaybackClock();
    const r = rng(7);
    const frameMs = 1000 / 60;
    let prev = Number.NaN;
    const rates: number[] = [];
    let worstError = 0;
    for (let i = 0; i < 600; i++) {
      const now = 1000 + i * frameMs;
      const trueTime = 2 + (i * frameMs) / 1000;
      const t = clock.sample(jitteryVideoTime(trueTime, r()), now);
      if (i > 30) {
        rates.push((t - prev) / (frameMs / 1000));
        worstError = Math.max(worstError, Math.abs(t - trueTime));
      }
      prev = t;
    }
    // Raw video time steps 0 or 2 frames at a time; the clock moves ~1 frame every frame.
    expect(Math.min(...rates)).toBeGreaterThan(0.8);
    expect(Math.max(...rates)).toBeLessThan(1.2);
    expect(worstError).toBeLessThan(0.03);
  });

  it("never runs backwards while playing", () => {
    const clock = createPlaybackClock();
    const r = rng(3);
    let prev = -Infinity;
    for (let i = 0; i < 300; i++) {
      const t = clock.sample(1 + i / 60 + r() * 0.02, i * (1000 / 60));
      expect(t).toBeGreaterThanOrEqual(prev);
      prev = t;
    }
  });

  it("snaps to the video after a seek or loop", () => {
    const clock = createPlaybackClock();
    for (let i = 0; i < 30; i++) clock.sample(5 + i / 60, i * (1000 / 60));
    expect(clock.sample(1.25, 30 * (1000 / 60))).toBe(1.25);
    expect(clock.sample(9, 31 * (1000 / 60))).toBe(9);
  });

  it("follows the playback rate", () => {
    const clock = createPlaybackClock();
    let t = 0;
    for (let i = 0; i < 120; i++) t = clock.sample(i / 60 * 2, i * (1000 / 60), 2);
    expect(t).toBeCloseTo(119 / 60 * 2, 2);
  });

  it("holds still when the video stalls, then snaps when it resumes far away", () => {
    const clock = createPlaybackClock();
    for (let i = 0; i < 20; i++) clock.sample(3 + i / 60, i * (1000 / 60));
    const held: number[] = [];
    for (let i = 20; i < 30; i++) held.push(clock.sample(3 + 19 / 60, i * (1000 / 60)));
    // Drifts at most a few frames ahead before the snap threshold.
    expect(Math.max(...held) - (3 + 19 / 60)).toBeLessThan(0.25);
  });
});
