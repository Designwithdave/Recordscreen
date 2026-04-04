/**
 * useCanvasCompositor.ts
 *
 * Merges a screen capture stream and an optional webcam stream into a single
 * canvas-composited MediaStream that can be fed directly into MediaRecorder.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 *  How it works
 * ─────────────────────────────────────────────────────────────────────────────
 *
 *   1. Create a hidden canvas sized to the screen stream resolution (default 1280×720).
 *   2. Run a requestAnimationFrame loop that each frame:
 *       a. drawImage(screenVideo) — full canvas
 *       b. drawImage(webcamVideo) — at the stored x/y/w/h overlay position
 *   3. canvas.captureStream(fps) produces a MediaStreamTrack that can be used
 *      as the video input for MediaRecorder.
 *
 * The webcam is drawn as a circle (ellipse clip) or rectangle depending on the
 * `shape` setting, matching the Editor preview overlay.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 *  Usage
 * ─────────────────────────────────────────────────────────────────────────────
 *
 *   const compositor = useCanvasCompositor({ fps: 60 });
 *
 *   // Before starting MediaRecorder:
 *   const composited = compositor.buildCompositedStream(screenStream, webcamStream, layout);
 *   // composited is a MediaStream with one video track from the canvas
 *
 *   // While recording, update layout in real-time (drag / resize):
 *   compositor.updateLayout({ x, y, width, height, shape });
 *
 *   // After recording stops:
 *   compositor.stop();
 */

import { useRef, useCallback } from "react";

export type WebcamShape = "ellipse" | "rectangle";

export interface WebcamLayout {
  /** X position in canvas pixels */
  x: number;
  /** Y position in canvas pixels */
  y: number;
  /** Webcam render width in canvas pixels */
  width: number;
  /** Webcam render height in canvas pixels */
  height: number;
  /** Clip shape — ellipse clips as a circle, rectangle is rounded-rect */
  shape: WebcamShape;
}

export interface CanvasCompositorOptions {
  /** Frames per second for canvas capture stream */
  fps?: number;
  /** Canvas width — defaults to screen stream resolution or 1280 */
  width?: number;
  /** Canvas height — defaults to screen stream resolution or 720 */
  height?: number;
}

export interface CanvasCompositorInstance {
  /**
   * Build a composited MediaStream from a screen stream and optional webcam stream.
   *
   * If `webcamStream` is null/undefined, returns a captureStream of the canvas
   * that simply mirrors the screen stream (no webcam overlay).
   *
   * The returned stream has ONE video track (from canvas.captureStream).
   * Pass it to MediaRecorder — audio tracks must be added separately.
   */
  buildCompositedStream: (
    screenStream: MediaStream,
    webcamStream: MediaStream | null | undefined,
    layout: WebcamLayout | null
  ) => MediaStream;

  /**
   * Update the webcam overlay position / size while recording is in progress.
   * This is called by the Editor when the user drags or resizes the webcam bubble.
   */
  updateLayout: (layout: WebcamLayout | null) => void;

  /** Stop the rAF loop and release canvas resources. */
  stop: () => void;

  /** Whether the compositor is currently running. */
  isRunning: () => boolean;
}

export function useCanvasCompositor(
  opts: CanvasCompositorOptions = {}
): CanvasCompositorInstance {
  const { fps = 30 } = opts;

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const screenVideoRef = useRef<HTMLVideoElement | null>(null);
  const webcamVideoRef = useRef<HTMLVideoElement | null>(null);
  const layoutRef = useRef<WebcamLayout | null>(null);
  const runningRef = useRef(false);
  const lastFrameTimeRef = useRef(0);

  const stop = useCallback(() => {
    runningRef.current = false;
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    // Release video elements
    if (screenVideoRef.current) {
      screenVideoRef.current.srcObject = null;
      screenVideoRef.current = null;
    }
    if (webcamVideoRef.current) {
      webcamVideoRef.current.srcObject = null;
      webcamVideoRef.current = null;
    }
    canvasRef.current = null;
  }, []);

  const updateLayout = useCallback((layout: WebcamLayout | null) => {
    layoutRef.current = layout;
  }, []);

  const isRunning = useCallback(() => runningRef.current, []);

  const buildCompositedStream = useCallback(
    (
      screenStream: MediaStream,
      webcamStream: MediaStream | null | undefined,
      layout: WebcamLayout | null
    ): MediaStream => {
      // Stop any previous loop
      stop();

      // ── Determine canvas dimensions from the screen stream ──────────────────
      const videoTrack = screenStream.getVideoTracks()[0];
      const settings = videoTrack?.getSettings?.() ?? {};
      const canvasW = opts.width ?? (settings.width as number) ?? 1280;
      const canvasH = opts.height ?? (settings.height as number) ?? 720;

      // ── Create canvas ────────────────────────────────────────────────────────
      const canvas = document.createElement("canvas");
      canvas.width = canvasW;
      canvas.height = canvasH;
      canvasRef.current = canvas;

      const ctx = canvas.getContext("2d", { alpha: false })!;

      // ── Create hidden video element for the screen stream ───────────────────
      const screenVideo = document.createElement("video");
      screenVideo.srcObject = screenStream;
      screenVideo.muted = true;
      screenVideo.playsInline = true;
      screenVideoRef.current = screenVideo;

      // ── Optional: create hidden video element for webcam ────────────────────
      let webcamVideo: HTMLVideoElement | null = null;
      if (webcamStream) {
        webcamVideo = document.createElement("video");
        webcamVideo.srcObject = webcamStream;
        webcamVideo.muted = true;
        webcamVideo.playsInline = true;
        webcamVideoRef.current = webcamVideo;
      }

      // ── Store layout ─────────────────────────────────────────────────────────
      layoutRef.current = layout;

      // ── Stable FPS render loop ────────────────────────────────────────────────
      // Use time-based throttling so the canvas always renders at the target FPS
      // regardless of monitor refresh rate. This prevents FPS mismatch between
      // the rAF loop and canvas.captureStream(fps).
      runningRef.current = true;
      lastFrameTimeRef.current = 0;
      const frameInterval = 1000 / fps;

      const renderFrame = (timestamp: number) => {
        if (!runningRef.current) return;

        // Throttle to target FPS — skip if not enough time has elapsed
        const elapsed = timestamp - lastFrameTimeRef.current;
        if (elapsed < frameInterval) {
          rafRef.current = requestAnimationFrame(renderFrame);
          return;
        }
        // Align to exact frame boundary to avoid drift
        lastFrameTimeRef.current = timestamp - (elapsed % frameInterval);

        // ── Draw screen ───────────────────────────────────────────────────────
        if (screenVideo.readyState >= 2) {
          ctx.drawImage(screenVideo, 0, 0, canvasW, canvasH);
        } else {
          ctx.fillStyle = "#000";
          ctx.fillRect(0, 0, canvasW, canvasH);
        }

        // ── Draw webcam overlay ───────────────────────────────────────────────
        const wl = layoutRef.current;
        if (webcamVideo && wl && webcamVideo.readyState >= 2) {
          const { x, y, width, height, shape } = wl;

          ctx.save();

          if (shape === "ellipse") {
            // Circular / elliptical clip
            ctx.beginPath();
            const rx = width / 2;
            const ry = height / 2;
            ctx.ellipse(x + rx, y + ry, rx, ry, 0, 0, Math.PI * 2);
            ctx.clip();
          } else {
            // Rounded-rect clip
            const r = Math.min(12, width * 0.08, height * 0.08);
            ctx.beginPath();
            ctx.moveTo(x + r, y);
            ctx.lineTo(x + width - r, y);
            ctx.quadraticCurveTo(x + width, y, x + width, y + r);
            ctx.lineTo(x + width, y + height - r);
            ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
            ctx.lineTo(x + r, y + height);
            ctx.quadraticCurveTo(x, y + height, x, y + height - r);
            ctx.lineTo(x, y + r);
            ctx.quadraticCurveTo(x, y, x + r, y);
            ctx.closePath();
            ctx.clip();
          }

          ctx.drawImage(webcamVideo, x, y, width, height);
          ctx.restore();

          // Draw a subtle border ring around the webcam
          ctx.save();
          ctx.strokeStyle = "rgba(255, 255, 255, 0.7)";
          ctx.lineWidth = 2;
          if (shape === "ellipse") {
            ctx.beginPath();
            const rx = width / 2;
            const ry = height / 2;
            ctx.ellipse(x + rx, y + ry, rx, ry, 0, 0, Math.PI * 2);
            ctx.stroke();
          } else {
            const r = Math.min(12, width * 0.08, height * 0.08);
            ctx.beginPath();
            ctx.moveTo(x + r, y);
            ctx.lineTo(x + width - r, y);
            ctx.quadraticCurveTo(x + width, y, x + width, y + r);
            ctx.lineTo(x + width, y + height - r);
            ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
            ctx.lineTo(x + r, y + height);
            ctx.quadraticCurveTo(x, y + height, x, y + height - r);
            ctx.lineTo(x, y + r);
            ctx.quadraticCurveTo(x, y, x + r, y);
            ctx.closePath();
            ctx.stroke();
          }
          ctx.restore();
        }

        rafRef.current = requestAnimationFrame(renderFrame);
      };

      // Start playback of video elements, then kick off rAF
      const startLoop = () => {
        rafRef.current = requestAnimationFrame(renderFrame);
      };

      screenVideo.play().then(startLoop).catch(() => {
        // readyState check in renderFrame handles the case where play fails
        startLoop();
      });

      if (webcamVideo) {
        webcamVideo.play().catch(() => {});
      }

      // ── Return canvas captureStream (video only — audio added by caller) ─────
      const canvasStream = canvas.captureStream(fps);
      return canvasStream;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [fps, opts.width, opts.height, stop]
  );

  return { buildCompositedStream, updateLayout, stop, isRunning };
}
