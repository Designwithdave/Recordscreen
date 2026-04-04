/**
 * videoExportCompositor.ts
 *
 * Export-time video compositing utilities.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 *  Responsibility
 * ─────────────────────────────────────────────────────────────────────────────
 *
 *  Given:
 *    - A recorded video blob
 *    - A preprocessed CursorDataset
 *    - A ZoomKeyframe[] timeline
 *
 *  Produce:
 *    - A canvas-composited video stream where:
 *        1. The system cursor is NOT visible (source video has no cursor baked in,
 *           or the cursor pixel layer is suppressed via compositing)
 *        2. A custom cursor SVG is drawn at the interpolated position each frame
 *        3. Video zoom is applied via canvas 2D transform at the keyframe origin
 *        4. Click ripple effects are drawn at click event coordinates
 *        5. Preview and export use the SAME interpolation functions
 *
 * ─────────────────────────────────────────────────────────────────────────────
 *  Architecture
 * ─────────────────────────────────────────────────────────────────────────────
 *
 *   VideoElement (source)
 *     │
 *     ▼
 *   OffscreenCanvas  ←─ rAF / frame loop
 *     │  ┌────────────────────────────────────────────┐
 *     │  │ 1. ctx.save()                              │
 *     │  │ 2. Apply zoom transform (from keyframes)   │
 *     │  │ 3. drawImage(video) — no system cursor      │
 *     │  │ 4. ctx.restore()                           │
 *     │  │ 5. Draw custom cursor SVG at [x%, y%]      │
 *     │  │ 6. Draw click ripple if active             │
 *     │  └────────────────────────────────────────────┘
 *     ▼
 *   MediaStreamTrack  →  MediaRecorder  →  Blob  →  download
 *
 * ─────────────────────────────────────────────────────────────────────────────
 *  Determinism guarantee
 * ─────────────────────────────────────────────────────────────────────────────
 *
 *  Both preview and export call the SAME functions:
 *    - interpolateReplayAtTime()  — cursor position
 *    - evaluateZoomAtTime()       — zoom scale + origin
 *
 *  This guarantees preview == export. No approximations.
 */

import {
  interpolateReplayAtTime,
  legacyEventsToReplay,
  type CursorReplayEvent,
} from "./cursorReplay";
import { evaluateZoomAtTime, type ZoomKeyframe } from "./zoomKeyframes";
import type { CursorDataset } from "./nativeBridge";

// ─────────────────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────────────────

export interface ExportCompositorOptions {
  /** Export video width in pixels */
  width?: number;
  /** Export video height in pixels */
  height?: number;
  /** Frames per second for export encoding */
  fps?: number;
  /** Cursor size as a fraction of video width */
  cursorSizeFraction?: number;
  /** Whether to draw click ripple effects */
  showClickRipple?: boolean;
  /** Background padding as fraction of short edge */
  backgroundPadding?: number;
  /** Background CSS color or gradient description */
  backgroundColor?: string;
  /** Video border radius (px) */
  borderRadius?: number;
}

export interface ExportProgress {
  currentFrame: number;
  totalFrames: number;
  percentComplete: number;
  elapsedMs: number;
  estimatedRemainingMs: number;
}

// ─────────────────────────────────────────────────────────────────────────────
// Cursor SVG — drawn as an ImageBitmap for performance
// ─────────────────────────────────────────────────────────────────────────────

const CURSOR_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="white" stroke="black" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
  <path d="M4 4l7.07 17 2.51-7.39L21 11.07z"/>
</svg>`;

let _cursorBitmap: ImageBitmap | null = null;

async function getCursorBitmap(): Promise<ImageBitmap> {
  if (_cursorBitmap) return _cursorBitmap;
  const blob = new Blob([CURSOR_SVG], { type: "image/svg+xml" });
  _cursorBitmap = await createImageBitmap(blob);
  return _cursorBitmap;
}

// ─────────────────────────────────────────────────────────────────────────────
// Preview frame compositor — used for real-time canvas preview
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Draw a single composited frame onto a CanvasRenderingContext2D.
 *
 * Call this from a requestAnimationFrame loop during preview, passing
 * videoElement.currentTime as `videoTime`.
 *
 * This is the SINGLE rendering function — the same one export uses.
 */
export function drawCompositeFrame(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  videoElement: HTMLVideoElement,
  cursorEvents: CursorReplayEvent[],
  zoomKeyframes: ZoomKeyframe[],
  videoTime: number,
  prevTime: number,
  cursorBitmap: ImageBitmap | null,
  opts: Required<ExportCompositorOptions>,
  canvasWidth: number,
  canvasHeight: number
): void {
  const { width: vw, height: vh } = videoElement;
  const cw = canvasWidth;
  const ch = canvasHeight;

  ctx.clearRect(0, 0, cw, ch);

  // ── 1. Evaluate zoom state ─────────────────────────────────────────────────
  const zoom = evaluateZoomAtTime(zoomKeyframes, videoTime);
  const scale = zoom.scale;
  const originXpx = (zoom.originX / 100) * cw;
  const originYpx = (zoom.originY / 100) * ch;

  // ── 2. Draw video with zoom transform ─────────────────────────────────────
  ctx.save();
  // Translate to origin, scale, translate back
  ctx.translate(originXpx, originYpx);
  ctx.scale(scale, scale);
  ctx.translate(-originXpx, -originYpx);

  // Draw video frame
  if (opts.borderRadius > 0) {
    ctx.beginPath();
    roundRect(ctx, 0, 0, cw, ch, opts.borderRadius);
    ctx.clip();
  }
  ctx.drawImage(videoElement, 0, 0, cw, ch);

  ctx.restore();

  // ── 3. Evaluate cursor position ────────────────────────────────────────────
  const cursorState = interpolateReplayAtTime(cursorEvents, videoTime, prevTime);
  const cursorXpx = (cursorState.x / 100) * cw;
  const cursorYpx = (cursorState.y / 100) * ch;

  // ── 4. Draw click ripple ───────────────────────────────────────────────────
  if (opts.showClickRipple && cursorState.activeZoom) {
    const age = videoTime - cursorState.activeZoom.eventTime;
    const maxAge = 0.5; // seconds for ripple lifetime
    if (age >= 0 && age <= maxAge) {
      const progress = age / maxAge;
      const rippleRadius = progress * (cw * 0.04);
      const rippleAlpha = (1 - progress) * 0.8;
      const rippleX = (cursorState.activeZoom.centerX / 100) * cw;
      const rippleY = (cursorState.activeZoom.centerY / 100) * ch;

      ctx.save();
      ctx.beginPath();
      ctx.arc(rippleX, rippleY, rippleRadius, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(251, 191, 36, ${rippleAlpha})`;
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.restore();
    }
  }

  // ── 5. Draw custom cursor ──────────────────────────────────────────────────
  if (cursorBitmap) {
    const cursorSize = cw * opts.cursorSizeFraction;
    ctx.save();
    // Drop shadow for cursor visibility on any background
    ctx.filter = "drop-shadow(0px 2px 4px rgba(0,0,0,0.8))";
    ctx.drawImage(cursorBitmap, cursorXpx, cursorYpx, cursorSize, cursorSize);
    ctx.restore();
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Export compositor — renders to MediaRecorder output blob
// ─────────────────────────────────────────────────────────────────────────────

export interface ExportResult {
  blob: Blob;
  mimeType: string;
  durationMs: number;
  fileSizeBytes: number;
}

/**
 * Export a composited video with custom cursor overlaid and zoom applied.
 *
 * The export process:
 *  1. Creates an OffscreenCanvas (or regular Canvas) at target resolution
 *  2. Plays the source video element frame-by-frame (via requestVideoFrameCallback
 *     or fallback timeupdate)
 *  3. Each frame: evaluates cursor position + zoom from the telemetry
 *  4. Draws the composite frame onto the canvas
 *  5. Captures the canvas as a MediaStream and encodes via MediaRecorder
 *
 * @param videoElement  The source <video> element with the recorded URL
 * @param dataset       Preprocessed cursor telemetry dataset
 * @param keyframes     Auto-generated zoom keyframes
 * @param opts          Export options
 * @param onProgress    Progress callback
 * @param signal        AbortSignal to cancel export
 */
export async function exportCompositeVideo(
  videoElement: HTMLVideoElement,
  dataset: CursorDataset,
  keyframes: ZoomKeyframe[],
  opts: ExportCompositorOptions = {},
  onProgress?: (p: ExportProgress) => void,
  signal?: AbortSignal
): Promise<ExportResult> {
  const options: Required<ExportCompositorOptions> = {
    width: opts.width ?? 1280,
    height: opts.height ?? 720,
    fps: opts.fps ?? 30,
    cursorSizeFraction: opts.cursorSizeFraction ?? 0.025,
    showClickRipple: opts.showClickRipple ?? true,
    backgroundPadding: opts.backgroundPadding ?? 0,
    backgroundColor: opts.backgroundColor ?? "#000000",
    borderRadius: opts.borderRadius ?? 0,
  };

  const { width: cw, height: ch, fps } = options;

  // ── Convert dataset to replay events ──────────────────────────────────────
  const cursorEvents: CursorReplayEvent[] = legacyEventsToReplay(
    dataset.samples.map((s) => ({ t: s.t, x: s.x, y: s.y, click: s.click }))
  );

  // ── Load cursor bitmap ────────────────────────────────────────────────────
  let cursorBitmap: ImageBitmap | null = null;
  try {
    cursorBitmap = await getCursorBitmap();
  } catch {
    console.warn("[Export] Failed to load cursor bitmap — cursor will be omitted");
  }

  // ── Create canvas ─────────────────────────────────────────────────────────
  const canvas = document.createElement("canvas");
  canvas.width = cw;
  canvas.height = ch;
  const ctx = canvas.getContext("2d", { alpha: false });
  if (!ctx) throw new Error("Failed to get 2D canvas context for export");

  // ── Setup MediaRecorder ───────────────────────────────────────────────────
  const stream = canvas.captureStream(fps);
  const mimeType = MediaRecorder.isTypeSupported("video/webm;codecs=vp9")
    ? "video/webm;codecs=vp9"
    : "video/webm";

  const chunks: Blob[] = [];
  const recorder = new MediaRecorder(stream, {
    mimeType,
    videoBitsPerSecond: 6_000_000,
  });

  recorder.ondataavailable = (e) => {
    if (e.data.size > 0) chunks.push(e.data);
  };

  // ── Promise wrapper for export completion ─────────────────────────────────
  return new Promise((resolve, reject) => {
    const startMs = Date.now();
    let prevTime = -1;
    let frameCount = 0;
    let rafHandle: number | null = null;
    let lastRafTime = 0;

    const duration = videoElement.duration || dataset.duration;
    const totalFrames = Math.ceil(duration * fps);
    const frameInterval = 1000 / fps; // ms between frames

    recorder.onstop = () => {
      const blob = new Blob(chunks, { type: mimeType });
      resolve({
        blob,
        mimeType,
        durationMs: Date.now() - startMs,
        fileSizeBytes: blob.size,
      });
    };

    recorder.onerror = (e) => reject(e);

    const tick = (rafTime: number) => {
      if (signal?.aborted) {
        if (rafHandle) cancelAnimationFrame(rafHandle);
        recorder.stop();
        reject(new DOMException("Export cancelled", "AbortError"));
        return;
      }

      // Throttle to target FPS — prevents over-rendering
      const elapsed = rafTime - lastRafTime;
      if (elapsed < frameInterval) {
        rafHandle = requestAnimationFrame(tick);
        return;
      }
      lastRafTime = rafTime - (elapsed % frameInterval);

      const vt = videoElement.currentTime;

      drawCompositeFrame(
        ctx,
        videoElement,
        cursorEvents,
        keyframes,
        vt,
        prevTime,
        cursorBitmap,
        options,
        cw,
        ch
      );

      prevTime = vt;
      frameCount++;

      const percentComplete = Math.min(100, (vt / duration) * 100);
      const elapsedMs = Date.now() - startMs;
      const estimatedRemainingMs =
        percentComplete > 0
          ? (elapsedMs / percentComplete) * (100 - percentComplete)
          : 0;

      onProgress?.({
        currentFrame: frameCount,
        totalFrames,
        percentComplete,
        elapsedMs,
        estimatedRemainingMs,
      });

      if (vt >= duration - 1 / fps || videoElement.ended) {
        recorder.stop();
        return;
      }

      rafHandle = requestAnimationFrame(tick);
    };

    // ── Preload first frame to avoid blank start ──────────────────────────────
    // Seek to a small offset before playing so the first frame is decoded
    const startExport = () => {
      recorder.start(100);
      videoElement.play().then(() => {
        rafHandle = requestAnimationFrame(tick);
      }).catch(reject);
    };

    // Seek to a tiny offset to ensure the first video frame is decoded
    videoElement.currentTime = 0.01;
    if (videoElement.readyState >= 3) {
      startExport();
    } else {
      videoElement.addEventListener("canplay", () => startExport(), { once: true });
    }
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Polyfill for ctx.roundRect which is not available in all browsers.
 */
function roundRect(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

/**
 * Try to suppress the system cursor in a screen capture MediaStreamTrack.
 *
 * Browser support:
 *  - Chrome 94+: `cursor: "never"` in getDisplayMedia constraints hides the
 *    system cursor from the captured stream.
 *  - Older Chrome / Firefox: not supported — the cursor may appear in the video.
 *    In this case, we rely on the cursor overlay compositing to visually replace it.
 *
 * Returns the track's actual cursor policy after negotiation.
 */
export async function requestScreenCaptureWithoutCursor(): Promise<MediaStream | null> {
  try {
    const stream = await navigator.mediaDevices.getDisplayMedia({
      video: {
        // @ts-ignore — "cursor" is a non-standard constraint (Chrome-only)
        cursor: "never",
        displaySurface: "monitor",
      },
      audio: false,
    });
    return stream;
  } catch (e) {
    console.warn("[CursorCapture] getDisplayMedia with cursor:never failed:", e);
    // Fall back to standard capture
    try {
      return await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: false,
      });
    } catch {
      return null;
    }
  }
}

/**
 * Check whether the browser supports hiding the cursor in screen capture.
 * Used to show a warning in the UI if the feature is not available.
 */
export function isCursorSuppressedInCapture(): boolean {
  // MediaTrackSupportedConstraints.cursor is Chrome-only
  if (typeof navigator === "undefined" || !navigator.mediaDevices) return false;
  const supported = navigator.mediaDevices.getSupportedConstraints();
  // @ts-ignore
  return !!(supported as Record<string, boolean>).cursor;
}
