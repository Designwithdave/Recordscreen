import type { CSSProperties, PointerEvent as ReactPointerEvent, ReactNode } from "react";
import type { TimelineClip as TimelineClipModel } from "@/lib/timelineState";

/**
 * Composite selection identity. A bare clip id is ambiguous here: the audio
 * lane mirrors the screen recording shown in the video lane, so the same id
 * renders in two tracks. Active styling requires BOTH the id and the track
 * kind to match.
 */
export interface TimelineSelectionRef {
  id: string;
  /** Track kind that owns the selection ("video" | "audio" | ...). */
  type: string;
}

export interface TimelineClipProps {
  clip: TimelineClipModel;
  left: number;
  width: number;
  /** Legacy boolean highlight. Ignored when `selection` is provided. */
  selected?: boolean;
  /**
   * Composite selection state. When provided, the active classes apply only
   * if selection.id === clip.id && selection.type === "video".
   */
  selection?: TimelineSelectionRef | null;
  isCurrent?: boolean;
  isDragging?: boolean;
  onPointerDown?: (event: ReactPointerEvent<HTMLDivElement>) => void;
  /** Optional metadata rendered outside the title's flex layout. */
  badge?: ReactNode;
  infoChip?: ReactNode;
  children?: ReactNode;
}

/** Presentational clip surface. Drag math stays in Timeline.tsx; this owns the visual contract. */
export function TimelineClip({
  clip,
  left,
  width,
  selected = false,
  selection = null,
  isCurrent = false,
  isDragging = false,
  onPointerDown,
  badge,
  infoChip,
  children,
}: TimelineClipProps) {
  const tone = clip.type === "camera" ? "effects" : clip.type === "presentation" ? "presentation" : "video";

  // Active highlight requires BOTH identifiers to match. A video-lane
  // selection must never light up the audio-lane mirror of the same media.
  const isActive = selection
    ? selection.id === clip.id && selection.type === "video"
    : selected;

  const style: CSSProperties = { left, width };

  return (
    <div
      className={[
        "nle-clip group relative box-border overflow-hidden whitespace-nowrap border text-zinc-100 transition-colors duration-150",
        `nle-clip--${tone}`,
        isActive ? "ring-2 ring-inset ring-sky-400" : "",
        isCurrent ? "is-current" : "",
        isDragging ? "is-dragging" : "cursor-grab hover:brightness-110",
      ].filter(Boolean).join(" ")}
      style={style}
      onPointerDown={(event) => {
        // Keep clip clicks from bubbling into parent track wrappers (e.g. the
        // lane-level click-to-deselect handler).
        event.stopPropagation();
        onPointerDown?.(event);
      }}
      data-clip-id={clip.id}
      aria-selected={isActive}
      aria-label={`${clip.label || tone} clip from ${clip.start.toFixed(2)} to ${clip.end.toFixed(2)} seconds`}
    >
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-white/15 via-transparent to-black/10 opacity-80" />
      <div className="relative flex h-full min-w-0 flex-1 flex-col justify-center overflow-hidden px-3 pr-10">
        <span className="min-w-0 truncate whitespace-nowrap text-[10px] font-semibold tracking-tight">{clip.label || (clip.type === "camera" ? "Camera" : "Screen")}</span>
        <span className="font-mono text-[9px] tabular-nums text-white/65">{Math.max(0, clip.end - clip.start).toFixed(2)}s</span>
      </div>
      {(badge || infoChip) ? <span className="pointer-events-none absolute right-2 top-1 z-10 flex items-center gap-1">{badge}{infoChip}</span> : null}
      {children ? <span className="pointer-events-none absolute inset-0">{children}</span> : null}
    </div>
  );
}
