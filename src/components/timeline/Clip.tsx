import { useCallback, useRef } from "react";
import Keyframe from "./Keyframe";
import type { Keyframe as ZoomKeyframe, TimelineItem } from "./Timeline";

interface ClipProps {
  item: TimelineItem;
  pxPerSec: number;
  duration: number;
  selected: boolean;
  selectedKeyframeId: string | null;
  onSelect: () => void;
  onMove: (start: number, end: number) => void;
  onResize: (side: "start" | "end", value: number) => void;
  onKeyframeSelect: (id: string | null) => void;
  onKeyframeMove: (keyframeId: string, time: number) => void;
  onAddKeyframe: (time: number) => void;
}

const HANDLE_W = 8;

export default function Clip({
  item,
  pxPerSec,
  duration,
  selected,
  selectedKeyframeId,
  onSelect,
  onMove,
  onResize,
  onKeyframeSelect,
  onKeyframeMove,
  onAddKeyframe,
}: ClipProps) {
  const rafRef = useRef<number | null>(null);
  const clipLeft = item.start * pxPerSec;
  const clipWidth = Math.max(16, (item.end - item.start) * pxPerSec);

  const runRaf = useCallback((fn: () => void) => {
    if (rafRef.current != null) cancelAnimationFrame(rafRef.current);
    rafRef.current = requestAnimationFrame(fn);
  }, []);

  const handleClipDrag = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if ((e.target as HTMLElement).dataset.handle === "resize") return;
      e.stopPropagation();
      onSelect();

      const startX = e.clientX;
      const start = item.start;
      const end = item.end;
      const clipDuration = end - start;

      const onMoveEvt = (moveEvt: PointerEvent) => {
        const delta = (moveEvt.clientX - startX) / pxPerSec;
        const nextStart = Math.max(0, Math.min(duration - clipDuration, start + delta));
        runRaf(() => onMove(nextStart, nextStart + clipDuration));
      };

      const onUpEvt = () => {
        window.removeEventListener("pointermove", onMoveEvt);
        window.removeEventListener("pointerup", onUpEvt);
      };

      window.addEventListener("pointermove", onMoveEvt);
      window.addEventListener("pointerup", onUpEvt, { once: true });
    },
    [duration, item.end, item.start, onMove, onSelect, pxPerSec, runRaf]
  );

  const handleResize = useCallback(
    (side: "start" | "end", e: React.PointerEvent<HTMLDivElement>) => {
      e.stopPropagation();
      onSelect();

      const startX = e.clientX;
      const startStart = item.start;
      const startEnd = item.end;

      const onMoveEvt = (moveEvt: PointerEvent) => {
        const delta = (moveEvt.clientX - startX) / pxPerSec;
        if (side === "start") {
          const next = Math.max(0, Math.min(startEnd - 0.05, startStart + delta));
          runRaf(() => onResize("start", next));
        } else {
          const next = Math.min(duration, Math.max(startStart + 0.05, startEnd + delta));
          runRaf(() => onResize("end", next));
        }
      };

      const onUpEvt = () => {
        window.removeEventListener("pointermove", onMoveEvt);
        window.removeEventListener("pointerup", onUpEvt);
      };

      window.addEventListener("pointermove", onMoveEvt);
      window.addEventListener("pointerup", onUpEvt, { once: true });
    },
    [duration, item.end, item.start, onResize, onSelect, pxPerSec, runRaf]
  );

  const keyframes = (item.keyframes ?? []).filter((k): k is ZoomKeyframe => k.type === "zoom");

  return (
    <div
      onPointerDown={handleClipDrag}
      onDoubleClick={(e) => {
        const rect = (e.currentTarget as HTMLDivElement).getBoundingClientRect();
        const relX = e.clientX - rect.left;
        const t = item.start + relX / pxPerSec;
        onAddKeyframe(Math.max(item.start, Math.min(item.end, t)));
      }}
      style={{
        position: "absolute",
        left: clipLeft,
        width: clipWidth,
        top: 8,
        height: 40,
        borderRadius: 8,
        background: selected ? "#2563eb" : "#1e40af",
        border: selected ? "2px solid #93c5fd" : "1px solid rgba(148,163,184,0.35)",
        cursor: "grab",
        userSelect: "none",
        boxSizing: "border-box",
      }}
    >
      <div
        data-handle="resize"
        onPointerDown={(e) => handleResize("start", e)}
        style={{
          position: "absolute",
          left: 0,
          top: 0,
          width: HANDLE_W,
          height: "100%",
          cursor: "ew-resize",
          background: "rgba(255,255,255,0.2)",
        }}
      />

      <div
        data-handle="resize"
        onPointerDown={(e) => handleResize("end", e)}
        style={{
          position: "absolute",
          right: 0,
          top: 0,
          width: HANDLE_W,
          height: "100%",
          cursor: "ew-resize",
          background: "rgba(255,255,255,0.2)",
        }}
      />

      <div style={{ fontSize: 11, color: "#e2e8f0", padding: "11px 10px", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
        {item.id}
      </div>

      {keyframes.map((kf) => {
        const left = ((kf.time - item.start) / Math.max(0.001, item.end - item.start)) * clipWidth;
        return (
          <Keyframe
            key={kf.id}
            id={kf.id}
            left={left}
            minLeft={0}
            maxLeft={clipWidth}
            selected={selectedKeyframeId === kf.id}
            onSelect={() => onKeyframeSelect(kf.id)}
            onMove={(nextLeft) => {
              const nextTime = item.start + (nextLeft / Math.max(1, clipWidth)) * (item.end - item.start);
              onKeyframeMove(kf.id, nextTime);
            }}
          />
        );
      })}
    </div>
  );
}

