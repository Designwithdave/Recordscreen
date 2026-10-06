import * as React from "react";
import { motion, useMotionValue, type MotionValue, type PanInfo } from "framer-motion";

import { cn } from "@/lib/utils";

import {
  clampAxis,
  constrainToViewport,
  scaledSize,
  zoomAroundPoint,
  zoomFactorFromWheelDelta,
  type Point,
  type Size,
  type Transform,
} from "./panZoomMath";

/**
 * Preview → Cover → Frame, with a two-tab Cover/Free switch.
 *
 * The three layers are the whole point of this component, so they are named
 * explicitly rather than inherited from whatever the caller happens to render:
 *
 *   Preview  the outermost canvas. Always `overflow-hidden`, and the ONLY source
 *            of drag bounds. Whatever the user can see, they can pan within.
 *   Cover    the middle container that masks the recording to a fixed shape.
 *            On the Cover tab it is a strict mask. On the Free tab it stops
 *            being a boundary entirely.
 *   Frame    the actual recording. Carries `scale()` and `(x, y)` — never the
 *            Cover — so the transform is on the thing being transformed.
 *
 * ── Tab behaviour ─────────────────────────────────────────────────────────────
 *
 *   Cover tab — the Frame is nested in the Cover and masked by it. Zoom is the
 *               *old* inside-the-cover kind: an origin-based scale applied by the
 *               host via `coverZoom`, clipped by the Cover's `overflow-hidden`.
 *               Panning is off. The Frame cannot leave the Cover; that is the
 *               point of the tab.
 *
 *   Free tab  — the Frame breaks out. The Cover stops clipping and stops
 *               establishing a containing block, the Frame becomes an absolutely
 *               positioned child of the Preview, and pan/zoom are bounded by the
 *               PREVIEW's dimensions rather than the Cover's. `coverZoom` is
 *               ignored here, so the two zoom mechanisms are never composed.
 *
 * ── Two things this deliberately does NOT do ──────────────────────────────────
 *
 * 1. It does not swap subtrees per tab. Rendering `{tab === "free" ? <Free/> :
 *    <Cover/>}` reconciles by tree position, so the `<video>` in `children` would
 *    unmount and remount — losing its buffer and restarting playback. One subtree
 *    is rendered for the component's lifetime; only Tailwind classes, one style
 *    object, and `drag` change.
 *
 * 2. It does not use `dragConstraints`. Framer derives a ref's bounds from the
 *    element's LAYOUT box, which ignores `scale`, so at zoom > 1 the range would
 *    be short by the scale factor. The clamp below is authoritative instead.
 */

export type PreviewTab = "cover" | "free";

export interface PreviewCoverFrameProps {
  /** The screen recording. Mounted once and never re-parented. */
  children: React.ReactNode;
  className?: string;
  coverClassName?: string;
  frameClassName?: string;

  /** Controlled tab. Omit to let the component own `activeTab`. */
  activeTab?: PreviewTab;
  defaultActiveTab?: PreviewTab;
  onActiveTabChange?: (tab: PreviewTab) => void;

  minZoom?: number;
  maxZoom?: number;
  /** Px of the Frame that must stay visible on the Free tab so it cannot be lost. */
  keepVisible?: number;
  wheelSensitivity?: number;
  wheelZoom?: boolean;
  /**
   * The OLD inside-the-cover zoom (Smart Zoom: keyframes, click-zoom,
   * cursor-follow), applied to the Frame on the **Cover** tab using framer's
   * `originX`/`originY` fractions. Ignored on the Free tab.
   *
   * Motion values rather than numbers because it is spring-animated every frame;
   * state would re-render the host 60 times a second.
   */
  coverZoom?: {
    scale: MotionValue<number>;
    originX: MotionValue<number>;
    originY: MotionValue<number>;
  } | null;
  onTransformChange?: (transform: Transform) => void;
  showTabs?: boolean;
  /** Renders the live drag bounds, to make the per-tab boundary visible. */
  showBounds?: boolean;
}

/** The panning window each tab allows, resolved from the measured boxes. */
export interface FrameBounds {
  /** Free tab only. The scaled Frame's on-screen footprint. */
  content: Size;
  /** Free tab only. The box it is clamped inside — always the Preview. */
  viewport: Size;
  /** Free tab only. Symmetric travel limit per axis. */
  travel: { x: number; y: number };
  /**
   * Free tab only. The actual clamp range per axis, in translate units.
   *
   * Asymmetric whenever the Frame does not start at the Preview's corner, so this
   * — not `travel` — is what the bounds readout shows on the Free tab.
   */
  limits: { x: AxisLimit; y: AxisLimit };
}

export interface AxisLimit {
  from: number;
  to: number;
  width: number;
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(Math.max(value, min), max);
}

function measure(el: HTMLElement | null): Size {
  if (!el) return { width: 0, height: 0 };
  return {
    width: el.offsetWidth || el.getBoundingClientRect().width,
    height: el.offsetHeight || el.getBoundingClientRect().height,
  };
}

function sameSize(a: Size, b: Size): boolean {
  return Math.abs(a.width - b.width) < 0.5 && Math.abs(a.height - b.height) < 0.5;
}

/**
 * Non-passive wheel registration.
 *
 * React binds `onWheel` as a passive listener on the root, so `preventDefault()`
 * there is a no-op. The only way to actually swallow the wheel is a native
 * listener registered with `{ passive: false }`.
 */
function useNonPassiveWheel(
  ref: React.RefObject<HTMLElement>,
  enabled: boolean,
  onWheel: (event: WheelEvent) => void,
) {
  const handler = React.useRef(onWheel);
  handler.current = onWheel;

  React.useEffect(() => {
    const element = ref.current;
    if (!element || !enabled) return;
    const listener = (event: WheelEvent) => handler.current(event);
    element.addEventListener("wheel", listener, { passive: false });
    return () => element.removeEventListener("wheel", listener);
  }, [ref, enabled]);
}

export function PreviewCoverFrame({
  children,
  className,
  coverClassName,
  frameClassName,
  activeTab: activeTabProp,
  defaultActiveTab = "cover",
  onActiveTabChange,
  minZoom = 1,
  maxZoom = 8,
  keepVisible = 48,
  wheelSensitivity = 0.0025,
  wheelZoom = true,
  coverZoom = null,
  onTransformChange,
  showTabs = true,
  showBounds = false,
}: PreviewCoverFrameProps) {
  // ① PREVIEW — outermost, clips, and the only bounds source.
  const previewRef = React.useRef<HTMLDivElement>(null);
  // ② COVER — the middle container / mask.
  const coverRef = React.useRef<HTMLDivElement>(null);
  // ③ FRAME — the recording, and the only transformed element.
  const frameRef = React.useRef<HTMLDivElement>(null);

  // ── `activeTab` ─────────────────────────────────────────────────────────────
  const isTabControlled = activeTabProp !== undefined;
  const [uncontrolledTab, setUncontrolledTab] = React.useState<PreviewTab>(
    defaultActiveTab,
  );
  const activeTab = isTabControlled ? activeTabProp! : uncontrolledTab;
  const isFree = activeTab === "free";

  const setActiveTab = React.useCallback(
    (tab: PreviewTab) => {
      if (!isTabControlled) setUncontrolledTab(tab);
      onActiveTabChange?.(tab);
    },
    [isTabControlled, onActiveTabChange],
  );

  const [sizes, setSizes] = React.useState({
    preview: { width: 0, height: 0 } as Size,
    cover: { width: 0, height: 0 } as Size,
  });

  React.useEffect(() => {
    const preview = previewRef.current;
    const cover = coverRef.current;
    if (!preview || !cover) return;

    const measureAll = () => {
      const next = { preview: measure(preview), cover: measure(cover) };
      setSizes((previous) =>
        sameSize(previous.preview, next.preview) &&
        sameSize(previous.cover, next.cover)
          ? previous
          : next
      );
    };

    measureAll();
    // Both boxes are observed: the Cover can change size independently of the
    // Preview (an aspect-ratio change, a padding change).
    const observer = new ResizeObserver(measureAll);
    observer.observe(preview);
    observer.observe(cover);
    return () => observer.disconnect();
  }, []);

  // The Cover's origin inside the Preview — the Frame's untransformed position
  // once it is absolutely positioned against the Preview on the Free tab.
  const [coverOrigin, setCoverOrigin] = React.useState<Point>({ x: 0, y: 0 });

  React.useEffect(() => {
    if (!isFree) return;
    const preview = previewRef.current;
    const cover = coverRef.current;
    if (!preview || !cover) return;

    const measureOrigin = () => {
      const p = preview.getBoundingClientRect();
      const c = cover.getBoundingClientRect();
      setCoverOrigin({ x: c.left - p.left, y: c.top - p.top });
    };

    measureOrigin();
    const observer = new ResizeObserver(measureOrigin);
    observer.observe(preview);
    observer.observe(cover);
    return () => observer.disconnect();
  }, [isFree]);

  // ── Frame transform ──────────────────────────────────────────────────────────
  // Motion values, so a drag writes the transform with no React render between.
  const x = useMotionValue(0);
  const y = useMotionValue(0);
  const scale = useMotionValue(1);

  const [zoomLevel, setZoomLevel] = React.useState(1);
  const [isDragging, setIsDragging] = React.useState(false);

  /**
   * Cover-tab zoom.
   *
   * When the host supplies `coverZoom` (Smart Zoom: keyframes, click-zoom) that
   * drives it. When it does not, the component still needs to zoom — otherwise
   * the Cover tab is a static frame with no way to inspect the recording — so it
   * falls back to its own scale about the Frame's centre. Scaling about 50%/50%
   * needs no translate, which is exactly what a centred origin gives us.
   */
  const coverScale = useMotionValue(1);
  const halfCentre = useMotionValue(0.5);
  const coverZoomScale = coverZoom?.scale ?? coverScale;
  const coverZoomOriginX = coverZoom?.originX ?? halfCentre;
  const coverZoomOriginY = coverZoom?.originY ?? halfCentre;

  const onTransformChangeRef = React.useRef(onTransformChange);
  onTransformChangeRef.current = onTransformChange;

  // ── Drag boundaries, derived from `activeTab` ────────────────────────────────
  /**
   * Cover tab: there is nothing to clamp. The Cover's `overflow-hidden` is the
   * mask, and the Frame is never transformed by this component at all — its zoom
   * comes from `coverZoom` instead.
   *
   * Free tab: the Frame's natural size is the COVER's box (that is what it fills
   * when unzoomed), but the limit it is clamped against is the PREVIEW's box.
   * Mixing those up — using the Cover for both — is precisely the "invisible wall
   * at the cover's edge" bug.
   */
  const bounds: FrameBounds = React.useMemo(() => {
    const content = scaledSize(sizes.cover, isFree ? zoomLevel : 1);
    const viewport = isFree ? sizes.preview : sizes.cover;
    // Travel is read back off the real clamp rather than from a centred model, so
    // it stays honest when the Frame does not start at the Preview's corner.
    const span = (axis: "x" | "y") => {
      const lo = clampAxis(
        -1e9,
        isFree ? content[axis] : 0,
        viewport[axis],
        keepVisible,
        "bleed",
        isFree ? coverOrigin[axis] : 0,
      );
      const hi = clampAxis(
        1e9,
        isFree ? content[axis] : 0,
        viewport[axis],
        keepVisible,
        "bleed",
        isFree ? coverOrigin[axis] : 0,
      );
      return { from: lo, to: hi, width: hi - lo };
    };
    const xSpan = span("x");
    const ySpan = span("y");
    return {
      content,
      viewport,
      travel: { x: xSpan.width / 2, y: ySpan.width / 2 },
      limits: { x: xSpan, y: ySpan },
    };
  }, [
    isFree,
    sizes.cover,
    sizes.preview,
    coverOrigin,
    keepVisible,
    zoomLevel,
  ]);

  /**
   * The single write path, and the only place bounds are applied.
   *
   * Branching on `activeTab` here — rather than at the call sites — is what
   * guarantees the Cover tab can never be dragged: every input funnels through
   * this and gets the identity back. The Cover tab's own zoom goes to
   * `coverZoomScale`, a separate channel, so the two are never composed.
   */
  const applyTransform = React.useCallback(
    (requested: Transform) => {
      if (!isFree) {
        // Cover tab: no pan. `x`/`y` pinned to the identity, and the zoom lives
        // on `coverZoomScale` where the Cover's mask crops it.
        scale.set(1);
        x.set(0);
        y.set(0);
        return;
      }

      const zoom = clamp(requested.zoomLevel, minZoom, maxZoom);
      const next = constrainToViewport(
        { zoomLevel: zoom, position: requested.position },
        scaledSize(sizes.cover, zoom),
        sizes.preview,
        keepVisible,
        // The Free tab is about freedom: the Frame may crop against the Preview
        // edge rather than being kept whole.
        "bleed",
        // The Frame's resting position inside the Preview. Omitting this made the
        // clamp assume the Frame starts at the corner, which is only true when it
        // fills the Preview — so a centred Frame hit a wall on one side early and
        // overflowed on the other.
        coverOrigin,
      );

      scale.set(next.zoomLevel);
      x.set(next.position.x);
      y.set(next.position.y);
    },
    [isFree, sizes.cover, sizes.preview, coverOrigin, keepVisible, minZoom, maxZoom, scale, x, y],
  );

  // Re-clamp when the tab, the zoom, or either box changes — a resize must never
  // leave the Frame stranded outside its new limits.
  React.useEffect(() => {
    applyTransform({
      zoomLevel: scale.get(),
      position: { x: x.get(), y: y.get() },
    });
  }, [applyTransform, scale, x, y]);

  // Mirror into React state for the readout and `onTransformChange`.
  React.useEffect(() => {
    let frame = 0;
    let last = { zoom: NaN, x: NaN, y: NaN };
    const flush = () => {
      frame = 0;
      const next = { zoom: scale.get(), x: x.get(), y: y.get() };
      if (
        Math.abs(next.zoom - last.zoom) < 1e-4 &&
        Math.abs(next.x - last.x) < 1e-4 &&
        Math.abs(next.y - last.y) < 1e-4
      ) {
        return;
      }
      last = next;
      setZoomLevel(next.zoom);
      onTransformChangeRef.current?.({
        zoomLevel: next.zoom,
        position: { x: next.x, y: next.y },
      });
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(flush);
    };
    const unsubscribes = [scale, x, y].map((v) => v.on("change", schedule));
    return () => {
      unsubscribes.forEach((u) => u());
      if (frame) cancelAnimationFrame(frame);
    };
  }, [scale, x, y]);

  /**
   * Multiplicative zoom step, routed to whichever channel the active tab uses.
   *
   * A factor rather than an increment so repeated presses compound smoothly, and
   * so `+`/`-` feel symmetric: one press up followed by one press down lands
   * back on the original scale instead of drifting.
   */
  const zoomBy = React.useCallback(
    (factor: number) => {
      if (!isFree) {
        coverZoomScale.set(clamp(coverZoomScale.get() * factor, minZoom, maxZoom));
        return;
      }
      applyTransform({
        zoomLevel: scale.get() * factor,
        position: { x: x.get(), y: y.get() },
      });
    },
    [isFree, applyTransform, coverZoomScale, scale, x, y, minZoom, maxZoom],
  );

  // ── Wheel zoom, anchored differently per tab ────────────────────────────────
  //
  // Cover tab: zoom about the Frame's own centre (50%/50%), so no translate is
  //   needed and the Cover's mask crops the result — the original behaviour.
  // Free tab: zoom about the cursor, which is what makes it feel like panning.
  //
  // Registered for BOTH tabs. Previously it was gated on `isFree`, which left
  // the Cover tab completely unable to zoom.
  useNonPassiveWheel(previewRef, wheelZoom, (event) => {
    if (!wheelZoom) return;
    if (sizes.preview.width <= 0) return;
    event.preventDefault();

    const factor = zoomFactorFromWheelDelta(event.deltaY, event.deltaMode, {
      sensitivity: wheelSensitivity,
    });

    if (!isFree) {
      coverZoomScale.set(
        clamp(coverZoomScale.get() * factor, minZoom, maxZoom),
      );
      return;
    }

    const rect = previewRef.current!.getBoundingClientRect();
    const current: Transform = {
      zoomLevel: scale.get(),
      position: { x: x.get(), y: y.get() },
    };

    applyTransform(
      zoomAroundPoint({
        transform: current,
        nextZoom: current.zoomLevel * factor,
        cursor: { x: event.clientX - rect.left, y: event.clientY - rect.top },
        base: coverOrigin,
        minZoom,
        maxZoom,
      }),
    );
  });

  // ── Drag — Free tab only ────────────────────────────────────────────────────
  // No `dragConstraints`: see the file docblock. `applyTransform` is the
  // authoritative clamp and overrides whatever framer writes, which works
  // because framer applies the axis values before firing `onDrag`.
  const handleDrag = React.useCallback(
    (_event: MouseEvent | TouchEvent | PointerEvent, info: PanInfo) => {
      if (!isFree) return;
      applyTransform({
        zoomLevel: scale.get(),
        position: { x: info.offset.x, y: info.offset.y },
      });
    },
    [isFree, applyTransform, scale],
  );

  const handleKeyDown = React.useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      // Only when the viewport itself has focus, so nested controls keep their
      // own arrow-key handling.
      if (event.target !== event.currentTarget) return;

      // Claim the keystroke. React dispatches synthetic events from the root, so
      // `preventDefault()` alone does not stop a `window`-level listener.
      const claim = () => {
        event.preventDefault();
        event.nativeEvent.stopPropagation();
      };

      // Zoom works on BOTH tabs; only panning is Free-only.
      if (event.key === "0") {
        claim();
        if (isFree) applyTransform({ zoomLevel: minZoom, position: { x: 0, y: 0 } });
        else coverZoomScale.set(minZoom);
        return;
      }
      if (event.key === "+" || event.key === "=") {
        claim();
        zoomBy(1.25);
        return;
      }
      if (event.key === "-" || event.key === "_") {
        claim();
        zoomBy(1 / 1.25);
        return;
      }

      if (!isFree) return;

      if (event.key === "Escape") {
        claim();
        setActiveTab("cover");
        return;
      }

      const step = event.shiftKey ? 50 : 10;
      const current = { x: x.get(), y: y.get() };
      const deltas: Record<string, Point> = {
        ArrowLeft: { x: -step, y: 0 },
        ArrowRight: { x: step, y: 0 },
        ArrowUp: { x: 0, y: -step },
        ArrowDown: { x: 0, y: step },
      };
      const delta = deltas[event.key];
      if (!delta) return;

      claim();
      applyTransform({
        zoomLevel: scale.get(),
        position: { x: current.x + delta.x, y: current.y + delta.y },
      });
    },
    [isFree, applyTransform, zoomBy, coverZoomScale, scale, x, y, minZoom, setActiveTab],
  );

  const hasMeasured = sizes.cover.width > 0 && sizes.cover.height > 0;

  /**
   * Which scale the readout reports. The Cover tab's zoom lives on
   * `coverZoomScale` and the Free tab's on `scale`, so reading the wrong one
   * would show a number that does not match what you see.
   */
  const displayZoom = isFree ? zoomLevel : coverZoomScale.get();

  return (
    // ① PREVIEW — always the boundary, on both tabs.
    <div
      ref={previewRef}
      role="region"
      aria-label="Video preview"
      tabIndex={0}
      data-active-tab={activeTab}
      onKeyDown={handleKeyDown}
      className={cn(
        // Deliberately NOT the global `.preview-root`, which carries
        // `padding … !important` that would offset the measured boxes.
        "relative size-full overflow-hidden outline-none",
        "focus-visible:ring-2 focus-visible:ring-ring",
        className,
      )}
    >
      {/*
        ② COVER — the mask, and the tab's whole effect.

        Cover tab: `relative overflow-hidden` — a strict mask. The Frame is
          nested inside and cannot leave.

        Free tab: `static overflow-visible` — two changes lift the restriction:
          `overflow-visible` — it stops cropping the Frame.
          `static`       — it stops being a containing block, so the Frame's
                           `absolute` positioning resolves against the PREVIEW.
          Leaving it `relative` would pin the Frame to the Cover regardless of
          z-index, which is the subtler half of this bug.
      */}
      <div
        ref={coverRef}
        // Both tabs drive this one region, so `aria-controls` points here from
        // each of them rather than at a per-tab panel that does not exist.
        id="preview-canvas-panel"
        role="tabpanel"
        aria-labelledby={`preview-tab-${activeTab}`}
        className={cn(
          "size-full",
          isFree
            ? "static overflow-visible"
            : "relative overflow-hidden",
          coverClassName,
        )}
      >
        {/*
          ③ FRAME — the recording, and the only element ever transformed.

          Cover tab: flows inside the Cover, `relative size-full`, transformed by
            `coverZoom` (the old origin-based inside-the-cover zoom). This
            component contributes no transform of its own.

          Free tab: `absolute` against the Preview at the Cover's origin, with the
            Cover's natural size, then `scale()` + `(x, y)`. `size-full` is
            dropped because the box now comes from measurement rather than the
            Cover's box.
        */}
        <motion.div
          ref={frameRef}
          data-frame=""
          data-active-tab={activeTab}
          drag={isFree}
          dragMomentum={false}
          dragElastic={0}
          onDragStart={() => setIsDragging(true)}
          onDrag={handleDrag}
          onDragEnd={() => setIsDragging(false)}
          style={
            isFree
              ? {
                  position: "absolute",
                  left: coverOrigin.x,
                  top: coverOrigin.y,
                  width: hasMeasured ? sizes.cover.width : "100%",
                  height: hasMeasured ? sizes.cover.height : "100%",
                  // ③ FREE: scale + (x, y), top-left origin, clamped by
                  // applyTransform() against the PREVIEW.
                  x,
                  y,
                  scale,
                  transformOrigin: "0 0",
                  willChange: "transform",
                  backfaceVisibility: "hidden",
                }
              : {
                  // ③ COVER: x/y pinned to the identity so the Frame never
                  // drifts; the zoom is the origin-based one, inside the mask.
                  // Falls back to the component's own centred scale when the
                  // host supplies no `coverZoom`, so the tab is never inert.
                  x: 0,
                  y: 0,
                  scale: coverZoomScale,
                  originX: coverZoomOriginX,
                  originY: coverZoomOriginY,
                }
          }
          className={cn(
            "overflow-hidden",
            isFree
              ? // Escaped the Cover, so it carries its own elevation rather than
                // inheriting one it is no longer inside.
                "absolute z-10 cursor-grab touch-none select-none will-change-transform"
              : // Inside the mask: fills it and inherits its crop.
                "relative size-full",
            isFree && isDragging && "cursor-grabbing",
            frameClassName,
          )}
        >
          {children}
        </motion.div>
      </div>

      {showTabs && (
        <div
          role="tablist"
          aria-label="Preview framing"
          className={cn(
            "absolute bottom-3 left-3 z-20 inline-flex items-center gap-1",
            "rounded-xl border border-border/60 bg-popover/85 p-1 shadow-lg backdrop-blur-xl",
          )}
        >
          {(["cover", "free"] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              role="tab"
              id={`preview-tab-${tab}`}
              aria-selected={activeTab === tab}
              aria-controls="preview-canvas-panel"
              onClick={() => setActiveTab(tab)}
              className={cn(
                "rounded-lg px-3 py-1 text-xs font-medium transition-colors",
                "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                activeTab === tab
                  ? "bg-accent text-accent-foreground"
                  : "text-foreground/60 hover:text-foreground",
              )}
            >
              {tab === "cover" ? "Cover" : "Free"}
            </button>
          ))}

          {/*
            Zoom controls.

            These live in the tab bar rather than inside the pan layer on
            purpose: anything nested in the Frame inherits its `scale()` and
            `(x, y)`, so buttons placed there would grow and drift with the
            content. Here they are an `absolute` sibling of the pan layer and
            stay put.

            Zoom is available on BOTH tabs. Only panning is Free-only, because
            the Cover's mask is what the Cover tab is defined by.
          */}
          <div className="inline-flex items-center overflow-hidden rounded-lg border border-border/60">
            <button
              type="button"
              aria-label="Zoom out"
              onClick={() => zoomBy(1 / 1.25)}
              disabled={displayZoom <= minZoom + 1e-6}
              className="px-2 py-1 text-xs text-foreground/80 transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-40"
            >
              −
            </button>
            <span
              aria-live="polite"
              className="min-w-[3.25rem] px-1 text-center text-xs tabular-nums text-foreground/70"
            >
              {Math.round(displayZoom * 100)}%
            </span>
            <button
              type="button"
              aria-label="Zoom in"
              onClick={() => zoomBy(1.25)}
              disabled={displayZoom >= maxZoom - 1e-6}
              className="px-2 py-1 text-xs text-foreground/80 transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-40"
            >
              +
            </button>
          </div>

          <button
            type="button"
            aria-label="Reset zoom"
            onClick={() => {
              if (isFree) applyTransform({ zoomLevel: minZoom, position: { x: 0, y: 0 } });
              else coverZoomScale.set(minZoom);
            }}
            className="rounded-lg px-2 py-1 text-xs text-foreground/60 transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            Reset
          </button>
        </div>
      )}

      {/*
        Optional debug readout. Makes the per-tab boundary explicit rather than
        something you have to infer: the Cover tab clamps to the Cover's box, the
        Free tab clamps to the Preview's — which is the whole difference.
      */}
      {showBounds && (
        <div className="pointer-events-none absolute bottom-3 right-3 z-20 rounded-lg bg-black/70 px-2 py-1 font-mono text-[10px] text-white/80">
          <div>tab: {activeTab}</div>
          <div>
            bound: {Math.round(bounds.viewport.width)}x{Math.round(bounds.viewport.height)}
          </div>
          <div>
            frame: {Math.round(bounds.content.width)}x{Math.round(bounds.content.height)}
          </div>
          <div>
            travel: ±{Math.round(bounds.travel.x)} / ±{Math.round(bounds.travel.y)}
          </div>
          {/*
            The real clamp range. Asymmetric whenever the Frame does not start at
            the Preview's corner, which is exactly when a centred Frame used to
            stop short on one side — so this is what makes that diagnosable.
          */}
          {isFree && (
            <>
              <div>
                x: {Math.round(bounds.limits.x.from)} … {Math.round(bounds.limits.x.to)}
              </div>
              <div>
                y: {Math.round(bounds.limits.y.from)} … {Math.round(bounds.limits.y.to)}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}

export default PreviewCoverFrame;