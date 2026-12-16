/**
 * useWebcamSegmentation
 *
 * Background blur for the live camera. Each camera frame goes through the
 * shared person segmenter (`lib/personSegmenter`), and the result — blurred
 * background, sharp person — becomes a new camera MediaStream that replaces the
 * raw one everywhere: the setup-panel preview, the recorder preview, and the
 * camera recorder (so camera.webm has the blur baked in).
 *
 *   const { processedStream, isReady, enable, disable } = useWebcamSegmentation();
 *   // use `processedStream ?? webcamStream`
 *
 * Frame pump
 * ──────────
 * Preferred (Chromium/Electron): MediaStreamTrackProcessor reads raw frames and
 * a MediaStreamTrackGenerator emits the blurred ones with the original
 * timestamps. Neither depends on the page painting, so the camera keeps moving
 * while the main window is minimised to the floating controls (an rAF loop
 * stops there, which froze the camera in the recording).
 *
 * Fallback: hidden <video> → timer loop → canvas.captureStream().
 */

import { useRef, useState, useCallback, useEffect } from "react";
import { preloadPersonSegmenter, segmentPerson } from "@/lib/personSegmenter";

export interface WebcamSegmentationOptions {
  /** Blur radius in pixels at 720p camera height; scaled to the camera. Default: 12 */
  blurRadius?: number;
  /** Output FPS for the fallback pump. Default: 30 */
  fps?: number;
}

export interface WebcamSegmentationInstance {
  /** The blurred camera stream. null until blur is running. */
  processedStream: MediaStream | null;
  /** True once the model is loaded and blurred frames are flowing. */
  isReady: boolean;
  /** True if blur is on (possibly still loading). */
  isEnabled: boolean;
  /** Last error, e.g. the model failed to load. Cleared by enable(). */
  error: string | null;
  /** Start background blur with the given raw webcam stream. */
  enable: (rawStream: MediaStream) => void;
  /** Stop background blur and fall back to the raw stream. */
  disable: () => void;
}

type TrackProcessorCtor = new (init: { track: MediaStreamTrack }) => {
  readable: ReadableStream<VideoFrame>;
};
type TrackGeneratorCtor = new (init: { kind: "video" }) => MediaStreamTrack & {
  writable: WritableStream<VideoFrame>;
};

function insertableStreams(): { Processor: TrackProcessorCtor; Generator: TrackGeneratorCtor } | null {
  const g = globalThis as unknown as {
    MediaStreamTrackProcessor?: TrackProcessorCtor;
    MediaStreamTrackGenerator?: TrackGeneratorCtor;
  };
  if (typeof g.MediaStreamTrackProcessor !== "function") return null;
  if (typeof g.MediaStreamTrackGenerator !== "function") return null;
  if (typeof VideoFrame === "undefined") return null;
  return { Processor: g.MediaStreamTrackProcessor, Generator: g.MediaStreamTrackGenerator };
}

let bgCanvas: HTMLCanvasElement | null = null;
let smallCanvas: HTMLCanvasElement | null = null;

/**
 * Composite one frame: sharp person over a blurred background. The background
 * is blurred with the person cut out first, so the person's colours don't
 * bleed into a halo around them; a blurred copy of the full frame sits
 * underneath to fill the hole the cut leaves near their outline.
 */
function drawBlurred(
  ctx: CanvasRenderingContext2D,
  mask: CanvasImageSource,
  image: CanvasImageSource,
  w: number,
  h: number,
  blurPx: number
) {
  if (!bgCanvas) bgCanvas = document.createElement("canvas");
  if (bgCanvas.width !== w) bgCanvas.width = w;
  if (bgCanvas.height !== h) bgCanvas.height = h;
  const bg = bgCanvas.getContext("2d")!;
  bg.save();
  bg.globalCompositeOperation = "copy";
  bg.drawImage(image, 0, 0, w, h);
  bg.globalCompositeOperation = "destination-out";
  bg.drawImage(mask, 0, 0, w, h);
  bg.restore();

  // Blur at quarter size (looks the same, far cheaper), drawn slightly
  // oversized so the blur doesn't pull dark edges in, then scaled back up.
  if (!smallCanvas) smallCanvas = document.createElement("canvas");
  const sw = Math.max(8, Math.round(w / 4));
  const sh = Math.max(8, Math.round(h / 4));
  if (smallCanvas.width !== sw) smallCanvas.width = sw;
  if (smallCanvas.height !== sh) smallCanvas.height = sh;
  const small = smallCanvas.getContext("2d")!;
  const r = Math.max(1, blurPx / 4);
  const m = r * 2;
  small.save();
  small.globalCompositeOperation = "copy";
  small.filter = `blur(${r * 1.5}px)`;
  small.drawImage(image, -m, -m, sw + m * 2, sh + m * 2);
  small.globalCompositeOperation = "source-over";
  small.filter = `blur(${r}px)`;
  small.drawImage(bgCanvas, -m, -m, sw + m * 2, sh + m * 2);
  small.drawImage(bgCanvas, -m, -m, sw + m * 2, sh + m * 2);
  small.restore();
  ctx.save();
  ctx.globalCompositeOperation = "copy";
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(smallCanvas, 0, 0, w, h);
  ctx.globalCompositeOperation = "source-over";
  // Sharp person on top.
  bg.save();
  bg.globalCompositeOperation = "copy";
  bg.drawImage(image, 0, 0, w, h);
  bg.globalCompositeOperation = "destination-in";
  bg.drawImage(mask, 0, 0, w, h);
  bg.restore();
  ctx.drawImage(bgCanvas, 0, 0, w, h);
  ctx.restore();
}

export function useWebcamSegmentation(
  opts: WebcamSegmentationOptions = {}
): WebcamSegmentationInstance {
  const { blurRadius = 12, fps = 30 } = opts;

  const [processedStream, setProcessedStream] = useState<MediaStream | null>(null);
  const [isReady, setIsReady] = useState(false);
  const [isEnabled, setIsEnabled] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Each enable() gets a generation; anything from an older one stops itself.
  const genRef = useRef(0);
  const cleanupRef = useRef<(() => void) | null>(null);

  const teardown = useCallback(() => {
    genRef.current += 1;
    cleanupRef.current?.();
    cleanupRef.current = null;
    setProcessedStream(null);
    setIsReady(false);
    setIsEnabled(false);
  }, []);

  const disable = useCallback(() => teardown(), [teardown]);

  const enable = useCallback(
    (rawStream: MediaStream) => {
      teardown();
      const gen = genRef.current;
      const alive = () => genRef.current === gen;
      setIsEnabled(true);
      setError(null);

      const rawTrack = rawStream.getVideoTracks()[0];
      if (!rawTrack) {
        setIsEnabled(false);
        return;
      }
      const settings = rawTrack.getSettings?.() ?? {};
      let w = (settings.width as number) || 640;
      let h = (settings.height as number) || 480;

      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d")!;
      // The model reads from this canvas (it only accepts DOM sources).
      const input = document.createElement("canvas");
      input.width = w;
      input.height = h;
      const inputCtx = input.getContext("2d")!;

      const resize = (fw: number, fh: number) => {
        if (fw === w && fh === h) return;
        w = canvas.width = input.width = fw;
        h = canvas.height = input.height = fh;
      };
      const blurPx = () => Math.max(4, Math.round((blurRadius * h) / 720 * 1.4));

      /** Blur `source` into `canvas`; false if there was no mask. */
      const process = async (source: CanvasImageSource): Promise<boolean> => {
        inputCtx.drawImage(source, 0, 0, w, h);
        return segmentPerson(input, (mask) => drawBlurred(ctx, mask, input, w, h, blurPx()));
      };

      const fail = (err: unknown) => {
        if (!alive()) return;
        console.warn("[blur] background blur stopped:", err);
        setError(err instanceof Error ? err.message : String(err));
        teardown();
      };

      const ins = insertableStreams();
      void preloadPersonSegmenter()
        .then(async () => {
          if (!alive()) return;
          if (ins) {
            // ── Insertable streams pump ───────────────────────────────────
            const processor = new ins.Processor({ track: rawTrack.clone() });
            const generator = new ins.Generator({ kind: "video" });
            const reader = processor.readable.getReader();
            const writer = generator.writable.getWriter();
            const out = new MediaStream([generator]);
            let stopped = false;
            cleanupRef.current = () => {
              stopped = true;
              reader.cancel().catch(() => undefined);
              writer.close().catch(() => undefined);
              generator.stop();
            };
            setProcessedStream(out);
            let first = true;
            while (!stopped && alive()) {
              const { value: frame, done } = await reader.read();
              if (done || !frame) break;
              try {
                resize(frame.displayWidth, frame.displayHeight);
                const ok = await process(frame);
                if (stopped || !alive()) break;
                // No mask yet: pass the raw frame through rather than drop it.
                const outFrame = ok
                  ? new VideoFrame(canvas, { timestamp: frame.timestamp, duration: frame.duration ?? undefined })
                  : new VideoFrame(frame, { timestamp: frame.timestamp });
                await writer.write(outFrame);
                if (ok && first) {
                  first = false;
                  setIsReady(true);
                }
              } finally {
                frame.close();
              }
            }
            return;
          }

          // ── Fallback pump: hidden video + timer + captureStream ─────────
          const video = document.createElement("video");
          video.srcObject = rawStream;
          video.muted = true;
          video.playsInline = true;
          await video.play();
          if (!alive()) return;
          let timer: ReturnType<typeof setTimeout> | null = null;
          let lastTime = -1;
          cleanupRef.current = () => {
            if (timer) clearTimeout(timer);
            video.pause();
            video.srcObject = null;
          };
          const outStream = canvas.captureStream(fps);
          let first = true;
          const tick = async () => {
            if (!alive()) return;
            const started = performance.now();
            if (video.readyState >= 2 && video.currentTime !== lastTime) {
              lastTime = video.currentTime;
              resize(video.videoWidth || w, video.videoHeight || h);
              const ok = await process(video).catch(() => false);
              if (ok && first && alive()) {
                first = false;
                setProcessedStream(outStream);
                setIsReady(true);
              }
            }
            // setTimeout keeps running in a hidden window (backgroundThrottling
            // is off in Electron); rAF would not.
            timer = setTimeout(tick, Math.max(0, 1000 / fps - (performance.now() - started)));
          };
          void tick();
        })
        .catch(fail);
    },
    [blurRadius, fps, teardown]
  );

  useEffect(() => () => teardown(), [teardown]);

  return { processedStream, isReady, isEnabled, error, enable, disable };
}
