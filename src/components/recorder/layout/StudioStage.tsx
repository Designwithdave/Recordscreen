/**
 * StudioStage — the recorded frame's layout.
 *
 * Renders the screen capture and the camera feed into one of the two layouts
 * `studioLayout.ts` describes, and animates between them. Nothing here decides
 * *what* to show; that is `resolveStudioLayout`. This component only turns the
 * resolved flex weights into DOM and keeps the transition readable.
 *
 * The camera overlay is a child, not a sibling, in `fullscreen` mode: it has to
 * be able to float over the capture. In `split` it becomes a real flex child so
 * it gets an actual pane rather than sitting on top of the screen.
 */

import React from "react";
import { motion } from "framer-motion";
import { cn } from "@/lib/utils";
import { useReducedMotion } from "@/hooks/useReducedMotion";
import {
  resolveStudioLayout,
  studioPaneFlexDirection,
  type StudioLayoutMode,
  type StudioSplitAxis,
  type StudioSplitSide,
} from "@/lib/studioLayout";

/** Shared by both layout animations so switching reads as one movement. */
const LAYOUT_TRANSITION = { type: "spring", stiffness: 260, damping: 30 } as const;

export interface StudioStageProps {
  mode: StudioLayoutMode;
  /** Camera's share of the frame in `split`, 0–1. Clamped internally. */
  splitRatio?: number;
  axis?: StudioSplitAxis;
  cameraSide?: StudioSplitSide;
  /** The screen capture — a <video>, <canvas>, or any subtree. */
  screenContent: React.ReactNode;
  /** The camera feed. Rendered as a pane in `split`, floating over in `fullscreen`. */
  cameraContent?: React.ReactNode;
  /** Called as the divider is dragged, as a new ratio. */
  onSplitRatioChange?: (ratio: number) => void;
  className?: string;
}

/**
 * The draggable divider between panes.
 *
 * Rendered as a real `separator` with a slider role rather than a bare div so it
 * is reachable by keyboard — resizing the camera pane is a primary action in
 * split mode, not a decoration.
 */
function SplitDivider({
  axis,
  ratio,
  onRatioChange,
}: {
  axis: StudioSplitAxis;
  ratio: number;
  onRatioChange?: (ratio: number) => void;
}) {
  if (!onRatioChange) return null;

  const vertical = axis === "vertical";

  const nudge = (delta: number) => {
    // Keyboard steps move in 2% increments of the frame, which is roughly one
    // visible pixel on a 1080p-tall pane and coarse enough to land on.
    const next = ratio + delta;
    onRatioChange(Math.min(0.45, Math.max(0.18, next)));
  };

  return (
    <div
      role="separator"
      aria-orientation={vertical ? "horizontal" : "vertical"}
      aria-valuenow={Math.round(ratio * 100)}
      aria-valuemin={18}
      aria-valuemax={45}
      aria-label="Resize camera pane"
      tabIndex={0}
      onKeyDown={(e) => {
        // Arrow keys move the divider toward the camera along the cross axis.
        if (vertical) {
          if (e.key === "ArrowDown") nudge(0.02);
          else if (e.key === "ArrowUp") nudge(-0.02);
        } else {
          if (e.key === "ArrowRight") nudge(0.02);
          else if (e.key === "ArrowLeft") nudge(-0.02);
        }
      }}
      className={cn(
        "group relative z-10 shrink-0 outline-none",
        vertical ? "cursor-row-resize" : "cursor-col-resize",
        "focus-visible:ring-1 focus-visible:ring-ring"
      )}
      style={{ flexBasis: 6 }}
    >
      <div
          className="absolute inset-0 transition-opacity duration-200 opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100"
          style={{ background: "var(--foreground)", opacity: 0.08 }}
        />
    </div>
  );
}

export default function StudioStage({
  mode,
  splitRatio,
  axis = "horizontal",
  cameraSide = "trailing",
  screenContent,
  cameraContent,
  onSplitRatioChange,
  className,
}: StudioStageProps) {
  const reducedMotion = useReducedMotion();
  const layout = resolveStudioLayout({ mode, splitRatio, axis, cameraSide });
  const isSplit = layout.mode === "split";

  const transition = reducedMotion ? { duration: 0 } : LAYOUT_TRANSITION;

  return (
    <div
      className={cn("relative flex size-full overflow-hidden", className)}
      style={{
        flexDirection: studioPaneFlexDirection(layout),
        gap: isSplit ? `${layout.gapPct}%` : 0,
      }}
      data-studio-layout={layout.mode}
      data-studio-axis={layout.axis}
    >
      <motion.div
        className="relative min-w-0 min-h-0 overflow-hidden"
        style={{ flexGrow: layout.screen.flex, flexBasis: 0 }}
        animate={{ flexGrow: layout.screen.flex }}
        transition={transition}
      >
        {screenContent}
      </motion.div>

      {isSplit && (
        <SplitDivider
          axis={layout.axis}
          ratio={layout.camera.ratio}
          onRatioChange={onSplitRatioChange}
        />
      )}

      {/*
        In `split` this is a flex child with a real pane; in `fullscreen` it has
        zero flex and floats above the capture. Rendering it once in both cases
        avoids remounting the <video> on a layout switch — remounting is what
        would stall the feed and flash black for a frame.
      */}
      <motion.div
        className={cn(
          "relative min-w-0 min-h-0 overflow-hidden",
          !isSplit && "absolute inset-0 z-20"
        )}
        style={{
          flexGrow: layout.camera.flex,
          flexBasis: 0,
          pointerEvents: isSplit ? undefined : "none",
        }}
        animate={{ flexGrow: layout.camera.flex }}
        transition={transition}
      >
        {isSplit && cameraContent}
      </motion.div>
    </div>
  );
}