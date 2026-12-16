import { useEffect, useRef } from "react";
import { drawLayoutCamera } from "@/lib/cameraLayoutDraw";
import type { LayoutFrame } from "@/lib/cameraLayouts";
import { personMask } from "@/lib/personSegmenter";

/** Longest edge of the preview cutout canvas, in canvas pixels. */
const MAX_CANVAS_EDGE = 1280;

/**
 * Camera cutout in the editor preview: the person from the camera <video>
 * inside `sourceRef`, with the background removed, drawn by the same
 * `drawLayoutCamera` the export uses (same mask size, crop, mirror and shadow).
 *
 * Each new camera frame is copied, segmented, and drawn once the mask is
 * back, so the mask always matches the frame it is drawn over. Works while
 * playing, paused and scrubbing. `onReady(true)` fires after the first
 * cut-out frame, so the caller can keep the normal panel until then.
 */
export default function CutoutCameraCanvas({
  sourceRef,
  width,
  height,
  mirrored,
  active,
  cutout = 1,
  onReady,
  style,
}: {
  /** Element that contains the camera <video>. */
  sourceRef: React.RefObject<HTMLElement | null>;
  /** Size of the camera rect, in scene pixels (canvas renders at up to 2× for sharpness). */
  width: number;
  height: number;
  mirrored: boolean;
  active: boolean;
  /** Layout cutout amount (0..1); sets the shadow strength like the export. */
  cutout?: number;
  onReady?: (ready: boolean) => void;
  style?: React.CSSProperties;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const sizeRef = useRef({ width, height, mirrored, cutout });
  sizeRef.current = { width, height, mirrored, cutout };
  const onReadyRef = useRef(onReady);
  onReadyRef.current = onReady;

  useEffect(() => {
    if (!active) {
      onReadyRef.current?.(false);
      return;
    }
    let raf = 0;
    let busy = false;
    let cancelled = false;
    let ready = false;
    let lastKey = "";
    const frameCanvas = document.createElement("canvas");

    const loop = () => {
      raf = requestAnimationFrame(loop);
      if (busy) return;
      const video = sourceRef.current?.querySelector("video");
      const canvas = canvasRef.current;
      if (!video || !canvas || video.readyState < 2 || !video.videoWidth) return;
      const { width: w, height: h, mirrored: mirror, cutout: amount } = sizeRef.current;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const k = Math.min(dpr, MAX_CANVAS_EDGE / Math.max(w, h, 1));
      const cw = Math.max(1, Math.round(w * k));
      const ch = Math.max(1, Math.round(h * k));
      const key = `${video.currentTime}|${cw}x${ch}|${mirror}|${amount.toFixed(2)}`;
      if (key === lastKey) return;
      lastKey = key;

      const vw = video.videoWidth;
      const vh = video.videoHeight;
      if (frameCanvas.width !== vw) frameCanvas.width = vw;
      if (frameCanvas.height !== vh) frameCanvas.height = vh;
      frameCanvas.getContext("2d")!.drawImage(video, 0, 0, vw, vh);

      busy = true;
      void personMask(frameCanvas, vw, vh)
        .then((mask) => {
          if (cancelled || !mask) {
            mask?.close();
            return;
          }
          if (canvas.width !== cw) canvas.width = cw;
          if (canvas.height !== ch) canvas.height = ch;
          const ctx = canvas.getContext("2d")!;
          ctx.clearRect(0, 0, cw, ch);
          const frame: LayoutFrame = {
            screen: { scale: 1, tx: 0, ty: 0, opacity: 1 },
            camera: { rect: { x: 0, y: 0, width: cw, height: ch }, radius: 0, opacity: 1, cutout: Math.max(0.001, amount) },
          };
          drawLayoutCamera(ctx, frame, frameCanvas, vw, vh, cw, mirror, {
            image: mask,
            width: mask.width,
            height: mask.height,
          });
          mask.close();
          if (!ready) {
            ready = true;
            onReadyRef.current?.(true);
          }
        })
        .finally(() => {
          busy = false;
        });
    };
    raf = requestAnimationFrame(loop);
    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
    };
  }, [active, sourceRef]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      style={{ position: "absolute", inset: 0, width: "100%", height: "100%", pointerEvents: "none", ...style }}
    />
  );
}
