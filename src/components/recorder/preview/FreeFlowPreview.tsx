import * as React from "react";
import { motion, useMotionValue } from "framer-motion";
import { cn } from "@/lib/utils";

import {
  centreDragBounds,
  toDragConstraintsRect,
  type Size,
} from "./panZoomMath";

/**
 * "Free Flow" preview — pan-and-zoom with **scale-aware** drag bounds.
 *
 * Fixes the "invisible wall" bug: when the card is scaled past the viewport,
 * bounds computed from the *unscaled* box stop it well short of the edges.
 *
 * ── Why `dragConstraints={someRef}` cannot fix it ─────────────────────────────
 * With a ref, framer derives the window from measured boxes:
 *
 *   VisualElementDragControls.mjs:234  resolveRefConstraints()
 *     calcViewportConstraints(projection.layout.layoutBox, constraintsBox)
 *
 *   constraints.mjs:52  calcViewportAxisConstraints()
 *     let min = constraintsAxis.min - layoutAxis.min;
 *     let max = constraintsAxis.max - layoutAxis.max;
 *
 * `projection.layout.layoutBox` is `offsetWidth`-based, so `scale` never enters
 * the maths. At `scale(2)` the bounds still describe a 1x card.
 *
 * ── Why the RECT form does fix it ─────────────────────────────────────────────
 * With `{ top, bottom, left, right }` framer uses the numbers verbatim; the
 * measured box cancels out:
 *
 *   calcRelativeConstraints → { min: layoutBox.min + left, max: layoutBox.min + right - w }
 *   rebaseAxisConstraints   → { min: left,                   max: right - w }
 *
 * So the effective window is exactly `[left, right - layoutWidth]`, and by
 * choosing `left = -bound` and `right = bound + layoutWidth` we get full control
 * over the bound — including making it scale-aware.
 *
 * Constraints are re-resolved on every drag start (`:72` in the same file), so
 * changing the zoom updates them for the next gesture.
 */

export interface FreeFlowPreviewProps {
  /** The recording. */
  children: React.ReactNode;
  aspectRatio?: number;
  /** Fraction of the viewport's shorter axis the card fills at 1x, 0–1. */
  fill?: number;
  minZoom?: number;
  maxZoom?: number;
  /** Zoom step for the wheel and the buttons. */
  zoomStep?: number;
  isFreeFlow?: boolean;
  onFreeFlowChange?: (isFreeFlow: boolean) => void;
  defaultIsFreeFlow?: boolean;
  defaultZoom?: number;
  className?: string;
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(Math.max(value, min), max);
}

/** Contain-fit `aspectRatio` into `bounds`, scaled by `fill`. */
function fitCard(aspectRatio: number, bounds: Size, fill: number): Size {
  const safeFill = clamp(fill, 0.05, 1);
  if (!(bounds.width > 0) || !(bounds.height > 0)) {
    return { width: 0, height: 0 };
  }

  // Fit to whichever axis runs out first, so the card never overflows at 1x.
  const widthFromHeight = bounds.height * safeFill * aspectRatio;
  const width = Math.min(widthFromHeight, bounds.width * safeFill);
  return { width, height: width / aspectRatio };
}

export function FreeFlowPreview({
  children,
  aspectRatio = 16 / 9,
  fill = 0.94,
  minZoom = 1,
  maxZoom = 8,
  zoomStep = 0.2,
  isFreeFlow: isFreeFlowProp,
  onFreeFlowChange,
  defaultIsFreeFlow = false,
  defaultZoom = 1,
  className,
}: FreeFlowPreviewProps) {
  // ① The outermost preview area — the pan/zoom boundary and the clip.
  const previewContainerRef = React.useRef<HTMLDivElement | null>(null);

  const [uncontrolledFreeFlow, setUncontrolledFreeFlow] =
    React.useState(defaultIsFreeFlow);
  const controlled = isFreeFlowProp !== undefined;
  const isFreeFlow = controlled ? isFreeFlowProp : uncontrolledFreeFlow;
  const setFreeFlow = React.useCallback(
    (next: boolean) => {
      if (!controlled) setUncontrolledFreeFlow(next);
      onFreeFlowChange?.(next);
    },
    [controlled, onFreeFlowChange],
  );

  const [viewportSize, setViewportSize] = React.useState<Size>({
    width: 0,
    height: 0,
  });

  React.useEffect(() => {
    const element = previewContainerRef.current;
    if (!element) return;

    const measure = () => {
      // Layout box, not getBoundingClientRect: the card's own transform must not
      // feed back into the bounds.
      const width = element.offsetWidth;
      const height = element.offsetHeight;
      setViewportSize((previous) =>
        Math.abs(previous.width - width) < 0.5 &&
        Math.abs(previous.height - height) < 0.5
          ? previous
          : { width, height },
      );
    };

    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // The card's UNSCALED layout size — this is the `w` framer subtracts, so it
  // must not include zoom.
  const cardSize = React.useMemo(
    () => fitCard(aspectRatio, viewportSize, fill),
    [aspectRatio, viewportSize, fill],
  );

  // ② Zoom is a MotionValue and reaches the DOM as `style={{ scale }}`.
  //    Never a CSS `transform: scale()` — framer has to own the whole transform
  //    string or it will clobber the translate it writes for dragging.
  const [zoom, setZoomState] = React.useState(() =>
    clamp(defaultZoom, minZoom, maxZoom),
  );
  const x = useMotionValue(0);
  const y = useMotionValue(0);
  const scale = useMotionValue(clamp(defaultZoom, minZoom, maxZoom));

  const setZoom = React.useCallback(
    (next: number) => {
      const zoomed = clamp(next, minZoom, maxZoom);
      setZoomState(zoomed);
      scale.set(zoomed);

      // Keep the current offset inside the NEW bounds. Framer only re-resolves
      // constraints at drag start, so without this, zooming out while panned
      // would leave the card stranded outside its own limits.
      if (viewportSize.width > 0 && cardSize.width > 0) {
        const bounds = centreDragBounds(viewportSize, cardSize, zoomed);
        x.set(clamp(x.get(), bounds.x.min, bounds.x.max));
        y.set(clamp(y.get(), bounds.y.min, bounds.y.max));
      }
    },
    [minZoom, maxZoom, scale, viewportSize, cardSize, x, y],
  );

  // ③ The dynamic, scale-aware bounds.
  const dragConstraints = React.useMemo(() => {
    if (!isFreeFlow) return undefined;
    const bounds = centreDragBounds(viewportSize, cardSize, zoom);
    return toDragConstraintsRect(bounds, cardSize);
  }, [isFreeFlow, viewportSize, cardSize, zoom]);

  // Cover mode: reset the framing so leaving Free Flow is deterministic.
  React.useEffect(() => {
    if (isFreeFlow) return;
    x.set(0);
    y.set(0);
    setZoom(minZoom);
  }, [isFreeFlow, minZoom, x, y, setZoom]);

  // Keep the offset legal when the viewport or the card geometry changes.
  React.useEffect(() => {
    if (!isFreeFlow) return;
    if (!(viewportSize.width > 0) || !(cardSize.width > 0)) return;
    const bounds = centreDragBounds(viewportSize, cardSize, zoom);
    x.set(clamp(x.get(), bounds.x.min, bounds.x.max));
    y.set(clamp(y.get(), bounds.y.min, bounds.y.max));
  }, [isFreeFlow, viewportSize, cardSize, zoom, x, y]);

  const measured = cardSize.width > 0 && cardSize.height > 0;

  const handleWheel = React.useCallback(
    (event: React.WheelEvent<HTMLDivElement>) => {
      if (!isFreeFlow) return;
      event.preventDefault();
      setZoom(zoom * Math.exp(-event.deltaY * 0.0015));
    },
    [isFreeFlow, zoom, setZoom],
  );

  return (
    // ① `overflow-hidden` is the hard scene boundary.
    <div
      ref={previewContainerRef}
      data-free-flow={isFreeFlow ? "on" : "off"}
      onWheel={isFreeFlow ? handleWheel : undefined}
      className={cn(
        "relative isolate overflow-hidden bg-neutral-950 select-none",
        className,
      )}
      style={{ touchAction: isFreeFlow ? "none" : undefined }}
    >
      {/*
        ⑤ Conditional rendering — ONE element, not two wrappers.

        `{isFreeFlow ? <Free/> : <Cover/>}` remounts the card, because React
        reconciles by tree position. A remounted `<video>` drops its buffer and
        restarts playback. So only `style` differs between modes:
          Cover → identity transform, clipped to its own rounded rect.
          Free  → scaled + translated, clip dropped, cropped by the container.

        Centring uses `inset: 0; margin: auto`, NOT `translate: -50%`. That
        keeps the transform string entirely owned by framer, so `x`/`y`/`scale`
        cannot fight a CSS translate.
      */}
      <motion.div
        // ③ drag with the dynamic rect. `dragElastic={0}` so there is no rubber
        //    band past the edge; `dragMomentum={false}` so releasing does not
        //    throw the card past its own bound.
        drag={isFreeFlow}
        dragConstraints={dragConstraints}
        dragElastic={0}
        dragMomentum={false}
        style={{
          position: "absolute",
          inset: 0,
          margin: "auto",
          width: measured ? cardSize.width : "100%",
          height: measured ? cardSize.height : "100%",
          // Framer composes these into one transform. Default origin is 50% 50%,
          // which is what makes `|W - w*z| / 2` the correct bound.
          x,
          y,
          scale,
          overflow: isFreeFlow ? "visible" : "hidden",
          clipPath: isFreeFlow ? "none" : "inset(0 round 14px)",
          borderRadius: 14,
          cursor: isFreeFlow ? "grab" : "default",
        }}
        className={cn(isFreeFlow && "shadow-[0_30px_70px_-20px_rgba(0,0,0,0.7)]")}
        onDoubleClick={() => isFreeFlow && setZoom(minZoom)}
      >
        {children}
      </motion.div>

      <div className="absolute bottom-3 left-3 z-10 flex items-center gap-2">
        <button
          type="button"
          onClick={() => setFreeFlow(!isFreeFlow)}
          className="rounded-lg bg-black/70 px-3 py-1.5 text-xs font-medium text-white"
        >
          {isFreeFlow ? "Free Flow" : "Cover bounds"}
        </button>

        {isFreeFlow && (
          <>
            <div className="flex items-center gap-1 rounded-lg bg-black/70 px-2 py-1">
              <button
                type="button"
                aria-label="Zoom out"
                onClick={() => setZoom(zoom - zoomStep)}
                disabled={zoom <= minZoom + 1e-6}
                className="rounded px-2 py-0.5 text-xs text-white/80 enabled:hover:bg-white/10 disabled:opacity-40"
              >
                −
              </button>
              <span className="min-w-11 text-center text-xs tabular-nums text-white/70">
                {Math.round(zoom * 100)}%
              </span>
              <button
                type="button"
                aria-label="Zoom in"
                onClick={() => setZoom(zoom + zoomStep)}
                disabled={zoom >= maxZoom - 1e-6}
                className="rounded px-2 py-0.5 text-xs text-white/80 enabled:hover:bg-white/10 disabled:opacity-40"
              >
                +
              </button>
            </div>
            <span className="text-[10px] text-white/40">
              travel ±{Math.round(centreDragBounds(viewportSize, cardSize, zoom).x.max)}px
            </span>
          </>
        )}
      </div>
    </div>
  );
}
