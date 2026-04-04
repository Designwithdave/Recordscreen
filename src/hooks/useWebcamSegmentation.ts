/**
 * useWebcamSegmentation
 *
 * Wraps MediaPipe SelfieSegmentation to produce a real-time background-blurred
 * webcam canvas stream.  The original webcam MediaStream is fed frame-by-frame
 * into the model; the result (blurred BG + sharp person) is composited onto a
 * hidden canvas whose captureStream() replaces the raw webcam stream for the
 * recording compositor.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 *  Usage
 * ─────────────────────────────────────────────────────────────────────────────
 *
 *   const { processedStream, isReady, enable, disable } = useWebcamSegmentation();
 *
 *   // Pass `processedStream ?? webcamStream` to the compositor
 *   // Call `enable(rawWebcamStream)` to activate background blur
 *   // Call `disable()` to stop and fall back to the raw stream
 *
 * ─────────────────────────────────────────────────────────────────────────────
 *  Architecture
 * ─────────────────────────────────────────────────────────────────────────────
 *
 *   rawWebcamStream ──► hidden <video> ──► segmentation.send() each rAF
 *                                              │
 *                              onResults callback draws to hidden <canvas>:
 *                                  1. ctx.filter = "blur(12px)" → drawImage (full frame)
 *                                  2. destination-in → drawImage(segmentationMask)
 *                                  3. restore → drawImage (sharp person)
 *                              │
 *                          canvas.captureStream(fps) ──► processedStream
 */

import { useRef, useState, useCallback, useEffect } from "react";

// Dynamic import for @mediapipe/selfie_segmentation to avoid SSR/build issues
type SelfieSegmentationType = import("@mediapipe/selfie_segmentation").SelfieSegmentation;
type ResultsType = import("@mediapipe/selfie_segmentation").Results;

export interface WebcamSegmentationOptions {
  /** Blur radius in CSS pixels applied to the background layer. Default: 12 */
  blurRadius?: number;
  /** Canvas output FPS. Default: 30 */
  fps?: number;
}

export interface WebcamSegmentationInstance {
  /** The processed canvas stream (background blurred). null until `enable()` is called. */
  processedStream: MediaStream | null;
  /** True once the MediaPipe model is loaded and the canvas is running. */
  isReady: boolean;
  /** True if segmentation is currently active (enabled). */
  isEnabled: boolean;
  /** Start background blur with the given raw webcam stream. */
  enable: (rawStream: MediaStream) => void;
  /** Stop background blur and tear down the pipeline. */
  disable: () => void;
}

export function useWebcamSegmentation(
  opts: WebcamSegmentationOptions = {}
): WebcamSegmentationInstance {
  const { blurRadius = 12, fps = 30 } = opts;

  const [processedStream, setProcessedStream] = useState<MediaStream | null>(null);
  const [isReady, setIsReady] = useState(false);
  const [isEnabled, setIsEnabled] = useState(false);

  // Internals
  const segRef = useRef<SelfieSegmentationType | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const runningRef = useRef(false);
  const streamRef = useRef<MediaStream | null>(null);

  // Clean up everything
  const teardown = useCallback(() => {
    runningRef.current = false;
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (segRef.current) {
      try {
        segRef.current.close();
      } catch {}
      segRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
      videoRef.current = null;
    }
    canvasRef.current = null;
    streamRef.current = null;
    setProcessedStream(null);
    setIsReady(false);
    setIsEnabled(false);
  }, []);

  const disable = useCallback(() => {
    teardown();
  }, [teardown]);

  const enable = useCallback(
    async (rawStream: MediaStream) => {
      // Tear down any previous instance
      teardown();

      setIsEnabled(true);

      // ── Build canvas sized to webcam track ───────────────────────────────────
      const videoTrack = rawStream.getVideoTracks()[0];
      const settings = videoTrack?.getSettings?.() ?? {};
      const w = (settings.width as number) ?? 640;
      const h = (settings.height as number) ?? 480;

      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      canvasRef.current = canvas;

      const ctx = canvas.getContext("2d")!;

      // ── Build hidden video element to feed frames ────────────────────────────
      const video = document.createElement("video");
      video.srcObject = rawStream;
      video.muted = true;
      video.playsInline = true;
      videoRef.current = video;

      // ── Load MediaPipe SelfieSegmentation ────────────────────────────────────
      const { SelfieSegmentation } = await import(
        "@mediapipe/selfie_segmentation"
      );

      const seg = new SelfieSegmentation({
        locateFile: (file: string) =>
          `https://cdn.jsdelivr.net/npm/@mediapipe/selfie_segmentation/${file}`,
      });

      seg.setOptions({
        modelSelection: 1, // quality model
      });

      // ── onResults: composite blurred BG + sharp person ───────────────────────
      seg.onResults((results: ResultsType) => {
        if (!runningRef.current) return;
        const { segmentationMask, image } = results;

        // Step 1: Clear canvas
        ctx.clearRect(0, 0, w, h);

        // Step 2: Draw the sharp person masked by segmentation
        ctx.save();
        ctx.filter = "none";
        ctx.globalCompositeOperation = "source-over";
        // Apply mask clip via drawImage of mask as destination-in
        ctx.drawImage(image, 0, 0, w, h);
        ctx.globalCompositeOperation = "destination-in";
        ctx.drawImage(segmentationMask, 0, 0, w, h);
        ctx.restore();

        // Step 3: Draw blurred background underneath the person
        ctx.save();
        ctx.filter = `blur(${blurRadius}px)`;
        ctx.globalCompositeOperation = "destination-over";
        ctx.drawImage(image, 0, 0, w, h);
        ctx.restore();

        // Reset composite mode
        ctx.globalCompositeOperation = "source-over";
        ctx.filter = "none";
      });

      segRef.current = seg;

      // ── rAF send loop ─────────────────────────────────────────────────────────
      runningRef.current = true;

      const sendFrame = async () => {
        if (!runningRef.current || !segRef.current || !videoRef.current) return;
        if (videoRef.current.readyState >= 2) {
          try {
            await segRef.current.send({ image: videoRef.current });
          } catch {
            // Ignore transient send errors
          }
        }
        rafRef.current = requestAnimationFrame(sendFrame);
      };

      await video.play();
      sendFrame();

      // ── Expose the canvas stream ──────────────────────────────────────────────
      const outStream = canvas.captureStream(fps);
      streamRef.current = outStream;
      setProcessedStream(outStream);
      setIsReady(true);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [blurRadius, fps, teardown]
  );

  // Auto-teardown on unmount
  useEffect(() => () => teardown(), [teardown]);

  return { processedStream, isReady, isEnabled, enable, disable };
}
