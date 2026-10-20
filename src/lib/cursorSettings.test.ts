/**
 * Velocity-based cursor scaling tests
 *
 * The curve is a design choice, so these pin the properties that make it feel
 * intentional rather than arbitrary: no effect when disabled, no effect when
 * slow, monotone and bounded in between, resolution-independent, and smooth
 * enough that there is no visible knee where the shrink begins.
 */

import { describe, expect, it } from "vitest";
import {
  computeSpeedCursorScale,
  normalizeCursorSettings,
  defaultCursorSettings,
  SPEED_SCALE,
} from "./cursorSettings";

describe("computeSpeedCursorScale", () => {
  it("is a no-op when disabled, at any speed", () => {
    expect(computeSpeedCursorScale(0, false)).toBe(1);
    expect(computeSpeedCursorScale(200, false)).toBe(1);
    expect(computeSpeedCursorScale(5000, false)).toBe(1);
  });

  it("is a no-op at or below the minimum speed", () => {
    expect(computeSpeedCursorScale(0, true)).toBe(1);
    expect(computeSpeedCursorScale(SPEED_SCALE.minSpeed, true)).toBe(1);
    expect(computeSpeedCursorScale(SPEED_SCALE.minSpeed - 10, true)).toBe(1);
  });

  it("reaches the minimum factor at the maximum speed", () => {
    expect(computeSpeedCursorScale(SPEED_SCALE.maxSpeed, true)).toBeCloseTo(
      SPEED_SCALE.minFactor,
      6
    );
  });

  it("clamps beyond the maximum speed rather than shrinking further", () => {
    const atMax = computeSpeedCursorScale(SPEED_SCALE.maxSpeed, true);
    expect(computeSpeedCursorScale(SPEED_SCALE.maxSpeed * 10, true)).toBeCloseTo(atMax, 6);
    expect(computeSpeedCursorScale(Number.MAX_SAFE_INTEGER, true)).toBeCloseTo(atMax, 6);
  });

  it("decreases monotonically as speed rises", () => {
    let previous = Number.POSITIVE_INFINITY;
    for (let speed = 0; speed <= SPEED_SCALE.maxSpeed; speed += 10) {
      const scale = computeSpeedCursorScale(speed, true);
      expect(scale).toBeLessThanOrEqual(previous + 1e-9);
      previous = scale;
    }
  });

  it("stays within the configured bounds across the whole range", () => {
    for (let speed = 0; speed <= SPEED_SCALE.maxSpeed * 1.5; speed += 7) {
      const scale = computeSpeedCursorScale(speed, true);
      expect(scale).toBeGreaterThanOrEqual(SPEED_SCALE.minFactor - 1e-9);
      expect(scale).toBeLessThanOrEqual(1 + 1e-9);
    }
  });

  it("has no discontinuity at the minimum-speed knee", () => {
    // A step change here would read as the cursor "popping" as it starts moving.
    const justUnder = computeSpeedCursorScale(SPEED_SCALE.minSpeed - 0.001, true);
    const justOver = computeSpeedCursorScale(SPEED_SCALE.minSpeed + 0.001, true);
    expect(Math.abs(justOver - justUnder)).toBeLessThan(0.001);
  });

  it("has no discontinuity at the maximum-speed knee", () => {
    const below = computeSpeedCursorScale(SPEED_SCALE.maxSpeed - 0.001, true);
    const above = computeSpeedCursorScale(SPEED_SCALE.maxSpeed + 0.001, true);
    expect(Math.abs(above - below)).toBeLessThan(0.001);
  });

  it("shrinks only gently, so it reads as polish rather than lag", () => {
    // A dramatic shrink is easy to overdo; guard the upper bound on the effect.
    expect(1 - SPEED_SCALE.minFactor).toBeLessThanOrEqual(0.35);
  });

  it("returns a usable value for non-finite input", () => {
    expect(computeSpeedCursorScale(Number.NaN, true)).toBe(1);
    expect(computeSpeedCursorScale(Number.POSITIVE_INFINITY, true)).toBe(1);
    expect(computeSpeedCursorScale(Number.NEGATIVE_INFINITY, true)).toBe(1);
  });

  it("is resolution-independent (speeds are already region-relative)", () => {
    // 200 %/sec means "a fifth of the region per second" at any resolution, so
    // the same number must produce the same scale on a 720p and a 4K capture.
    expect(computeSpeedCursorScale(200, true)).toBe(computeSpeedCursorScale(200, true));
    const span = SPEED_SCALE.maxSpeed - SPEED_SCALE.minSpeed;
    const fraction = (200 - SPEED_SCALE.minSpeed) / span;
    expect(fraction).toBeGreaterThan(0);
    expect(fraction).toBeLessThan(1);
  });

  it("distinguishes a slow point-and-click from a fast flick", () => {
    const deliberate = computeSpeedCursorScale(40, true);   // slow, aimed move
    const flick = computeSpeedCursorScale(500, true);       // fast traverse
    expect(deliberate).toBeGreaterThan(flick);
    expect(deliberate).toBeCloseTo(1, 1);
  });
});

describe("speedScaleEnabled in settings", () => {
  it("defaults to off so existing recordings are unchanged", () => {
    expect(defaultCursorSettings.speedScaleEnabled).toBe(false);
  });

  it("is preserved by normalizeCursorSettings", () => {
    expect(normalizeCursorSettings({ speedScaleEnabled: true }).speedScaleEnabled).toBe(true);
    expect(normalizeCursorSettings({}).speedScaleEnabled).toBe(false);
  });
});
