import { useCallback, useRef } from "react";
import Keyframe from "./Keyframe";
import type { TimelineClip, TimelineKeyframe } from "@/lib/timelineState";

interface ClipProps {
  clip: TimelineClip;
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
  clip,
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
  const clipLeft = clip.start * pxPerSec;
  const clipWidth = Math.max(16, (clip.end - clip.start) * pxPerSec);

  const runRaf = useCallback((fn: () => void) => {
    if (rafRef.current != null) cancelAnimationFrame(rafRef.current);
    rafRef.current = requestAnimationFrame(fn);
  }, []);

  const handleClipDrag = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if ((event.target as HTMLElement).dataset.handle === "resize") return;
      event.stopPropagation();
      onSelect();

      const startX = event.clientX;
      const start = clip.start;
      const end = clip.end;
      const clipDuration = end - start;

      const onMoveEvent = (moveEvent: PointerEvent) => {
        const delta = (moveEvent.clientX - startX) / pxPerSec;
        const nextStart = Math.max(
          0,
          Math.min(duration - clipDuration, start + delta)
        );
        runRaf(() => onMove(nextStart, nextStart + clipDuration));
      };

      const onUpEvent = () => {
        window.removeEventListener("pointermove", onMoveEvent);
        window.removeEventListener("pointerup", onUpEvent);
      };

      window.addEventListener("pointermove", onMoveEvent);
      window.addEventListener("pointerup", onUpEvent, { once: true });
    },
    [clip.end, clip.start, duration, onMove, onSelect, pxPerSec, runRaf]
  );

  const handleResize = useCallback(
    (side: "start" | "end", event: React.PointerEvent<HTMLDivElement>) => {
      event.stopPropagation();
      onSelect();

      const startX = event.clientX;
      const startStart = clip.start;
      const startEnd = clip.end;

      const onMoveEvent = (moveEvent: PointerEvent) => {
        const delta = (moveEvent.clientX - startX) / pxPerSec;
        if (side === "start") {
          const next = Math.max(
            0,
            Math.min(startEnd - 0.05, startStart + delta)
          );
          runRaf(() => onResize("start", next));
        } else {
          const next = Math.min(
            duration,
            Math.max(startStart + 0.05, startEnd + delta)
          );
          runRaf(() => onResize("end", next));
        }
      };

      const onUpEvent = () => {
        window.removeEventListener("pointermove", onMoveEvent);
        window.removeEventListener("pointerup", onUpEvent);
      };

      window.addEventListener("pointermove", onMoveEvent);
      window.addEventListener("pointerup", onUpEvent, { once: true });
    },
    [clip.end, clip.start, duration, onResize, onSelect, pxPerSec, runRaf]
  );

  const keyframes = clip.keyframes.filter(
    (keyframe): keyframe is TimelineKeyframe =>
      keyframe.type === "zoom" || keyframe.type === "camera"
  );

  return (
    <div
      onPointerDown={handleClipDrag}
      onDoubleClick={(event) => {
        const rect = (
          event.currentTarget as HTMLDivElement
        ).getBoundingClientRect();
        const relX = event.clientX - rect.left;
        const time = clip.start + relX / pxPerSec;
        onAddKeyframe(Math.max(clip.start, Math.min(clip.end, time)));
      }}
      style={{
        position: "absolute",
        left: clipLeft,
        width: clipWidth,
        top: 8,
        height: 40,
        borderRadius: 8,
        background: selected
          ? clip.type === "camera"
            ? "#db2777"
            : "#2563eb"
          : clip.type === "camera"
          ? "#9d174d"
          : "#1e40af",
        border: selected
          ? "2px solid rgba(191,219,254,0.9)"
          : "1px solid rgba(148,163,184,0.35)",
        cursor: "grab",
        userSelect: "none",
        boxSizing: "border-box",
      }}
    >
      <div
        data-handle="resize"
        onPointerDown={(event) => handleResize("start", event)}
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
        onPointerDown={(event) => handleResize("end", event)}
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

      <div
        style={{
          fontSize: 11,
          color: "#e2e8f0",
          padding: "11px 10px",
          whiteSpace: "nowrap",
          overflow: "hidden",
          textOverflow: "ellipsis",
        }}
      >
        {clip.label}
      </div>

      {keyframes.map((keyframe) => {
        const left =
          ((keyframe.time - clip.start) / Math.max(0.001, clip.end - clip.start)) *
          clipWidth;

        return (
          <Keyframe
            key={keyframe.id}
            id={keyframe.id}
            left={left}
            minLeft={0}
            maxLeft={clipWidth}
            selected={selectedKeyframeId === keyframe.id}
            onSelect={() => onKeyframeSelect(keyframe.id)}
            onMove={(nextLeft) => {
              const nextTime =
                clip.start +
                (nextLeft / Math.max(1, clipWidth)) * (clip.end - clip.start);
              onKeyframeMove(keyframe.id, nextTime);
            }}
          />
        );
      })}
    </div>
  );
}
