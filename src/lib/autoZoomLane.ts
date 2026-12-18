import type { CursorDataset } from "./nativeBridge";
import { preprocessCursorDataset } from "./cursorPreprocessor";
import { generateZoomKeyframes, type ZoomKeyframe } from "./zoomKeyframes";
import { loadZoomSettings, toGeneratorOptions } from "./zoomSettings";

/**
 * Build the automatic zoom lane for a recording from its cursor data — the
 * same way the recorder does when it hands a recording to the editor.
 *
 * Used when a recording reaches the editor with an empty zoom lane (the
 * floating record bar opens the editor without one). Without this the
 * preview fell back to the old live click-zoom while the export built its own
 * lane, so neither the smart camera nor any zoom fix showed in the preview.
 */
export function buildAutoZoomLane(dataset: CursorDataset | null | undefined, videoDuration?: number): ZoomKeyframe[] {
  if (!dataset || dataset.samples.length === 0) return [];
  const duration =
    Number.isFinite(videoDuration) && (videoDuration ?? 0) > 0 ? videoDuration! : dataset.duration;
  const processed = preprocessCursorDataset({ ...dataset, duration });
  return generateZoomKeyframes(processed, toGeneratorOptions("balanced", loadZoomSettings()));
}

/** True when the lane has at least one real zoom (not just the resting keyframe). */
export function hasAuthoredZoom(keyframes: ZoomKeyframe[]): boolean {
  return keyframes.some((k) => k.source !== "initial" && k.scale > 1.001);
}
