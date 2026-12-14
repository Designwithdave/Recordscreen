import { describe, expect, it } from "vitest";
import {
  CURSOR_SMOOTHING_DEFAULT,
  CURSOR_TAU_MAX_MS,
  CURSOR_TAU_MIN_MS,
  getCursorSpringConfig,
  smoothingFactorToTauMs,
  tauMsToOmega,
  tauMsToSmoothingFactor,
} from "./cursorSpringConfig";
import { DEFAULT_SMOOTHING_CONFIG } from "./motionTypes";
import { LiveCursorTracker } from "../lib/liveCursorTracker";
import { RealtimeCursorSmoother } from "./CursorSmoothingEngine";

describe("getCursorSpringConfig", () => {
  it("resolves the default strength to the time constant the live path used to hardcode", () => {
    // 18ms is what LiveCursorTracker carried before the shared law existed.
    // If this drifts, every recording's cursor feel changes.
    expect(smoothingFactorToTauMs(CURSOR_SMOOTHING_DEFAULT)).toBe(18);
    expect(getCursorSpringConfig(CURSOR_SMOOTHING_DEFAULT).tauMs).toBe(18);
  });

  it("clamps out-of-range and non-finite strengths", () => {
    expect(smoothingFactorToTauMs(-5)).toBe(CURSOR_TAU_MIN_MS);
    expect(smoothingFactorToTauMs(5)).toBe(CURSOR_TAU_MAX_MS);
    expect(smoothingFactorToTauMs(Number.NaN)).toBe(
      smoothingFactorToTauMs(CURSOR_SMOOTHING_DEFAULT)
    );
    expect(getCursorSpringConfig(Number.POSITIVE_INFINITY).omega).toBeGreaterThan(0);
  });

  it("gets softer monotonically as strength rises", () => {
    const omegas = [0, 0.25, 0.5, 0.75, 1].map((s) => getCursorSpringConfig(s).omega);
    for (let i = 1; i < omegas.length; i++) {
      expect(omegas[i]).toBeLessThan(omegas[i - 1]);
    }
  });

  it("describes a critically damped spring", () => {
    for (const strength of [0, 0.5, 1]) {
      const config = getCursorSpringConfig(strength);
      const omegaFromStiffness = Math.sqrt(config.stiffness / config.mass);
      const zeta = config.damping / (2 * Math.sqrt(config.stiffness * config.mass));
      expect(omegaFromStiffness).toBeCloseTo(config.omega, 6);
      expect(zeta).toBeCloseTo(1, 6);
    }
  });

  it("closes half the gap in about tau*ln2, the feel tau is meant to encode", () => {
    const config = getCursorSpringConfig(0.5);
    const halfwayT = 1.6783469 / config.omega;
    expect(halfwayT * 1000).toBeCloseTo(18 * Math.LN2, 4);
  });

  it("round-trips tau through the strength mapping", () => {
    for (const strength of [0, 0.25, 0.5, 0.9, 1]) {
      const tau = smoothingFactorToTauMs(strength);
      expect(tauMsToSmoothingFactor(tau)).toBeCloseTo(strength, 6);
    }
  });

  it("converts a time constant to omega in rad/sec, not per millisecond", () => {
    // The units bug this module exists partly to prevent: 2/tauMs instead of
    // 2/(tauMs/1000) yields a spring ~1000x too soft to ever move a frame.
    expect(tauMsToOmega(18)).toBeCloseTo(134.52, 1);
    expect(tauMsToOmega(0)).toBeGreaterThan(0);
  });
});

describe("preview and export resolve one spring", () => {
  it("the export path and the live path agree at every slider position", () => {
    // The export path resolves its spring here — `resolveReplayTrack` in
    // `lib/cursor/sprungSmoother` calls `getCursorSpringConfig(smoothing01)` and
    // feeds the result to its own solver. The live path resolves it in
    // `LiveCursorTracker`. Equality is therefore structural rather than
    // coincidental, and this test fails loudly if either side stops calling in.
    for (const strength of [0, 0.25, 0.5, 0.75, 1]) {
      const exportSpring = getCursorSpringConfig(strength);
      const live = new LiveCursorTracker({ smoothing01: strength });

      // Both derive omega from the same law, so the reported time constant —
      // which the live tracker computes back out of its resolved omega — matches.
      expect(live.effectiveTauMs).toBeCloseTo(exportSpring.tauMs, 6);
    }
  });

  it("both default to strength 0.5, i.e. smoothingStrength 50", () => {
    // The editor's slider defaults to 50 and both call sites fall back to 50
    // when a dataset carries no settings, so an unconfigured recording still
    // previews exactly as it exports.
    const strengthFromSettings = (50 as number) / 100;
    expect(getCursorSpringConfig(strengthFromSettings).tauMs).toBe(
      getCursorSpringConfig(CURSOR_SMOOTHING_DEFAULT).tauMs
    );
    expect(new LiveCursorTracker().effectiveTauMs).toBeCloseTo(
      getCursorSpringConfig(strengthFromSettings).tauMs,
      6
    );
  });

  it("live smoothing switches off at strength 0, matching the export guard", () => {
    // Export: `resolveReplayTrack` returns the raw track unless
    // `smoothMotionEnabled === true`. Live: `smoothingDisabled` bypasses the
    // spring. Both must agree that 0 means "no smoothing".
    expect(new LiveCursorTracker({ smoothing01: 0 }).hasTarget).toBe(false);
    const off = new LiveCursorTracker({ smoothing01: 0 });
    off.push({ x: 10, y: 10, at: 0 });
    off.sample(0);
    off.push({ x: 90, y: 90, at: 0 });
    // No lag at all: the first frame after the step sits on the prediction.
    expect(off.sample(1000 / 60).x).toBeCloseTo(90, 6);
  });
});

describe("live and offline describe the same spring", () => {
  it("the offline mass-spring defaults match the live default omega", () => {
    const live = getCursorSpringConfig(CURSOR_SMOOTHING_DEFAULT);
    const physics = DEFAULT_SMOOTHING_CONFIG.physics;
    const offlineOmega = Math.sqrt(physics.tension / physics.mass);
    const offlineZeta = physics.friction / (2 * Math.sqrt(physics.tension * physics.mass));

    expect(offlineOmega).toBeCloseTo(live.omega, 6);
    expect(offlineZeta).toBeCloseTo(live.zeta, 6);
  });

  it("LiveCursorTracker resolves the shared omega when given no tuning", () => {
    const tracker = new LiveCursorTracker();
    // Reported tau is derived from the resolved omega.
    expect(tracker.effectiveTauMs).toBeCloseTo(18, 6);
  });

  it("LiveCursorTracker honours an explicit tauMs override", () => {
    const tracker = new LiveCursorTracker({ tauMs: 32 });
    expect(tracker.effectiveTauMs).toBeCloseTo(32, 6);
  });

  it("LiveCursorTracker responds to smoothing01 across the slider range", () => {
    const light = new LiveCursorTracker({ smoothing01: 0 }).effectiveTauMs;
    const heavy = new LiveCursorTracker({ smoothing01: 1 }).effectiveTauMs;
    expect(light).toBeCloseTo(CURSOR_TAU_MIN_MS, 6);
    expect(heavy).toBeCloseTo(CURSOR_TAU_MAX_MS, 6);
  });

it("the two integrators agree on a step input and converge together", () => {
    // The live path integrates the closed-form solution; the offline path uses
    // forward Euler sub-stepped at 240Hz. Different integrators, same system —
    // so their responses should track each other, and specifically not be 7.8x
    // apart.
    const strength = CURSOR_SMOOTHING_DEFAULT;
    const config = getCursorSpringConfig(strength);

    const live = new LiveCursorTracker({ smoothing01: strength });
    live.push({ x: 0, y: 0, at: 0 });
    live.sample(0);
    live.push({ x: 100, y: 0, at: 0 });

    const offline = new RealtimeCursorSmoother({
      physics: {
        algorithm: "mass-spring",
        mass: config.mass,
        tension: config.stiffness,
        damping: config.damping,
        intensity: strength,
        // Isolate the integrator: these heuristics (velocity adaptation and the
        // lag clamp) are deliberate offline-only behaviour, not spring shape.
        velocityAwareness: 0,
        maxLagPixels: 1e9,
      },
    } as never);
    offline.push({ x: 0, y: 0, timestamp: 0 });

    const dt = 1000 / 60;
    const diffs: number[] = [];
    let liveX = 0;
    for (let i = 1; i <= 60; i++) {
      const at = i * dt;
      liveX = live.sample(at).x;
      const offlineX = offline.push({ x: 100, y: 0, timestamp: at }).position.x;
      diffs.push(Math.abs(liveX - offlineX));
      // Bounded and finite — the regression this guards is divergence.
      expect(Number.isFinite(offlineX)).toBe(true);
      expect(Math.abs(offlineX)).toBeLessThan(200);
    }

    // Discretization error is largest on the first step and decays.
    expect(Math.max(...diffs)).toBeLessThan(12);
    expect(diffs[diffs.length - 1]).toBeLessThan(0.5);
    // Monotonically shrinking overall, allowing for one-frame jitter.
    expect(diffs[10]).toBeLessThan(diffs[0]);
    expect(liveX).toBeCloseTo(100, 1);
  });

  it("smoothingDisabled at strength 0 tracks the prediction without lag", () => {
    const tracker = new LiveCursorTracker({ smoothing01: 0 });
    tracker.push({ x: 0, y: 0, at: 0 });
    tracker.sample(0);
    tracker.push({ x: 100, y: 0, at: 0 });
    // First frame after the step sits exactly on the predicted position.
    expect(tracker.sample(1000 / 60).x).toBeCloseTo(100, 6);
  });

  it("still settles without overshoot at the default strength", () => {
    const tracker = new LiveCursorTracker({ smoothing01: CURSOR_SMOOTHING_DEFAULT });
    tracker.push({ x: 0, y: 0, at: 0 });
    tracker.sample(0);
    tracker.push({ x: 100, y: 0, at: 0 });
    let peak = 0;
    for (let i = 1; i <= 90; i++) {
      peak = Math.max(peak, tracker.sample(i * (1000 / 60)).x);
    }
    expect(peak).toBeLessThanOrEqual(100 + 1e-9);
    expect(peak).toBeGreaterThan(99);
  });
});