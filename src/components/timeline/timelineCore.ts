import { useCallback, useEffect, useMemo, useState } from "react";
import type { RefObject } from "react";
import type {
  TimelineClip,
  TimelineEffect,
  TimelineMarker,
  TimelineState,
  TimelineTransition,
} from "@/lib/timelineState";

export const BASE_SCALE = 100;
export const SIDEBAR_WIDTH = 152;
export const RULER_HEIGHT = 40;
export const SNAP_STEPS = [0.125, 0.25, 0.5, 1, 5] as const;
export const TRACK_LAYOUT = {
  video: 58,
  audio: 46,
  effects: 52,
  captions: 40,
  transitions: 40,
} as const;
export const TIMELINE_OVERSCAN_PX = 320;

export type SnapMode = "off" | "seconds" | "frames";
export type LaneType = "video" | "audio" | "effects" | "captions" | "transitions";

export type LaneModel = {
  id: string;
  type: LaneType;
  label: string;
  badge: string;
  clips: TimelineClip[];
  height: number;
  emptyLabel: string;
};

export type VirtualViewport = {
  left: number;
  top: number;
  width: number;
  height: number;
};

export function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

export function snapTime(time: number, snapStep: number): number {
  if (!Number.isFinite(time)) return 0;
  if (!snapStep || snapStep <= 0) return time;
  return Math.round(time / snapStep) * snapStep;
}

export function formatTimeLabel(seconds: number): string {
  const safeSeconds = Math.max(0, seconds);
  const hours = Math.floor(safeSeconds / 3600);
  const minutes = Math.floor((safeSeconds % 3600) / 60);
  const wholeSeconds = Math.floor(safeSeconds % 60);
  const tenths = Math.floor((safeSeconds % 1) * 10);

  if (hours > 0) {
    return `${hours}:${minutes.toString().padStart(2, "0")}:${wholeSeconds
      .toString()
      .padStart(2, "0")}`;
  }

  if (safeSeconds < 10) {
    return `${minutes}:${wholeSeconds.toString().padStart(2, "0")}.${tenths}`;
  }

  return `${minutes}:${wholeSeconds.toString().padStart(2, "0")}`;
}

export function formatFrameTime(seconds: number, frameRate: number): string {
  const fps = Math.max(1, Math.round(frameRate));
  const safeSeconds = Math.max(0, seconds);
  const totalFrames = Math.round(safeSeconds * fps);
  const frames = totalFrames % fps;
  const totalWholeSeconds = Math.floor(totalFrames / fps);
  const minutes = Math.floor(totalWholeSeconds / 60);
  const secs = totalWholeSeconds % 60;
  return `${minutes}:${secs.toString().padStart(2, "0")}:${frames
    .toString()
    .padStart(2, "0")}`;
}

export function makeKeyframeId(prefix: string, time: number): string {
  return `${prefix}-${Math.round(time * 1000)}-${Math.random()
    .toString(36)
    .slice(2, 7)}`;
}

export function getWheelDelta(event: React.WheelEvent<HTMLDivElement>): number {
  const isTouchpad = Math.abs(event.deltaX) > 0 && Math.abs(event.deltaY) > 0;
  const primaryDelta = Math.abs(event.deltaX) > Math.abs(event.deltaY)
    ? event.deltaX
    : event.deltaY;
  const multiplier = event.shiftKey ? 2.1 : isTouchpad ? 0.9 : 1.1;
  return primaryDelta * multiplier;
}

export function getMajorStep(scale: number, frameRate: number): number {
  const candidates = [1 / Math.max(1, frameRate), 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60];

  for (const candidate of candidates) {
    if (candidate * scale >= 72) return candidate;
  }

  return 60;
}

export function getMinorDivisions(step: number, scale: number, frameRate: number): number {
  if (step <= 1 / Math.max(1, frameRate)) return 1;
  if (step <= 0.25) return 2;
  if (step <= 1 && scale >= 140) return 4;
  if (step <= 5 && scale >= 90) return 5;
  return 2;
}

export function buildTimelineLanes(timeline: TimelineState): LaneModel[] {
  const videoTrack = timeline.tracks.find((track) => track.type === "video") ?? timeline.tracks[0];
  const cameraTrack = timeline.tracks.find((track) => track.type === "camera");
  const overlayTrack = timeline.tracks.find((track) => track.type === "overlay");
  const videoClips = videoTrack
    ? timeline.clips.filter((clip) => clip.trackId === videoTrack.id)
    : [];
  const effectsClips = [
    ...(cameraTrack ? timeline.clips.filter((clip) => clip.trackId === cameraTrack.id) : []),
    ...(overlayTrack ? timeline.clips.filter((clip) => clip.trackId === overlayTrack.id) : []),
  ];

  return [
    {
      id: videoTrack?.id ?? "video-track",
      type: "video",
      label: "Video 1",
      badge: "V1",
      clips: videoClips,
      height: TRACK_LAYOUT.video,
      emptyLabel: "Primary picture lane is empty.",
    },
    {
      id: "audio-track",
      type: "audio",
      label: "Audio 1",
      badge: "A1",
      clips: [],
      height: TRACK_LAYOUT.audio,
      emptyLabel: "Audio lane is empty.",
    },
    {
      id: cameraTrack?.id ?? overlayTrack?.id ?? "effects-track",
      type: "effects",
      label: "Effects",
      badge: "FX",
      clips: effectsClips,
      height: TRACK_LAYOUT.effects,
      emptyLabel: "Effects lane is empty.",
    },
    {
      id: "captions-track",
      type: "captions",
      label: "Captions",
      badge: "CC",
      clips: [],
      height: TRACK_LAYOUT.captions,
      emptyLabel: "Caption lane is empty.",
    },
    {
      id: "transitions-track",
      type: "transitions",
      label: "Transitions",
      badge: "TR",
      clips: [],
      height: TRACK_LAYOUT.transitions,
      emptyLabel: "No transitions.",
    },
  ];
}

export function buildDerivedTransitions(timeline: TimelineState): TimelineTransition[] {
  const explicit = timeline.transitions ?? [];
  if (explicit.length > 0) return explicit;

  const byTrack = new Map<string, TimelineClip[]>();
  for (const clip of timeline.clips) {
    const existing = byTrack.get(clip.trackId) ?? [];
    existing.push(clip);
    byTrack.set(clip.trackId, existing);
  }

  const derived: TimelineTransition[] = [];
  byTrack.forEach((clips, trackId) => {
    const sorted = [...clips].sort((a, b) => a.start - b.start);
    for (let index = 1; index < sorted.length; index += 1) {
      const previous = sorted[index - 1];
      const current = sorted[index];
      const gap = current.start - previous.end;
      if (gap > 0.18) continue;

      const joinTime = (previous.end + current.start) / 2;
      const duration = Math.max(0.08, Math.min(0.4, Math.abs(gap) + 0.12));
      derived.push({
        id: `transition-${trackId}-${previous.id}-${current.id}`,
        trackId,
        clipIds: [previous.id, current.id],
        start: joinTime - duration / 2,
        end: joinTime + duration / 2,
        duration,
        label: "Cross",
      });
    }
  });

  return derived.sort((a, b) => a.start - b.start);
}

export function buildDerivedEffects(timeline: TimelineState): TimelineEffect[] {
  const explicit = timeline.effects ?? [];
  if (explicit.length > 0) return explicit;

  return timeline.clips.flatMap((clip) =>
    clip.keyframes
      .filter((keyframe) => keyframe.type === "zoom" || keyframe.type === "camera")
      .map((keyframe) => ({
        id: `${clip.id}-${keyframe.id}`,
        trackId: clip.trackId,
        clipId: clip.id,
        start: keyframe.time,
        end: keyframe.time + 0.001,
        type: keyframe.type,
        label: keyframe.type === "zoom" ? "Zoom" : "Cam",
      }))
  );
}

export function buildTimelineMarkers(markers: TimelineMarker[]): TimelineMarker[] {
  return [...markers].sort((a, b) => a.time - b.time);
}

export function getVisibleClips(clips: TimelineClip[], viewport: VirtualViewport, scale: number) {
  const visibleLeft = Math.max(0, viewport.left - TIMELINE_OVERSCAN_PX);
  const visibleRight = viewport.left + viewport.width + TIMELINE_OVERSCAN_PX;

  return clips.filter((clip) => {
    const clipLeft = clip.start * scale;
    const clipRight = clip.end * scale;
    return clipRight >= visibleLeft && clipLeft <= visibleRight;
  });
}

export function getVisibleMarkers<T extends { start: number; end: number }>(
  items: T[],
  viewport: VirtualViewport,
  scale: number
) {
  const visibleLeft = Math.max(0, viewport.left - TIMELINE_OVERSCAN_PX);
  const visibleRight = viewport.left + viewport.width + TIMELINE_OVERSCAN_PX;

  return items.filter((item) => item.end * scale >= visibleLeft && item.start * scale <= visibleRight);
}

export function getMagneticTime(
  rawTime: number,
  snapThresholdPx: number,
  scale: number,
  snapPoints: number[],
  fallbackSnap: (time: number) => number
) {
  const fallback = fallbackSnap(rawTime);
  let nearest = fallback;
  let nearestDistance = Math.abs(fallback - rawTime) * scale;

  for (const snapPoint of snapPoints) {
    const distancePx = Math.abs(snapPoint - rawTime) * scale;
    if (distancePx <= snapThresholdPx && distancePx < nearestDistance) {
      nearest = snapPoint;
      nearestDistance = distancePx;
    }
  }

  return nearest;
}

export function useTimelineViewport(scrollRef: RefObject<HTMLDivElement | null>) {
  const [viewport, setViewport] = useState<VirtualViewport>({
    left: 0,
    top: 0,
    width: 1,
    height: 1,
  });

  const syncViewport = useCallback(() => {
    const node = scrollRef.current;
    if (!node) return;

    setViewport((prev) => {
      const next = {
        left: node.scrollLeft,
        top: node.scrollTop,
        width: node.clientWidth,
        height: node.clientHeight,
      };

      if (
        Math.abs(prev.left - next.left) < 0.5 &&
        Math.abs(prev.top - next.top) < 0.5 &&
        Math.abs(prev.width - next.width) < 0.5 &&
        Math.abs(prev.height - next.height) < 0.5
      ) {
        return prev;
      }

      return next;
    });
  }, [scrollRef]);

  useEffect(() => {
    const node = scrollRef.current;
    if (!node) return;

    let rafId = 0;
    const onScroll = () => {
      cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(syncViewport);
    };

    node.addEventListener("scroll", onScroll, { passive: true });
    const observer =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(() => syncViewport());
    observer?.observe(node);

    syncViewport();

    return () => {
      node.removeEventListener("scroll", onScroll);
      observer?.disconnect();
      cancelAnimationFrame(rafId);
    };
  }, [scrollRef, syncViewport]);

  return useMemo(() => ({ viewport, syncViewport }), [syncViewport, viewport]);
}
