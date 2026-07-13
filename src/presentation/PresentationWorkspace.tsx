import React, { useRef, useState, useCallback, useEffect, useMemo } from "react";
import { PresentationCanvas } from "./canvas/PresentationCanvas";
import { PresentationToolbar } from "./components/PresentationToolbar";
import { InspectorPanel } from "./inspector/InspectorPanel";
import { usePresentationStore } from "./store";
import { PRESENTATION_TRACK_ID, PRESENTATION_TRACK_TYPE } from "./types";
import type { TimelineState, TimelineClip, TimelineTrack } from "@/lib/timelineState";
import { cn } from "@/lib/utils";

interface PresentationWorkspaceProps {
  videoWidth: number;
  videoHeight: number;
  currentTime: number;
  duration: number;
  isPlaying: boolean;
  timeline: TimelineState;
  onTimelineChange: (timeline: TimelineState) => void;
  className?: string;
}

export const PresentationWorkspace: React.FC<PresentationWorkspaceProps> = ({
  videoWidth,
  videoHeight,
  currentTime,
  duration,
  isPlaying,
  timeline,
  onTimelineChange,
  className,
}) => {
  const objects = usePresentationStore((s) => s.objects);

  // Ensure presentation track exists in timeline
  useEffect(() => {
    const hasTrack = timeline.tracks.some(
      (t) => t.id === PRESENTATION_TRACK_ID
    );
    if (!hasTrack) {
      onTimelineChange({
        ...timeline,
        tracks: [
          ...timeline.tracks,
          {
            id: PRESENTATION_TRACK_ID,
            type: PRESENTATION_TRACK_TYPE as TimelineTrack["type"],
            label: "Presentation",
          },
        ],
      });
    }
  }, []);

  // Sync presentation objects as timeline clips
  useEffect(() => {
    const existingClips = timeline.clips.filter(
      (c) => c.trackId === PRESENTATION_TRACK_ID
    );
    const existingIds = new Set(existingClips.map((c) => c.id));
    const objectIds = new Set(objects.map((o) => o.id));

    const clipsToAdd: TimelineClip[] = [];
    const clipsToRemove = existingClips
      .filter((c) => !objectIds.has(c.id))
      .map((c) => c.id);

    for (const obj of objects) {
      if (!existingIds.has(obj.id)) {
        clipsToAdd.push({
          id: obj.id,
          trackId: PRESENTATION_TRACK_ID,
          type: PRESENTATION_TRACK_TYPE as TimelineClip["type"],
          label: obj.name || obj.type,
          start: obj.startTime,
          end: obj.endTime,
          keyframes: [],
        });
      } else {
        const existing = existingClips.find((c) => c.id === obj.id);
        if (
          existing &&
          (Math.abs(existing.start - obj.startTime) > 0.001 ||
            Math.abs(existing.end - obj.endTime) > 0.001)
        ) {
          clipsToAdd.push({
            ...existing,
            start: obj.startTime,
            end: obj.endTime,
            label: obj.name || obj.type,
          });
        }
      }
    }

    if (clipsToAdd.length > 0 || clipsToRemove.length > 0) {
      let newClips = [...timeline.clips];

      if (clipsToRemove.length > 0) {
        const removeSet = new Set(clipsToRemove);
        newClips = newClips.filter((c) => !removeSet.has(c.id));
      }

      if (clipsToAdd.length > 0) {
        const addIds = new Set(clipsToAdd.map((c) => c.id));
        newClips = newClips.filter((c) => !addIds.has(c.id));
        newClips.push(...clipsToAdd);
      }

      onTimelineChange({
        ...timeline,
        clips: newClips,
      });
    }
  }, [objects]);

  return (
    <div className={cn("flex flex-col h-full", className)}>
      <PresentationToolbar />
      <div className="flex-1 flex min-h-0">
        <div className="flex-1 relative bg-neutral-900/30 rounded-lg overflow-hidden m-2">
          <PresentationCanvas
            width={videoWidth}
            height={videoHeight}
            currentTime={currentTime}
            isPlaying={isPlaying}
          />
        </div>
        <div className="w-64 border-l bg-background/50 overflow-y-auto">
          <InspectorPanel />
        </div>
      </div>
    </div>
  );
};

export function getPresentationTrackClips(
  timeline: TimelineState
): TimelineClip[] {
  return timeline.clips.filter((c) => c.trackId === PRESENTATION_TRACK_ID);
}

export function syncPresentationTimeRange(
  clipId: string,
  startTime: number,
  endTime: number
) {
  const store = usePresentationStore.getState();
  store.updateObject(clipId, { startTime, endTime });
}
