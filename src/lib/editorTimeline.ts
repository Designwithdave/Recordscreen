import type { CameraKeyframe } from "./cameraKeyframes";
import type { ZoomEasing, ZoomKeyframe } from "./zoomKeyframes";

export type TimelineTrackType = "video" | "camera" | "overlay";
export type TimelineKeyframeKind = "zoom" | "camera";

export interface TimelineKeyframe {
  id: string;
  kind: TimelineKeyframeKind;
  time: number;
  zoom?: number;
  x?: number;
  y?: number;
  scale?: number;
  visible?: boolean;
  duration?: number;
  easing?: ZoomEasing;
  source?: ZoomKeyframe["source"];
  label?: string;
}

export interface TimelineClip {
  id: string;
  trackId: string;
  type: TimelineTrackType;
  label: string;
  start: number;
  end: number;
  src?: string;
  keyframes: TimelineKeyframe[];
}

export interface TimelineTrack {
  id: string;
  type: TimelineTrackType;
  label: string;
  clipIds: string[];
}

export interface TimelineState {
  currentTime: number;
  duration: number;
  tracks: TimelineTrack[];
  clips: TimelineClip[];
}

export interface TimelineTransform {
  zoom: number;
  x: number;
  y: number;
}

export const SCREEN_TRACK_ID = "screen-track";
export const SCREEN_CLIP_ID = "screen-clip";
export const CAMERA_TRACK_ID = "camera-track";
export const CAMERA_CLIP_ID = "camera-clip";

const MIN_DURATION = 1;
const MIN_CLIP_LENGTH = 0.05;
const KEYFRAME_TOLERANCE = 0.05;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function toFiniteNumber(value: number, fallback: number): number {
  return Number.isFinite(value) ? value : fallback;
}

function normalizeDuration(duration: number, keyframes: TimelineKeyframe[]): number {
  const maxKeyframeTime = keyframes.reduce((maxTime, keyframe) => {
    return Math.max(maxTime, toFiniteNumber(keyframe.time, 0));
  }, 0);
  return Math.max(MIN_DURATION, toFiniteNumber(duration, 0), maxKeyframeTime);
}

function sortKeyframes(keyframes: TimelineKeyframe[]): TimelineKeyframe[] {
  return [...keyframes].sort((a, b) => a.time - b.time);
}

function createKeyframeId(prefix: TimelineKeyframeKind, time: number): string {
  return `${prefix}-${Math.round(time * 1000)}-${Math.random().toString(36).slice(2, 8)}`;
}

function applyEasing(t: number, easing: ZoomEasing | undefined): number {
  switch (easing) {
    case "easeInOut":
      return t * t * (3 - 2 * t);
    case "easeOut":
      return 1 - (1 - t) * (1 - t);
    case "easeIn":
      return t * t;
    case "linear":
    default:
      return t;
  }
}

function withStableIds(
  nextKeyframes: TimelineKeyframe[],
  previousKeyframes: TimelineKeyframe[],
): TimelineKeyframe[] {
  const unused = [...previousKeyframes];

  return sortKeyframes(nextKeyframes).map((keyframe) => {
    const matchIndex = unused.findIndex((candidate) => {
      return (
        candidate.kind === keyframe.kind &&
        Math.abs(candidate.time - keyframe.time) <= KEYFRAME_TOLERANCE
      );
    });

    if (matchIndex === -1) {
      return {
        ...keyframe,
        id: keyframe.id || createKeyframeId(keyframe.kind, keyframe.time),
      };
    }

    const [match] = unused.splice(matchIndex, 1);
    return {
      ...keyframe,
      id: match.id,
    };
  });
}

function normalizeClip(clip: TimelineClip, duration: number): TimelineClip {
  const safeDuration = Math.max(MIN_DURATION, duration);
  const start = clamp(toFiniteNumber(clip.start, 0), 0, safeDuration);
  const end = clamp(
    Math.max(start + MIN_CLIP_LENGTH, toFiniteNumber(clip.end, safeDuration)),
    0,
    safeDuration,
  );

  return {
    ...clip,
    start,
    end,
    keyframes: sortKeyframes(
      clip.keyframes.map((keyframe) => ({
        ...keyframe,
        id: keyframe.id || createKeyframeId(keyframe.kind, keyframe.time),
        time: clamp(toFiniteNumber(keyframe.time, start), start, end),
      })),
    ),
  };
}

function getTrackOrder(type: TimelineTrackType): number {
  switch (type) {
    case "video":
      return 0;
    case "camera":
      return 1;
    case "overlay":
    default:
      return 2;
  }
}

export function buildZoomTimelineKeyframes(
  keyframes: ZoomKeyframe[],
  previousKeyframes: TimelineKeyframe[] = [],
): TimelineKeyframe[] {
  return withStableIds(
    keyframes.map((keyframe) => ({
      id: "",
      kind: "zoom",
      time: toFiniteNumber(keyframe.time, 0),
      zoom: toFiniteNumber(keyframe.scale, 1),
      x: toFiniteNumber(keyframe.originX, 50),
      y: toFiniteNumber(keyframe.originY, 50),
      scale: toFiniteNumber(keyframe.scale, 1),
      duration: toFiniteNumber(keyframe.duration, 0),
      easing: keyframe.easing,
      source: keyframe.source,
      label: keyframe.label,
    })),
    previousKeyframes,
  );
}

export function buildCameraTimelineKeyframes(
  keyframes: CameraKeyframe[],
  previousKeyframes: TimelineKeyframe[] = [],
): TimelineKeyframe[] {
  return withStableIds(
    keyframes.map((keyframe) => ({
      id: "",
      kind: "camera",
      time: toFiniteNumber(keyframe.time, 0),
      x: toFiniteNumber(keyframe.x, 0),
      y: toFiniteNumber(keyframe.y, 0),
      scale: toFiniteNumber(keyframe.scale, 1),
      visible: keyframe.visible,
    })),
    previousKeyframes,
  );
}

export function toZoomKeyframes(keyframes: TimelineKeyframe[]): ZoomKeyframe[] {
  return sortKeyframes(keyframes)
    .filter((keyframe) => keyframe.kind === "zoom")
    .map((keyframe) => ({
      time: toFiniteNumber(keyframe.time, 0),
      originX: toFiniteNumber(keyframe.x, 50),
      originY: toFiniteNumber(keyframe.y, 50),
      scale: toFiniteNumber(keyframe.zoom ?? keyframe.scale, 1),
      duration: toFiniteNumber(keyframe.duration, 0),
      easing: keyframe.easing ?? "linear",
      source: keyframe.source ?? "manual",
      label: keyframe.label,
    })) as ZoomKeyframe[];
}

export function toCameraKeyframes(keyframes: TimelineKeyframe[]): CameraKeyframe[] {
  return sortKeyframes(keyframes)
    .filter((keyframe) => keyframe.kind === "camera")
    .map((keyframe) => ({
      time: toFiniteNumber(keyframe.time, 0),
      x: toFiniteNumber(keyframe.x, 0),
      y: toFiniteNumber(keyframe.y, 0),
      scale: toFiniteNumber(keyframe.scale, 1),
      visible: keyframe.visible ?? true,
    }));
}

export function getTimelineClip(state: TimelineState, clipId: string): TimelineClip | undefined {
  return state.clips.find((clip) => clip.id === clipId);
}

export function createTimelineState(params: {
  duration?: number;
  currentTime?: number;
  screenSrc?: string;
  cameraSrc?: string;
  zoomKeyframes?: ZoomKeyframe[];
  cameraKeyframes?: CameraKeyframe[];
}): TimelineState {
  const screenKeyframes = buildZoomTimelineKeyframes(params.zoomKeyframes ?? []);
  const cameraKeyframes = buildCameraTimelineKeyframes(params.cameraKeyframes ?? []);
  const duration = normalizeDuration(
    params.duration ?? 0,
    [...screenKeyframes, ...cameraKeyframes],
  );

  const tracks: TimelineTrack[] = [];
  const clips: TimelineClip[] = [];

  tracks.push({
    id: SCREEN_TRACK_ID,
    type: "video",
    label: "Screen",
    clipIds: [SCREEN_CLIP_ID],
  });
  clips.push(
    normalizeClip(
      {
        id: SCREEN_CLIP_ID,
        trackId: SCREEN_TRACK_ID,
        type: "video",
        label: "Screen Clip",
        start: 0,
        end: duration,
        src: params.screenSrc,
        keyframes: screenKeyframes,
      },
      duration,
    ),
  );

  if (params.cameraSrc || cameraKeyframes.length > 0) {
    tracks.push({
      id: CAMERA_TRACK_ID,
      type: "camera",
      label: "Camera",
      clipIds: [CAMERA_CLIP_ID],
    });
    clips.push(
      normalizeClip(
        {
          id: CAMERA_CLIP_ID,
          trackId: CAMERA_TRACK_ID,
          type: "camera",
          label: "Camera Clip",
          start: 0,
          end: duration,
          src: params.cameraSrc,
          keyframes: cameraKeyframes,
        },
        duration,
      ),
    );
  }

  return {
    currentTime: clamp(toFiniteNumber(params.currentTime ?? 0, 0), 0, duration),
    duration,
    tracks,
    clips,
  };
}

export function setTimelineCurrentTime(state: TimelineState, time: number): TimelineState {
  const nextTime = clamp(toFiniteNumber(time, state.currentTime), 0, state.duration);
  if (nextTime === state.currentTime) {
    return state;
  }

  return {
    ...state,
    currentTime: nextTime,
  };
}

export function setTimelineDuration(state: TimelineState, duration: number): TimelineState {
  const nextDuration = normalizeDuration(duration, state.clips.flatMap((clip) => clip.keyframes));
  if (nextDuration === state.duration) {
    return state;
  }

  return {
    ...state,
    duration: nextDuration,
    currentTime: clamp(state.currentTime, 0, nextDuration),
    clips: state.clips.map((clip) => normalizeClip(clip, nextDuration)),
  };
}

export function upsertTimelineClip(state: TimelineState, clip: TimelineClip): TimelineState {
  const normalizedClip = normalizeClip(clip, state.duration);
  const existingClip = getTimelineClip(state, clip.id);
  const existingTrack = state.tracks.find((track) => track.id === clip.trackId);

  const nextClips = existingClip
    ? state.clips.map((current) => (current.id === clip.id ? normalizedClip : current))
    : [...state.clips, normalizedClip];

  const nextTracks = existingTrack
    ? state.tracks.map((track) =>
        track.id === clip.trackId
          ? {
              ...track,
              label: clip.label,
              type: clip.type,
              clipIds: track.clipIds.includes(clip.id) ? track.clipIds : [...track.clipIds, clip.id],
            }
          : track,
      )
    : [
        ...state.tracks,
        {
          id: clip.trackId,
          type: clip.type,
          label: clip.label,
          clipIds: [clip.id],
        },
      ];

  return {
    ...state,
    tracks: [...nextTracks].sort((a, b) => getTrackOrder(a.type) - getTrackOrder(b.type)),
    clips: nextClips,
  };
}

export function removeTimelineClip(
  state: TimelineState,
  trackId: string,
  clipId: string,
): TimelineState {
  const nextClips = state.clips.filter((clip) => clip.id !== clipId);
  const nextTracks = state.tracks
    .map((track) => {
      if (track.id !== trackId) {
        return track;
      }

      return {
        ...track,
        clipIds: track.clipIds.filter((id) => id !== clipId),
      };
    })
    .filter((track) => track.clipIds.length > 0);

  if (nextClips.length === state.clips.length && nextTracks.length === state.tracks.length) {
    return state;
  }

  return {
    ...state,
    tracks: nextTracks,
    clips: nextClips,
  };
}

export function updateTimelineClip(
  state: TimelineState,
  clipId: string,
  patch: Partial<TimelineClip>,
): TimelineState {
  const currentClip = getTimelineClip(state, clipId);
  if (!currentClip) {
    return state;
  }

  const nextClip = normalizeClip(
    {
      ...currentClip,
      ...patch,
      keyframes: patch.keyframes ?? currentClip.keyframes,
    },
    state.duration,
  );

  return {
    ...state,
    clips: state.clips.map((clip) => (clip.id === clipId ? nextClip : clip)),
  };
}

export function setTimelineClipKeyframes(
  state: TimelineState,
  clipId: string,
  keyframes: TimelineKeyframe[],
): TimelineState {
  return updateTimelineClip(state, clipId, { keyframes });
}

export function addTimelineKeyframe(
  state: TimelineState,
  clipId: string,
  keyframe: Omit<TimelineKeyframe, "id">,
): TimelineState {
  const clip = getTimelineClip(state, clipId);
  if (!clip) {
    return state;
  }

  const nextKeyframe: TimelineKeyframe = {
    ...keyframe,
    id: createKeyframeId(keyframe.kind, keyframe.time),
  };

  return setTimelineClipKeyframes(state, clipId, [...clip.keyframes, nextKeyframe]);
}

export function moveTimelineKeyframe(
  state: TimelineState,
  clipId: string,
  keyframeId: string,
  time: number,
): TimelineState {
  const clip = getTimelineClip(state, clipId);
  if (!clip) {
    return state;
  }

  return setTimelineClipKeyframes(
    state,
    clipId,
    clip.keyframes.map((keyframe) =>
      keyframe.id === keyframeId
        ? {
            ...keyframe,
            time,
          }
        : keyframe,
    ),
  );
}

export function selectZoomKeyframes(state: TimelineState): ZoomKeyframe[] {
  const clip = getTimelineClip(state, SCREEN_CLIP_ID);
  return clip ? toZoomKeyframes(clip.keyframes) : [];
}

export function selectCameraKeyframes(state: TimelineState): CameraKeyframe[] {
  const clip = getTimelineClip(state, CAMERA_CLIP_ID);
  return clip ? toCameraKeyframes(clip.keyframes) : [];
}

export function evaluateTimelineTransform(
  keyframes: TimelineKeyframe[],
  time: number,
): TimelineTransform {
  const zoomKeyframes = sortKeyframes(keyframes).filter((keyframe) => keyframe.kind === "zoom");
  if (zoomKeyframes.length === 0) {
    return { zoom: 1, x: 50, y: 50 };
  }

  if (zoomKeyframes.length === 1) {
    return {
      zoom: toFiniteNumber(zoomKeyframes[0].zoom ?? zoomKeyframes[0].scale, 1),
      x: toFiniteNumber(zoomKeyframes[0].x, 50),
      y: toFiniteNumber(zoomKeyframes[0].y, 50),
    };
  }

  if (time <= zoomKeyframes[0].time) {
    return {
      zoom: toFiniteNumber(zoomKeyframes[0].zoom ?? zoomKeyframes[0].scale, 1),
      x: toFiniteNumber(zoomKeyframes[0].x, 50),
      y: toFiniteNumber(zoomKeyframes[0].y, 50),
    };
  }

  if (time >= zoomKeyframes[zoomKeyframes.length - 1].time) {
    const last = zoomKeyframes[zoomKeyframes.length - 1];
    return {
      zoom: toFiniteNumber(last.zoom ?? last.scale, 1),
      x: toFiniteNumber(last.x, 50),
      y: toFiniteNumber(last.y, 50),
    };
  }

  let before = zoomKeyframes[0];
  let after = zoomKeyframes[1];

  for (let index = 0; index < zoomKeyframes.length - 1; index += 1) {
    const current = zoomKeyframes[index];
    const next = zoomKeyframes[index + 1];
    if (time >= current.time && time <= next.time) {
      before = current;
      after = next;
      break;
    }
  }

  const span = after.time - before.time;
  if (span <= 0) {
    return {
      zoom: toFiniteNumber(after.zoom ?? after.scale, 1),
      x: toFiniteNumber(after.x, 50),
      y: toFiniteNumber(after.y, 50),
    };
  }

  const t = clamp((time - before.time) / span, 0, 1);
  const eased = applyEasing(t, after.easing);
  const beforeZoom = toFiniteNumber(before.zoom ?? before.scale, 1);
  const afterZoom = toFiniteNumber(after.zoom ?? after.scale, 1);
  const beforeX = toFiniteNumber(before.x, 50);
  const afterX = toFiniteNumber(after.x, 50);
  const beforeY = toFiniteNumber(before.y, 50);
  const afterY = toFiniteNumber(after.y, 50);

  return {
    zoom: beforeZoom + (afterZoom - beforeZoom) * eased,
    x: beforeX + (afterX - beforeX) * eased,
    y: beforeY + (afterY - beforeY) * eased,
  };
}

export function getTransformAtTime(state: TimelineState, time: number): TimelineTransform {
  const clip = getTimelineClip(state, SCREEN_CLIP_ID);
  return evaluateTimelineTransform(clip?.keyframes ?? [], time);
}
