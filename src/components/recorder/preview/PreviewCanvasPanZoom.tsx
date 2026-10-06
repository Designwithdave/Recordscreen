import * as React from "react";
import { motion, useMotionValue, type MotionValue } from "framer-motion";
import { RotateLeft01Icon } from "hugeicons-react";

import { useControlledState } from "@/hooks/useControlledState";
import { Button } from "@/components/ui/button";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Slider } from "@/components/ui/slider";
import { cn } from "@/lib/utils";
import { Z_INDEX } from "@/lib/zIndex";

import { nearlyEqual } from "../editorUtils";
import {
  clampRange,
  computeBaseBox,
  constrainToBox,
  constrainToViewport,
  frameAnchorFor,
  framePositionForTarget,
  scaledSize,
  zoomFactorFromWheelDelta,
  type EdgeMode,
  type Point,
  type Size,
  type Transform,
} from "./panZoomMath";

const EMPTY_SIZE: Size = { width: 0, height: 0 };
const ZOOM_BUTTON_FACTOR = 1.25;
const KEYBOARD_PAN_STEP = 10;
const KEYBOARD_PAN_STEP_FAST = 50;
/** Slider operates on integer percent so the thumb is not fighting sub-pixels. */
const SLIDER_SCALE = 100;

export interface PreviewCanvasPanZoomHandle {
  resetView: () => void;
  zoomIn: () => void;
  zoomOut: () => void;
  setZoom: (zoomLevel: number) => void;
  toggleFreeMode: () => void;
}

export interface PreviewCanvasPanZoomProps {
  /**
   * The screen recording card — normally a `<video>`.
   *
   * Rendered exactly once and never re-parented when the mode toggles, which is
   * the whole reason this component does not swap wrappers. Remounting a
   * `<video>` drops its buffered range and restarts playback, so the mode
   * switch must never move this subtree in the DOM.
   */
  children: React.ReactNode;

  /** Cover aspect ratio. The cover box is contain-fitted into the viewport. */
  aspectRatio?: number;
  /** Breathing room between the viewport edge and the cover box, in px. */
  coverPadding?: number;
  /** Corner radius of the card while cover-bound. */
  borderRadius?: number;

  minZoom?: number;
  maxZoom?: number;
  /** Px of the card that must stay on screen in Free mode. */
  keepVisible?: number;
  /**
   * How the card is bounded inside the viewport. See `EdgeMode`. Defaults to
   * "contain", which keeps a fitting card whole; "bleed" lets it crop against
   * the scene edge at any zoom.
   */
  edgeMode?: EdgeMode;
  /** Wheel zoom sensitivity. Higher means one notch moves further. */
  wheelSensitivity?: number;
  wheelZoom?: boolean;
  showControls?: boolean;
  /**
   * Draw the cover's own backdrop (background + ring). Leave this on for a
   * standalone canvas. Turn it off when the card supplies its own chrome — the
   * editor's `.preview-frame.dynamic` already paints both, and two stacked
   * backdrops read as a doubled edge.
   */
  showCoverBackdrop?: boolean;
  /**
   * Crop the card to its cover while Cover-bound. Leave this on for a
   * standalone canvas. Turn it off when the card brings its own clip (same
   * geometry either way) *and* renders overlays that are meant to escape the
   * card edge.
   */
  clipToCard?: boolean;
  /**
   * Reported whenever the measured viewport changes. Lets a parent derive the
   * cover geometry arithmetically instead of running a second ResizeObserver on
   * the same box.
   */
onStageSizeChange?: (size: Size) => void;

  defaultIsFreeMode?: boolean;
  /** Controlled mode. Omit to let the component own it. */
  isFreeMode?: boolean;
  onFreeModeChange?: (isFreeMode: boolean) => void;

  /** Fires whenever the live transform changes, rAF-coalesced. */
  onTransformChange?: (transform: Transform) => void;
  /**
   * The director zoom — Smart Zoom keyframes, cursor-follow, click-zoom — as a
   * scale plus the normalised focus point it magnifies about.
   *
   * Cover mode ignores this: the host applies it to an inner element there, where
   * the cover's clip crops the result.
   *
   * Free mode applies it to the FRAME instead, which is the whole point of the
   * mode — the same magnification, but the frame's own box grows and travels
   * across the canvas rather than the image swelling inside a static rounded
   * rect. The numbers agree exactly: aiming at the focus point's resting place
   * and holding it there yields `translate = (1 - zoom) * focus`, which is the
   * offset the inner origin-based zoom produced. See the identity asserted in
   * `panZoomMath.test.ts`.
   *
   * Motion values rather than numbers because these are spring-animated every
   * frame; state would re-render the host 60 times a second.
   *
   * Pass `null` (or leave it out) when no director zoom is running, and Free
   * mode's own wheel/button/arrow framing owns the transform instead.
   *
   * ── Precedence ────────────────────────────────────────────────────────────
   * A director zoom and a user gesture both write the same transform, so whoever
   * wrote last wins, and there is only one owner at a time:
   *
   *   director present — it owns the transform for as long as it is supplied.
   *     A wheel notch lands and is then overwritten on the director's next
   *     spring tick. This matches the Cover tab, where a running director zoom
   *     likewise owns the magnification and the wheel does nothing.
   *   director null    — Free mode's own framing owns it, and the framing is
   *     preserved when a director zoom arrives and retired when one leaves.
   *
   * The two are never *composed*: multiplying a keyframed zoom by a user zoom
   * would double-count every zoom the director author already expressed.
   */
  directedZoom?: {
    scale: MotionValue<number>;
    originX: MotionValue<number>;
    originY: MotionValue<number>;
  } | null;
  /**
   * Adopt an externally-authored transform. **Object identity is the token** —
   * pass a new object to apply a new framing, and a stable reference to leave the
   * component alone. See the restore effect for why this is a seed and not a
   * controlled value.
   */
  restoreTransform?: Transform | null;

  className?: string;
}

/**
 * The main preview canvas with a screen recording that is locked to its cover
 * by default and can be released into free pan + zoom on demand.
 *
 * ── Free mode: the frame is a child of the canvas, not of the cover ─────────
 * Three properties, all of them about *where the frame sits in the tree* rather
 * than what numbers it is given:
 *
 *  1. Flattened. The frame box (`data-preview-card-layer`) is a direct child of
 *     the canvas root. The cover is not a DOM ancestor at all — it is the
 *     arithmetic in `computeBaseBox`, which is where the frame's resting rect
 *     comes from. So there is no cover element for the frame to be trapped
 *     inside, and no ancestor whose `overflow` could crop it.
 *
 *  2. Unmasked. `overflow` and `clip-path` are dropped in Free mode, and the
 *     host's own card chrome drops its clip too (see `clipToCard`). Nothing
 *     bounds the frame's painted area but the canvas root, which is the whole
 *     surface Free mode is allowed to reach.
 *
 *  3. Transformed directly. `scale()` and `translate` live on the frame itself,
 *     with `transform-origin: 0 0`, so the zoom and the movement coordinates
 *     are applied to the thing being moved — and in exactly the order the export
 *     compositor uses in `applyCardTransform`, so preview and export agree.
 *
 * ── Free mode: movement comes from coordinates, not from dragging ───────────
 * The translate is *derived* from a zoom target rather than accumulated from a
 * gesture: `position = target - base - zoom * anchor`, where `anchor` is the
 * point in frame-local pixels held under the target. Zooming at a point moves
 * the frame there; the arrow keys move the target. There is no drag offset, so
 * there is nothing for a drag constraint to fight and nothing that can be
 * dragged back behind a bound.
 *
 * ── How the two modes share one DOM node ─────────────────────────────────────
 * The obvious implementation — render `{children}` into a nested wrapper in one
 * mode and an absolutely-positioned wrapper in the other — remounts the video,
 * because React reconciles by tree position. Instead there is exactly one
 * wrapper for the lifetime of the component (`data-preview-card-layer`). What
 * changes between modes is only its numbers and its clip.
 *
 * The trade-off is that Free mode relies on the viewport's own `overflow:
 * hidden` for clipping rather than the cover's. That is exactly the boundary
 * the user is allowed to reach, so nothing is clipped that should be visible.
 */
export const PreviewCanvasPanZoom = React.forwardRef<
  PreviewCanvasPanZoomHandle,
  PreviewCanvasPanZoomProps
>(function PreviewCanvasPanZoom(
  {
    children,
    aspectRatio = 16 / 9,
    coverPadding = 0,
    borderRadius = 14,
    minZoom = 1,
    maxZoom = 8,
    keepVisible = 48,
    edgeMode = "contain",
    wheelSensitivity = 0.0025,
    wheelZoom = true,
    showControls = true,
    showCoverBackdrop = true,
    clipToCard = true,
onStageSizeChange,
    defaultIsFreeMode = false,
    isFreeMode: isFreeModeProp,
    onFreeModeChange,
onTransformChange,
    directedZoom = null,
    restoreTransform = null,
    className,
  },
  ref,
) {
  const stageRef = React.useRef<HTMLDivElement | null>(null);

  const [isFreeMode, setIsFreeMode] = useControlledState<boolean>({
    prop: isFreeModeProp,
    defaultProp: defaultIsFreeMode,
    onChange: onFreeModeChange,
  });

  const [stageSize, setStageSize] = React.useState<Size>(EMPTY_SIZE);

  // ── Measure the viewport ───────────────────────────────────────────────────
  // Same shape as the preview measurement in Editor.tsx: measure immediately,
  // then keep it fresh with a ResizeObserver and a window-resize fallback.
  const onStageSizeChangeRef = React.useRef(onStageSizeChange);
  onStageSizeChangeRef.current = onStageSizeChange;

  React.useEffect(() => {
    const element = stageRef.current;
    if (!element) return;

    const measure = () => {
      const rect = element.getBoundingClientRect();
      const next = { width: rect.width, height: rect.height };
      setStageSize((previous) =>
        nearlyEqual(previous.width, next.width) &&
        nearlyEqual(previous.height, next.height)
          ? previous
          : next
      );
      onStageSizeChangeRef.current?.(next);
    };

    measure();

    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", measure);
      return () => window.removeEventListener("resize", measure);
    }

    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const baseBox = React.useMemo(
    () => computeBaseBox(stageSize, aspectRatio, coverPadding),
    [stageSize, aspectRatio, coverPadding],
  );

// ── Transform ──────────────────────────────────────────────────────────────
// Motion values are the hot path: a wheel tick writes straight to the
  // transform with no React render in between, which is what keeps video
  // playback smooth while the frame is being zoomed.
  //
  // This layer owns the transform ONLY while Free mode is active. Cover mode has
  // its own, separate zoom — an origin-based one inside the Cover, applied by the
  // host to the recording element. The two are alternatives selected by the mode,
  // never composed, so there is never a case where both scale the frame.
  const x = useMotionValue(0);
  const y = useMotionValue(0);
  const scale = useMotionValue(1);

  // React mirror of the zoom, for the controls and the readout.
  const [zoomLevel, setZoomLevel] = React.useState(1);

  const onTransformChangeRef = React.useRef(onTransformChange);
  onTransformChangeRef.current = onTransformChange;

  /**
   * Free mode's zoom target, in stage coordinates, and the point in
   * frame-local pixels held under it.
   *
   * Together these two stand in for what a drag would have supplied — "where the
   * frame is" and "what the user is aiming at" — as *inputs* rather than as an
   * outcome. The position is computed from them, so it is always consistent and
   * never has to be reconciled after the fact.
   *
   * Refs rather than state: they change on every wheel tick, and a render per
   * tick would defeat the point of the motion values above.
   */
  const targetRef = React.useRef<Point | null>(null);
  const anchorRef = React.useRef<Point | null>(null);
  /**
   * The live Free-mode zoom, stored separately from `scale`.
   *
   * Cover mode pins `scale` to 1, so reading the zoom back out of the motion
   * value would silently discard the user's framing every time they glanced at
   * the Cover tab.
   */
const freeZoomRef = React.useRef(minZoom);

  /** Everything the input handlers need, readable without re-binding them. */
  const contextRef = React.useRef({
    isFreeMode,
    baseBox,
    stageSize,
    keepVisible,
    edgeMode,
    minZoom,
    maxZoom,
    wheelZoom,
    wheelSensitivity,
  });
  contextRef.current = {
    isFreeMode,
    baseBox,
    stageSize,
    keepVisible,
    edgeMode,
    minZoom,
    maxZoom,
    wheelZoom,
    wheelSensitivity,
  };

  const readTransform = React.useCallback(
    (): Transform => ({
      zoomLevel: scale.get(),
      position: { x: x.get(), y: y.get() },
    }),
    [scale, x, y],
  );

/** The target to aim at: the last one the user chose, else the canvas centre. */
  const readTarget = React.useCallback((): Point => {
    const stored = targetRef.current;
    if (stored) return stored;
    const { width, height } = contextRef.current.stageSize;
    return { x: width / 2, y: height / 2 };
  }, []);

  /** The frame's own centre — the default anchor, and what a reset restores. */
  const readCentre = React.useCallback((): Point => {
    const { width, height } = contextRef.current.baseBox;
    return { x: width / 2, y: height / 2 };
  }, []);

  /**
   * Free mode's single write path: place the frame so `anchor` — a point in
   * frame-local pixels — sits under `target` at `zoom`.
   *
   * Absolute rather than relative on purpose. Every Free-mode input (wheel,
   * buttons, arrows, the director zoom) is expressible as a `(target, anchor,
   * zoom)` triple, so they all funnel through here and there is exactly one
   * place where bounds live. Nothing here accumulates a delta, so nothing can be
   * wound back into a bound by repeating it.
   *
   * `constrainToViewport` bounds against the *stage*, with the frame's resting
   * rect passed as `base`. Using the cover's box there is the invisible-wall bug:
   * the frame stops short on one side and hangs off the other.
   */
  const placeFree = React.useCallback(
    (target: Point, zoom: number, anchor: Point) => {
      const context = contextRef.current;
      const base = { x: context.baseBox.left, y: context.baseBox.top };
      const zoomLevel = clampRange(zoom, context.minZoom, context.maxZoom);

      const next = constrainToViewport(
        {
          zoomLevel,
          position: framePositionForTarget({
            target,
            base,
            anchor,
            zoomLevel,
          }),
        },
        scaledSize(
          { width: context.baseBox.width, height: context.baseBox.height },
          zoomLevel,
        ),
        context.stageSize,
        context.keepVisible,
        context.edgeMode,
        base,
      );

      targetRef.current = target;
      anchorRef.current = anchor;
      freeZoomRef.current = next.zoomLevel;
      scale.set(next.zoomLevel);
      x.set(next.position.x);
      y.set(next.position.y);
    },
    [scale, x, y],
  );

  /**
   * A Free-mode *gesture*: re-pin the anchor on whatever is under `target` right
   * now, then place at the new zoom.
   *
   * Omit `anchor` for a fresh aim (a wheel notch on a new spot). Pass it to hold
   * a fixed point of the frame while the target moves — the buttons, the slider
   * and the arrow keys all do, which is why they do not drift.
   */
  const aimAt = React.useCallback(
    (target: Point, nextZoom: number, anchor?: Point | null) => {
      const context = contextRef.current;
      if (!context.isFreeMode) return;

      const base = { x: context.baseBox.left, y: context.baseBox.top };
      const current = readTransform();

      placeFree(
        target,
        nextZoom,
        anchor ??
          frameAnchorFor({
            target,
            base,
            position: current.position,
            zoomLevel: current.zoomLevel,
          }),
      );
    },
    [readTransform, placeFree],
  );

  /** Free-mode movement: relocate the target, carrying the frame with it. */
  const moveTarget = React.useCallback(
    (target: Point) => {
      aimAt(
        target,
        readTransform().zoomLevel,
        anchorRef.current ?? readCentre(),
      );
    },
    [aimAt, readTransform, readCentre],
  );

  /**
   * Re-derive the placement from the stored target + anchor.
   *
   * Runs on mount, on every mode switch and on every canvas resize. Because the
   * placement is a function of (target, anchor, zoom) rather than of a
   * remembered offset, a resize re-derives it exactly instead of nudging — and
   * a visit to Cover leaves the Free framing intact.
   */
  const rederiveFreeTransform = React.useCallback(() => {
    const context = contextRef.current;
    const base = { x: context.baseBox.left, y: context.baseBox.top };
    const anchor = anchorRef.current ?? {
      x: context.baseBox.width / 2,
      y: context.baseBox.height / 2,
    };
    // A target can outlive a shrink, so keep it inside the canvas: "zoom where I
    // last aimed" still has to mean something after a resize.
    const stored = targetRef.current;
    const target = stored
      ? {
          x: clampRange(stored.x, 0, context.stageSize.width),
          y: clampRange(stored.y, 0, context.stageSize.height),
        }
      : readTarget();

    aimAt(target, freeZoomRef.current, anchor);
  }, [aimAt, readTarget]);


// ── Mode + geometry reconciliation ─────────────────────────────────────────
  React.useEffect(() => {
    if (!isFreeMode) {
      // Cover renders `autoScale/autoX/autoY`, not these. They are pinned to the
      // cover's own box — whose size the frame matches — so the offset resolves
      // to the identity and the layer is geometrically identical to the frame
      // being a child of the cover.
      //
      // `freeZoomRef`, `targetRef` and `anchorRef` are deliberately left alone:
      // coming back to Free should restore the framing, not start over.
      //
      // The automatic transform is deliberately NOT clamped here: Smart Zoom is
      // authored (it has keyframes and a recorded click point) and is expressed
      // as an origin-based zoom about a point inside the frame. Clamping it would
      // fight the keyframe timeline.
      const locked = constrainToBox(
        { x: 0, y: 0 },
        { width: baseBox.width, height: baseBox.height },
        baseBox,
      );
      scale.set(1);
      x.set(locked.x);
      y.set(locked.y);
      return;
    }

    rederiveFreeTransform();
    // `stageSize`/`keepVisible`/`edgeMode`/`minZoom`/`maxZoom` are not read in the
    // body — `rederiveFreeTransform` reads them from `contextRef` so its own
    // identity stays stable. Listing them here is how this effect subscribes to
    // them: each one changes the placement, so each one must re-derive it. Do not
    // "tidy" them out.
  }, [
    isFreeMode,
    baseBox,
    stageSize,
    keepVisible,
    edgeMode,
    minZoom,
    maxZoom,
    rederiveFreeTransform,
    scale,
    x,
    y,
  ]);

  /**
   * Adopt an externally-authored transform — used to restore a saved project's
   * framing.
   *
   * Deliberately a *seed*, not a controlled prop. Making `transform` controlled
   * would mean pushing a value back up on every frame of a gesture, re-rendering
   * the host 60 times a second. Here, **object identity is the token**: the host
   * passes a stable reference that only changes when it genuinely wants a new
   * framing, so this effect fires on restores and never otherwise.
   *
   * The authored transform is converted into the target/anchor pair Free mode
   * stores — a restored framing is by definition "the frame's centre sits at
   * this offset" — and handed to `aimAt` UNCLAMPED. The canvas is frequently
   * still unmeasured at restore time (a project can be opened before the first
   * layout), and clamping against a zero-size canvas would silently flatten the
   * position. The reconciliation effect above re-derives as soon as a real size
   * arrives, so the authored framing survives.
   */
  React.useEffect(() => {
    if (!restoreTransform || !isFreeMode) return;

    const context = contextRef.current;
    const base = { x: context.baseBox.left, y: context.baseBox.top };
    const centre = {
      x: context.baseBox.width / 2,
      y: context.baseBox.height / 2,
    };
    const zoom = clampRange(
      restoreTransform.zoomLevel,
      context.minZoom,
      context.maxZoom,
    );

    // "The frame's centre sits at this offset" inverted into a target — the same
    // relation `framePositionForTarget` runs forwards.
    aimAt(
      {
        x: base.x + restoreTransform.position.x + zoom * centre.x,
        y: base.y + restoreTransform.position.y + zoom * centre.y,
      },
      zoom,
      centre,
    );
  }, [restoreTransform, isFreeMode, aimAt]);

  /**
   * The director zoom, applied to the frame.
   *
   * This is what makes the zoom *effect* work on the Free tab. Previously the
   * host pinned its inner Smart Zoom element to `scale: 1` whenever Free mode was
   * on, on the assumption that the frame layer was the only thing allowed to
   * zoom — which left Smart Zoom, keyframes and cursor-follow all silently dead.
   * Instead the same values are read here and expressed as a frame placement, so
   * the director zoom and the frame's own framing are the same operation rather
   * than two that had to be switched between.
   *
   * The focus point becomes both the anchor and the target's anchor point: it is
   * the frame-local point being magnified about, and — at 1x — where that point
   * already sits on the canvas. Aiming there and holding it reproduces the old
   * inner zoom's offset exactly, except the frame's own box grows with it.
   *
   * Subscribed rather than polled: the values are springs that tick every frame
   * during playback, and `placeFree` writes motion values, so there is no React
   * render in the loop — the rAF-coalesced mirror below is the only reader.
   */
  React.useEffect(() => {
    if (!isFreeMode || !directedZoom) return;

    const director = directedZoom;
    const apply = () => {
      const context = contextRef.current;
      const zoom = director.scale.get();
      // A zero or NaN scale would collapse the frame; the springs are only ever
      // briefly mid-transition, so bail rather than write a degenerate transform.
      if (!Number.isFinite(zoom) || zoom <= 0) return;

      const base = { x: context.baseBox.left, y: context.baseBox.top };
      const anchor = {
        x: context.baseBox.width * director.originX.get(),
        y: context.baseBox.height * director.originY.get(),
      };

      placeFree({ x: base.x + anchor.x, y: base.y + anchor.y }, zoom, anchor);
    };

    apply();
    const unsubscribes = [director.scale, director.originX, director.originY].map(
      (value) => value.on("change", apply),
    );
    return () => unsubscribes.forEach((unsubscribe) => unsubscribe());
  }, [isFreeMode, directedZoom, placeFree]);

  // ── Mirror the motion values into React state ──────────────────────────────
  // Coalesced to one read per frame, and skipped entirely when nothing actually
  // moved, so a continuous zoom does not queue a render per wheel event.
  React.useEffect(() => {
    let frame = 0;
    let last = { zoomLevel: NaN, x: NaN, y: NaN };

    const flush = () => {
      frame = 0;
      const next = {
        zoomLevel: scale.get(),
        x: x.get(),
        y: y.get(),
      };

      if (
        nearlyEqual(next.zoomLevel, last.zoomLevel) &&
        nearlyEqual(next.x, last.x) &&
        nearlyEqual(next.y, last.y)
      ) {
        return;
      }
      last = next;

      const transform: Transform = {
        zoomLevel: next.zoomLevel,
        position: { x: next.x, y: next.y },
      };
setZoomLevel(next.zoomLevel);
      onTransformChangeRef.current?.(transform);
    };

    const schedule = () => {
      if (frame) return;
      frame = requestAnimationFrame(flush);
    };

    const unsubscribes = [scale, x, y].map((value) =>
      value.on("change", schedule),
    );

    return () => {
      unsubscribes.forEach((unsubscribe) => unsubscribe());
      if (frame) cancelAnimationFrame(frame);
    };
  }, [scale, x, y]);

  // ── Wheel zoom ─────────────────────────────────────────────────────────────
  // Registered natively and non-passively. React's `onWheel` is bound as a
  // passive listener at the root, so calling `preventDefault()` there is a
  // no-op — this is the only way to actually swallow the wheel.
  React.useEffect(() => {
    const element = stageRef.current;
    if (!element) return;

    const handleWheel = (event: WheelEvent) => {
      const context = contextRef.current;

      // Cover mode deliberately does not swallow the wheel, so the surrounding
      // scroll containers keep behaving normally.
      if (!context.isFreeMode || !context.wheelZoom) return;
      if (context.stageSize.width <= 0 || context.stageSize.height <= 0) return;

      event.preventDefault();

      const rect = element.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;

const factor = zoomFactorFromWheelDelta(
        event.deltaY,
        event.deltaMode,
        { sensitivity: context.wheelSensitivity },
      );

      // The pointer *is* the zoom target: aiming the next step at it is what
      // moves the frame, so there is nothing to drag. Omitting the anchor
      // re-pins on whatever is under the cursor right now, which is what makes
      // repeated notches read as one continuous zoom.
      aimAt(
        {
          x: event.clientX - rect.left,
          y: event.clientY - rect.top,
        },
        readTransform().zoomLevel * factor,
      );
    };

    element.addEventListener("wheel", handleWheel, { passive: false });
    return () => element.removeEventListener("wheel", handleWheel);
  }, [aimAt, readTransform]);

  // ── Discrete zoom commands ─────────────────────────────────────────────────
  const zoomToLevel = React.useCallback(
    (nextZoom: number) => {
      if (!contextRef.current.isFreeMode) return;
      // Zoom about the target the user last aimed at, so the buttons and the
      // slider stay attached to the current framing instead of snapping back to
      // the centre on every press.
      aimAt(readTarget(), nextZoom, anchorRef.current);
    },
    [aimAt, readTarget],
  );

  const zoomBy = React.useCallback(
    (factor: number) => {
      zoomToLevel(readTransform().zoomLevel * factor);
    },
    [readTransform, zoomToLevel],
  );

  const resetView = React.useCallback(() => {
    const context = contextRef.current;
    if (!context.isFreeMode) return;
    aimAt(
      { x: context.stageSize.width / 2, y: context.stageSize.height / 2 },
      context.minZoom,
      readCentre(),
    );
  }, [aimAt, readCentre]);

  React.useImperativeHandle(
    ref,
    () => ({
      resetView,
      zoomIn: () => zoomBy(ZOOM_BUTTON_FACTOR),
      zoomOut: () => zoomBy(1 / ZOOM_BUTTON_FACTOR),
      setZoom: zoomToLevel,
      toggleFreeMode: () => setIsFreeMode(!contextRef.current.isFreeMode),
    }),
    [resetView, zoomBy, zoomToLevel, setIsFreeMode],
  );

  // ── Keyboard ───────────────────────────────────────────────────────────────
  const handleKeyDown = React.useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      // Only when the canvas itself has focus, so the zoom slider and the mode
      // toggle keep their own arrow-key handling.
      if (event.target !== event.currentTarget) return;
      if (!contextRef.current.isFreeMode) return;

      /**
       * Claim the keystroke.
       *
       * React 17+ dispatches synthetic events from a listener on the root
       * container, so by the time this runs the native event is mid-bubble and
       * has not reached `document`/`window` yet. `preventDefault()` alone only
       * suppresses the browser default (page scroll); any `window`-level
       * keydown listener still fires afterwards.
       *
       * Stopping the *native* event is what makes these shortcuts exclusive.
       * Without it, Escape would both leave Free mode and reach the editor's
       * new-recording-menu handler (which calls `.focus()` on its own button,
       * yanking focus out from under us), and any future `window` arrow binding
       * would fight the pan.
       */
      const claim = () => {
        event.preventDefault();
        event.nativeEvent.stopPropagation();
      };

      if (event.key === "Escape") {
        claim();
        setIsFreeMode(false);
        return;
      }
      if (event.key === "0") {
        claim();
        resetView();
        return;
      }
      if (event.key === "+" || event.key === "=") {
        claim();
        zoomBy(ZOOM_BUTTON_FACTOR);
        return;
      }
      if (event.key === "-" || event.key === "_") {
        claim();
        zoomBy(1 / ZOOM_BUTTON_FACTOR);
        return;
      }

/**
       * Arrows move the *target*, not the frame's offset.
       *
       * At a fixed zoom and a held anchor the translate is exactly `Δtarget` —
       * that is the algebra in `zoomToTarget` — so nudging the target by `step`
       * nudges the frame by `step`, with no drag state anywhere in the path.
       */
      const step = event.shiftKey ? KEYBOARD_PAN_STEP_FAST : KEYBOARD_PAN_STEP;
      const target = readTarget();
      const next: Record<string, Point | undefined> = {
        ArrowLeft: { x: target.x - step, y: target.y },
        ArrowRight: { x: target.x + step, y: target.y },
        ArrowUp: { x: target.x, y: target.y - step },
        ArrowDown: { x: target.x, y: target.y + step },
      };
      const moved = next[event.key];
      if (!moved) return;

      claim();
      moveTarget(moved);
    },
    [resetView, zoomBy, moveTarget, readTarget, setIsFreeMode],
  );

  const hasMeasured = baseBox.width > 0 && baseBox.height > 0;

  return (
    <div
      ref={stageRef}
      role="region"
      aria-label="Video preview"
      tabIndex={0}
      data-preview-mode={isFreeMode ? "free" : "cover"}
      onKeyDown={handleKeyDown}
      className={cn(
        // Deliberately NOT `.preview-root`: that global class carries layout
        // rules (including `padding: … !important`) that would offset the
        // absolute card box this component positions by measurement.
        "relative isolate overflow-hidden outline-none",
        "focus-visible:ring-2 focus-visible:ring-ring",
        className,
      )}
    >
      {/*
        Cover boundary — the box the card is locked to in Cover mode. It draws
        the card backdrop and ring and marks the safe area. It must not clip the
        layer, because in Free mode the card is allowed past it, hence
        `pointer-events-none` and no overflow of its own.
      */}
      {showCoverBackdrop && (
        <div
          aria-hidden="true"
          className={cn(
            "pointer-events-none absolute transition-opacity duration-200",
            isFreeMode ? "opacity-0" : "opacity-100",
          )}
          style={{
            left: baseBox.left,
            top: baseBox.top,
            width: baseBox.width,
            height: baseBox.height,
            borderRadius,
            background: "var(--preview-card-bg)",
            boxShadow: "var(--preview-card-ring)",
            zIndex: 0,
          }}
        />
      )}

{/*
        The frame itself — and the only element ever transformed. It is a direct
        child of the canvas root, with no cover element above it, so there is no
        container for it to be trapped inside.
      */}
      <motion.div
        data-preview-card-layer=""
        data-mode={isFreeMode ? "free" : "cover"}
        // Focus the canvas so the keyboard shortcuts work without first tabbing
        // to the slider. This is all the pointer surface there is: there is no
        // `drag`, because the frame's position is derived from the zoom target
        // rather than accumulated from a gesture.
        onPointerDown={() => stageRef.current?.focus({ preventScroll: true })}
        style={{
          position: "absolute",
          left: baseBox.left,
          top: baseBox.top,
          width: baseBox.width,
          height: baseBox.height,
          // 0 0 keeps `framePositionForTarget`'s algebra honest; see panZoomMath.
          transformOrigin: "0 0",
          x,
          y,
          scale,
          // ── No masking in Free mode ──────────────────────────────────────────
          // Both of these are dropped so nothing crops the frame except the
          // canvas root, which is the whole surface Free mode may reach:
          //   `overflow`     — no hidden box to clip the painted area.
          //   `clipPath`     — no rounded-rect crop inherited from the cover.
          // `clipToCard={false}` additionally turns the crop off in Cover mode,
          // for a host whose card already clips itself and which also renders
          // card-relative overlays that must be allowed past the card edge — the
          // editor's cursor overlay is one, and the export compositor draws the
          // cursor unclipped, so clipping it here would make the preview lie
          // about the exported frame. The card's own clip is byte-identical
          // geometry, since the layer's box IS the card box in Cover mode.
          overflow: isFreeMode || !clipToCard ? "visible" : "hidden",
          clipPath:
            isFreeMode || !clipToCard ? "none" : `inset(0 round ${borderRadius}px)`,
          borderRadius,
          zIndex: Z_INDEX.previewCardLayer,
          touchAction: "none",
          userSelect: "none",
          WebkitUserSelect: "none",
          willChange: "transform",
          backfaceVisibility: "hidden",
        }}
        className={cn(
          "absolute",
          isFreeMode && "shadow-[0_24px_60px_-12px_rgba(0,0,0,0.45)]",
        )}
      >
        {children}
      </motion.div>

      {showControls && hasMeasured && (
        <div
          className={cn(
            "absolute left-1/2 flex -translate-x-1/2 items-center gap-2 rounded-2xl",
            "border border-border/60 bg-popover/85 p-1.5 shadow-lg backdrop-blur-xl",
          )}
          style={{ bottom: 12, zIndex: Z_INDEX.previewControls }}
        >
          <SegmentedControl
            className="w-auto"
            value={isFreeMode ? "free" : "cover"}
            onChange={(value) => setIsFreeMode(value === "free")}
            options={[
              { label: "Cover", value: "cover" },
              { label: "Free", value: "free" },
            ]}
          />

          {isFreeMode && (
            <>
              <div className="h-6 w-px bg-border/70" />

              <Button
                variant="ghost"
                size="icon"
                aria-label="Zoom out"
                onClick={() => zoomBy(1 / ZOOM_BUTTON_FACTOR)}
              >
                −
              </Button>

              <Slider
                aria-label="Zoom level"
                className="w-28"
                min={Math.round(minZoom * SLIDER_SCALE)}
                max={Math.round(maxZoom * SLIDER_SCALE)}
                step={1}
                value={[Math.round(zoomLevel * SLIDER_SCALE)]}
                onValueChange={([next]) => zoomToLevel(next / SLIDER_SCALE)}
              />

              <span className="w-11 shrink-0 text-right text-xs tabular-nums text-foreground/60">
                {Math.round(zoomLevel * SLIDER_SCALE)}%
              </span>

              <Button
                variant="ghost"
                size="icon"
                aria-label="Zoom in"
                onClick={() => zoomBy(ZOOM_BUTTON_FACTOR)}
              >
                +
              </Button>

              <Button
                variant="ghost"
                size="icon"
                aria-label="Reset view"
                onClick={resetView}
              >
                <RotateLeft01Icon className="h-4 w-4" />
              </Button>
            </>
          )}
        </div>
      )}
    </div>
  );
});
