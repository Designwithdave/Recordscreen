import type { CameraKeyframe } from "./cameraKeyframes";
import {
  evaluateZoomAtTime,
  type ZoomEasing,
  type ZoomKeyframe,
} from "./zoomKeyframes";

export const SCREEN_TRACK_ID = "screen-track";
export const SCREEN_CLIP_ID = "screen-clip";
export const CAMERA_TRACK_ID = "camera-track";
export const CAMERA_CLIP_ID = "camera-clip";
export const ANNOTATION_TRACK_ID = "annotation-track";
export const ANNOTATION_CLIP_ID = "annotation-clip";
export const LASER_TRACK_ID = "laser-track";
export const LASER_CLIP_ID = "laser-clip";

export type TimelineTrackType = "video" | "camera" | "overlay" | "annotation" | "laser" | "presentation";
export type TimelineKeyframeType = "zoom" | "camera" | "annotation" | "laser";
export type TimelineMarkerType = "chapter" | "caption" | "effect" | "source-change";

export type SourceSegment = {
  sourceName: string;
  sourceId: string;
  startTime: number;
  endTime: number;
};
export type TimelineEffectType = "transition" | "zoom" | "camera" | "annotation" | "laser";

export type TimelineKeyframe = {
  id: string;
  time: number;
  type: TimelineKeyframeType;
  zoom?: number;
  x?: number;
  y?: number;
  scale?: number;
  duration?: number;
  easing?: ZoomEasing;
  source?: ZoomKeyframe["source"];
  label?: string;
  visible?: boolean;
};

export type TimelineMarker = {
  id: string;
  time: number;
  label: string;
  color?: string;
  type: TimelineMarkerType;
};

export type TimelineTransition = {
  id: string;
  trackId: string;
  clipIds: [string, string];
  start: number;
  end: number;
  duration: number;
  label: string;
};

export type TimelineEffect = {
  id: string;
  trackId: string;
  clipId?: string;
  start: number;
  end: number;
  type: TimelineEffectType;
  label: string;
};

export type TimelineClip = {
  id: string;
  trackId: string;
  type: TimelineTrackType;
  label: string;
  start: number;
  end: number;
  src?: string;
  keyframes: TimelineKeyframe[];
};

export type TimelineTrack = {
  id: string;
  type: TimelineTrackType;
  label: string;
};

export type TimelineState = {
  currentTime: number;
  duration: number;
  tracks: TimelineTrack[];
  clips: TimelineClip[];
  markers?: TimelineMarker[];
  transitions?: TimelineTransition[];
  effects?: TimelineEffect[];
};

export type TransformAtTime = {
  zoom: number;
  x: number;
  y: number;
  scale: number;
};

type EditorTimelineArgs = {
  currentTime: number;
  duration: number;
  recordedVideoUrl?: string | null;
  cameraVideoUrl?: string | null;
  zoomKeyframes?: ZoomKeyframe[];
  cameraKeyframes?: CameraKeyframe[];
  sourceSegments?: SourceSegment[];
  trimStartTime?: number;
  trimEndTime?: number;
  cameraClipStartTime?: number;
  cameraClipEndTime?: number;
};

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function normalizeDuration(value: number, fallback = 1): number {
  const safeValue = Number(value);
  return Number.isFinite(safeValue) && safeValue > 0 ? safeValue : fallback;
}

function makeKeyframeId(prefix: string, time: number, index: number): string {
  return `${prefix}-${index}-${Math.round((Number(time) || 0) * 1000)}`;
}

function sortTimelineKeyframes(keyframes: TimelineKeyframe[]): TimelineKeyframe[] {
  return [...keyframes].sort((a, b) => a.time - b.time);
}

function sanitizeClip(clip: TimelineClip, duration: number): TimelineClip {
  const safeStart = clamp(clip.start, 0, duration);
  const safeEnd = clamp(
    clip.end,
    Math.min(duration, safeStart + 0.05),
    duration
  );

  return {
    ...clip,
    start: safeStart,
    end: safeEnd,
    keyframes: sortTimelineKeyframes(clip.keyframes).map((keyframe) => ({
      ...keyframe,
      time: clamp(keyframe.time, safeStart, safeEnd),
    })),
  };
}

export function zoomKeyframesToTimelineKeyframes(
  keyframes: ZoomKeyframe[]
): TimelineKeyframe[] {
  return sortTimelineKeyframes(
    keyframes.map((keyframe, index) => ({
      id: makeKeyframeId("zoom", keyframe.time, index),
      time: keyframe.time,
      type: "zoom" as const,
      zoom: keyframe.scale,
      x: keyframe.originX,
      y: keyframe.originY,
      scale: keyframe.scale,
      duration: keyframe.duration,
      easing: keyframe.easing,
      source: keyframe.source,
      label: keyframe.label,
    }))
  );
}

export function timelineKeyframesToZoomKeyframes(
  keyframes: TimelineKeyframe[]
): ZoomKeyframe[] {
  return sortTimelineKeyframes(
    keyframes.filter((keyframe) => keyframe.type === "zoom")
  ).map((keyframe) => ({
    time: keyframe.time,
    originX: keyframe.x ?? 50,
    originY: keyframe.y ?? 50,
    scale: keyframe.zoom ?? keyframe.scale ?? 1,
    duration: keyframe.duration ?? 0.4,
    easing: keyframe.easing ?? "easeInOut",
    source: keyframe.source ?? "follow",
    label: keyframe.label,
  }));
}

export function cameraKeyframesToTimelineKeyframes(
  keyframes: CameraKeyframe[]
): TimelineKeyframe[] {
  return sortTimelineKeyframes(
    keyframes.map((keyframe, index) => ({
      id: makeKeyframeId("camera", keyframe.time, index),
      time: keyframe.time,
      type: "camera" as const,
      x: keyframe.x,
      y: keyframe.y,
      scale: keyframe.scale,
      visible: keyframe.visible,
      label: "Camera",
    }))
  );
}

export function timelineKeyframesToCameraKeyframes(
  keyframes: TimelineKeyframe[]
): CameraKeyframe[] {
  return sortTimelineKeyframes(
    keyframes.filter((keyframe) => keyframe.type === "camera")
  ).map((keyframe) => ({
    time: keyframe.time,
    x: keyframe.x ?? 0,
    y: keyframe.y ?? 0,
    scale: keyframe.scale ?? 1,
    visible: keyframe.visible ?? true,
  }));
}

export function sanitizeTimelineState(state: TimelineState): TimelineState {
  const safeDuration = normalizeDuration(state.duration);

  return {
    ...state,
    currentTime: clamp(state.currentTime, 0, safeDuration),
    duration: safeDuration,
    clips: state.clips.map((clip) => sanitizeClip(clip, safeDuration)),
    markers: (state.markers ?? [])
      .map((marker) => ({
        ...marker,
        time: clamp(marker.time, 0, safeDuration),
      }))
      .sort((a, b) => a.time - b.time),
    transitions: (state.transitions ?? [])
      .map((transition) => {
        const safeStart = clamp(transition.start, 0, safeDuration);
        const safeEnd = clamp(transition.end, safeStart, safeDuration);
        return {
          ...transition,
          start: safeStart,
          end: safeEnd,
          duration: Math.max(0, safeEnd - safeStart),
        };
      })
      .sort((a, b) => a.start - b.start),
    effects: (state.effects ?? [])
      .map((effect) => ({
        ...effect,
        start: clamp(effect.start, 0, safeDuration),
        end: clamp(effect.end, 0, safeDuration),
      }))
      .sort((a, b) => a.start - b.start),
  };
}

export function buildEditorTimelineState({
  currentTime,
  duration,
  recordedVideoUrl,
  cameraVideoUrl,
  zoomKeyframes = [],
  cameraKeyframes = [],
  sourceSegments = [],
  trimStartTime = 0,
  trimEndTime,
  cameraClipStartTime = 0,
  cameraClipEndTime,
}: EditorTimelineArgs): TimelineState {
  const maxZoomTime = Math.max(
    0,
    ...zoomKeyframes.map((keyframe) =>
      Number.isFinite(keyframe.time) ? keyframe.time : 0
    )
  );
  const maxCameraTime = Math.max(
    0,
    ...cameraKeyframes.map((keyframe) =>
      Number.isFinite(keyframe.time) ? keyframe.time : 0
    )
  );
  const safeDuration = Math.max(
    1,
    normalizeDuration(duration, 0),
    maxZoomTime,
    maxCameraTime
  );

  const screenStart = clamp(trimStartTime, 0, safeDuration);
  const screenEnd = clamp(
    trimEndTime ?? safeDuration,
    Math.min(safeDuration, screenStart + 0.05),
    safeDuration
  );
  const camStart = clamp(cameraClipStartTime, 0, safeDuration);
  const camEnd = clamp(
    cameraClipEndTime ?? safeDuration,
    Math.min(safeDuration, camStart + 0.05),
    safeDuration
  );

  const tracks: TimelineTrack[] = [
    { id: SCREEN_TRACK_ID, type: "video", label: "Screen" },
  ];
  const clips: TimelineClip[] = [
    {
      id: SCREEN_CLIP_ID,
      trackId: SCREEN_TRACK_ID,
      type: "video",
      label: "Screen Clip",
      start: screenStart,
      end: screenEnd,
      src: recordedVideoUrl ?? undefined,
      keyframes: zoomKeyframesToTimelineKeyframes(zoomKeyframes),
    },
  ];

  if (cameraVideoUrl) {
    tracks.push({ id: CAMERA_TRACK_ID, type: "camera", label: "Camera" });
    clips.push({
      id: CAMERA_CLIP_ID,
      trackId: CAMERA_TRACK_ID,
      type: "camera",
      label: "Camera Clip",
      start: camStart,
      end: camEnd,
      src: cameraVideoUrl,
      keyframes: cameraKeyframesToTimelineKeyframes(cameraKeyframes),
    });
  }

  // Add annotation and laser tracks (always present for the editor)
  tracks.push({ id: ANNOTATION_TRACK_ID, type: "annotation", label: "Annotations" });
  clips.push({
    id: ANNOTATION_CLIP_ID,
    trackId: ANNOTATION_TRACK_ID,
    type: "annotation",
    label: "Annotations",
    start: 0,
    end: safeDuration,
    keyframes: [],
  });
  tracks.push({ id: LASER_TRACK_ID, type: "laser", label: "Laser" });
  clips.push({
    id: LASER_CLIP_ID,
    trackId: LASER_TRACK_ID,
    type: "laser",
    label: "Laser",
    start: 0,
    end: safeDuration,
    keyframes: [],
  });
  // Presentation track for annotation/presentation objects (clips added dynamically)
  tracks.push({ id: "presentation-track", type: "presentation", label: "Presentation" });

  return sanitizeTimelineState({
    currentTime,
    duration: safeDuration,
    tracks,
    clips,
    markers: sourceSegments.map((seg, index) => ({
      id: `source-change-${index}-${Math.round(seg.startTime * 1000)}`,
      time: seg.startTime,
      label: seg.sourceName,
      type: "source-change" as TimelineMarkerType,
      color: "#84cc16",
    })),
    transitions: [],
    effects: [],
  });
}

export function getClipById(
  timeline: TimelineState,
  clipId: string
): TimelineClip | undefined {
  return timeline.clips.find((clip) => clip.id === clipId);
}

export function getTrackClips(
  timeline: TimelineState,
  trackId: string
): TimelineClip[] {
  return timeline.clips.filter((clip) => clip.trackId === trackId);
}

export function updateClip(
  timeline: TimelineState,
  clipId: string,
  patch: Partial<TimelineClip>
): TimelineState {
  return sanitizeTimelineState({
    ...timeline,
    clips: timeline.clips.map((clip) =>
      clip.id === clipId
        ? sanitizeClip(
            {
              ...clip,
              ...patch,
              keyframes: patch.keyframes ?? clip.keyframes,
            },
            timeline.duration
          )
        : clip
    ),
  });
}

export function setTimelineCurrentTime(
  timeline: TimelineState,
  time: number
): TimelineState {
  // Only the playhead moves: keep every clip, marker and effect object as it
  // is, so memoised values derived from them stay put during playback (this
  // runs every animation frame).
  const next = clamp(time, 0, normalizeDuration(timeline.duration));
  if (next === timeline.currentTime) return timeline;
  return { ...timeline, currentTime: next };
}

export function setTimelineDuration(
  timeline: TimelineState,
  duration: number
): TimelineState {
  return sanitizeTimelineState({
    ...timeline,
    duration,
  });
}

export function extractSourceSegments(markers: TimelineMarker[], duration: number): SourceSegment[] {
  const sourceMarkers = markers
    .filter((m) => m.type === "source-change")
    .sort((a, b) => a.time - b.time);

  if (sourceMarkers.length === 0) return [];

  const segments: SourceSegment[] = [];
  for (let i = 0; i < sourceMarkers.length; i++) {
    const marker = sourceMarkers[i];
    const endTime = i < sourceMarkers.length - 1 ? sourceMarkers[i + 1].time : duration;
    segments.push({
      sourceName: marker.label,
      sourceId: marker.id,
      startTime: marker.time,
      endTime,
    });
  }

  return segments;
}

export function getTransformAtTime(
  timeline: TimelineState,
  time: number,
  clipId = SCREEN_CLIP_ID
): TransformAtTime {
  const clip = getClipById(timeline, clipId);
  if (!clip) {
    return { zoom: 1, x: 50, y: 50, scale: 1 };
  }

  const zoomState = evaluateZoomAtTime(
    timelineKeyframesToZoomKeyframes(clip.keyframes),
    time
  );

  return {
    zoom: zoomState.scale,
    x: zoomState.originX,
    y: zoomState.originY,
    scale: zoomState.scale,
  };
}
