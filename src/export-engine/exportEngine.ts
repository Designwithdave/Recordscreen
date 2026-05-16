import { legacyEventsToReplay } from "../lib/cursorReplay";
import type { CursorDataset, NativeEncodeResult } from "../lib/nativeBridge";
import type { CameraKeyframe } from "../lib/cameraKeyframes";
import type { SceneBackgroundFill } from "../lib/editorScene";
import type { ZoomKeyframe } from "../lib/zoomKeyframes";
import type {
  FFmpegExportResult,
  FFmpegExportOptions,
  FFmpegQualityPreset,
} from "../lib/ffmpegExport";
import type { ExportProgress } from "../lib/videoExportCompositor";
import { NativeExportEncoder } from "./encoder";

export interface ExportWorkerInitMessage {
  type: "init";
  payload: {
    width: number;
    height: number;
    cursorEvents: ReturnType<typeof legacyEventsToReplay>;
    zoomKeyframes: ZoomKeyframe[];
    cursorSizeFraction: number;
    showClickRipple: boolean;
    scenePaddingPx: number;
    backgroundFill: SceneBackgroundFill;
    shadowStrength: number;
    borderRadius: number;
    cameraShape: "circle" | "rounded";
    includeCamera: boolean;
    cameraKeyframes: CameraKeyframe[];
    cameraStartTime: number;
    cameraEndTime: number;
  };
}

export interface ExportWorkerRenderMessage {
  type: "render-frame";
  payload: {
    frameIndex: number;
    time: number;
    prevTime: number;
    screenFrame: ImageBitmap;
    screenWidth: number;
    screenHeight: number;
    cameraFrame?: ImageBitmap | null;
    cameraWidth?: number;
    cameraHeight?: number;
  };
}

export interface ExportWorkerAbortMessage {
  type: "abort";
}

export type ExportWorkerInboundMessage =
  | ExportWorkerInitMessage
  | ExportWorkerRenderMessage
  | ExportWorkerAbortMessage;

export interface ExportWorkerReadyMessage {
  type: "ready";
}

export interface ExportWorkerFrameRenderedMessage {
  type: "frame-rendered";
  payload: {
    frameIndex: number;
    buffer: ArrayBuffer;
  };
}

export interface ExportWorkerErrorMessage {
  type: "error";
  payload: {
    message: string;
  };
}

export type ExportWorkerOutboundMessage =
  | ExportWorkerReadyMessage
  | ExportWorkerFrameRenderedMessage
  | ExportWorkerErrorMessage;

export interface NativeExportEngineConfig {
  videoElement: HTMLVideoElement;
  dataset: CursorDataset;
  keyframes: ZoomKeyframe[];
  options: FFmpegExportOptions;
  quality: FFmpegQualityPreset;
  totalFrames: number;
  fps: number;
  sourceClipStart: number;
  sourceClipDuration: number;
  playbackRate: number;
  onProgress?: (progress: ExportProgress) => void;
  signal?: AbortSignal;
}

function waitForMediaTime(
  media: HTMLMediaElement,
  targetTime: number
): Promise<void> {
  if (Math.abs(media.currentTime - targetTime) < 0.001) {
    return Promise.resolve();
  }

  return new Promise<void>((resolve) => {
    const timeout = setTimeout(() => resolve(), 200);
    const onSeeked = () => {
      clearTimeout(timeout);
      resolve();
    };

    media.addEventListener("seeked", onSeeked, { once: true });
    media.currentTime = targetTime;
  });
}

async function frameFromVideo(video: HTMLVideoElement): Promise<ImageBitmap> {
  return createImageBitmap(video);
}

function createWorker(): Worker {
  return new Worker(new URL("./worker.ts", import.meta.url), {
    type: "module",
  });
}

function awaitWorkerReady(worker: Worker): Promise<void> {
  return new Promise((resolve, reject) => {
    const onMessage = (event: MessageEvent<ExportWorkerOutboundMessage>) => {
      const message = event.data;
      if (message.type === "ready") {
        worker.removeEventListener("message", onMessage);
        worker.removeEventListener("error", onError);
        resolve();
      } else if (message.type === "error") {
        worker.removeEventListener("message", onMessage);
        worker.removeEventListener("error", onError);
        reject(new Error(message.payload.message));
      }
    };

    const onError = (event: ErrorEvent) => {
      worker.removeEventListener("message", onMessage);
      worker.removeEventListener("error", onError);
      reject(event.error ?? new Error(event.message));
    };

    worker.addEventListener("message", onMessage);
    worker.addEventListener("error", onError);
  });
}

function renderFrameInWorker(
  worker: Worker,
  message: ExportWorkerRenderMessage
): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const onMessage = (event: MessageEvent<ExportWorkerOutboundMessage>) => {
      const data = event.data;
      if (data.type === "frame-rendered") {
        if (data.payload.frameIndex !== message.payload.frameIndex) {
          return;
        }
        worker.removeEventListener("message", onMessage);
        worker.removeEventListener("error", onError);
        resolve(new Uint8Array(data.payload.buffer));
      } else if (data.type === "error") {
        worker.removeEventListener("message", onMessage);
        worker.removeEventListener("error", onError);
        reject(new Error(data.payload.message));
      }
    };

    const onError = (event: ErrorEvent) => {
      worker.removeEventListener("message", onMessage);
      worker.removeEventListener("error", onError);
      reject(event.error ?? new Error(event.message));
    };

    worker.addEventListener("message", onMessage);
    worker.addEventListener("error", onError);

    const transferables: Transferable[] = [message.payload.screenFrame];
    if (message.payload.cameraFrame) {
      transferables.push(message.payload.cameraFrame);
    }
    worker.postMessage(message, transferables);
  });
}

export async function exportVideoWithWorkerEngine(
  config: NativeExportEngineConfig
): Promise<FFmpegExportResult> {
  const {
    videoElement,
    dataset,
    keyframes,
    options,
    quality,
    totalFrames,
    fps,
    sourceClipStart,
    sourceClipDuration,
    playbackRate,
    onProgress,
    signal,
  } = config;
  const startMs = Date.now();
  const worker = createWorker();

  const audioSource =
    options.includeAudio && options.audioSourceBlob
      ? await options.audioSourceBlob.arrayBuffer().catch(() => null)
      : null;

  const encoder = new NativeExportEncoder({
    width: options.width,
    height: options.height,
    fps,
    quality,
    playbackRate,
    audioSource,
    audioStartTime: sourceClipStart,
    audioDuration: sourceClipDuration,
  });

  const abort = async () => {
    worker.postMessage({ type: "abort" satisfies ExportWorkerAbortMessage["type"] });
    worker.terminate();
    await encoder.cancel();
  };

  const checkAbort = () => {
    if (signal?.aborted) {
      throw new DOMException("Export cancelled", "AbortError");
    }
  };

  try {
    const initMessage: ExportWorkerInitMessage = {
      type: "init",
      payload: {
        width: options.width,
        height: options.height,
        cursorEvents: legacyEventsToReplay(
          dataset.samples.map((sample) => ({
            t: sample.t,
            x: sample.x,
            y: sample.y,
            click: sample.click,
          }))
        ),
        zoomKeyframes: keyframes,
        cursorSizeFraction: options.cursorSizeFraction,
        showClickRipple: options.showClickRipple,
        scenePaddingPx: options.scenePaddingPx,
        backgroundFill: options.backgroundFill,
        shadowStrength: options.shadowStrength,
        borderRadius: options.borderRadius,
        cameraShape: options.cameraShape,
        includeCamera: options.includeCamera,
        cameraKeyframes: options.cameraKeyframes,
        cameraStartTime: options.cameraStartTime,
        cameraEndTime: options.cameraEndTime,
      },
    };

    worker.postMessage(initMessage);
    await awaitWorkerReady(worker);
    checkAbort();

    await encoder.start();

    let prevTime = -1;
    for (let frameIndex = 0; frameIndex < totalFrames; frameIndex++) {
      checkAbort();

      const targetTime = sourceClipStart + (frameIndex / fps) * playbackRate;
      await waitForMediaTime(videoElement, targetTime);

      let cameraBitmap: ImageBitmap | null = null;
      let cameraWidth = 0;
      let cameraHeight = 0;

      if (
        options.includeCamera &&
        options.cameraVideoElement &&
        targetTime >= options.cameraStartTime &&
        targetTime <= options.cameraEndTime
      ) {
        await waitForMediaTime(options.cameraVideoElement, targetTime);
        cameraBitmap = await frameFromVideo(options.cameraVideoElement);
        cameraWidth =
          options.cameraVideoElement.videoWidth || options.width;
        cameraHeight =
          options.cameraVideoElement.videoHeight || options.height;
      }

      const screenBitmap = await frameFromVideo(videoElement);
      const frameBytes = await renderFrameInWorker(worker, {
        type: "render-frame",
        payload: {
          frameIndex,
          time: targetTime,
          prevTime,
          screenFrame: screenBitmap,
          screenWidth: videoElement.videoWidth || options.width,
          screenHeight: videoElement.videoHeight || options.height,
          cameraFrame: cameraBitmap,
          cameraWidth,
          cameraHeight,
        },
      });
      prevTime = targetTime;

      const ok = await encoder.addFrame(frameBytes);
      if (!ok) {
        break;
      }

      if (frameIndex % 10 === 0) {
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
      }

      const percentComplete = ((frameIndex + 1) / totalFrames) * 80;
      const elapsedMs = Date.now() - startMs;
      onProgress?.({
        currentFrame: frameIndex + 1,
        totalFrames,
        percentComplete,
        elapsedMs,
        estimatedRemainingMs:
          percentComplete > 0
            ? (elapsedMs / percentComplete) * (80 - percentComplete)
            : 0,
      });
    }

    const result: NativeEncodeResult = await encoder.finalize();
    const blob = new Blob([result.mp4], { type: "video/mp4" });
    const durationMs = Date.now() - startMs;

    onProgress?.({
      currentFrame: totalFrames,
      totalFrames,
      percentComplete: 100,
      elapsedMs: durationMs,
      estimatedRemainingMs: 0,
    });

    return {
      blob,
      mimeType: "video/mp4",
      durationMs,
      fileSizeBytes: blob.size,
    };
  } catch (error) {
    await abort();
    throw error;
  } finally {
    worker.terminate();
  }
}
