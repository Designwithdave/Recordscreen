/**
 * ZoomKeyframeTimeline — visual editor for zoom keyframes on the timeline.
 *
 * Displays keyframes as draggable markers on the video timeline.
 * Allows users to:
 *  - See auto-generated keyframes from cursor telemetry
 *  - Drag keyframes to adjust timing
 *  - Delete unwanted keyframes
 *  - Preview the zoom at any keyframe
 */

import React, { useCallback, useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { clamp } from "@/lib/timeUtils";
import { ZoomIn, MousePointerClick, ArrowDownUp, Minus, X, MousePointer2, Navigation, Move, Plus, Trash2 } from "lucide-react";
import type { ZoomKeyframe } from "@/lib/zoomKeyframes";

interface ZoomKeyframeTimelineProps {
  keyframes: ZoomKeyframe[];
  duration: number;
  currentTime: number;
  onSeek?: (time: number) => void;
  /** Called on every mousemove while dragging — for real-time video preview */
  onPreviewSeek?: (time: number) => void;
  onKeyframeChange?: (updated: ZoomKeyframe[]) => void;
  /** User-triggered: insert a new keyframe at current playhead position */
  onAddKeyframe?: () => void;
  className?: string;
}

const SOURCE_COLORS: Record<ZoomKeyframe["source"], string> = {
  click: "bg-purple-500 border-purple-300",
  scroll: "bg-blue-500 border-blue-300",
  dwell: "bg-amber-500 border-amber-300",
  hover: "bg-teal-500 border-teal-300",
  motionIntent: "bg-orange-500 border-orange-300",
  follow: "bg-slate-400 border-slate-300",
  return: "bg-slate-500 border-slate-400",
  initial: "bg-slate-600 border-slate-500",
};

const SOURCE_ICONS: Record<ZoomKeyframe["source"], React.ReactNode> = {
  click: <MousePointerClick size={8} />,
  scroll: <ArrowDownUp size={8} />,
  dwell: <ZoomIn size={8} />,
  hover: <MousePointer2 size={8} />,
  motionIntent: <Navigation size={8} />,
  follow: <Move size={8} />,
  return: <Minus size={8} />,
  initial: <Minus size={8} />,
};

// Safe time calculation — never returns NaN
function calcTimeFromEvent(clientX: number, rect: DOMRect, duration: number): number {
  if (rect.width <= 0 || duration <= 0 || !Number.isFinite(duration)) return 0;
  const x = clientX - rect.left;
  const ratio = x / rect.width;
  return Math.max(0, Math.min(duration, ratio * duration));
}

export function ZoomKeyframeTimeline({
  keyframes,
  duration,
  currentTime,
  onSeek,
  onPreviewSeek,
  onKeyframeChange,
  onAddKeyframe,
  className,
}: ZoomKeyframeTimelineProps) {
  const railRef = useRef<HTMLDivElement>(null);
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const [draggingIdx, setDraggingIdx] = useState<number | null>(null);

  // ── Seeking state ──────────────────────────────────────────────────────────
  const [isSeeking, setIsSeeking] = useState(false);
  const [seekTime, setSeekTime] = useState(0);
  // Use a ref to always have latest seekTime inside event handlers without stale closure
  const seekTimeRef = useRef(0);

  const timeToPercent = useCallback(
    (t: number) => {
      if (!Number.isFinite(t) || !Number.isFinite(duration) || duration <= 0) return 0;
      return clamp((t / duration) * 100, 0, 100);
    },
    [duration]
  );

  // ── Rail mouse handlers ────────────────────────────────────────────────────
  const handleRailMouseDown = useCallback(
    (e: React.MouseEvent) => {
      const rail = railRef.current;
      if (!rail) return;
      const rect = rail.getBoundingClientRect();
      const time = calcTimeFromEvent(e.clientX, rect, duration);
      if (!Number.isFinite(time)) return;
      seekTimeRef.current = time;
      setSeekTime(time);
      setIsSeeking(true);
    },
    [duration]
  );

  // Global mousemove/mouseup while seeking — attached only when isSeeking
  useEffect(() => {
    if (!isSeeking) return;

    const handleMouseMove = (e: MouseEvent) => {
      const rail = railRef.current;
      if (!rail) return;
      const rect = rail.getBoundingClientRect();
      const time = calcTimeFromEvent(e.clientX, rect, duration);
      if (Number.isFinite(time)) {
        seekTimeRef.current = time;
        setSeekTime(time);
        // Real-time video preview while dragging
        onPreviewSeek?.(time);
      }
    };

    const handleMouseUp = () => {
      setIsSeeking(false);
      const committed = seekTimeRef.current;
      if (Number.isFinite(committed)) {
        onSeek?.(committed);
      }
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleMouseUp);
    };

    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseup", handleMouseUp);

    return () => {
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleMouseUp);
    };
  }, [isSeeking, duration, onSeek, onPreviewSeek]);

  const handleMarkerMouseDown = useCallback(
    (e: React.MouseEvent, idx: number) => {
      e.stopPropagation();
      if (!onKeyframeChange) return;
      setDraggingIdx(idx);

      const startX = e.clientX;
      const rail = railRef.current;
      if (!rail) return;
      const railWidth = rail.getBoundingClientRect().width;
      const originalTime = keyframes[idx].time;

      const handleMouseMove = (me: MouseEvent) => {
        const delta = ((me.clientX - startX) / railWidth) * duration;
        const newTime = Math.max(0, Math.min(duration, originalTime + delta));
        const updated = keyframes.map((kf, i) =>
          i === idx ? { ...kf, time: newTime } : kf
        );
        onKeyframeChange(updated);
      };

      const handleMouseUp = () => {
        setDraggingIdx(null);
        window.removeEventListener("mousemove", handleMouseMove);
        window.removeEventListener("mouseup", handleMouseUp);
      };

      window.addEventListener("mousemove", handleMouseMove);
      window.addEventListener("mouseup", handleMouseUp);
    },
    [keyframes, duration, onKeyframeChange]
  );

  const handleDeleteKeyframe = useCallback(
    (e: React.MouseEvent, idx: number) => {
      e.stopPropagation();
      onKeyframeChange?.(keyframes.filter((_, i) => i !== idx));
    },
    [keyframes, onKeyframeChange]
  );

  // While dragging show seekTime for smooth UI; otherwise show actual currentTime
  const displayTime = isSeeking ? seekTime : currentTime;
  const playheadPct = timeToPercent(displayTime);

  // Guard: if duration is invalid, render nothing to prevent divide-by-zero
  if (!duration || duration <= 0) return null;

  return (
    <div className={cn("space-y-1", className)}>
      {/* Header row: legend + action buttons */}
      <div className="flex items-center gap-3 text-xs text-slate-400 pb-1 flex-wrap">
        {(["click", "hover", "motionIntent", "scroll", "dwell", "follow", "return"] as const).map((src) => (
          <div key={src} className="flex items-center gap-1">
            <div className={cn("w-2 h-2 rounded-full", SOURCE_COLORS[src].split(" ")[0])} />
            <span className="capitalize">{src === "motionIntent" ? "intent" : src}</span>
          </div>
        ))}
        <span className="ml-auto text-slate-500">{keyframes.length} keyframes</span>

        {/* Add Keyframe button — user-triggered, safe */}
        {onAddKeyframe && (
          <button
            onClick={onAddKeyframe}
            className="flex items-center gap-1 px-2 py-0.5 rounded-md bg-purple-600/20 border border-purple-500/40 text-purple-300 hover:bg-purple-600/40 hover:text-purple-200 transition-colors text-[10px] font-medium"
            title="Add zoom keyframe at current playhead position"
          >
            <Plus size={10} />
            Add Keyframe
          </button>
        )}

        {/* Clear manually added keyframes */}
        {onKeyframeChange && keyframes.some((kf) => kf.label === "Manual") && (
          <button
            onClick={() => onKeyframeChange(keyframes.filter((kf) => kf.label !== "Manual"))}
            className="flex items-center gap-1 px-2 py-0.5 rounded-md bg-red-600/10 border border-red-500/30 text-red-400 hover:bg-red-600/20 hover:text-red-300 transition-colors text-[10px]"
            title="Remove all manually added keyframes"
          >
            <Trash2 size={10} />
            Clear Manual
          </button>
        )}
      </div>

      {/* Rail */}
      <div
        ref={railRef}
        className="relative h-8 bg-slate-800/80 rounded-lg border border-slate-700/60 cursor-pointer select-none overflow-hidden"
        onMouseDown={handleRailMouseDown}
      >
        {/* Empty state — prompt user to add keyframes */}
        {keyframes.length === 0 && (
          <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
            <span className="text-[10px] text-slate-500 italic">
              No zoom keyframes — click "Add Keyframe" above to start
            </span>
          </div>
        )}
        {/* Zoom region fills between matching zoom-in / zoom-out pairs */}
        {keyframes
          .filter((kf) => kf.source !== "return" && kf.source !== "initial" && kf.scale > 1)
          .map((kf, i) => {
            // Find the next "return" keyframe
            const returnKf = keyframes.find(
              (r) => r.source === "return" && r.time > kf.time
            );
            if (!returnKf) return null;
            const left = timeToPercent(kf.time);
            const width = timeToPercent(returnKf.time) - left;
            return (
              <div
                key={`region-${i}`}
                className={cn(
                  "absolute top-0 h-full opacity-10",
                  kf.source === "click" ? "bg-purple-500" :
                  kf.source === "scroll" ? "bg-blue-500" :
                  kf.source === "hover" ? "bg-teal-500" :
                  kf.source === "motionIntent" ? "bg-orange-500" :
                  kf.source === "follow" ? "bg-slate-400" :
                  "bg-amber-500"
                )}
                style={{ left: `${left}%`, width: `${Math.max(0, width)}%` }}
              />
            );
          })}

        {/* Keyframe markers */}
        {keyframes.map((kf, idx) => {
          if (kf.source === "initial") return null;
          const left = timeToPercent(kf.time);
          const isHovered = hoveredIdx === idx;
          const isDragging = draggingIdx === idx;

          return (
            <div
              key={idx}
              className={cn(
                "absolute top-1/2 -translate-y-1/2 -translate-x-1/2 z-10",
                "flex items-center justify-center",
                "w-4 h-4 rounded-full border cursor-grab active:cursor-grabbing",
                "transition-all duration-100",
                SOURCE_COLORS[kf.source],
                (isHovered || isDragging) && "scale-125 z-20"
              )}
              style={{ left: `${left}%` }}
              onMouseEnter={() => setHoveredIdx(idx)}
              onMouseLeave={() => setHoveredIdx(null)}
              onMouseDown={(e) => handleMarkerMouseDown(e, idx)}
              title={`${kf.source}: ${kf.scale.toFixed(2)}× @ ${kf.time.toFixed(2)}s`}
            >
              <span className="text-white">{SOURCE_ICONS[kf.source]}</span>

              {/* Delete button on hover */}
              {isHovered && onKeyframeChange && (
                <button
                  className="absolute -top-2 -right-2 w-3 h-3 bg-red-500 rounded-full flex items-center justify-center hover:bg-red-400 z-30"
                  onClick={(e) => handleDeleteKeyframe(e, idx)}
                >
                  <X size={6} className="text-white" />
                </button>
              )}
            </div>
          );
        })}

        {/* Playhead */}
        <div
          className="absolute top-0 h-full w-px bg-white/80 z-20 pointer-events-none"
          style={{ left: `${playheadPct}%` }}
        >
          <div className="absolute -top-0.5 -left-1 w-2 h-2 bg-white rounded-sm" />
        </div>
      </div>

      {/* Hovered keyframe tooltip */}
      {hoveredIdx !== null && keyframes[hoveredIdx] && (
        <div className="text-xs text-slate-300 bg-slate-800 border border-slate-700 rounded px-2 py-1 w-fit">
          <span className="font-mono font-bold capitalize text-white">
            {keyframes[hoveredIdx].source}
          </span>
          {" — "}
          <span className="font-mono">{keyframes[hoveredIdx].time.toFixed(2)}s</span>
          {" → "}
          <span className="text-purple-300">{keyframes[hoveredIdx].scale.toFixed(2)}×</span>
          {keyframes[hoveredIdx].label && (
            <span className="ml-1 text-slate-400">({keyframes[hoveredIdx].label})</span>
          )}
        </div>
      )}
    </div>
  );
}

export default ZoomKeyframeTimeline;
