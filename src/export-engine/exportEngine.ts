import { legacyEventsToReplay } from "../lib/cursorReplay";
import {
  nativeBridge,
  type CursorDataset,
  type NativeEncodeResult,
} from "../lib/nativeBridge";
import type { CameraKeyframe } from "../lib/cameraKeyframes";
import type { CameraMotionKeyframe } from "../features/editor/camera/cameraMotionTypes";
import type { SceneBackgroundFill, ShaderConfig, BackgroundMode } from "../lib/editorScene";
import type { ZoomKeyframe } from "../lib/zoomKeyframes";
import type {
  FFmpegExportResult,
  FFmpegExportOptions,
  FFmpegQualityPreset,
} from "../lib/ffmpegExport";
import type { ExportProgress } from "../lib/videoExportCompositor";
import type { CursorSettings } from "../lib/cursorSettings";
import {
  NativeExportEncoder,
  WebCodecsExportEncoder,
  resolveWebCodecsEncodedConfig,
  type WebCodecsExportConfig,
} from "./encoder";
import { renderShaderToBitmap } from "../lib/shaderSnapshot";

type ExportFrameSource = ImageBitmap | VideoFrame;

type ExportPerformanceMetrics = {
  pipeline: "webcodecs" | "rgba";
  framesRendered: number;
  totalRenderMs: number;
};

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
    backgroundMode?: BackgroundMode;
    shaderConfig?: ShaderConfig;
    shaderBackgroundImage?: ImageBitmap | null;
    shadowStrength: number;
    borderRadius: number;
    cameraShape: "circle" | "rounded";
    includeCamera: boolean;
    cameraKeyframes: CameraKeyframe[];
    cameraStartTime: number;
    cameraEndTime: number;
    outputMode?: "rgba" | "video-frame";
    exportQuality: FFmpegQualityPreset;
    /** Cursor appearance settings */
    cursorSettings?: CursorSettings;
    /** Cursor pack ID for themed cursor rendering */
    cursorPackId?: string | null;
    /** Camera motion keyframes for auto-focus cursor tracking */
    cameraMotionKeyframes?: CameraMotionKeyframe[];
    /** Background effects (blur, brightness, contrast, saturation) */
    backgroundEffects?: import("../lib/editorScene").BackgroundEffects;
    /** Glass layer config for export compositing */
    glass?: import("../lib/editorScene").GlassLayerConfig;
  };
}

export interface ExportWorkerRenderMessage {
  type: "render-frame";
  payload: {
    frameIndex: number;
    time: number;
    prevTime: number;
    outputTimestampUs?: number;
    screenFrame: ExportFrameSource;
    screenWidth: number;
    screenHeight: number;
    cameraFrame?: ExportFrameSource | null;
    cameraWidth?: number;
    cameraHeight?: number;
    /** Per-frame shader background bitmap (animated shader support). */
    shaderFrame?: ImageBitmap | null;
  };
}

export interface ExportWorkerAbortMessage {
  type: "abort";
}

const BATCH_SIZE = 8;

interface BatchFrameRaw {
  frameIndex: number;
  time: number;
  prevTime: number;
  screenFrame: ExportFrameSource;
  screenWidth: number;
  screenHeight: number;
  cameraFrame: ExportFrameSource | null;
  cameraWidth: number;
  cameraHeight: number;
  shaderFrame?: ImageBitmap | null;
}

interface BatchFrameVideo {
  frameIndex: number;
  time: number;
  prevTime: number;
  outputTimestampUs: number;
  screenFrame: ExportFrameSource;
  screenWidth: number;
  screenHeight: number;
  cameraFrame: ExportFrameSource | null;
  cameraWidth: number;
  cameraHeight: number;
  shaderFrame?: ImageBitmap | null;
}

export interface ExportWorkerBatchRenderMessage {
  type: "render-batch";
  payload: {
    frames: {
      frameIndex: number;
      time: number;
      prevTime: number;
      screenFrame: ExportFrameSource;
      screenWidth: number;
      screenHeight: number;
      cameraFrame?: ExportFrameSource | null;
      cameraWidth?: number;
      cameraHeight?: number;
      shaderFrame?: ImageBitmap | null;
    }[];
  };
}

export interface ExportWorkerBatchVideoRenderMessage {
  type: "render-batch-video";
  payload: {
    frames: {
      frameIndex: number;
      time: number;
      prevTime: number;
      outputTimestampUs?: number;
      screenFrame: ExportFrameSource;
      screenWidth: number;
      screenHeight: number;
      cameraFrame?: ExportFrameSource | null;
      cameraWidth?: number;
      cameraHeight?: number;
      shaderFrame?: ImageBitmap | null;
    }[];
  };
}

export type ExportWorkerInboundMessage =
  | ExportWorkerInitMessage
  | ExportWorkerRenderMessage
  | ExportWorkerBatchRenderMessage
  | ExportWorkerBatchVideoRenderMessage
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

export interface ExportWorkerVideoFrameRenderedMessage {
  type: "video-frame-rendered";
  payload: {
    frameIndex: number;
    frame: VideoFrame;
  };
}

export interface ExportWorkerBatchFramesRenderedMessage {
  type: "batch-frames-rendered";
  payload: {
    frames: {
      frameIndex: number;
      buffer: ArrayBuffer;
    }[];
  };
}

export interface ExportWorkerBatchVideoFramesRenderedMessage {
  type: "batch-video-frames-rendered";
  payload: {
    frames: {
      frameIndex: number;
      timestampUs: number;
      frame: VideoFrame;
    }[];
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
  | ExportWorkerVideoFrameRenderedMessage
  | ExportWorkerBatchFramesRenderedMessage
  | ExportWorkerBatchVideoFramesRenderedMessage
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
    const timeout = setTimeout(() => resolve(), 80);
    const onSeeked = () => {
      clearTimeout(timeout);
      resolve();
    };

    media.addEventListener("seeked", onSeeked, { once: true });
    media.currentTime = targetTime;
  });
}

async function frameFromVideo(
  video: HTMLVideoElement,
  time: number
): Promise<ExportFrameSource> {
  if (typeof VideoFrame !== "undefined") {
    try {
      return new VideoFrame(video, {
        timestamp: Math.max(0, Math.round(time * 1_000_000)),
      });
    } catch {
      // Fall back for runtimes that expose VideoFrame but cannot construct it
      // from an HTMLVideoElement in the current context.
    }
  }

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

    const transferables: Transferable[] = [
      message.payload.screenFrame as Transferable,
    ];
    if (message.payload.cameraFrame) {
      transferables.push(message.payload.cameraFrame as Transferable);
    }
    worker.postMessage(message, transferables);
  });
}

function renderVideoFrameInWorker(
  worker: Worker,
  message: ExportWorkerRenderMessage
): Promise<VideoFrame> {
  return new Promise((resolve, reject) => {
    const onMessage = (event: MessageEvent<ExportWorkerOutboundMessage>) => {
      const data = event.data;
      if (data.type === "video-frame-rendered") {
        if (data.payload.frameIndex !== message.payload.frameIndex) {
          return;
        }
        worker.removeEventListener("message", onMessage);
        worker.removeEventListener("error", onError);
        resolve(data.payload.frame);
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

    const transferables: Transferable[] = [
      message.payload.screenFrame as Transferable,
    ];
    if (message.payload.cameraFrame) {
      transferables.push(message.payload.cameraFrame as Transferable);
    }
    worker.postMessage(message, transferables);
  });
}

async function extractBatch(
  videoElement: HTMLVideoElement,
  cameraVideoElement: HTMLVideoElement | undefined,
  cameraOptions: {
    includeCamera: boolean;
    cameraStartTime: number;
    cameraEndTime: number;
    width: number;
  },
  batchStart: number,
  batchSize: number,
  sourceClipStart: number,
  fps: number,
  playbackRate: number,
  prevTimeStart: number,
  shaderConfig: ShaderConfig | undefined,
  exportWidth: number,
  exportHeight: number,
  signal?: AbortSignal
): Promise<{ frames: BatchFrameRaw[]; lastTime: number }> {
  const frames: BatchFrameRaw[] = [];
  let prevTime = prevTimeStart;

  for (let i = 0; i < batchSize; i++) {
    if (signal?.aborted) {
      throw new DOMException("Export cancelled", "AbortError");
    }

    const frameIndex = batchStart + i;
    const targetTime = sourceClipStart + (frameIndex / fps) * playbackRate;
    await waitForMediaTime(videoElement, targetTime);

    let cameraBitmap: ExportFrameSource | null = null;
    let cameraWidth = 0;
    let cameraHeight = 0;

    if (
      cameraOptions.includeCamera &&
      cameraVideoElement &&
      targetTime >= cameraOptions.cameraStartTime &&
      targetTime <= cameraOptions.cameraEndTime
    ) {
      await waitForMediaTime(cameraVideoElement, targetTime);
      cameraBitmap = await frameFromVideo(cameraVideoElement, targetTime);
      cameraWidth = cameraVideoElement.videoWidth || cameraOptions.width;
      cameraHeight = cameraVideoElement.videoHeight || cameraOptions.width;
    }

    let shaderFrame: ImageBitmap | null = null;
    if (shaderConfig) {
      try {
        const snapshot = await renderShaderToBitmap(shaderConfig, {
          width: exportWidth,
          height: exportHeight,
          time: targetTime,
        });
        if (!snapshot.fallback) {
          shaderFrame = snapshot.bitmap;
        }
      } catch {
        // Shader render failed; fall back to background fill.
      }
    }

    const screenBitmap = await frameFromVideo(videoElement, targetTime);
    frames.push({
      frameIndex,
      time: targetTime,
      prevTime,
      screenFrame: screenBitmap,
      screenWidth: videoElement.videoWidth || cameraOptions.width,
      screenHeight: videoElement.videoHeight || cameraOptions.width,
      cameraFrame: cameraBitmap,
      cameraWidth,
      cameraHeight,
      shaderFrame,
    });
    prevTime = targetTime;
  }

  return { frames, lastTime: prevTime };
}

async function extractBatchVideo(
  videoElement: HTMLVideoElement,
  cameraVideoElement: HTMLVideoElement | undefined,
  cameraOptions: {
    includeCamera: boolean;
    cameraStartTime: number;
    cameraEndTime: number;
    width: number;
  },
  batchStart: number,
  batchSize: number,
  sourceClipStart: number,
  fps: number,
  playbackRate: number,
  prevTimeStart: number,
  shaderConfig: ShaderConfig | undefined,
  exportWidth: number,
  exportHeight: number,
  signal?: AbortSignal
): Promise<{ frames: BatchFrameVideo[]; lastTime: number }> {
  const frames: BatchFrameVideo[] = [];
  let prevTime = prevTimeStart;

  for (let i = 0; i < batchSize; i++) {
    if (signal?.aborted) {
      throw new DOMException("Export cancelled", "AbortError");
    }

    const frameIndex = batchStart + i;
    const targetTime = sourceClipStart + (frameIndex / fps) * playbackRate;
    const outputTimestampUs = Math.round((frameIndex / fps) * 1_000_000);
    await waitForMediaTime(videoElement, targetTime);

    let cameraBitmap: ExportFrameSource | null = null;
    let cameraWidth = 0;
    let cameraHeight = 0;

    if (
      cameraOptions.includeCamera &&
      cameraVideoElement &&
      targetTime >= cameraOptions.cameraStartTime &&
      targetTime <= cameraOptions.cameraEndTime
    ) {
      await waitForMediaTime(cameraVideoElement, targetTime);
      cameraBitmap = await frameFromVideo(cameraVideoElement, targetTime);
      cameraWidth = cameraVideoElement.videoWidth || cameraOptions.width;
      cameraHeight = cameraVideoElement.videoHeight || cameraOptions.width;
    }

    let shaderFrame: ImageBitmap | null = null;
    if (shaderConfig) {
      try {
        const snapshot = await renderShaderToBitmap(shaderConfig, {
          width: exportWidth,
          height: exportHeight,
          time: targetTime,
        });
        if (!snapshot.fallback) {
          shaderFrame = snapshot.bitmap;
        }
      } catch {
        // Shader render failed; fall back to background fill.
      }
    }

    const screenBitmap = await frameFromVideo(videoElement, targetTime);
    frames.push({
      frameIndex,
      time: targetTime,
      prevTime,
      outputTimestampUs,
      screenFrame: screenBitmap,
      screenWidth: videoElement.videoWidth || cameraOptions.width,
      screenHeight: videoElement.videoHeight || cameraOptions.width,
      cameraFrame: cameraBitmap,
      cameraWidth,
      cameraHeight,
      shaderFrame,
    });
    prevTime = targetTime;
  }

  return { frames, lastTime: prevTime };
}

function renderBatchRaw(
  worker: Worker,
  batchFrames: BatchFrameRaw[]
): Promise<Uint8Array[]> {
  const firstIndex = batchFrames[0]?.frameIndex ?? -1;
  const lastIndex = batchFrames[batchFrames.length - 1]?.frameIndex ?? -1;

  return new Promise((resolve, reject) => {
    const onMessage = (event: MessageEvent<ExportWorkerOutboundMessage>) => {
      const data = event.data;
      if (data.type === "batch-frames-rendered") {
        if (
          data.payload.frames.length !== batchFrames.length ||
          data.payload.frames[0].frameIndex !== firstIndex ||
          data.payload.frames[data.payload.frames.length - 1].frameIndex !==
            lastIndex
        ) {
          return;
        }
        worker.removeEventListener("message", onMessage);
        worker.removeEventListener("error", onError);
        const sorted = [...data.payload.frames].sort(
          (a, b) => a.frameIndex - b.frameIndex
        );
        resolve(sorted.map((f) => new Uint8Array(f.buffer)));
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

    const transferables: Transferable[] = [];
    for (const f of batchFrames) {
      transferables.push(f.screenFrame as Transferable);
      if (f.cameraFrame) {
        transferables.push(f.cameraFrame as Transferable);
      }
      if (f.shaderFrame) {
        transferables.push(f.shaderFrame as Transferable);
      }
    }

    worker.postMessage(
      {
        type: "render-batch",
        payload: { frames: batchFrames },
      } satisfies ExportWorkerBatchRenderMessage,
      transferables
    );
  });
}

function renderBatchVideo(
  worker: Worker,
  batchFrames: BatchFrameVideo[]
): Promise<VideoFrame[]> {
  const firstIndex = batchFrames[0]?.frameIndex ?? -1;
  const lastIndex = batchFrames[batchFrames.length - 1]?.frameIndex ?? -1;

  return new Promise((resolve, reject) => {
    const onMessage = (event: MessageEvent<ExportWorkerOutboundMessage>) => {
      const data = event.data;
      if (data.type === "batch-video-frames-rendered") {
        if (
          data.payload.frames.length !== batchFrames.length ||
          data.payload.frames[0].frameIndex !== firstIndex ||
          data.payload.frames[data.payload.frames.length - 1].frameIndex !==
            lastIndex
        ) {
          return;
        }
        worker.removeEventListener("message", onMessage);
        worker.removeEventListener("error", onError);
        const sorted = [...data.payload.frames].sort(
          (a, b) => a.frameIndex - b.frameIndex
        );
        resolve(sorted.map((f) => f.frame));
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

    const transferables: Transferable[] = [];
    for (const f of batchFrames) {
      transferables.push(f.screenFrame as Transferable);
      if (f.cameraFrame) {
        transferables.push(f.cameraFrame as Transferable);
      }
      if (f.shaderFrame) {
        transferables.push(f.shaderFrame as Transferable);
      }
    }

    worker.postMessage(
      {
        type: "render-batch-video",
        payload: { frames: batchFrames },
      } satisfies ExportWorkerBatchVideoRenderMessage,
      transferables
    );
  });
}

export async function exportVideoWithWorkerEngine(
  config: NativeExportEngineConfig
): Promise<FFmpegExportResult> {
  const webCodecsConfig = await resolveWebCodecsEncodedConfig(
    config.options.width,
    config.options.height,
    config.fps,
    config.quality
  );

  if (webCodecsConfig) {
    try {
      return await exportVideoWithWebCodecsEngine(config, webCodecsConfig);
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") {
        throw error;
      }
      console.warn(
        "[ExportEngine] WebCodecs encoded export failed; falling back to raw RGBA export",
        error
      );
      await nativeBridge.abortEncoding();
    }
  }

  return exportVideoWithRawWorkerEngine(config);
}

async function exportVideoWithRawWorkerEngine(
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
            cursorType: sample.cursorType,
          }))
        ),
        zoomKeyframes: keyframes,
        cursorSizeFraction: options.cursorSizeFraction,
        showClickRipple: options.showClickRipple,
        scenePaddingPx: options.scenePaddingPx,
        backgroundFill: options.backgroundFill,
        backgroundMode: options.backgroundMode,
        shaderConfig: options.shaderConfig,
        shaderBackgroundImage: options.shaderBackgroundImage,
        shadowStrength: options.shadowStrength,
        borderRadius: options.borderRadius,
        cameraShape: options.cameraShape,
        includeCamera: options.includeCamera,
        cameraKeyframes: options.cameraKeyframes,
        cameraStartTime: options.cameraStartTime,
        cameraEndTime: options.cameraEndTime,
        exportQuality: quality,
        outputMode: "rgba",
        cursorSettings: options.cursorSettings,
        cursorPackId: options.cursorPackId,
        cameraMotionKeyframes: options.cameraMotionKeyframes,
        backgroundEffects: options.backgroundEffects,
        glass: options.glass,
      },
    };

    worker.postMessage(initMessage);
    await awaitWorkerReady(worker);
    checkAbort();

    await encoder.start();

    const cameraOptions = {
      includeCamera: options.includeCamera,
      cameraStartTime: options.cameraStartTime,
      cameraEndTime: options.cameraEndTime,
      width: options.width,
    };

    let currentBatch: BatchFrameRaw[] = [];
    let nextBatchPromise: Promise<{
      frames: BatchFrameRaw[];
      lastTime: number;
    }> | null = null;
    let prevTime = -1;
    let completedFrames = 0;

    const initialBatchSize = Math.min(BATCH_SIZE, totalFrames);
    const first = await extractBatch(
      videoElement,
      options.cameraVideoElement,
      cameraOptions,
      0,
      initialBatchSize,
      sourceClipStart,
      fps,
      playbackRate,
      prevTime,
      options.shaderConfig,
      options.width,
      options.height,
      signal
    );
    currentBatch = first.frames;
    prevTime = first.lastTime;

    while (currentBatch.length > 0) {
      checkAbort();

      const batchFrameIndex = completedFrames + currentBatch.length;

      if (batchFrameIndex < totalFrames) {
        const nextSize = Math.min(BATCH_SIZE, totalFrames - batchFrameIndex);
        nextBatchPromise = extractBatch(
          videoElement,
          options.cameraVideoElement,
          cameraOptions,
          batchFrameIndex,
          nextSize,
          sourceClipStart,
          fps,
          playbackRate,
          prevTime,
          options.shaderConfig,
          options.width,
          options.height,
          signal
        );
      }

      const rendered = await renderBatchRaw(worker, currentBatch);

      for (const frameBytes of rendered) {
        const ok = await encoder.addFrame(frameBytes);
        if (!ok) break;
      }

      completedFrames += currentBatch.length;
      currentBatch = [];

      if (nextBatchPromise) {
        const result = await nextBatchPromise;
        currentBatch = result.frames;
        prevTime = result.lastTime;
        nextBatchPromise = null;
      }

      const percentComplete = (completedFrames / totalFrames) * 80;
      const elapsedMs = Date.now() - startMs;
      onProgress?.({
        currentFrame: completedFrames,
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

async function exportVideoWithWebCodecsEngine(
  config: NativeExportEngineConfig,
  webCodecsConfig: WebCodecsExportConfig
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
  let encoder: WebCodecsExportEncoder | null = null;
  const metrics: ExportPerformanceMetrics = {
    pipeline: "webcodecs",
    framesRendered: 0,
    totalRenderMs: 0,
  };

  const audioSource =
    options.includeAudio && options.audioSourceBlob
      ? await options.audioSourceBlob.arrayBuffer().catch(() => null)
      : null;

  const abort = async () => {
    worker.postMessage({ type: "abort" satisfies ExportWorkerAbortMessage["type"] });
    worker.terminate();
    await encoder?.cancel();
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
            cursorType: sample.cursorType,
          }))
        ),
        zoomKeyframes: keyframes,
        cursorSizeFraction: options.cursorSizeFraction,
        showClickRipple: options.showClickRipple,
        scenePaddingPx: options.scenePaddingPx,
        backgroundFill: options.backgroundFill,
        backgroundMode: options.backgroundMode,
        shaderConfig: options.shaderConfig,
        shaderBackgroundImage: options.shaderBackgroundImage,
        shadowStrength: options.shadowStrength,
        borderRadius: options.borderRadius,
        cameraShape: options.cameraShape,
        includeCamera: options.includeCamera,
        cameraKeyframes: options.cameraKeyframes,
        cameraStartTime: options.cameraStartTime,
        cameraEndTime: options.cameraEndTime,
        exportQuality: quality,
        outputMode: "video-frame",
        cursorSettings: options.cursorSettings,
        cursorPackId: options.cursorPackId,
        cameraMotionKeyframes: options.cameraMotionKeyframes,
        backgroundEffects: options.backgroundEffects,
        glass: options.glass,
      },
    };

    worker.postMessage(initMessage);
    await awaitWorkerReady(worker);
    checkAbort();

    encoder = new WebCodecsExportEncoder(
      {
        width: options.width,
        height: options.height,
        fps,
        quality: config.quality,
        playbackRate,
        audioSource,
        audioStartTime: sourceClipStart,
        audioDuration: sourceClipDuration,
      },
      webCodecsConfig
    );
    await encoder.start();

    const cameraOptions = {
      includeCamera: options.includeCamera,
      cameraStartTime: options.cameraStartTime,
      cameraEndTime: options.cameraEndTime,
      width: options.width,
    };

    const keyFrameInterval = Math.max(1, Math.round(fps * 2));
    let currentBatch: BatchFrameVideo[] = [];
    let nextBatchPromise: Promise<{
      frames: BatchFrameVideo[];
      lastTime: number;
    }> | null = null;
    let prevTime = -1;
    let completedFrames = 0;

    const initialBatchSize = Math.min(BATCH_SIZE, totalFrames);
    const first = await extractBatchVideo(
      videoElement,
      options.cameraVideoElement,
      cameraOptions,
      0,
      initialBatchSize,
      sourceClipStart,
      fps,
      playbackRate,
      prevTime,
      options.shaderConfig,
      options.width,
      options.height,
      signal
    );
    currentBatch = first.frames;
    prevTime = first.lastTime;

    while (currentBatch.length > 0) {
      checkAbort();

      const batchFrameIndex = completedFrames + currentBatch.length;

      if (batchFrameIndex < totalFrames) {
        const nextSize = Math.min(BATCH_SIZE, totalFrames - batchFrameIndex);
        nextBatchPromise = extractBatchVideo(
          videoElement,
          options.cameraVideoElement,
          cameraOptions,
          batchFrameIndex,
          nextSize,
          sourceClipStart,
          fps,
          playbackRate,
          prevTime,
          options.shaderConfig,
          options.width,
          options.height,
          signal
        );
      }

      const renderStart = performance.now();
      const rendered = await renderBatchVideo(worker, currentBatch);
      metrics.totalRenderMs += performance.now() - renderStart;
      metrics.framesRendered += currentBatch.length;

      await encoder.addFrameBatch(rendered, (i) => {
        const fi = completedFrames + i;
        return { keyFrame: fi === 0 || fi % keyFrameInterval === 0 };
      });

      completedFrames += currentBatch.length;
      currentBatch = [];

      if (nextBatchPromise) {
        const result = await nextBatchPromise;
        currentBatch = result.frames;
        prevTime = result.lastTime;
        nextBatchPromise = null;
      }

      const percentComplete = (completedFrames / totalFrames) * 80;
      const elapsedMs = Date.now() - startMs;
      onProgress?.({
        currentFrame: completedFrames,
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
    const encoderMetrics = encoder.getMetrics();

    console.info("[ExportEngine] WebCodecs export metrics", {
      codec: encoder.codec,
      bitrate: encoder.bitrate,
      durationMs,
      averageRenderMs:
        metrics.framesRendered > 0
          ? metrics.totalRenderMs / metrics.framesRendered
          : 0,
      averageEncodeEnqueueMs:
        encoderMetrics.framesEncoded > 0
          ? encoderMetrics.totalEncodeEnqueueMs / encoderMetrics.framesEncoded
          : 0,
      chunksMuxed: encoderMetrics.chunksMuxed,
      encodedMB: encoderMetrics.encodedBytes / 1024 / 1024,
      totalMuxWaitMs: encoderMetrics.totalMuxWaitMs,
      maxEncodeQueueSize: encoderMetrics.maxEncodeQueueSize,
      maxMuxQueueDepth: encoderMetrics.maxMuxQueueDepth,
      backpressureWaits: encoderMetrics.backpressureWaits,
    });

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
    encoder?.close();
    worker.terminate();
  }
}
