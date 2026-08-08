import { clamp } from "@/lib/timeUtils";
import { BASE_CAMERA_SIZE_FRACTION, DEFAULT_CAMERA_KEYFRAME } from "@/lib/cameraKeyframes";
import type { CameraKeyframe } from "@/lib/cameraKeyframes";
import type { ZoomKeyframe } from "@/lib/zoomKeyframes";
import type { TimelineState } from "@/lib/timelineState";

export function detectBestRatio(video: HTMLVideoElement): string {
  const width = video.videoWidth;
  const height = video.videoHeight;

  if (!width || !height) return "16:9";

  const ratio = width / height;

  if (Math.abs(ratio - 1) < 0.1) return "1:1";
  if (ratio < 1) return "9:16";
  if (ratio > 2) return "21:9";

  return "16:9";
}

export function formatTime(s: number): string {
  if (!isFinite(s) || isNaN(s)) return "0:00";
  const m = Math.floor(s / 60);
  const sec = Math.floor(s % 60);
  return `${m}:${sec.toString().padStart(2, "0")}`;
}

export function getFiniteMediaDuration(value: number): number | null {
  return Number.isFinite(value) && value > 0 ? value : null;
}

export function getFiniteDurationHint(value: number | null | undefined): number {
  return Number.isFinite(value) && value > 0 ? value : 0;
}

export function resolveInitialCameraKeyframes(
  initialCameraKeyframes: CameraKeyframe[] | undefined,
  hasCameraSource: boolean
): CameraKeyframe[] {
  if (initialCameraKeyframes && initialCameraKeyframes.length > 0) {
    return initialCameraKeyframes;
  }

  return hasCameraSource ? [{ ...DEFAULT_CAMERA_KEYFRAME, time: 0 }] : [];
}

export function getMaxTime(keyframes: Array<{ time: number }>): number {
  return Math.max(
    0,
    ...keyframes.map((keyframe) =>
      Number.isFinite(keyframe.time) ? keyframe.time : 0
    )
  );
}

export function nearlyEqual(a: number, b: number, epsilon = 0.0001): boolean {
  return Math.abs(a - b) <= epsilon;
}

export function fitSizeWithinBounds(
  aspectRatio: number,
  maxWidth: number,
  maxHeight: number
): { width: number; height: number } {
  if (
    !Number.isFinite(aspectRatio) ||
    aspectRatio <= 0 ||
    !Number.isFinite(maxWidth) ||
    maxWidth <= 0 ||
    !Number.isFinite(maxHeight) ||
    maxHeight <= 0
  ) {
    return {
      width: Math.max(0, maxWidth),
      height: Math.max(0, maxHeight),
    };
  }

  const widthFromHeight = maxHeight * aspectRatio;
  if (widthFromHeight <= maxWidth) {
    return {
      width: widthFromHeight,
      height: maxHeight,
    };
  }

  return {
    width: maxWidth,
    height: maxWidth / aspectRatio,
  };
}

export function areZoomKeyframesEqual(
  a: ZoomKeyframe[],
  b: ZoomKeyframe[]
): boolean {
  if (a.length !== b.length) return false;

  return a.every((keyframe, index) => {
    const other = b[index];
    if (!other) return false;

    return (
      nearlyEqual(keyframe.time, other.time) &&
      nearlyEqual(keyframe.originX, other.originX) &&
      nearlyEqual(keyframe.originY, other.originY) &&
      nearlyEqual(keyframe.scale, other.scale) &&
      nearlyEqual(keyframe.duration ?? 0, other.duration ?? 0) &&
      keyframe.easing === other.easing &&
      keyframe.source === other.source &&
      keyframe.label === other.label
    );
  });
}

export function areCameraKeyframesEqual(
  a: CameraKeyframe[],
  b: CameraKeyframe[]
): boolean {
  if (a.length !== b.length) return false;

  return a.every((keyframe, index) => {
    const other = b[index];
    if (!other) return false;

    return (
      nearlyEqual(keyframe.time, other.time) &&
      nearlyEqual(keyframe.x, other.x) &&
      nearlyEqual(keyframe.y, other.y) &&
      nearlyEqual(keyframe.scale, other.scale) &&
      keyframe.visible === other.visible
    );
  });
}

export function areTimelineStatesEqual(a: TimelineState, b: TimelineState): boolean {
  if (
    !nearlyEqual(a.currentTime, b.currentTime) ||
    !nearlyEqual(a.duration, b.duration) ||
    a.tracks.length !== b.tracks.length ||
    a.clips.length !== b.clips.length
  ) {
    return false;
  }

  for (let index = 0; index < a.tracks.length; index += 1) {
    const trackA = a.tracks[index];
    const trackB = b.tracks[index];

    if (
      !trackB ||
      trackA.id !== trackB.id ||
      trackA.type !== trackB.type ||
      trackA.label !== trackB.label
    ) {
      return false;
    }
  }

  for (let index = 0; index < a.clips.length; index += 1) {
    const clipA = a.clips[index];
    const clipB = b.clips[index];

    if (
      !clipB ||
      clipA.id !== clipB.id ||
      clipA.trackId !== clipB.trackId ||
      clipA.type !== clipB.type ||
      clipA.label !== clipB.label ||
      clipA.src !== clipB.src ||
      !nearlyEqual(clipA.start, clipB.start) ||
      !nearlyEqual(clipA.end, clipB.end) ||
      clipA.keyframes.length !== clipB.keyframes.length
    ) {
      return false;
    }

    for (let keyframeIndex = 0; keyframeIndex < clipA.keyframes.length; keyframeIndex += 1) {
      const keyframeA = clipA.keyframes[keyframeIndex];
      const keyframeB = clipB.keyframes[keyframeIndex];

      if (
        !keyframeB ||
        keyframeA.id !== keyframeB.id ||
        keyframeA.type !== keyframeB.type ||
        !nearlyEqual(keyframeA.time, keyframeB.time) ||
        !nearlyEqual(keyframeA.zoom ?? 0, keyframeB.zoom ?? 0) ||
        !nearlyEqual(keyframeA.x ?? 0, keyframeB.x ?? 0) ||
        !nearlyEqual(keyframeA.y ?? 0, keyframeB.y ?? 0) ||
        !nearlyEqual(keyframeA.scale ?? 0, keyframeB.scale ?? 0) ||
        !nearlyEqual(keyframeA.duration ?? 0, keyframeB.duration ?? 0) ||
        keyframeA.easing !== keyframeB.easing ||
        keyframeA.source !== keyframeB.source ||
        keyframeA.label !== keyframeB.label ||
        keyframeA.visible !== keyframeB.visible
      ) {
        return false;
      }
    }
  }

  return true;
}

export function getCameraTimelineSource(
  cameraVideoUrl: string | null | undefined,
  hasCameraSource: boolean
): string | null {
  if (!hasCameraSource) return null;
  return cameraVideoUrl ?? "__preview_camera__";
}

export function getPreviewCameraSize(scale: number, size: { width: number; height: number }): number {
  const shortEdge = Math.min(size.width, size.height);
  const base = shortEdge > 0 ? shortEdge * BASE_CAMERA_SIZE_FRACTION : 160;
  return Math.round(base * scale);
}

export function getCameraScaleFromPreviewSize(
  targetSizePx: number,
  size: { width: number; height: number }
): number {
  const shortEdge = Math.min(size.width, size.height);

  if (shortEdge <= 0) {
    return clamp(targetSizePx / 160, 0.5, 2.5);
  }

  return clamp(
    targetSizePx / (shortEdge * BASE_CAMERA_SIZE_FRACTION),
    0.5,
    2.5
  );
}

export function lerp(a: number, b: number, t: number) {
  return a + (b - a) * t;
}