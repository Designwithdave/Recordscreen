import { useCallback, useRef } from "react";

interface KeyframeProps {
  id: string;
  left: number;
  minLeft: number;
  maxLeft: number;
  selected: boolean;
  onSelect: () => void;
  onMove: (left: number) => void;
}

export default function Keyframe({
  left,
  minLeft,
  maxLeft,
  selected,
  onSelect,
  onMove,
}: KeyframeProps) {
  const frameRef = useRef<number | null>(null);

  const onPointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      onSelect();
      const startX = e.clientX;
      const startLeft = left;

      const onMoveEvt = (moveEvt: PointerEvent) => {
        const next = Math.min(maxLeft, Math.max(minLeft, startLeft + (moveEvt.clientX - startX)));
        if (frameRef.current != null) cancelAnimationFrame(frameRef.current);
        frameRef.current = requestAnimationFrame(() => onMove(next));
      };

      const onUpEvt = () => {
        window.removeEventListener("pointermove", onMoveEvt);
        window.removeEventListener("pointerup", onUpEvt);
      };

      window.addEventListener("pointermove", onMoveEvt);
      window.addEventListener("pointerup", onUpEvt, { once: true });
    },
    [left, maxLeft, minLeft, onMove, onSelect]
  );

  return (
    <div
      onPointerDown={onPointerDown}
      title="Zoom keyframe"
      style={{
        position: "absolute",
        left,
        top: 4,
        width: 10,
        height: 10,
        borderRadius: 0,
        background: selected ? "#f59e0b" : "#fbbf24",
        border: "1px solid rgba(0,0,0,0.35)",
        cursor: "ew-resize",
        transform: "translateX(-50%) rotate(45deg)",
        zIndex: 5,
        touchAction: "none",
      }}
    />
  );
}

