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

  // ── Seeking state ──────────────────────────────────────────────────────────
  const [isSeeking, setIsSeeking] = useState(false);
  const [seekTime, setSeekTime] = useState(0);
  // Use a ref to always have latest seekTime inside event handlers without stale closure
  const seekTimeRef = useRef(0);

  // ── Clip drag state (visual-only, no setState in mousemove) ────────────────
  const [draggingClipIndex, setDraggingClipIndex] = useState<number | null>(null);
  const clipDragRef = useRef<{ startX: number; initialLeft: number; railWidth: number }>({
    startX: 0,
    initialLeft: 0,
    railWidth: 0,
  });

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

  // ── Clip drag handlers (PART 2–5 from spec) ───────────────────────────────
  const handleClipMouseDown = useCallback(
    (e: React.MouseEvent, index: number) => {
      e.stopPropagation();
      if (!onKeyframeChange) return;

      const clipEl = e.currentTarget as HTMLDivElement;
      const rail = railRef.current;
      if (!rail) return;

      setDraggingClipIndex(index);

      clipDragRef.current = {
        startX: e.clientX,
        initialLeft: clipEl.offsetLeft,
        railWidth: rail.getBoundingClientRect().width,
      };
    },
    [onKeyframeChange]
  );

  // Attach global listeners only while a clip is being dragged
  useEffect(() => {
    if (draggingClipIndex === null) return;

    // PART 3 — lightweight mousemove: only DOM mutation, no setState
    const handleMouseMove = (e: MouseEvent) => {
      const deltaX = e.clientX - clipDragRef.current.startX;
      const clip = document.querySelector<HTMLDivElement>(
        `[data-clip-index="${draggingClipIndex}"]`
      );
      if (clip) {
        clip.style.transform = `translateX(-50%) translateY(-50%) translateX(${deltaX}px) scale(1.45)`;
      }
    };

    // PART 4 — commit position on mouse up
    const handleMouseUp = () => {
      const clip = document.querySelector<HTMLDivElement>(
        `[data-clip-index="${draggingClipIndex}"]`
      );

      if (clip && clipDragRef.current.railWidth > 0 && duration > 0) {
        const transformStr = clip.style.transform;
        // Extract the translateX delta we applied during drag
        const match = transformStr.match(/translateX\((-?[\d.]+)px\)/g);
        // The second translateX is the delta (first is the centering -50%)
        let deltaX = 0;
        if (match && match.length >= 2) {
          const raw = match[1].match(/translateX\((-?[\d.]+)px\)/);
          if (raw) deltaX = parseFloat(raw[1]);
        }

        const timeShift = (deltaX / clipDragRef.current.railWidth) * duration;
        const originalTime = keyframes[draggingClipIndex]?.time ?? 0;
        const newTime = Math.max(0, Math.min(duration, originalTime + timeShift));

        const updated = keyframes.map((kf, i) =>
          i === draggingClipIndex ? { ...kf, time: newTime } : kf
        );
        onKeyframeChange?.(updated);
      }

      // Reset clip's inline transform — position is now driven by `left` %
      if (clip) {
        clip.style.transform = "";
      }

      setDraggingClipIndex(null);
    };

    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseup", handleMouseUp);

    return () => {
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleMouseUp);
    };
  }, [draggingClipIndex, duration, keyframes, onKeyframeChange]);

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
    <div className={cn("space-y-1.5", className)}>
      {/* Header row: legend + action buttons */}
      <div className="flex items-center gap-2.5 text-[10px] text-slate-400 flex-wrap">
        {(["click", "hover", "motionIntent", "scroll", "dwell", "follow", "return"] as const).map((src) => (
          <div key={src} className="flex items-center gap-1">
            <div className={cn("w-1.5 h-1.5 rounded-full", SOURCE_COLORS[src].split(" ")[0])} />
            <span className="capitalize opacity-70">{src === "motionIntent" ? "intent" : src}</span>
          </div>
        ))}
        <span className="ml-auto text-slate-500 tabular-nums">{keyframes.length} keyframes</span>

        {/* Add Keyframe button — user-triggered, safe */}
        {onAddKeyframe && (
          <button
            onClick={onAddKeyframe}
            className="flex items-center gap-1 px-2 py-0.5 rounded-md bg-purple-600/25 border border-purple-500/50 text-purple-300 hover:bg-purple-600/50 hover:text-purple-100 hover:border-purple-400/70 active:scale-95 transition-all text-[10px] font-semibold shadow-sm shadow-purple-900/30"
            title="Add zoom keyframe at current playhead position"
          >
            <Plus size={9} />
            Add Keyframe
          </button>
        )}

        {/* Clear manually added keyframes */}
        {onKeyframeChange && keyframes.some((kf) => kf.label === "Manual") && (
          <button
            onClick={() => onKeyframeChange(keyframes.filter((kf) => kf.label !== "Manual"))}
            className="flex items-center gap-1 px-2 py-0.5 rounded-md bg-red-600/10 border border-red-500/30 text-red-400 hover:bg-red-600/25 hover:text-red-300 active:scale-95 transition-all text-[10px]"
            title="Remove all manually added keyframes"
          >
            <Trash2 size={9} />
            Clear Manual
          </button>
        )}
      </div>

      {/* Rail */}
      <div
        ref={railRef}
        className="relative rounded-xl border border-slate-700/50 cursor-pointer select-none overflow-hidden hover:border-slate-600/60 transition-colors"
        style={{
          height: "44px",
          background: "linear-gradient(to bottom, rgba(255,255,255,0.035), rgba(0,0,0,0.28))",
          boxShadow: "inset 0 1px 0 rgba(255,255,255,0.05), inset 0 -1px 0 rgba(0,0,0,0.35)",
        }}
        onMouseDown={handleRailMouseDown}
      >
        {/* Subtle vertical tick marks for scale reference */}
        <div className="absolute inset-0 pointer-events-none flex" style={{ opacity: 0.06 }}>
          {Array.from({ length: 10 }).map((_, i) => (
            <div key={i} className="flex-1 border-r border-white last:border-r-0" />
          ))}
        </div>

        {/* Empty state — prompt user to add keyframes */}
        {keyframes.length === 0 && (
          <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
            <span className="text-[10px] text-slate-500 italic tracking-wide">
              No zoom keyframes — click "Add Keyframe" to start
            </span>
          </div>
        )}

        {/* Zoom region fills between matching zoom-in / zoom-out pairs */}
        {keyframes
          .filter((kf) => kf.source !== "return" && kf.source !== "initial" && kf.scale > 1)
          .map((kf, i) => {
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
                  "absolute top-0 h-full",
                  kf.source === "click" ? "bg-purple-500" :
                  kf.source === "scroll" ? "bg-blue-500" :
                  kf.source === "hover" ? "bg-teal-500" :
                  kf.source === "motionIntent" ? "bg-orange-500" :
                  kf.source === "follow" ? "bg-slate-400" :
                  "bg-amber-500"
                )}
                style={{ left: `${left}%`, width: `${Math.max(0, width)}%`, opacity: 0.13 }}
              />
            );
          })}

        {/* Keyframe markers */}
        {keyframes.map((kf, idx) => {
          if (kf.source === "initial") return null;
          const left = timeToPercent(kf.time);
          const isHovered = hoveredIdx === idx;
          const isClipDragging = draggingClipIndex === idx;

          return (
            <div
              key={idx}
              data-clip-index={idx}
              className={cn(
                "absolute top-1/2 z-10",
                "flex items-center justify-center",
                "w-5 h-5 rounded-full border-2",
                "transition-[box-shadow] duration-100",
                SOURCE_COLORS[kf.source],
                isClipDragging ? "cursor-grabbing" : "cursor-grab",
              )}
              style={{
                left: `${left}%`,
                top: "50%",
                transform: `translateX(-50%) translateY(-50%) scale(${isClipDragging ? 1.45 : isHovered ? 1.3 : 1})`,
                zIndex: isHovered || isClipDragging ? 20 : 10,
                boxShadow: (isHovered || isClipDragging)
                  ? "0 0 12px rgba(139,92,246,0.65), 0 2px 8px rgba(0,0,0,0.5)"
                  : "0 1px 4px rgba(0,0,0,0.4)",
                userSelect: "none",
              }}
              onMouseEnter={() => setHoveredIdx(idx)}
              onMouseLeave={() => setHoveredIdx(null)}
              onMouseDown={(e) => handleClipMouseDown(e, idx)}
              title={`${kf.source}: ${kf.scale.toFixed(2)}× @ ${kf.time.toFixed(2)}s`}
            >
              <span className="text-white">{SOURCE_ICONS[kf.source]}</span>

              {/* Delete button on hover */}
              {isHovered && !isClipDragging && onKeyframeChange && (
                <button
                  className="absolute -top-2 -right-2 w-3.5 h-3.5 bg-red-500 rounded-full flex items-center justify-center hover:bg-red-400 z-30 shadow-md transition-colors"
                  onClick={(e) => handleDeleteKeyframe(e, idx)}
                >
                  <X size={7} className="text-white" />
                </button>
              )}
            </div>
          );
        })}

        {/* Playhead — yellow with top circle caret */}
        <div
          className="absolute top-0 bottom-0 z-20 pointer-events-none"
          style={{ left: `${playheadPct}%` }}
        >
          {/* Top circle */}
          <div
            className="absolute rounded-full"
            style={{
              width: "10px",
              height: "10px",
              top: "-5px",
              left: "-5px",
              background: "#ffd60a",
              boxShadow: "0 0 8px rgba(255,214,10,0.85), 0 0 2px rgba(255,214,10,1)",
            }}
          />
          {/* Stem */}
          <div
            className="absolute top-0 bottom-0"
            style={{
              width: "2px",
              left: "-1px",
              background: "linear-gradient(to bottom, #ffd60a, rgba(255,214,10,0.55))",
              boxShadow: "0 0 5px rgba(255,214,10,0.4)",
            }}
          />
        </div>
      </div>

      {/* Hovered keyframe tooltip */}
      {hoveredIdx !== null && keyframes[hoveredIdx] && (
        <div className="text-[11px] text-slate-300 bg-slate-800/90 backdrop-blur-sm border border-slate-700/70 rounded-lg px-2.5 py-1.5 w-fit shadow-xl">
          <span className="font-mono font-bold capitalize text-white">
            {keyframes[hoveredIdx].source}
          </span>
          {" — "}
          <span className="font-mono text-slate-400">{keyframes[hoveredIdx].time.toFixed(2)}s</span>
          {" → "}
          <span className="text-purple-300 font-semibold">{keyframes[hoveredIdx].scale.toFixed(2)}×</span>
          {keyframes[hoveredIdx].label && (
            <span className="ml-1.5 text-[10px] text-slate-500 bg-slate-700/50 px-1 py-0.5 rounded">{keyframes[hoveredIdx].label}</span>
          )}
        </div>
      )}
    </div>
  );
}

export default ZoomKeyframeTimeline;
