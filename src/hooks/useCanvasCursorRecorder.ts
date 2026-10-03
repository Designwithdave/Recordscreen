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
import { RealtimeCursorSmoother } from "@/motion/CursorSmoothingEngine";
import { DEFAULT_SMOOTHING_CONFIG, type CursorSmoothingConfigInput } from "@/motion/motionTypes";
import { createZoomEngineState, updateZoomEngine, type ZoomEngineConfig, type ZoomPresetId } from "@/zoom-engine";
import { useGlobalKeyboardHook } from "@/zoom-engine/mouse-hook";

export interface CanvasCursorRecorderOptions {
  /** The screen MediaStream to composite */
  screenStream: MediaStream | null;
  /** Target frame rate for canvas compositing */
  frameRate?: number;
  /** Whether to show the custom cursor overlay */
  showCursor?: boolean;
  /** Cursor size in pixels */
  cursorSize?: number;
  /** Optional realtime cursor smoothing applied before canvas compositing. */
  smoothingConfig?: CursorSmoothingConfigInput;
  zoomPreset?: ZoomPresetId;
  zoomConfig?: ZoomEngineConfig;
  /** Cursor style for the composited overlay */
  cursorStyle?: "default" | "dot" | "ring" | "custom-svg";
  /** Cursor fill color */
  cursorColor?: string;
  /** Accent color (used by ring style) */
  accentColor?: string;
  /** Optional cursor-pack SVG used by the browser fallback compositor. */
  cursorSvg?: string | null;
  cursorSvgWidth?: number;
  cursorSvgHeight?: number;
  cursorHotspotX?: number;
  cursorHotspotY?: number;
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

/** Draws a custom vector cursor at the given position */
function drawCustomCursor(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  style: "default" | "dot" | "ring" | "custom-svg" = "default",
  color = "#ffffff",
  accentColor = "#fbbf24"
) {
  ctx.save();

  // Drop shadow
  ctx.shadowColor = "rgba(0,0,0,0.6)";
  ctx.shadowBlur = 4;
  ctx.shadowOffsetX = 1;
  ctx.shadowOffsetY = 2;

  ctx.fillStyle = color;
  ctx.strokeStyle = style === "ring" ? accentColor : "rgba(0,0,0,0.85)";
  ctx.lineWidth = Math.max(1, size * 0.07);

  ctx.beginPath();
  if (style === "dot") {
    ctx.arc(x, y, size * 0.35, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  } else if (style === "ring") {
    ctx.arc(x, y, size * 0.45, 0, Math.PI * 2);
    ctx.lineWidth = Math.max(2, size * 0.1);
    ctx.stroke();
  } else {
    // Default arrow (also used as fallback for custom-svg)
    ctx.moveTo(x, y);
    ctx.lineTo(x, y + size);
    ctx.lineTo(x + size * 0.3, y + size * 0.7);
    ctx.lineTo(x + size * 0.5, y + size);
    ctx.lineTo(x + size * 0.6, y + size * 0.95);
    ctx.lineTo(x + size * 0.4, y + size * 0.65);
    ctx.lineTo(x + size * 0.7, y + size * 0.65);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }

  ctx.restore();
}

function drawCursorPackImage(
  ctx: CanvasRenderingContext2D,
  image: HTMLImageElement,
  x: number,
  y: number,
  width: number,
  sourceWidth: number,
  sourceHeight: number,
  hotspotX: number,
  hotspotY: number,
): void {
  const height = width * (sourceHeight / Math.max(1, sourceWidth));
  ctx.save();
  ctx.shadowColor = "rgba(0,0,0,0.6)";
  ctx.shadowBlur = 4;
  ctx.shadowOffsetX = 1;
  ctx.shadowOffsetY = 2;
  ctx.drawImage(image, x - width * hotspotX, y - height * hotspotY, width, height);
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
    smoothingConfig,
    zoomPreset = "off",
    zoomConfig,
    cursorStyle = "default",
    cursorColor = "#ffffff",
    accentColor = "#fbbf24",
    cursorSvg = null,
    cursorSvgWidth = 24,
    cursorSvgHeight = 24,
    cursorHotspotX = 0,
    cursorHotspotY = 0,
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
  const smootherRef = useRef<RealtimeCursorSmoother | null>(null);
  const smoothingConfigRef = useRef(smoothingConfig);
  smoothingConfigRef.current = smoothingConfig;
  const zoomStateRef = useRef(createZoomEngineState(zoomPreset));
  const zoomPresetRef = useRef(zoomPreset);
  const zoomConfigRef = useRef(zoomConfig);
  const cursorImageRef = useRef<HTMLImageElement | null>(null);
  const cursorImageKeyRef = useRef<string | null>(null);
  zoomPresetRef.current = zoomPreset;
  zoomConfigRef.current = zoomConfig;

  useEffect(() => {
    cursorImageRef.current = null;
    cursorImageKeyRef.current = cursorSvg;
    if (!cursorSvg) return;

    const image = new Image();
    image.onload = () => {
      if (cursorImageKeyRef.current === cursorSvg) cursorImageRef.current = image;
    };
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(cursorSvg)}`;

    return () => {
      image.onload = null;
      if (cursorImageKeyRef.current === cursorSvg) cursorImageRef.current = null;
    };
  }, [cursorSvg]);

  // Track mouse position globally during compositing
  useEffect(() => {
    const handleMouseMove = (e: MouseEvent) => {
      if (!isCompositingRef.current || !canvasRef.current) return;
      const canvas = canvasRef.current;
      const rect = canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) {
        // Canvas not in DOM — track absolute screen coords
        mousePosRef.current = { x: e.clientX, y: e.clientY };
        zoomStateRef.current.cursorScreenX = Math.max(0, Math.min(widthRef.current, e.clientX));
        zoomStateRef.current.cursorScreenY = Math.max(0, Math.min(heightRef.current, e.clientY));
        return;
      }
      // Map to canvas pixel space
      const scaleX = canvas.width / rect.width;
      const scaleY = canvas.height / rect.height;
      const nextPosition = { x: (e.clientX - rect.left) * scaleX, y: (e.clientY - rect.top) * scaleY };
      zoomStateRef.current.cursorScreenX = Math.max(0, Math.min(widthRef.current, nextPosition.x));
      zoomStateRef.current.cursorScreenY = Math.max(0, Math.min(heightRef.current, nextPosition.y));
      if (!smootherRef.current) {
        smootherRef.current = new RealtimeCursorSmoother({
          ...DEFAULT_SMOOTHING_CONFIG,
          ...smoothingConfigRef.current,
          mode: "realtime",
        });
      }
      const smoothed = smootherRef.current.push({
        ...nextPosition,
        timestamp: performance.now() / 1000,
      });
      mousePosRef.current = { x: smoothed.position.x, y: smoothed.position.y };
      setMousePos({ ...mousePosRef.current });
    };

    document.addEventListener("mousemove", handleMouseMove, { passive: true });
    return () => document.removeEventListener("mousemove", handleMouseMove);
  }, []);

  const widthRef = useRef(1920);
  const heightRef = useRef(1080);

  useGlobalKeyboardHook(zoomConfig?.manualHotkey ?? "z", (pressed) => {
    zoomStateRef.current.isManualHotkeyPressed = pressed;
  });

  useEffect(() => {
    const down = () => {
      const current = zoomStateRef.current;
      current.previousClickTime = current.lastClickTime;
      current.lastClickTime = performance.now();
      current.isMouseDown = true;
    };
    const up = () => { zoomStateRef.current.isMouseDown = false; };
    window.addEventListener("mousedown", down, { passive: true });
    window.addEventListener("mouseup", up, { passive: true });
    return () => { window.removeEventListener("mousedown", down); window.removeEventListener("mouseup", up); };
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
    document.body.style.cursor = "none";
    smootherRef.current = new RealtimeCursorSmoother({
      ...DEFAULT_SMOOTHING_CONFIG,
      ...smoothingConfigRef.current,
      mode: "realtime",
    });
    const width = settings.width || 1920;
    const height = settings.height || 1080;
    widthRef.current = width;
    heightRef.current = height;
    zoomStateRef.current = createZoomEngineState(zoomPresetRef.current);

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

        const now = performance.now();
        const previous = zoomStateRef.current;
        previous.activePreset = zoomPresetRef.current;
        previous.deltaTime = 1 / safeFrameRate;
        const zoom = updateZoomEngine(previous, width, height, now, zoomConfigRef.current);
        zoomStateRef.current = zoom;

        // Draw the screen frame through the virtual camera. The source video
        // stays native-size; only this output texture is cropped and scaled.
        if (video.readyState >= video.HAVE_CURRENT_DATA) {
          const sourceW = width / zoom.zoom;
          const sourceH = height / zoom.zoom;
          ctx.imageSmoothingEnabled = true;
          ctx.drawImage(video, zoom.viewportX, zoom.viewportY, sourceW, sourceH, 0, 0, canvas.width, canvas.height);
          if (zoom.activePreset === "spotlight") {
            const radius = zoomConfigRef.current?.spotlightRadius ?? 140;
            const dim = zoomConfigRef.current?.spotlightDim ?? 0.4;
            const spotlightX = (zoom.cursorScreenX - zoom.viewportX) * zoom.zoom;
            const spotlightY = (zoom.cursorScreenY - zoom.viewportY) * zoom.zoom;
            const gradient = ctx.createRadialGradient(spotlightX, spotlightY, radius, spotlightX, spotlightY, radius + 80);
            gradient.addColorStop(0, "rgba(0,0,0,0)"); gradient.addColorStop(1, `rgba(0,0,0,${dim})`);
            ctx.fillStyle = gradient; ctx.fillRect(0, 0, canvas.width, canvas.height);
          }
        }

        // Draw custom cursor overlay
        if (showCursor) {
          const smoothed = smootherRef.current?.sample(performance.now() / 1000);
          const { x, y } = smoothed?.position ?? mousePosRef.current;
          if (x >= 0 && y >= 0) {
            const cursorX = zoom.activePreset === "off" ? x : (x - zoom.viewportX) * zoom.zoom;
            const cursorY = zoom.activePreset === "off" ? y : (y - zoom.viewportY) * zoom.zoom;
            const renderedSize = cursorSize * (zoom.activePreset === "off" ? 1 : zoom.zoom);
            if (cursorImageRef.current && cursorStyle === "default") {
              drawCursorPackImage(
                ctx,
                cursorImageRef.current,
                cursorX,
                cursorY,
                renderedSize,
                cursorSvgWidth,
                cursorSvgHeight,
                cursorHotspotX,
                cursorHotspotY,
              );
            } else {
              drawCustomCursor(ctx, cursorX, cursorY, renderedSize, cursorStyle, cursorColor, accentColor);
            }
            if (zoom.activePreset === "manual" && zoomStateRef.current.isManualHotkeyPressed) {
              ctx.beginPath(); ctx.arc(cursorX, cursorY, 22 * zoom.zoom, 0, Math.PI * 2); ctx.strokeStyle = "rgba(190,255,100,.8)"; ctx.lineWidth = 2; ctx.stroke();
            }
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
        cursorStyle,
        cursorColor,
        accentColor,
      });
    }).catch((err) => {
      console.error("[CanvasCursorRecorder] Failed to start video playback:", err);
    });
  }, [
    screenStream,
    safeFrameRate,
    showCursor,
    cursorSize,
    cursorStyle,
    cursorColor,
    accentColor,
    cursorSvgWidth,
    cursorSvgHeight,
    cursorHotspotX,
    cursorHotspotY,
  ]);

  const stopCompositing = useCallback(() => {
    isCompositingRef.current = false;
    smootherRef.current?.dispose();
    smootherRef.current = null;
    document.body.style.cursor = "";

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
      smootherRef.current?.dispose();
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
