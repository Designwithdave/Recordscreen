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
  const isCameraClip = clip.type === "camera";
  const clipFill = isCameraClip
    ? "linear-gradient(135deg, rgba(236,72,153,0.92), rgba(190,24,93,0.84))"
    : "linear-gradient(135deg, rgba(59,130,246,0.94), rgba(124,58,237,0.84))";
  const clipSurface = isCameraClip
    ? "rgba(236,72,153,0.16)"
    : "rgba(59,130,246,0.14)";
  const clipBorder = selected
    ? "2px solid rgba(255,255,255,0.85)"
    : "1px solid rgba(255,255,255,0.18)";
  const clipLabel = clip.label || (isCameraClip ? "Camera" : "Screen");
  const clipMeta = `${Math.max(0, clip.end - clip.start).toFixed(1)}s`;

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
        borderRadius: 12,
        background: clipSurface,
        border: clipBorder,
        cursor: "grab",
        userSelect: "none",
        boxSizing: "border-box",
        boxShadow: selected
          ? "0 10px 22px rgba(15,23,42,0.18)"
          : "0 6px 14px rgba(15,23,42,0.12)",
        overflow: "hidden",
      }}
    >
      <div
        style={{
          position: "absolute",
          inset: 0,
          background: clipFill,
          opacity: selected ? 1 : 0.86,
        }}
      />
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
          background: "rgba(255,255,255,0.16)",
          zIndex: 2,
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
          background: "rgba(255,255,255,0.16)",
          zIndex: 2,
        }}
      />

      <div
        style={{
          position: "relative",
          zIndex: 1,
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
          padding: "11px 12px",
          color: "#f8fafc",
        }}
      >
        <span
          style={{
            fontSize: 11,
            fontWeight: 600,
            whiteSpace: "nowrap",
            overflow: "hidden",
            textOverflow: "ellipsis",
          }}
        >
          {clipLabel}
        </span>
        <span
          style={{
            fontSize: 10,
            color: "rgba(255,255,255,0.76)",
            fontVariantNumeric: "tabular-nums",
            flexShrink: 0,
          }}
        >
          {clipMeta}
        </span>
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
