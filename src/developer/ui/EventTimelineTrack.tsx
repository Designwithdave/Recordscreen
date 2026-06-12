import { useMemo, useCallback } from "react";
import { motion } from "framer-motion";
import type { RecordingEvent } from "../types";
import { EVENT_TYPE_LABELS, EVENT_TYPE_ICONS, EVENT_TYPE_COLORS } from "../types";
import { cn } from "@/lib/utils";

type EventTimelineTrackProps = {
  events: RecordingEvent[];
  duration: number;
  scale: number;
  sidebarWidth: number;
  currentTime: number;
  onSeek: (time: number) => void;
  selectedEventId: string | null;
  onSelectEvent: (event: RecordingEvent) => void;
};

function formatTimestamp(ms: number): string {
  const totalSec = Math.floor(ms / 1000);
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return `${min}:${sec.toString().padStart(2, "0")}`;
}

export function EventTimelineTrack({
  events,
  duration,
  scale,
  sidebarWidth,
  currentTime,
  onSeek,
  selectedEventId,
  onSelectEvent,
}: EventTimelineTrackProps) {
  const visibleEvents = useMemo(() => {
    return events.filter((e) => {
      const pixelPos = (e.timestamp / 1000) * scale;
      return pixelPos >= 0 && pixelPos <= duration * scale;
    });
  }, [events, duration, scale]);

  const handleEventClick = useCallback(
    (event: RecordingEvent) => {
      onSeek(event.timestamp / 1000);
      onSelectEvent(event);
    },
    [onSeek, onSelectEvent]
  );

  if (events.length === 0) {
    return (
      <div className="flex items-center justify-center py-4 text-xs text-foreground/25">
        No events captured
      </div>
    );
  }

  return (
    <div className="relative h-full min-h-[44px] overflow-hidden">
      <div className="absolute inset-0" style={{ paddingLeft: sidebarWidth }}>
        <div className="relative h-full">
          {visibleEvents.map((event) => {
            const timeSec = event.timestamp / 1000;
            const left = timeSec * scale;
            const isSelected = selectedEventId === event.id;
            const isIssue = event.type === "issue-marker";
            const isError = event.type === "error";
            const icon = EVENT_TYPE_ICONS[event.type] || "●";
            const color = EVENT_TYPE_COLORS[event.type] || "#a1a1aa";

            return (
              <motion.button
                key={event.id}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.2 }}
                onClick={() => handleEventClick(event)}
                className={cn(
                  "absolute top-1/2 -translate-y-1/2 flex items-center gap-1 rounded-md px-1.5 py-1 text-[10px] leading-none transition-all whitespace-nowrap",
                  isSelected
                    ? "bg-white/15 ring-1 ring-white/20"
                    : "bg-secondary hover:bg-accent",
                  isIssue && !isSelected && "bg-orange-500/10 ring-1 ring-orange-500/20"
                )}
                style={{ left: Math.max(0, left - 4) }}
                title={`${EVENT_TYPE_LABELS[event.type]}: ${event.title} (${formatTimestamp(event.timestamp)})`}
              >
                <span className="text-xs" style={{ color }}>
                  {icon}
                </span>
                <span className={cn(
                  "text-foreground/70 truncate max-w-[120px]",
                  isIssue && "text-orange-300",
                  isError && "text-red-300"
                )}>
                  {event.title.length > 24 ? event.title.substring(0, 24) + "..." : event.title}
                </span>
              </motion.button>
            );
          })}
        </div>
      </div>
      <div
        className="absolute inset-y-0 border-r border-border/8"
        style={{
          left: sidebarWidth + currentTime * scale,
          opacity: currentTime > 0 ? 1 : 0,
        }}
      />
    </div>
  );
}
