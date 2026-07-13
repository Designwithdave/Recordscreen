/**
 * useCanvasCursorRecorder
 *
 * Composites a screen stream onto a canvas, overlays a custom cursor,
 * and records the canvas stream — so the system cursor is NEVER baked in.
 *
 * Pipeline:
 *   ScreenStream (video)
 *     → <canvas> drawImage every rAF
 *     → draw custom cursor SVG at tracked mouse position
 *     → canvas.captureStream()
 *     → MediaRecorder
 *
 * Usage:
 *   const { canvasStream, startCanvasRecording, stopCanvasRecording } =
 *     useCanvasCursorRecorder({ screenStream, frameRate });
 */

import { useRef, useCallback, useEffect, useState } from "react";
import { DEFAULT_FRAME_RATE, normalizeFrameRate } from "@/lib/frameRate";

export interface CanvasCursorRecorderOptions {
  /** The screen MediaStream to composite */
  screenStream: MediaStream | null;
  /** Target frame rate for canvas compositing */
  frameRate?: number;
  /** Whether to show the custom cursor overlay */
  showCursor?: boolean;
  /** Cursor size in pixels */
  cursorSize?: number;
}

export interface CanvasCursorRecorderState {
  /** The canvas-composited MediaStream (ready for MediaRecorder) */
  canvasStream: MediaStream | null;
  /** Whether the canvas compositor is active */
  isCompositing: boolean;
  /** Current mouse position tracked by the compositor */
  mousePos: { x: number; y: number };
}

export interface CanvasCursorRecorderActions {
  /** Start the canvas compositor — call before recording */
  startCompositing: () => void;
  /** Stop the canvas compositor */
  stopCompositing: () => void;
}

/** Draws a macOS-style custom cursor at the given position */
function drawCustomCursor(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number
) {
  ctx.save();

  // Drop shadow
  ctx.shadowColor = "rgba(0,0,0,0.6)";
  ctx.shadowBlur = 4;
  ctx.shadowOffsetX = 1;
  ctx.shadowOffsetY = 2;

  // White fill arrow
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x, y + size);
  ctx.lineTo(x + size * 0.3, y + size * 0.7);
  ctx.lineTo(x + size * 0.5, y + size);
  ctx.lineTo(x + size * 0.6, y + size * 0.95);
  ctx.lineTo(x + size * 0.4, y + size * 0.65);
  ctx.lineTo(x + size * 0.7, y + size * 0.65);
  ctx.closePath();
  ctx.fillStyle = "white";
  ctx.fill();

  // Black stroke outline
  ctx.shadowColor = "transparent";
  ctx.strokeStyle = "rgba(0,0,0,0.85)";
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.restore();
}

export function useCanvasCursorRecorder(
  opts: CanvasCursorRecorderOptions
): CanvasCursorRecorderState & CanvasCursorRecorderActions {
  const {
    screenStream,
    frameRate = DEFAULT_FRAME_RATE,
    showCursor = true,
    cursorSize = 28,
  } = opts;
  const safeFrameRate = normalizeFrameRate(frameRate, DEFAULT_FRAME_RATE);

  const [canvasStream, setCanvasStream] = useState<MediaStream | null>(null);
  const [isCompositing, setIsCompositing] = useState(false);
  const [mousePos, setMousePos] = useState({ x: -100, y: -100 });

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const mousePosRef = useRef({ x: -100, y: -100 });
  const streamRef = useRef<MediaStream | null>(null);
  const isCompositingRef = useRef(false);

  // Track mouse position globally during compositing
  useEffect(() => {
    const handleMouseMove = (e: MouseEvent) => {
      if (!isCompositingRef.current || !canvasRef.current) return;
      const canvas = canvasRef.current;
      const rect = canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) {
        // Canvas not in DOM — track absolute screen coords
        mousePosRef.current = { x: e.clientX, y: e.clientY };
        return;
      }
      // Map to canvas pixel space
      const scaleX = canvas.width / rect.width;
      const scaleY = canvas.height / rect.height;
      mousePosRef.current = {
        x: (e.clientX - rect.left) * scaleX,
        y: (e.clientY - rect.top) * scaleY,
      };
      setMousePos({ ...mousePosRef.current });
    };

    document.addEventListener("mousemove", handleMouseMove, { passive: true });
    return () => document.removeEventListener("mousemove", handleMouseMove);
  }, []);

  const startCompositing = useCallback(() => {
    if (!screenStream) {
      console.warn("[CanvasCursorRecorder] No screen stream provided");
      return;
    }

    const videoTrack = screenStream.getVideoTracks()[0];
    if (!videoTrack) {
      console.warn("[CanvasCursorRecorder] Screen stream has no video track");
      return;
    }

    const settings = videoTrack.getSettings();
    const width = settings.width || 1920;
    const height = settings.height || 1080;

    // Create off-screen canvas
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    canvasRef.current = canvas;

    // Create video element to pull frames from the stream
    const video = document.createElement("video");
    video.srcObject = screenStream;
    video.muted = true;
    video.playsInline = true;
    videoRef.current = video;

    video.play().then(() => {
      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      isCompositingRef.current = true;

      const renderLoop = () => {
        if (!isCompositingRef.current) return;

        // Draw the screen frame
        if (video.readyState >= video.HAVE_CURRENT_DATA) {
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        }

        // Draw custom cursor overlay
        if (showCursor) {
          const { x, y } = mousePosRef.current;
          if (x >= 0 && y >= 0) {
            drawCustomCursor(ctx, x, y, cursorSize);
          }
        }

        rafRef.current = requestAnimationFrame(renderLoop);
      };

      rafRef.current = requestAnimationFrame(renderLoop);

      // Capture the canvas as a stream
      const captureStream = canvas.captureStream(safeFrameRate);
      streamRef.current = captureStream;
      setCanvasStream(captureStream);
      setIsCompositing(true);

      console.log("[CanvasCursorRecorder] Canvas compositor started:", {
        width,
        height,
        frameRate: safeFrameRate,
        showCursor,
      });
    }).catch((err) => {
      console.error("[CanvasCursorRecorder] Failed to start video playback:", err);
    });
  }, [screenStream, safeFrameRate, showCursor, cursorSize]);

  const stopCompositing = useCallback(() => {
    isCompositingRef.current = false;

    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }

    if (videoRef.current) {
      videoRef.current.pause();
      videoRef.current.srcObject = null;
      videoRef.current = null;
    }

    streamRef.current?.getTracks().forEach(t => t.stop());
    streamRef.current = null;
    canvasRef.current = null;

    setCanvasStream(null);
    setIsCompositing(false);

    console.log("[CanvasCursorRecorder] Canvas compositor stopped");
  }, []);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      isCompositingRef.current = false;
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      streamRef.current?.getTracks().forEach(t => t.stop());
    };
  }, []);

  return {
    canvasStream,
    isCompositing,
    mousePos,
    startCompositing,
    stopCompositing,
  };
}
