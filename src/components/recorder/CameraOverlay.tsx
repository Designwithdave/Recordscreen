/**
 * CameraOverlay.tsx
 *
 * A CSS-positioned camera layer overlay for the editor preview.
 *
 * CRITICAL constraints (from PRD):
 *   ✅ Uses CSS top/left positioning ONLY
 *   ❌ NO transform scale / zoom transforms applied here
 *   ❌ NO hard-baking camera into recorded video
 *
 * The overlay is draggable to reposition it, which updates the
 * camera keyframe store in real-time.
 */

import React, { useCallback, useRef, useState } from "react";
import { motion } from "framer-motion";
import { Camera01Icon, ViewOffIcon } from "hugeicons-react";
import { cn } from "@/lib/utils";
import type { CameraKeyframe } from "@/lib/cameraKeyframes";
import { BASE_CAMERA_SIZE_FRACTION, clampCameraPosition } from "@/lib/cameraKeyframes";

// ─────────────────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────────────────

export interface CameraOverlayProps {
  /** Whether the camera layer is enabled at all */
  visible: boolean;
  /** Current camera position as % of container [0–100] */
  x: number;
  y: number;
  /** Scale multiplier for camera size */
  scale: number;
  /** Container element ref — used for drag constraint bounds */
  containerRef: React.RefObject<HTMLElement>;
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

  if (!visible) return null;

  // Size is computed from the container — since we don't have it at render time
  // (container is a ref), we use a vw-relative unit scaled by the fraction.
  // The container will constrain via percentage anyway.
  const sizeStyle = `${BASE_CAMERA_SIZE_FRACTION * scale * 100}%`;
  const isCircle = shape === "circle";

  return (
    <motion.div
      ref={overlayRef}
      drag
      dragConstraints={containerRef}
      dragElastic={0}
      dragMomentum={false}
      onDragStart={() => setIsDragging(true)}
      onDragEnd={handleDragEnd}
      whileDrag={{ opacity: 0.85 }}
      className={cn(
        "absolute z-20 select-none overflow-visible",
        isDragging ? "cursor-grabbing" : "cursor-grab",
        className
      )}
      style={{
        // CSS top/left positioning — NO transform scale/zoom
        top: `${y}%`,
        left: `${x}%`,
        width: sizeStyle,
        // Maintain aspect ratio: height = width for circle, 3/4 for rounded
        aspectRatio: isCircle ? "1 / 1" : "4 / 3",
      }}
    >
      {/* Camera bubble */}
      <div
        className={cn(
          "w-full h-full overflow-hidden border-2 border-white/25 shadow-xl shadow-black/50",
          isCircle ? "rounded-full" : "rounded-2xl"
        )}
      >
        {webcamStream ? (
          <CameraVideo
            stream={webcamStream}
            className="w-full h-full object-cover"
          />
        ) : (
          <div className="w-full h-full bg-gradient-to-br from-lime-900/80 to-pink-900/80 flex items-center justify-center">
            <Camera01Icon className="w-1/4 h-1/4 text-white/40" />
          </div>
        )}
      </div>

      {/* Camera-off badge when stream is missing */}
      {!webcamStream && (
        <div className="absolute inset-0 flex items-end justify-center pb-2 pointer-events-none">
          <div className="flex items-center gap-1 px-2 py-0.5 rounded-full bg-black/50 border border-white/10 text-[9px] text-white/40">
            <ViewOffIcon className="w-2.5 h-2.5" />
            <span>Camera off</span>
          </div>
        </div>
      )}

      {/* Resize handle */}
      <div
        onMouseDown={startResize}
        className="absolute -bottom-1.5 -right-1.5 w-4 h-4 bg-white rounded-full shadow-md border border-white/40 z-30 hover:scale-125 transition-transform"
        style={{ cursor: "nwse-resize" }}
        title="Drag to resize"
      />
    </motion.div>
  );
};

export default CameraOverlay;
