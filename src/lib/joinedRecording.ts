/**
 * Carries each clip's own edits onto a joined recording: zoom and camera
 * keyframes inside a clip's trimmed range move to where that clip now sits.
 */
import type { CameraKeyframe } from "@/lib/cameraKeyframes";
import type { ZoomKeyframe } from "@/lib/zoomKeyframes";
import { clipCuesToRange, createCueId, normalizeCues, type CaptionCue } from "@/lib/captions";

export interface JoinClipEdits {
  zoomKeyframes: ZoomKeyframe[];
  cameraKeyframes: CameraKeyframe[];
  /** Caption cues; lines crossing a trim edge are cut to the kept part. */
  captions?: CaptionCue[];
}

export interface JoinLayout {
  offsets: number[];
  durations: number[];
  trimStarts: number[];
}

function shift<T extends { time: number }>(items: T[], trimStart: number, length: number, offset: number): T[] {
  const end = trimStart + length + 1e-6;
  return items
    .filter((item) => item.time >= trimStart - 1e-6 && item.time <= end)
    .map((item) => ({ ...item, time: Math.max(0, item.time - trimStart) + offset }));
}

export function joinClipEdits(clips: JoinClipEdits[], layout: JoinLayout): Required<JoinClipEdits> {
  const zoomKeyframes: ZoomKeyframe[] = [];
  const cameraKeyframes: CameraKeyframe[] = [];
  const captions: CaptionCue[] = [];
  clips.forEach((clip, i) => {
    const trimStart = layout.trimStarts[i] ?? 0;
    const length = layout.durations[i] ?? 0;
    const offset = layout.offsets[i] ?? 0;
    zoomKeyframes.push(...shift(clip.zoomKeyframes, trimStart, length, offset));
    cameraKeyframes.push(...shift(clip.cameraKeyframes, trimStart, length, offset));
    for (const cue of clipCuesToRange(clip.captions ?? [], trimStart, trimStart + length)) {
      // New ids: the same recording can be joined in more than once.
      captions.push({ ...cue, id: createCueId(), start: cue.start + offset, end: cue.end + offset });
    }
  });
  zoomKeyframes.sort((a, b) => a.time - b.time);
  cameraKeyframes.sort((a, b) => a.time - b.time);
  return { zoomKeyframes, cameraKeyframes, captions: normalizeCues(captions) };
}
