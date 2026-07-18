import React from "react";
import { usePresentationStore } from "../store";
import { cn } from "@/lib/utils";

/**
 * Purely visual overlay — renders the marquee rectangle from store state.
 * Event handling lives in PresentationCanvas's container div.
 */
export const MarqueeSelection: React.FC = () => {
  const marqueeRect = usePresentationStore((s) => s.marqueeRect);

  if (!marqueeRect) return null;

  return (
    <div
      className={cn("absolute inset-0 z-40 pointer-events-none")}
      style={{ pointerEvents: "none" }}
    >
      <div
        className="absolute pointer-events-none"
        style={{
          left: marqueeRect.x,
          top: marqueeRect.y,
          width: marqueeRect.w,
          height: marqueeRect.h,
          background: "rgba(59, 130, 246, 0.08)",
          border: "1px solid rgba(59, 130, 246, 0.4)",
          borderRadius: 2,
        }}
      />
    </div>
  );
};
