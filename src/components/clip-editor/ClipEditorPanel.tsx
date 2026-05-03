import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import ClipBar from "./ClipBar";
import TimeScale from "./TimeScale";
import ZoomControls from "./ZoomControls";

interface ClipEditorPanelProps {
  duration: number;
  className?: string;
}

const DEFAULT_ZOOM = 2.8;

export default function ClipEditorPanel({
  duration,
  className,
}: ClipEditorPanelProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [zoom, setZoom] = useState(DEFAULT_ZOOM);
  const [autoZoom, setAutoZoom] = useState(false);
  const [containerWidth, setContainerWidth] = useState(440);

  useEffect(() => {
    const node = containerRef.current;
    if (!node || typeof ResizeObserver === "undefined") {
      return;
    }

    const observer = new ResizeObserver((entries) => {
      const nextWidth = entries[0]?.contentRect.width ?? 440;
      setContainerWidth(nextWidth);
    });

    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const resolvedZoom = useMemo(() => {
    if (!autoZoom) {
      return zoom;
    }

    const safeDuration = Number.isFinite(duration) && duration > 0 ? duration : 1;
    return Math.max(1, Math.min(containerWidth / safeDuration, 5));
  }, [autoZoom, containerWidth, duration, zoom]);

  const zoomIn = useCallback(() => {
    setZoom((value) => Math.min(value + 0.2, 5));
  }, []);

  const zoomOut = useCallback(() => {
    setZoom((value) => Math.max(value - 0.2, 1));
  }, []);

  return (
    <div
      ref={containerRef}
      className={cn("w-full", className)}
      style={{
        maxWidth: 480,
        borderRadius: 24,
        background: "rgba(20,20,20,0.6)",
        backdropFilter: "blur(16px)",
        WebkitBackdropFilter: "blur(16px)",
        boxShadow: "0 20px 60px rgba(0,0,0,0.4)",
        padding: 16,
      }}
    >
      <div>
        <TimeScale
          duration={duration}
          zoom={resolvedZoom}
          autoZoom={autoZoom}
          containerWidth={containerWidth - 40}
        />
        <div className="mt-2">
          <ClipBar duration={duration} />
        </div>
        <div className="mt-2.5">
          <ZoomControls
            zoom={resolvedZoom}
            autoZoom={autoZoom}
            onToggleAutoZoom={setAutoZoom}
            onZoomIn={zoomIn}
            onZoomOut={zoomOut}
          />
        </div>
      </div>
    </div>
  );
}
