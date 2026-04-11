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
import {
  evaluateCameraAtTime,
  cameraPxRect,
  type CameraKeyframe,
} from "./cameraKeyframes";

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
  /**
   * Camera layer: video element containing the recorded webcam stream.
   * When provided AND includeCamera is true, drawn on top of the screen video
   * using canvas composition (ctx.drawImage) — NOT hard-baked during recording.
   */
  cameraVideoElement?: HTMLVideoElement | null;
  /**
   * Camera layer keyframes — timeline-based position/scale/visibility data.
   * Used to place the camera overlay at the correct position for each frame.
   */
  cameraKeyframes?: CameraKeyframe[];
  /**
   * Whether to include the camera layer in the export.
   * Allows user to toggle camera on/off at export time without re-recording.
   */
  includeCamera?: boolean;
  /**
   * Whether to include audio in the export.
   * When false, the audio track is omitted from the composited output.
   */
  includeAudio?: boolean;
  /**
   * Camera bubble shape for export compositing.
   * "circle" clips to a circular shape; "rounded" clips to rounded-rectangle.
   */
  cameraShape?: "circle" | "rounded";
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
// One-time context setup — call ONCE before the render loop, not inside it
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Apply optimal rendering settings to a canvas context.
 * Must be called once after context creation, before the render loop starts.
 * Setting these inside the loop is wasteful — they never change per-frame.
 */
export function setupExportContext(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D
): void {
  ctx.imageSmoothingEnabled = true;
  (ctx as CanvasRenderingContext2D).imageSmoothingQuality = "high";
}

// ─────────────────────────────────────────────────────────────────────────────
// Preview frame compositor — used for real-time canvas preview
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Draw a single composited frame onto a CanvasRenderingContext2D.
 *
 * Composition order (back → front):
 *   1. Screen video (with zoom transform applied — export-pipeline only)
 *   2. Camera layer (CSS-position mirrored as canvas drawImage at export)
 *   3. Click ripple effect
 *   4. Custom cursor overlay
 *
 * Call this from a requestAnimationFrame loop during preview, passing
 * videoElement.currentTime as `videoTime`.
 *
 * This is the SINGLE rendering function — the same one export uses.
 *
 * CRITICAL: Zoom is applied to the screen video only, in the export pipeline.
 * The camera overlay is NOT subject to zoom transforms.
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
  const cw = canvasWidth;
  const ch = canvasHeight;

  // Only clear when there's actual transparency needed (borderRadius clips require it).
  // For alpha:false canvases the drawImage below fully overwrites every pixel — skip clearRect.
  if (opts.borderRadius > 0) {
    ctx.clearRect(0, 0, cw, ch);
  }

  // ── 1. Evaluate zoom state ─────────────────────────────────────────────────
  // NOTE: Zoom is ONLY applied in the export pipeline (drawCompositeFrame).
  //       It is NEVER applied in the preview UI via CSS transforms.
  const zoom = evaluateZoomAtTime(zoomKeyframes, videoTime);
  const scale = zoom.scale;
  const originXpx = (zoom.originX / 100) * cw;
  const originYpx = (zoom.originY / 100) * ch;

  // ── 2. Draw screen video with zoom transform ───────────────────────────────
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

  // ── 3. Draw camera layer (separate render layer — no zoom) ─────────────────
  // Camera compositing happens here, AFTER the screen video, so it renders on top.
  // The camera is NOT subject to zoom transforms — it is a fixed overlay.
  if (
    opts.includeCamera &&
    opts.cameraVideoElement &&
    opts.cameraKeyframes &&
    opts.cameraKeyframes.length > 0
  ) {
    const camState = evaluateCameraAtTime(opts.cameraKeyframes, videoTime);

    if (camState.visible) {
      const rect = cameraPxRect(camState, cw, ch);
      const camEl = opts.cameraVideoElement;

      ctx.save();

      // Clip camera to shape (circle or rounded rect)
      ctx.beginPath();
      if (opts.cameraShape === "circle") {
        const cx = rect.x + rect.width / 2;
        const cy = rect.y + rect.height / 2;
        const radius = rect.width / 2;
        ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      } else {
        // Rounded rectangle (radius = 12% of width for a nice corner)
        const r = rect.width * 0.12;
        roundRect(ctx, rect.x, rect.y, rect.width, rect.height, r);
      }
      ctx.clip();

      // Mirror horizontally (webcam natural feel)
      ctx.translate(rect.x + rect.width / 2, rect.y + rect.height / 2);
      ctx.scale(-1, 1);
      ctx.translate(-(rect.x + rect.width / 2), -(rect.y + rect.height / 2));

      // Draw the camera frame — only when decoded (prevents black frames)
      if (camEl.readyState >= 2) {
        ctx.drawImage(camEl, rect.x, rect.y, rect.width, rect.height);
      }

      ctx.restore();

      // Camera border ring
      ctx.save();
      ctx.beginPath();
      if (opts.cameraShape === "circle") {
        const cx = rect.x + rect.width / 2;
        const cy = rect.y + rect.height / 2;
        const radius = rect.width / 2;
        ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      } else {
        const r = rect.width * 0.12;
        roundRect(ctx, rect.x, rect.y, rect.width, rect.height, r);
      }
      ctx.strokeStyle = "rgba(255,255,255,0.22)";
      ctx.lineWidth = Math.max(1, cw * 0.002);
      ctx.stroke();
      ctx.restore();
    }
  }

  // ── 4. Evaluate cursor position ────────────────────────────────────────────
  const cursorState = interpolateReplayAtTime(cursorEvents, videoTime, prevTime);
  const cursorXpx = (cursorState.x / 100) * cw;
  const cursorYpx = (cursorState.y / 100) * ch;

  // ── 5. Draw click ripple ───────────────────────────────────────────────────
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

  // ── 6. Draw custom cursor ──────────────────────────────────────────────────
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
    width: (Number(opts.width) || 0) > 0 ? Number(opts.width) : 1280,
    height: (Number(opts.height) || 0) > 0 ? Number(opts.height) : 720,
    fps: Number(opts.fps) || 30,
    cursorSizeFraction: opts.cursorSizeFraction ?? 0.025,
    showClickRipple: opts.showClickRipple ?? true,
    backgroundPadding: opts.backgroundPadding ?? 0,
    backgroundColor: opts.backgroundColor ?? "#000000",
    borderRadius: opts.borderRadius ?? 0,
    cameraVideoElement: opts.cameraVideoElement ?? null,
    cameraKeyframes: opts.cameraKeyframes ?? [],
    includeCamera: opts.includeCamera ?? false,
    includeAudio: opts.includeAudio ?? true,
    cameraShape: opts.cameraShape ?? "circle",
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
  // ✅ Set once before the render loop — never inside the loop
  setupExportContext(ctx);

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

    const duration = Number(videoElement.duration || dataset.duration) || 0;
    const safeFps = Number(fps) || 30;
    const totalFrames = Math.floor((duration || 0) * (safeFps || 0));
    console.log("[ExportCompositor] frame calculation", {
      duration,
      fps: safeFps,
      zoom: keyframes.length,
      timelineLength: totalFrames,
    });
    if (totalFrames <= 0) {
      console.warn("[ExportCompositor] Invalid frames:", { duration, fps: safeFps });
      reject(new Error("[ExportCompositor] Invalid frame count"));
      return;
    }
    const frameInterval = 1000 / safeFps; // ms between frames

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

      // ── Frame-index time source — deterministic, never drifts ──────────────
      // Use frame index / fps instead of videoElement.currentTime so export
      // timing is frame-accurate and not subject to video seek jitter.
      const frametime = frameCount / safeFps;
      // Clamp to actual video duration to avoid overshooting
      const vt = Math.min(frametime, duration);

      // Seek the video element to match the frame time for accurate rendering.
      // Only seek when there's a meaningful difference to avoid unnecessary seeks.
      if (Math.abs(videoElement.currentTime - vt) > 1.5 / safeFps) {
        videoElement.currentTime = vt;
      }

      // Skip frame if video is not yet decoded (prevents black frames)
      if (videoElement.readyState < 2) {
        rafHandle = requestAnimationFrame(tick);
        return;
      }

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

      if (vt >= duration - 1 / safeFps || videoElement.ended || frameCount >= totalFrames) {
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
