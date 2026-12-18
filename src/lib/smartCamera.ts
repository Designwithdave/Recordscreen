/**
 * Smart camera — a "camera operator" pass over the authored zoom keyframes.
 *
 * The authored keyframes (click / hover / manual zooms on the zoom lane) say
 * WHEN to zoom and HOW MUCH. This pass decides WHERE the camera looks and HOW
 * it moves, so the result reads like a hand-operated camera:
 *
 *  - every move is a damped spring (fast attack, soft landing, no overshoot)
 *    instead of a fixed-length eased tween
 *  - a zoom centres the action instead of magnifying about it
 *  - while zoomed, the view holds still until the cursor nears the edge of the
 *    frame (a dead zone), then glides to re-frame it — so the camera follows
 *    the cursor from the cells up to a menu without zooming out in between
 *  - the result can be rendered with motion blur (see `getZoomBlurStates`)
 *
 * Output is an ordinary dense `ZoomKeyframe[]` (linear segments at `rate` Hz),
 * so every existing consumer — the editor preview, both export compositors,
 * the parallel render workers, the cursor and Free Pan & Zoom — renders it
 * through the one `evaluateZoomAtTime` evaluator without changes. The authored
 * keyframes are never modified; the track is derived and rebuilt on demand.
 *
 * Pure and deterministic: the same inputs give the same track, so preview and
 * export always agree.
 */

import type { ZoomKeyframe } from "../../shared/types";
import { clampZoomOrigin, type ZoomState } from "../../shared/utils/interpolation";
import { evaluateZoomAtTime } from "./zoomKeyframes";

export type SmartCameraSpeed = "cinematic" | "smooth" | "snappy";

export interface SmartCameraSettings {
  /** Use the smart camera for preview and export. */
  enabled: boolean;
  /** Blur the picture while the camera moves fast (export; a light blur in preview). */
  motionBlur: boolean;
  /** How fast the camera moves. See `SMART_CAMERA_SPEEDS`. */
  speed: SmartCameraSpeed;
  /**
   * Settings version. Saves without version 2 were made while the smart camera
   * was off by default (or before the cinematic camera), so they open with the
   * current defaults; from version 2 on, the saved switch is the user's choice.
   */
  version?: 2;
}

/**
 * Spring stiffness per move, measured frame by frame from Screen Studio
 * reference exports. Every move there is a critically damped spring on
 * log(scale); zoom-outs are about 20% softer than zoom-ins.
 *
 *  - smooth: push-in ω 8.2 (98% at 0.71 s), pull-out ω 6.5 (0.82 s)
 *  - snappy: push-in ω 15.7 (0.38 s), pull-out ω 12.7 (0.45 s), pan ω 14
 *
 *  - cinematic: two-stage spring (eases in *and* out, like a camera operator
 *    starting a dolly move): push-in 98% at 1.0 s, pull-out 1.2 s, pan 1.1 s
 *
 * Stiffness is ω² (per stage for the two-stage speeds).
 */
export const SMART_CAMERA_SPEEDS: Record<
  SmartCameraSpeed,
  Pick<SmartCameraOptions, "stiffness" | "stiffnessOut" | "stiffnessPan" | "stages">
> = {
  cinematic: { stiffness: 83, stiffnessOut: 57, stiffnessPan: 68, stages: 2 },
  smooth: { stiffness: 68, stiffnessOut: 42, stiffnessPan: 54 },
  snappy: { stiffness: 246, stiffnessOut: 160, stiffnessPan: 195 },
};

export const DEFAULT_SMART_CAMERA: SmartCameraSettings = {
  enabled: true,
  motionBlur: true,
  speed: "cinematic",
  version: 2,
};

export function normalizeSmartCamera(value: Partial<SmartCameraSettings> | null | undefined): SmartCameraSettings {
  if (value?.version !== 2) {
    // Saved before version 2: "off" / "smooth" there were defaults, not choices.
    return { ...DEFAULT_SMART_CAMERA, motionBlur: value?.motionBlur ?? DEFAULT_SMART_CAMERA.motionBlur };
  }
  return {
    enabled: value.enabled ?? DEFAULT_SMART_CAMERA.enabled,
    motionBlur: value.motionBlur ?? DEFAULT_SMART_CAMERA.motionBlur,
    speed:
      value.speed === "cinematic" || value.speed === "smooth" || value.speed === "snappy"
        ? value.speed
        : DEFAULT_SMART_CAMERA.speed,
    version: 2,
  };
}

/** Track-builder options for the user's settings. */
export function smartCameraOptionsFor(settings: Pick<SmartCameraSettings, "speed">): Partial<SmartCameraOptions> {
  return { ...SMART_CAMERA_SPEEDS[settings.speed] ?? SMART_CAMERA_SPEEDS.cinematic };
}

/** Cursor position in percent of the recorded screen, on the source-video clock. */
export interface SmartCameraCursorSample {
  t: number;
  x: number;
  y: number;
  /** false when the cursor was outside the captured area */
  visible?: boolean;
}

export interface SmartCameraOptions {
  /** Spring stiffness for zooming in. Higher = snappier. 170 settles a zoom in ≈0.35 s. */
  stiffness: number;
  /** Stiffness for zooming out (defaults to `stiffness`). */
  stiffnessOut?: number;
  /** Stiffness for gliding to a new spot at the same zoom (defaults to `stiffness`). */
  stiffnessPan?: number;
  /**
   * 1 = one critically damped spring (starts at full acceleration, eases out).
   * 2 = the target is first smoothed by an identical spring, so every move
   * eases in as well as out — no jolt when the camera starts moving.
   */
  stages?: 1 | 2;
  /** 1 = critically damped (no overshoot); below 1 adds a little bounce. */
  dampingRatio: number;
  /** Share of the visible frame the cursor may roam before the camera pans (0–1). */
  deadZone: number;
  /** Seconds to look ahead on the cursor path, so pans start as the hand moves. */
  lookAhead: number;
  /** Track resolution in Hz. */
  rate: number;
  /**
   * A zoom-out followed by another zoom-in within this many seconds is skipped:
   * the camera stays in and glides to the next spot instead of pumping out and in.
   */
  bridgeGap: number;
  /** Each click is framed with the clicks within this many seconds of it. */
  frameWindow: number;
  /** Room kept around the framed clicks, in percent of the screen per side. */
  frameMargin: number;
  /**
   * Start each zoom, and each move to a new click within a shot, this many
   * seconds early, so the camera is already framing the click when it happens.
   */
  leadIn: number;
  /** Shortest time a zoom stays in, so it never pops in and straight out. */
  minHold: number;
}

export const DEFAULT_SMART_CAMERA_OPTIONS: SmartCameraOptions = {
  stiffness: 170,
  dampingRatio: 1,
  deadZone: 0.8,
  lookAhead: 0.12,
  rate: 60,
  bridgeGap: 2.5,
  frameWindow: 2,
  frameMargin: 12,
  leadIn: 0.8,
  minHold: 1.5,
};

const ACTIVE_SOURCES = new Set<ZoomKeyframe["source"]>(["click", "scroll"]);

/**
 * Turn the zoom lane into calm camera "shots", the way a camera operator would
 * film a screen recording:
 *
 *  - Only clicks and scrolls zoom (hand-made zooms are click zooms). Zooms
 *    the lane made for the cursor resting or turning are ignored — they made
 *    the camera wander before anything happened.
 *  - Clicks that come within `bridgeGap` of the previous one letting go form
 *    one shot: the camera stays in instead of pumping out and back in.
 *  - Within a shot, each click is framed together with the clicks around it
 *    (±`frameWindow` s): working in one spot gives a tight shot; clicking
 *    across the screen gives a wider one that holds everything, instead of a
 *    zoomed-in camera chasing from corner to corner. The click's own zoom is
 *    the tightest it gets, and every click stays in frame.
 *  - Each move starts `leadIn` early, so the click is framed as it happens;
 *    a shot holds at least `minHold`, and a beat after its last click.
 *
 * Exported for tests.
 */
export function planCameraShots(
  sorted: ZoomKeyframe[],
  opts: Pick<SmartCameraOptions, "bridgeGap" | "frameWindow" | "frameMargin" | "leadIn" | "minHold">,
): ZoomKeyframe[] {
  type Ev = { key: ZoomKeyframe; release: number };
  const events: Ev[] = [];
  sorted.forEach((k, i) => {
    if (!ACTIVE_SOURCES.has(k.source) || k.scale <= 1.001) return;
    const rel = sorted.slice(i + 1).find((n) => n.scale <= 1.001 && n.source !== "initial");
    events.push({ key: k, release: rel ? rel.time : Infinity });
  });

  type Shot = { events: Ev[]; release: number };
  const shots: Shot[] = [];
  for (const ev of events) {
    const cur = shots[shots.length - 1];
    if (cur && ev.key.time - cur.release < opts.bridgeGap) {
      cur.events.push(ev);
      cur.release = Math.max(cur.release, ev.release);
    } else {
      shots.push({ events: [ev], release: ev.release });
    }
  }

  const head = sorted.find((k) => k.source === "initial") ?? {
    time: 0, scale: 1, originX: 50, originY: 50, duration: 0, easing: "linear" as const, source: "initial" as const,
  };
  const out: ZoomKeyframe[] = [{ ...head, time: 0, scale: 1 }];
  let prevEnd = 0;
  for (const shot of shots) {
    const first = shot.events[0].key;
    const start = Math.max(prevEnd, first.time - opts.leadIn, 0);
    let prevTime = start;
    for (const [i, ev] of shot.events.entries()) {
      // Frame this click with its neighbours in time.
      const near = shot.events.filter((o) => Math.abs(o.key.time - ev.key.time) <= opts.frameWindow);
      const xs = near.map((o) => o.key.originX);
      const ys = near.map((o) => o.key.originY);
      const minX = Math.min(...xs), maxX = Math.max(...xs);
      const minY = Math.min(...ys), maxY = Math.max(...ys);
      const span = Math.max(maxX - minX, maxY - minY) + 2 * opts.frameMargin;
      const fit = 100 / Math.max(span, 1);
      const scale = clamp(Math.min(ev.key.scale, fit), 1, ev.key.scale);
      const time = i === 0 ? start : Math.max(prevTime, ev.key.time - opts.leadIn);
      out.push({ ...ev.key, time, scale, originX: (minX + maxX) / 2, originY: (minY + maxY) / 2 });
      prevTime = time;
    }
    const lastKey = shot.events[shot.events.length - 1].key;
    const end = Math.max(shot.release, start + opts.minHold, lastKey.time + 0.8);
    if (Number.isFinite(end)) {
      out.push({ ...lastKey, time: end, scale: 1, source: "return" });
      prevEnd = end;
    } else {
      prevEnd = Infinity;
    }
  }
  return out.sort((a, b) => a.time - b.time);
}

const SMART_SOURCE: ZoomKeyframe["source"] = "follow";
const SMART_LABEL = "Smart camera";

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Centre of the visible view (percent) for a transform-origin zoom. */
function centerFromOrigin(origin: number, scale: number): number {
  return origin + (50 - origin) / scale;
}

/** Transform origin (percent) that puts `center` in the middle of the frame. */
function originFromCenter(center: number, scale: number): number {
  if (scale <= 1.0005) return center;
  return (scale * center - 50) / (scale - 1);
}

/**
 * Range the view centre can reach at `scale` without leaving the picture,
 * honouring the evaluator's own edge padding (`clampZoomOrigin`).
 */
function centerRange(scale: number): [number, number] {
  if (scale <= 1.0005) return [50, 50];
  const lo = clampZoomOrigin(0, scale);
  const hi = clampZoomOrigin(100, scale);
  return [centerFromOrigin(lo, scale), centerFromOrigin(hi, scale)];
}

function isSmartTrack(keyframes: ZoomKeyframe[]): boolean {
  return keyframes.length > 1 && keyframes[keyframes.length - 1].label === SMART_LABEL;
}

function makeCursorLookup(samples: SmartCameraCursorSample[]) {
  const pts = samples
    .filter((s) => s.visible !== false && Number.isFinite(s.t) && Number.isFinite(s.x) && Number.isFinite(s.y))
    .sort((a, b) => a.t - b.t);
  let hint = 0;
  return (t: number): { x: number; y: number } | null => {
    if (pts.length === 0) return null;
    if (t <= pts[0].t) return pts[0];
    const n = pts.length;
    if (t >= pts[n - 1].t) return pts[n - 1];
    // Queries arrive in increasing time, so walk forward from the last hit.
    if (pts[hint].t > t) hint = 0;
    while (hint < n - 2 && pts[hint + 1].t <= t) hint++;
    const a = pts[hint];
    const b = pts[hint + 1];
    const k = (t - a.t) / (b.t - a.t || 1);
    return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k };
  };
}

/**
 * Build the smart-camera track from the authored zoom keyframes and the cursor path.
 *
 * Returns the authored keyframes unchanged when they contain no zoom (nothing
 * for the camera to do), so callers can use the result unconditionally.
 */
export function buildSmartCameraTrack(
  authored: ZoomKeyframe[],
  cursor: SmartCameraCursorSample[],
  duration: number,
  options: Partial<SmartCameraOptions> = {},
): ZoomKeyframe[] {
  if (isSmartTrack(authored)) return authored;
  const opts = { ...DEFAULT_SMART_CAMERA_OPTIONS, ...options };
  const keys = planCameraShots(
    [...authored].filter((k) => Number.isFinite(k.time)).sort((a, b) => a.time - b.time),
    opts,
  );
  const end = Math.max(
    Number.isFinite(duration) ? duration : 0,
    keys.length ? keys[keys.length - 1].time + Math.max(0, keys[keys.length - 1].duration) : 0,
  );
  if (!keys.some((k) => k.scale > 1.001) || end <= 0) return authored;

  const cursorAt = makeCursorLookup(cursor);
  const kIn = opts.stiffness;
  const kOut = opts.stiffnessOut ?? kIn;
  const kPan = opts.stiffnessPan ?? kIn;
  const damp = (k: number) => 2 * opts.dampingRatio * Math.sqrt(k);
  const SUB = 4;
  const h = 1 / opts.rate;
  const dt = h / SUB;

  // Spring state: view centre (percent) and log(scale), so zooming in and out
  // feel equally fast at every magnification.
  let x = 50, y = 50, z = 0, vx = 0, vy = 0, vz = 0;
  // First stage of a two-stage spring: a smoothed copy of the target.
  const twoStage = opts.stages === 2;
  let sx = 50, sy = 50, sz = 0, svx = 0, svy = 0, svz = 0;
  // Framing target, moved only by a new authored focus or by the dead zone.
  let tx = 50, ty = 50;
  let keyIdx = -1;

  const out: ZoomKeyframe[] = [];
  let last: ZoomState | null = null;
  const frames = Math.ceil(end * opts.rate);

  for (let f = 0; f <= frames; f++) {
    for (let s = 0; s < (f === 0 ? 0 : SUB); s++) {
      const t = (f - 1) * h + (s + 1) * dt;

      // Advance to the authored keyframe active at t.
      let entered = false;
      while (keyIdx + 1 < keys.length && keys[keyIdx + 1].time <= t) {
        keyIdx++;
        entered = true;
      }
      const key = keyIdx >= 0 ? keys[keyIdx] : null;
      const targetScale = key ? Math.max(1, key.scale) : 1;

      if (targetScale <= 1.001) {
        tx = 50;
        ty = 50;
      } else {
        if (entered) {
          // A new zoom: look at what it was authored to look at.
          tx = clamp(key!.originX, 0, 100);
          ty = clamp(key!.originY, 0, 100);
        }
        const p = cursorAt(t + opts.lookAhead);
        if (p) {
          const half = (50 / targetScale) * opts.deadZone;
          if (p.x < tx - half) tx = p.x + half;
          else if (p.x > tx + half) tx = p.x - half;
          if (p.y < ty - half) ty = p.y + half;
          else if (p.y > ty + half) ty = p.y - half;
        }
      }

      const [lo, hi] = centerRange(targetScale);
      tx = clamp(tx, lo, hi);
      ty = clamp(ty, lo, hi);
      // Long moves while zoomed: ease back just enough to keep where we are
      // and where we're going in view, then push back in on arrival — the way
      // a camera operator travels, instead of a whip pan at full zoom.
      let travelScale = targetScale;
      if (targetScale > 1.001) {
        const dist = Math.max(Math.abs(tx - x), Math.abs(ty - y));
        const view = 100 / targetScale;
        if (dist > view * 0.5) {
          travelScale = clamp(100 / (view * 0.5 + dist), 1, targetScale);
        }
      }
      const gz = Math.log(travelScale);

      // Zoom in and zoom out have their own speed. While the zoom is moving,
      // the view centre rides the same spring so push-ins land on target
      // together; at a steady zoom, re-framing uses the pan speed.
      const zNow = twoStage ? sz : z;
      const travelling = travelScale < targetScale - 0.001;
      // Travelling: ease back briskly and pan at the gentler pull-out pace, so
      // the move reads as one wide, unhurried glide.
      const kz = gz >= zNow || travelling ? kIn : kOut;
      const zooming = Math.abs(gz - z) > 0.01 || Math.abs(vz) > 0.05;
      const kp = travelling ? kOut : zooming ? kz : kPan;
      const cz = damp(kz);
      const cp = damp(kp);
      let ax = tx, ay = ty, az = gz;
      if (twoStage) {
        svx += (kp * (tx - sx) - cp * svx) * dt; sx += svx * dt;
        svy += (kp * (ty - sy) - cp * svy) * dt; sy += svy * dt;
        svz += (kz * (gz - sz) - cz * svz) * dt; sz += svz * dt;
        ax = sx; ay = sy; az = sz;
      }
      vx += (kp * (ax - x) - cp * vx) * dt; x += vx * dt;
      vy += (kp * (ay - y) - cp * vy) * dt; y += vy * dt;
      vz += (kz * (az - z) - cz * vz) * dt; z += vz * dt;
    }

    const scale = Math.max(1, Math.exp(z));
    const state: ZoomState = {
      scale,
      originX: clampZoomOrigin(originFromCenter(x, scale), scale),
      originY: clampZoomOrigin(originFromCenter(y, scale), scale),
    };
    const t = f * h;

    if (f === 0) {
      out.push({ time: 0, ...state, duration: 0, easing: "linear", source: "initial", label: SMART_LABEL });
      last = state;
      continue;
    }
    // Skip samples where the camera is at rest; the evaluator holds the last
    // state until the next keyframe starts its own linear segment.
    if (
      last &&
      Math.abs(state.scale - last.scale) < 1e-4 &&
      Math.abs(state.originX - last.originX) < 1e-3 &&
      Math.abs(state.originY - last.originY) < 1e-3
    ) {
      continue;
    }
    out.push({ time: t - h, ...state, duration: h, easing: "linear", source: SMART_SOURCE, label: SMART_LABEL });
    last = state;
  }

  // Marks the array as a smart track (see isSmartTrack) and pins the rest state.
  const tail = out[out.length - 1];
  out.push({ ...tail, time: Math.max(tail.time + tail.duration, end), duration: 0, source: SMART_SOURCE, label: SMART_LABEL });
  return out;
}

/** Fraction of a 60 fps frame the virtual shutter stays open (180° shutter). */
export const SMART_CAMERA_SHUTTER_SECONDS = 1 / 120;
const MAX_BLUR_SAMPLES = 6;

/** How far (px) the picture moves between two zoom states, for a `width`×`height` card. */
export function zoomDisplacementPx(a: ZoomState, b: ZoomState, width: number, height: number): number {
  const map = (z: ZoomState, px: number, py: number) => {
    const ox = (z.originX / 100) * width;
    const oy = (z.originY / 100) * height;
    return [ox + z.scale * (px - ox), oy + z.scale * (py - oy)];
  };
  let max = 0;
  for (const [px, py] of [[0, 0], [width, height], [width / 2, height / 2]]) {
    const [ax, ay] = map(a, px, py);
    const [bx, by] = map(b, px, py);
    max = Math.max(max, Math.hypot(ax - bx, ay - by));
  }
  return max;
}

/**
 * Zoom states to average for a motion-blurred frame at `time`.
 *
 * Returns one state (no blur, no extra cost) while the camera is still, and up
 * to six evenly spaced states across the shutter while it moves fast. The last
 * entry is always the state at `time` itself.
 */
export function getZoomBlurStates(
  keyframes: ZoomKeyframe[],
  time: number,
  width: number,
  height: number,
  shutter = SMART_CAMERA_SHUTTER_SECONDS,
): ZoomState[] {
  const now = evaluateZoomAtTime(keyframes, time);
  const before = evaluateZoomAtTime(keyframes, Math.max(0, time - shutter));
  const moved = zoomDisplacementPx(before, now, width, height);
  const count = clamp(Math.ceil(moved / 3), 1, MAX_BLUR_SAMPLES);
  if (count <= 1) return [now];
  const states: ZoomState[] = [];
  for (let i = 0; i < count - 1; i++) {
    states.push(evaluateZoomAtTime(keyframes, Math.max(0, time - shutter + (shutter * i) / (count - 1))));
  }
  states.push(now);
  return states;
}

/**
 * Light preview blur (CSS px) for the camera speed at `time`. The preview can't
 * afford multi-sample rendering, so it approximates the export's blur.
 */
export function getPreviewBlurPx(keyframes: ZoomKeyframe[], time: number, width: number, height: number): number {
  const now = evaluateZoomAtTime(keyframes, time);
  const before = evaluateZoomAtTime(keyframes, Math.max(0, time - SMART_CAMERA_SHUTTER_SECONDS));
  const moved = zoomDisplacementPx(before, now, width, height);
  if (moved < 3) return 0;
  return Math.min(4, Math.round(moved * 0.12 * 10) / 10);
}
