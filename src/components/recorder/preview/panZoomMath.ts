import { fitSizeWithinBounds } from "../editorUtils";

/**
 * Pure geometry for the toggleable "Free Pan & Zoom" preview layer.
 *
 * Everything in here is side-effect free and React-free so the maths can be
 * unit tested and reasoned about without mounting anything.
 *
 * ── Coordinate systems ───────────────────────────────────────────────────────
 * `viewport` — the main preview canvas (the `overflow: hidden` wrapper).
 *             Origin at its top-left corner, units in CSS px.
 * `base`     — where the *un-transformed* frame box sits inside the viewport,
 *             i.e. the cover rect. Recomputed on resize; see `computeBaseBox`.
 *             It is a number, not an element: in Free mode no cover DOM node is
 *             an ancestor of the frame, so nothing here can be inherited from
 *             one.
 * `target`   — the point in the viewport the user is aiming at. Free mode's
 *             translate is *derived* from it rather than accumulated from a drag,
 *             which is what keeps the frame escapable: see `zoomToTarget`.
 *
 * The frame renders as `transform: translate(x, y) scale(zoom)` with
 * `transform-origin: 0 0`, so a local point `p` inside the frame lands on screen
 * at:
 *
 *     screen(p) = base + position + zoom * p
 *
 * On the transform *order*: `scale(z) translate(x, y)` would multiply
 * `position` by `z`, which makes panning accelerate every time you zoom in and
 * forces a scale correction into every clamp below. Translating first keeps
 * `position` in plain screen pixels, which is what the pointer maths wants.
 */

export type Point = { x: number; y: number };
export type Size = { width: number; height: number };
/** Axis-aligned box in viewport coordinates, as CSS `left/top` are used. */
export type Rect = Size & { left: number; top: number };
export type Transform = { zoomLevel: number; position: Point };

export const IDENTITY_TRANSFORM: Transform = {
  zoomLevel: 1,
  position: { x: 0, y: 0 },
};

/**
 * Clamp that tolerates an inverted range.
 *
 * The shared `clamp` in `@/lib/utils` assumes `min <= max` and silently returns
 * `min` otherwise, which is wrong for this module: most of the bounds below are
 * expressed as "far edge may sit at 0, near edge at `viewport - extent`", i.e.
 * deliberately `low > high`. Normalising first makes both orders correct.
 */
export function clampRange(value: number, low: number, high: number): number {
  if (!Number.isFinite(value)) return low;
  const out = Math.min(Math.max(low, high), Math.max(Math.min(low, high), value));
  // `Math.min(-0, 5)` is `-0`, so a negated zero bound poisons the result. Callers
  // compare against `0` with `Object.is`, and `-0` is not `0` there. Normalising
  // here keeps every clamp in this module free of signed zero.
  return out === 0 ? 0 : out;
}

/**
 * Where the cover box sits inside the viewport: contain-fitted to `aspectRatio`
 * inside the padded area, then centred.
 *
 * Computed in JS rather than left to `aspect-ratio` + auto margins because the
 * result also feeds the pointer maths (`base`), so it has to be an explicit,
 * inspectable number.
 */
export function computeBaseBox(
  viewportSize: Size,
  aspectRatio: number,
  padding = 0,
): Rect {
  const pad = Number.isFinite(padding) ? Math.max(0, padding) : 0;
  const availableWidth = Math.max(0, viewportSize.width - pad * 2);
  const availableHeight = Math.max(0, viewportSize.height - pad * 2);

  const { width, height } = fitSizeWithinBounds(
    aspectRatio,
    availableWidth,
    availableHeight,
  );

  return {
    left: (viewportSize.width - width) / 2,
    top: (viewportSize.height - height) / 2,
    width,
    height,
  };
}

/** The card's on-screen footprint once `zoomLevel` is applied. */
export function scaledSize(base: Size, zoomLevel: number): Size {
  const zoom = Number.isFinite(zoomLevel) ? Math.max(0, zoomLevel) : 1;
  return { width: base.width * zoom, height: base.height * zoom };
}

/**
 * How the card is bounded inside the viewport.
 *
 *   "contain" — while the card is smaller than the viewport it is kept fully
 *               inside, so you can never push it off the edge. Once it is
 *               larger, `keepVisible` takes over.
 *   "bleed"   — `keepVisible` always governs, so the card can be pushed partly
 *               out of frame at any zoom. This is what a framing tool wants: the
 *               card crops against the scene edge, which reads as intentional.
 *
 * Either way the VIEWPORT is still the hard boundary — the scene is 1:1 with the
 * exported canvas, so a card outside it would simply be cropped away on export.
 * This only governs how much of the card must stay visible.
 */
/**
 * Drag travel for an element that is **centred** in the viewport and scaled about
 * its own centre (`transform-origin: 50% 50%`, no transform used for centring).
 *
 * Derivation, for one axis. Let `W` be the viewport size, `w` the element's
 * LAYOUT size and `z` the zoom. Centred, the painted element spans
 * `[W/2 - wz/2, W/2 + wz/2]`. Translating by `t` moves that to
 * `[W/2 - wz/2 + t, W/2 + wz/2 + t]`. Requiring the trailing painted edge to land
 * exactly on the viewport edge:
 *
 *     W/2 + wz/2 + t = W   →   t = (W - wz) / 2
 *
 * Taking the magnitude gives the symmetric limit. Note the sign flips when the
 * painted element is larger than the viewport — which is exactly what "pan until
 * the edges meet" means — so the bound is `|W - wz| / 2`.
 *
 * ── Relationship to the common `(w * z - w) / 2` shortcut ────────────────────
 * That expression is the element's *growth* from zoom, and it equals this bound
 * only when the element exactly fills the viewport (`W === w`). Whenever the
 * video is contain-fitted into a differently-shaped viewport it is wrong in both
 * directions. With a 1000x1000 viewport and a 16:9 video (`w = 1000`,
 * `h = 562.5`), on the letterboxed axis at 1x the true slack is 218.75px while
 * the shortcut says 0 — so it wrongly forbids panning into the letterbox. At 2x
 * the true slack is 62.5px while the shortcut says 281.25 — so it lets the card
 * be dragged 219px too far, into empty space.
 */
export function centreDragBounds(
  viewportSize: Size,
  cardSize: Size,
  zoomLevel: number,
): { x: { min: number; max: number }; y: { min: number; max: number } } {
  const axis = (viewport: number, layout: number) => {
    // `viewport > 0` rather than a finiteness check: a zero viewport means "not
    // measured yet", and must yield no travel at all. Testing `isFinite` alone
    // would let 0 through and hand back a huge bound from `|0 - painted| / 2`.
    if (!Number.isFinite(viewport) || !(viewport > 0)) {
      return { min: 0, max: 0 };
    }
    if (!Number.isFinite(layout) || !(layout > 0)) {
      return { min: 0, max: 0 };
    }
    const zoom = Number.isFinite(zoomLevel) ? Math.max(0, zoomLevel) : 1;
    const bound = Math.abs((viewport - layout * zoom) / 2);
    // `-bound` is `-0` when the bound is zero. Harmless to framer, but it makes
    // the result awkward to assert on and to serialise, so normalise it.
    return { min: bound === 0 ? 0 : -bound, max: bound };
  };

  return {
    x: axis(viewportSize.width, cardSize.width),
    y: axis(viewportSize.height, cardSize.height),
  };
}

/**
 * Convert centre-origin bounds into framer-motion's `dragConstraints` rect.
 *
 * The rect form is NOT scale-blind — unlike `dragConstraints={someRef}`, framer
 * uses these numbers verbatim. Its internal maths is:
 *
 *   calcRelativeConstraints →  { min: layoutBox.min + left,  max: layoutBox.min + right - w }
 *   rebaseAxisConstraints   →  { min: left,                    max: right - w }
 *
 * so the measured layout box cancels and the effective window is
 * `[left, right - layoutSize]`. Supplying `left = -bound` and
 * `right = bound + layoutWidth` therefore yields `[-bound, +bound]`.
 *
 * `cardSize` must be the element's **unscaled layout** size, because that is the
 * `w` in the formula above.
 */
export function toDragConstraintsRect(
  bounds: { x: { min: number; max: number }; y: { min: number; max: number } },
  cardSize: Size,
): { top: number; bottom: number; left: number; right: number } {
  return {
    left: bounds.x.min,
    right: bounds.x.max + cardSize.width,
    top: bounds.y.min,
    bottom: bounds.y.max + cardSize.height,
  };
}

export type EdgeMode = "contain" | "bleed";

/**
 * Clamp one axis of a panned element.
 *
 * Three regimes, because no single rule serves both zoom levels and both edge
 * policies:
 *
 *  - `"bleed"`, or `extent > viewport` — the card cannot fully fit. Snapping to
 *    the nearest fit would fight the user mid-drag, so it slides until only
 *    `keepVisible` px remain on the leading edge. That is the "cannot lose the
 *    video off-screen" rule, and it degrades to a soft constraint rather than a
 *    wall.
 *  - `"contain"`, `extent <= viewport` — the card fits, so it is kept *fully*
 *    inside. The window is `[viewport - extent, 0]`: the card may sit anywhere in
 *    the viewport but its far edge can never pass the viewport edge.
 */
export function clampAxis(
  offset: number,
  extent: number,
  viewport: number,
  keepVisible: number,
  edgeMode: EdgeMode = "contain",
  /**
   * Where the element's unscaled top-left sits inside the viewport.
   *
   * Without this the whole range is derived as if the element started at 0, which
   * is only true when it fills the viewport. A card centred in a wider Preview has
   * a non-zero base, and dropping it shifts every limit by that amount: the Frame
   * stops short on one side and hangs off the other — an invisible wall.
   */
  base = 0,
): number {
  if (!Number.isFinite(offset)) return 0;
  if (!(viewport > 0) || !(extent > 0)) return 0;

  if (edgeMode !== "bleed" && extent <= viewport) {
    // `base + offset` must land within [0, viewport - extent].
    return clampRange(offset, -base, viewport - extent - base);
  }

  const keep = clampRange(keepVisible, 0, Math.min(viewport, extent));
  // `base + offset` in [keep - extent, viewport - keep].
  return clampRange(offset, keep - extent - base, viewport - keep - base);
}

/**
 * Free-mode bounds: keep the card overlapping the preview viewport, never
 * losing it entirely.
 *
 * `contentSize` must already be scaled (`scaledSize`).
 */
export function constrainToViewport(
  transform: Transform,
  contentSize: Size,
  viewportSize: Size,
  keepVisible = 48,
  edgeMode: EdgeMode = "contain",
  /** Top-left of the content at rest, inside the viewport. Defaults to the corner. */
  base: Point = { x: 0, y: 0 },
): Transform {
  const zoomLevel = Number.isFinite(transform.zoomLevel)
    ? Math.max(0, transform.zoomLevel)
    : 1;

  return {
    zoomLevel,
    position: {
      x: clampAxis(
        transform.position.x,
        contentSize.width,
        viewportSize.width,
        keepVisible,
        edgeMode,
        base.x,
      ),
      y: clampAxis(
        transform.position.y,
        contentSize.height,
        viewportSize.height,
        keepVisible,
        edgeMode,
        base.y,
      ),
    },
  };
}

/**
 * Cover-mode bounds: keep the card inside its cover box.
 *
 * When the card *is* the cover — which is the case here, the box is measured
 * from the cover itself — `extent >= box` and this resolves to `{x: 0, y: 0}`.
 * That is the point: the clamp is total, so there is no drag delta that can
 * escape it, and it still behaves sensibly if the card is ever smaller than
 * its box (pinned inside rather than pinned to a corner).
 */
export function constrainToBox(
  position: Point,
  contentSize: Size,
  boxSize: Size,
): Point {
  return {
    x: clampWithinBoxAxis(position.x, contentSize.width, boxSize.width),
    y: clampWithinBoxAxis(position.y, contentSize.height, boxSize.height),
  };
}

function clampWithinBoxAxis(
  offset: number,
  extent: number,
  box: number,
): number {
  if (!Number.isFinite(offset)) return 0;
  if (!(box > 0) || !(extent > 0)) return 0;
  if (extent >= box) return 0;
  return clampRange(offset, box - extent, 0);
}

/**
 * The frame-local point currently sitting under a viewport point.
 *
 * Inverts `scene(p) = base + position + zoom * p` from the module docblock:
 *
 *     anchor = (target - base - position) / zoom
 *
 * Total for a non-positive or non-finite zoom: there is no inverse to take, so
 * the zoom falls back to 1 rather than yielding `Infinity`/`NaN` offsets that
 * would then be written straight to a `translate()`.
 */
export function frameAnchorFor({
  target,
  base,
  position,
  zoomLevel,
}: {
  /** Zoom target in viewport coordinates. */
  target: Point;
  /** Top-left of the un-transformed frame box, in viewport coordinates. */
  base: Point;
  /** Current translate, in viewport pixels. */
  position: Point;
  /** Current zoom. */
  zoomLevel: number;
}): Point {
  const zoom =
    Number.isFinite(zoomLevel) && zoomLevel > 0 ? zoomLevel : 1;
  return {
    x: (finite(target.x) - finite(base.x) - finite(position.x)) / zoom,
    y: (finite(target.y) - finite(base.y) - finite(position.y)) / zoom,
  };
}

/**
 * The translate that puts `anchor` under `target` at `zoomLevel`.
 *
 * The inverse of `frameAnchorFor`, and the whole of Free mode's positioning:
 * the offset is a *consequence* of the zoom level and the point being aimed at,
 * never an accumulated drag delta. That is what makes the frame escapable —
 * there is no drag offset for a bound to clamp, and no pointer gesture for the
 * frame to be pinned behind.
 */
export function framePositionForTarget({
  target,
  base,
  anchor,
  zoomLevel,
}: {
  /** Zoom target in viewport coordinates. */
  target: Point;
  /** Top-left of the un-transformed frame box, in viewport coordinates. */
  base: Point;
  /** Point in frame-local pixels to hold under `target`. */
  anchor: Point;
  /** Zoom to place at. */
  zoomLevel: number;
}): Point {
  const zoom = Number.isFinite(zoomLevel) ? Math.max(0, zoomLevel) : 1;
  return {
    x: finite(target.x) - finite(base.x) - zoom * finite(anchor.x),
    y: finite(target.y) - finite(base.y) - zoom * finite(anchor.y),
  };
}

/** Non-finite numbers collapse to 0 so one bad input cannot poison a transform. */
function finite(value: number): number {
  return Number.isFinite(value) ? value : 0;
}

export interface ZoomAroundPointInput {
  /** Transform as it stands before this zoom step. */
  transform: Transform;
  /** Requested zoom. Clamped into `[minZoom, maxZoom]`. */
  nextZoom: number;
  /** Pointer position in viewport coordinates. */
  cursor: Point;
  /** Top-left of the un-transformed card box, in viewport coordinates. */
  base: Point;
  minZoom: number;
  maxZoom: number;
}

/**
 * Zoom while pinning the point under the cursor.
 *
 * Holding the cursor still means holding the same *local* point of the card
 * still, so the local point under the cursor is recovered from the current
 * transform and then carried to the new zoom level:
 *
 *     p  = (cursor - base - position) / zoomBefore
 *     p' = cursor - base - zoomAfter * p
 *
 * i.e. recover with `frameAnchorFor`, place with `framePositionForTarget`. The
 * wheel gesture needs only these two, which is why Free mode's writers are
 * expressed the same way rather than through a separate "zoom step" helper.
 *
 * Deliberately does **not** apply the viewport bound: the caller composes this
 * with `constrainToViewport` so there is exactly one place where bounds live.
 *
 * When the requested zoom is already pinned to a limit the transform is
 * returned untouched — otherwise a spinning wheel against the cap would keep
 * recomputing an offset and creep the card sideways.
 */
export function zoomAroundPoint({
  transform,
  nextZoom,
  cursor,
  base,
  minZoom,
  maxZoom,
}: ZoomAroundPointInput): Transform {
  const lowerBound = Math.max(Number.isFinite(minZoom) ? minZoom : 1, 0.01);
  const upperBound = Math.max(
    Number.isFinite(maxZoom) ? maxZoom : lowerBound,
    lowerBound,
  );

  const zoomBefore = Number.isFinite(transform.zoomLevel)
    ? transform.zoomLevel
    : 1;
  const requested = Number.isFinite(nextZoom) ? nextZoom : zoomBefore;
  const zoomAfter = clampRange(requested, lowerBound, upperBound);

  if (Math.abs(zoomAfter - zoomBefore) < 1e-6) return transform;
  // A zero starting zoom has no inverse: every frame-local point maps to the
  // same screen position, so there is no anchor to preserve and the transform
  // is handed back rather than moved somewhere arbitrary.
  if (!(zoomBefore > 0)) return transform;

  return {
    zoomLevel: zoomAfter,
    position: framePositionForTarget({
      target: cursor,
      base,
      anchor: frameAnchorFor({
        target: cursor,
        base,
        position: transform.position,
        zoomLevel: zoomBefore,
      }),
      zoomLevel: zoomAfter,
    }),
  };
}

/**
 * Normalise `WheelEvent.deltaY` to pixels.
 *
 * `deltaMode` varies between devices (and between `wheel` and trackpad pinch,
 * which Chromium reports with `ctrlKey` set), so raw `deltaY` is not a usable
 * zoom input.
 */
export function normalizeWheelDelta(deltaY: number, deltaMode = 0): number {
  if (!Number.isFinite(deltaY)) return 0;
  if (deltaMode === 1) return deltaY * 16; // DOM_DELTA_LINE
  if (deltaMode === 2) return deltaY * 400; // DOM_DELTA_PAGE
  return deltaY;
}

export interface ZoomFactorOptions {
  /** Higher = one notch changes the zoom more. */
  sensitivity?: number;
  /** Caps a single event so a violent trackpad flick cannot jump the zoom. */
  maxStepPx?: number;
}

/**
 * Convert a wheel delta into a *multiplicative* zoom factor.
 *
 * Multiplicative (rather than additive) so a notch feels like the same
 * percentage change at 100% and at 800%.
 */
export function zoomFactorFromWheelDelta(
  deltaY: number,
  deltaMode = 0,
  { sensitivity = 0.0025, maxStepPx = 120 }: ZoomFactorOptions = {},
): number {
  const pixels = normalizeWheelDelta(deltaY, deltaMode);
  if (pixels === 0) return 1;

  const step = clampRange(pixels, -maxStepPx, maxStepPx);
  return clampRange(Math.exp(-step * sensitivity), 0.2, 5);
}
