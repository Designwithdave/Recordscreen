/**
 * ZoomKeyframeTimeline — dnd-kit powered timeline editor for zoom keyframes.
 *
 * Features:
 *  - Horizontal time-based layout with click-to-seek playhead
 *  - Draggable keyframe markers (dnd-kit) — pixel movement → time conversion
 *  - Click keyframe → open property editor panel
 *  - Add keyframe at current playhead time
 *  - Grid-snap support
 *  - Utilities: timeToX, xToTime, snapToGrid
 */

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  DndContext,
  DragEndEvent,
  DragMoveEvent,
  DragOverlay,
  DragStartEvent,
  MouseSensor,
  PointerSensor,
  TouchSensor,
  useDraggable,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { cn } from "@/lib/utils";
import { clamp } from "@/lib/timeUtils";
import { ZoomInAreaIcon, CursorPointer02Icon, ArrowUpDownIcon, MinusSignIcon, Cancel01Icon, CursorPointer01Icon, Navigation01Icon, Move01Icon, PlusSignIcon, Delete02Icon, Target01Icon } from "hugeicons-react";
import type { ZoomKeyframe } from "@/lib/zoomKeyframes";

// ---------------------------------------------------------------------------
// Timeline utilities
// ---------------------------------------------------------------------------

/** Convert a time value to an X pixel position within the rail */
export function timeToX(time: number, duration: number, railWidth: number): number {
  if (duration <= 0 || railWidth <= 0) return 0;
  return clamp((time / duration) * railWidth, 0, railWidth);
}

/** Convert an X pixel position to a time value */
export function xToTime(x: number, duration: number, railWidth: number): number {
  if (duration <= 0 || railWidth <= 0) return 0;
  return clamp((x / railWidth) * duration, 0, duration);
}

/** Snap a time value to the nearest grid step */
export function snapToGrid(time: number, gridSecs = 0.25): number {
  return Math.round(time / gridSecs) * gridSecs;
}

// ---------------------------------------------------------------------------
// Component interfaces
// ---------------------------------------------------------------------------

interface ZoomKeyframeTimelineProps {
  keyframes: ZoomKeyframe[];
  duration: number;
  currentTime: number;
  snapEnabled?: boolean;
  snapInterval?: number;
  onSeek?: (time: number) => void;
  /** Called on every mousemove while dragging — for real-time video preview */
  onPreviewSeek?: (time: number) => void;
  onKeyframeChange?: (updated: ZoomKeyframe[]) => void;
  /** User-triggered: insert a new keyframe at current playhead position */
  onAddKeyframe?: () => void;
  className?: string;
}

// ---------------------------------------------------------------------------
// Source color / icon maps
// ---------------------------------------------------------------------------

const SOURCE_COLORS: Record<ZoomKeyframe["source"], { bg: string; border: string; glow: string }> = {
  click:        { bg: "bg-lime-500",  border: "border-lime-300", glow: "rgba(163,230,53,0.7)" },
  scroll:       { bg: "bg-blue-500",    border: "border-blue-300",   glow: "rgba(96,165,250,0.7)"  },
  dwell:        { bg: "bg-amber-500",   border: "border-amber-300",  glow: "rgba(251,191,36,0.7)"  },
  hover:        { bg: "bg-teal-500",    border: "border-teal-300",   glow: "rgba(45,212,191,0.7)"  },
  motionIntent: { bg: "bg-orange-500",  border: "border-orange-300", glow: "rgba(251,146,60,0.7)"  },
  follow:       { bg: "bg-slate-400",   border: "border-slate-300",  glow: "rgba(148,163,184,0.5)" },
  return:       { bg: "bg-slate-500",   border: "border-slate-400",  glow: "rgba(100,116,139,0.5)" },
  initial:      { bg: "bg-slate-600",   border: "border-slate-500",  glow: "rgba(71,85,105,0.4)"   },
};

const SOURCE_ICONS: Record<ZoomKeyframe["source"], React.ReactNode> = {
  click:        <CursorPointer02Icon size={8} />,
  scroll:       <ArrowUpDownIcon size={8} />,
  dwell:        <ZoomInAreaIcon size={8} />,
  hover:        <CursorPointer01Icon size={8} />,
  motionIntent: <Navigation01Icon size={8} />,
  follow:       <Move01Icon size={8} />,
  return:       <MinusSignIcon size={8} />,
  initial:      <MinusSignIcon size={8} />,
};

// ---------------------------------------------------------------------------
// Draggable keyframe marker (dnd-kit)
// ---------------------------------------------------------------------------

interface DraggableMarkerProps {
  keyframe: ZoomKeyframe;
  index: number;
  leftPct: number;
  isSelected: boolean;
  onSelect: (idx: number) => void;
}

function DraggableMarker({ keyframe, index, leftPct, isSelected, onSelect }: DraggableMarkerProps) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: `kf-${index}`,
    data: { index, keyframe },
  });

  const colors = SOURCE_COLORS[keyframe.source];
  const isManual = keyframe.label === "Manual";

  return (
    <div
      ref={setNodeRef}
      data-kf-index={index}
      className={cn(
        "w-5 h-5 rounded-full border-2 flex items-center justify-center",
        colors.bg,
        colors.border,
        isManual && "ring-2 ring-yellow-400/60 ring-offset-transparent",
        isDragging ? "opacity-40" : ""
      )}
      style={{
        position: "absolute",
        left: `${leftPct}%`,
        top: "50%",
        transform: `translateX(-50%) translateY(-50%) scale(${isDragging ? 1 : isSelected ? 1.25 : 1})`,
        zIndex: isSelected ? 30 : 10,
        boxShadow: isSelected
          ? `0 0 14px ${colors.glow}, 0 2px 8px rgba(0,0,0,0.5)`
          : "0 1px 4px rgba(0,0,0,0.4)",
        userSelect: "none",
        cursor: isDragging ? "grabbing" : "grab",
        transition: isDragging ? "none" : "transform 0.1s ease, box-shadow 0.1s ease",
        touchAction: "none",
      }}
      {...listeners}
      {...attributes}
      onClick={(e) => {
        e.stopPropagation();
        onSelect(index);
      }}
      title={`${keyframe.label ?? keyframe.source}: ${keyframe.scale.toFixed(2)}× @ ${keyframe.time.toFixed(2)}s — click to edit`}
    >
      <span className="text-foreground pointer-events-none">{SOURCE_ICONS[keyframe.source]}</span>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Keyframe property editor panel
// ---------------------------------------------------------------------------

interface KeyframeEditorProps {
  keyframe: ZoomKeyframe;
  index: number;
  anchorPct: number;
  onUpdate: (idx: number, kf: ZoomKeyframe) => void;
  onDelete: (idx: number) => void;
  onClose: () => void;
}

function KeyframeEditor({ keyframe, index, anchorPct, onUpdate, onDelete, onClose }: KeyframeEditorProps) {
  const [scale, setScale] = useState(keyframe.scale);
  const [originX, setOriginX] = useState(keyframe.originX);
  const [originY, setOriginY] = useState(keyframe.originY);

  const commit = useCallback(
    (s: number, ox: number, oy: number) => {
      onUpdate(index, { ...keyframe, scale: s, originX: ox, originY: oy });
    },
    [index, keyframe, onUpdate]
  );

  const popupSide =
    anchorPct > 70 ? "right-0" : anchorPct < 30 ? "left-0" : "-translate-x-1/2 left-1/2";

  return (
    <div
      className={cn(
        "absolute bottom-full mb-2 z-50 w-56",
        "rounded-xl border border-slate-600/80 shadow-2xl shadow-black/60",
        "bg-card/96 backdrop-blur-md p-3 space-y-3",
        popupSide
      )}
      data-keyframe-editor
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
    >
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-1.5">
          <ZoomInAreaIcon size={11} className="text-lime-400" />
          <span className="text-[11px] font-semibold text-foreground capitalize">
            {keyframe.label ?? keyframe.source}
          </span>
          <span className="text-[9px] text-slate-500 font-mono">@{keyframe.time.toFixed(2)}s</span>
        </div>
        <button
          onClick={onClose}
          className="w-4 h-4 rounded flex items-center justify-center hover:bg-secondary/10 transition-colors"
        >
          <Cancel01Icon size={9} className="text-slate-400" />
        </button>
      </div>

      {/* Scale */}
      <div className="space-y-1">
        <div className="flex items-center justify-between text-[10px]">
          <span className="text-slate-400 flex items-center gap-1"><ZoomInAreaIcon size={9} /> Scale</span>
          <span className="text-lime-300 font-mono font-bold">{scale.toFixed(2)}×</span>
        </div>
        <input
          type="range" min={1} max={5} step={0.05} value={scale}
          onChange={(e) => { const v = clamp(Number(e.target.value), 1, 5); setScale(v); commit(v, originX, originY); }}
          className="w-full h-1 accent-lime-500 cursor-pointer rounded-full"
        />
        <div className="flex justify-between text-[9px] text-slate-600"><span>1×</span><span>5×</span></div>
      </div>

      {/* Focus X */}
      <div className="space-y-1">
        <div className="flex items-center justify-between text-[10px]">
          <span className="text-slate-400 flex items-center gap-1"><Target01Icon size={9} /> Focus X</span>
          <span className="text-blue-300 font-mono font-bold">{(originX / 100).toFixed(2)}</span>
        </div>
        <input
          type="range" min={0} max={100} step={1} value={originX}
          onChange={(e) => { const v = clamp(Number(e.target.value), 0, 100); setOriginX(v); commit(scale, v, originY); }}
          className="w-full h-1 accent-blue-500 cursor-pointer rounded-full"
        />
        <div className="flex justify-between text-[9px] text-slate-600"><span>← left</span><span>right →</span></div>
      </div>

      {/* Focus Y */}
      <div className="space-y-1">
        <div className="flex items-center justify-between text-[10px]">
          <span className="text-slate-400 flex items-center gap-1"><Target01Icon size={9} /> Focus Y</span>
          <span className="text-blue-300 font-mono font-bold">{(originY / 100).toFixed(2)}</span>
        </div>
        <input
          type="range" min={0} max={100} step={1} value={originY}
          onChange={(e) => { const v = clamp(Number(e.target.value), 0, 100); setOriginY(v); commit(scale, originX, v); }}
          className="w-full h-1 accent-blue-500 cursor-pointer rounded-full"
        />
        <div className="flex justify-between text-[9px] text-slate-600"><span>↑ top</span><span>bottom ↓</span></div>
      </div>

      {/* Visual focus map */}
      <div
        className="relative rounded-lg overflow-hidden border border-slate-700/60 cursor-crosshair"
        style={{ height: "56px" }}
        onClick={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          const nx = clamp(((e.clientX - rect.left) / rect.width) * 100, 0, 100);
          const ny = clamp(((e.clientY - rect.top) / rect.height) * 100, 0, 100);
          setOriginX(nx); setOriginY(ny); commit(scale, nx, ny);
        }}
      >
        <div className="absolute inset-0 bg-gradient-to-br from-slate-800 to-slate-900" />
        <div className="absolute inset-0 opacity-15">
          {[33, 66].map((p) => (
            <React.Fragment key={p}>
              <div className="absolute left-0 right-0 h-px bg-slate-400" style={{ top: `${p}%` }} />
              <div className="absolute top-0 bottom-0 w-px bg-slate-400" style={{ left: `${p}%` }} />
            </React.Fragment>
          ))}
        </div>
        <div
          className="absolute w-3 h-3 -translate-x-1/2 -translate-y-1/2 pointer-events-none"
          style={{ left: `${originX}%`, top: `${originY}%` }}
        >
          <div className="absolute inset-0 rounded-full bg-lime-400/30 border border-lime-400 shadow-[0_0_6px_rgba(163,230,53,0.8)]" />
          <div className="absolute top-1/2 left-0 right-0 h-px bg-lime-400/80 -translate-y-1/2" />
          <div className="absolute left-1/2 top-0 bottom-0 w-px bg-lime-400/80 -translate-x-1/2" />
        </div>
        <span className="absolute bottom-0.5 right-1 text-[8px] text-slate-600 select-none">click to reposition</span>
      </div>

      {/* Delete */}
      <button
        onClick={() => { onDelete(index); onClose(); }}
        className="w-full flex items-center justify-center gap-1.5 py-1 rounded-lg text-[10px] text-red-400 border border-red-500/25 hover:bg-red-500/15 hover:text-red-300 hover:border-red-400/40 transition-all"
      >
        <Delete02Icon size={9} /> Delete keyframe
      </button>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Main component
// ---------------------------------------------------------------------------

export function ZoomKeyframeTimeline({
  keyframes,
  duration,
  currentTime,
  snapEnabled = false,
  snapInterval = 0.25,
  onSeek,
  onPreviewSeek,
  onKeyframeChange,
  onAddKeyframe,
  className,
}: ZoomKeyframeTimelineProps) {
  const railRef = useRef<HTMLDivElement>(null);
  const [selectedIdx, setSelectedIdx] = useState<number | null>(null);
  const [activeDragIdx, setActiveDragIdx] = useState<number | null>(null);
  const [dragDeltaX, setDragDeltaX] = useState(0);

  // Seek state
  const [isSeeking, setIsSeeking] = useState(false);
  const [seekTime, setSeekTime] = useState(0);
  const seekRef = useRef(0);

  // Close editor on outside click
  useEffect(() => {
    if (selectedIdx === null) return;
    const handler = (e: MouseEvent) => {
      const t = e.target as HTMLElement;
      if (!t.closest("[data-keyframe-editor]") && !t.closest("[data-kf-index]")) {
        setSelectedIdx(null);
      }
    };
    window.addEventListener("mousedown", handler);
    return () => window.removeEventListener("mousedown", handler);
  }, [selectedIdx]);

  // ── Utilities ─────────────────────────────────────────────────────────────

  const getRailWidth = useCallback((): number => {
    return railRef.current?.getBoundingClientRect().width ?? 0;
  }, []);

  const timeToPercent = useCallback(
    (t: number): number => {
      if (!Number.isFinite(t) || duration <= 0) return 0;
      return clamp((t / duration) * 100, 0, 100);
    },
    [duration]
  );

  const calcTimeFromClientX = useCallback(
    (clientX: number): number => {
      const rail = railRef.current;
      if (!rail) return 0;
      const rect = rail.getBoundingClientRect();
      return xToTime(clientX - rect.left, duration, rect.width);
    },
    [duration]
  );

  // ── Rail seeking ──────────────────────────────────────────────────────────

  const handleRailMouseDown = useCallback(
    (e: React.MouseEvent) => {
      if ((e.target as HTMLElement).closest("[data-kf-index]")) return;
      const t = calcTimeFromClientX(e.clientX);
      if (!Number.isFinite(t)) return;
      seekRef.current = t;
      setSeekTime(t);
      setIsSeeking(true);
      setSelectedIdx(null);
    },
    [calcTimeFromClientX]
  );

  useEffect(() => {
    if (!isSeeking) return;
    const move = (e: MouseEvent) => {
      const t = calcTimeFromClientX(e.clientX);
      if (Number.isFinite(t)) {
        seekRef.current = t;
        setSeekTime(t);
        onPreviewSeek?.(t);
      }
    };
    const up = () => {
      setIsSeeking(false);
      if (Number.isFinite(seekRef.current)) onSeek?.(seekRef.current);
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
    return () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
    };
  }, [isSeeking, calcTimeFromClientX, onSeek, onPreviewSeek]);

  // ── dnd-kit sensors ───────────────────────────────────────────────────────

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(MouseSensor),
    useSensor(TouchSensor)
  );

  const handleDragStart = useCallback((event: DragStartEvent) => {
    const idx = event.active.data.current?.index as number | undefined;
    if (idx !== undefined) {
      setActiveDragIdx(idx);
      setSelectedIdx(null);
      setDragDeltaX(0);
    }
  }, []);

  const handleDragMove = useCallback((event: DragMoveEvent) => {
    setDragDeltaX(event.delta.x);
  }, []);

  const handleDragEnd = useCallback(
    (event: DragEndEvent) => {
      const idx = event.active.data.current?.index as number | undefined;
      if (idx === undefined || !onKeyframeChange) {
        setActiveDragIdx(null);
        setDragDeltaX(0);
        return;
      }

      const railWidth = getRailWidth();
      if (railWidth <= 0 || duration <= 0) {
        setActiveDragIdx(null);
        setDragDeltaX(0);
        return;
      }

      const timeShift = (event.delta.x / railWidth) * duration;
      const originalTime = keyframes[idx]?.time ?? 0;
      let newTime = clamp(originalTime + timeShift, 0, duration);
      if (snapEnabled) newTime = clamp(snapToGrid(newTime, snapInterval), 0, duration);

      const updated = keyframes
        .map((kf, i) => (i === idx ? { ...kf, time: newTime } : kf))
        .sort((a, b) => a.time - b.time);

      onKeyframeChange(updated);
      setActiveDragIdx(null);
      setDragDeltaX(0);
    },
    [keyframes, duration, onKeyframeChange, snapEnabled, snapInterval, getRailWidth]
  );

  // ── CRUD ──────────────────────────────────────────────────────────────────

  const handleUpdateKeyframe = useCallback(
    (idx: number, updated: ZoomKeyframe) => {
      if (!onKeyframeChange) return;
      const next = keyframes
        .map((kf, i) => (i === idx ? updated : kf))
        .sort((a, b) => a.time - b.time);
      onKeyframeChange(next);
    },
    [keyframes, onKeyframeChange]
  );

  const handleDeleteKeyframe = useCallback(
    (idx: number) => {
      if (!onKeyframeChange) return;
      onKeyframeChange(keyframes.filter((_, i) => i !== idx));
    },
    [keyframes, onKeyframeChange]
  );

  // ── Computed display values ───────────────────────────────────────────────

  const displayTime = isSeeking ? seekTime : currentTime;
  const playheadPct = timeToPercent(displayTime);

  if (!duration || duration <= 0) return null;

  const visibleKeyframes = keyframes.filter((kf) => kf.source !== "initial");
  const manualCount = keyframes.filter((kf) => kf.label === "Manual").length;
  const activeKeyframe = activeDragIdx !== null ? keyframes[activeDragIdx] : null;

  return (
    <DndContext
      sensors={sensors}
      onDragStart={handleDragStart}
      onDragMove={handleDragMove}
      onDragEnd={handleDragEnd}
    >
      <div className={cn("space-y-1.5", className)}>
        {/* ── Header ───────────────────────────────────────────────────────── */}
        <div className="flex items-center gap-2 flex-wrap">
          <div className="flex items-center gap-2 text-[10px] text-slate-400 flex-wrap flex-1 min-w-0">
            {(["click", "hover", "motionIntent", "scroll", "dwell", "follow", "return"] as const).map((src) => (
              <div key={src} className="flex items-center gap-1">
                <div className={cn("w-1.5 h-1.5 rounded-full", SOURCE_COLORS[src].bg)} />
                <span className="capitalize opacity-70">{src === "motionIntent" ? "intent" : src}</span>
              </div>
            ))}
            <span className="ml-auto text-slate-500 tabular-nums shrink-0">{visibleKeyframes.length} keyframes</span>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {onAddKeyframe && (
              <button
                onClick={onAddKeyframe}
                className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-lime-600/30 border border-lime-500/60 text-lime-200 hover:bg-lime-600/55 hover:text-foreground hover:border-lime-400/80 active:scale-95 transition-all text-[10px] font-semibold shadow-sm shadow-lime-900/40"
                title="Add zoom keyframe at current playhead position"
              >
                <PlusSignIcon size={9} /> Add Zoom
              </button>
            )}
            {onKeyframeChange && manualCount > 0 && (
              <button
                onClick={() => onKeyframeChange(keyframes.filter((kf) => kf.label !== "Manual"))}
                className="flex items-center gap-1 px-2 py-1 rounded-lg bg-red-600/10 border border-red-500/30 text-red-400 hover:bg-red-600/25 hover:text-red-300 active:scale-95 transition-all text-[10px]"
                title="Remove all manually added keyframes"
              >
                <Delete02Icon size={9} /> Clear Manual
              </button>
            )}
            {snapEnabled && (
              <span className="text-[9px] text-slate-500 border border-slate-700 rounded px-1.5 py-0.5">
                snap {snapInterval}s
              </span>
            )}
          </div>
        </div>

        {/* ── Rail ─────────────────────────────────────────────────────────── */}
        <div
          ref={railRef}
          className="relative rounded-xl border border-slate-700/50 cursor-pointer select-none overflow-visible hover:border-slate-600/60 transition-colors"
          style={{
            height: "44px",
            background: "linear-gradient(to bottom, rgba(255,255,255,0.035), rgba(0,0,0,0.28))",
            boxShadow: "inset 0 1px 0 rgba(255,255,255,0.05), inset 0 -1px 0 rgba(0,0,0,0.35)",
          }}
          onMouseDown={handleRailMouseDown}
        >
          {/* Tick marks */}
          <div className="absolute inset-0 pointer-events-none flex rounded-xl overflow-hidden" style={{ opacity: 0.06 }}>
            {Array.from({ length: 10 }).map((_, i) => (
              <div key={i} className="flex-1 border-r border-border last:border-r-0" />
            ))}
          </div>

          {/* Time labels */}
          <div className="absolute inset-0 pointer-events-none" style={{ opacity: 0.35 }}>
            {Array.from({ length: 5 }).map((_, i) => {
              const t = (duration / 4) * i;
              const pct = timeToPercent(t);
              return (
                <span
                  key={i}
                  className="absolute top-0.5 text-[8px] text-slate-400 font-mono -translate-x-1/2"
                  style={{ left: `${pct}%` }}
                >
                  {t.toFixed(1)}s
                </span>
              );
            })}
          </div>

          {/* Empty state */}
          {visibleKeyframes.length === 0 && (
            <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
              <span className="text-[10px] text-slate-500 italic tracking-wide">
                No zoom keyframes — click "Add Zoom" to start
              </span>
            </div>
          )}

          {/* Zoom region shading */}
          {keyframes
            .filter((kf) => kf.source !== "return" && kf.source !== "initial" && kf.scale > 1)
            .map((kf, i) => {
              const returnKf = keyframes.find((r) => r.source === "return" && r.time > kf.time);
              if (!returnKf) return null;
              const left = timeToPercent(kf.time);
              const width = timeToPercent(returnKf.time) - left;
              return (
                <div
                  key={`region-${i}`}
                  className={cn("absolute top-0 h-full rounded-sm pointer-events-none", SOURCE_COLORS[kf.source].bg)}
                  style={{ left: `${left}%`, width: `${Math.max(0, width)}%`, opacity: 0.13 }}
                />
              );
            })}

          {/* Keyframe markers */}
          {keyframes.map((kf, idx) => {
            if (kf.source === "initial") return null;

            // Compute live position including drag delta
            let leftPct = timeToPercent(kf.time);
            if (activeDragIdx === idx && dragDeltaX !== 0) {
              const rw = getRailWidth();
              const draggedTime = clamp(kf.time + (dragDeltaX / rw) * duration, 0, duration);
              leftPct = timeToPercent(draggedTime);
            }

            const isSelected = selectedIdx === idx;
            const isDraggingThis = activeDragIdx === idx;

            return (
              <React.Fragment key={idx}>
                <DraggableMarker
                  keyframe={kf}
                  index={idx}
                  leftPct={leftPct}
                  isSelected={isSelected && !isDraggingThis}
                  onSelect={(i) => setSelectedIdx((prev) => (prev === i ? null : i))}
                />

                {/* Editor popup */}
                {isSelected && !isDraggingThis && (
                  <div
                    style={{
                      position: "absolute",
                      left: `${leftPct}%`,
                      top: "50%",
                      transform: "translateX(-50%) translateY(-50%)",
                      zIndex: 50,
                    }}
                  >
                    <KeyframeEditor
                      keyframe={kf}
                      index={idx}
                      anchorPct={leftPct}
                      onUpdate={handleUpdateKeyframe}
                      onDelete={handleDeleteKeyframe}
                      onClose={() => setSelectedIdx(null)}
                    />
                  </div>
                )}
              </React.Fragment>
            );
          })}

          {/* Playhead */}
          <div
            className="absolute top-0 bottom-0 z-20 pointer-events-none"
            style={{ left: `${playheadPct}%` }}
          >
            <div
              className="absolute rounded-full"
              style={{
                width: "10px", height: "10px", top: "-5px", left: "-5px",
                background: "#ffd60a",
                boxShadow: "0 0 8px rgba(255,214,10,0.85), 0 0 2px rgba(255,214,10,1)",
              }}
            />
            <div
              className="absolute top-0 bottom-0"
              style={{
                width: "2px", left: "-1px",
                background: "linear-gradient(to bottom, #ffd60a, rgba(255,214,10,0.55))",
                boxShadow: "0 0 5px rgba(255,214,10,0.4)",
              }}
            />
          </div>
        </div>

        {/* ── Selected keyframe info ────────────────────────────────────────── */}
        {selectedIdx !== null && keyframes[selectedIdx] && (
          <div className="text-[11px] text-slate-300 bg-slate-800/90 backdrop-blur-sm border border-slate-700/70 rounded-lg px-2.5 py-1.5 w-fit shadow-xl">
            <span className="font-mono font-bold capitalize text-foreground">
              {keyframes[selectedIdx].label ?? keyframes[selectedIdx].source}
            </span>
            {" — "}
            <span className="font-mono text-slate-400">{keyframes[selectedIdx].time.toFixed(2)}s</span>
            {" → "}
            <span className="text-lime-300 font-semibold">{keyframes[selectedIdx].scale.toFixed(2)}×</span>
            <span className="ml-2 text-[9px] text-slate-500">
              x:{(keyframes[selectedIdx].originX / 100).toFixed(2)} y:{(keyframes[selectedIdx].originY / 100).toFixed(2)}
            </span>
          </div>
        )}
      </div>

      {/* ── Drag overlay ghost ───────────────────────────────────────────────── */}
      <DragOverlay dropAnimation={null}>
        {activeKeyframe ? (
          <div
            className={cn(
              "w-5 h-5 rounded-full border-2 flex items-center justify-center opacity-75",
              SOURCE_COLORS[activeKeyframe.source].bg,
              SOURCE_COLORS[activeKeyframe.source].border
            )}
            style={{
              boxShadow: `0 0 14px ${SOURCE_COLORS[activeKeyframe.source].glow}`,
              transform: "scale(1.45)",
            }}
          >
            <span className="text-foreground">{SOURCE_ICONS[activeKeyframe.source]}</span>
          </div>
        ) : null}
      </DragOverlay>
    </DndContext>
  );
}

export default ZoomKeyframeTimeline;
