import type { RefObject, WheelEvent } from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import type {
  TimelineClip,
  TimelineEffect,
  TimelineState,
  TimelineTransition,
} from "@/lib/timelineState";
import {
  ANNOTATION_TRACK_ID,
  CAMERA_TRACK_ID,
  LASER_TRACK_ID,
  SCREEN_TRACK_ID,
} from "@/lib/timelineState";

export const BASE_SCALE = 60;
export const RULER_HEIGHT = 24;
export const TIMELINE_PAD = 8;
export const TIMELINE_COLUMN_GAP = 4;
// Match the editor's 136px track header rail while keeping the timeline canvas
// and horizontal scroll geometry in sync.
export const SIDEBAR_WIDTH = 136;
export const SNAP_STEPS = [0.1, 0.25, 0.5, 1, 2, 5];

export const TRACK_LAYOUT: Record<string, number> = {
  zoom: 30,
  video: 56,
  audio: 36,
  effects: 30,
  captions: 30,
  presentation: 30,
  layouts: 40,
};

export type SnapMode = "off" | "seconds" | "frames";

export interface VirtualViewport {
  left: number;
  width: number;
}

export interface LaneModel {
  id: string;
  type: "zoom" | "layouts" | "video" | "audio" | "effects" | "captions" | "presentation";
  clips: TimelineClip[];
  height: number;
  badge: string;
  label: string;
  emptyLabel?: string;
}

/**
 * Selection identity for a timeline clip: clip id plus owning lane kind.
 * Each clip renders in exactly one lane today, but this guards against a
 * future lane mirroring another's clips with shared ids — an id alone could
 * not tell which instance the user clicked.
 */
export interface SelectedClipRef {
  id: string;
  type: LaneModel["type"];
}

/**
 * True only when BOTH the clip id and the owning lane kind match the current
 * selection. This keeps a click on the audio instance from highlighting the
 * video instance (and vice versa).
 */
export function isClipSelectedInLane(
  selection: SelectedClipRef | null | undefined,
  clipId: string,
  laneType: LaneModel["type"]
): boolean {
  return selection != null && selection.id === clipId &&
    (selection.type === laneType || (selection.type === "presentation" && laneType === "effects"));
}

/** Map a state clip type onto the lane kind that owns interactive edits. */
export function getLaneTypeForClipType(clipType: TimelineClip["type"]): LaneModel["type"] {
  switch (clipType) {
    case "video":
      return "video";
    case "presentation":
      return "presentation";
    default:
      return "effects";
  }
}

function getTrackLabel(type: string, clipLabel?: string): string {
  switch (type) {
    case "zoom":
      return "Zoom";
    case "video":
      return "Video";
    case "audio":
      return "Audio";
    case "effects":
      return "Graphics";
    case "captions":
      return "Captions";
    case "layouts":
      return "Layout";
    case "presentation":
      return clipLabel || "Object";
    default:
      return type;
  }
}

function getTrackBadge(type: string): string {
  switch (type) {
    case "zoom":
      return "Z";
    case "video":
      return "V1";
    case "audio":
      return "A1";
    case "effects":
      return "MG";
    case "captions":
      return "CC";
    case "layouts":
      return "LY";
    case "presentation":
      return "MG";
    default:
      return "?";
  }
}

export function buildTimelineLanes(state: TimelineState): LaneModel[] {
  const lanes: LaneModel[] = [{
    id: "zoom",
    type: "zoom",
    clips: [],
    height: TRACK_LAYOUT.zoom,
    badge: getTrackBadge("zoom"),
    label: getTrackLabel("zoom"),
    emptyLabel: "No zooms",
  }];

  // Camera layouts only mean something when there is a camera.
  if (state.clips.some((c) => c.trackId === CAMERA_TRACK_ID)) {
    lanes.push({
      id: "layouts",
      type: "layouts",
      clips: [],
      height: TRACK_LAYOUT.layouts,
      badge: getTrackBadge("layouts"),
      label: getTrackLabel("layouts"),
      emptyLabel: "Camera overlay",
    });
  }

  const videoClips = state.clips.filter((c) =>
    [SCREEN_TRACK_ID, CAMERA_TRACK_ID, LASER_TRACK_ID, ANNOTATION_TRACK_ID].includes(c.trackId)
  );
  lanes.push({
    id: "video",
    type: "video",
    clips: videoClips,
    height: TRACK_LAYOUT.video,
    badge: getTrackBadge("video"),
    label: getTrackLabel("video"),
    emptyLabel: "Add a recording",
  });

  lanes.push({
    id: "audio",
    type: "audio",
    // The audio row renders the recording's single waveform, not per-track
    // clips. Feeding SCREEN_TRACK_ID here duplicated the Screen Clip into
    // this lane: it rendered twice, and dragging/deleting the audio-row copy
    // silently mutated the real video clip. Interactive clips live on media
    // rows only.
    clips: [],
    height: TRACK_LAYOUT.audio,
    badge: getTrackBadge("audio"),
    label: getTrackLabel("audio"),
  });

  // Keep the edit surface stable even when optional media is empty. Empty
  // lanes are useful drop targets and prevent the track stack from changing
  // shape as captions or motion graphics are added during an edit.
  const presentationClips = state.clips.filter((c) => c.type === "presentation");
  lanes.push({
    id: "effects",
    type: "effects",
    clips: presentationClips,
    height: TRACK_LAYOUT.effects,
    badge: getTrackBadge("effects"),
    label: getTrackLabel("effects"),
    emptyLabel: "No effects",
  });

  lanes.push({
    id: "captions",
    type: "captions",
    clips: [],
    height: TRACK_LAYOUT.captions,
    badge: getTrackBadge("captions"),
    label: getTrackLabel("captions"),
    emptyLabel: "No captions",
  });

  return lanes;
}

export function buildDerivedTransitions(state: TimelineState): TimelineTransition[] {
  return state.transitions ?? [];
}

export interface DerivedEffect {
  id: string;
  trackId: string;
  start: number;
  type: string;
  label: string;
}

export function buildDerivedEffects(state: TimelineState): DerivedEffect[] {
  const result: DerivedEffect[] = [];
  if (state.effects) {
    for (const effect of state.effects) {
      result.push({
        id: effect.id,
        trackId: effect.trackId,
        start: effect.start,
        type: effect.type,
        label: effect.label,
      });
    }
  }
  return result;
}

export function useTimelineViewport(scrollRef: RefObject<HTMLDivElement | null>): {
  viewport: VirtualViewport;
  syncViewport: () => void;
} {
  const [viewport, setViewport] = useState<VirtualViewport>({ left: 0, width: 0 });
  const viewportRef = useRef(viewport);
  viewportRef.current = viewport;

  const syncViewport = useCallback(() => {
    const node = scrollRef.current;
    if (!node) return;
    const next = { left: node.scrollLeft, width: node.clientWidth };
    if (viewportRef.current.left !== next.left || viewportRef.current.width !== next.width) {
      setViewport(next);
    }
  }, [scrollRef]);

  useEffect(() => {
    syncViewport();
  });

  useEffect(() => {
    const node = scrollRef.current;
    if (!node) return;
    const onScroll = () => setViewport({ left: node.scrollLeft, width: node.clientWidth });
    const onResize = () => setViewport({ left: node.scrollLeft, width: node.clientWidth });
    node.addEventListener("scroll", onScroll, { passive: true });
    const observer = new ResizeObserver(onResize);
    observer.observe(node);
    return () => {
      node.removeEventListener("scroll", onScroll);
      observer.disconnect();
    };
  }, [scrollRef]);

  return { viewport, syncViewport };
}

export function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

export function snapTime(time: number, step: number): number {
  if (step <= 0) return time;
  return Math.round(time / step) * step;
}

export function formatFrameTime(time: number, frameRate: number): string {
  if (!Number.isFinite(time)) return "00:00:00";
  const totalFrames = Math.round(time * frameRate);
  const hours = Math.floor(totalFrames / (3600 * frameRate));
  const minutes = Math.floor((totalFrames % (3600 * frameRate)) / (60 * frameRate));
  const seconds = Math.floor((totalFrames % (60 * frameRate)) / frameRate);
  const frames = totalFrames % Math.max(1, Math.round(frameRate));
  if (hours > 0) {
    return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}:${String(frames).padStart(2, "0")}`;
  }
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}:${String(frames).padStart(2, "0")}`;
}

export function formatTimeLabel(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const hours = Math.floor(seconds / 3600);
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  if (hours > 0) {
    return `${hours}:${String(mins % 60).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

export function getMagneticTime(
  rawTime: number,
  threshold: number,
  scale: number,
  snapPoints: number[],
  snapFn: (time: number) => number
): number {
  if (snapPoints.length === 0) return snapFn(rawTime);
  let best = snapFn(rawTime);
  let bestDist = Infinity;
  for (const point of snapPoints) {
    const dist = Math.abs(point * scale - rawTime * scale);
    if (dist < threshold && dist < bestDist) {
      best = point;
      bestDist = dist;
    }
  }
  if (bestDist < threshold) return best;
  return snapFn(rawTime);
}

export function getMajorStep(scale: number, frameRate: number): number {
  const rawStep = 80 / Math.max(1, scale);
  const steps = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600];
  for (const step of steps) {
    if (step >= rawStep) return step;
  }
  return 3600;
}

export function getReferenceRulerStep(scale: number, _duration: number): number {
  const steps = [0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600];
  return steps.find((step) => step * Math.max(0, scale) >= 60) ?? steps[steps.length - 1];
}

export function getMinorDivisions(majorStep: number, _scale: number, _frameRate: number): number {
  return majorStep <= 0.1 ? 4 : 5;
}

export function getVisibleClips(
  clips: TimelineClip[],
  viewport: VirtualViewport,
  scale: number
): TimelineClip[] {
  const pad = 240;
  const left = (viewport.left - pad) / scale;
  const right = (viewport.left + viewport.width + pad) / scale;
  return clips.filter((clip) => clip.end >= left && clip.start <= right);
}

export function getVisibleMarkers<T extends { start?: number; time?: number }>(
  items: T[],
  viewport: VirtualViewport,
  scale: number
): T[] {
  const pad = 240;
  const left = (viewport.left - pad) / scale;
  const right = (viewport.left + viewport.width + pad) / scale;
  return items.filter((item) => {
    const pos = (item.start ?? item.time) ?? 0;
    return pos >= left && pos <= right;
  });
}

export function getWheelDelta(event: WheelEvent<HTMLDivElement>): number {
  if (event.deltaMode === WheelEvent.DOM_DELTA_PIXEL) return event.deltaY;
  if (event.deltaMode === WheelEvent.DOM_DELTA_LINE) return event.deltaY * 16;
  return event.deltaY * 48;
}

export function makeKeyframeId(prefix: string, time: number): string {
  return `${prefix}-${Math.round((Number(time) || 0) * 1000)}`;
}
