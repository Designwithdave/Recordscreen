import { useCallback } from "react";

interface PlayheadProps {
  left: number;
  height: number;
  onDragToLeft: (nextLeft: number) => void;
}

export default function Playhead({ left, height, onDragToLeft }: PlayheadProps) {
  const onPointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      const startX = e.clientX;
      const startLeft = left;

      const onMoveEvt = (moveEvt: PointerEvent) => {
        onDragToLeft(startLeft + (moveEvt.clientX - startX));
      };

      const onUpEvt = () => {
        window.removeEventListener("pointermove", onMoveEvt);
        window.removeEventListener("pointerup", onUpEvt);
      };

      window.addEventListener("pointermove", onMoveEvt);
      window.addEventListener("pointerup", onUpEvt, { once: true });
    },
    [left, onDragToLeft]
  );

  return (
    <div
      onPointerDown={onPointerDown}
      style={{
        position: "absolute",
        left,
        top: 0,
        height,
        width: 2,
        background: "#f43f5e",
        transform: "translateX(-1px)",
        zIndex: 20,
        cursor: "ew-resize",
        touchAction: "none",
      }}
    >
      <div
        style={{
          position: "absolute",
          top: 0,
          left: "50%",
          transform: "translate(-50%, -100%)",
          width: 12,
          height: 12,
          borderRadius: 999,
          background: "#f43f5e",
          border: "2px solid #0f172a",
        }}
      />
    </div>
  );
}

