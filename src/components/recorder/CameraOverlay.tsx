/**
 * CameraOverlay.tsx
 *
 * The presenter camera layer, in three states: pip → panel → focus.
 *
 * ── Why modes rather than a scale ─────────────────────────────────────────────
 * This component used to size itself from a continuous `scale` float clamped to
 * [0.4, 3] (see `clampCameraPosition`). That lets you nudge a bubble around,
 * but gives a presenter no way to say "I am talking now" — the thing you
 * actually switch to mid-recording. `cameraPresentation.ts` resolves the three
 * modes to frame-relative geometry; this component renders that and animates
 * between it.
 *
 * CRITICAL constraints (from PRD):
 *   ✅ Uses CSS top/left positioning ONLY
 *   ❌ NO transform scale / zoom transforms applied here
 *   ❌ NO hard-baking camera into recorded video
 *
 * The mode animation therefore animates `width`/`height`/`left`/`top`, never
 * `scale`. A `scale` transform here would violate the constraint *and* would
 * desynchronise the DOM from the export compositor, which positions the bubble
 * with a plain rect.
 *
 * `layoutMode="fullscreen"` lets a parent (`StudioStage`) own the camera's box —
 * in split view the camera is a real flex pane and this component renders the
 * feed only. Two owners of one rect is how they drift.
 */

import React, { useCallback, useMemo, useRef, useState } from "react";
import { motion } from "framer-motion";
import { Camera01Icon, ViewOffIcon } from "hugeicons-react";
import { cn } from "@/lib/utils";
import { useReducedMotion } from "@/hooks/useReducedMotion";
import type { CameraKeyframe } from "@/lib/cameraKeyframes";
import { BASE_CAMERA_SIZE_FRACTION, clampCameraPosition } from "@/lib/cameraKeyframes";
import {
  cameraPresentationSpec,
  CAMERA_MODE_TRANSITION,
  type CameraAnchor,
  type CameraPanelSide,
  type CameraPresentationMode,
} from "@/lib/cameraPresentation";

// ─────────────────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────────────────

export interface CameraOverlayProps {
  /** Whether the camera layer is enabled at all */
  visible: boolean;
  /** Current camera position as % of container [0–100] */
  x: number;
  y: number;
  /** Scale multiplier for camera size. Applied on top of the mode's own size. */
  scale: number;
  /** Container element ref — used for drag constraint bounds */
  containerRef: React.RefObject<HTMLElement>;

  /** Which of the three presentation states to render. */
  mode?: CameraPresentationMode;
  /** Called when the user cycles pip → panel → focus (or back). */
  onModeChange?: (mode: CameraPresentationMode) => void;
  /** Corner the pip bubble is pinned to. Ignored by panel/focus. */
  anchor?: CameraAnchor;
  /** Which edge the camera occupies in panel mode. */
  panelSide?: CameraPanelSide;
  /**
   * When true the parent owns this component's box (split layout) and the
   * presentation mode is ignored — the feed fills whatever it is given.
   */
  fillParent?: boolean;

  /** Live webcam stream to display in the overlay */
  webcamStream?: MediaStream | null;
  /** Camera shape */
  shape?: "circle" | "rounded";
  /** Called when user drags to a new position (in %) */
  onPositionChange?: (x: number, y: number) => void;
  /** Called when user resizes */
  onScaleChange?: (scale: number) => void;
  /** Current video time (for keyframe recording) */
  currentTime?: number;
  /** Called when a new keyframe should be added */
  onAddKeyframe?: (kf: CameraKeyframe) => void;
  className?: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// Inner video component — isolated ref
// ─────────────────────────────────────────────────────────────────────────────

const CameraVideo = ({
  stream,
  className,
}: {
  stream: MediaStream | null | undefined;
  className?: string;
}) => {
  const ref = useRef<HTMLVideoElement>(null);

  React.useEffect(() => {
    const v = ref.current;
    if (!v) return;
    if (stream) {
      v.srcObject = stream;
      v.play().catch(() => {});
    } else {
      v.srcObject = null;
    }
  }, [stream]);

  return (
    <video
      ref={ref}
      autoPlay
      playsInline
      muted
      className={className}
      style={{ transform: "scaleX(-1)" /* mirror for natural feel */ }}
    />
  );
};

// ─────────────────────────────────────────────────────────────────────────────
// CameraOverlay
// ─────────────────────────────────────────────────────────────────────────────

const CameraOverlay = ({
  visible,
  x,
  y,
  scale,
  containerRef,
  mode = "pip",
  onModeChange,
  anchor = "bottom-right",
  panelSide = "trailing",
  fillParent = false,
  webcamStream,
  shape = "circle",
  onPositionChange,
  onScaleChange,
  currentTime = 0,
  onAddKeyframe,
  className,
}: CameraOverlayProps) => {
  const [isDragging, setIsDragging] = useState(false);
  const overlayRef = useRef<HTMLDivElement>(null);
  const reducedMotion = useReducedMotion();

  // Measured so the pip bubble can be expressed as a fraction of the frame's
  // *short* edge. A percentage of width alone makes it an ellipse on 16:9.
  const [frameSize, setFrameSize] = useState({ width: 1920, height: 1080 });
  React.useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const measure = () =>
      setFrameSize({ width: el.clientWidth, height: el.clientHeight });
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [containerRef]);

  const spec = useMemo(
    () =>
      fillParent
        ? null
        : cameraPresentationSpec(mode, {
            // Free-float position wins over the anchor while the user has placed
            // it; the anchor is the fallback for "put it back".
            xPct: mode === "pip" ? x : undefined,
            yPct: mode === "pip" ? y : undefined,
            anchor,
            panelSide,
            containerWidth: frameSize.width,
            containerHeight: frameSize.height,
          }),
    [fillParent, mode, x, y, anchor, panelSide, frameSize.width, frameSize.height]
  );

  // ── Drag handler — converts px drag delta → % change ─────────────────────
  const handleDragEnd = useCallback(
    (_e: MouseEvent | TouchEvent | PointerEvent, info: { point: { x: number; y: number } }) => {
      const container = containerRef.current;
      if (!container || !onPositionChange) return;

      const rect = container.getBoundingClientRect();
      const rawX = ((info.point.x - rect.left) / rect.width) * 100;
      const rawY = ((info.point.y - rect.top) / rect.height) * 100;

      // Clamp using the shared utility (accounts for bubble size)
      const { x: clampedX, y: clampedY } = clampCameraPosition(rawX, rawY, scale);

      setIsDragging(false);
      onPositionChange(clampedX, clampedY);

      // Record a keyframe at this time
      onAddKeyframe?.({
        time: currentTime,
        x: clampedX,
        y: clampedY,
        scale,
        visible: true,
      });
    },
    [containerRef, onPositionChange, onAddKeyframe, currentTime, scale]
  );

  // ── Resize handle ─────────────────────────────────────────────────────────
  const startResize = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const startX = e.clientX;
      const startScale = scale;

      const onMove = (ev: MouseEvent) => {
        const delta = ev.clientX - startX;
        const newScale = Math.max(0.4, Math.min(3, startScale + delta * 0.008));
        onScaleChange?.(newScale);
      };
      const onUp = () => {
        window.removeEventListener("mousemove", onMove);
        window.removeEventListener("mouseup", onUp);
        onAddKeyframe?.({
          time: currentTime,
          x,
          y,
          scale,
          visible: true,
        });
      };
      window.addEventListener("mousemove", onMove);
      window.addEventListener("mouseup", onUp);
    },
    [scale, onScaleChange, onAddKeyframe, currentTime, x, y]
  );

  // ── Mode toggle — one click advances pip → panel → focus → pip ────────────
  const advanceMode = useCallback(() => {
    if (!onModeChange) return;
    onModeChange(mode === "pip" ? "panel" : mode === "panel" ? "focus" : "pip");
  }, [onModeChange, mode]);

  if (!visible) return null;

  const isCircle = shape === "circle";

  // `fillParent` (split layout): the stage already gave this a real pane, so the
  // feed fills it and none of the pip geometry applies.
  const frameStyle = fillParent
    ? { position: "absolute" as const, inset: 0 }
    : {
        // CSS top/left positioning — NO transform scale/zoom
        top: `${spec!.yPct}%`,
        left: `${spec!.xPct}%`,
        width: `${spec!.widthPct}%`,
        height: `${spec!.heightPct}%`,
        aspectRatio: spec!.aspectRatio ?? undefined,
      };

  const modeTransition = reducedMotion
    ? { duration: 0 }
    : {
        duration: CAMERA_MODE_TRANSITION.durationSec,
        // Framer-motion wants the cubic-bezier as a 4-tuple; the token is kept as
        // a string so the same curve can be handed to CSS or canvas elsewhere.
        ease: [
          0.23, 1, 0.32, 1,
        ] as [number, number, number, number],
      };

  const showControls = Boolean(onModeChange) || spec?.draggable === true;
  const draggable = !fillParent && spec?.draggable === true;

  return (
    <motion.div
      ref={overlayRef}
      drag={draggable}
      dragConstraints={draggable ? containerRef : undefined}
      dragElastic={0}
      dragMomentum={false}
      onDragStart={() => setIsDragging(true)}
      onDragEnd={handleDragEnd}
      whileDrag={draggable ? { opacity: 0.85 } : undefined}
      className={cn(
        "absolute z-20 select-none",
        draggable && (isDragging ? "cursor-grabbing" : "cursor-grab"),
        // In focus/panel the camera owns the whole surface, so it must not
        // intercept the drag meant for the capture underneath.
        !draggable && "pointer-events-none",
        className
      )}
      style={frameStyle}
      initial={false}
      animate={{}}
      transition={modeTransition}
      data-camera-mode={fillParent ? "fill" : mode}
    >
      {/* Click-to-advance surface. Separate from the drag handle so dragging
          the bubble never changes its presentation mode by accident. */}
      {showControls && (
        <button
          type="button"
          onClick={advanceMode}
          aria-label={
            mode === "pip" ? "Expand camera to side panel" : mode === "panel" ? "Expand camera to full screen" : "Shrink camera to bubble"
          }
          title={mode === "pip" ? "Expand" : mode === "panel" ? "Expand" : "Shrink"}
          className={cn(
            "absolute -top-8 left-1/2 -translate-x-1/2 z-30 rounded-full border border-white/15",
            "bg-black/60 px-2 py-0.5 text-[9px] uppercase tracking-wide text-white/70",
            "backdrop-blur-sm opacity-0 transition-opacity duration-200",
            "group-hover:opacity-100 focus-visible:opacity-100",
            !draggable && "pointer-events-auto"
          )}
        >
          {mode}
        </button>
      )}

      {/* Camera bubble */}
      <div
        className={cn(
          "size-full overflow-hidden border-2 border-white/25 shadow-xl shadow-black/50",
          isCircle && !spec?.aspectRatio ? "rounded-full" : "",
          spec?.borderRadiusPx === 9999 && "rounded-full",
          spec?.borderRadiusPx !== 9999 && isCircle ? "rounded-2xl" : "",
          !isCircle && spec?.borderRadiusPx === 0 && "rounded-none",
          !isCircle && spec?.borderRadiusPx !== 0 && "rounded-2xl"
        )}
        style={{ borderRadius: spec?.borderRadiusPx !== undefined ? spec.borderRadiusPx : undefined }}
      >
        {webcamStream ? (
          <CameraVideo
            stream={webcamStream}
            className="size-full object-cover"
          />
        ) : (
          <div className="size-full bg-gradient-to-br from-lime-900/80 to-pink-900/80 flex items-center justify-center">
            <Camera01Icon className="w-1/4 h-1/4 text-white/40" />
          </div>
        )}
      </div>

      {/* Camera-off badge when stream is missing */}
      {!webcamStream && (
        <div className="absolute inset-0 flex items-end justify-center pb-2 pointer-events-none">
          <div className="flex items-center gap-1 px-2 py-0.5 rounded-full bg-black/50 border border-white/10 text-[9px] text-white/40">
            <ViewOffIcon className="w-2.5 h-2.5" />
            <span>No cam</span>
          </div>
        </div>
      )}

      {/* Resize handle — only meaningful for a bubble you can nudge. */}
      {draggable && onScaleChange && (
        <div
          onMouseDown={startResize}
          className="absolute -bottom-1.5 -right-1.5 w-4 h-4 bg-white rounded-full shadow-md border border-white/40 z-30 hover:scale-125 transition-transform"
          style={{ cursor: "nwse-resize" }}
          title="Drag to resize"
        />
      )}
    </motion.div>
  );
};

export default CameraOverlay;