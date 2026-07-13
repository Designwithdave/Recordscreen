import type { AnimationKeyframe, AnimationPreset } from "../types";
import type { ZoomEasing } from "@/lib/zoomKeyframes";

export interface KeyframeState {
  x: number;
  y: number;
  scaleX: number;
  scaleY: number;
  rotation: number;
  opacity: number;
  fillColor: string;
  strokeColor: string;
  blurRadius: number;
  strokeWidth: number;
  glowOpacity: number;
}

const DEFAULT_STATE: KeyframeState = {
  x: 0.5,
  y: 0.5,
  scaleX: 1,
  scaleY: 1,
  rotation: 0,
  opacity: 1,
  fillColor: "#3b82f6",
  strokeColor: "#1e40af",
  blurRadius: 0,
  strokeWidth: 2,
  glowOpacity: 0,
};

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function lerpColor(a: string, b: string, t: number): string {
  const aR = parseInt(a.slice(1, 3), 16);
  const aG = parseInt(a.slice(3, 5), 16);
  const aB = parseInt(a.slice(5, 7), 16);
  const bR = parseInt(b.slice(1, 3), 16);
  const bG = parseInt(b.slice(3, 5), 16);
  const bB = parseInt(b.slice(5, 7), 16);
  const red = Math.round(lerp(aR, bR, t));
  const green = Math.round(lerp(aG, bG, t));
  const blue = Math.round(lerp(aB, bB, t));
  return `#${red.toString(16).padStart(2, "0")}${green.toString(16).padStart(2, "0")}${blue.toString(16).padStart(2, "0")}`;
}

function easingFn(easing: ZoomEasing, t: number): number {
  switch (easing) {
    case "linear":
      return t;
    case "easeIn":
      return t * t;
    case "easeOut":
      return t * (2 - t);
    case "easeInOut":
      return t < 0.5 ? 2 * t * t : -1 + (4 - 2 * t) * t;
    default:
      return t;
  }
}

export function evaluateKeyframes(
  keyframes: AnimationKeyframe[],
  time: number,
  baseState: Partial<KeyframeState> = {}
): KeyframeState {
  if (keyframes.length === 0) {
    return { ...DEFAULT_STATE, ...baseState };
  }

  const sorted = [...keyframes].sort((a, b) => a.time - b.time);

  if (time <= sorted[0].time) {
    return mergeState(sorted[0], { ...DEFAULT_STATE, ...baseState });
  }

  if (time >= sorted[sorted.length - 1].time) {
    return mergeState(sorted[sorted.length - 1], { ...DEFAULT_STATE, ...baseState });
  }

  for (let i = 0; i < sorted.length - 1; i++) {
    const a = sorted[i];
    const b = sorted[i + 1];
    if (time >= a.time && time <= b.time) {
      const duration = b.time - a.time;
      if (duration <= 0) return mergeState(a, { ...DEFAULT_STATE, ...baseState });
      const rawT = (time - a.time) / duration;
      const t = easingFn(a.easing ?? b.easing ?? "linear", rawT);
      return interpolateKeyframes(a, b, t, { ...DEFAULT_STATE, ...baseState });
    }
  }

  return { ...DEFAULT_STATE, ...baseState };
}

function mergeState(
  kf: AnimationKeyframe,
  fallback: KeyframeState
): KeyframeState {
  return {
    x: kf.x ?? fallback.x,
    y: kf.y ?? fallback.y,
    scaleX: kf.scaleX ?? fallback.scaleX,
    scaleY: kf.scaleY ?? fallback.scaleY,
    rotation: kf.rotation ?? fallback.rotation,
    opacity: kf.opacity ?? fallback.opacity,
    fillColor: kf.fillColor ?? fallback.fillColor,
    strokeColor: kf.strokeColor ?? fallback.strokeColor,
    blurRadius: kf.blurRadius ?? fallback.blurRadius,
    strokeWidth: kf.strokeWidth ?? fallback.strokeWidth,
    glowOpacity: fallback.glowOpacity,
  };
}

function interpolateKeyframes(
  a: AnimationKeyframe,
  b: AnimationKeyframe,
  t: number,
  fallback: KeyframeState
): KeyframeState {
  return {
    x: lerp(a.x ?? fallback.x, b.x ?? fallback.x, t),
    y: lerp(a.y ?? fallback.y, b.y ?? fallback.y, t),
    scaleX: lerp(a.scaleX ?? fallback.scaleX, b.scaleX ?? fallback.scaleX, t),
    scaleY: lerp(a.scaleY ?? fallback.scaleY, b.scaleY ?? fallback.scaleY, t),
    rotation: lerp(a.rotation ?? fallback.rotation, b.rotation ?? fallback.rotation, t),
    opacity: lerp(a.opacity ?? fallback.opacity, b.opacity ?? fallback.opacity, t),
    fillColor: lerpColor(a.fillColor ?? fallback.fillColor, b.fillColor ?? fallback.fillColor, t),
    strokeColor: lerpColor(a.strokeColor ?? fallback.strokeColor, b.strokeColor ?? fallback.strokeColor, t),
    blurRadius: lerp(a.blurRadius ?? fallback.blurRadius, b.blurRadius ?? fallback.blurRadius, t),
    strokeWidth: lerp(a.strokeWidth ?? fallback.strokeWidth, b.strokeWidth ?? fallback.strokeWidth, t),
    glowOpacity: fallback.glowOpacity,
  };
}

type PresetEvalConfig = {
  preset: AnimationPreset;
  progress: number;
  duration: number;
};

export function evaluatePreset(config: PresetEvalConfig): Partial<KeyframeState> {
  const { preset, progress, duration } = config;
  const t = Math.min(1, Math.max(0, progress / duration));

  switch (preset) {
    case "none":
      return {};

    case "fadeIn":
      return { opacity: t };

    case "fadeOut":
      return { opacity: 1 - t };

    case "slideInLeft":
      return {
        x: lerp(-0.2, 0, easingFn("easeOut", t)),
        opacity: t,
      };

    case "slideInRight":
      return {
        x: lerp(0.2, 0, easingFn("easeOut", t)),
        opacity: t,
      };

    case "slideInUp":
      return {
        y: lerp(0.2, 0, easingFn("easeOut", t)),
        opacity: t,
      };

    case "slideInDown":
      return {
        y: lerp(-0.2, 0, easingFn("easeOut", t)),
        opacity: t,
      };

    case "pop": {
      const popT = easingFn("easeOut", t);
      return {
        scaleX: lerp(0, 1.15, popT) * (t >= 1 ? 1 : 1),
        scaleY: lerp(0, 1.15, popT) * (t >= 1 ? 1 : 1),
        opacity: t,
      };
    }

    case "bounce": {
      const b = bounceOut(t);
      return {
        scaleX: lerp(0, 1, b),
        scaleY: lerp(0, 1, b),
        opacity: t,
      };
    }

    case "drawOn":
      return {};

    case "reveal":
      return { opacity: t };

    default:
      return {};
  }
}

function bounceOut(t: number): number {
  const n1 = 7.5625;
  const d1 = 2.75;
  if (t < 1 / d1) return n1 * t * t;
  if (t < 2 / d1) { t -= 1.5 / d1; return n1 * t * t + 0.75; }
  if (t < 2.5 / d1) { t -= 2.25 / d1; return n1 * t * t + 0.9375; }
  t -= 2.625 / d1;
  return n1 * t * t + 0.984375;
}
