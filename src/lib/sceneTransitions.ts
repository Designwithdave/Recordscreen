/**
 * sceneTransitions.ts
 *
 * Animation model for cutting between capture scenes.
 *
 * The seven `SceneTransitionType` values in `types/scene.ts` were pure config —
 * written by `SceneInspector`, read by nothing — so every scene switch was an
 * instant source swap. This module is the missing half: one description of what
 * each transition does, in a form both renderers can consume.
 *
 *   Preview (DOM):     SceneTransitionLayer → evaluateSceneTransition → style
 *   Export (canvas):   frameRenderer      → evaluateSceneTransition → drawImage
 *
 * The single most important property here is that both paths call the *same*
 * function. `drawSpotlight` and `drawClickAnimation` already exist for exactly
 * this reason (see their doc comments): when the live preview and the exported
 * file disagree, it reads as a bug, and the drift is invisible until someone
 * exports. Describing a transition twice — once in variants, once in canvas
 * draws — guarantees that drift.
 */

import type { SceneTransitionType } from "@/types/scene";

/** Every transition collapses onto one of these underlying behaviours. */
export type SceneTransitionKind = "cut" | "fade" | "crossfade" | "slide" | "zoom" | "dipToBlack";

export const SCENE_TRANSITION_KINDS: Record<SceneTransitionType, SceneTransitionKind> = {
  none: "cut",
  fade: "fade",
  crossfade: "crossfade",
  "slide-left": "slide",
  "slide-right": "slide",
  zoom: "zoom",
  "dip-to-black": "dipToBlack",
};

/**
 * Easing shared by every transition, as a cubic-bezier string for the DOM and
 * as a function for canvas. They are the same curve: framer-motion and CSS
 * evaluate cubic-bezier(0.65, 0, 0.35, 1), and `easeInOutCubic` is the standard
 * closed-form approximation of it.
 */
export const SCENE_TRANSITION_EASING = "cubic-bezier(0.65, 0, 0.35, 1)";

export function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

/** Canvas-side equivalent of `SCENE_TRANSITION_EASING`. */
export function easeInOutCubic(t: number): number {
  const c = clamp01(t);
  return c < 0.5 ? 4 * c * c * c : 1 - Math.pow(-2 * c + 2, 3) / 2;
}

/**
 * How far the transition zooms the outgoing layer before it leaves.
 * Zooming *in* rather than out keeps the outgoing shot filling the frame for the
 * whole transition, so a zoom never reveals background around the edges.
 */
export const ZOOM_OUT_SCALE = 1.12;
export const ZOOM_IN_SCALE = 0.88;

/**
 * One layer's transform at a point in the transition.
 *
 * Offsets are fractions of the layer's own size (so `1` is one full width
 * across), which keeps them resolution-independent — the same values work on a
 * 720p preview and a 4K export without a `shortEdge` term.
 */
export interface SceneTransitionPhase {
  /** 0 = fully transparent, 1 = fully opaque. */
  opacity: number;
  /** Uniform scale multiplier, 1 = unscaled. */
  scale: number;
  /** Horizontal offset as a fraction of layer width. */
  offsetX: number;
}

/** Where a black wash sits, in the same 0–1 space as everything else. */
export interface SceneTransitionState {
  /** Normalised time, 0–1. */
  progress: number;
  /** The layer being replaced. */
  outgoing: SceneTransitionPhase;
  /** The layer replacing it. */
  incoming: SceneTransitionPhase;
  /** Black wash over the whole surface, 0–1. 0 for every non-dip transition. */
  blackOverlay: number;
  /** True once the incoming layer is fully settled and the swap can be dropped. */
  finished: boolean;
}

const OPAQUE: SceneTransitionPhase = { opacity: 1, scale: 1, offsetX: 0 };
const TRANSPARENT: SceneTransitionPhase = { opacity: 0, scale: 1, offsetX: 0 };

/**
 * Resolve a transition to concrete transforms at `elapsedMs`.
 *
 * The two-layer model (one outgoing, one incoming) is what lets crossfade and
 * slide actually overlap; a single-layer fade cannot express them.
 */
export function evaluateSceneTransition(
  type: SceneTransitionType,
  durationMs: number,
  elapsedMs: number
): SceneTransitionState {
  // A zero/negative duration is a cut, not a division by zero producing NaN —
  // SCENE_DEFAULTS and the inspector both allow 0, and NaN transforms silently
  // drop the element rather than throwing.
  const progress = durationMs > 0 ? clamp01(elapsedMs / durationMs) : 1;
  const p = easeInOutCubic(progress);
  const finished = progress >= 1;

  const base: SceneTransitionState = {
    progress,
    outgoing: { ...OPAQUE },
    incoming: { ...TRANSPARENT },
    blackOverlay: 0,
    finished,
  };

  // Every case below is evaluated at p = 1 as well as at p < 1, rather than
  // short-circuiting to a "settled" pose when finished. A slide then reports the
  // outgoing layer as having travelled a full frame off-screen instead of
  // snapping its offset to zero, so the function stays a pure description of the
  // transition at any time; `opacity` alone decides what a renderer shows.
  switch (SCENE_TRANSITION_KINDS[type]) {
    case "cut":
      return { ...base, outgoing: { ...TRANSPARENT }, incoming: { ...OPAQUE } };

    // A fade *through* nothing: the outgoing is gone before the incoming
    // arrives, so there is a beat of empty frame at the midpoint. That is what
    // separates it from a crossfade, which keeps both layers up throughout.
    case "fade":
      return {
        ...base,
        outgoing: { ...base.outgoing, opacity: 1 - clamp01(p / 0.5) },
        incoming: { ...base.incoming, opacity: clamp01((p - 0.5) / 0.5) },
      };

    // Full overlap: both layers are at full opacity in the middle, so the
    // blend is visible the whole way across.
    case "crossfade":
      return {
        ...base,
        outgoing: { ...base.outgoing, opacity: 1 - p },
        incoming: { ...base.incoming, opacity: p },
      };

    case "slide": {
      const direction = type === "slide-right" ? 1 : -1;
      return {
        ...base,
        outgoing: { ...OPAQUE, offsetX: direction * p },
        incoming: { ...OPAQUE, offsetX: direction * (p - 1) },
      };
    }

    case "zoom":
      return {
        ...base,
        outgoing: {
          opacity: 1 - p,
          scale: 1 + (ZOOM_OUT_SCALE - 1) * p,
          offsetX: 0,
        },
        incoming: {
          opacity: p,
          scale: ZOOM_IN_SCALE + (1 - ZOOM_IN_SCALE) * p,
          offsetX: 0,
        },
      };

    // The outgoing layer holds full opacity while black rises over it — an
    // opaque dissolve rather than a dissolve *of* the layer, which is the
    // difference between cutting to black and fading to black.
    case "dipToBlack":
      return {
        ...base,
        blackOverlay: p < 0.5 ? p * 2 : (1 - p) * 2,
        outgoing: { ...OPAQUE, opacity: p < 0.5 ? 1 : 0 },
        incoming: { ...OPAQUE, opacity: p < 0.5 ? 0 : 1 },
      };
  }
}

/**
 * Convenience for callers that only want to know whether anything is moving.
 * A `none` transition is finished at t=0; everything else needs its duration.
 */
export function isTransitionComplete(
  type: SceneTransitionType,
  durationMs: number,
  elapsedMs: number
): boolean {
  if (type === "none") return true;
  if (durationMs <= 0) return true;
  return elapsedMs >= durationMs;
}

/** Clamp a user-authored transition duration to the range the UI offers. */
export const TRANSITION_DURATION_MIN_MS = 60;
export const TRANSITION_DURATION_MAX_MS = 1000;

export function clampTransitionDuration(ms: number): number {
  if (!Number.isFinite(ms)) return TRANSITION_DURATION_MIN_MS;
  return Math.min(TRANSITION_DURATION_MAX_MS, Math.max(TRANSITION_DURATION_MIN_MS, Math.round(ms)));
}

/**
 * The same state expressed for framer-motion.
 *
 * `x` is a percentage string because framer-motion resolves `x`/`y` against the
 * element's own box — the same "fraction of layer size" convention the canvas
 * path uses, so no pixel measurement is needed on either side.
 */
export interface SceneTransitionMotionSpec {
  durationSec: number;
  ease: string;
  outgoing: { opacity: number; x: string; scale: number };
  incoming: { opacity: number; x: string; scale: number };
  blackOverlay: number;
  finished: boolean;
}

export function sceneTransitionMotionSpec(
  type: SceneTransitionType,
  durationMs: number,
  elapsedMs: number
): SceneTransitionMotionSpec {
  const state = evaluateSceneTransition(type, durationMs, elapsedMs);
  const pct = (value: number) => `${(value * 100).toFixed(4)}%`;
  return {
    durationSec: Math.max(0, durationMs) / 1000,
    ease: SCENE_TRANSITION_EASING,
    outgoing: {
      opacity: state.outgoing.opacity,
      x: pct(state.outgoing.offsetX),
      scale: state.outgoing.scale,
    },
    incoming: {
      opacity: state.incoming.opacity,
      x: pct(state.incoming.offsetX),
      scale: state.incoming.scale,
    },
    blackOverlay: state.blackOverlay,
    finished: state.finished,
  };
}