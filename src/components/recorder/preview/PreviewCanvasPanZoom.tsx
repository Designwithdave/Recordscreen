import * as React from "react";
import { createPortal } from "react-dom";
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

/**
 * What the preview reports on every transform change.
 *
 * The rendered transform and the *persistable* framing are deliberately separate.
 * Under a director zoom the rendered transform changes every frame of playback,
 * so snapshotting it into a project file would freeze one arbitrary zoom and lose
 * the authored timeline. The user's own magnification, plus whether a director was
 * driving, is everything a renderer needs to recompose the rest itself.
 */
export interface FramingReport {
  /** The frame's actual transform, in stage px — what `applyCardTransform` wants. */
  transform: Transform;
  /** The user's magnification, without the director's contribution. */
  userZoom: number;
  /**
   * The frame's transform with the director's contribution removed. Meaningful
   * only when `directorDriven` is false; carried so a host can persist it.
   */
  userPosition: Point;
  /** True when a director zoom is supplying the anchor and contributing scale. */
  directorDriven: boolean;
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
  /** Aspect ratio preset exposed by the preview toolbar. */
  toolbarAspectRatio?: string;
  onToolbarAspectRatioChange?: (ratio: string) => void;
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
  /** Optional sibling mount for the floating framing controls. */
  controlsPortalTarget?: HTMLElement | null;
  /** Hide the Free-mode aim marker when another cursor already marks the target. */
  showTargetMarker?: boolean;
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
  /** Manual magnification inside the fixed Cover frame. */
  coverZoom?: number;
  onCoverZoomChange?: (zoom: number) => void;

  /** Fires whenever the live transform changes, rAF-coalesced. */
  /**
   * Fires whenever the live transform changes, rAF-coalesced.
   *
   * Reports the rendered transform *and* the persistable split — see
   * `FramingReport`. A host that only wants to redraw a readout can use
   * `report.transform`.
   */
  onTransformChange?: (report: FramingReport) => void;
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
   * ── How it composes with the user's own zoom ───────────────────────────────
   * The split is by responsibility, and both halves stay live:
   *
   *   the director owns *where* — its focus point becomes the anchor, so the
   *     frame grows around the authored subject;
   *   the user owns *how much* — their zoom multiplies the director's scale.
   *
   * So a wheel notch always moves the frame, Smart Zoom or not. It is not
   * last-writer-wins: with an overwriting scheme the director's next spring tick
   * reverted every user gesture, which made the zoom controls look broken the
   * moment Smart Zoom was enabled.
   *
   * Nor are they multiplied into the *export*, because the renderers skip their
   * inner Smart Zoom whenever Free owns the card (see `cardPanZoom`) — the
   * composed transform this component reports is the whole story as far as they
   * are concerned.
   *
   * One consequence worth knowing: `maxZoom` bounds the product, not the user
   * half, so at a high director zoom the frame can reach the ceiling before the
   * user's own slider does.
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
 * ── Free mode: one transform, two independent inputs ───────────────────────
 * The translate is *derived* from a zoom target rather than accumulated from a
 * gesture: `position = target - base - zoom * anchor`, where `anchor` is the
 * point in frame-local pixels held under the target. Zooming at a point moves
 * the frame there; the arrow keys move the target. There is no drag offset, so
 * there is nothing for a drag constraint to fight and nothing that can be
 * dragged back behind a bound.
 *
 * Two things can aim that target, and they are kept in separate refs and
 * *combined* on every write rather than racing to overwrite each other:
 *
 *   the user     — cursor position, buttons, slider, arrow keys, project restore.
 *   the director — Smart Zoom keyframes and cursor-follow, via `directedZoom`.
 *
 * The director owns *where* (its focus point becomes the anchor) and the user
 * owns *how much* (their zoom multiplies the director's scale). Last-writer-wins
 * was tried first and is worse than it sounds: the director's springs tick every
 * frame during playback, so every user gesture was reverted on the next tick and
 * the zoom controls looked broken the moment Smart Zoom was enabled.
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
    toolbarAspectRatio = "Auto",
    onToolbarAspectRatioChange,
    coverPadding = 0,
    borderRadius = 14,
    minZoom = 1,
    maxZoom = 8,
    keepVisible = 48,
    edgeMode = "contain",
    wheelSensitivity = 0.0025,
    wheelZoom = true,
    showControls = true,
    controlsPortalTarget = null,
    showTargetMarker = true,
    showCoverBackdrop = true,
    clipToCard = true,
onStageSizeChange,
    defaultIsFreeMode = false,
    isFreeMode: isFreeModeProp,
    onFreeModeChange,
    coverZoom: coverZoomProp,
    onCoverZoomChange,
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
  const [coverZoom, setCoverZoom] = useControlledState<number>({
    prop: coverZoomProp,
    defaultProp: 1,
    onChange: onCoverZoomChange,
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
      // Layout box, not getBoundingClientRect(): an ancestor may scale this
      // stage (the camera layouts shrink the whole card for Split screen,
      // Camera cutout and Fullscreen camera), and a scaled measurement here
      // fed back into the scene geometry — the preview then shrank whenever
      // anything re-measured during such a layout (window resize, a panel
      // opening), and Split screen came out small and off-centre.
      const next = {
        width: element.offsetWidth || element.getBoundingClientRect().width,
        height: element.offsetHeight || element.getBoundingClientRect().height,
      };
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
  // host to the recording element. On the Cover tab the two are alternatives and
  // only one ever runs. In Free mode they are *composed* below, because the
  // director's values arrive as a transform rather than as an inner element's
  // scale — see `recompute`.
  const x = useMotionValue(0);
  const y = useMotionValue(0);
  const scale = useMotionValue(1);

  const onTransformChangeRef = React.useRef(onTransformChange);
  onTransformChangeRef.current = onTransformChange;

  /**
   * The two independent inputs to Free mode's transform. They are kept apart and
   * combined on every write, rather than one overwriting the other, so that
   * neither can silently undo the other.
   *
   *   user     — where the user is aiming (`target`, stage coordinates) and the
   *              frame point held there (`anchor`, frame-local pixels), plus
   *              their own magnification (`userZoom`). Set by the wheel, the
   *              buttons, the slider, the arrow keys and a project restore.
   *   director — the Smart Zoom scale and the frame point it magnifies about.
   *              Set by the host's springs, every frame during playback.
   *
   * Refs rather than state: they change on every wheel tick and every animation
   * frame, and a render per tick would defeat the point of the motion values
   * above. `userZoom` is the one exception — the controls need to display it, so
   * it has a state mirror alongside the ref.
   */
  const targetRef = React.useRef<Point | null>(null);
  const anchorRef = React.useRef<Point | null>(null);
  const userZoomRef = React.useRef(minZoom);
  const [userZoom, setUserZoom] = React.useState(minZoom);

  /** The director's latest contribution, or `null` while none is running. */
  const directorRef = React.useRef<{ zoom: number; anchor: Point } | null>(null);

  /**
   * Where the frame would sit if the director stopped right now.
   *
   * Kept because it is the only way to hand the transform back cleanly: the
   * director's anchor replaces the user's while it runs, and the user's aim point
   * is not otherwise recoverable from the composed result. Recorded on every
   * recompute so the hand-back needs no special case.
   */
  const userPlacementRef = React.useRef<Point>({ x: 0, y: 0 });

  /** The zoom-target marker, positioned imperatively — see `placeFree`. */
  const markerRef = React.useRef<HTMLDivElement | null>(null);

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
   * Absolute rather than relative on purpose. Every Free-mode input is
   * expressible as a `(target, anchor, zoom)` triple, so they all funnel through
   * here and there is exactly one place where bounds live. Nothing here
   * accumulates a delta, so nothing can be wound back into a bound by repeating
   * it.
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

      scale.set(next.zoomLevel);
      x.set(next.position.x);
      y.set(next.position.y);

      /**
       * Move the zoom-target marker straight onto `target`, with no React
       * render. The marker sits at the point the frame is pinned around, so it
       * stays correct for both owners of the transform: the user's cursor and
       * the director's focus point land in the same place. Driving it here
       * rather than from state matters — this runs on every frame of playback,
       * and a render per frame to move a 12px dot would be absurd.
       */
      const marker = markerRef.current;
      if (marker) {
        marker.style.transform = `translate3d(${target.x}px, ${target.y}px, 0) translate(-50%, -50%)`;
      }
    },
    [scale, x, y],
  );

  /**
   * Combine the two inputs into one placement. The only thing that ever calls
   * `placeFree`.
   *
   * The director and the user compose rather than compete, which is the whole
   * point of keeping them in separate refs:
   *
   *   the director decides *what* is magnified — its focus point becomes both
   *   the anchor and, at 1x, the target's own resting place, so the frame grows
   *   around the authored subject;
   *   the user decides *how much* — `userZoom` multiplies the director's scale.
   *
   * Previously the director simply overwrote the transform, so a wheel notch was
   * reverted on its next spring tick and the user-facing zoom controls looked
   * broken whenever Smart Zoom was on. Multiplying keeps both live at once, and
   * the export stays correct either way: the renderers skip their inner Smart
   * Zoom whenever Free owns the card, so this composed transform is the whole
   * story as far as they are concerned.
   */
  const recompute = React.useCallback(() => {
    const context = contextRef.current;
    if (!context.isFreeMode) return;

    const base = { x: context.baseBox.left, y: context.baseBox.top };
    const director = directorRef.current;

    let anchor: Point;
    let target: Point;
    let userAnchor: Point | null = null;

    if (director) {
      anchor = director.anchor;
      target = { x: base.x + anchor.x, y: base.y + anchor.y };
      userAnchor = anchorRef.current;
    } else {
      target = readTarget();
      const current = readTransform();
      // Re-pin from the live transform when no anchor has been chosen yet, so the
      // first gesture zooms about whatever is under the aim point. Afterwards the
      // anchor is held, which is what stops the buttons and the slider drifting.
      anchorRef.current ??= frameAnchorFor({
        target,
        base,
        position: current.position,
        zoomLevel: current.zoomLevel,
      });
      anchor = anchorRef.current;
      // The user's own anchor, so the hand-back placement below can use it. Taken
      // before the director's anchor overwrites the local — the ref itself is
      // untouched by the director, so this is simply the user's last choice.
      userAnchor = anchorRef.current;
    }

    placeFree(target, (director?.zoom ?? 1) * userZoomRef.current, anchor);

    /**
     * Record where the frame would sit with the director removed.
     *
     * Without a director this is the identical computation, so the two paths
     * cannot drift; with one, it is the only way back to the user's aim point,
     * since the director's anchor has replaced it in the composed result.
     */
    userPlacementRef.current = framePositionForTarget({
      target: readTarget(),
      base,
      anchor:
        userAnchor ?? { x: context.baseBox.width / 2, y: context.baseBox.height / 2 },
      zoomLevel: userZoomRef.current,
    });
  }, [placeFree, readTarget, readTransform]);

  /** Set the user's own magnification, then re-place. */
  const setUserZoomTo = React.useCallback(
    (next: number) => {
      const context = contextRef.current;
      const clamped = clampRange(next, context.minZoom, context.maxZoom);
      userZoomRef.current = clamped;
      setUserZoom(clamped);
      recompute();
    },
    [recompute],
  );

  /**
   * A Free-mode gesture at a new aim point.
   *
   * Clearing `anchorRef` forces `recompute` to re-pin under the new cursor, so
   * each wheel notch zooms about whatever is under it — the frame follows the
   * pointer, with no accumulated delta and nothing to clamp against a bound.
   */
  const zoomAt = React.useCallback(
    (target: Point, nextZoom: number) => {
      const context = contextRef.current;
      if (!context.isFreeMode) return;
      targetRef.current = target;
      anchorRef.current = null;
      setUserZoomTo(nextZoom);
    },
    [setUserZoomTo],
  );

  /** Free-mode movement: relocate the target, carrying the frame with it. */
  const moveTarget = React.useCallback(
    (target: Point) => {
      if (!contextRef.current.isFreeMode) return;
      targetRef.current = target;
      recompute();
    },
    [recompute],
  );

/**
   * Re-derive the placement after a geometry change.
   *
   * Runs on mount, on every mode switch and on every canvas resize. Because the
   * placement is a function of (target, anchor, zoom) rather than of a
   * remembered offset, a resize re-derives it exactly instead of nudging — and
   * a visit to Cover leaves the Free framing intact, since none of the user refs
   * are touched here.
   *
   * A target can outlive a shrink, so it is pulled back inside the canvas:
   * "zoom where I last aimed" still has to mean something after a resize.
   */
  const rederiveFreeTransform = React.useCallback(() => {
    const context = contextRef.current;
    const stored = targetRef.current;
    if (stored) {
      targetRef.current = {
        x: clampRange(stored.x, 0, context.stageSize.width),
        y: clampRange(stored.y, 0, context.stageSize.height),
      };
    }
    recompute();
  }, [recompute]);


// ── Mode + geometry reconciliation ─────────────────────────────────────────
  React.useEffect(() => {
    if (!isFreeMode) {
      // Cover renders `autoScale/autoX/autoY`, not these. They are pinned to the
      // cover's own box — whose size the frame matches — so the offset resolves
      // to the identity and the layer is geometrically identical to the frame
      // being a child of the cover.
      //
      // `userZoomRef`, `targetRef` and `anchorRef` are deliberately left alone:
      // coming back to Free should restore the framing, not start over. The
      // director's contribution is left alone for the same reason.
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
   * The authored transform is split back into the user's own zoom and aim point.
   * The split is only well defined for a *centred* anchor, so that is the choice:
   * a restored framing is read as "the frame's centre sits at this offset". That
   * reproduces the saved position exactly whenever no director zoom is running.
   *
   * While a director zoom *is* running it owns the anchor, so the saved position
   * is necessarily superseded — the director is authored per-frame and there is
   * no translation left over for a static framing to occupy. The user's zoom is
   * still restored and keeps composing on top.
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

    // "The frame's centre sits at this offset" inverted into an aim point — the
    // same relation `framePositionForTarget` runs forwards. Split into the
    // user's own zoom and target rather than written as one transform, so the
    // director can keep composing on top of it.
    targetRef.current = {
      x: base.x + restoreTransform.position.x + zoom * centre.x,
      y: base.y + restoreTransform.position.y + zoom * centre.y,
    };
    anchorRef.current = centre;
    userZoomRef.current = zoom;
    setUserZoom(zoom);
    recompute();
  }, [restoreTransform, isFreeMode, recompute]);

  /**
   * The director zoom, folded into the frame's transform.
   *
   * This is what makes the zoom *effect* work on the Free tab. Previously the
   * host pinned its inner Smart Zoom element to `scale: 1` whenever Free mode was
   * on, on the assumption that the frame layer was the only thing allowed to
   * zoom — which left Smart Zoom, keyframes and cursor-follow all silently dead.
   *
   * The focus point is stored, not applied: `recompute` owns the composition, so
   * the director's contribution multiplies the user's zoom instead of replacing
   * the transform. `apply` therefore only records two numbers and asks for a
   * re-place, which keeps this subscription free of any placement logic of its
   * own — the two owners cannot drift apart.
   *
   * Subscribed rather than polled: the values are springs that tick every frame
   * during playback, and `placeFree` writes motion values, so there is no React
   * render in the loop — the rAF-coalesced mirror below is the only reader.
   */
  React.useEffect(() => {
    if (!isFreeMode || !directedZoom) return;

    const director = directedZoom;
    const apply = () => {
      const zoom = director.scale.get();
      // A zero or NaN scale would collapse the frame; the springs are only ever
      // briefly mid-transition, so bail rather than record a degenerate zoom.
      if (!Number.isFinite(zoom) || zoom <= 0) return;

      const { width, height } = contextRef.current.baseBox;
      directorRef.current = {
        zoom,
        anchor: {
          x: width * director.originX.get(),
          y: height * director.originY.get(),
        },
      };
      recompute();
    };

    apply();
    const unsubscribes = [director.scale, director.originX, director.originY].map(
      (value) => value.on("change", apply),
    );

    return () => {
      unsubscribes.forEach((unsubscribe) => unsubscribe());
      // Hand the transform back to the user rather than freezing it at whatever
      // the director happened to be showing when it stopped.
      directorRef.current = null;
      recompute();
    };
  }, [isFreeMode, directedZoom, recompute]);

// ── Mirror the motion values into React state ──────────────────────────────
  // Coalesced to one read per frame, and skipped entirely when nothing actually
  // moved, so a continuous zoom does not queue a render per wheel event. There
  // is deliberately no React state for the transform itself: the controls show
  // the *user's* zoom (the only part they set), and the frame reads the motion
  // values directly.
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
      onTransformChangeRef.current?.({
        transform,
        userZoom: userZoomRef.current,
        userPosition: userPlacementRef.current,
        directorDriven: directorRef.current !== null,
      });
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

      if (!context.wheelZoom) return;
      if (context.stageSize.width <= 0 || context.stageSize.height <= 0) return;

      event.preventDefault();

      const rect = element.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      // Screen pixels → stage pixels, in case an ancestor scales the stage.
      const screenToStage = element.offsetWidth > 0 ? element.offsetWidth / rect.width : 1;

      const factor = zoomFactorFromWheelDelta(
        event.deltaY,
        event.deltaMode,
        { sensitivity: context.wheelSensitivity },
      );

      if (!context.isFreeMode) {
        setCoverZoom(clampRange(coverZoom * factor, context.minZoom, context.maxZoom));
        return;
      }

      // The pointer *is* the zoom target: aiming the next step at it is what
      // moves the frame, so there is nothing to drag. The step is applied to the
      // user's own zoom, which the director then multiplies — so a notch always
      // moves the frame, whether or not Smart Zoom is running.
      zoomAt(
        {
          x: (event.clientX - rect.left) * screenToStage,
          y: (event.clientY - rect.top) * screenToStage,
        },
        userZoomRef.current * factor,
      );
    };

    element.addEventListener("wheel", handleWheel, { passive: false });
    return () => element.removeEventListener("wheel", handleWheel);
  }, [zoomAt, coverZoom, setCoverZoom]);

  // ── Discrete zoom commands ─────────────────────────────────────────────────
  /**
   * Buttons and slider. These hold the existing anchor rather than re-pinning,
   * so pressing `+` repeatedly grows the frame about one fixed point instead of
   * creeping toward the last pointer position.
   */
  const zoomToLevel = React.useCallback(
    (nextZoom: number) => {
      const context = contextRef.current;
      if (context.isFreeMode) setUserZoomTo(nextZoom);
      else setCoverZoom(clampRange(nextZoom, context.minZoom, context.maxZoom));
    },
    [setUserZoomTo, setCoverZoom],
  );

  const zoomBy = React.useCallback(
    (factor: number) => {
      zoomToLevel((contextRef.current.isFreeMode ? userZoomRef.current : coverZoom) * factor);
    },
    [zoomToLevel, coverZoom],
  );

  const resetView = React.useCallback(() => {
    const context = contextRef.current;
    if (!context.isFreeMode) {
      setCoverZoom(context.minZoom);
      return;
    }
    // Back to the frame's own box, aimed at the canvas centre. The director's
    // contribution, if any, is left intact — reset means "undo my framing", not
    // "discard the authored zoom".
targetRef.current = {
      x: context.stageSize.width / 2,
      y: context.stageSize.height / 2,
    };
    anchorRef.current = readCentre();
    setUserZoomTo(context.minZoom);
  }, [setUserZoomTo, readCentre, setCoverZoom]);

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
        if (!contextRef.current.isFreeMode) return;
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

      if (!contextRef.current.isFreeMode) return;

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

      {/*
        The zoom-target marker.

        Free mode's whole model is "the frame is pinned around this point" — the
        user's cursor while they aim, or the director's focus point while a
        zoom is authored. Neither is otherwise visible, so a frame that slides
        across the canvas reads as arbitrary drift. This is the affordance that
        makes it legible.

        Deliberately an `absolute` sibling of the frame, not a descendant: inside
        the frame it would inherit `scale()` and the marker would grow and slide
        along with the content instead of marking a point *in the canvas*.

        Positioned by `placeFree` writing `transform` straight onto the node, so
        following a running zoom costs no React renders.
      */}
      {isFreeMode && showTargetMarker && (
        <div
          ref={markerRef}
          aria-hidden="true"
          className="pointer-events-none absolute left-0 top-0 h-0 w-0"
          style={{ zIndex: Z_INDEX.previewControls }}
        >
          <div className="absolute left-0 top-0 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border border-white/70 shadow-[0_0_0_1px_rgba(0,0,0,0.45)]">
            <div className="absolute left-1/2 top-1/2 h-1 w-1 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white/90" />
          </div>
          <div className="absolute left-0 top-0 h-px w-4 -translate-y-px bg-white/35" />
          <div className="absolute left-0 top-0 h-4 w-px -translate-x-px bg-white/35" />
        </div>
      )}

      {showControls && hasMeasured && (() => {
        const controls = (
        <div
          className={cn(
            "editor-preview-controls flex items-center gap-2 rounded-xl border p-1.5",
          )}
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

          {onToolbarAspectRatioChange && (
            <select
              aria-label="Preview aspect ratio"
              className="sr-preview-aspect-select"
              value={toolbarAspectRatio}
              onChange={(event) => onToolbarAspectRatioChange(event.currentTarget.value)}
            >
              <option value="16:9">16:9</option>
              <option value="4:3">4:3</option>
              <option value="1:1">1:1</option>
              <option value="Auto">Auto</option>
            </select>
          )}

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
            aria-label={isFreeMode ? "Free zoom level" : "Cover zoom level"}
            className="w-28"
            min={Math.round(minZoom * SLIDER_SCALE)}
            max={Math.round(maxZoom * SLIDER_SCALE)}
            step={1}
            value={[Math.round((isFreeMode ? userZoom : coverZoom) * SLIDER_SCALE)]}
            onValueChange={([next]) => zoomToLevel(next / SLIDER_SCALE)}
          />

          <span className="w-11 shrink-0 text-right text-xs tabular-nums text-foreground/60">
            {Math.round((isFreeMode ? userZoom : coverZoom) * SLIDER_SCALE)}%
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
            aria-label={isFreeMode ? "Reset view" : "Reset zoom"}
            onClick={resetView}
          >
            <RotateLeft01Icon className="h-4 w-4" />
          </Button>
        </div>
        );
        return controlsPortalTarget ? createPortal(controls, controlsPortalTarget) : controls;
      })()}
    </div>
  );
});
