import { createAppWorker } from "../lib/createAppWorker";
import exportWorkerUrl from "./worker.ts?worker&url";
import type { CaptionRenderOptions } from "../lib/captions";
import { legacyEventsToReplay } from "../lib/cursorReplay";
import { normalizeCardPanZoom, type CardPanZoom } from "../lib/cardPanZoom";
import {
  nativeBridge,
  type CursorDataset,
  type NativeEncodeResult,
} from "../lib/nativeBridge";
import type { CameraKeyframe } from "../lib/cameraKeyframes";
import type { CameraLayoutSegment } from "../lib/cameraLayouts";
import { cutoutMaskFor } from "../lib/cutoutMask";
import type { CameraStyle } from "../lib/cameraStyle";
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
import { getCursorPack, type CursorPack } from "../lib/cursorPack";
import { buildExportCursorBitmaps, type ExportCursorBitmaps } from "../lib/cursorImages";
import {
  NativeExportEncoder,
  WebCodecsExportEncoder,
  resolveWebCodecsEncodedConfig,
  type WebCodecsExportConfig,
} from "./encoder";
import { SourceFrameReader } from "./sourceFrameReader";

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
    /** Free float: camera bubble may leave the card. Must match the editor toggle. */
    cameraFreeFloat?: boolean;
    /**
     * Card pan & zoom from the preview's "Free Pan & Zoom" mode. Normalised
     * before it crosses the worker boundary so the renderer never has to trust
     * the shape. Must match the preview or the export drops the user's framing.
     */
    cardPanZoom?: CardPanZoom;
    cameraKeyframes: CameraKeyframe[];
    cameraStartTime: number;
    cameraEndTime: number;
    /** Camera layout lane; see ExportFrameRenderState.cameraLayouts. */
    cameraLayouts?: CameraLayoutSegment[];
    cameraStyle?: Partial<CameraStyle>;
    outputMode?: "rgba" | "jpeg" | "video-frame";
    exportQuality: FFmpegQualityPreset;
    /** Cursor appearance settings */
    cursorSettings?: CursorSettings;
    /** Cursor pack ID for themed cursor rendering */
    cursorPackId?: string | null;
    /** Pack artwork copied from the renderer registry for worker use. */
    cursorPack?: CursorPack | null;
    /**
     * Cursor bitmaps rasterized on the main thread. Workers can't decode SVG in
     * Chromium, so without these every cursor fell back to a stock arrow.
     */
    cursorBitmaps?: ExportCursorBitmaps | null;
    /** Camera motion keyframes for auto-focus cursor tracking */
    cameraMotionKeyframes?: CameraMotionKeyframe[];
    /** Smart camera: blur the screen layer while the zoom moves fast. */
    zoomMotionBlur?: boolean;
    /** Captions to burn in; cue times are source-video seconds. */
    captions?: CaptionRenderOptions | null;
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
    /** Camera cutout: person mask for this camera frame (main thread). */
    cameraMask?: ImageBitmap | null;
  };
}

export interface ExportWorkerAbortMessage {
  type: "abort";
}

// Keep enough frames in flight to overlap video extraction with worker
// compositing without creating a large transferable-memory backlog.
const BATCH_SIZE = 12;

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
  cameraMask: ImageBitmap | null;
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
  cameraMask: ImageBitmap | null;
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
    /** Camera cutout: person mask for this camera frame (main thread). */
    cameraMask?: ImageBitmap | null;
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
    /** Camera cutout: person mask for this camera frame (main thread). */
    cameraMask?: ImageBitmap | null;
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
    timings: {
      compositeMs: number;
      jpegEncodeMs: number;
    };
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
  if (
    media instanceof HTMLVideoElement &&
    !media.paused &&
    !media.ended
  ) {
    return new Promise<void>((resolve) => {
      const startedAt = performance.now();
      const checkFrame = () => {
        if (
          media.currentTime + 0.003 >= targetTime ||
          media.ended ||
          performance.now() - startedAt >= 10_000
        ) {
          resolve();
          return;
        }
        // Use a short timer rather than requestAnimationFrame here. Export can
        // continue while the window is blurred or the progress UI is hidden,
        // and Chromium may only schedule rAF at display cadence for a detached
        // source video. The native export IPC temporarily disables background
        // timer throttling for this exact reason.
        window.setTimeout(checkFrame, 4);
      };
      window.setTimeout(checkFrame, 4);
    });
  }

  if (
    Math.abs(media.currentTime - targetTime) < 0.001 &&
    !media.seeking &&
    media.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA
  ) {
    return Promise.resolve();
  }

  return new Promise<void>((resolve) => {
    const timeout = setTimeout(() => resolve(), 10_000);
    const onSeeked = () => {
      clearTimeout(timeout);
      resolve();
    };

    media.addEventListener("seeked", onSeeked, { once: true });
    if (Math.abs(media.currentTime - targetTime) >= 0.001) {
      media.currentTime = targetTime;
    }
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
  // createAppWorker: plain `new Worker(fileUrl)` can't start in the packaged
  // (file://) app.
  return createAppWorker(exportWorkerUrl, { name: "export" });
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
    if (message.payload.cameraMask) {
      transferables.push(message.payload.cameraMask as Transferable);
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
    if (message.payload.cameraMask) {
      transferables.push(message.payload.cameraMask as Transferable);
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
    cameraLayouts?: CameraLayoutSegment[];
  },
  batchStart: number,
  batchSize: number,
  sourceClipStart: number,
  fps: number,
  playbackRate: number,
  prevTimeStart: number,
  signal?: AbortSignal
): Promise<{
  frames: BatchFrameRaw[];
  lastTime: number;
  profile: { playStartMs: number; mediaWaitMs: number; frameCaptureMs: number };
}> {
  const frames: BatchFrameRaw[] = [];
  let prevTime = prevTimeStart;
  const profile = { playStartMs: 0, mediaWaitMs: 0, frameCaptureMs: 0 };
  const decodeRate = Math.min(16, Math.max(0.25, playbackRate * 2));
  let cameraStarted = false;

  videoElement.pause();
  videoElement.muted = true;
  videoElement.playbackRate = decodeRate;
  try {
    // Seek once at the clip boundary. Adjacent frames are then read from the
    // decoder's forward playback queue rather than forcing a keyframe seek for
    // every output frame.
    if (batchStart === 0) {
      const waitStartedAt = performance.now();
      await waitForMediaTime(videoElement, sourceClipStart);
      profile.mediaWaitMs += performance.now() - waitStartedAt;
    }
    const playStartedAt = performance.now();
    await videoElement.play().catch(() => undefined);
    profile.playStartMs += performance.now() - playStartedAt;

    for (let i = 0; i < batchSize; i++) {
      if (signal?.aborted) {
        throw new DOMException("Export cancelled", "AbortError");
      }

      const frameIndex = batchStart + i;
      const targetTime = sourceClipStart + (frameIndex / fps) * playbackRate;
      const waitStartedAt = performance.now();
      await waitForMediaTime(videoElement, targetTime);
      profile.mediaWaitMs += performance.now() - waitStartedAt;

      let cameraBitmap: ExportFrameSource | null = null;
      let cameraWidth = 0;
      let cameraHeight = 0;

      if (
        cameraOptions.includeCamera &&
        cameraVideoElement &&
        targetTime >= cameraOptions.cameraStartTime &&
        targetTime <= cameraOptions.cameraEndTime
      ) {
        if (!cameraStarted) {
          cameraVideoElement.muted = true;
          cameraVideoElement.playbackRate = decodeRate;
          if (batchStart === 0) {
            await waitForMediaTime(cameraVideoElement, targetTime);
          }
          await cameraVideoElement.play().catch(() => undefined);
          cameraStarted = true;
        }
        await waitForMediaTime(cameraVideoElement, targetTime);
        const cameraCaptureStartedAt = performance.now();
        cameraBitmap = await frameFromVideo(cameraVideoElement, targetTime);
        profile.frameCaptureMs += performance.now() - cameraCaptureStartedAt;
        cameraWidth = cameraVideoElement.videoWidth || cameraOptions.width;
        cameraHeight = cameraVideoElement.videoHeight || cameraOptions.width;
      }

      const captureStartedAt = performance.now();
      const screenBitmap = await frameFromVideo(videoElement, targetTime);
      profile.frameCaptureMs += performance.now() - captureStartedAt;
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
        cameraMask: await cutoutMaskFor(cameraOptions.cameraLayouts, targetTime, cameraBitmap, cameraWidth, cameraHeight),
      });
      prevTime = targetTime;
    }
  } finally {
    videoElement.pause();
    if (cameraStarted) cameraVideoElement?.pause();
  }

  return { frames, lastTime: prevTime, profile };
}

// ─────────────────────────────────────────────────────────────────────────────
// Sequential decode (fast path)
//
// Playing the <video> element and waiting for each target time ties export
// speed to playback (≤16× and often far less). When the source blob is known
// we decode it front-to-back with WebCodecs instead, and render batches on
// several workers at once (compositing + JPEG encoding are the next-heaviest
// stages). Batches are still handed to FFmpeg strictly in order.
// ─────────────────────────────────────────────────────────────────────────────

/** Frames per batch on the decoder path. */
const DECODED_BATCH_SIZE = 16;
const MAX_RENDER_WORKERS = 6;

export interface ExportSourceReaders {
  screen: SourceFrameReader | null;
  camera: SourceFrameReader | null;
}

async function openSourceReaders(options: FFmpegExportOptions): Promise<ExportSourceReaders> {
  const screen = await SourceFrameReader.open(options.screenSourceBlob);
  const camera =
    screen && options.includeCamera && options.cameraVideoElement
      ? await SourceFrameReader.open(options.cameraSourceBlob)
      : null;
  // Camera present but not decodable → fall back entirely, so screen and
  // camera are always read the same way.
  if (screen && options.includeCamera && options.cameraVideoElement && !camera) {
    await screen.close();
    return { screen: null, camera: null };
  }
  return { screen, camera };
}

async function closeSourceReaders(readers: ExportSourceReaders): Promise<void> {
  await Promise.all([readers.screen?.close(), readers.camera?.close()]);
}

export function renderWorkerCount(
  cores: number = typeof navigator !== "undefined" && navigator.hardwareConcurrency
    ? navigator.hardwareConcurrency
    : 4
): number {
  return Math.max(1, Math.min(MAX_RENDER_WORKERS, Math.floor(cores / 2)));
}

export function realtimeFactor(totalFrames: number, fps: number, durationMs: number): number {
  if (durationMs <= 0 || fps <= 0) return 0;
  return totalFrames / fps / (durationMs / 1000);
}

async function extractBatchDecoded(
  readers: ExportSourceReaders,
  fallbackWidth: number,
  cameraOptions: {
    includeCamera: boolean;
    cameraStartTime: number;
    cameraEndTime: number;
    cameraLayouts?: CameraLayoutSegment[];
  },
  batchStart: number,
  batchSize: number,
  sourceClipStart: number,
  fps: number,
  playbackRate: number,
  prevTimeStart: number,
  signal?: AbortSignal
): Promise<{ frames: BatchFrameRaw[]; lastTime: number; decodeMs: number }> {
  const startedAt = performance.now();
  const frames: BatchFrameRaw[] = [];
  let prevTime = prevTimeStart;
  const screen = readers.screen!;
  try {
    for (let i = 0; i < batchSize; i++) {
      if (signal?.aborted) throw new DOMException("Export cancelled", "AbortError");
      const frameIndex = batchStart + i;
      const targetTime = sourceClipStart + (frameIndex / fps) * playbackRate;
      const timestampUs = Math.max(0, Math.round(targetTime * 1_000_000));

      let cameraFrame: ExportFrameSource | null = null;
      if (
        readers.camera &&
        cameraOptions.includeCamera &&
        targetTime >= cameraOptions.cameraStartTime &&
        targetTime <= cameraOptions.cameraEndTime
      ) {
        cameraFrame = await readers.camera.frameAt(targetTime, timestampUs);
      }
      const screenFrame = await screen.frameAt(targetTime, timestampUs);
      frames.push({
        frameIndex,
        time: targetTime,
        prevTime,
        screenFrame,
        screenWidth: screen.width || fallbackWidth,
        screenHeight: screen.height || fallbackWidth,
        cameraFrame,
        cameraWidth: cameraFrame ? readers.camera!.width : 0,
        cameraHeight: cameraFrame ? readers.camera!.height : 0,
        cameraMask: cameraFrame
          ? await cutoutMaskFor(cameraOptions.cameraLayouts, targetTime, cameraFrame, readers.camera!.width, readers.camera!.height)
          : null,
      });
      prevTime = targetTime;
    }
  } catch (error) {
    for (const f of frames) {
      try { f.screenFrame.close(); } catch { /* transferred */ }
      try { f.cameraFrame?.close(); } catch { /* transferred */ }
      try { f.cameraMask?.close(); } catch { /* transferred */ }
    }
    throw error;
  }
  return { frames, lastTime: prevTime, decodeMs: performance.now() - startedAt };
}

async function extractBatchVideo(
  videoElement: HTMLVideoElement,
  cameraVideoElement: HTMLVideoElement | undefined,
  cameraOptions: {
    includeCamera: boolean;
    cameraStartTime: number;
    cameraEndTime: number;
    width: number;
    cameraLayouts?: CameraLayoutSegment[];
  },
  batchStart: number,
  batchSize: number,
  sourceClipStart: number,
  fps: number,
  playbackRate: number,
  prevTimeStart: number,
  signal?: AbortSignal
): Promise<{
  frames: BatchFrameVideo[];
  lastTime: number;
  profile: { mediaWaitMs: number; mediaPlayStartMs: number; frameCaptureMs: number; serviceMs: number };
}> {
  const startedAt = performance.now();
  const frames: BatchFrameVideo[] = [];
  let prevTime = prevTimeStart;
  const profile = { mediaWaitMs: 0, mediaPlayStartMs: 0, frameCaptureMs: 0, serviceMs: 0 };
  const decodeRate = Math.min(16, Math.max(0.25, playbackRate * 2));
  let cameraStarted = false;

  videoElement.pause();
  videoElement.muted = true;
  videoElement.playbackRate = decodeRate;
  try {
    // Decode sequentially within each batch. Seeking the paused video once per
    // frame makes Chromium decode from the preceding keyframe hundreds of
    // times; the prior path consequently stopped making progress after a few
    // seconds on longer clips.
    if (batchStart === 0) {
      const waitStartedAt = performance.now();
      await waitForMediaTime(
        videoElement,
        sourceClipStart + (batchStart / fps) * playbackRate
      );
      profile.mediaWaitMs += performance.now() - waitStartedAt;
    }
    const playStartedAt = performance.now();
    await videoElement.play().catch(() => undefined);
    profile.mediaPlayStartMs += performance.now() - playStartedAt;

    for (let i = 0; i < batchSize; i++) {
      if (signal?.aborted) {
        throw new DOMException("Export cancelled", "AbortError");
      }

      const frameIndex = batchStart + i;
      const targetTime = sourceClipStart + (frameIndex / fps) * playbackRate;
      const outputTimestampUs = Math.round((frameIndex / fps) * 1_000_000);
      const waitStartedAt = performance.now();
      await waitForMediaTime(videoElement, targetTime);
      profile.mediaWaitMs += performance.now() - waitStartedAt;

      let cameraBitmap: ExportFrameSource | null = null;
      let cameraWidth = 0;
      let cameraHeight = 0;

      if (
        cameraOptions.includeCamera &&
        cameraVideoElement &&
        targetTime >= cameraOptions.cameraStartTime &&
        targetTime <= cameraOptions.cameraEndTime
      ) {
        if (!cameraStarted) {
          cameraVideoElement.muted = true;
          cameraVideoElement.playbackRate = decodeRate;
          if (batchStart === 0) {
            await waitForMediaTime(cameraVideoElement, targetTime);
          }
          await cameraVideoElement.play().catch(() => undefined);
          cameraStarted = true;
        }
        await waitForMediaTime(cameraVideoElement, targetTime);
        const cameraCaptureStartedAt = performance.now();
        cameraBitmap = await frameFromVideo(cameraVideoElement, targetTime);
        profile.frameCaptureMs += performance.now() - cameraCaptureStartedAt;
        cameraWidth = cameraVideoElement.videoWidth || cameraOptions.width;
        cameraHeight = cameraVideoElement.videoHeight || cameraOptions.width;
      }

      const captureStartedAt = performance.now();
      const screenBitmap = await frameFromVideo(videoElement, targetTime);
      profile.frameCaptureMs += performance.now() - captureStartedAt;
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
        cameraMask: await cutoutMaskFor(cameraOptions.cameraLayouts, targetTime, cameraBitmap, cameraWidth, cameraHeight),
      });
      prevTime = targetTime;
    }
  } finally {
    videoElement.pause();
    if (cameraStarted) cameraVideoElement?.pause();
  }

  profile.serviceMs = performance.now() - startedAt;
  return { frames, lastTime: prevTime, profile };
}

function renderBatchRaw(
  worker: Worker,
  batchFrames: BatchFrameRaw[]
): Promise<{
  frames: Uint8Array[];
  compositeMs: number;
  jpegEncodeMs: number;
}> {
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
        resolve({
          frames: sorted.map((f) => new Uint8Array(f.buffer)),
          compositeMs: data.payload.timings.compositeMs,
          jpegEncodeMs: data.payload.timings.jpegEncodeMs,
        });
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
      if (f.cameraMask) {
        transferables.push(f.cameraMask as Transferable);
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
      if (f.cameraMask) {
        transferables.push(f.cameraMask as Transferable);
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
  // Keep encoding in the main-process FFmpeg pipeline so the tested hardware
  // encoder selection is used for the export. JPEG frames keep worker-to-main
  // IPC compact; FFmpeg decodes them and converts to the selected encoder format.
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
  const extraWorkers: Worker[] = [];
  let readers: ExportSourceReaders = { screen: null, camera: null };

  const audioSource =
    options.includeAudio && options.audioSourceBlob
      ? await options.audioSourceBlob.arrayBuffer().catch(() => null)
      : null;

  const encoder = new NativeExportEncoder({
    width: options.width,
    height: options.height,
    fps,
    quality,
    inputFormat: "mjpeg",
    playbackRate,
    audioSource,
    audioSourceMimeType: options.audioSourceBlob?.type ?? null,
    audioStartTime: sourceClipStart,
    audioDuration: sourceClipDuration,
    outputDuration: sourceClipDuration / playbackRate,
  });

  const abort = async () => {
    worker.postMessage({ type: "abort" satisfies ExportWorkerAbortMessage["type"] });
    worker.terminate();
    for (const w of extraWorkers) w.terminate();
    await encoder.cancel();
  };

  const checkAbort = () => {
    if (signal?.aborted) {
      throw new DOMException("Export cancelled", "AbortError");
    }
  };

  try {
    const exportCursorPack = options.cursorPackId
      ? getCursorPack(options.cursorPackId) ?? null
      : null;
    const exportCursorBitmaps = await buildExportCursorBitmaps(exportCursorPack);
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
        cameraFreeFloat: options.cameraFreeFloat,
        cardPanZoom: normalizeCardPanZoom(options.cardPanZoom),
        cameraKeyframes: options.cameraKeyframes,
        cameraStartTime: options.cameraStartTime,
        cameraEndTime: options.cameraEndTime,
        cameraLayouts: options.cameraLayouts ?? [],
        cameraStyle: options.cameraStyle ?? {},
        exportQuality: quality,
        outputMode: "jpeg",
        cursorSettings: options.cursorSettings,
        cursorPackId: options.cursorPackId,
        cursorPack: exportCursorPack,
        cursorBitmaps: exportCursorBitmaps,
        cameraMotionKeyframes: options.cameraMotionKeyframes,
        zoomMotionBlur: options.zoomMotionBlur ?? false,
        captions: options.captions ?? null,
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
      cameraLayouts: options.cameraLayouts ?? [],
    };

    let currentBatch: BatchFrameRaw[] = [];
    let nextBatchPromise: Promise<{
      frames: BatchFrameRaw[];
      lastTime: number;
    }> | null = null;
    let prevTime = -1;
    let completedFrames = 0;
  let extractionServiceMs = 0;
  let mediaWaitMs = 0;
  let mediaPlayStartMs = 0;
  let frameCaptureMs = 0;
  let workerRenderMs = 0;
  let workerCompositeMs = 0;
  let workerJpegEncodeMs = 0;
  let encoderSubmitMs = 0;
  let finalizeMs = 0;

  const measuredExtract = async (...args: Parameters<typeof extractBatch>) => {
    const startedAt = performance.now();
    try {
      const result = await extractBatch(...args);
      mediaWaitMs += result.profile.mediaWaitMs;
      mediaPlayStartMs += result.profile.playStartMs;
      frameCaptureMs += result.profile.frameCaptureMs;
      return result;
    } finally {
      extractionServiceMs += performance.now() - startedAt;
    }
  };

    readers = await openSourceReaders(options);
    checkAbort();

    if (readers.screen) {
      // ── Fast path: sequential decode + parallel render workers ──────────
      const workerCount = renderWorkerCount();
      for (let i = 1; i < workerCount; i++) {
        const extra = createWorker();
        extraWorkers.push(extra);
        extra.postMessage(initMessage);
      }
      await Promise.all(extraWorkers.map((w) => awaitWorkerReady(w)));
      const workers = [worker, ...extraWorkers];
      let decodeMs = 0;
      let nextStart = 0;
      let nextWorker = 0;
      let lastTime = prevTime;
      const inFlight: Promise<Awaited<ReturnType<typeof renderBatchRaw>> & { count: number }>[] = [];

      while (completedFrames < totalFrames) {
        checkAbort();
        // Keep every worker busy: decode the next batches and dispatch them.
        while (inFlight.length < workers.length && nextStart < totalFrames) {
          const size = Math.min(DECODED_BATCH_SIZE, totalFrames - nextStart);
          const batch = await extractBatchDecoded(
            readers,
            options.width,
            cameraOptions,
            nextStart,
            size,
            sourceClipStart,
            fps,
            playbackRate,
            lastTime,
            signal
          );
          decodeMs += batch.decodeMs;
          lastTime = batch.lastTime;
          const target = workers[nextWorker++ % workers.length];
          const renderStartedAt = performance.now();
          inFlight.push(
            renderBatchRaw(target, batch.frames).then((r) => {
              workerRenderMs += performance.now() - renderStartedAt;
              return { ...r, count: size };
            })
          );
          nextStart += size;
        }

        // Hand the oldest batch to FFmpeg (keeps frame order).
        const rendered = await inFlight.shift()!;
        workerCompositeMs += rendered.compositeMs;
        workerJpegEncodeMs += rendered.jpegEncodeMs;
        for (const frameBytes of rendered.frames) {
          const submitStartedAt = performance.now();
          const ok = await encoder.addFrame(frameBytes);
          encoderSubmitMs += performance.now() - submitStartedAt;
          if (!ok) throw new Error("[ExportEngine] FFmpeg stopped accepting frames");
        }
        completedFrames += rendered.count;
        const percentComplete = (completedFrames / totalFrames) * 100;
        const elapsedMs = Date.now() - startMs;
        onProgress?.({
          currentFrame: completedFrames,
          totalFrames,
          percentComplete,
          elapsedMs,
          estimatedRemainingMs:
            percentComplete > 0 ? (elapsedMs / percentComplete) * (100 - percentComplete) : 0,
        });
      }
      frameCaptureMs += decodeMs;
      console.info("[ExportProfile] decoder path", { renderWorkers: workers.length, decodeMs: Math.round(decodeMs) });
    }

    const initialBatchSize = readers.screen ? 0 : Math.min(BATCH_SIZE, totalFrames);
    const first = initialBatchSize === 0 ? { frames: [] as BatchFrameRaw[], lastTime: prevTime } : await measuredExtract(
      videoElement,
      options.cameraVideoElement,
      cameraOptions,
      0,
      initialBatchSize,
      sourceClipStart,
      fps,
      playbackRate,
      prevTime,
      signal
    );
    currentBatch = first.frames;
    prevTime = first.lastTime;

    while (currentBatch.length > 0) {
      checkAbort();

      const batchFrameIndex = completedFrames + currentBatch.length;

      if (batchFrameIndex < totalFrames) {
        const nextSize = Math.min(BATCH_SIZE, totalFrames - batchFrameIndex);
        nextBatchPromise = measuredExtract(
          videoElement,
          options.cameraVideoElement,
          cameraOptions,
          batchFrameIndex,
          nextSize,
          sourceClipStart,
          fps,
          playbackRate,
          prevTime,
          signal
        );
      }

      const renderStartedAt = performance.now();
      const rendered = await renderBatchRaw(worker, currentBatch);
      workerRenderMs += performance.now() - renderStartedAt;
      workerCompositeMs += rendered.compositeMs;
      workerJpegEncodeMs += rendered.jpegEncodeMs;

      for (const frameBytes of rendered.frames) {
        const submitStartedAt = performance.now();
        const ok = await encoder.addFrame(frameBytes);
        encoderSubmitMs += performance.now() - submitStartedAt;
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

      const percentComplete = (completedFrames / totalFrames) * 100;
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

    const finalizeStartedAt = performance.now();
    const result: NativeEncodeResult = await encoder.finalize();
    finalizeMs += performance.now() - finalizeStartedAt;
    const blob = new Blob([result.mp4], { type: "video/mp4" });
    const durationMs = Date.now() - startMs;

    console.info("[ExportProfile] FFmpeg worker pipeline " + JSON.stringify({
      frames: totalFrames,
      wallMs: durationMs,
      extractionServiceMs: Math.round(extractionServiceMs),
      mediaWaitMs: Math.round(mediaWaitMs),
      mediaPlayStartMs: Math.round(mediaPlayStartMs),
      frameCaptureMs: Math.round(frameCaptureMs),
      frameCompositeMs: Math.round(workerCompositeMs),
      jpegEncodeMs: Math.round(workerJpegEncodeMs),
      workerRoundTripAndTransferMs: Math.round(workerRenderMs),
      transferToFFmpegAndBackpressureMs: Math.round(encoderSubmitMs),
      ffmpegProcessFinalizeMs: Math.round(finalizeMs),
      stageTotalsMayOverlap: true,
      frameSource: readers.screen ? "decoder" : "playback",
      realtimeFactor: Number(realtimeFactor(totalFrames, fps, durationMs).toFixed(2)),
    }));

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
      realtimeFactor: realtimeFactor(totalFrames, fps, durationMs),
      frameSource: readers.screen ? "decoder" : "playback",
    };
  } catch (error) {
    await abort();
    throw error;
  } finally {
    worker.terminate();
    for (const w of extraWorkers) w.terminate();
    await closeSourceReaders(readers);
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
    const exportCursorPack = options.cursorPackId
      ? getCursorPack(options.cursorPackId) ?? null
      : null;
    const exportCursorBitmaps = await buildExportCursorBitmaps(exportCursorPack);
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
        cameraFreeFloat: options.cameraFreeFloat,
        cardPanZoom: normalizeCardPanZoom(options.cardPanZoom),
        cameraKeyframes: options.cameraKeyframes,
        cameraStartTime: options.cameraStartTime,
        cameraEndTime: options.cameraEndTime,
        cameraLayouts: options.cameraLayouts ?? [],
        cameraStyle: options.cameraStyle ?? {},
        exportQuality: quality,
        outputMode: "video-frame",
        cursorSettings: options.cursorSettings,
        cursorPackId: options.cursorPackId,
        cursorPack: exportCursorPack,
        cursorBitmaps: exportCursorBitmaps,
        cameraMotionKeyframes: options.cameraMotionKeyframes,
        zoomMotionBlur: options.zoomMotionBlur ?? false,
        captions: options.captions ?? null,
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
        audioSourceMimeType: options.audioSourceBlob?.type ?? null,
        audioStartTime: sourceClipStart,
        audioDuration: sourceClipDuration,
        outputDuration: sourceClipDuration / playbackRate,
      },
      webCodecsConfig
    );
    await encoder.start();

    const cameraOptions = {
      includeCamera: options.includeCamera,
      cameraStartTime: options.cameraStartTime,
      cameraEndTime: options.cameraEndTime,
      width: options.width,
      cameraLayouts: options.cameraLayouts ?? [],
    };

    const keyFrameInterval = Math.max(1, Math.round(fps * 2));
    let currentBatch: BatchFrameVideo[] = [];
    let nextBatchPromise: Promise<{
      frames: BatchFrameVideo[];
      lastTime: number;
      profile: { mediaWaitMs: number; mediaPlayStartMs: number; frameCaptureMs: number; serviceMs: number };
    }> | null = null;
    let prevTime = -1;
    let completedFrames = 0;
    let extractionServiceMs = 0;
    let mediaWaitMs = 0;
    let mediaPlayStartMs = 0;
    let frameCaptureMs = 0;
    let encoderSubmitWallMs = 0;

    const measuredExtractVideoBatch = async (
      ...args: Parameters<typeof extractBatchVideo>
    ) => {
      const result = await extractBatchVideo(...args);
      extractionServiceMs += result.profile.serviceMs;
      mediaWaitMs += result.profile.mediaWaitMs;
      mediaPlayStartMs += result.profile.mediaPlayStartMs;
      frameCaptureMs += result.profile.frameCaptureMs;
      return result;
    };

    const initialBatchSize = Math.min(BATCH_SIZE, totalFrames);
    const first = await measuredExtractVideoBatch(
      videoElement,
      options.cameraVideoElement,
      cameraOptions,
      0,
      initialBatchSize,
      sourceClipStart,
      fps,
      playbackRate,
      prevTime,
      signal
    );
    currentBatch = first.frames;
    prevTime = first.lastTime;

    while (currentBatch.length > 0) {
      checkAbort();

      const batchFrameIndex = completedFrames + currentBatch.length;

      if (batchFrameIndex < totalFrames) {
        const nextSize = Math.min(BATCH_SIZE, totalFrames - batchFrameIndex);
        nextBatchPromise = measuredExtractVideoBatch(
          videoElement,
          options.cameraVideoElement,
          cameraOptions,
          batchFrameIndex,
          nextSize,
          sourceClipStart,
          fps,
          playbackRate,
          prevTime,
          signal
        );
      }

      const renderStart = performance.now();
      const rendered = await renderBatchVideo(worker, currentBatch);
      metrics.totalRenderMs += performance.now() - renderStart;
      metrics.framesRendered += currentBatch.length;

      const submitStartedAt = performance.now();
      await encoder.addFrameBatch(rendered, (i) => {
        const fi = completedFrames + i;
        return { keyFrame: fi === 0 || fi % keyFrameInterval === 0 };
      });
      encoderSubmitWallMs += performance.now() - submitStartedAt;

      completedFrames += currentBatch.length;
      currentBatch = [];

      if (nextBatchPromise) {
        const result = await nextBatchPromise;
        currentBatch = result.frames;
        prevTime = result.lastTime;
        nextBatchPromise = null;
      }

      const percentComplete = (completedFrames / totalFrames) * 100;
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

    const finalizeStartedAt = performance.now();
    const result: NativeEncodeResult = await encoder.finalize();
    const finalizeWallMs = performance.now() - finalizeStartedAt;
    const blob = new Blob([result.mp4], { type: "video/mp4" });
    const durationMs = Date.now() - startMs;
    const encoderMetrics = encoder.getMetrics();

    console.info("[ExportProfile] WebCodecs pipeline " + JSON.stringify({
      codec: encoder.codec,
      bitrate: encoder.bitrate,
      frames: totalFrames,
      totalWallMs: durationMs,
      frameExtractionMs: Math.round(extractionServiceMs),
      mediaWaitMs: Math.round(mediaWaitMs),
      frameCaptureMs: Math.round(frameCaptureMs),
      frameRenderingCursorZoomBackgroundMs: Math.round(metrics.totalRenderMs),
      encoderSubmitWallMs: Math.round(encoderSubmitWallMs),
      transferToFFmpegMs: Math.round(encoderMetrics.totalMuxWaitMs),
      encodingMs: Math.round(
        encoderMetrics.totalEncodeEnqueueMs +
        encoderMetrics.totalBackpressureWaitMs +
        encoderMetrics.totalEncoderFlushMs
      ),
      videoEncoderEnqueueMs: Math.round(encoderMetrics.totalEncodeEnqueueMs),
      videoEncoderBackpressureWaitMs: Math.round(encoderMetrics.totalBackpressureWaitMs),
      videoEncoderFlushMs: Math.round(encoderMetrics.totalEncoderFlushMs),
      ffmpegMuxFinalizeMs: Math.round(encoderMetrics.nativeFinishMs),
      finalizeWallMs: Math.round(finalizeWallMs),
      chunksMuxed: encoderMetrics.chunksMuxed,
      encodedMB: encoderMetrics.encodedBytes / 1024 / 1024,
      maxEncodeQueueSize: encoderMetrics.maxEncodeQueueSize,
      maxMuxQueueDepth: encoderMetrics.maxMuxQueueDepth,
      backpressureWaits: encoderMetrics.backpressureWaits,
      stageTotalsMayOverlap: true,
    }));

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
