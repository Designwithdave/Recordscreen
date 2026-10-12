import { describe, it, expect } from "vitest";
import {
  evaluateSceneTransition,
  isTransitionComplete,
  clampTransitionDuration,
  sceneTransitionMotionSpec,
  easeInOutCubic,
  SCENE_TRANSITION_EASING,
  ZOOM_IN_SCALE,
  ZOOM_OUT_SCALE,
} from "@/lib/sceneTransitions";
import type { SceneTransitionType } from "@/types/scene";

const ALL: SceneTransitionType[] = [
  "none",
  "fade",
  "crossfade",
  "slide-left",
  "slide-right",
  "zoom",
  "dip-to-black",
];

const DUR = 400;
const at = (t: SceneTransitionType, ms: number) => evaluateSceneTransition(t, DUR, ms);

/**
 * Slides move layers off-screen rather than fading them, so their opacity stays
 * pinned at 1 and the generic opacity-based invariants below do not apply to
 * them. Visibility comes from the offset instead.
 */
const OPAQUE_THROUGHOUT: SceneTransitionType[] = ["slide-left", "slide-right"];
const isSlide = (t: SceneTransitionType) => OPAQUE_THROUGHOUT.includes(t);

describe("evaluateSceneTransition", () => {
  it("settles on the incoming scene for every transition", () => {
    for (const t of ALL) {
      const s = at(t, DUR);
      expect(s.finished, t).toBe(true);
      expect(s.incoming.opacity, t).toBe(1);
      if (!isSlide(t)) {
        expect(s.outgoing.opacity, t).toBe(0);
      }
      expect(s.progress, t).toBe(1);
    }
  });

  it("starts on the outgoing scene for every transition except a cut", () => {
    for (const t of ALL) {
      const s = at(t, 0);
      if (t === "none") {
        // A cut is instantaneous — at t=0 it has already happened.
        expect(s.incoming.opacity, t).toBe(1);
        continue;
      }
      expect(s.outgoing.opacity, t).toBe(1);
      if (!isSlide(t)) {
        expect(s.incoming.opacity, t).toBe(0);
      }
      // A slide starts with the incoming layer parked off-screen.
      if (isSlide(t)) {
        expect(Math.abs(s.incoming.offsetX), t).toBe(1);
        expect(Math.abs(s.outgoing.offsetX), t).toBeCloseTo(0, 10);
      }
    }
  });

  it("treats a zero or negative duration as a cut rather than NaN", () => {
    for (const duration of [0, -50, NaN]) {
      const s = evaluateSceneTransition("crossfade", duration, 10);
      expect(Number.isNaN(s.progress), String(duration)).toBe(false);
      expect(Number.isNaN(s.incoming.opacity), String(duration)).toBe(false);
      expect(s.finished, String(duration)).toBe(true);
      expect(s.incoming.opacity).toBe(1);
    }
  });

  it("clamps out-of-range elapsed times", () => {
    expect(at("crossfade", -100).progress).toBe(0);
    expect(at("crossfade", 99_999).progress).toBe(1);
  });

  it("gives fade a gap at the midpoint, crossfade an overlap", () => {
    // The distinction between the two is the entire reason both exist.
    const fadeMid = at("fade", DUR / 2);
    expect(fadeMid.outgoing.opacity).toBe(0);
    expect(fadeMid.incoming.opacity).toBe(0);

    const crossMid = at("crossfade", DUR / 2);
    expect(crossMid.outgoing.opacity).toBeGreaterThan(0);
    expect(crossMid.incoming.opacity).toBeGreaterThan(0);
  });

  it("sums to one across the crossfade midpoint", () => {
    const s = at("crossfade", DUR / 2);
    expect(s.outgoing.opacity + s.incoming.opacity).toBeCloseTo(1, 5);
  });

  it("slides the outgoing layer fully off before the incoming arrives", () => {
    const left = at("slide-left", DUR);
    expect(left.outgoing.offsetX).toBe(-1);
    expect(left.incoming.offsetX).toBeCloseTo(0, 10);

    // At the midpoint each layer is half a frame away in opposite directions.
    const mid = at("slide-left", DUR / 2);
    expect(mid.outgoing.offsetX).toBeLessThan(0);
    expect(mid.incoming.offsetX).toBeGreaterThan(0);
  });

  it("mirrors the slide direction", () => {
    expect(at("slide-right", DUR).outgoing.offsetX).toBe(1);
    const mid = at("slide-right", DUR / 2);
    expect(mid.outgoing.offsetX).toBeGreaterThan(0);
    expect(mid.incoming.offsetX).toBeLessThan(0);
  });

  it("keeps both slide layers fully opaque throughout", () => {
    const mid = at("slide-left", DUR / 2);
    expect(mid.outgoing.opacity).toBe(1);
    expect(mid.incoming.opacity).toBe(1);
  });

  it("zooms the outgoing layer in and the incoming layer out", () => {
    const mid = at("zoom", DUR / 2);
    expect(mid.outgoing.scale).toBeGreaterThan(1);
    expect(mid.incoming.scale).toBeLessThan(1);

    // The outgoing shot must stay inside the frame, or the zoom reveals the
    // background around its edges.
    expect(mid.outgoing.scale).toBeLessThanOrEqual(ZOOM_OUT_SCALE);
    expect(mid.incoming.scale).toBeGreaterThanOrEqual(ZOOM_IN_SCALE);
  });

  it("rises and falls the black wash only for dip-to-black", () => {
    for (const t of ALL) {
      if (t === "dip-to-black") continue;
      expect(at(t, DUR / 2).blackOverlay, t).toBe(0);
    }

    const dip = at("dip-to-black", DUR / 2);
    expect(dip.blackOverlay).toBeCloseTo(1, 5);
  });

  it("swaps the active layer at the midpoint of a dip-to-black", () => {
    expect(at("dip-to-black", DUR / 4).outgoing.opacity).toBe(1);
    expect(at("dip-to-black", DUR / 4).incoming.opacity).toBe(0);
    expect(at("dip-to-black", (DUR * 3) / 4).incoming.opacity).toBe(1);
  });

  it("never produces a non-finite value, for any type at any time", () => {
    for (const t of ALL) {
      for (let ms = 0; ms <= DUR; ms += 10) {
        const s = at(t, ms);
        for (const [label, phase] of [["out", s.outgoing], ["in", s.incoming]] as const) {
          expect(Number.isFinite(phase.opacity), `${t}@${ms} ${label}.opacity`).toBe(true);
          expect(Number.isFinite(phase.scale), `${t}@${ms} ${label}.scale`).toBe(true);
          expect(Number.isFinite(phase.offsetX), `${t}@${ms} ${label}.offsetX`).toBe(true);
        }
        expect(Number.isFinite(s.blackOverlay), `${t}@${ms} black`).toBe(true);
      }
    }
  });

  it("keeps opacity inside 0..1 for every type", () => {
    for (const t of ALL) {
      for (let ms = 0; ms <= DUR; ms += 5) {
        const s = at(t, ms);
        for (const phase of [s.outgoing, s.incoming]) {
          expect(phase.opacity).toBeGreaterThanOrEqual(0);
          expect(phase.opacity).toBeLessThanOrEqual(1);
        }
        expect(s.blackOverlay).toBeGreaterThanOrEqual(0);
        expect(s.blackOverlay).toBeLessThanOrEqual(1);
      }
    }
  });
});

describe("isTransitionComplete", () => {
  it("is immediately true for a cut", () => {
    expect(isTransitionComplete("none", DUR, 0)).toBe(true);
  });

  it("is true once elapsed reaches the duration", () => {
    expect(isTransitionComplete("fade", DUR, DUR - 1)).toBe(false);
    expect(isTransitionComplete("fade", DUR, DUR)).toBe(true);
  });

  it("is true for a zero duration so the caller never waits", () => {
    expect(isTransitionComplete("zoom", 0, 0)).toBe(true);
  });
});

describe("clampTransitionDuration", () => {
  it("clamps to the offered range", () => {
    expect(clampTransitionDuration(5)).toBe(60);
    expect(clampTransitionDuration(99_999)).toBe(1000);
  });

  it("rounds and survives non-finite input", () => {
    expect(clampTransitionDuration(249.6)).toBe(250);
    expect(Number.isFinite(clampTransitionDuration(NaN))).toBe(true);
  });
});

describe("sceneTransitionMotionSpec", () => {
  it("expresses offsets as percentages for the DOM", () => {
    const spec = sceneTransitionMotionSpec("slide-left", DUR, DUR);
    expect(spec.outgoing.x).toBe("-100.0000%");
    expect(spec.incoming.x).toBe("0.0000%");
  });

  it("reports the same easing token as the canvas curve", () => {
    expect(sceneTransitionMotionSpec("fade", DUR, 0).ease).toBe(SCENE_TRANSITION_EASING);
  });

  it("converts ms to seconds for framer-motion", () => {
    expect(sceneTransitionMotionSpec("fade", 400, 0).durationSec).toBe(0.4);
  });

  it("agrees with the canvas state it is derived from", () => {
    for (const t of ALL) {
      for (const ms of [0, 100, 200, 400]) {
        const state = evaluateSceneTransition(t, DUR, ms);
        const motion = sceneTransitionMotionSpec(t, DUR, ms);
        expect(motion.outgoing.opacity, `${t}@${ms}`).toBeCloseTo(state.outgoing.opacity, 10);
        expect(motion.incoming.opacity, `${t}@${ms}`).toBeCloseTo(state.incoming.opacity, 10);
        expect(motion.blackOverlay, `${t}@${ms}`).toBeCloseTo(state.blackOverlay, 10);
      }
    }
  });
});

describe("easeInOutCubic", () => {
  it("is anchored at both ends and symmetric about the midpoint", () => {
    expect(easeInOutCubic(0)).toBe(0);
    expect(easeInOutCubic(1)).toBe(1);
    expect(easeInOutCubic(0.5)).toBeCloseTo(0.5, 6);
    expect(easeInOutCubic(0.25) + easeInOutCubic(0.75)).toBeCloseTo(1, 6);
  });

  it("clamps out-of-range input", () => {
    expect(easeInOutCubic(-1)).toBe(0);
    expect(easeInOutCubic(2)).toBe(1);
    expect(easeInOutCubic(NaN)).toBe(0);
  });

  it("is monotonic", () => {
    let prev = -1;
    for (let t = 0; t <= 1.0001; t += 0.01) {
      const v = easeInOutCubic(t);
      expect(v).toBeGreaterThanOrEqual(prev);
      prev = v;
    }
  });
});