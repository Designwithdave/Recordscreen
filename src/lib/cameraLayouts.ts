/**
 * cameraLayouts.ts
 *
 * Camera layouts: a timeline lane of back-to-back segments, each choosing how
 * the screen recording and the camera share the frame.
 *
 *   Fullscreen camera · Split screen · Camera overlay · Screen only · Camera cutout
 *
 * Model
 * ─────
 * Segments always tile the recording: the first starts at 0, each next one
 * starts where the previous ends, and the last ends at the duration. That
 * invariant is what makes editing predictable — there are no gaps to fall
 * into and no overlaps to resolve. An empty list means "Camera overlay
 * everywhere", which is exactly how projects behaved before this lane existed.
 *
 * Rendering
 * ─────────
 * `resolveCameraLayoutAtTime` says which layout (or which pair, mid-transition)
 * is active. `computeLayoutFrame` turns that into geometry in scene pixels:
 *
 *   screen — a uniform scale + translate applied to the whole card unit
 *            (video, shadow, cursor), plus an opacity
 *   camera — a rounded rect the camera video fills (object-fit: cover)
 *
 * The preview and both export renderers call the same two functions, so the
 * three can only disagree about how they draw a rect, never where it is.
 */

export type CameraLayoutKind =
  | "camera-full"
  | "split"
  | "overlay"
  | "screen-only"
  | "camera-cutout";

export interface CameraLayoutSegment {
  id: string;
  /** Source-video seconds. */
  start: number;
  end: number;
  layout: CameraLayoutKind;
}

export const CAMERA_LAYOUT_OPTIONS: ReadonlyArray<{
  kind: CameraLayoutKind;
  label: string;
}> = [
  { kind: "camera-full", label: "Fullscreen camera" },
  { kind: "split", label: "Split screen" },
  { kind: "overlay", label: "Camera overlay" },
  { kind: "screen-only", label: "Screen only" },
  { kind: "camera-cutout", label: "Camera cutout" },
];

export function cameraLayoutLabel(kind: CameraLayoutKind): string {
  return CAMERA_LAYOUT_OPTIONS.find((o) => o.kind === kind)?.label ?? kind;
}

export function isCameraLayoutKind(value: unknown): value is CameraLayoutKind {
  return CAMERA_LAYOUT_OPTIONS.some((o) => o.kind === value);
}

/**
 * How long a layout change animates, starting at the cut. The motion follows a
 * critically damped spring (see `layoutMotionEase`), so most of the move
 * happens in the first third and the rest is a long, soft settle.
 */
export const LAYOUT_TRANSITION_SECS = 0.8;
/** Shortest segment the editor will create or allow by dragging. */
export const MIN_LAYOUT_SEGMENT_SECS = 0.25;

let idCounter = 0;
export function makeLayoutSegmentId(): string {
  idCounter += 1;
  return `layout-${Date.now().toString(36)}-${idCounter}`;
}

// ─────────────────────────────────────────────────────────────────────────────
// Segment editing (pure; every function returns a new, normalized list)
// ─────────────────────────────────────────────────────────────────────────────

function finite(value: unknown, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

/**
 * Bring any list (older saves, hand-edited files, a changed duration) back to
 * the tiling invariant. Order is by start time; each segment keeps its layout
 * and its share of time, then the edges are made to meet. Slivers shorter than
 * the minimum are folded into their neighbour.
 */
export function normalizeLayoutSegments(
  segments: readonly CameraLayoutSegment[] | null | undefined,
  duration: number
): CameraLayoutSegment[] {
  const total = Math.max(0, finite(duration, 0));
  if (!segments || segments.length === 0 || total <= 0) return [];

  const sorted = segments
    .filter((s) => s && isCameraLayoutKind(s.layout))
    .map((s) => ({
      id: typeof s.id === "string" && s.id ? s.id : makeLayoutSegmentId(),
      start: Math.min(total, Math.max(0, finite(s.start, 0))),
      end: Math.min(total, Math.max(0, finite(s.end, total))),
      layout: s.layout,
    }))
    .sort((a, b) => a.start - b.start || a.end - b.end);

  if (sorted.length === 0) return [];

  // Each segment owns [its start, next start); the first starts at 0, the last
  // runs to the end.
  const tiled: CameraLayoutSegment[] = sorted.map((s, i) => ({
    ...s,
    start: i === 0 ? 0 : s.start,
    end: i === sorted.length - 1 ? total : sorted[i + 1].start,
  }));

  const out: CameraLayoutSegment[] = [];
  for (const seg of tiled) {
    const prev = out[out.length - 1];
    if (prev && seg.end - seg.start < MIN_LAYOUT_SEGMENT_SECS) {
      prev.end = seg.end;
      continue;
    }
    out.push({ ...seg });
  }
  // A short first segment can't merge backwards; fold it forwards instead.
  if (out.length > 1 && out[0].end - out[0].start < MIN_LAYOUT_SEGMENT_SECS) {
    out[1].start = 0;
    out.shift();
  }
  return out;
}

/** The list the lane shows: never empty while the recording has a duration. */
export function ensureLayoutSegments(
  segments: readonly CameraLayoutSegment[] | null | undefined,
  duration: number,
  fallback: CameraLayoutKind = "overlay"
): CameraLayoutSegment[] {
  const normalized = normalizeLayoutSegments(segments, duration);
  if (normalized.length > 0 || duration <= 0) return normalized;
  return [{ id: "layout-default", start: 0, end: duration, layout: fallback }];
}

export function findLayoutSegmentIndexAt(
  segments: readonly CameraLayoutSegment[],
  time: number
): number {
  if (segments.length === 0) return -1;
  for (let i = 0; i < segments.length; i++) {
    if (time < segments[i].end) return i;
  }
  return segments.length - 1;
}

/**
 * Split the segment under `time` in two. Both halves keep the layout, so the
 * split is invisible until one of them is changed. Returns the same list when
 * either half would be shorter than the minimum.
 */
export function splitLayoutSegmentAt(
  segments: readonly CameraLayoutSegment[],
  time: number,
  duration: number
): { segments: CameraLayoutSegment[]; newId: string | null } {
  const list = ensureLayoutSegments(segments, duration);
  const index = findLayoutSegmentIndexAt(list, time);
  const seg = list[index];
  if (
    !seg ||
    time - seg.start < MIN_LAYOUT_SEGMENT_SECS ||
    seg.end - time < MIN_LAYOUT_SEGMENT_SECS
  ) {
    return { segments: list, newId: null };
  }
  const newId = makeLayoutSegmentId();
  const next = [
    ...list.slice(0, index),
    { ...seg, end: time },
    { id: newId, start: time, end: seg.end, layout: seg.layout },
    ...list.slice(index + 1),
  ];
  return { segments: next, newId };
}

export function setLayoutSegmentKind(
  segments: readonly CameraLayoutSegment[],
  id: string,
  layout: CameraLayoutKind,
  duration: number
): CameraLayoutSegment[] {
  return ensureLayoutSegments(segments, duration).map((s) =>
    s.id === id ? { ...s, layout } : s
  );
}

/**
 * Move the cut between segment `index` and `index + 1`. The cut is clamped so
 * neither side becomes shorter than the minimum.
 */
export function moveLayoutBoundary(
  segments: readonly CameraLayoutSegment[],
  index: number,
  time: number,
  duration: number
): CameraLayoutSegment[] {
  const list = ensureLayoutSegments(segments, duration);
  const left = list[index];
  const right = list[index + 1];
  if (!left || !right) return list;
  const min = left.start + MIN_LAYOUT_SEGMENT_SECS;
  const max = right.end - MIN_LAYOUT_SEGMENT_SECS;
  if (max < min) return list;
  const cut = Math.min(max, Math.max(min, finite(time, left.end)));
  return list.map((s, i) =>
    i === index ? { ...s, end: cut } : i === index + 1 ? { ...s, start: cut } : s
  );
}

/**
 * Remove a segment; its time goes to the previous segment (or the next one
 * when it is the first). The last remaining segment can't be removed.
 */
export function deleteLayoutSegment(
  segments: readonly CameraLayoutSegment[],
  id: string,
  duration: number
): CameraLayoutSegment[] {
  const list = ensureLayoutSegments(segments, duration);
  if (list.length <= 1) return list;
  const index = list.findIndex((s) => s.id === id);
  if (index < 0) return list;
  const out = list.map((s) => ({ ...s }));
  if (index > 0) out[index - 1].end = out[index].end;
  else out[1].start = 0;
  out.splice(index, 1);
  return out;
}

/** Shift segment times for an export speed change (output = source / speed). */
export function rebaseLayoutSegmentsForSpeed(
  segments: readonly CameraLayoutSegment[],
  speed: number
): CameraLayoutSegment[] {
  const s = Number(speed) || 1;
  if (s === 1) return segments.slice();
  return segments.map((seg) => ({ ...seg, start: seg.start / s, end: seg.end / s }));
}

// ─────────────────────────────────────────────────────────────────────────────
// Time → active layout
// ─────────────────────────────────────────────────────────────────────────────

export interface ResolvedCameraLayout {
  from: CameraLayoutKind;
  to: CameraLayoutKind;
  /**
   * Linear progress from `from` to `to`, 0..1 (1 when not transitioning).
   * `computeLayoutFrame` applies the easing: a spring for motion and a
   * shorter fade for opacity.
   */
  progress: number;
}

const SPRING_OMEGA = 7;
const SPRING_END = 1 - (1 + SPRING_OMEGA) * Math.exp(-SPRING_OMEGA);

/**
 * Motion curve for a layout change: the step response of a critically damped
 * spring, normalised to reach exactly 1 at t = 1. It starts from rest, peaks
 * in speed early and glides in with no overshoot — the "Screen Studio" feel,
 * rather than the symmetric in-out of a cubic.
 */
export function layoutMotionEase(t: number): number {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  const x = SPRING_OMEGA * t;
  return (1 - (1 + x) * Math.exp(-x)) / SPRING_END;
}

/**
 * Opacity curve: fades finish within the first 55% of the move (smoothstep),
 * so a camera that is appearing is solid before it lands and one that is
 * leaving is gone before it stops — no half-transparent ghost while settling.
 */
export function layoutFadeEase(t: number): number {
  const x = Math.min(1, Math.max(0, t / 0.55));
  return x * x * (3 - 2 * x);
}

/**
 * Which layout shows at `time`. A change animates over the first
 * `LAYOUT_TRANSITION_SECS` of the new segment (or half of it, if shorter), so
 * the cut on the timeline is where the move starts. Returns null when there
 * are no segments — the caller then renders exactly as before layouts existed.
 */
export function resolveCameraLayoutAtTime(
  segments: readonly CameraLayoutSegment[] | null | undefined,
  time: number
): ResolvedCameraLayout | null {
  if (!segments || segments.length === 0) return null;
  const index = findLayoutSegmentIndexAt(segments, time);
  const seg = segments[index];
  const prev = index > 0 ? segments[index - 1] : null;
  if (!prev || prev.layout === seg.layout) {
    return { from: seg.layout, to: seg.layout, progress: 1 };
  }
  const span = Math.min(LAYOUT_TRANSITION_SECS, (seg.end - seg.start) / 2);
  const raw = span > 0 ? (time - seg.start) / span : 1;
  if (raw >= 1 - 1e-9) return { from: seg.layout, to: seg.layout, progress: 1 };
  return {
    from: prev.layout,
    to: seg.layout,
    progress: Math.max(0, raw),
  };
}

/** One layout's share of the frame at a moment in time. */
export interface LayoutMixEntry {
  layout: CameraLayoutKind;
  /** Share of position, size and radius (0..1; the entries sum to 1). */
  motion: number;
  /** Share of opacity and cutout (0..1; the entries sum to 1). */
  fade: number;
}

/**
 * The layouts that make up the frame at `time`, and how much of each.
 *
 * Every change of layout on the lane eases in over `LAYOUT_TRANSITION_SECS`
 * from where it starts, and the changes add up (like additive animation):
 *
 *   frame = base + Σ ease(t − startₖ) · (layoutₖ − layoutₖ₋₁)
 *
 * so a change that comes before the previous one has settled carries on from
 * wherever the camera is, at the speed it is moving — no jump and no sudden
 * stop, however short the pieces are. As the curves are monotonic the weights
 * are never negative and always sum to 1: the result is a blend of real
 * layouts, never an overshoot. Returns null when there are no segments.
 */
export function resolveCameraLayoutMix(
  segments: readonly CameraLayoutSegment[] | null | undefined,
  time: number
): LayoutMixEntry[] | null {
  if (!segments || segments.length === 0) return null;
  let j = findLayoutSegmentIndexAt(segments, time);
  // Changes still easing in at `time`, newest first.
  const changes: { layout: CameraLayoutKind; motion: number; fade: number }[] = [];
  while (j > 0) {
    const seg = segments[j];
    const elapsed = time - seg.start;
    if (elapsed >= LAYOUT_TRANSITION_SECS) break;
    if (segments[j - 1].layout !== seg.layout) {
      const t = Math.max(0, elapsed) / LAYOUT_TRANSITION_SECS;
      changes.push({ layout: seg.layout, motion: layoutMotionEase(t), fade: layoutFadeEase(t) });
    }
    j--;
  }
  const base = segments[j].layout;
  if (changes.length === 0) return [{ layout: base, motion: 1, fade: 1 }];
  changes.reverse(); // oldest first
  const out = new Map<CameraLayoutKind, { motion: number; fade: number }>();
  const add = (layout: CameraLayoutKind, motion: number, fade: number) => {
    if (motion <= 0 && fade <= 0) return;
    const cur = out.get(layout);
    if (cur) {
      cur.motion += motion;
      cur.fade += fade;
    } else out.set(layout, { motion, fade });
  };
  add(base, 1 - changes[0].motion, 1 - changes[0].fade);
  changes.forEach((c, i) => {
    const next = changes[i + 1];
    add(c.layout, c.motion - (next?.motion ?? 0), c.fade - (next?.fade ?? 0));
  });
  return [...out].map(([layout, w]) => ({ layout, motion: w.motion, fade: w.fade }));
}

/** True when the mix is "Camera overlay" alone (or there are no segments). */
export function isPlainOverlayMix(mix: readonly LayoutMixEntry[] | null): boolean {
  return !mix || (mix.length === 1 && mix[0].layout === "overlay");
}

/** True if any layout in the mix is Camera cutout (it needs a person mask). */
export function mixUsesCutout(mix: readonly LayoutMixEntry[] | null): boolean {
  return !!mix && mix.some((e) => e.layout === "camera-cutout");
}

/** Short key for "what is on screen", e.g. to notice that an edit changed it. */
export function layoutMixKey(mix: readonly LayoutMixEntry[] | null): string {
  if (!mix) return "overlay";
  return mix.map((e) => `${e.layout}:${e.motion.toFixed(4)}`).join("|");
}

/** True when the frame looks exactly like the pre-layout renderer's output. */
export function isPlainOverlay(resolved: ResolvedCameraLayout | null): boolean {
  return !resolved || (resolved.from === "overlay" && resolved.to === "overlay");
}

// ─────────────────────────────────────────────────────────────────────────────
// Geometry
// ─────────────────────────────────────────────────────────────────────────────

export interface LayoutRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface LayoutGeometryInput {
  sceneWidth: number;
  sceneHeight: number;
  /** The screen card's normal rect in scene pixels (no layout applied). */
  card: LayoutRect;
  cardRadius: number;
  /** The overlay bubble's rect in scene pixels, if there is a camera. */
  bubble: LayoutRect | null;
  bubbleRadius: number;
  /**
   * Whether the overlay bubble's own keyframes show it now. A hidden bubble
   * stays hidden in "Camera overlay"; the other layouts show the camera
   * regardless. Defaults to true.
   */
  bubbleVisible?: boolean;
  /** The bubble's own opacity in Camera overlay (Camera tab → Opacity). Defaults to 1. */
  bubbleOpacity?: number;
  /** False when the recording has no camera: every layout shows the screen. */
  hasCamera: boolean;
}

export interface LayoutFrame {
  /** Maps a point p on the normal card to p * scale + (tx, ty). */
  screen: { scale: number; tx: number; ty: number; opacity: number };
  camera: {
    rect: LayoutRect;
    radius: number;
    opacity: number;
    /**
     * Camera cutout: 1 = background removed (person only), 0 = the normal
     * panel. Blends with the fade during transitions. Absent means 0.
     */
    cutout?: number;
  };
}

/** How much of the camera background is removed in this frame (0..1). */
export function layoutCutoutAmount(frame: LayoutFrame | null | undefined): number {
  return Math.max(0, Math.min(1, frame?.camera.cutout ?? 0));
}

const IDENTITY_SCREEN = { scale: 1, tx: 0, ty: 0, opacity: 1 };

/** Uniform scale + centring that fits the card inside `region`. */
function fitCardInto(card: LayoutRect, region: LayoutRect) {
  const scale = Math.max(
    0.01,
    Math.min(region.width / card.width, region.height / card.height)
  );
  const w = card.width * scale;
  const h = card.height * scale;
  const x = region.x + (region.width - w) / 2;
  const y = region.y + (region.height - h) / 2;
  return { scale, tx: x - card.x * scale, ty: y - card.y * scale, rect: { x, y, width: w, height: h } };
}

function defaultBubble(input: LayoutGeometryInput): LayoutRect {
  const size = Math.min(input.card.width, input.card.height) * 0.22;
  return {
    x: input.card.x + input.card.width - size - input.card.width * 0.04,
    y: input.card.y + input.card.height - size - input.card.height * 0.06,
    width: size,
    height: size,
  };
}

function shrinkAboutCentre(r: LayoutRect, k: number): LayoutRect {
  const w = r.width * k;
  const h = r.height * k;
  return { x: r.x + (r.width - w) / 2, y: r.y + (r.height - h) / 2, width: w, height: h };
}

/** Geometry for one layout, not mid-transition. */
export function layoutFrameFor(
  kind: CameraLayoutKind,
  input: LayoutGeometryInput
): LayoutFrame {
  const W = input.sceneWidth;
  const H = input.sceneHeight;
  const short = Math.min(W, H);
  const bubble = input.bubble ?? defaultBubble(input);
  const overlayCamera = { rect: bubble, radius: input.bubbleRadius, opacity: 1 };

  if (!input.hasCamera) {
    return { screen: IDENTITY_SCREEN, camera: { ...overlayCamera, opacity: 0 } };
  }

  // Breathing room: at least the scene padding, never less than 4% of the
  // short edge, so split and fullscreen still read as cards at padding 0.
  const pad = Math.max(short * 0.04, Math.min(input.card.x, input.card.y));
  const gap = short * 0.03;
  const inner: LayoutRect = { x: pad, y: pad, width: W - pad * 2, height: H - pad * 2 };
  const radius = Math.max(input.cardRadius, short * 0.02);

  switch (kind) {
    case "overlay":
      return {
        screen: IDENTITY_SCREEN,
        camera:
          input.bubbleVisible === false
            ? { ...overlayCamera, opacity: 0 }
            : { ...overlayCamera, opacity: overlayCamera.opacity * (input.bubbleOpacity ?? 1) },
      };

    case "screen-only":
      return {
        screen: IDENTITY_SCREEN,
        camera: { rect: shrinkAboutCentre(bubble, 0.7), radius: input.bubbleRadius * 0.7, opacity: 0 },
      };

    case "camera-full": {
      // The screen eases back a little as it fades, so the camera reads as
      // coming forward rather than the screen simply vanishing.
      const k = 0.92;
      const cx = W / 2;
      const cy = H / 2;
      return {
        screen: { scale: k, tx: cx - cx * k, ty: cy - cy * k, opacity: 0 },
        camera: { rect: inner, radius, opacity: 1 },
      };
    }

    case "split": {
      const landscape = W >= H;
      const share = 0.6;
      let screenRegion: LayoutRect;
      let camRegion: LayoutRect;
      if (landscape) {
        const sw = (inner.width - gap) * share;
        screenRegion = { x: inner.x, y: inner.y, width: sw, height: inner.height };
        camRegion = { x: inner.x + sw + gap, y: inner.y, width: inner.width - sw - gap, height: inner.height };
      } else {
        const sh = (inner.height - gap) * share;
        screenRegion = { x: inner.x, y: inner.y, width: inner.width, height: sh };
        camRegion = { x: inner.x, y: inner.y + sh + gap, width: inner.width, height: inner.height - sh - gap };
      }
      const fit = fitCardInto(input.card, screenRegion);
      // The camera panel matches the fitted screen's height (landscape) or
      // width (portrait), and the pair is centred as one group, so the two
      // cards line up with one gap between them.
      if (landscape) {
        const pairW = fit.rect.width + gap + camRegion.width;
        const x0 = inner.x + (inner.width - pairW) / 2;
        const shift = x0 - fit.rect.x;
        return {
          screen: { scale: fit.scale, tx: fit.tx + shift, ty: fit.ty, opacity: 1 },
          camera: {
            rect: { x: x0 + fit.rect.width + gap, y: fit.rect.y, width: camRegion.width, height: fit.rect.height },
            radius,
            opacity: 1,
          },
        };
      }
      const pairH = fit.rect.height + gap + camRegion.height;
      const y0 = inner.y + (inner.height - pairH) / 2;
      const shift = y0 - fit.rect.y;
      return {
        screen: { scale: fit.scale, tx: fit.tx, ty: fit.ty + shift, opacity: 1 },
        camera: {
          rect: { x: fit.rect.x, y: y0 + fit.rect.height + gap, width: fit.rect.width, height: camRegion.height },
          radius,
          opacity: 1,
        },
      };
    }

    case "camera-cutout": {
      // A large presenter panel standing on the bottom edge, with the screen
      // moved over to make room for it.
      const landscape = W >= H;
      const camH = landscape ? H * 0.72 : H * 0.42;
      const camW = Math.min(camH * 0.8, W * (landscape ? 0.34 : 0.7));
      const cam: LayoutRect = {
        x: landscape ? W - pad - camW : (W - camW) / 2,
        y: H - camH,
        width: camW,
        height: camH,
      };
      const screenRegion: LayoutRect = landscape
        ? { x: inner.x, y: inner.y, width: inner.width - camW * 0.75, height: inner.height }
        : { x: inner.x, y: inner.y, width: inner.width, height: inner.height - camH * 0.8 };
      const fit = fitCardInto(input.card, screenRegion);
      return {
        screen: { scale: fit.scale, tx: fit.tx, ty: fit.ty, opacity: 1 },
        camera: { rect: cam, radius, opacity: 1, cutout: 1 },
      };
    }
  }
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function lerpRect(a: LayoutRect, b: LayoutRect, t: number): LayoutRect {
  return {
    x: lerp(a.x, b.x, t),
    y: lerp(a.y, b.y, t),
    width: lerp(a.width, b.width, t),
    height: lerp(a.height, b.height, t),
  };
}

/**
 * Blend two layout frames. `motion` drives position, size and radius; `fade`
 * drives opacity.
 */
export function blendLayoutFrames(
  from: LayoutFrame,
  to: LayoutFrame,
  motion: number,
  fade: number = motion
): LayoutFrame {
  return {
    screen: {
      scale: lerp(from.screen.scale, to.screen.scale, motion),
      tx: lerp(from.screen.tx, to.screen.tx, motion),
      ty: lerp(from.screen.ty, to.screen.ty, motion),
      opacity: lerp(from.screen.opacity, to.screen.opacity, fade),
    },
    camera: {
      rect: lerpRect(from.camera.rect, to.camera.rect, motion),
      radius: lerp(from.camera.radius, to.camera.radius, motion),
      opacity: lerp(from.camera.opacity, to.camera.opacity, fade),
      cutout: lerp(from.camera.cutout ?? 0, to.camera.cutout ?? 0, fade),
    },
  };
}

/** Geometry at a resolved time, blending across a transition. */
export function computeLayoutFrame(
  resolved: ResolvedCameraLayout,
  input: LayoutGeometryInput
): LayoutFrame {
  const to = layoutFrameFor(resolved.to, input);
  if (resolved.progress >= 1 || resolved.from === resolved.to) return to;
  const from = layoutFrameFor(resolved.from, input);
  const t = resolved.progress;
  return blendLayoutFrames(from, to, layoutMotionEase(t), layoutFadeEase(t));
}

/** Geometry for a layout mix: each layout's frame, weighted. */
export function computeLayoutMixFrame(
  mix: readonly LayoutMixEntry[],
  input: LayoutGeometryInput
): LayoutFrame {
  if (mix.length === 1) return layoutFrameFor(mix[0].layout, input);
  const acc: LayoutFrame = {
    screen: { scale: 0, tx: 0, ty: 0, opacity: 0 },
    camera: { rect: { x: 0, y: 0, width: 0, height: 0 }, radius: 0, opacity: 0, cutout: 0 },
  };
  for (const { layout, motion: m, fade: f } of mix) {
    const fr = layoutFrameFor(layout, input);
    acc.screen.scale += fr.screen.scale * m;
    acc.screen.tx += fr.screen.tx * m;
    acc.screen.ty += fr.screen.ty * m;
    acc.screen.opacity += fr.screen.opacity * f;
    acc.camera.rect.x += fr.camera.rect.x * m;
    acc.camera.rect.y += fr.camera.rect.y * m;
    acc.camera.rect.width += fr.camera.rect.width * m;
    acc.camera.rect.height += fr.camera.rect.height * m;
    acc.camera.radius += fr.camera.radius * m;
    acc.camera.opacity += fr.camera.opacity * f;
    acc.camera.cutout! += (fr.camera.cutout ?? 0) * f;
  }
  return acc;
}

/** Geometry for the frame at `time` on a layout lane (null: no segments). */
export function layoutFrameAtTime(
  segments: readonly CameraLayoutSegment[] | null | undefined,
  time: number,
  input: LayoutGeometryInput
): LayoutFrame | null {
  const mix = resolveCameraLayoutMix(segments, time);
  return mix ? computeLayoutMixFrame(mix, input) : null;
}

/** Source crop that fills `dst` with the source, like `object-fit: cover`. */
export function coverCrop(
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number
): { sx: number; sy: number; sw: number; sh: number } {
  if (srcW <= 0 || srcH <= 0 || dstW <= 0 || dstH <= 0) {
    return { sx: 0, sy: 0, sw: Math.max(1, srcW), sh: Math.max(1, srcH) };
  }
  const srcAspect = srcW / srcH;
  const dstAspect = dstW / dstH;
  if (srcAspect > dstAspect) {
    const sw = srcH * dstAspect;
    return { sx: (srcW - sw) / 2, sy: 0, sw, sh: srcH };
  }
  const sh = srcW / dstAspect;
  return { sx: 0, sy: (srcH - sh) / 2, sw: srcW, sh };
}
