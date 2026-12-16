/**
 * Camera cutout masks for export. Runs the person segmentation model on the
 * main thread (it needs WebGL + DOM) for camera frames whose layout is, or is
 * transitioning to or from, Camera cutout.
 */
import { resolveCameraLayoutAtTime, type CameraLayoutSegment } from "./cameraLayouts";
import { personMask } from "./personSegmenter";

/** True if the frame at `time` needs a person mask. */
export function needsCutoutMask(
  layouts: readonly CameraLayoutSegment[] | null | undefined,
  time: number
): boolean {
  if (!layouts?.length) return false;
  const resolved = resolveCameraLayoutAtTime(layouts, time);
  return !!resolved && (resolved.from === "camera-cutout" || resolved.to === "camera-cutout");
}

/**
 * The person mask for one camera frame, or null when the frame doesn't need
 * one or segmentation failed (the renderer then draws the normal panel). The
 * caller owns the returned bitmap.
 */
export async function cutoutMaskFor(
  layouts: readonly CameraLayoutSegment[] | null | undefined,
  time: number,
  frame: CanvasImageSource | null | undefined,
  width: number,
  height: number
): Promise<ImageBitmap | null> {
  if (!frame || !width || !height || !needsCutoutMask(layouts, time)) return null;
  return personMask(frame, width, height);
}
