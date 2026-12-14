/**
 * Cursor input event mapping — regression tests.
 *
 * These cover the three conversions that stand between a native uIOhook event
 * and a `CursorSample` in cursor.json. Each one guards a decision that is
 * unverifiable at the call site and silently wrong when mistaken:
 *
 *   1. `resolveEventTimestampMs` — uIOhook's `time` field is typed a bare
 *      `number` with no documented unit in the package. Reading it as epoch
 *      milliseconds when it is not does not throw and does not invalidate the
 *      dataset; it just places every click at the wrong point in the recording,
 *      which moves the Smart Zoom keyframes with it.
 *
 *   2. `normalizeButton` — upstream types `button` as `unknown`, so it cannot be
 *      cast without inventing a value.
 *
 *   3. `mapWheelToScrollDelta` — the OS reports positive wheel deltas as
 *      "away from the user" (scroll up), the exact opposite of the `scrollDelta`
 *      convention in `CursorSample`, which is positive = down. A sign error here
 *      makes zoom move the wrong way on every scroll.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../logger", () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}));

import {
  mapWheelToScrollDelta,
  normalizeButton,
  resetTimestampCalibrationLog,
  resolveEventTimestampMs,
} from "../cursorInputEvents";

// A fixed wall-clock instant, so "plausible epoch" is unambiguous in tests.
const NOW = 1_700_000_000_000;

beforeEach(() => {
  resetTimestampCalibrationLog();
});

// ── Timestamp resolution ───────────────────────────────────────────────────

describe("resolveEventTimestampMs", () => {
  it("uses event.time when it agrees with wall-clock receipt", () => {
    // Arrived 4ms after the event was stamped by the OS.
    expect(resolveEventTimestampMs(NOW - 4, NOW)).toBe(NOW - 4);
  });

  it("falls back to receipt time when time is not an epoch value", () => {
    // A monotonic reading (small, near process start) must not be mistaken for
    // epoch milliseconds — that would date every click to 1970.
    expect(resolveEventTimestampMs(4, NOW)).toBe(NOW);
  });

  it("falls back when time is far in the future", () => {
    // Outside the 5-minute plausibility window. A `time` ten minutes ahead of
    // receipt is not a lagging delivery, it is a different clock.
    expect(resolveEventTimestampMs(NOW + 10 * 60 * 1000, NOW)).toBe(NOW);
  });

  it("tolerates delivery lag inside the plausibility window", () => {
    // Well inside the window: a main-process stall must not throw away a real
    // hardware timestamp just because it arrived late.
    expect(resolveEventTimestampMs(NOW - 4 * 60 * 1000, NOW)).toBe(NOW - 4 * 60 * 1000);
  });

  it("falls back when time is absent or not a finite number", () => {
    expect(resolveEventTimestampMs(undefined, NOW)).toBe(NOW);
    expect(resolveEventTimestampMs(null, NOW)).toBe(NOW);
    expect(resolveEventTimestampMs(NaN, NOW)).toBe(NOW);
    expect(resolveEventTimestampMs(Infinity, NOW)).toBe(NOW);
    expect(resolveEventTimestampMs("1700000000000", NOW)).toBe(NOW);
  });

  it("accepts the receipt instant itself rather than rejecting it", () => {
    // Zero delivery lag is the common case and must not fall through to the
    // same branch — the value is identical either way, but the calibration log
    // reports which interpretation was used.
    expect(resolveEventTimestampMs(NOW, NOW)).toBe(NOW);
  });
});

// ── Button normalization ───────────────────────────────────────────────────

describe("normalizeButton", () => {
  it("passes through the standard button numbers", () => {
    expect(normalizeButton(1)).toBe(1);
    expect(normalizeButton(2)).toBe(2);
    expect(normalizeButton(3)).toBe(3);
  });

  it("accepts a numeric string, as some builds deliver it", () => {
    expect(normalizeButton("2")).toBe(2);
    expect(normalizeButton(" 3 ")).toBe(3);
  });

  it("rejects anything it cannot identify rather than guessing", () => {
    // A confident wrong button number is worse than none: it would mark a
    // right-click as a middle-click in the persisted dataset.
    expect(normalizeButton(0)).toBeUndefined();
    expect(normalizeButton(4)).toBeUndefined();
    expect(normalizeButton(1.5)).toBeUndefined();
    expect(normalizeButton("left")).toBeUndefined();
    expect(normalizeButton(undefined)).toBeUndefined();
    expect(normalizeButton(null)).toBeUndefined();
    expect(normalizeButton({})).toBeUndefined();
  });
});

// ── Wheel mapping ──────────────────────────────────────────────────────────

describe("mapWheelToScrollDelta", () => {
  const VERTICAL = 3; // WheelDirection.VERTICAL in uiohook-napi 1.5.x
  const HORIZONTAL = 4; // WheelDirection.HORIZONTAL

  it("negates a positive wheel amount, because positive means away from the user", () => {
    // OS convention: positive delta = rotate away = content scrolls up.
    // CursorSample convention: positive scrollDelta = down. Hence the flip.
    expect(mapWheelToScrollDelta({ amount: 1, direction: VERTICAL })).toBe(-100);
    expect(mapWheelToScrollDelta({ amount: -1, direction: VERTICAL })).toBe(100);
  });

  it("scales magnitude by the reported notch count", () => {
    expect(mapWheelToScrollDelta({ amount: 1, clicks: 3, direction: VERTICAL })).toBe(-300);
    expect(mapWheelToScrollDelta({ amount: -1, clicks: 2, direction: VERTICAL })).toBe(200);
  });

  it("derives direction from the rotation angle when amount is missing", () => {
    expect(mapWheelToScrollDelta({ rotation: 120, direction: VERTICAL })).toBe(-100);
    expect(mapWheelToScrollDelta({ rotation: -120, direction: VERTICAL })).toBe(100);
  });

  it("never reports a sub-notch scroll", () => {
    // A fractional wheel delta still moves the content by a whole notch.
    expect(mapWheelToScrollDelta({ amount: 0.3, direction: VERTICAL })).toBe(-100);
  });

  it("reports a zero delta for horizontal wheels but keeps the event", () => {
    // Horizontal scrolling has no vertical distance to express; returning 0 (not
    // dropping the event) preserves the fact that the user scrolled at all.
    expect(mapWheelToScrollDelta({ amount: 1, direction: HORIZONTAL })).toBe(0);
  });

  it("treats a missing direction as vertical", () => {
    expect(mapWheelToScrollDelta({ amount: 1 })).toBe(-100);
  });

  it("reports zero when there is no usable magnitude", () => {
    expect(mapWheelToScrollDelta({})).toBe(0);
    expect(mapWheelToScrollDelta({ amount: 0, rotation: 0, clicks: 0 })).toBe(0);
    expect(mapWheelToScrollDelta({ amount: NaN, rotation: undefined })).toBe(0);
  });
});